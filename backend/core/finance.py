"""Module 5: Pure-float64 financial impact, recoverable value, payback time, and KPIs."""

from __future__ import annotations

from dataclasses import dataclass

from backend.core.constants import (
    DEFAULT_ENGINE_CONSTANTS,
    EngineConstants,
)
from backend.core.schemas import (
    BenchmarkDataset,
    CoolingType,
    EffectiveCapacityKPI,
    EstimateInput,
    EstimateKPIs,
    RangeValue,
    UtilizationBenchmarkKPI,
)

ScenarioTriplet = tuple[float, float, float]


@dataclass(frozen=True, slots=True)
class FinancialScenarioResult:
    """High-precision float64 financial scenario triplets (low, central, high)."""

    annual_financial_loss_usd: ScenarioTriplet
    recoverable_value_usd: ScenarioTriplet
    estimated_recovery_time_months: ScenarioTriplet


def _ensure_monotonic_non_negative(values: ScenarioTriplet) -> ScenarioTriplet:
    """Guarantee 0.0 <= low <= central <= high in pure float64 without intermediate rounding."""
    low = max(0.0, float(values[0]))
    central = max(low, float(values[1]))
    high = max(central, float(values[2]))
    return (low, central, high)


def compute_annual_loss_scalar(
    stranded_mw: float,
    annual_infra_cost_per_mw: float,
    electricity_cost_kwh: float,
    pue: float,
    constants: EngineConstants = DEFAULT_ENGINE_CONSTANTS,
) -> float:
    """Compute annual financial loss (USD/year) for a single scenario point in float64.

    Formula (v0.1.0):
        infra_loss  = stranded_mw * annual_infra_cost_per_mw
        energy_loss = stranded_mw * 1000 * 8760 * electricity_cost_kwh * pue * idle_power_ratio
        total_loss  = infra_loss + energy_loss
    """
    if stranded_mw <= 0.0:
        return 0.0
    infra_loss = stranded_mw * annual_infra_cost_per_mw
    energy_loss = (
        stranded_mw
        * constants.kw_per_mw
        * constants.hours_per_year
        * electricity_cost_kwh
        * pue
        * constants.default_idle_power_ratio
    )
    return max(0.0, infra_loss + energy_loss)


def compute_unit_loss_per_mw_scalar(
    annual_infra_cost_per_mw: float,
    electricity_cost_kwh: float,
    pue: float,
    constants: EngineConstants = DEFAULT_ENGINE_CONSTANTS,
) -> float:
    """Compute annual USD lost per stranded MW in float64 (independent of facility scale)."""
    energy_per_mw = (
        constants.kw_per_mw
        * constants.hours_per_year
        * electricity_cost_kwh
        * pue
        * constants.default_idle_power_ratio
    )
    return max(0.0, annual_infra_cost_per_mw + energy_per_mw)


