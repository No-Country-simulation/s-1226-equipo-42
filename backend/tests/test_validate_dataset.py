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


def _make_preliminary_seed_dataset() -> dict:
    """Synthetic preliminary seed (78/82/85 %, `preliminary`, no region/source_type)."""
    data = copy.deepcopy(_read_seed_raw())
    data["metadata"]["dataset_version"] = "0.1.0-seed"
    data["metadata"]["status"] = "preliminary_seed"
    seed_util = {"air": 78.0, "hybrid": 82.0, "liquid": 85.0}
    for item in data["assumptions"]:
        item["confidence"] = "preliminary"
        for optional_key in ("region", "source_type", "reference_period", "source_year"):
            item.pop(optional_key, None)
        variable = item["variable"]
        if variable.startswith("utilization_benchmark_"):
            central = seed_util[variable.split("_")[2]]
            item["low"], item["central"], item["high"] = central - 8.0, central, central + 5.0
    return data


def test_preliminary_seed_passes_technical_compatibility_but_fails_strict_modes(
    tmp_path: Path,
) -> None:
    candidate = tmp_path / "benchmarks_seed.json"
    candidate.write_text(json.dumps(_make_preliminary_seed_dataset()), encoding="utf-8")

    standard = validate_dataset_file(candidate)
    assert standard.profile == "TECHNICAL_COMPATIBILITY"
    assert standard.passed is True
    assert standard.exit_code == 0
    assert any(c.status == "WARN" for c in standard.checks)
    assert "MODE: TECHNICAL_COMPATIBILITY" in render_report(standard)

    for strict_kwargs in ({"strict_audit": True}, {"strict_metadata": True}):
        strict = validate_dataset_file(candidate, **strict_kwargs)
        assert strict.profile == "AUDITED_ACCEPTANCE"
        assert strict.passed is False
        assert strict.exit_code == 1
        by_name = {c.name: c for c in strict.checks}
        assert by_name["DEC-04 Physical & Economic Invariants"].status == "FAIL"
        assert any(
            "DEC-04 acceptance violated" in detail
            for detail in by_name["DEC-04 Physical & Economic Invariants"].details
        )
        assert by_name["PR #3 Transparency Metadata Audit"].status == "FAIL"
        assert len(by_name["PR #3 Transparency Metadata Audit"].details) >= 10


def test_real_benchmarks_file_passes_default_and_strict_audit() -> None:
    real_path = default_benchmarks_path()
    for kwargs in ({}, {"strict_audit": True}):
        report = validate_dataset_file(real_path, **kwargs)
        assert report.passed is True
        assert report.exit_code == 0
    strict = validate_dataset_file(real_path, strict_audit=True)
    assert strict.profile == "AUDITED_ACCEPTANCE"
    assert strict.preliminary_confidence_ids == []


def test_complete_dec04_dataset_passes_strict_audit_and_strict_metadata(tmp_path: Path) -> None:
    candidate = tmp_path / "benchmarks_strict.json"
    candidate.write_text(json.dumps(_make_strict_dec04_dataset()), encoding="utf-8")

    for strict_kwargs in ({"strict_audit": True}, {"strict_metadata": True}):
        report = validate_dataset_file(candidate, **strict_kwargs)
        assert report.profile == "AUDITED_ACCEPTANCE"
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
        assert "MODE: AUDITED_ACCEPTANCE" in rendered
        assert "FINAL VERDICT (AUDITED_ACCEPTANCE): PASS (exit_code=0)" in rendered
        assert "ASM-009 (team_assumption)" in rendered

    # When all assumptions also have medium/high confidence, all 4 checks are strictly PASS
    all_high = _make_strict_dec04_dataset()
    for item in all_high["assumptions"]:
        item["confidence"] = "high"
    all_high_file = tmp_path / "benchmarks_all_high.json"
    all_high_file.write_text(json.dumps(all_high), encoding="utf-8")
    all_high_report = validate_dataset_file(all_high_file, strict_audit=True)
    assert all(c.status == "PASS" for c in all_high_report.checks)


def test_complete_metadata_with_non_uniform_utilization_fails_strict_acceptance(
    tmp_path: Path,
) -> None:
    """Complete PR #3 metadata MUST fail strict acceptance when DEC-04 uniformity breaks."""
    data = _make_strict_dec04_dataset()
    for item in data["assumptions"]:
        if item["variable"] == "utilization_benchmark_air":
            item["low"], item["central"], item["high"] = 70.0, 78.0, 85.0
        elif item["variable"] == "utilization_benchmark_hybrid":
            item["low"], item["central"], item["high"] = 74.0, 82.0, 88.0
        elif item["variable"] == "utilization_benchmark_liquid":
            item["low"], item["central"], item["high"] = 78.0, 85.0, 92.0

    non_uniform_file = tmp_path / "complete_meta_non_uniform.json"
    non_uniform_file.write_text(json.dumps(data), encoding="utf-8")

    # Passes technical compatibility (WARN on DEC-04)
    compat_report = validate_dataset_file(non_uniform_file)
    assert compat_report.passed is True
    assert compat_report.exit_code == 0

    # FAILS both --strict-audit and --strict-metadata because DEC-04 is mandatory for acceptance
    for strict_kwargs in ({"strict_audit": True}, {"strict_metadata": True}):
        strict_report = validate_dataset_file(non_uniform_file, **strict_kwargs)
        assert strict_report.profile == "AUDITED_ACCEPTANCE"
        assert strict_report.passed is False
        assert strict_report.exit_code == 1
        dec04 = next(c for c in strict_report.checks if "DEC-04" in c.name)
        assert dec04.status == "FAIL"
        assert any("DEC-04 acceptance violated" in d for d in dec04.details)

    # Explicit opt-out works only with --strict-metadata, never overrides --strict-audit
    opt_out = validate_dataset_file(
        non_uniform_file,
        strict_metadata=True,
        allow_preliminary_utilization=True,
    )
    assert opt_out.passed is True
    assert opt_out.exit_code == 0

    cannot_bypass_audit = validate_dataset_file(
        non_uniform_file,
        strict_audit=True,
        allow_preliminary_utilization=True,
    )
    assert cannot_bypass_audit.passed is False
    assert cannot_bypass_audit.exit_code == 1


def test_validator_fails_on_broken_pue_ordering_and_rnf4_violation(tmp_path: Path) -> None:
    data = _make_strict_dec04_dataset()
    for item in data["assumptions"]:
        if item["variable"] == "pue_hybrid":
            item["low"], item["central"], item["high"] = 1.60, 1.70, 1.80
        if item["id"] == "ASM-010":
            item["low"], item["central"], item["high"] = 100_000.0, 250_000.0, 450_000.0

    bad_file = tmp_path / "broken_dec04_rnf4.json"
    bad_file.write_text(json.dumps(data), encoding="utf-8")

    report = validate_dataset_file(bad_file, strict_audit=True)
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

    code = main(["--file", str(candidate), "--strict-audit", "--print-golden-master"])
    assert code == 0
    captured = capsys.readouterr().out
    assert "MODE: AUDITED_ACCEPTANCE" in captured
    assert "FINAL VERDICT (AUDITED_ACCEPTANCE): PASS (exit_code=0)" in captured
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
