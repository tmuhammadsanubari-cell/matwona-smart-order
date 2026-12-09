"""Seed data transaksi sintetis ke DB dari file Excel Olsera.

Karena Olsera API belum tersedia dan format export yang ada (Penjualan berdasarkan SKU)
tidak memiliki data per transaksi, script ini generate basket sintetis realistis
berdasarkan distribusi frekuensi dari kolom `total sales order` di Excel.

Hasilnya diinsert sebagai Order + OrderItem dengan source = OLSERA_IMPORT.

Jalankan setelah pnpm db:seed (supaya menu items sudah ada di DB):
    uv run python scripts/seed_synthetic_orders.py --excel path/to/file.xlsx --outlet-slug matwona
"""

from __future__ import annotations

import argparse
import random
import uuid
from datetime import UTC, datetime, timedelta

import pandas as pd
from sqlalchemy import create_engine, text

SLOT_HOURS = {
    "MORNING": (6, 10),
    "LUNCH": (11, 14),
    "AFTERNOON": (15, 17),
    "DINNER": (18, 22),
}

MEAL_GROUPS = {"Bakmie", "Nasi", "Sourdough"}
DRINK_GROUPS = {"Kopi", "Teh", "Minuman Lainnya"}


def load_excel(path: str) -> pd.DataFrame:
    df = pd.read_excel(path)
    df.columns = [c.strip().lower().replace(" ", "_") for c in df.columns]
    freq_col = next((c for c in df.columns if "sales_order" in c or "order" in c), None)
    group_col = next((c for c in df.columns if c == "group"), None)
    if freq_col is None:
        raise ValueError(f"Kolom frekuensi tidak ditemukan. Kolom tersedia: {df.columns.tolist()}")
    df = df.rename(columns={freq_col: "freq", "product": "product"})
    if group_col:
        df = df.rename(columns={group_col: "group"})
    df["freq"] = pd.to_numeric(df["freq"], errors="coerce").fillna(1).astype(int)
    df = df[
        df["product"].notna()
        & (df["product"].str.strip() != "")
        & (df["product"].str.upper() != "CUSTOM")
    ]
    return df


def build_item_map(engine, outlet_id: str) -> dict[str, str]:
    """Mapping nama produk → menu_item_id UUID dari DB."""
    rows = (
        engine.connect()
        .execute(
            text("""
        SELECT mi.name, mi.id::text
        FROM   menu_items mi
        JOIN   outlets o ON o.id = mi.outlet_id
        WHERE  o.id = :outlet_id AND mi.is_archived = false
    """),
            {"outlet_id": outlet_id},
        )
        .fetchall()
    )
    return {name.strip().lower(): item_id for name, item_id in rows}


def match_items(df: pd.DataFrame, item_map: dict[str, str]) -> pd.DataFrame:
    """Cocokkan nama Excel ke menu_item_id di DB (case-insensitive)."""
    df = df.copy()
    df["item_id"] = df["product"].str.strip().str.lower().map(item_map)
    unmatched = df[df["item_id"].isna()]["product"].tolist()
    if unmatched:
        print(f"  [WARN] {len(unmatched)} produk tidak cocok di DB: {unmatched[:5]}...")
    return df[df["item_id"].notna()].reset_index(drop=True)


def pick_weighted(
    items: list[str], weights: list[int], n: int = 1, replace: bool = False
) -> list[str]:
    total = sum(weights)
    probs = [w / total for w in weights]
    return list(
        random.choices(items, weights=probs, k=n)
        if replace
        else random.sample(items, k=min(n, len(items)))
    )


