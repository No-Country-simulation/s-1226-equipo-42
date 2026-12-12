"""Layer 4: Privacy (EC-02), trusted-proxy anti-spoofing, ASGI 500 boundary, and p95 (EC-08)."""

from __future__ import annotations

import json
import logging
import statistics
import time

import pytest
from fastapi.testclient import TestClient
from starlette.types import ASGIApp, Receive, Scope, Send

from backend.api import routes as api_routes
from backend.api.config import ApiSettings
from backend.api.main import create_app
from backend.core.constants import NumericOverflowError


class _PeerOverrideASGI:
    """Test ASGI wrapper setting the real TCP peer IP on scope['client'] (preserves lifespan)."""

    def __init__(self, app: ASGIApp, peer_ip: str) -> None:
        self.app = app
        self.peer_ip = peer_ip

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            scope = {**scope, "client": (self.peer_ip, 50000)}
        await self.app(scope, receive, send)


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

        # Health endpoint carries security headers
        health_resp = client.get("/api/v1/health")
        assert health_resp.status_code == 200
        assert health_resp.headers["X-Content-Type-Options"] == "nosniff"
        assert health_resp.headers["X-Frame-Options"] == "DENY"
        assert "X-Request-ID" in health_resp.headers


def test_direct_access_ignores_spoofed_x_forwarded_for() -> None:
    """PR #2 Check 1: Untrusted direct peer rotating X-Forwarded-For must hit 429 on 2nd call."""
    limited_app = create_app(
        settings=ApiSettings(trusted_proxies=("127.0.0.1", "::1")),
        rate_limit_enabled=True,
        rate_limit_per_minute=1,
    )
    payload = {"facility_mw": 15.0, "current_utilization_pct": 60.0, "cooling_type": "hybrid"}

    # Peer 198.51.100.7 is NOT in trusted_proxies -> XFF MUST be ignored
    with TestClient(_PeerOverrideASGI(limited_app, "198.51.100.7")) as client:
        r1 = client.post("/api/v1/estimate", json=payload, headers={"X-Forwarded-For": "1.1.1.1"})
        r2 = client.post("/api/v1/estimate", json=payload, headers={"X-Forwarded-For": "2.2.2.2"})
        r3 = client.post("/api/v1/estimate", json=payload, headers={"X-Forwarded-For": "3.3.3.3"})

    assert r1.status_code == 200
    assert r2.status_code == 429
    assert r3.status_code == 429
    assert r2.json()["error"]["code"] == "RATE_LIMIT_EXCEEDED"


def test_trusted_proxy_reads_rightmost_untrusted_ip_defeating_left_spoofing() -> None:
    """PR #2 Check 2: Trusted proxy parses XFF right-to-left, ignoring spoofed leftmost hops."""
    limited_app = create_app(
        settings=ApiSettings(trusted_proxies=("127.0.0.1", "10.0.0.0/8")),
        rate_limit_enabled=True,
        rate_limit_per_minute=1,
    )
    payload = {"facility_mw": 15.0, "current_utilization_pct": 60.0, "cooling_type": "hybrid"}

    with TestClient(_PeerOverrideASGI(limited_app, "127.0.0.1")) as client:
        # Same real client 203.0.113.10 spoofs different leftmost IPs -> must share quota & hit 429
        r1 = client.post(
            "/api/v1/estimate",
            json=payload,
            headers={"X-Forwarded-For": "1.1.1.1, 203.0.113.10"},
        )
        r2 = client.post(
            "/api/v1/estimate",
            json=payload,
            headers={"X-Forwarded-For": "2.2.2.2, 203.0.113.10"},
        )
        # Trailing trusted proxy hop (10.0.0.5) is skipped -> still identifies 203.0.113.10
        r3 = client.post(
            "/api/v1/estimate",
            json=payload,
            headers={"X-Forwarded-For": "3.3.3.3, 203.0.113.10, 10.0.0.5"},
        )
        # Distinct real client behind the same trusted proxy succeeds independently
        r_other = client.post(
            "/api/v1/estimate",
            json=payload,
            headers={"X-Forwarded-For": "9.9.9.9, 203.0.113.20"},
        )
        # Malformed XFF falls back safely to peer IP without crashing
        r_fallback = client.post(
            "/api/v1/estimate",
            json=payload,
            headers={"X-Forwarded-For": "not-an-ip-address"},
        )

    assert r1.status_code == 200
    assert r2.status_code == 429
    assert r3.status_code == 429
    assert r_other.status_code == 200
    assert r_fallback.status_code == 200


