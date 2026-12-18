import time
from contextlib import asynccontextmanager
from datetime import datetime
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, Header, HTTPException

from app.config import settings
from app.services.miner import Rule, recommend_for_cart
from app.services.popularity import time_slot

WIB = ZoneInfo("Asia/Jakarta")
MIN_TRAINING_BASKETS = 10

# Cache per outlet_id: (rules, popular_by_slot), disegarkan tiap jam atau via /internal/sync.
_cache: dict[str, tuple[list[Rule], dict[str, list[str]]]] = {}


def require_internal_key(x_internal_key: str = Header(default="")) -> None:
    if x_internal_key != settings.reco_internal_key:
        raise HTTPException(status_code=403, detail="Forbidden")


def _load_cache(outlet_id: str) -> tuple[list[Rule], dict[str, list[str]]]:
    if outlet_id not in _cache:
        from app.db import load_active_rules, load_popular_by_slot, load_top_items

        rules = load_active_rules(outlet_id)
        popular = load_popular_by_slot(outlet_id)
        if not any(popular.values()):
            top = load_top_items(outlet_id, limit=10)
            popular = {s: top for s in ("MORNING", "LUNCH", "AFTERNOON", "DINNER")}
        _cache[outlet_id] = (rules, popular)
    return _cache[outlet_id]


def _retrain_outlet(
    outlet_id: str, timed_baskets: list[tuple[str, list[str]]] | None = None
) -> tuple[int, int, str | None]:
    """Retrain FP-Growth satu outlet; kembalikan (rule_count, baskets_count, model_version)."""
    from app.db import load_baskets_with_time, save_training_result
    from app.services.evaluate import evaluate
    from app.services.miner import mine_rules

    t0 = time.perf_counter()
    now = datetime.now(tz=WIB)
    model_version = f"fpg-{now.strftime('%Y%m%d-%H%M%S')}"

    if timed_baskets is None:
        timed_baskets = load_baskets_with_time(
            outlet_id, window_days=settings.reco_training_window_days
        )
    if len(timed_baskets) < MIN_TRAINING_BASKETS:
        return (0, len(timed_baskets), None)

    metrics_obj = evaluate(
        timed_baskets,
        holdout_ratio=settings.reco_holdout_ratio,
        min_support=settings.reco_min_support,
        min_confidence=settings.reco_min_confidence,
        min_lift=settings.reco_min_lift,
    )
    # Latih rule produksi dari seluruh keranjang terbaru setelah evaluasi holdout 80/20 selesai.
    all_baskets = [b for _, b in sorted(timed_baskets, key=lambda x: x[0])]
    rules = mine_rules(
        all_baskets,
        min_support=settings.reco_min_support,
        min_confidence=settings.reco_min_confidence,
        min_lift=settings.reco_min_lift,
    )
    duration_ms = int((time.perf_counter() - t0) * 1000)
    metrics_dict = {
        "hitRateAt3": metrics_obj.hit_rate_at_k,
        "precisionAt3": metrics_obj.precision_at_k,
        "baselineHitRateAt3": metrics_obj.baseline_hit_rate_at_k,
        "coverage": metrics_obj.coverage,
        "trainSize": metrics_obj.train_size,
        "holdoutSize": metrics_obj.holdout_size,
    }
    params_dict = {
        "minSupport": settings.reco_min_support,
        "minConfidence": settings.reco_min_confidence,
        "minLift": settings.reco_min_lift,
        "windowDays": settings.reco_training_window_days,
    }
    save_training_result(
        outlet_id,
        rules,
        metrics_dict,
        model_version,
        params=params_dict,
        duration_ms=duration_ms,
    )
    _cache.pop(outlet_id, None)
    return (len(rules), len(timed_baskets), model_version)


def _scheduled_refresh() -> None:
    """Hapus cache tiap jam agar popularitas per slot dimuat ulang dari DB."""
    _cache.clear()


def _scheduled_retrain() -> None:
    """Retrain semua outlet setiap hari jam 03:00 WIB."""
    from app.db import get_active_outlet_ids

    try:
        for outlet_id in get_active_outlet_ids():
            try:
                n_rules, n_baskets, version = _retrain_outlet(outlet_id)
                print(
                    f"[retrain] outlet={outlet_id} baskets={n_baskets} "
                    f"rules={n_rules} version={version}"
                )
            except Exception as e:
                print(f"[retrain] outlet={outlet_id} gagal: {e}")
    except Exception as e:
        print(f"[retrain] gagal ambil outlet: {e}")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    from apscheduler.schedulers.asyncio import AsyncIOScheduler

    scheduler = AsyncIOScheduler(timezone=WIB)
    # Refresh cache popularitas tiap jam
    scheduler.add_job(_scheduled_refresh, "interval", hours=1, id="refresh_cache")
    # Retrain FP-Growth tiap hari jam 03:00 WIB
    scheduler.add_job(_scheduled_retrain, "cron", hour=3, minute=0, id="daily_retrain")
    scheduler.start()
    print("[scheduler] aktif: refresh tiap jam, retrain tiap hari 03:00 WIB")
    yield
    scheduler.shutdown()


