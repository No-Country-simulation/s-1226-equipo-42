"""Layer 4: FastAPI contract, Golden Master sync with docs/API_CONTRACT.md, and mock parity."""

from __future__ import annotations

import copy
import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.api.main import create_app
from backend.core.constants import MODEL_VERSION
from backend.core.engine import run_full_estimate
from backend.core.loader import JsonBenchmarkLoader, default_benchmarks_path
from backend.core.schemas import DATASET_VERSION_PATTERN, EstimateInput
from backend.tests.conftest import build_synthetic_dataset_dict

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
    expected_dataset = JsonBenchmarkLoader(default_benchmarks_path()).load()
    resp = client.get(health_path)
    assert resp.status_code == 200
    assert "X-Request-ID" in resp.headers

    body = resp.json()
    assert re.fullmatch(DATASET_VERSION_PATTERN, body["dataset_version"])
    assert body == {
        "status": "ok",
        "model_version": MODEL_VERSION,
        "dataset_version": expected_dataset.metadata.dataset_version,
        "dataset_status": expected_dataset.metadata.status,
        "assumptions_loaded": len(expected_dataset.assumptions),
    }


def test_dataset_version_traceability_across_all_endpoints(client: TestClient) -> None:
    loaded = JsonBenchmarkLoader(default_benchmarks_path()).load()
    expected_version = loaded.metadata.dataset_version
    assert re.fullmatch(DATASET_VERSION_PATTERN, expected_version)

    root_health = client.get("/health").json()
    v1_health = client.get("/api/v1/health").json()
    assumptions = client.get("/api/v1/assumptions").json()
    estimate = client.post(
        "/api/v1/estimate",
        json={"facility_mw": 20.0, "current_utilization_pct": 55.0, "cooling_type": "air-cooled"},
    ).json()

    assert root_health["dataset_version"] == expected_version
    assert v1_health["dataset_version"] == expected_version
    assert assumptions["metadata"]["dataset_version"] == expected_version
    assert estimate["dataset_version"] == expected_version


def test_assumptions_endpoint_etag_and_304_not_modified(client: TestClient) -> None:
    loaded = JsonBenchmarkLoader(default_benchmarks_path()).load()
    expected_version = loaded.metadata.dataset_version
    first = client.get("/api/v1/assumptions")
    assert first.status_code == 200
    etag = first.headers.get("ETag")
    assert etag and etag.startswith(f'"{expected_version}-') and etag.endswith('"')
    assert first.headers["Cache-Control"] == "public, max-age=300"

    # Deterministic across consecutive GETs without If-None-Match
    repeat = client.get("/api/v1/assumptions")
    assert repeat.status_code == 200
    assert repeat.headers["ETag"] == etag

    second = client.get("/api/v1/assumptions", headers={"If-None-Match": etag})
    assert second.status_code == 304
    assert second.content == b""
    assert second.headers["ETag"] == etag
    assert second.headers["Cache-Control"] == "public, max-age=300"
    assert second.headers["X-Content-Type-Options"] == "nosniff"
    assert second.headers["X-Frame-Options"] == "DENY"
    assert "X-Request-ID" in second.headers


def test_assumptions_endpoint_contract(client: TestClient) -> None:
    expected_dataset = JsonBenchmarkLoader(default_benchmarks_path()).load()
    resp = client.get("/api/v1/assumptions")
    assert resp.status_code == 200
    body = resp.json()

    assert re.fullmatch(DATASET_VERSION_PATTERN, body["metadata"]["dataset_version"])
    assert body["metadata"]["dataset_version"] == expected_dataset.metadata.dataset_version
    assert body["metadata"]["status"] == expected_dataset.metadata.status
    assert len(body["assumptions"]) == len(expected_dataset.assumptions)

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


def _diff_top_level_fields(actual: dict, expected: dict) -> list[str]:
    """Return sorted top-level keys whose values differ between two payloads."""
    all_keys = sorted(set(actual.keys()) | set(expected.keys()))
    return [key for key in all_keys if actual.get(key) != expected.get(key)]


