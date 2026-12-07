"""Demo FP-Growth pakai data transaksi nyata dari Olsera."""

import sys
from pathlib import Path

import pandas as pd

from app.services.miner import mine_rules, recommend_for_cart

EXCEL = r"C:\Users\muham\Downloads\Item Penjualan berdasarkan Tanggal-2026-11-06__2026-12-05.xlsx"

# --- Load & bentuk baskets ---
df = pd.read_excel(EXCEL)
df = df[df["order status"] == "Z"]  # hanya yang completed
df = df[~df["item name"].str.upper().isin(["CUSTOM", "ROUNDING"])]

basket_map = (
    df.groupby("order no")["item name"]
    .apply(lambda x: list(x.unique()))
    .to_dict()
)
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
print(f"Rentang: {timed_baskets[0][0]} → {timed_baskets[-1][0]}")
print()

# --- FP-Growth ---
rules = mine_rules(baskets, min_support=0.03, min_confidence=0.1, min_lift=1.0)
print(f"Rules ditemukan: {len(rules)}")
print()
print("=== Top 10 Rules (data nyata) ===")
for r in rules[:10]:
    print(f"  {set(r.antecedent)} → {r.consequent}  conf={r.confidence:.2f}  lift={r.lift:.2f}  sup={r.support:.3f}")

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
from app.services.evaluate import evaluate
metrics = evaluate(timed_baskets, holdout_ratio=0.2, min_support=0.03, min_confidence=0.1, min_lift=1.0, k=3)
print(f"  HitRate@3        : {metrics.hit_rate_at_k:.4f}")
print(f"  Precision@3      : {metrics.precision_at_k:.4f}")
print(f"  Baseline (popular): {metrics.baseline_hit_rate_at_k:.4f}")
print(f"  Coverage         : {metrics.coverage:.4f}")
print(f"  Train / Holdout  : {metrics.train_size} / {metrics.holdout_size}")
print(f"  Rules            : {metrics.rule_count}")