def generate_baskets(df: pd.DataFrame, n: int = 800) -> list[list[str]]:
    """Generate basket sintetis berbobot frekuensi dari Excel."""
    meals = (
        df[df.get("group", pd.Series()).isin(MEAL_GROUPS)]
        if "group" in df.columns
        else df.sample(0)
    )
    drinks = (
        df[df.get("group", pd.Series()).isin(DRINK_GROUPS)]
        if "group" in df.columns
        else df.sample(0)
    )

    if meals.empty or drinks.empty:
        # Fallback: semua produk tanpa grup
        meals = df.head(len(df) // 2)
        drinks = df.tail(len(df) - len(df) // 2)

    meal_ids = meals["item_id"].tolist()
    meal_w = meals["freq"].tolist()
    drink_ids = drinks["item_id"].tolist()
    drink_w = drinks["freq"].tolist()
    all_ids = df["item_id"].tolist()
    all_w = df["freq"].tolist()

    baskets = []
    for _ in range(n * 2):
        r = random.random()
        if r < 0.55:
            # Makanan + minuman (pola paling umum)
            basket = pick_weighted(meal_ids, meal_w) + pick_weighted(drink_ids, drink_w)
            if random.random() < 0.5:
                extra = pick_weighted(drink_ids, drink_w)
                basket += [e for e in extra if e not in basket]
        elif r < 0.70:
            # Makanan saja (kadang 2 orang)
            basket = pick_weighted(meal_ids, meal_w, n=random.choice([1, 2]), replace=True)
        elif r < 0.85:
            # Minuman saja
            basket = pick_weighted(drink_ids, drink_w, n=random.choice([1, 2]), replace=True)
        else:
            # Random mix
            basket = pick_weighted(all_ids, all_w, n=random.randint(2, 3), replace=True)

        basket_unique = list(dict.fromkeys(basket))
        if len(basket_unique) >= 2:
            baskets.append(basket_unique)
        if len(baskets) >= n:
            break

    return baskets


def random_timestamp(days_back: int = 90) -> datetime:
    slot = random.choice(list(SLOT_HOURS.values()))
    base = datetime.now(UTC) - timedelta(days=random.randint(0, days_back))
    hour = random.randint(slot[0], slot[1])
    return base.replace(hour=hour, minute=random.randint(0, 59), second=0, microsecond=0)


def seed(engine, outlet_id: str, baskets: list[list[str]], item_prices: dict[str, int]) -> int:
    inserted = 0
    with engine.begin() as conn:
        for i, basket in enumerate(baskets):
            order_id = str(uuid.uuid4())
            ts = random_timestamp()
            date_str = ts.strftime("%y%m%d")
            order_code = f"MTW-{date_str}-S{i + 1:04d}"
            subtotal = sum(item_prices.get(item_id, 20_000) for item_id in basket)

            conn.execute(
                text("""
                INSERT INTO orders (
                    id, order_code, outlet_id, table_id, customer_name,
                    status, payment_method, payment_status,
                    subtotal_amount, discount_amount, total_amount,
                    source, paid_at, created_at, updated_at
                ) VALUES (
                    :id, :code, :outlet_id, NULL, 'Pelanggan Olsera',
                    'COMPLETED', 'CASHIER', 'PAID',
                    :subtotal, 0, :subtotal,
                    'OLSERA_IMPORT', :paid_at, :created_at, :created_at
                )
                ON CONFLICT (order_code) DO NOTHING
            """),
                {
                    "id": order_id,
                    "code": order_code,
                    "outlet_id": outlet_id,
                    "subtotal": subtotal,
                    "paid_at": ts,
                    "created_at": ts,
                },
            )

            for item_id in basket:
                price = item_prices.get(item_id, 20_000)
                conn.execute(
                    text("""
                    INSERT INTO order_items (
                        id, order_id, menu_item_id, item_name_snapshot,
                        quantity, unit_price, discount_amount, line_total,
                        created_at
                    ) VALUES (
                        :id, :order_id, :item_id::uuid, 'Produk Olsera',
                        1, :price, 0, :price, :created_at
                    )
                """),
                    {
                        "id": str(uuid.uuid4()),
                        "order_id": order_id,
                        "item_id": item_id,
                        "price": price,
                        "created_at": ts,
                    },
                )
            inserted += 1
    return inserted


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed synthetic orders dari Excel Olsera")
    parser.add_argument("--excel", required=True, help="Path ke file Excel Olsera")
    parser.add_argument("--outlet-slug", default="matwona", help="Slug outlet")
    parser.add_argument("--count", type=int, default=800, help="Jumlah basket yang digenerate")
    parser.add_argument(
        "--days-back", type=int, default=90, help="Sebaran tanggal (hari ke belakang)"
    )
    parser.add_argument("--db-url", default=None, help="Override DATABASE_URL")
    args = parser.parse_args()

    from app.config import settings

    db_url = args.db_url or settings.reco_database_url
    engine = create_engine(db_url, pool_pre_ping=True)

    # Ambil outlet_id
    with engine.connect() as conn:
        row = conn.execute(
            text("SELECT id::text FROM outlets WHERE slug = :slug"), {"slug": args.outlet_slug}
        ).fetchone()
        if not row:
            raise SystemExit(f"Outlet '{args.outlet_slug}' tidak ditemukan di DB.")
        outlet_id = row[0]
    print(f"Outlet: {args.outlet_slug} ({outlet_id})")

    # Load Excel
    df = load_excel(args.excel)
    print(f"Excel: {len(df)} produk dimuat")

    # Match ke DB
    item_map = build_item_map(engine, outlet_id)
    df = match_items(df, item_map)
    print(f"Matched: {len(df)} produk cocok di DB")
    if df.empty:
        raise SystemExit("Tidak ada produk yang cocok. Pastikan seed DB sudah jalan.")

    # Ambil harga dari DB
    with engine.connect() as conn:
        prices = dict(
            conn.execute(
                text("SELECT id::text, price FROM menu_items WHERE outlet_id = :oid"),
                {"oid": outlet_id},
            ).fetchall()
        )

    # Generate & seed
    random.seed(42)
    baskets = generate_baskets(df, n=args.count)
    print(f"Basket sintetis: {len(baskets)}")

    inserted = seed(engine, outlet_id, baskets, prices)
    print(f"Selesai. {inserted} order berhasil diinsert.")


if __name__ == "__main__":
    main()
