"""Layer 1: Bit-exact arithmetic regression tests on an immutable synthetic dataset.

These tests guard engine.py, finance.py, and sensitivity.py against silent mathematical
regressions independently of whatever version/values live in data/benchmarks.json.
"""

from __future__ import annotations

from backend.core.engine import run_full_estimate
from backend.core.schemas import BenchmarkDataset, EstimateInput


def test_exact_capacity_finance_kpis_on_synthetic_dataset(
    synthetic_dataset: BenchmarkDataset,
) -> None:
    """Verify every output & KPI bit-for-bit against hand-derived float64 formulas."""
    inputs = EstimateInput(
        facility_mw=10.0,
        current_utilization_pct=50.0,
        cooling_type="air-cooled",
    )
    res = run_full_estimate(inputs, synthetic_dataset)

    assert res.dataset_version == "9.9.9-synthetic"
    assert res.dataset_status == "audited"
    assert res.warnings == []
    assert res.assumptions_used == [
        "ASM-001",
        "ASM-004",
        "ASM-007",
        "ASM-008",
        "ASM-009",
        "ASM-010",
    ]

    # Stranded capacity (%): (bench - 50) + (pue - 1.0) * 10
    # low: 10 + 2 = 12.0%, central: 20 + 5 = 25.0%, high: 30 + 8 = 38.0%
    assert res.outputs.stranded_capacity_pct.low == 12.0
    assert res.outputs.stranded_capacity_pct.central == 25.0
    assert res.outputs.stranded_capacity_pct.high == 38.0

    # Stranded capacity (MW): facility_mw * pct / 100
    assert res.outputs.stranded_capacity_mw.low == 1.2
    assert res.outputs.stranded_capacity_mw.central == 2.5
    assert res.outputs.stranded_capacity_mw.high == 3.8

    # Unit loss per MW: infra + 1000 * 8760 * elec * pue * 0.35
    # low: 1,183,960.0 | central: 2,459,900.0 | high: 3,827,820.0
    assert res.kpis.usd_per_mw_lost.low == 1_183_960.0
    assert res.kpis.usd_per_mw_lost.central == 2_459_900.0
    assert res.kpis.usd_per_mw_lost.high == 3_827_820.0

    # Annual financial loss (USD/year): stranded_mw * unit_loss
    assert res.outputs.annual_financial_loss_usd.low == 1_420_752.0
    assert res.outputs.annual_financial_loss_usd.central == 6_149_750.0
    assert res.outputs.annual_financial_loss_usd.high == 14_545_716.0

    # Recoverable value (USD/year): annual_loss * (30%, 50%, 70%)
    assert res.outputs.recoverable_value_usd.low == 426_225.6
    assert res.outputs.recoverable_value_usd.central == 3_074_875.0
    assert res.outputs.recoverable_value_usd.high == 10_182_001.2

    # Payback (months):
    # fast = 500,000 * 12 / (3,827,820 * 0.70) = 2.24
    # base = 1,000,000 * 12 / (2,459,900 * 0.50) = 9.76
    # slow = 1,500,000 * 12 / (1,183,960 * 0.30) = 50.68
    assert res.outputs.estimated_recovery_time_months.low == 2.24
    assert res.outputs.estimated_recovery_time_months.central == 9.76
    assert res.outputs.estimated_recovery_time_months.high == 50.68

    # Remaining KPIs
    assert res.kpis.utilization_vs_benchmark_pct.current == 50.0
    assert res.kpis.utilization_vs_benchmark_pct.benchmark_central == 70.0
    assert res.kpis.utilization_vs_benchmark_pct.gap_pct == -20.0
    assert res.kpis.effective_vs_paid_capacity_mw.paid_mw == 10.0
    assert res.kpis.effective_vs_paid_capacity_mw.effective_central_mw == 7.5


def test_exact_oat_sensitivity_ranking_on_synthetic_dataset(
    synthetic_dataset: BenchmarkDataset,
) -> None:
    """Verify exact 4-driver OAT values, deltas, and ranking bit-for-bit."""
    inputs = EstimateInput(
        facility_mw=10.0,
        current_utilization_pct=50.0,
        cooling_type="air-cooled",
    )
    items = run_full_estimate(inputs, synthetic_dataset).sensitivity

    assert len(items) == 4
    assert [item.rank for item in items] == [1, 2, 3, 4]
    assert [item.assumption_id for item in items] == [
        "ASM-008",
        "ASM-004",
        "ASM-001",
        "ASM-007",
    ]
    assert all(item.assumption_id != "ASM-009" for item in items)

    expected = [
        ("ASM-008", 3_649_750.0, 6_149_750.0, 8_649_750.0, 5_000_000.0),
        ("ASM-004", 3_689_850.0, 6_149_750.0, 8_609_650.0, 4_919_800.0),
        ("ASM-001", 5_209_424.0, 6_149_750.0, 7_145_264.0, 1_935_840.0),
        ("ASM-007", 5_574_875.0, 6_149_750.0, 6_724_625.0, 1_149_750.0),
    ]
    for item, (asm_id, low_usd, central_usd, high_usd, delta_usd) in zip(
        items, expected, strict=True
    ):
        assert item.assumption_id == asm_id
        assert item.low_output_usd == low_usd
        assert item.central_output_usd == central_usd
        assert item.high_output_usd == high_usd
        assert item.impact_usd_delta == delta_usd


def test_exact_cooling_ordering_on_synthetic_dataset(
    synthetic_dataset: BenchmarkDataset,
) -> None:
    """Under DEC-04 uniform utilization, air > hybrid > liquid strictly holds on synthetic data."""
    losses = {
        cooling: run_full_estimate(
            EstimateInput(facility_mw=10.0, current_utilization_pct=50.0, cooling_type=cooling),
            synthetic_dataset,
        ).outputs.annual_financial_loss_usd.central
        for cooling in ("air-cooled", "hybrid", "liquid-cooled")
    }
    assert losses["air-cooled"] == 6_149_750.0
    assert losses["air-cooled"] > losses["hybrid"] > losses["liquid-cooled"] > 0.0
