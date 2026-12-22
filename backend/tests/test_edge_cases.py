"""Layer 2: Edge cases, cooling traceability, warnings, and invalid boundary rejection."""

from __future__ import annotations

import copy
import json
import math

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from backend.api.main import create_app
from backend.core.constants import MAX_SAFE_FACILITY_MW, NumericOverflowError
from backend.core.engine import run_full_estimate
from backend.core.finance import (
    compute_annual_loss_scalar,
    compute_financial_metrics,
    require_finite,
)
from backend.core.loader import JsonBenchmarkLoader, default_benchmarks_path
from backend.core.schemas import BenchmarkDataset, CoolingType, EstimateInput, RangeValue

DATASET = JsonBenchmarkLoader(default_benchmarks_path()).load()


@pytest.mark.parametrize("cooling_type", ["air-cooled", "liquid-cooled", "hybrid"])
def test_full_utilization_100_pct_collapses_stranded_to_zero(
    cooling_type: CoolingType,
) -> None:
    inputs = EstimateInput(
        facility_mw=25.0,
        current_utilization_pct=100.0,
        cooling_type=cooling_type,
    )
    res = run_full_estimate(inputs, DATASET)
    out = res.outputs

    assert out.stranded_capacity_pct.low == 0.0
    assert out.stranded_capacity_pct.central == 0.0
    assert out.stranded_capacity_pct.high == 0.0

    assert out.stranded_capacity_mw.low == 0.0
    assert out.stranded_capacity_mw.central == 0.0
    assert out.stranded_capacity_mw.high == 0.0

    assert out.annual_financial_loss_usd.high == 0.0
    assert out.recoverable_value_usd.high == 0.0
    assert out.estimated_recovery_time_months.low == 0.0
    assert out.estimated_recovery_time_months.central == 0.0
    assert out.estimated_recovery_time_months.high == 0.0

    assert res.kpis.usd_per_mw_lost.high == 0.0
    assert res.kpis.effective_vs_paid_capacity_mw.effective_central_mw == 25.0


@pytest.mark.parametrize("cooling_type", ["air-cooled", "liquid-cooled", "hybrid"])
def test_zero_utilization_is_bounded_and_positive(cooling_type: CoolingType) -> None:
    inputs = EstimateInput(
        facility_mw=10.0,
        current_utilization_pct=0.0,
        cooling_type=cooling_type,
    )
    res = run_full_estimate(inputs, DATASET)
    out = res.outputs

    pct = out.stranded_capacity_pct
    assert 0.0 < pct.low < pct.central < pct.high <= 100.0
    assert 0.0 < out.stranded_capacity_mw.high <= 10.0
    assert out.annual_financial_loss_usd.low > 0.0
    assert out.recoverable_value_usd.high <= out.annual_financial_loss_usd.high
    assert out.estimated_recovery_time_months.low > 0.0


def test_near_full_utilization_99_99_pct_clamps_strictly_to_unused() -> None:
    res = run_full_estimate(
        EstimateInput(facility_mw=50.0, current_utilization_pct=99.99, cooling_type="air-cooled"),
        DATASET,
    )
    assert res.outputs.stranded_capacity_pct.high <= 0.01 + 1e-9
    assert res.outputs.stranded_capacity_mw.high <= 0.01
    assert res.kpis.effective_vs_paid_capacity_mw.effective_central_mw <= 50.0


def test_utilization_above_benchmark_95_pct_air_cooled() -> None:
    res = run_full_estimate(
        EstimateInput(facility_mw=50.0, current_utilization_pct=95.0, cooling_type="air-cooled"),
        DATASET,
    )
    # Unused capacity is 5%, so stranded_capacity_pct cannot exceed 5%
    assert res.outputs.stranded_capacity_pct.high <= 5.0
    assert res.outputs.stranded_capacity_mw.high <= 2.5
    air_bench = DATASET.get_by_variable("utilization_benchmark_air").central
    assert res.kpis.utilization_vs_benchmark_pct.gap_pct == round(95.0 - air_bench, 2)


