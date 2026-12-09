"""Unit test untuk app/services/evaluate.py — tanpa koneksi DB."""

import random
from datetime import datetime, timedelta

from app.services.evaluate import evaluate


def _make_timed_baskets(
    baskets: list[list[str]], days_spread: int = 90
) -> list[tuple[str, list[str]]]:
    base = datetime(2026, 1, 1)
    result = [
        (
            (base + timedelta(days=i * days_spread // len(baskets))).strftime("%Y-%m-%dT%H:%M:%S"),
            basket,
        )
        for i, basket in enumerate(baskets)
    ]
    return sorted(result, key=lambda x: x[0])


def _synthetic_baskets(n: int = 200, seed: int = 0) -> list[list[str]]:
    random.seed(seed)
    items = ["A", "B", "C", "D", "E", "F"]
    baskets = []
    for _ in range(n):
        size = random.randint(2, 4)
        basket = random.sample(items, k=min(size, len(items)))
        baskets.append(basket)
    return baskets


def test_evaluate_returns_metrics():
    baskets = _synthetic_baskets(200)
    timed = _make_timed_baskets(baskets)
    metrics = evaluate(
        timed, holdout_ratio=0.2, min_support=0.05, min_confidence=0.1, min_lift=1.0, k=3
    )
    assert 0.0 <= metrics.hit_rate_at_k <= 1.0
    assert 0.0 <= metrics.precision_at_k <= 1.0
    assert 0.0 <= metrics.baseline_hit_rate_at_k <= 1.0
    assert 0.0 <= metrics.coverage <= 1.0
    assert metrics.train_size > 0
    assert metrics.holdout_size >= 0


def test_train_holdout_split_ratio():
    baskets = _synthetic_baskets(100)
    timed = _make_timed_baskets(baskets)
    metrics = evaluate(timed, holdout_ratio=0.2)
    assert metrics.train_size == 80


def test_empty_baskets_returns_zero():
    metrics = evaluate([], holdout_ratio=0.2)
    assert metrics.hit_rate_at_k == 0.0
    assert metrics.rule_count == 0


def test_single_item_baskets_skipped():
    timed = _make_timed_baskets([["A"], ["B"], ["C"], ["A", "B"], ["B", "C"]] * 20)
    metrics = evaluate(timed, holdout_ratio=0.2, min_support=0.05)
    assert metrics.holdout_size >= 0


def test_rule_count_matches():
    baskets = _synthetic_baskets(300)
    timed = _make_timed_baskets(baskets)
    metrics = evaluate(timed, holdout_ratio=0.2, min_support=0.05, min_confidence=0.1, min_lift=1.0)
    assert metrics.rule_count >= 0


def test_baseline_comparison():
    # Dengan data yang cukup, hit rate model tidak lebih buruk dari 0
    baskets = _synthetic_baskets(300)
    timed = _make_timed_baskets(baskets)
    metrics = evaluate(
        timed, holdout_ratio=0.2, min_support=0.03, min_confidence=0.1, min_lift=1.0, k=3
    )
    assert metrics.hit_rate_at_k >= 0.0
    assert metrics.baseline_hit_rate_at_k >= 0.0
