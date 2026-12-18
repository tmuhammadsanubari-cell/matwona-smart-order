from unittest.mock import patch

from fastapi.testclient import TestClient

from app.config import settings
from app.main import app


def test_sync_cache_only_when_insufficient_baskets():
    client = TestClient(app)
    sample_baskets = [("2026-12-18T10:00:00", ["a", "b"])] * 3
    popular = {"MORNING": [], "LUNCH": ["a"], "AFTERNOON": [], "DINNER": []}
    with (
        patch("app.db.load_baskets_with_time", return_value=sample_baskets),
        patch("app.db.load_active_rules", return_value=[]),
        patch("app.db.load_popular_by_slot", return_value=popular),
    ):
        resp = client.post(
            "/internal/sync?outlet_id=11111111-1111-1111-1111-111111111111",
            headers={"X-Internal-Key": settings.reco_internal_key},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["success"] is True
        assert body["data"]["status"] == "CACHE_SYNCED_ONLY"
        assert body["data"]["trained"] is False
        assert body["data"]["baskets_count"] == 3


def test_sync_trains_when_baskets_sufficient():
    client = TestClient(app)
    baskets = [(f"2026-12-{10 + (i % 8):02d}T12:00:00", ["tuna", "es-teh"]) for i in range(15)]
    popular = {"MORNING": [], "LUNCH": ["tuna"], "AFTERNOON": [], "DINNER": []}
    with (
        patch("app.db.load_baskets_with_time", return_value=baskets),
        patch("app.db.save_training_result") as save_mock,
        patch("app.db.load_active_rules", return_value=[]),
        patch("app.db.load_popular_by_slot", return_value=popular),
    ):
        resp = client.post(
            "/internal/sync?outlet_id=11111111-1111-1111-1111-111111111111",
            headers={"X-Internal-Key": settings.reco_internal_key},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["data"]["status"] == "TRAINED"
        assert body["data"]["trained"] is True
        assert body["data"]["baskets_count"] == 15
        assert save_mock.called
