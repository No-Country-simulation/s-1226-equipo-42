"""Layer 2: Fail-fast benchmark loader, immutability, and RNF4 spread validation tests."""

from __future__ import annotations

import copy
import json
import re
from pathlib import Path

import pytest
from pydantic import ValidationError

from backend.core.constants import MAX_RNF4_SPREAD_RATIO
from backend.core.loader import (
    BenchmarkLoadError,
    JsonBenchmarkLoader,
    default_benchmarks_path,
    validate_rnf4_spread,
)
from backend.core.schemas import DATASET_VERSION_PATTERN, RangeValue


def _read_seed_raw() -> dict:
    with default_benchmarks_path().open("r", encoding="utf-8") as handle:
        return json.load(handle)


def test_load_default_benchmarks_cache_and_immutability() -> None:
    raw = _read_seed_raw()
    loader = JsonBenchmarkLoader(default_benchmarks_path())
    assert loader.file_path == default_benchmarks_path()

    first = loader.load()
    second = loader.load()

    assert first is second
    assert re.fullmatch(DATASET_VERSION_PATTERN, first.metadata.dataset_version)
    assert first.metadata.dataset_version == raw["metadata"]["dataset_version"]
    assert first.metadata.status == raw["metadata"]["status"]
    assert first.metadata.status in ("preliminary_seed", "audited")
    assert len(first.assumptions) == len(raw["assumptions"])
    assert len(first.assumptions) >= 10
    assert all(item.status in ("preliminary_seed", "audited") for item in first.assumptions)
    assert all(
        item.confidence in ("preliminary", "low", "medium", "high")
        for item in first.assumptions
    )

    # Frozen models cannot be mutated in memory across requests
    with pytest.raises(ValidationError):
        first.metadata = first.metadata  # type: ignore[misc]
    with pytest.raises(ValidationError):
        first.assumptions[0].central = 999.0  # type: ignore[misc]
    rv = RangeValue(low=1.0, central=2.0, high=3.0, unit="%")
    with pytest.raises(ValidationError):
        rv.central = 5.0  # type: ignore[misc]

    # RNF4 spread gate passes on loaded default dataset
    validate_rnf4_spread(first, max_spread_ratio=MAX_RNF4_SPREAD_RATIO)

    reloaded = loader.reload()
    assert reloaded is not first
    assert reloaded == first


def test_reject_missing_file(tmp_path: Path) -> None:
    loader = JsonBenchmarkLoader(tmp_path / "does_not_exist.json")
    with pytest.raises(BenchmarkLoadError, match="not found"):
        loader.load()


def test_reject_malformed_json(tmp_path: Path) -> None:
    bad_file = tmp_path / "bad.json"
    bad_file.write_text("{not valid json", encoding="utf-8")
    loader = JsonBenchmarkLoader(bad_file)

    with pytest.raises(BenchmarkLoadError, match="malformed"):
        loader.load()


def test_reject_inverted_range(tmp_path: Path) -> None:
    data = copy.deepcopy(_read_seed_raw())
    data["assumptions"][0]["low"] = 1.90
    data["assumptions"][0]["central"] = 1.58
    data["assumptions"][0]["high"] = 1.75

    bad_file = tmp_path / "inverted.json"
    bad_file.write_text(json.dumps(data), encoding="utf-8")

    with pytest.raises(BenchmarkLoadError, match="validation failed"):
        JsonBenchmarkLoader(bad_file).load()


def test_reject_pue_below_one(tmp_path: Path) -> None:
    data = copy.deepcopy(_read_seed_raw())
    data["assumptions"][0]["low"] = 0.95

    bad_file = tmp_path / "bad_pue.json"
    bad_file.write_text(json.dumps(data), encoding="utf-8")

    with pytest.raises(BenchmarkLoadError, match="validation failed"):
        JsonBenchmarkLoader(bad_file).load()


def test_reject_percentage_above_100(tmp_path: Path) -> None:
    data = copy.deepcopy(_read_seed_raw())
    for item in data["assumptions"]:
        if item["variable"] == "utilization_benchmark_air":
            item["high"] = 105.0

    bad_file = tmp_path / "bad_pct.json"
    bad_file.write_text(json.dumps(data), encoding="utf-8")

    with pytest.raises(BenchmarkLoadError, match="validation failed"):
        JsonBenchmarkLoader(bad_file).load()


def test_reject_missing_required_variable(tmp_path: Path) -> None:
    data = copy.deepcopy(_read_seed_raw())
    data["assumptions"] = data["assumptions"][:-1]

    bad_file = tmp_path / "missing_var.json"
    bad_file.write_text(json.dumps(data), encoding="utf-8")

    with pytest.raises(BenchmarkLoadError, match="validation failed"):
        JsonBenchmarkLoader(bad_file).load()


def test_reject_duplicate_assumption_id(tmp_path: Path) -> None:
    data = copy.deepcopy(_read_seed_raw())
    data["assumptions"][1]["id"] = data["assumptions"][0]["id"]

    bad_file = tmp_path / "dup_id.json"
    bad_file.write_text(json.dumps(data), encoding="utf-8")

    with pytest.raises(BenchmarkLoadError, match="validation failed"):
        JsonBenchmarkLoader(bad_file).load()


