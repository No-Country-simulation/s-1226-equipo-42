"""FastAPI contract, validation, rate-limit, and log-privacy tests (RF10, EC-02, RNF8, RNF10)."""

from __future__ import annotations

import json
import logging

import pytest
from fastapi.testclient import TestClient

from backend.api.main import create_app


@pytest.fixture()
def client() -> TestClient:
    app = create_app(rate_limit_enabled=False)
    with TestClient(app) as test_client:
        yield test_client


def test_health_endpoint_contract(client: TestClient) -> None:
    resp = client.get("/api/v1/health")
    assert resp.status_code == 200
    assert "X-Request-ID" in resp.headers

    body = resp.json()
    assert body == {
        "status": "ok",
        "model_version": "0.1.0",
        "dataset_version": "0.1.0-seed",
        "assumptions_loaded": 10,
    }


def test_assumptions_endpoint_contract(client: TestClient) -> None:
    resp = client.get("/api/v1/assumptions")
    assert resp.status_code == 200
    body = resp.json()

    assert body["metadata"]["dataset_version"] == "0.1.0-seed"
    assert body["metadata"]["status"] == "preliminary_seed"
    assert len(body["assumptions"]) == 10

    required_fields = {
        "id",
        "variable",
        "cooling_type",
        "low",
        "central",
        "high",
        "unit",
        "source",
        "year",
        "geography",
        "confidence",
        "status",
        "justification",
        "limitations",
    }
    for item in body["assumptions"]:
        assert required_fields.issubset(item.keys())


def test_estimate_endpoint_contract_200(client: TestClient) -> None:
    payload = {
        "facility_mw": 20.0,
        "current_utilization_pct": 55.0,
        "cooling_type": "air-cooled",
    }
    resp = client.post("/api/v1/estimate", json=payload)
    assert resp.status_code == 200
    assert "X-Request-ID" in resp.headers

    body = resp.json()
    assert body["model_version"] == "0.1.0"
    assert body["dataset_version"] == "0.1.0-seed"
    assert body["dataset_status"] == "preliminary_seed"
    assert body["inputs"] == payload

    assert set(body["outputs"].keys()) == {
        "stranded_capacity_pct",
        "stranded_capacity_mw",
        "annual_financial_loss_usd",
        "recoverable_value_usd",
        "estimated_recovery_time_months",
    }
    assert set(body["kpis"].keys()) == {
        "usd_per_mw_lost",
        "utilization_vs_benchmark_pct",
        "effective_vs_paid_capacity_mw",
    }
    assert len(body["sensitivity"]) == 5
    assert body["sensitivity"][0]["rank"] == 1
    assert body["warnings"] == []


@pytest.mark.parametrize(
    "bad_payload",
    [
        {"facility_mw": 0, "current_utilization_pct": 50, "cooling_type": "air-cooled"},
        {"facility_mw": -12.345, "current_utilization_pct": 50, "cooling_type": "air-cooled"},
        {"facility_mw": 20, "current_utilization_pct": 120.99, "cooling_type": "air-cooled"},
        {"facility_mw": 20, "current_utilization_pct": -5.5, "cooling_type": "air-cooled"},
        {"facility_mw": 20, "current_utilization_pct": 50, "cooling_type": "secret-cooling-xyz"},
    ],
)
def test_estimate_validation_error_422_is_clean_and_private(
    client: TestClient,
    bad_payload: dict,
) -> None:
    resp = client.post("/api/v1/estimate", json=bad_payload)
    assert resp.status_code == 422
    raw_text = resp.text

    body = resp.json()
    assert body["error"]["code"] == "VALIDATION_ERROR"
    assert len(body["error"]["details"]) >= 1

    # No stack traces, no local paths, and no echoed sensitive input values
    assert "Traceback" not in raw_text
    assert "C:\\" not in raw_text
    assert "secret-cooling-xyz" not in raw_text
    assert "-12.345" not in raw_text
    assert "120.99" not in raw_text


def test_privacy_safe_logging_never_leaks_operator_inputs(
    client: TestClient,
    caplog: pytest.LogCaptureFixture,
) -> None:
    sentinel_mw = 73.4192
    sentinel_util = 41.8371
    sentinel_cooling = "liquid-cooled"

    with caplog.at_level(logging.DEBUG):
        resp = client.post(
            "/api/v1/estimate",
            json={
                "facility_mw": sentinel_mw,
                "current_utilization_pct": sentinel_util,
                "cooling_type": sentinel_cooling,
            },
        )
    assert resp.status_code == 200

    all_log_text = "\n".join(record.getMessage() for record in caplog.records)
    assert str(sentinel_mw) not in all_log_text
    assert str(sentinel_util) not in all_log_text
    assert sentinel_cooling not in all_log_text
    assert "facility_mw" not in all_log_text
    assert "current_utilization_pct" not in all_log_text

    access_records = [
        json.loads(record.getMessage())
        for record in caplog.records
        if record.name == "stranded_capacity.access"
    ]
    assert len(access_records) >= 1
    entry = access_records[-1]
    assert entry["method"] == "POST"
    assert entry["path"] == "/api/v1/estimate"
    assert entry["status_code"] == 200
    assert isinstance(entry["duration_ms"], float)
    assert "trace_id" in entry


def test_rate_limiting_enforced_when_enabled() -> None:
    limited_app = create_app(rate_limit_enabled=True, rate_limit_per_minute=2)
    payload = {
        "facility_mw": 15.0,
        "current_utilization_pct": 60.0,
        "cooling_type": "hybrid",
    }
    with TestClient(limited_app) as limited_client:
        r1 = limited_client.post("/api/v1/estimate", json=payload)
        r2 = limited_client.post("/api/v1/estimate", json=payload)
        r3 = limited_client.post("/api/v1/estimate", json=payload)

    assert r1.status_code == 200
    assert r2.status_code == 200
    assert r3.status_code == 429
    assert r3.json()["error"]["code"] == "RATE_LIMIT_EXCEEDED"
