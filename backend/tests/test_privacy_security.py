"""Layer 4: Privacy (EC-02), security headers, proxy-aware rate limit, and p95 latency (EC-08)."""

from __future__ import annotations

import json
import logging
import statistics
import time

import pytest
from fastapi.testclient import TestClient

from backend.api.config import ApiSettings
from backend.api.main import create_app


def test_ec02_100_requests_zero_operator_input_leakage_in_debug_logs(
    caplog: pytest.LogCaptureFixture,
) -> None:
    app = create_app(rate_limit_enabled=False)
    sentinel_mw = 73.419
    sentinel_util = 41.83
    payload = {
        "facility_mw": sentinel_mw,
        "current_utilization_pct": sentinel_util,
        "cooling_type": "liquid-cooled",
    }

    with TestClient(app) as client, caplog.at_level(logging.DEBUG):
        for _ in range(100):
            resp = client.post("/api/v1/estimate", json=payload)
            assert resp.status_code == 200

    all_log_text = "\n".join(record.getMessage() for record in caplog.records)
    assert "73.419" not in all_log_text
    assert "41.83" not in all_log_text
    assert "liquid-cooled" not in all_log_text
    assert "facility_mw" not in all_log_text
    assert "current_utilization_pct" not in all_log_text

    access_records = [
        json.loads(record.getMessage())
        for record in caplog.records
        if record.name == "stranded_capacity.access"
    ]
    assert len(access_records) == 100
    allowed_keys = {"event", "request_id", "method", "path", "status_code", "duration_ms"}
    for entry in access_records:
        assert set(entry.keys()) == allowed_keys
        assert entry["method"] == "POST"
        assert entry["path"] == "/api/v1/estimate"
        assert entry["status_code"] == 200
        assert isinstance(entry["duration_ms"], float)


def test_defensive_security_headers_and_no_store_cache_control() -> None:
    app = create_app(rate_limit_enabled=False)
    with TestClient(app) as client:
        est_resp = client.post(
            "/api/v1/estimate",
            json={"facility_mw": 20.0, "current_utilization_pct": 55.0, "cooling_type": "hybrid"},
        )
        assert est_resp.status_code == 200
        assert est_resp.headers["X-Content-Type-Options"] == "nosniff"
        assert est_resp.headers["X-Frame-Options"] == "DENY"
        assert est_resp.headers["Cache-Control"] == "no-store"
        assert len(est_resp.headers["X-Request-ID"]) >= 32

        # 422 on /estimate also carries security headers and Cache-Control: no-store
        bad_resp = client.post(
            "/api/v1/estimate",
            json={"facility_mw": -10.0, "current_utilization_pct": 55.0, "cooling_type": "hybrid"},
        )
        assert bad_resp.status_code == 422
        assert bad_resp.headers["X-Content-Type-Options"] == "nosniff"
        assert bad_resp.headers["X-Frame-Options"] == "DENY"
        assert bad_resp.headers["Cache-Control"] == "no-store"
        assert "Traceback" not in bad_resp.text
        assert "C:\\" not in bad_resp.text

        # Health endpoint carries security headers without breaking cache semantics
        health_resp = client.get("/api/v1/health")
        assert health_resp.status_code == 200
        assert health_resp.headers["X-Content-Type-Options"] == "nosniff"
        assert health_resp.headers["X-Frame-Options"] == "DENY"
        assert "X-Request-ID" in health_resp.headers


def test_proxy_aware_rate_limit_separates_clients_via_x_forwarded_for() -> None:
    limited_app = create_app(rate_limit_enabled=True, rate_limit_per_minute=2)
    payload = {
        "facility_mw": 15.0,
        "current_utilization_pct": 60.0,
        "cooling_type": "hybrid",
    }

    with TestClient(limited_app) as client:
        # Client A hits its 2/min quota on the 3rd request
        r_a1 = client.post(
            "/api/v1/estimate",
            json=payload,
            headers={"X-Forwarded-For": "203.0.113.10, 10.0.0.1"},
        )
        r_a2 = client.post(
            "/api/v1/estimate",
            json=payload,
            headers={"X-Forwarded-For": "203.0.113.10, 10.0.0.1"},
        )
        r_a3 = client.post(
            "/api/v1/estimate",
            json=payload,
            headers={"X-Forwarded-For": "203.0.113.10, 10.0.0.1"},
        )

        # Client B behind the same proxy still succeeds independently
        r_b1 = client.post(
            "/api/v1/estimate",
            json=payload,
            headers={"X-Forwarded-For": "203.0.113.20, 10.0.0.1"},
        )

        # Malformed X-Forwarded-For falls back safely to remote address without crashing
        r_fallback = client.post(
            "/api/v1/estimate",
            json=payload,
            headers={"X-Forwarded-For": "not-an-ip-address"},
        )

    assert r_a1.status_code == 200
    assert r_a2.status_code == 200
    assert r_a3.status_code == 429
    assert r_a3.json()["error"]["code"] == "RATE_LIMIT_EXCEEDED"
    assert "Traceback" not in r_a3.text
    assert "203.0.113.10" not in r_a3.text
    assert r_b1.status_code == 200
    assert r_fallback.status_code == 200


def test_config_cors_parsing_and_validation() -> None:
    valid = ApiSettings(cors_origins="https://app.example.com/, http://localhost:5173 ")
    assert valid.parsed_cors_origins() == ["https://app.example.com", "http://localhost:5173"]

    invalid = ApiSettings(cors_origins="ftp://invalid.example.com")
    with pytest.raises(ValueError, match="Invalid CORS origin"):
        invalid.parsed_cors_origins()


def test_ec08_latency_benchmark_100_requests_p95_under_25ms() -> None:
    app = create_app(rate_limit_enabled=False)
    payload = {
        "facility_mw": 20.0,
        "current_utilization_pct": 55.0,
        "cooling_type": "air-cooled",
    }

    latencies_ms: list[float] = []
    with TestClient(app) as client:
        # Warm-up call
        assert client.post("/api/v1/estimate", json=payload).status_code == 200
        for _ in range(100):
            start = time.perf_counter()
            resp = client.post("/api/v1/estimate", json=payload)
            elapsed_ms = (time.perf_counter() - start) * 1000.0
            assert resp.status_code == 200
            latencies_ms.append(elapsed_ms)

    ordered = sorted(latencies_ms)
    p50 = statistics.median(ordered)
    p95 = ordered[94]
    max_ms = ordered[-1]

    print(
        f"\n[EC-08 BENCHMARK] 100 calls -> p50={p50:.2f}ms | p95={p95:.2f}ms | max={max_ms:.2f}ms"
    )
    assert p95 < 25.0, f"p95 latency {p95:.2f}ms exceeded 25ms target"
