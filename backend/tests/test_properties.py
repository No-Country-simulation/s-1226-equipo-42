"""Layer 1: Property-based tests (Hypothesis >= 200 examples) for EC-01 & economic monotonicity."""

from __future__ import annotations

from hypothesis import assume, given, settings
from hypothesis import strategies as st

from backend.core.engine import run_full_estimate
from backend.core.loader import JsonBenchmarkLoader, default_benchmarks_path
from backend.core.schemas import CoolingType, EstimateInput, RangeValue

DATASET = JsonBenchmarkLoader(default_benchmarks_path()).load()

COOLING_STRATEGY = st.sampled_from(["air-cooled", "liquid-cooled", "hybrid"])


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
    cooling_type=COOLING_STRATEGY,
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

    # 6. assumptions_used strictly filtered to 6 sorted IDs for the cooling type
    assert len(result.assumptions_used) == 6
    assert result.assumptions_used == sorted(result.assumptions_used)

    # 7. Deterministic reproducibility: f(x) == f(x) (RNF5)
    result_repeat = run_full_estimate(inputs, DATASET)
    assert result.model_dump() == result_repeat.model_dump()


@settings(max_examples=200, deadline=None)
@given(
    facility_mw=st.floats(
        min_value=1.0, max_value=500.0, allow_nan=False, allow_infinity=False
    ),
    current_utilization_pct=st.floats(
        min_value=10.0, max_value=50.0, allow_nan=False, allow_infinity=False
    ),
    cooling_type=COOLING_STRATEGY,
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


@settings(max_examples=200, deadline=None)
@given(
    mw_1=st.floats(min_value=0.01, max_value=5000.0, allow_nan=False, allow_infinity=False),
    mw_delta=st.floats(min_value=0.01, max_value=5000.0, allow_nan=False, allow_infinity=False),
    current_utilization_pct=st.floats(
        min_value=0.0, max_value=100.0, allow_nan=False, allow_infinity=False
    ),
    cooling_type=COOLING_STRATEGY,
)
def test_economic_monotonicity_higher_mw_never_reduces_annual_loss(
    mw_1: float,
    mw_delta: float,
    current_utilization_pct: float,
    cooling_type: CoolingType,
) -> None:
    mw_2 = mw_1 + mw_delta
    res_1 = run_full_estimate(
        EstimateInput(
            facility_mw=mw_1,
            current_utilization_pct=current_utilization_pct,
            cooling_type=cooling_type,
        ),
        DATASET,
    )
    res_2 = run_full_estimate(
        EstimateInput(
            facility_mw=mw_2,
            current_utilization_pct=current_utilization_pct,
            cooling_type=cooling_type,
        ),
        DATASET,
    )
    assert res_2.outputs.annual_financial_loss_usd.central >= (
        res_1.outputs.annual_financial_loss_usd.central
    )


@settings(max_examples=200, deadline=None)
@given(
    facility_mw=st.floats(min_value=0.5, max_value=1000.0, allow_nan=False, allow_infinity=False),
    util_1=st.floats(min_value=0.0, max_value=99.9, allow_nan=False, allow_infinity=False),
    util_2=st.floats(min_value=0.1, max_value=100.0, allow_nan=False, allow_infinity=False),
    cooling_type=COOLING_STRATEGY,
)
def test_economic_monotonicity_higher_utilization_never_increases_stranded_pct(
    facility_mw: float,
    util_1: float,
    util_2: float,
    cooling_type: CoolingType,
) -> None:
    assume(util_2 > util_1)
    res_1 = run_full_estimate(
        EstimateInput(
            facility_mw=facility_mw,
            current_utilization_pct=util_1,
            cooling_type=cooling_type,
        ),
        DATASET,
    )
    res_2 = run_full_estimate(
        EstimateInput(
            facility_mw=facility_mw,
            current_utilization_pct=util_2,
            cooling_type=cooling_type,
        ),
        DATASET,
    )
    assert res_2.outputs.stranded_capacity_pct.central <= (
        res_1.outputs.stranded_capacity_pct.central
    )
