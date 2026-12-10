"""Tests for decoupled benchmark loading and strict Pydantic validation (DA-03)."""

from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest

from backend.core.loader import BenchmarkLoadError, JsonBenchmarkLoader, default_benchmarks_path


def _read_seed_raw() -> dict:
    with default_benchmarks_path().open("r", encoding="utf-8") as handle:
        return json.load(handle)


def test_load_default_benchmarks_and_cache() -> None:
    loader = JsonBenchmarkLoader(default_benchmarks_path())
    first = loader.load()
    second = loader.load()

    assert first is second
    assert first.metadata.dataset_version == "0.1.0-seed"
    assert first.metadata.status == "preliminary_seed"
    assert len(first.assumptions) == 10
    assert all(item.status == "preliminary_seed" for item in first.assumptions)
    assert all(item.confidence == "preliminary" for item in first.assumptions)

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
    # Invert low > central on ASM-001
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


def test_get_by_variable_unknown_raises_key_error() -> None:
    dataset = JsonBenchmarkLoader(default_benchmarks_path()).load()
    with pytest.raises(KeyError):
        dataset.get_by_variable("non_existent_var")