def test_golden_master_estimate_matches_docs_api_contract_1_to_1(client: TestClient) -> None:
    loaded = JsonBenchmarkLoader(default_benchmarks_path()).load()
    expected_from_docs = _extract_estimate_200_example_from_docs()
    payload = {
        "facility_mw": 20.0,
        "current_utilization_pct": 55.0,
        "cooling_type": "air-cooled",
    }
    expected_from_engine = run_full_estimate(EstimateInput(**payload), loaded).model_dump()

    resp = client.post("/api/v1/estimate", json=payload)
    assert resp.status_code == 200
    actual = resp.json()

    engine_diff = _diff_top_level_fields(actual, expected_from_engine)
    assert actual == expected_from_engine, (
        f"HTTP POST /api/v1/estimate drifted from backend/core/engine.py on fields {engine_diff}. "
        "Verify with: pytest -v backend/tests/test_api_contract.py"
    )

    docs_diff = _diff_top_level_fields(actual, expected_from_docs)
    assert actual == expected_from_docs, (
        f"Drift detected in docs/API_CONTRACT.md (200 OK Golden Master) vs active "
        f"data/benchmarks.json (v{loaded.metadata.dataset_version}) on fields: {docs_diff}. "
        "Run: python -m backend.scripts.validate_dataset --file data/benchmarks.json "
        "--strict-audit --print-golden-master"
    )
    assert len(actual["sensitivity"]) == 4
    assert actual["assumptions_used"] == loaded.get_used_assumption_ids(payload["cooling_type"])


def test_frontend_mock_outputs_and_kpis_match_live_engine_read_only(client: TestClient) -> None:
    loaded = JsonBenchmarkLoader(default_benchmarks_path()).load()
    mock_data = json.loads(FRONTEND_MOCK_PATH.read_text(encoding="utf-8"))
    resp = client.post("/api/v1/estimate", json=mock_data["inputs"])
    assert resp.status_code == 200
    actual = resp.json()

    checked_fields = (
        "dataset_version",
        "dataset_status",
        "assumptions_used",
        "outputs",
        "kpis",
        "sensitivity",
    )
    for field in checked_fields:
        assert actual[field] == mock_data[field], (
            f"Drift detected in frontend/src/mocks/estimateMock.json field '{field}' vs active "
            f"data/benchmarks.json (v{loaded.metadata.dataset_version}). "
            "Run: python -m backend.scripts.validate_dataset --file data/benchmarks.json "
            "--strict-audit --print-golden-master"
        )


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


def test_assumptions_api_exposes_pr3_metadata_and_etag_changes_on_metadata_edit(
    tmp_path: Path,
) -> None:
    base = json.loads(default_benchmarks_path().read_text(encoding="utf-8"))
    base["metadata"]["dataset_version"] = "0.2.0-audit-test"
    base["metadata"]["reference_region"] = "North America / United States"
    base["metadata"]["methodology_notes"] = "Public benchmarks aligned with DEC-01..DEC-08."
    base["metadata"]["global_limitations"] = "US market asking rates and simulated PUE."
    base["metadata"]["reference_year"] = 2025
    base["metadata"]["base_currency"] = "USD"

    for item in base["assumptions"]:
        item["region"] = "United States"
        item["confidence"] = "medium"
        item["reference_period"] = "2025"
        item["source_year"] = 2025
        item["source_type"] = "team_assumption" if item["id"] == "ASM-009" else "external_source"
        if item["id"] == "ASM-009":
            item["confidence"] = "low"

    path_v1 = tmp_path / "benchmarks_v1.json"
    path_v1.write_text(json.dumps(base), encoding="utf-8")

    # Variant 2: change ONLY a limitation string (same numbers and dataset_version)
    edited_lim = copy.deepcopy(base)
    edited_lim["assumptions"][0]["limitations"] = "Updated limitation note for ETag check."
    path_v2 = tmp_path / "benchmarks_v2.json"
    path_v2.write_text(json.dumps(edited_lim), encoding="utf-8")

    # Variant 3: change ONLY confidence level (same numbers and dataset_version)
    edited_conf = copy.deepcopy(base)
    edited_conf["assumptions"][0]["confidence"] = "high"
    path_v3 = tmp_path / "benchmarks_v3.json"
    path_v3.write_text(json.dumps(edited_conf), encoding="utf-8")

    app_v1 = create_app(benchmark_repo=JsonBenchmarkLoader(path_v1), rate_limit_enabled=False)
    with TestClient(app_v1) as client_v1:
        health_v1 = client_v1.get("/health").json()
        assert health_v1["dataset_version"] == "0.2.0-audit-test"

        resp_v1 = client_v1.get("/api/v1/assumptions")
        assert resp_v1.status_code == 200
        etag_v1 = resp_v1.headers["ETag"]
        body_v1 = resp_v1.json()
        assert body_v1["metadata"]["reference_region"] == "North America / United States"
        assert body_v1["metadata"]["methodology_notes"].startswith("Public benchmarks")
        assert body_v1["metadata"]["global_limitations"].startswith("US market")

        by_id = {item["id"]: item for item in body_v1["assumptions"]}
        assert by_id["ASM-001"]["region"] == "United States"
        assert by_id["ASM-001"]["source_type"] == "external_source"
        assert by_id["ASM-001"]["reference_period"] == "2025"
        assert by_id["ASM-001"]["source_year"] == 2025
        assert by_id["ASM-009"]["source_type"] == "team_assumption"
        assert by_id["ASM-009"]["confidence"] == "low"

        # 304 Not Modified still works with enriched ETag
        not_mod = client_v1.get("/api/v1/assumptions", headers={"If-None-Match": etag_v1})
        assert not_mod.status_code == 304
        assert not_mod.content == b""

    app_v2 = create_app(benchmark_repo=JsonBenchmarkLoader(path_v2), rate_limit_enabled=False)
    with TestClient(app_v2) as client_v2:
        etag_v2 = client_v2.get("/api/v1/assumptions").headers["ETag"]

    app_v3 = create_app(benchmark_repo=JsonBenchmarkLoader(path_v3), rate_limit_enabled=False)
    with TestClient(app_v3) as client_v3:
        etag_v3 = client_v3.get("/api/v1/assumptions").headers["ETag"]

    assert etag_v1 != etag_v2
    assert etag_v1 != etag_v3
    assert etag_v2 != etag_v3


