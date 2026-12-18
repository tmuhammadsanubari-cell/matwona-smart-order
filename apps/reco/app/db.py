"""Akses database untuk reco service.

Hanya membaca tabel transaksi (orders, order_items, menu_items).
Hanya menulis ke recommendation_rules dan recommendation_models.
Skema dikelola Prisma di apps/api — jangan ALTER TABLE dari sini.
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine

from app.config import settings
from app.services.miner import Rule

_engine: Engine | None = None


def get_engine() -> Engine:
    global _engine
    if _engine is None:
        _engine = create_engine(settings.reco_database_url, pool_pre_ping=True)
    return _engine


def load_baskets(outlet_id: str, window_days: int = 180) -> list[list[str]]:
    """Muat keranjang per pesanan sebagai list menu_item_id aktif yang unik."""
    return _load_baskets_grouped(outlet_id, window_days)


def _load_baskets_grouped(outlet_id: str, window_days: int) -> list[list[str]]:
    sql = text("""
        SELECT o.id::text, oi.menu_item_id::text
        FROM   order_items oi
        JOIN   orders o ON o.id = oi.order_id
        JOIN   menu_items mi ON mi.id = oi.menu_item_id
        WHERE  o.outlet_id      = :outlet_id
          AND  o.payment_status = 'PAID'
          AND  o.status         != 'CANCELLED'
          AND  mi.is_archived   = false
          AND  o.created_at     >= now() - MAKE_INTERVAL(days => :days)
        ORDER  BY o.created_at, o.id
    """)
    basket_map: dict[str, list[str]] = {}
    with get_engine().connect() as conn:
        for order_id, item_id in conn.execute(sql, {"outlet_id": outlet_id, "days": window_days}):
            bucket = basket_map.setdefault(order_id, [])
            if item_id not in bucket:
                bucket.append(item_id)
    return [items for items in basket_map.values() if len(items) >= 2]


def load_baskets_with_time(outlet_id: str, window_days: int = 180) -> list[tuple[str, list[str]]]:
    """Muat keranjang (minimal 2 item aktif berbeda) beserta timestamp untuk evaluasi holdout."""
    sql = text("""
        SELECT o.id::text,
               to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') AS ts,
               oi.menu_item_id::text
        FROM   order_items oi
        JOIN   orders o ON o.id = oi.order_id
        JOIN   menu_items mi ON mi.id = oi.menu_item_id
        WHERE  o.outlet_id      = :outlet_id
          AND  o.payment_status = 'PAID'
          AND  o.status         != 'CANCELLED'
          AND  mi.is_archived   = false
          AND  o.created_at     >= now() - MAKE_INTERVAL(days => :days)
        ORDER  BY o.created_at, o.id
    """)
    basket_map: dict[str, tuple[str, list[str]]] = {}
    with get_engine().connect() as conn:
        for order_id, ts, item_id in conn.execute(
            sql, {"outlet_id": outlet_id, "days": window_days}
        ):
            if order_id not in basket_map:
                basket_map[order_id] = (ts, [])
            if item_id not in basket_map[order_id][1]:
                basket_map[order_id][1].append(item_id)
    return [(ts, items) for ts, items in basket_map.values() if len(items) >= 2]


def load_active_rules(outlet_id: str) -> list[Rule]:
    """Muat rule aktif dari DB (hanya untuk item yang tidak diarsipkan)."""
    sql = text("""
        SELECT r.antecedent_item_ids, r.consequent_item_id,
               r.support, r.confidence, r.lift
        FROM   recommendation_rules r
        JOIN   menu_items mi ON mi.id = r.consequent_item_id
        WHERE  r.outlet_id    = :outlet_id
          AND  r.is_active    = true
          AND  mi.is_archived = false
        ORDER  BY r.confidence * r.lift DESC
    """)
    rules = []
    with get_engine().connect() as conn:
        for row in conn.execute(sql, {"outlet_id": outlet_id}):
            rules.append(
                Rule(
                    antecedent=frozenset(str(uid) for uid in row[0]),
                    consequent=str(row[1]),
                    support=float(row[2]),
                    confidence=float(row[3]),
                    lift=float(row[4]),
                )
            )
    return rules


def load_popular_by_slot(
    outlet_id: str, window_days: int = 30, limit: int = 10
) -> dict[str, list[str]]:
    """Muat item aktif terpopuler per slot waktu (MORNING, LUNCH, AFTERNOON, DINNER)."""
    sql = text("""
        SELECT slot, menu_item_id::text
        FROM (
            SELECT
                CASE
                    WHEN EXTRACT(HOUR FROM o.created_at AT TIME ZONE 'Asia/Jakarta')
                        BETWEEN 6 AND 9 THEN 'MORNING'
                    WHEN EXTRACT(HOUR FROM o.created_at AT TIME ZONE 'Asia/Jakarta')
                        BETWEEN 10 AND 14 THEN 'LUNCH'
                    WHEN EXTRACT(HOUR FROM o.created_at AT TIME ZONE 'Asia/Jakarta')
                        BETWEEN 15 AND 17 THEN 'AFTERNOON'
                    ELSE 'DINNER'
                END AS slot,
                oi.menu_item_id,
                SUM(oi.quantity) AS freq,
                ROW_NUMBER() OVER (
                    PARTITION BY
                        CASE
                            WHEN EXTRACT(HOUR FROM o.created_at AT TIME ZONE 'Asia/Jakarta')
                                BETWEEN 6 AND 9 THEN 'MORNING'
                            WHEN EXTRACT(HOUR FROM o.created_at AT TIME ZONE 'Asia/Jakarta')
                                BETWEEN 10 AND 14 THEN 'LUNCH'
                            WHEN EXTRACT(HOUR FROM o.created_at AT TIME ZONE 'Asia/Jakarta')
                                BETWEEN 15 AND 17 THEN 'AFTERNOON'
                            ELSE 'DINNER'
                        END
                    ORDER BY SUM(oi.quantity) DESC
                ) AS rn
            FROM   order_items oi
            JOIN   orders o ON o.id = oi.order_id
            JOIN   menu_items mi ON mi.id = oi.menu_item_id
            WHERE  o.outlet_id      = :outlet_id
              AND  o.payment_status = 'PAID'
              AND  o.status         != 'CANCELLED'
              AND  mi.is_archived   = false
              AND  mi.is_available  = true
              AND  o.created_at     >= now() - MAKE_INTERVAL(days => :days)
            GROUP  BY slot, oi.menu_item_id
        ) ranked
        WHERE rn <= :limit
        ORDER BY slot, rn
    """)
    result: dict[str, list[str]] = {"MORNING": [], "LUNCH": [], "AFTERNOON": [], "DINNER": []}
    with get_engine().connect() as conn:
        for slot, item_id in conn.execute(
            sql, {"outlet_id": outlet_id, "days": window_days, "limit": limit}
        ):
            result[slot].append(item_id)
    return result


def load_top_items(outlet_id: str, window_days: int = 30, limit: int = 10) -> list[str]:
    """Fallback: item aktif paling sering dibeli tanpa filter slot."""
    sql = text("""
        SELECT oi.menu_item_id::text
        FROM   order_items oi
        JOIN   orders o ON o.id = oi.order_id
        JOIN   menu_items mi ON mi.id = oi.menu_item_id
        WHERE  o.outlet_id      = :outlet_id
          AND  o.payment_status = 'PAID'
          AND  o.status         != 'CANCELLED'
          AND  mi.is_archived   = false
          AND  mi.is_available  = true
          AND  o.created_at     >= now() - MAKE_INTERVAL(days => :days)
        GROUP  BY oi.menu_item_id
        ORDER  BY SUM(oi.quantity) DESC
        LIMIT  :limit
    """)
    with get_engine().connect() as conn:
        return [
            row[0]
            for row in conn.execute(
                sql, {"outlet_id": outlet_id, "days": window_days, "limit": limit}
            )
        ]


def save_training_result(
    outlet_id: str,
    rules: list[Rule],
    metrics: dict[str, Any],
    model_version: str,
    params: dict[str, Any] | None = None,
    duration_ms: int = 0,
) -> None:
    """Simpan hasil training ke DB. Nonaktifkan rule lama hanya jika ada rule baru."""
    import json as _json

    with get_engine().begin() as conn:
        if rules:
            conn.execute(
                text("""
                UPDATE recommendation_rules
                SET    is_active = false
                WHERE  outlet_id = :outlet_id
            """),
                {"outlet_id": uuid.UUID(outlet_id)},
            )

        conn.execute(
            text("""
            INSERT INTO recommendation_models
                (model_version, outlet_id, transaction_count, rule_count,
                 params, metrics, duration_ms, created_at)
            VALUES
                (:model_version, :outlet_id, :transaction_count, :rule_count,
                 :params, :metrics, :duration_ms, now())
            ON CONFLICT (model_version) DO UPDATE
                SET rule_count = EXCLUDED.rule_count,
                    metrics    = EXCLUDED.metrics,
                    duration_ms = EXCLUDED.duration_ms
        """),
            {
                "model_version": model_version,
                "outlet_id": uuid.UUID(outlet_id),
                "transaction_count": metrics.get("trainSize", 0) + metrics.get("holdoutSize", 0),
                "rule_count": len(rules),
                "params": _json.dumps(params or {}),
                "metrics": _json.dumps(metrics),
                "duration_ms": duration_ms,
            },
        )

        for rule in rules:
            antecedent_uuids = [uuid.UUID(str(x)) for x in rule.antecedent]
            conn.execute(
                text("""
                INSERT INTO recommendation_rules
                    (id, outlet_id, model_version, antecedent_item_ids, consequent_item_id,
                     support, confidence, lift, score, is_active, rule_type, created_at)
                VALUES
                    (:id, :outlet_id, :model_version, :antecedent, :consequent,
                     :support, :confidence, :lift, :score, true,
                     CAST(:rule_type AS "RecoRuleType"),
                     now())
            """),
                {
                    "id": uuid.uuid4(),
                    "outlet_id": uuid.UUID(outlet_id),
                    "model_version": model_version,
                    "antecedent": antecedent_uuids,
                    "consequent": uuid.UUID(str(rule.consequent)),
                    "support": rule.support,
                    "confidence": rule.confidence,
                    "lift": rule.lift,
                    "score": round(rule.confidence * rule.lift, 4),
                    "rule_type": "ASSOCIATION",
                },
            )


def get_active_outlet_ids() -> list[str]:
    """Ambil semua outlet untuk keperluan scheduled retrain harian."""
    sql = text("SELECT id::text FROM outlets")
    with get_engine().connect() as conn:
        return [row[0] for row in conn.execute(sql)]