def test_out_of_reference_mw_triggers_non_blocking_warnings() -> None:
    low_mw = run_full_estimate(
        EstimateInput(facility_mw=0.01, current_utilization_pct=50.0, cooling_type="air-cooled"),
        DATASET,
    )
    assert len(low_mw.warnings) == 1
    assert "below" in low_mw.warnings[0].lower()
    assert 0.0 <= low_mw.outputs.stranded_capacity_mw.high <= 0.01

    high_mw = run_full_estimate(
        EstimateInput(
            facility_mw=1000.0,
            current_utilization_pct=50.0,
            cooling_type="liquid-cooled",
        ),
        DATASET,
    )
    assert len(high_mw.warnings) == 1
    assert "exceeds" in high_mw.warnings[0].lower()
    assert high_mw.outputs.stranded_capacity_mw.high <= 1000.0

    normal_mw = run_full_estimate(
        EstimateInput(facility_mw=20.0, current_utilization_pct=55.0, cooling_type="hybrid"),
        DATASET,
    )
    assert normal_mw.warnings == []


@pytest.mark.parametrize("cooling_type", ["air-cooled", "liquid-cooled", "hybrid"])
def test_assumptions_used_filters_strictly_by_cooling_type(
    cooling_type: CoolingType,
) -> None:
    expected_ids = sorted(
        item.id
        for item in DATASET.assumptions
        if item.cooling_type in (cooling_type, "all")
    )
    excluded_ids = {
        item.id
        for item in DATASET.assumptions
        if item.cooling_type not in (cooling_type, "all")
    }
    res = run_full_estimate(
        EstimateInput(facility_mw=20.0, current_utilization_pct=55.0, cooling_type=cooling_type),
        DATASET,
    )
    assert res.assumptions_used == expected_ids
    assert excluded_ids.isdisjoint(res.assumptions_used)


@pytest.mark.parametrize("utilization_pct", [35.0, 55.0])
def test_cooling_physical_and_economic_invariants_dec04_compatible(
    utilization_pct: float,
) -> None:
    """DEC-04 compatible physical & economic invariants on the active dataset.

    1. Strict PUE ordering: pue_air > pue_hybrid > pue_liquid >= 1.0.
    2. Non-strict utilization benchmark monotonicity: air <= hybrid <= liquid
       (supports both differentiated 0.1.0-seed and uniform 72.5% DEC-04 benchmarks).
    3. Economic output invariant: unit cost per stranded MW strictly follows
       air > hybrid > liquid; and when utilization benchmarks are uniform (DEC-04),
       total annual_financial_loss_usd.central strictly follows air > hybrid > liquid.
    """
    pue_air = DATASET.get_by_variable("pue_air_cooled")
    pue_hybrid = DATASET.get_by_variable("pue_hybrid")
    pue_liquid = DATASET.get_by_variable("pue_liquid_cooled")
    assert pue_air.central > pue_hybrid.central > pue_liquid.central >= 1.0

    bench_air = DATASET.get_by_variable("utilization_benchmark_air")
    bench_hybrid = DATASET.get_by_variable("utilization_benchmark_hybrid")
    bench_liquid = DATASET.get_by_variable("utilization_benchmark_liquid")
    assert bench_air.central <= bench_hybrid.central <= bench_liquid.central

    results = {
        cooling: run_full_estimate(
            EstimateInput(
                facility_mw=20.0,
                current_utilization_pct=utilization_pct,
                cooling_type=cooling,
            ),
            DATASET,
        )
        for cooling in ("air-cooled", "liquid-cooled", "hybrid")
    }

    assert (
        results["air-cooled"].kpis.usd_per_mw_lost.central
        > results["hybrid"].kpis.usd_per_mw_lost.central
        > results["liquid-cooled"].kpis.usd_per_mw_lost.central
    )

    if bench_air.central == bench_hybrid.central == bench_liquid.central:
        assert (
            results["air-cooled"].outputs.annual_financial_loss_usd.central
            > results["hybrid"].outputs.annual_financial_loss_usd.central
            > results["liquid-cooled"].outputs.annual_financial_loss_usd.central
        )


