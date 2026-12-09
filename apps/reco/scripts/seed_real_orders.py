"""Seed data transaksi nyata dari 'Item Penjualan berdasarkan Tanggal' ke DB.

Format input: per-item (satu baris = satu menu dalam satu order)
Kolom kunci: order no, order time, item name, item group, qty, price, order status

Jalanin setelah pnpm db:seed:
    python -m scripts.seed_real_orders --excel path/to/file.xlsx --outlet-slug matwona
"""

from __future__ import annotations

import argparse
import uuid
from datetime import UTC

import pandas as pd
from sqlalchemy import create_engine, text

# Pemetaan nama item Olsera (lowercase) → nama di catalog DB (lowercase).
# Diperlukan karena konvensi penamaan berbeda antara Olsera dan seed catalog.
OLSERA_TO_DB: dict[str, str] = {
    "reg nasi tuna sambal matah": "matwona sambal matah reguler",
    "reg nasi tuna dabu dabu": "matwona sambal dabu-dabu reguler",
    "reg nasi tuna lada garam": "matwona lada garam reguler",
    "jumbo nasi tuna sambal matah": "matwona sambal matah jumbo",
    "jumbo nasi tuna dabu dabu": "matwona sambal dabu-dabu jumbo",
    "jumbo nasi tuna lada garam": "matwona lada garam jumbo",
    "reg matwona mayo": "matwona mayo reguler",
    "jumbo matwona mayo": "matwona mayo jumbo",
    "chilli oil bakmie ayam kampung lada garam": "bakmie chilli oil ayam kampung lada garam",
    "bakmie ayam kampung lada garam": "bakmie chilli oil ayam kampung lada garam",
    "chilli oil bakmie tuna lada garam": "bakmie chilli oil tuna lada garam",
    "bakmie tuna lada garam": "bakmie chilli oil tuna lada garam",
    "bakmie abon ayam": "bakmie abon ayam kampung",
    "paket nasi telur barendo dabu dabu": "paket nasi telur barendo dabu-dabu",
    "paket nasi telur barendo sambal matah": "paket nasi telur barendo matah",
    "soft cookies": "soft cookies chocolate",
    "es kopi susu": "kopi susu classic ice",
    "kopi susu panas": "kopi susu classic",
    "kopi susu butter panas": "kopi susu butter",
    "es kopi hitam": "kopi hitam classic ice",
    "kopi hitam panas": "kopi hitam classic",
    "black milk tea panas": "black milk tea hot",
    "ice black milk tea": "black milk tea ice",
    "ice lemonade": "ice lemon",
    "es lemon tea": "ice lemon tea",
    "teh lemon panas": "hot lemon tea",
    "es teh manis": "sweet iced tea",
    "teh manis panas": "hot sweet tea",
    "es teh tawar": "plain iced tea",
    "teh tawar panas": "hot plain tea",
    "xtra tuna dabu": "xtra twona dabu",
    "xtra tuna matah": "xtra twona matah",
    "xtra jukut": "jukut goreng",
    "mineral water": "air mineral",
}


def load_excel(path: str) -> pd.DataFrame:
    df = pd.read_excel(path)
    df = df[df["order status"] == "Z"]
    df = df[~df["item name"].str.upper().str.strip().isin(["CUSTOM", "ROUNDING"])]
    df["order time"] = pd.to_datetime(df["order time"], utc=True)
    return df


def build_item_map(engine, outlet_id: str) -> dict[str, str]:
    with engine.connect() as conn:
        rows = conn.execute(
            text("""
            SELECT name, id::text FROM menu_items
            WHERE outlet_id = :oid AND is_archived = false
        """),
            {"oid": outlet_id},
        ).fetchall()
    return {name.strip().lower(): item_id for name, item_id in rows}


def seed(engine, outlet_id: str, df: pd.DataFrame, item_map: dict[str, str]) -> int:
    inserted = skipped = 0
    orders = df.groupby("order no")

    with engine.begin() as conn:
        for order_no, group in orders:
            ts = group["order time"].iloc[0]
            if ts.tzinfo is None:
                ts = ts.replace(tzinfo=UTC)

            items = []
            for _, row in group.iterrows():
                raw_name = str(row["item name"]).strip()
                lookup = OLSERA_TO_DB.get(raw_name.lower(), raw_name.lower())
                item_id = item_map.get(lookup)
                if item_id:
                    items.append((item_id, raw_name, int(row["qty"]), int(row["price"])))

            if not items:
                skipped += 1
                continue

            order_id = str(uuid.uuid4())
            subtotal = sum(qty * price for _, _, qty, price in items)
            order_code = f"OLS-{str(order_no)[-8:]}"

            result = conn.execute(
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
                    'OLSERA_IMPORT', :ts, :ts, :ts
                )
                ON CONFLICT (order_code) DO NOTHING
                RETURNING id
            """),
                {
                    "id": uuid.UUID(order_id),
                    "code": order_code,
                    "outlet_id": uuid.UUID(outlet_id),
                    "subtotal": subtotal,
                    "ts": ts,
                },
            )

            row_returned = result.fetchone()
            if not row_returned:
                # Order sudah ada, skip agar tidak timbul FK violation di order_items
                skipped += 1
                continue
            actual_order_id = str(row_returned[0])

            for item_id, name, qty, price in items:
                conn.execute(
                    text("""
                    INSERT INTO order_items (
                        id, order_id, menu_item_id, item_name_snapshot,
                        quantity, unit_price, discount_amount, line_total, created_at
                    ) VALUES (
                        :id, :order_id, :item_id, :name,
                        :qty, :price, 0, :total, :ts
                    )
                """),
                    {
                        "id": uuid.UUID(str(uuid.uuid4())),
                        "order_id": uuid.UUID(actual_order_id),
                        "item_id": uuid.UUID(item_id),
                        "name": name,
                        "qty": qty,
                        "price": price,
                        "total": qty * price,
                        "ts": ts,
                    },
                )
            inserted += 1

    return inserted, skipped


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--excel", required=True)
    parser.add_argument("--outlet-slug", default="matwona")
    parser.add_argument("--db-url", default=None)
    args = parser.parse_args()

    from app.config import settings

    db_url = args.db_url or settings.reco_database_url
    engine = create_engine(db_url, pool_pre_ping=True)

    with engine.connect() as conn:
        row = conn.execute(
            text("SELECT id::text FROM outlets WHERE slug = :slug"), {"slug": args.outlet_slug}
        ).fetchone()
        if not row:
            raise SystemExit(f"Outlet '{args.outlet_slug}' tidak ditemukan.")
        outlet_id = row[0]
    print(f"Outlet: {args.outlet_slug} ({outlet_id})")

    df = load_excel(args.excel)
    print(f"Rows valid: {len(df)}, order unik: {df['order no'].nunique()}")

    item_map = build_item_map(engine, outlet_id)
    print(f"Menu items di DB: {len(item_map)}")

    inserted, skipped = seed(engine, outlet_id, df, item_map)
    print(f"Selesai. {inserted} order diinsert, {skipped} order dilewati (item ga cocok).")


if __name__ == "__main__":
    main()