def compute_financial_metrics(
    stranded_mw: ScenarioTriplet,
    cooling_type: CoolingType,
    dataset: BenchmarkDataset,
    constants: EngineConstants = DEFAULT_ENGINE_CONSTANTS,
) -> FinancialScenarioResult:
    """Compute annual loss, recoverable value, and payback months across (low, central, high).

    All arithmetic executes in full float64 precision; no intermediate rounding is applied.
    All market assumptions are read from the validated BenchmarkDataset (DA-03).
    """
    pue_item, _ = dataset.get_cooling_assumptions(cooling_type)
    elec = dataset.get_by_variable("electricity_cost_kwh")
    infra = dataset.get_by_variable("annual_infra_cost_per_mw")
    rec_share = dataset.get_by_variable("recoverable_share_pct")
    impl_cost = dataset.get_by_variable("recovery_implementation_cost_per_mw")

    pue_vals = (pue_item.low, pue_item.central, pue_item.high)
    elec_vals = (elec.low, elec.central, elec.high)
    infra_vals = (infra.low, infra.central, infra.high)
    rec_fracs = (rec_share.low / 100.0, rec_share.central / 100.0, rec_share.high / 100.0)

    unit_losses = (
        compute_unit_loss_per_mw_scalar(infra_vals[0], elec_vals[0], pue_vals[0], constants),
        compute_unit_loss_per_mw_scalar(infra_vals[1], elec_vals[1], pue_vals[1], constants),
        compute_unit_loss_per_mw_scalar(infra_vals[2], elec_vals[2], pue_vals[2], constants),
    )

    annual_loss = _ensure_monotonic_non_negative(
        (
            stranded_mw[0] * unit_losses[0],
            stranded_mw[1] * unit_losses[1],
            stranded_mw[2] * unit_losses[2],
        )
    )

    recoverable = _ensure_monotonic_non_negative(
        (
            min(annual_loss[0], annual_loss[0] * rec_fracs[0]),
            min(annual_loss[1], annual_loss[1] * rec_fracs[1]),
            min(annual_loss[2], annual_loss[2] * rec_fracs[2]),
        )
    )

    # Payback period (months): ordered fastest (low) -> base (central) -> slowest (high).
    # Pairing lowest implementation cost with highest recoverable yield/MW gives fastest payback,
    # and highest implementation cost with lowest recoverable yield/MW gives slowest payback.
    months_per_year = constants.months_per_year
    if recoverable[2] <= 0.0:
        recovery_months: ScenarioTriplet = (0.0, 0.0, 0.0)
    elif recoverable[1] <= 0.0:
        high_months = (stranded_mw[2] * impl_cost.high) / (recoverable[2] / months_per_year)
        recovery_months = (0.0, 0.0, max(0.0, high_months))
    else:
        yield_low = unit_losses[0] * rec_fracs[0]
        yield_central = unit_losses[1] * rec_fracs[1]
        yield_high = unit_losses[2] * rec_fracs[2]

        fast_months = (impl_cost.low * months_per_year) / yield_high if yield_high > 0.0 else 0.0
        base_months = (
            (impl_cost.central * months_per_year) / yield_central if yield_central > 0.0 else 0.0
        )
        slow_months = (
            (impl_cost.high * months_per_year) / yield_low if yield_low > 0.0 else base_months
        )
        recovery_months = _ensure_monotonic_non_negative((fast_months, base_months, slow_months))

    return FinancialScenarioResult(
        annual_financial_loss_usd=annual_loss,
        recoverable_value_usd=recoverable,
        estimated_recovery_time_months=recovery_months,
    )


def format_range(
    values: ScenarioTriplet,
    *,
    unit: str,
    decimals: int = 2,
    max_bound: float | None = None,
    upper_per_scenario: ScenarioTriplet | None = None,
) -> RangeValue:
    """Round a float64 (low, central, high) triplet into a final DTO preserving all invariants."""
    effective_decimals = decimals
    if max_bound is not None and 0.0 < max_bound < 10.0 ** (-(decimals - 1)):
        effective_decimals = max(decimals, 8)

    rounded = [round(max(0.0, float(v)), effective_decimals) for v in values]

    if max_bound is not None:
        rounded = [min(v, max_bound) for v in rounded]
    if upper_per_scenario is not None:
        rounded = [min(v, upper_per_scenario[idx]) for idx, v in enumerate(rounded)]

    low = max(0.0, rounded[0])
    central = max(low, rounded[1])
    high = max(central, rounded[2])

    return RangeValue(low=low, central=central, high=high, unit=unit)


def compute_kpis(
    *,
    inputs: EstimateInput,
    stranded_mw_raw: ScenarioTriplet,
    annual_loss_raw: ScenarioTriplet,
    dataset: BenchmarkDataset,
) -> EstimateKPIs:
    """Compute the three mandatory executive KPIs from raw float64 arrays."""
    _, util_item = dataset.get_cooling_assumptions(inputs.cooling_type)

    usd_per_mw = _ensure_monotonic_non_negative(
        (
            annual_loss_raw[0] / stranded_mw_raw[0] if stranded_mw_raw[0] > 0.0 else 0.0,
            annual_loss_raw[1] / stranded_mw_raw[1] if stranded_mw_raw[1] > 0.0 else 0.0,
            annual_loss_raw[2] / stranded_mw_raw[2] if stranded_mw_raw[2] > 0.0 else 0.0,
        )
    )
    usd_per_mw_range = format_range(usd_per_mw, unit="USD/MW-year", decimals=2)

    utilization_kpi = UtilizationBenchmarkKPI(
        current=round(inputs.current_utilization_pct, 2),
        benchmark_central=round(util_item.central, 2),
        gap_pct=round(inputs.current_utilization_pct - util_item.central, 2),
        unit="%",
    )

    effective_central_raw = max(0.0, inputs.facility_mw - stranded_mw_raw[1])
    if inputs.facility_mw >= 0.1:
        effective_central = min(inputs.facility_mw, round(effective_central_raw, 2))
    else:
        effective_central = min(inputs.facility_mw, round(effective_central_raw, 8))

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
