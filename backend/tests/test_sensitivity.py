"""Layer 3: One-at-a-Time (OAT) sensitivity ranking tests (RF9, no ghost bar #5)."""

from __future__ import annotations

import pytest

from backend.core.loader import JsonBenchmarkLoader, default_benchmarks_path
from backend.core.schemas import CoolingType, EstimateInput
from backend.core.sensitivity import compute_oat_sensitivity

DATASET = JsonBenchmarkLoader(default_benchmarks_path()).load()


@pytest.mark.parametrize("cooling_type", ["air-cooled", "liquid-cooled", "hybrid"])
def test_oat_sensitivity_has_4_active_drivers_and_no_ghost_bar(
    cooling_type: CoolingType,
) -> None:
    inputs = EstimateInput(
        facility_mw=20.0,
        current_utilization_pct=55.0,
        cooling_type=cooling_type,
    )
    items = compute_oat_sensitivity(inputs, DATASET)

    # Exactly 4 active drivers affecting annual_financial_loss_usd (rank 1..4)
    assert len(items) == 4
    assert [item.rank for item in items] == [1, 2, 3, 4]

    # ASM-009 (recoverable_share_pct) must never appear in annual_financial_loss OAT
    assert all(item.assumption_id != "ASM-009" for item in items)
    assert all(item.variable != "recoverable_share_pct" for item in items)

    # Strictly non-increasing impact order with no zero-impact ghost bars when stranded > 0
    deltas = [item.impact_usd_delta for item in items]
    assert deltas == sorted(deltas, reverse=True)
    assert all(delta > 0.0 for delta in deltas)

    for item in items:
        assert item.low_output_usd <= item.central_output_usd <= item.high_output_usd
        assert item.impact_usd_delta == pytest.approx(
            abs(item.high_output_usd - item.low_output_usd), abs=0.05
        )
        assert item.explanation


def test_oat_sensitivity_collapses_cleanly_at_100_pct_utilization() -> None:
    inputs = EstimateInput(
        facility_mw=20.0,
        current_utilization_pct=100.0,
        cooling_type="air-cooled",
    )
    items = compute_oat_sensitivity(inputs, DATASET)

    assert len(items) == 4
    assert all(item.impact_usd_delta == 0.0 for item in items)
    assert all(item.central_output_usd == 0.0 for item in items)


def test_oat_sensitivity_is_deterministic() -> None:
    inputs = EstimateInput(
        facility_mw=35.0,
        current_utilization_pct=62.5,
        cooling_type="hybrid",
    )
    first = [item.model_dump() for item in compute_oat_sensitivity(inputs, DATASET)]
    second = [item.model_dump() for item in compute_oat_sensitivity(inputs, DATASET)]
    assert first == second
