"""Property-based tests with Hypothesis verifying all mathematical invariants (EC-01, RNF5)."""

from __future__ import annotations

from hypothesis import given, settings
from hypothesis import strategies as st

from backend.core.engine import run_full_estimate
from backend.core.loader import JsonBenchmarkLoader, default_benchmarks_path
from backend.core.schemas import CoolingType, EstimateInput, RangeValue

DATASET = JsonBenchmarkLoader(default_benchmarks_path()).load()


def _assert_ordered_non_negative(r: RangeValue) -> None:
    assert 0.0 <= r.low <= r.central <= r.high


@settings(max_examples=200, deadline=None)
@given(
    facility_mw=st.floats(
        min_value=1e-4, max_value=1e5, allow_nan=False, allow_infinity=False
    ),
    current_utilization_pct=st.floats(
        min_value=0.0, max_value=100.0, allow_nan=False, allow_infinity=False
    ),
    cooling_type=st.sampled_from(["air-cooled", "liquid-cooled", "hybrid"]),
)
def test_mathematical_invariants_hold_for_all_valid_inputs(
    facility_mw: float,
    current_utilization_pct: float,
    cooling_type: CoolingType,
) -> None:
    inputs = EstimateInput(
        facility_mw=facility_mw,
        current_utilization_pct=current_utilization_pct,
        cooling_type=cooling_type,
    )
    result = run_full_estimate(inputs, DATASET)
    out = result.outputs

    # 1. Monotonicity and non-negativity on every RangeValue
    _assert_ordered_non_negative(out.stranded_capacity_pct)
    _assert_ordered_non_negative(out.stranded_capacity_mw)
    _assert_ordered_non_negative(out.annual_financial_loss_usd)
    _assert_ordered_non_negative(out.recoverable_value_usd)
    _assert_ordered_non_negative(out.estimated_recovery_time_months)
    _assert_ordered_non_negative(result.kpis.usd_per_mw_lost)

    # 2. Stranded percentage bounded in [0, 100] and <= unused capacity
    assert out.stranded_capacity_pct.high <= 100.0
    assert out.stranded_capacity_pct.high <= (100.0 - current_utilization_pct) + 1e-6

    # 3. Stranded MW bounded in [0, facility_mw]
    assert out.stranded_capacity_mw.high <= facility_mw

    # 4. Recoverable value never exceeds annual financial loss in any scenario
    assert out.recoverable_value_usd.low <= out.annual_financial_loss_usd.low
    assert out.recoverable_value_usd.central <= out.annual_financial_loss_usd.central
    assert out.recoverable_value_usd.high <= out.annual_financial_loss_usd.high

    # 5. Effective capacity bounded in [0, paid_mw]
    eff = result.kpis.effective_vs_paid_capacity_mw
    assert 0.0 <= eff.effective_central_mw <= eff.paid_mw

    # 6. Deterministic reproducibility (RNF5)
    result_repeat = run_full_estimate(inputs, DATASET)
    assert result.model_dump() == result_repeat.model_dump()


@settings(max_examples=75, deadline=None)
@given(
    facility_mw=st.floats(
        min_value=1.0, max_value=500.0, allow_nan=False, allow_infinity=False
    ),
    current_utilization_pct=st.floats(
        min_value=10.0, max_value=50.0, allow_nan=False, allow_infinity=False
    ),
    cooling_type=st.sampled_from(["air-cooled", "liquid-cooled", "hybrid"]),
)
def test_strict_range_separation_under_positive_stranded_scenarios(
    facility_mw: float,
    current_utilization_pct: float,
    cooling_type: CoolingType,
) -> None:
    inputs = EstimateInput(
        facility_mw=facility_mw,
        current_utilization_pct=current_utilization_pct,
        cooling_type=cooling_type,
    )
    out = run_full_estimate(inputs, DATASET).outputs

    for r in (
        out.stranded_capacity_pct,
        out.stranded_capacity_mw,
        out.annual_financial_loss_usd,
        out.recoverable_value_usd,
        out.estimated_recovery_time_months,
    ):
        assert r.low < r.central < r.high