def test_api_contract_resilience_against_alternative_dataset_version(tmp_path: Path) -> None:
    """R04 resilience proof: API + engine contracts pass seamlessly on a 9.9.9-test dataset."""
    alt_raw = build_synthetic_dataset_dict(version="9.9.9-test", status="audited")
    alt_path = tmp_path / "benchmarks_alt_999.json"
    alt_path.write_text(json.dumps(alt_raw), encoding="utf-8")

    alt_loader = JsonBenchmarkLoader(alt_path)
    alt_dataset = alt_loader.load()
    app = create_app(benchmark_repo=alt_loader, rate_limit_enabled=False)

    with TestClient(app) as alt_client:
        # 1. Health endpoints reflect alternative dataset metadata without any 1.0.0 assumption
        for health_path in ("/health", "/api/v1/health"):
            health_resp = alt_client.get(health_path)
            assert health_resp.status_code == 200
            assert "X-Request-ID" in health_resp.headers
            assert health_resp.json() == {
                "status": "ok",
                "model_version": MODEL_VERSION,
                "dataset_version": "9.9.9-test",
                "dataset_status": "audited",
                "assumptions_loaded": len(alt_dataset.assumptions),
            }

        # 2. Assumptions endpoint serves alternative ETag and honors 304 Not Modified
        asm_resp = alt_client.get("/api/v1/assumptions")
        assert asm_resp.status_code == 200
        etag = asm_resp.headers["ETag"]
        assert etag.startswith('"9.9.9-test-') and etag.endswith('"')
        assert asm_resp.json()["metadata"]["dataset_version"] == "9.9.9-test"
        assert len(asm_resp.json()["assumptions"]) == len(alt_dataset.assumptions)

        not_mod = alt_client.get("/api/v1/assumptions", headers={"If-None-Match": etag})
        assert not_mod.status_code == 304
        assert not_mod.content == b""

        # 3. POST /api/v1/estimate matches core engine 1:1 for all 3 cooling types
        for cooling in ("air-cooled", "hybrid", "liquid-cooled"):
            payload = {
                "facility_mw": 10.0,
                "current_utilization_pct": 50.0,
                "cooling_type": cooling,
            }
            est_resp = alt_client.post("/api/v1/estimate", json=payload)
            assert est_resp.status_code == 200
            assert est_resp.headers["Cache-Control"] == "no-store"
            assert "X-Request-ID" in est_resp.headers

            actual = est_resp.json()
            expected = run_full_estimate(EstimateInput(**payload), alt_dataset).model_dump()
            assert actual == expected
            assert actual["dataset_version"] == "9.9.9-test"
            assert len(actual["sensitivity"]) == 4
            assert actual["assumptions_used"] == alt_dataset.get_used_assumption_ids(cooling)