def test_rate_limit_429_never_logs_client_ip_even_at_debug_level(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """PR #2 Check 3: Verify client IP is absent from all logs (including slowapi) on 429."""
    limited_app = create_app(
        settings=ApiSettings(trusted_proxies=("127.0.0.1", "::1")),
        rate_limit_enabled=True,
        rate_limit_per_minute=1,
    )
    payload = {"facility_mw": 20.0, "current_utilization_pct": 55.0, "cooling_type": "air-cooled"}
    client_ip = "203.0.113.77"

    with (
        TestClient(_PeerOverrideASGI(limited_app, "127.0.0.1")) as client,
        caplog.at_level(logging.DEBUG),
        caplog.at_level(logging.DEBUG, logger="slowapi"),
    ):
        r1 = client.post("/api/v1/estimate", json=payload, headers={"X-Forwarded-For": client_ip})
        r2 = client.post("/api/v1/estimate", json=payload, headers={"X-Forwarded-For": client_ip})

    assert r1.status_code == 200
    assert r2.status_code == 429
    assert client_ip not in r2.text
    assert "Traceback" not in r2.text

    all_logs = "\n".join(record.getMessage() for record in caplog.records)
    assert client_ip not in all_logs
    assert "127.0.0.1" not in all_logs


def test_overflow_1e308_returns_clean_422_with_security_headers() -> None:
    """PR #2 Check 4: facility_mw=1e308 must return clean 422 (never 500) with no-store."""
    app = create_app(rate_limit_enabled=False)
    raw_overflow = (
        '{"facility_mw": 1e308, "current_utilization_pct": 55.0, "cooling_type": "air-cooled"}'
    )
    with TestClient(app) as client:
        resp = client.post(
            "/api/v1/estimate",
            content=raw_overflow,
            headers={"Content-Type": "application/json"},
        )

    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "VALIDATION_ERROR"
    assert resp.headers["Cache-Control"] == "no-store"
    assert resp.headers["X-Content-Type-Options"] == "nosniff"
    assert resp.headers["X-Frame-Options"] == "DENY"
    assert "X-Request-ID" in resp.headers
    assert "Traceback" not in resp.text


def test_numeric_overflow_domain_error_maps_to_clean_422(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def _boom(*args: object, **kwargs: object) -> object:
        raise NumericOverflowError("Numeric computation exceeded finite float64 bounds.")

    monkeypatch.setattr(api_routes, "run_full_estimate", _boom)
    app = create_app(rate_limit_enabled=False)
    payload = {"facility_mw": 20.0, "current_utilization_pct": 55.0, "cooling_type": "air-cooled"}
    with TestClient(app) as client:
        resp = client.post("/api/v1/estimate", json=payload)

    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "NUMERIC_OVERFLOW"
    assert resp.headers["Cache-Control"] == "no-store"


def test_asgi_500_boundary_preserves_cors_headers_and_suppresses_sentinel_and_tracebacks(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """PR #2 Check 5: Unhandled 500 keeps CORS + security headers and leaks zero sentinels."""
    sentinel = "SENTINEL_OPERATOR_SECRET_98765"

    def _raise_sentinel(*args: object, **kwargs: object) -> object:
        raise RuntimeError(sentinel)

    monkeypatch.setattr(api_routes, "run_full_estimate", _raise_sentinel)
    allowed_origin = "http://localhost:5173"
    app = create_app(
        settings=ApiSettings(cors_origins=allowed_origin),
        rate_limit_enabled=False,
    )

    with (
        TestClient(app) as client,
        caplog.at_level(logging.DEBUG),
        caplog.at_level(logging.DEBUG, logger="uvicorn"),
        caplog.at_level(logging.DEBUG, logger="uvicorn.error"),
        caplog.at_level(logging.DEBUG, logger="fastapi"),
        caplog.at_level(logging.DEBUG, logger="starlette"),
    ):
        payload = {
            "facility_mw": 20.0,
            "current_utilization_pct": 55.0,
            "cooling_type": "air-cooled",
        }
        resp = client.post(
            "/api/v1/estimate",
            json=payload,
            headers={"Origin": allowed_origin},
        )

    assert resp.status_code == 500
    body = resp.json()
    assert body["error"]["code"] == "INTERNAL_SERVER_ERROR"
    assert body["error"]["request_id"] == resp.headers["X-Request-ID"]
    assert sentinel not in resp.text
    assert "Traceback" not in resp.text

    # Defensive headers + CORS preserved on 500
    assert resp.headers["Cache-Control"] == "no-store"
    assert resp.headers["X-Content-Type-Options"] == "nosniff"
    assert resp.headers["X-Frame-Options"] == "DENY"
    assert resp.headers["Access-Control-Allow-Origin"] == allowed_origin

    # Zero leakage of sentinel or traceback in any logger
    all_logs = "\n".join(
        f"{record.getMessage()} {record.exc_text or ''}" for record in caplog.records
    )
    assert sentinel not in all_logs
    assert "Traceback" not in all_logs

    error_records = [
        json.loads(record.getMessage())
        for record in caplog.records
        if record.name == "stranded_capacity.access"
    ]
    assert len(error_records) == 1
    assert error_records[0]["status_code"] == 500
    assert error_records[0]["error_type"] == "RuntimeError"
    assert error_records[0]["request_id"] == body["error"]["request_id"]


def test_422_never_reflects_unknown_extra_field_names(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """PR #2 Check 6: Unknown client keys must be replaced with 'unknown_field' in 422."""
    app = create_app(rate_limit_enabled=False)
    secret_key = "secret_client_key_xyz"
    payload = {
        "facility_mw": 20,
        "current_utilization_pct": 55,
        "cooling_type": "air-cooled",
        secret_key: 1,
    }

    with TestClient(app) as client, caplog.at_level(logging.DEBUG):
        resp = client.post("/api/v1/estimate", json=payload)

    assert resp.status_code == 422
    assert secret_key not in resp.text
    body = resp.json()
    assert body["error"]["code"] == "VALIDATION_ERROR"
    assert body["error"]["details"][0]["code"] == "extra_forbidden"
    assert body["error"]["details"][0]["field"] == "body.unknown_field"

    all_logs = "\n".join(record.getMessage() for record in caplog.records)
    assert secret_key not in all_logs


def test_config_cors_and_trusted_proxies_parsing_and_validation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    valid = ApiSettings(
        cors_origins="https://app.example.com/, http://localhost:5173 ",
        trusted_proxies="127.0.0.1, 10.0.0.0/8, ::1",
        rate_limit_storage_uri="memory://",
    )
    assert valid.parsed_cors_origins() == ["https://app.example.com", "http://localhost:5173"]
    assert valid.trusted_proxies == ("127.0.0.1", "10.0.0.0/8", "::1")
    assert len(valid.parsed_trusted_proxy_networks()) == 3

    monkeypatch.setenv("TRUSTED_PROXIES", "127.0.0.1,10.0.0.0/8")
    monkeypatch.setenv("RATE_LIMIT_STORAGE_URI", "memory://")
    from_env = ApiSettings()
    assert from_env.trusted_proxies == ("127.0.0.1", "10.0.0.0/8")

    invalid_cors = ApiSettings(cors_origins="ftp://invalid.example.com")
    with pytest.raises(ValueError, match="Invalid CORS origin"):
        invalid_cors.parsed_cors_origins()

    with pytest.raises(ValueError):
        ApiSettings(trusted_proxies="not-a-cidr-or-ip")


def test_ec08_latency_benchmark_100_requests_p95_under_25ms() -> None:
    app = create_app(rate_limit_enabled=False)
    payload = {
        "facility_mw": 20.0,
        "current_utilization_pct": 55.0,
        "cooling_type": "air-cooled",
    }

    latencies_ms: list[float] = []
    with TestClient(app) as client:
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