def test_reject_duplicate_variable_name(tmp_path: Path) -> None:
    data = copy.deepcopy(_read_seed_raw())
    data["assumptions"][1]["variable"] = data["assumptions"][0]["variable"]

    bad_file = tmp_path / "dup_var.json"
    bad_file.write_text(json.dumps(data), encoding="utf-8")

    with pytest.raises(BenchmarkLoadError, match="validation failed"):
        JsonBenchmarkLoader(bad_file).load()


def test_reject_rnf4_excessive_spread_ratio(tmp_path: Path) -> None:
    data = copy.deepcopy(_read_seed_raw())
    # Set high/low = 4.0 > MAX_RNF4_SPREAD_RATIO (3.5) on ASM-010
    for item in data["assumptions"]:
        if item["id"] == "ASM-010":
            item["low"] = 100000.0
            item["central"] = 250000.0
            item["high"] = 400000.0

    bad_file = tmp_path / "rnf4_wide.json"
    bad_file.write_text(json.dumps(data), encoding="utf-8")

    with pytest.raises(BenchmarkLoadError, match="RNF4 spread validation failed"):
        JsonBenchmarkLoader(bad_file).load()


def test_get_by_variable_unknown_raises_key_error() -> None:
    dataset = JsonBenchmarkLoader(default_benchmarks_path()).load()
    with pytest.raises(KeyError):
        dataset.get_by_variable("non_existent_var")


def test_load_enriched_pr3_metadata_and_region_alias(tmp_path: Path) -> None:
    data = copy.deepcopy(_read_seed_raw())
    data["metadata"]["dataset_version"] = "0.2.0-candidates"
    # Verify `region` alias maps cleanly to `reference_region`
    data["metadata"]["region"] = "North America / United States"
    data["metadata"]["methodology_notes"] = "DEC-01..DEC-08 public benchmark methodology."
    data["metadata"]["global_limitations"] = "Market asking rates; regional electricity spread."
    data["metadata"]["reference_year"] = 2025
    data["metadata"]["base_currency"] = "USD"

    for item in data["assumptions"]:
        item["region"] = "United States"
        item["confidence"] = "medium"
        item["reference_period"] = "2025"
        item["source_year"] = 2025
        item["source_type"] = "team_assumption" if item["id"] == "ASM-009" else "external_source"
        if item["id"] == "ASM-007":
            item["confidence"] = "high"
            item["source_type"] = "mixed"
        if item["id"] == "ASM-009":
            item["confidence"] = "low"

    enriched_file = tmp_path / "benchmarks_020_like.json"
    enriched_file.write_text(json.dumps(data), encoding="utf-8")

    dataset = JsonBenchmarkLoader(enriched_file).load()
    assert dataset.metadata.dataset_version == "0.2.0-candidates"
    assert dataset.metadata.reference_region == "North America / United States"
    assert dataset.metadata.methodology_notes == "DEC-01..DEC-08 public benchmark methodology."
    assert (
        dataset.metadata.global_limitations == "Market asking rates; regional electricity spread."
    )
    assert dataset.metadata.reference_year == 2025
    assert dataset.metadata.base_currency == "USD"

    asm_007 = dataset.get_by_variable("electricity_cost_kwh")
    asm_009 = dataset.get_by_variable("recoverable_share_pct")
    assert asm_007.region == "United States"
    assert asm_007.confidence == "high"
    assert asm_007.source_type == "mixed"
    assert asm_007.reference_period == "2025"
    assert asm_007.source_year == 2025
    assert asm_009.confidence == "low"
    assert asm_009.source_type == "team_assumption"


@pytest.mark.parametrize(
    ("mutate_field", "bad_value"),
    [
        ("confidence", "very_high"),
        ("source_type", "unverified_guess"),
        ("dataset_version", "v0.2-invalid"),
    ],
)
def test_reject_invalid_pr3_metadata_values(
    tmp_path: Path,
    mutate_field: str,
    bad_value: str,
) -> None:
    data = copy.deepcopy(_read_seed_raw())
    if mutate_field == "dataset_version":
        data["metadata"]["dataset_version"] = bad_value
    else:
        data["assumptions"][0][mutate_field] = bad_value

    bad_file = tmp_path / f"bad_{mutate_field}.json"
    bad_file.write_text(json.dumps(data), encoding="utf-8")

    with pytest.raises(BenchmarkLoadError, match="validation failed"):
        JsonBenchmarkLoader(bad_file).load()


@pytest.mark.parametrize("bad_limitations", ["__DELETE__", None, "", "   "])
def test_reject_missing_or_blank_limitations(
    tmp_path: Path,
    bad_limitations: str | None,
) -> None:
    data = copy.deepcopy(_read_seed_raw())
    if bad_limitations == "__DELETE__":
        del data["assumptions"][0]["limitations"]
    else:
        data["assumptions"][0]["limitations"] = bad_limitations

    bad_file = tmp_path / "bad_limitations.json"
    bad_file.write_text(json.dumps(data), encoding="utf-8")

    with pytest.raises(BenchmarkLoadError, match="validation failed"):
        JsonBenchmarkLoader(bad_file).load()