@pytest.mark.parametrize("utilization_pct", [35.0, 55.0])
def test_dec04_uniform_benchmark_enforces_strict_annual_loss_ordering(
    utilization_pct: float,
) -> None:
    """Under DEC-04 (uniform 72.5% utilization), annual loss obeys air > hybrid > liquid."""
    raw = copy.deepcopy(json.loads(default_benchmarks_path().read_text(encoding="utf-8")))
    raw["metadata"]["dataset_version"] = "0.2.0-dec04-test"
    for item in raw["assumptions"]:
        if item["variable"] == "pue_air_cooled":
            item["low"], item["central"], item["high"] = 1.38, 1.54, 1.91
        elif item["variable"] == "pue_hybrid":
            item["low"], item["central"], item["high"] = 1.18, 1.34, 1.54
        elif item["variable"] == "pue_liquid_cooled":
            item["low"], item["central"], item["high"] = 1.10, 1.14, 1.18
        elif item["variable"].startswith("utilization_benchmark_"):
            item["low"], item["central"], item["high"] = 65.0, 72.5, 80.0

    dec04_dataset = BenchmarkDataset.model_validate(raw)
    results = {
        cooling: run_full_estimate(
            EstimateInput(
                facility_mw=20.0,
                current_utilization_pct=utilization_pct,
                cooling_type=cooling,
            ),
            dec04_dataset,
        )
        for cooling in ("air-cooled", "hybrid", "liquid-cooled")
    }

    assert (
        results["air-cooled"].outputs.annual_financial_loss_usd.central
        > results["hybrid"].outputs.annual_financial_loss_usd.central
        > results["liquid-cooled"].outputs.annual_financial_loss_usd.central
    )
    assert (
        results["air-cooled"].kpis.usd_per_mw_lost.central
        > results["hybrid"].kpis.usd_per_mw_lost.central
        > results["liquid-cooled"].kpis.usd_per_mw_lost.central
    )


def test_finance_high_only_recoverable_branch_and_zero_scalar() -> None:
    assert compute_annual_loss_scalar(0.0, 1_000_000.0, 0.08, 1.5) == 0.0
    fin = compute_financial_metrics((0.0, 0.0, 2.0), "air-cooled", DATASET)
    assert fin.estimated_recovery_time_months[0] == 0.0
    assert fin.estimated_recovery_time_months[1] == 0.0
    assert fin.estimated_recovery_time_months[2] > 0.0


def test_numeric_overflow_guards_detect_inf_and_nan() -> None:
    with pytest.raises(NumericOverflowError):
        require_finite(1.0, math.inf)
    with pytest.raises(NumericOverflowError):
        require_finite(math.nan)
    with pytest.raises(NumericOverflowError):
        compute_annual_loss_scalar(1e308, 1e10, 0.08, 1.5)


def test_max_safe_facility_mw_boundary_accepted_and_above_rejected() -> None:
    res = run_full_estimate(
        EstimateInput(
            facility_mw=MAX_SAFE_FACILITY_MW,
            current_utilization_pct=55.0,
            cooling_type="air-cooled",
        ),
        DATASET,
    )
    assert len(res.warnings) == 1
    assert math.isfinite(res.outputs.annual_financial_loss_usd.high)

    with pytest.raises(ValidationError):
        EstimateInput(
            facility_mw=MAX_SAFE_FACILITY_MW + 1.0,
            current_utilization_pct=55.0,
            cooling_type="air-cooled",
        )


def test_range_value_rejects_inverted_bounds() -> None:
    with pytest.raises(ValidationError):
        RangeValue(low=10.0, central=5.0, high=20.0, unit="%")


@pytest.mark.parametrize(
    ("mw", "util"),
    [
        (0.0, 50.0),
        (-1.0, 50.0),
        (20.0, -0.1),
        (20.0, 100.1),
        (math.nan, 50.0),
        (math.inf, 50.0),
        (20.0, math.nan),
        (20.0, math.inf),
    ],
)
def test_schema_rejects_invalid_and_non_finite_inputs(mw: float, util: float) -> None:
    with pytest.raises(ValidationError):
        EstimateInput(facility_mw=mw, current_utilization_pct=util, cooling_type="air-cooled")


@pytest.mark.parametrize(
    "raw_json",
    [
        '{"facility_mw": 0, "current_utilization_pct": 50, "cooling_type": "air-cooled"}',
        '{"facility_mw": -5, "current_utilization_pct": 50, "cooling_type": "air-cooled"}',
        '{"facility_mw": 20, "current_utilization_pct": -1, "cooling_type": "air-cooled"}',
        '{"facility_mw": 20, "current_utilization_pct": 101, "cooling_type": "air-cooled"}',
        '{"facility_mw": NaN, "current_utilization_pct": 50, "cooling_type": "air-cooled"}',
        '{"facility_mw": Infinity, "current_utilization_pct": 50, "cooling_type": "air-cooled"}',
    ],
)
def test_api_rejects_boundary_and_nan_inf_with_422(raw_json: str) -> None:
    app = create_app(rate_limit_enabled=False)
    with TestClient(app) as client:
        resp = client.post(
            "/api/v1/estimate",
            content=raw_json,
            headers={"Content-Type": "application/json"},
        )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "VALIDATION_ERROR"
