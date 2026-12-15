"""Unit tests for the Data team dataset CLI validator (`backend/scripts/validate_dataset.py`)."""

from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest

from backend.core.loader import default_benchmarks_path
from backend.scripts.validate_dataset import (
    main,
    render_report,
    validate_dataset_file,
)


def _read_seed_raw() -> dict:
    return json.loads(default_benchmarks_path().read_text(encoding="utf-8"))


def _make_strict_dec04_dataset() -> dict:
    data = copy.deepcopy(_read_seed_raw())
    data["metadata"]["dataset_version"] = "0.2.0-audited"
    data["metadata"]["status"] = "audited"
    data["metadata"]["reference_region"] = "North America / United States"
    data["metadata"]["methodology_notes"] = "DEC-01..DEC-08 audited benchmarks."

    for item in data["assumptions"]:
        item["status"] = "audited"
        item["region"] = "United States"
        item["confidence"] = "medium"
        item["source_type"] = "external_source"
        item["reference_period"] = "2025"
        if item["variable"] == "pue_air_cooled":
            item["low"], item["central"], item["high"] = 1.38, 1.54, 1.91
        elif item["variable"] == "pue_hybrid":
            item["low"], item["central"], item["high"] = 1.18, 1.34, 1.54
        elif item["variable"] == "pue_liquid_cooled":
            item["low"], item["central"], item["high"] = 1.10, 1.14, 1.18
        elif item["variable"].startswith("utilization_benchmark_"):
            item["low"], item["central"], item["high"] = 65.0, 72.5, 80.0
        elif item["id"] == "ASM-009":
            item["confidence"] = "low"
            item["source_type"] = "team_assumption"
    return data


def test_validator_passes_default_seed_in_standard_mode_and_fails_in_strict_mode() -> None:
    standard = validate_dataset_file(default_benchmarks_path(), strict_metadata=False)
    assert standard.passed is True
    assert standard.exit_code == 0
    assert any(c.status == "WARN" for c in standard.checks)

    strict = validate_dataset_file(default_benchmarks_path(), strict_metadata=True)
    assert strict.passed is False
    assert strict.exit_code == 1
    meta_check = next(c for c in strict.checks if "Metadata" in c.name)
    assert meta_check.status == "FAIL"
    assert len(meta_check.details) >= 10


def test_validator_passes_complete_dec04_dataset_in_strict_mode(tmp_path: Path) -> None:
    candidate = tmp_path / "benchmarks_strict.json"
    candidate.write_text(json.dumps(_make_strict_dec04_dataset()), encoding="utf-8")

    report = validate_dataset_file(candidate, strict_metadata=True)
    assert report.passed is True
    assert report.exit_code == 0
    statuses = {c.name: c.status for c in report.checks}
    assert statuses["Schema & Structural Integrity"] == "PASS"
    assert statuses["RNF4 Range Spread Gate"] == "PASS"
    assert statuses["DEC-04 Physical & Economic Invariants"] == "PASS"
    # Advisory WARN because ASM-009 is explicitly low-confidence, with zero missing fields
    assert statuses["PR #3 Transparency Metadata Audit"] == "WARN"
    assert report.team_assumption_ids == ["ASM-009 (team_assumption)"]
    assert report.low_confidence_ids == ["ASM-009"]
    assert report.preliminary_confidence_ids == []

    rendered = render_report(report)
    assert "FINAL VERDICT: PASS (exit_code=0)" in rendered
    assert "ASM-009 (team_assumption)" in rendered

    # When all assumptions also have medium/high confidence, all 4 checks are strictly PASS
    all_high = _make_strict_dec04_dataset()
    for item in all_high["assumptions"]:
        item["confidence"] = "high"
    all_high_file = tmp_path / "benchmarks_all_high.json"
    all_high_file.write_text(json.dumps(all_high), encoding="utf-8")
    all_high_report = validate_dataset_file(all_high_file, strict_metadata=True)
    assert all(c.status == "PASS" for c in all_high_report.checks)


def test_validator_fails_on_broken_pue_ordering_and_rnf4_violation(tmp_path: Path) -> None:
    data = _make_strict_dec04_dataset()
    # Violate PUE ordering: make hybrid higher than air
    for item in data["assumptions"]:
        if item["variable"] == "pue_hybrid":
            item["low"], item["central"], item["high"] = 1.60, 1.70, 1.80
        if item["id"] == "ASM-010":
            item["low"], item["central"], item["high"] = 100_000.0, 250_000.0, 450_000.0

    bad_file = tmp_path / "broken_dec04_rnf4.json"
    bad_file.write_text(json.dumps(data), encoding="utf-8")

    report = validate_dataset_file(bad_file, strict_metadata=True)
    assert report.passed is False
    assert report.exit_code == 1
    statuses = {c.name: c.status for c in report.checks}
    assert statuses["RNF4 Range Spread Gate"] == "FAIL"
    assert statuses["DEC-04 Physical & Economic Invariants"] == "FAIL"


def test_validator_fails_cleanly_on_missing_or_malformed_file(tmp_path: Path) -> None:
    missing_report = validate_dataset_file(tmp_path / "missing.json")
    assert missing_report.exit_code == 1
    assert missing_report.checks[0].status == "FAIL"

    malformed = tmp_path / "malformed.json"
    malformed.write_text("{bad json", encoding="utf-8")
    malformed_report = validate_dataset_file(malformed)
    assert malformed_report.exit_code == 1
    assert "Malformed JSON" in malformed_report.checks[0].summary


def test_cli_main_prints_golden_master_json(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    candidate = tmp_path / "benchmarks_cli.json"
    candidate.write_text(json.dumps(_make_strict_dec04_dataset()), encoding="utf-8")

    code = main(["--file", str(candidate), "--strict-metadata", "--print-golden-master"])
    assert code == 0
    captured = capsys.readouterr().out
    assert "FINAL VERDICT: PASS (exit_code=0)" in captured
    assert "=== GOLDEN MASTER (20 MW / 55% / air-cooled) ===" in captured

    json_part = captured.split("=== GOLDEN MASTER (20 MW / 55% / air-cooled) ===", maxsplit=1)[1]
    golden = json.loads(json_part)
    assert golden["dataset_version"] == "0.2.0-audited"
    assert golden["inputs"] == {
        "facility_mw": 20.0,
        "current_utilization_pct": 55.0,
        "cooling_type": "air-cooled",
    }
    assert len(golden["sensitivity"]) == 4
