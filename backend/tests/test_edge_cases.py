"""Layer 2: Edge cases, cooling traceability, warnings, and invalid boundary rejection."""

from __future__ import annotations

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
from backend.core.schemas import CoolingType, EstimateInput, RangeValue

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
    assert res.kpis.utilization_vs_benchmark_pct.gap_pct == 17.0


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


@pytest.mark.parametrize(
    ("cooling_type", "expected_ids"),
    [
        ("air-cooled", ["ASM-001", "ASM-004", "ASM-007", "ASM-008", "ASM-009", "ASM-010"]),
        ("liquid-cooled", ["ASM-002", "ASM-005", "ASM-007", "ASM-008", "ASM-009", "ASM-010"]),
        ("hybrid", ["ASM-003", "ASM-006", "ASM-007", "ASM-008", "ASM-009", "ASM-010"]),
    ],
)
def test_assumptions_used_filters_strictly_by_cooling_type(
    cooling_type: CoolingType,
    expected_ids: list[str],
) -> None:
    res = run_full_estimate(
        EstimateInput(facility_mw=20.0, current_utilization_pct=55.0, cooling_type=cooling_type),
        DATASET,
    )
    assert res.assumptions_used == expected_ids


def test_cooling_types_reflect_distinct_benchmarks() -> None:
    results = {
        cooling: run_full_estimate(
            EstimateInput(facility_mw=20.0, current_utilization_pct=60.0, cooling_type=cooling),
            DATASET,
        )
        for cooling in ("air-cooled", "liquid-cooled", "hybrid")
    }

    air_bench = results["air-cooled"].kpis.utilization_vs_benchmark_pct.benchmark_central
    hybrid_bench = results["hybrid"].kpis.utilization_vs_benchmark_pct.benchmark_central
    liquid_bench = results["liquid-cooled"].kpis.utilization_vs_benchmark_pct.benchmark_central

    assert air_bench < hybrid_bench < liquid_bench
    air_unit = results["air-cooled"].kpis.usd_per_mw_lost.central
    liquid_unit = results["liquid-cooled"].kpis.usd_per_mw_lost.central
    assert air_unit > liquid_unit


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
