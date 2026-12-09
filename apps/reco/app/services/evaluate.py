"""Evaluasi offline model FP-Growth dengan time-based holdout split (ADR-0003, FR-015).

Metrik: HitRate@K, Precision@K, Coverage, dibanding baseline popularitas.
"""

from __future__ import annotations

import random
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass

from app.services.miner import mine_rules, recommend_for_cart


@dataclass
class EvalMetrics:
    hit_rate_at_k: float
    precision_at_k: float
    baseline_hit_rate_at_k: float
    coverage: float
    train_size: int
    holdout_size: int
    rule_count: int


def evaluate(
    timed_baskets: Sequence[tuple[str, list[str]]],
    holdout_ratio: float = 0.2,
    min_support: float = 0.01,
    min_confidence: float = 0.2,
    min_lift: float = 1.0,
    k: int = 3,
    seed: int = 42,
) -> EvalMetrics:
    """Evaluasi holdout berbasis waktu: 80% terlama untuk training, 20% terbaru untuk test.

    Untuk setiap basket di holdout, sembunyikan 1 item acak → cek apakah model memprediksinya
    dalam top-K rekomendasi.
    """
    random.seed(seed)

    sorted_baskets = sorted(timed_baskets, key=lambda x: x[0])
    split = max(1, int(len(sorted_baskets) * (1 - holdout_ratio)))

    train = [b for _, b in sorted_baskets[:split]]
    holdout = [b for _, b in sorted_baskets[split:]]

    rules = mine_rules(
        train, min_support=min_support, min_confidence=min_confidence, min_lift=min_lift
    )

    counter: Counter[str] = Counter(item for b in train for item in b)
    baseline_top = [item for item, _ in counter.most_common(k)]

    all_items = {item for b in train + holdout for item in b}
    covered = {r.consequent for r in rules}

    hits = 0
    baseline_hits = 0
    precision_sum = 0.0
    evaluated = 0

    for basket in holdout:
        if len(basket) < 2:
            continue
        idx = random.randint(0, len(basket) - 1)
        hidden = basket[idx]
        cart = [item for i, item in enumerate(basket) if i != idx]

        recos = [item for item, _ in recommend_for_cart(rules, cart, limit=k)]

        if hidden in recos:
            hits += 1
            precision_sum += 1 / k
        if hidden in baseline_top:
            baseline_hits += 1

        evaluated += 1

    if evaluated == 0:
        return EvalMetrics(0.0, 0.0, 0.0, 0.0, len(train), 0, len(rules))

    return EvalMetrics(
        hit_rate_at_k=round(hits / evaluated, 4),
        precision_at_k=round(precision_sum / evaluated, 4),
        baseline_hit_rate_at_k=round(baseline_hits / evaluated, 4),
        coverage=round(len(covered) / len(all_items), 4) if all_items else 0.0,
        train_size=len(train),
        holdout_size=evaluated,
        rule_count=len(rules),
    )
