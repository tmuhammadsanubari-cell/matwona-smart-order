from datetime import datetime

from fastapi import Depends, FastAPI, Header, HTTPException

from app.config import settings
from app.services.miner import Rule, recommend_for_cart
from app.services.popularity import time_slot

app = FastAPI(
    title="Matwona Reco Service",
    description="Rekomendasi menu: FP-Growth (sering dibeli bersama) + popularitas per slot waktu.",
    version="0.1.0",
)

# Cache per outlet_id: (rules, popular_by_slot)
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


@app.get("/health")
def health() -> dict:
    return {"success": True, "data": {"status": "ok", "service": "reco"}}


@app.get("/internal/recommend", dependencies=[Depends(require_internal_key)])
def recommend(outlet_id: str, cart_item_ids: str = "", limit: int = 3) -> dict:
    """Rekomendasi menu: FP-Growth association rules, fallback popularitas per slot waktu WIB."""
    now = datetime.now()
    current_slot = time_slot(now)
    cart = [it.strip() for it in cart_item_ids.split(",") if it.strip()]

    try:
        rules, popular = _load_cache(outlet_id)
    except Exception:
        rules, popular = [], {}

    recos = []
    if cart and rules:
        for consequent, rule in recommend_for_cart(rules, cart=cart, limit=limit):
            recos.append({
                "menu_item_id": consequent,
                "source": "CART_ASSOCIATION",
                "score": round(rule.score, 3),
                "confidence": round(rule.confidence, 3),
                "lift": round(rule.lift, 3),
            })

    if len(recos) < limit:
        slot_items = popular.get(current_slot, popular.get("LUNCH", []))
        for item_id in slot_items:
            if item_id not in cart and not any(r["menu_item_id"] == item_id for r in recos):
                recos.append({
                    "menu_item_id": item_id,
                    "source": "POPULAR_NOW",
                    "time_slot": current_slot,
                    "score": 1.0,
                })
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


@app.post("/internal/train", dependencies=[Depends(require_internal_key)])
def train(outlet_id: str) -> dict:
    """Training ulang FP-Growth dari data transaksi DB, simpan rule aktif."""
    from app.db import load_baskets_with_time, save_training_result
    from app.services.evaluate import evaluate

    now = datetime.now()
    model_version = f"fpg-{now.strftime('%Y%m%d-%H%M')}"

    timed_baskets = load_baskets_with_time(outlet_id, window_days=settings.reco_training_window_days)
    if len(timed_baskets) < 10:
        raise HTTPException(status_code=422, detail="Data transaksi tidak cukup untuk training (min. 10 basket).")

    metrics_obj = evaluate(
        timed_baskets,
        holdout_ratio=settings.reco_holdout_ratio,
        min_support=settings.reco_min_support,
        min_confidence=settings.reco_min_confidence,
        min_lift=settings.reco_min_lift,
    )

    from app.services.miner import mine_rules
    train_baskets = [b for _, b in sorted(timed_baskets, key=lambda x: x[0])[:int(len(timed_baskets) * (1 - settings.reco_holdout_ratio))]]
    rules = mine_rules(train_baskets, min_support=settings.reco_min_support, min_confidence=settings.reco_min_confidence, min_lift=settings.reco_min_lift)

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
    save_training_result(outlet_id, rules, metrics_dict, model_version, params=params_dict)

    # Invalidasi cache supaya /recommend pakai rule baru
    _cache.pop(outlet_id, None)

    return {
        "success": True,
        "data": {
            "outlet_id": outlet_id,
            "model_version": model_version,
            "rule_count": len(rules),
            "metrics": metrics_dict,
            "status": "TRAINED",
        },
    }

