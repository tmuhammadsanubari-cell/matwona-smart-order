"""Evaluate the team's Olsera transaction export without changing any database.

Run from apps/reco:
    uv run python -m scripts.demo_reco --excel /path/to/shared-export.xlsx
"""

import argparse
from pathlib import Path

import pandas as pd

from app.services.evaluate import evaluate
from app.services.miner import mine_rules, recommend_for_cart


def run_demo(excel: Path) -> None:
    # --- Load & bentuk baskets ---
    df = pd.read_excel(excel)
    required = {"order status", "item name", "order no", "order time"}
    missing = required.difference(df.columns)
    if missing:
        raise ValueError("Kolom transaksi tidak lengkap: " + ", ".join(sorted(missing)))
    df = df[df["order status"] == "Z"]  # hanya yang completed
    df = df[~df["item name"].str.upper().isin(["CUSTOM", "ROUNDING"])]

    basket_map = df.groupby("order no")["item name"].apply(lambda x: list(x.unique())).to_dict()
    baskets = [items for items in basket_map.values() if len(items) >= 2]
    timed_baskets = []
    ts_map = df.groupby("order no")["order time"].first()
    for order_no, items in basket_map.items():
        if len(items) >= 2:
            ts = str(ts_map[order_no])[:19]
            timed_baskets.append((ts, items))
    timed_baskets.sort(key=lambda x: x[0])

    print(f"Total order: {len(basket_map)}")
    print(f"Basket >= 2 item: {len(baskets)}")
    if not timed_baskets:
        print("Tidak ada transaksi valid dengan minimal dua item; evaluasi tidak dijalankan.")
        return
    print(f"Rentang: {timed_baskets[0][0]} → {timed_baskets[-1][0]}")
    print()

    # --- FP-Growth ---
    rules = mine_rules(baskets, min_support=0.03, min_confidence=0.1, min_lift=1.0)
    print(f"Rules ditemukan: {len(rules)}")
    print()
    print("=== Top 10 Rules (data nyata) ===")
    for r in rules[:10]:
        print(
            f"  {set(r.antecedent)} → {r.consequent}  "
            f"conf={r.confidence:.2f}  lift={r.lift:.2f}  sup={r.support:.3f}"
        )

    # --- Simulasi keranjang ---
    print()
    print("=== Simulasi Rekomendasi ===")
    test_carts = [
        ["Sourdough Tuna Melt"],
        ["REG Nasi Tuna Dabu Dabu"],
        ["Chilli Oil Bakmie Tuna Lada Garam"],
        ["Bakmie Ayam Kampung Lada Garam", "Es Kopi Susu"],
        ["Jumbo Nasi Tuna Dabu Dabu", "Mineral Water"],
    ]
    for cart in test_carts:
        recos = recommend_for_cart(rules, cart=cart, limit=3)
        print(f"\nKeranjang: {cart}")
        if recos:
            for item, rule in recos:
                print(f"  → {item}  (conf={rule.confidence:.2f}, lift={rule.lift:.2f})")
        else:
            print("  → (tidak ada rule, tampil popular slot)")

    # --- Evaluasi holdout ---
    print()
    print("=== Evaluasi Holdout (20% terbaru) ===")

    metrics = evaluate(
        timed_baskets, holdout_ratio=0.2, min_support=0.03, min_confidence=0.1, min_lift=1.0, k=3
    )
    print(f"  HitRate@3        : {metrics.hit_rate_at_k:.4f}")
    print(f"  Precision@3      : {metrics.precision_at_k:.4f}")
    print(f"  Baseline (popular): {metrics.baseline_hit_rate_at_k:.4f}")
    print(f"  Coverage         : {metrics.coverage:.4f}")
    print(f"  Train / Holdout  : {metrics.train_size} / {metrics.holdout_size}")
    print(f"  Rules            : {metrics.rule_count}")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--excel", type=Path, required=True, help="Shared Olsera per-order XLSX export"
    )
    args = parser.parse_args(argv)
    if not args.excel.is_file():
        parser.error(f"File transaksi tidak ditemukan: {args.excel}")
    try:
        run_demo(args.excel)
    except (ValueError, OSError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
