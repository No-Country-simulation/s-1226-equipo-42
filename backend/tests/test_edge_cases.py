"""Edge case tests: 0% & 100% utilization, extreme MW bounds, warnings, and cooling types."""

from __future__ import annotations

import pytest

from backend.core.engine import run_full_estimate
from backend.core.loader import JsonBenchmarkLoader, default_benchmarks_path
from backend.core.schemas import CoolingType, EstimateInput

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


def test_out_of_reference_mw_triggers_non_blocking_warnings() -> None:
    low_mw = run_full_estimate(
        EstimateInput(facility_mw=0.2, current_utilization_pct=50.0, cooling_type="air-cooled"),
        DATASET,
    )
    assert len(low_mw.warnings) == 1
    assert "below" in low_mw.warnings[0].lower()
    assert low_mw.outputs.stranded_capacity_mw.high <= 0.2

    high_mw = run_full_estimate(
        EstimateInput(
            facility_mw=750.0,
            current_utilization_pct=50.0,
            cooling_type="liquid-cooled",
        ),
        DATASET,
    )
    assert len(high_mw.warnings) == 1
    assert "exceeds" in high_mw.warnings[0].lower()
    assert high_mw.outputs.stranded_capacity_mw.high <= 750.0

    normal_mw = run_full_estimate(
        EstimateInput(facility_mw=20.0, current_utilization_pct=55.0, cooling_type="hybrid"),
        DATASET,
    )
    assert normal_mw.warnings == []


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


def test_high_utilization_near_ceiling_clamps_to_unused_capacity() -> None:
    res = run_full_estimate(
        EstimateInput(facility_mw=50.0, current_utilization_pct=98.0, cooling_type="air-cooled"),
        DATASET,
    )
    # Unused capacity is 2%, so stranded_capacity_pct cannot exceed 2%
    assert res.outputs.stranded_capacity_pct.high <= 2.0
    assert res.outputs.stranded_capacity_mw.high <= 1.0
