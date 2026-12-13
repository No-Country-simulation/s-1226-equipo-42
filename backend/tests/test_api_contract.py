"""Layer 4: FastAPI contract, Golden Master sync with docs/API_CONTRACT.md, and mock parity."""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.api.main import create_app

REPO_ROOT = Path(__file__).resolve().parents[2]
API_CONTRACT_PATH = REPO_ROOT / "docs" / "API_CONTRACT.md"
FRONTEND_MOCK_PATH = REPO_ROOT / "frontend" / "src" / "mocks" / "estimateMock.json"


def _extract_estimate_200_example_from_docs() -> dict:
    """Parse the JSON example under `## 3. POST /api/v1/estimate` -> `### Respuesta 200 OK`."""
    content = API_CONTRACT_PATH.read_text(encoding="utf-8")
    section_match = re.search(
        r"## 3\. `POST /api/v1/estimate`.*?### Respuesta `200 OK`\s*```json\s*(\{.*?\})\s*```",
        content,
        flags=re.DOTALL,
    )
    assert section_match is not None, "Could not locate POST /api/v1/estimate 200 OK JSON in docs."
    return json.loads(section_match.group(1))


@pytest.fixture()
def client() -> TestClient:
    app = create_app(rate_limit_enabled=False)
    with TestClient(app) as test_client:
        yield test_client


@pytest.mark.parametrize("health_path", ["/health", "/api/v1/health"])
def test_health_endpoint_contract(client: TestClient, health_path: str) -> None:
    resp = client.get(health_path)
    assert resp.status_code == 200
    assert "X-Request-ID" in resp.headers

    body = resp.json()
    assert body == {
        "status": "ok",
        "model_version": "0.1.0",
        "dataset_version": "0.1.0-seed",
        "dataset_status": "preliminary_seed",
        "assumptions_loaded": 10,
    }


def test_assumptions_endpoint_etag_and_304_not_modified(client: TestClient) -> None:
    first = client.get("/api/v1/assumptions")
    assert first.status_code == 200
    etag = first.headers.get("ETag")
    assert etag and etag.startswith('"0.1.0-seed-') and etag.endswith('"')
    assert first.headers["Cache-Control"] == "public, max-age=300"

    second = client.get("/api/v1/assumptions", headers={"If-None-Match": etag})
    assert second.status_code == 304
    assert second.content == b""
    assert second.headers["ETag"] == etag
    assert second.headers["Cache-Control"] == "public, max-age=300"
    assert second.headers["X-Content-Type-Options"] == "nosniff"
    assert second.headers["X-Frame-Options"] == "DENY"
    assert "X-Request-ID" in second.headers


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


def test_golden_master_estimate_matches_docs_api_contract_1_to_1(client: TestClient) -> None:
    expected_from_docs = _extract_estimate_200_example_from_docs()
    payload = {
        "facility_mw": 20.0,
        "current_utilization_pct": 55.0,
        "cooling_type": "air-cooled",
    }
    resp = client.post("/api/v1/estimate", json=payload)
    assert resp.status_code == 200
    actual = resp.json()

    assert actual == expected_from_docs
    assert actual["outputs"]["annual_financial_loss_usd"]["central"] == 8995759.49
    assert len(actual["sensitivity"]) == 4
    assert actual["assumptions_used"] == [
        "ASM-001",
        "ASM-004",
        "ASM-007",
        "ASM-008",
        "ASM-009",
        "ASM-010",
    ]


def test_frontend_mock_outputs_and_kpis_match_live_engine_read_only(client: TestClient) -> None:
    mock_data = json.loads(FRONTEND_MOCK_PATH.read_text(encoding="utf-8"))
    resp = client.post("/api/v1/estimate", json=mock_data["inputs"])
    assert resp.status_code == 200
    actual = resp.json()

    assert actual["outputs"] == mock_data["outputs"]
    assert actual["kpis"] == mock_data["kpis"]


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