app = FastAPI(
    title="Matwona Reco Service",
    description="Rekomendasi menu: FP-Growth (sering dibeli bersama) + popularitas per slot waktu.",
    version="0.2.0",
    lifespan=lifespan,
)


@app.get("/health")
def health() -> dict:
    return {"success": True, "data": {"status": "ok", "service": "reco"}}


@app.get("/internal/recommend", dependencies=[Depends(require_internal_key)])
def recommend(outlet_id: str, cart_item_ids: str = "", limit: int = 3) -> dict:
    """Rekomendasi menu: FP-Growth association rules, fallback popularitas per slot waktu WIB."""
    now = datetime.now(tz=WIB)
    current_slot = time_slot(now)
    cart = [it.strip() for it in cart_item_ids.split(",") if it.strip()]

    try:
        rules, popular = _load_cache(outlet_id)
    except Exception:
        rules, popular = [], {}

    recos = []
    if cart and rules:
        for consequent, rule in recommend_for_cart(rules, cart=cart, limit=limit):
            recos.append(
                {
                    "menu_item_id": consequent,
                    "source": "CART_ASSOCIATION",
                    "score": round(rule.score, 3),
                    "confidence": round(rule.confidence, 3),
                    "lift": round(rule.lift, 3),
                }
            )

    if len(recos) < limit:
        slot_items = popular.get(current_slot, popular.get("LUNCH", []))
        for item_id in slot_items:
            if item_id not in cart and not any(r["menu_item_id"] == item_id for r in recos):
                recos.append(
                    {
                        "menu_item_id": item_id,
                        "source": "POPULAR_NOW",
                        "time_slot": current_slot,
                        "score": 1.0,
                    }
                )
            if len(recos) >= limit:
                break

    return {
        "success": True,
        "data": {
            "outlet_id": outlet_id,
            "slot": current_slot,
            "recommendations": recos,
        },
    }


@app.post("/internal/sync", dependencies=[Depends(require_internal_key)])
def sync_data(outlet_id: str) -> dict:
    """Sinkronkan transaksi & popularitas ke AI, lalu latih FP-Growth bila data mencukupi."""
    from app.db import load_baskets_with_time

    _cache.pop(outlet_id, None)
    timed_baskets = load_baskets_with_time(
        outlet_id, window_days=settings.reco_training_window_days
    )
    baskets_count = len(timed_baskets)

    if baskets_count < MIN_TRAINING_BASKETS:
        # Tetap muat ulang cache popularitas per slot agar data terbaru langsung aktif.
        _load_cache(outlet_id)
        return {
            "success": True,
            "data": {
                "outlet_id": outlet_id,
                "synced": True,
                "trained": False,
                "status": "CACHE_SYNCED_ONLY",
                "rule_count": 0,
                "baskets_count": baskets_count,
                "min_baskets_required": MIN_TRAINING_BASKETS,
                "model_version": None,
            },
        }

    n_rules, n_baskets, version = _retrain_outlet(outlet_id, timed_baskets=timed_baskets)
    _load_cache(outlet_id)
    return {
        "success": True,
        "data": {
            "outlet_id": outlet_id,
            "synced": True,
            "trained": True,
            "status": "TRAINED",
            "rule_count": n_rules,
            "baskets_count": n_baskets,
            "min_baskets_required": MIN_TRAINING_BASKETS,
            "model_version": version,
        },
    }


@app.post("/internal/train", dependencies=[Depends(require_internal_key)])
def train(outlet_id: str) -> dict:
    """Training ulang FP-Growth dari data transaksi DB, simpan rule aktif."""
    from app.db import load_baskets_with_time

    timed_baskets = load_baskets_with_time(
        outlet_id, window_days=settings.reco_training_window_days
    )
    if len(timed_baskets) < MIN_TRAINING_BASKETS:
        raise HTTPException(
            status_code=422,
            detail=(
                "Data transaksi multi-item tidak cukup untuk training "
                f"({len(timed_baskets)}/{MIN_TRAINING_BASKETS} basket)."
            ),
        )

    n_rules, n_baskets, version = _retrain_outlet(outlet_id, timed_baskets=timed_baskets)

    return {
        "success": True,
        "data": {
            "outlet_id": outlet_id,
            "rule_count": n_rules,
            "baskets_count": n_baskets,
            "model_version": version,
            "status": "TRAINED",
        },
    }
