"""Module 5: Financial impact, recoverable value, payback time, and business KPIs."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from backend.core.schemas import (
    BenchmarkDataset,
    CoolingType,
    EffectiveCapacityKPI,
    EstimateInput,
    EstimateKPIs,
    RangeValue,
    UtilizationBenchmarkKPI,
)

# Transparent physical/time conversion constants:
KW_PER_MW = 1000.0
HOURS_PER_YEAR = 8760.0
MONTHS_PER_YEAR = 12.0

# Transparent engineering constant (S-04):
# Idle power draw ratio of powered infrastructure and cooling supporting stranded MW.
IDLE_POWER_RATIO = 0.35


@dataclass(frozen=True)
class FinancialScenarioResult:
    """High-precision financial scenario arrays [low, central, high]."""

    annual_financial_loss_usd: np.ndarray
    recoverable_value_usd: np.ndarray
    estimated_recovery_time_months: np.ndarray


def compute_annual_loss_scalar(
    stranded_mw: float,
    annual_infra_cost_per_mw: float,
    electricity_cost_kwh: float,
    pue: float,
) -> float:
    """Compute annual financial loss (USD/year) for a single scenario point.

    Formula (v0.1.0):
        infra_loss  = stranded_mw * annual_infra_cost_per_mw
        energy_loss = stranded_mw * 1000 * 8760 * electricity_cost_kwh * pue * IDLE_POWER_RATIO
        total_loss  = infra_loss + energy_loss
    """
    if stranded_mw <= 0.0:
        return 0.0
    infra_loss = stranded_mw * annual_infra_cost_per_mw
    energy_loss = (
        stranded_mw * KW_PER_MW * HOURS_PER_YEAR * electricity_cost_kwh * pue * IDLE_POWER_RATIO
    )
    return float(max(0.0, infra_loss + energy_loss))


def compute_unit_loss_per_mw_scalar(
    annual_infra_cost_per_mw: float,
    electricity_cost_kwh: float,
    pue: float,
) -> float:
    """Compute annual USD lost per stranded MW (independent of facility scale)."""
    energy_per_mw = KW_PER_MW * HOURS_PER_YEAR * electricity_cost_kwh * pue * IDLE_POWER_RATIO
    return float(max(0.0, annual_infra_cost_per_mw + energy_per_mw))


def compute_financial_metrics(
    stranded_mw: np.ndarray,
    cooling_type: CoolingType,
    dataset: BenchmarkDataset,
) -> FinancialScenarioResult:
    """Compute annual loss, recoverable value, and payback months across [low, central, high].

    All assumptions are read from the validated BenchmarkDataset (DA-03).
    """
    pue_item, _ = dataset.get_cooling_assumptions(cooling_type)
    elec = dataset.get_by_variable("electricity_cost_kwh")
    infra = dataset.get_by_variable("annual_infra_cost_per_mw")
    rec_share = dataset.get_by_variable("recoverable_share_pct")
    impl_cost = dataset.get_by_variable("recovery_implementation_cost_per_mw")

    pue_arr = np.array([pue_item.low, pue_item.central, pue_item.high], dtype=np.float64)
    elec_arr = np.array([elec.low, elec.central, elec.high], dtype=np.float64)
    infra_arr = np.array([infra.low, infra.central, infra.high], dtype=np.float64)
    rec_share_arr = (
        np.array([rec_share.low, rec_share.central, rec_share.high], dtype=np.float64) / 100.0
    )

    unit_loss_arr = infra_arr + (
        KW_PER_MW * HOURS_PER_YEAR * elec_arr * pue_arr * IDLE_POWER_RATIO
    )
    annual_loss = np.maximum(0.0, stranded_mw * unit_loss_arr)
    annual_loss = np.maximum.accumulate(annual_loss)

    recoverable = np.clip(annual_loss * rec_share_arr, 0.0, annual_loss)
    recoverable = np.maximum.accumulate(recoverable)

    # Payback period (months): ordered fastest (low) -> base (central) -> slowest (high).
    # Since (stranded_mw * impl_cost) / (recoverable / 12) simplifies to
    # (impl_cost * 12) / (unit_loss * rec_share) whenever stranded_mw > 0,
    # Pairing lowest implementation cost with highest recoverable yield/MW gives fastest payback,
    # and highest implementation cost with lowest recoverable yield/MW gives slowest payback.
    if float(recoverable[2]) <= 0.0:
        recovery_months = np.array([0.0, 0.0, 0.0], dtype=np.float64)
    elif float(recoverable[1]) <= 0.0:
        # Only high scenario has positive recoverable value
        high_months = (
            (float(stranded_mw[2]) * impl_cost.high) / (float(recoverable[2]) / MONTHS_PER_YEAR)
        )
        recovery_months = np.array([0.0, 0.0, max(0.0, high_months)], dtype=np.float64)
    else:
        yield_low = float(unit_loss_arr[0] * rec_share_arr[0])
        yield_central = float(unit_loss_arr[1] * rec_share_arr[1])
        yield_high = float(unit_loss_arr[2] * rec_share_arr[2])

        fast_months = (impl_cost.low * MONTHS_PER_YEAR) / yield_high if yield_high > 0.0 else 0.0
        base_months = (
            (impl_cost.central * MONTHS_PER_YEAR) / yield_central if yield_central > 0.0 else 0.0
        )
        slow_months = (
            (impl_cost.high * MONTHS_PER_YEAR) / yield_low if yield_low > 0.0 else base_months
        )
        recovery_months = np.maximum(
            0.0, np.array([fast_months, base_months, slow_months], dtype=np.float64)
        )
        recovery_months = np.maximum.accumulate(recovery_months)

    return FinancialScenarioResult(
        annual_financial_loss_usd=annual_loss,
        recoverable_value_usd=recoverable,
        estimated_recovery_time_months=recovery_months,
    )


def format_range(
    values: np.ndarray,
    *,
    unit: str,
    decimals: int,
    max_bound: float | None = None,
    upper_per_scenario: np.ndarray | None = None,
) -> RangeValue:
    """Round a 3-element [low, central, high] array while strictly preserving all invariants."""
    arr = np.asarray(values, dtype=np.float64).copy()
    arr = np.maximum(0.0, arr)

    # Avoid coarse rounding pushing tiny positive numbers above max_bound
    effective_decimals = decimals
    if max_bound is not None and 0.0 < max_bound < 10.0 ** (-(decimals - 1)):
        effective_decimals = max(decimals, 8)

    rounded = np.round(arr, effective_decimals)

    if max_bound is not None:
        rounded = np.minimum(rounded, max_bound)
    if upper_per_scenario is not None:
        rounded = np.minimum(rounded, upper_per_scenario)

    rounded = np.maximum(0.0, rounded)
    low, central, high = float(rounded[0]), float(rounded[1]), float(rounded[2])

    # Strictly preserve low <= central <= high
    if central < low:
        central = low
    if high < central:
        high = central

    return RangeValue(low=low, central=central, high=high, unit=unit)


def compute_kpis(
    *,
    inputs: EstimateInput,
    stranded_mw_raw: np.ndarray,
    stranded_mw_central_formatted: float,
    annual_loss_raw: np.ndarray,
    dataset: BenchmarkDataset,
) -> EstimateKPIs:
    """Compute the three mandatory executive KPIs."""
    _, util_item = dataset.get_cooling_assumptions(inputs.cooling_type)

    usd_per_mw = np.array(
        [
            float(annual_loss_raw[i] / stranded_mw_raw[i]) if stranded_mw_raw[i] > 0.0 else 0.0
            for i in range(3)
        ],
        dtype=np.float64,
    )
    usd_per_mw = np.maximum.accumulate(np.maximum(0.0, usd_per_mw))

    usd_per_mw_range = format_range(usd_per_mw, unit="USD/MW-year", decimals=2)

    utilization_kpi = UtilizationBenchmarkKPI(
        current=round(inputs.current_utilization_pct, 2),
        benchmark_central=round(util_item.central, 2),
        gap_pct=round(inputs.current_utilization_pct - util_item.central, 2),
        unit="%",
    )

    effective_central = max(0.0, inputs.facility_mw - stranded_mw_central_formatted)
    if inputs.facility_mw >= 0.01:
        effective_central = min(inputs.facility_mw, round(effective_central, 4))

    effective_kpi = EffectiveCapacityKPI(
        paid_mw=inputs.facility_mw,
        effective_central_mw=effective_central,
        unit="MW",
    )

    return EstimateKPIs(
        usd_per_mw_lost=usd_per_mw_range,
        utilization_vs_benchmark_pct=utilization_kpi,
        effective_vs_paid_capacity_mw=effective_kpi,
    )
