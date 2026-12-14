"""Module 4: Deterministic pure-float64 stranded capacity estimation engine (DA-02, EC-01)."""

from __future__ import annotations

from dataclasses import dataclass

from backend.core.constants import (
    DEFAULT_ENGINE_CONSTANTS,
    MODEL_VERSION,
    EngineConstants,
)
from backend.core.finance import (
    ScenarioTriplet,
    compute_financial_metrics,
    compute_kpis,
    format_range,
    require_finite,
)
from backend.core.schemas import (
    BenchmarkDataset,
    EstimateInput,
    EstimateOutput,
    EstimateOutputs,
    RangeValue,
)
from backend.core.sensitivity import compute_oat_sensitivity


@dataclass(frozen=True, slots=True)
class CapacityScenarioResult:
    """Raw high-precision float64 scenario triplets (low, central, high) for capacity outputs."""

    stranded_pct: ScenarioTriplet
    stranded_mw: ScenarioTriplet


def compute_stranded_pct_scalar(
    current_utilization_pct: float,
    utilization_benchmark_pct: float,
    pue: float,
    constants: EngineConstants = DEFAULT_ENGINE_CONSTANTS,
) -> float:
    """Compute stranded capacity percentage for a single scenario point in pure float64.

    Formula (v0.1.0):
        utilization_gap = max(0, utilization_benchmark_pct - current_utilization_pct)
        thermal_overhead = max(0, pue - 1.0) * thermal_penalty_factor
        stranded_pct = clamp(utilization_gap + thermal_overhead, 0, 100 - current_utilization_pct)
    """
    max_unused_pct = max(0.0, 100.0 - current_utilization_pct)
    utilization_gap = max(0.0, utilization_benchmark_pct - current_utilization_pct)
    thermal_overhead = max(0.0, pue - constants.ideal_pue) * constants.thermal_penalty_factor
    raw_stranded = utilization_gap + thermal_overhead
    require_finite(max_unused_pct, utilization_gap, thermal_overhead, raw_stranded)
    return min(max(raw_stranded, 0.0), max_unused_pct)


def _clamp_monotonic(values: ScenarioTriplet, upper_bound: float) -> ScenarioTriplet:
    """Clamp to [0.0, upper_bound] while preserving 0.0 <= low <= central <= high."""
    bound = max(0.0, upper_bound)
    low = min(max(0.0, values[0]), bound)
    central = min(max(low, values[1]), bound)
    high = min(max(central, values[2]), bound)
    return (low, central, high)


def compute_stranded_capacity(
    inputs: EstimateInput,
    dataset: BenchmarkDataset,
    constants: EngineConstants = DEFAULT_ENGINE_CONSTANTS,
) -> CapacityScenarioResult:
    """Propagate low/central/high cooling benchmarks to stranded capacity (% and MW) in float64."""
    pue_item, util_item = dataset.get_cooling_assumptions(inputs.cooling_type)
    max_unused_pct = max(0.0, 100.0 - inputs.current_utilization_pct)

    raw_pct: ScenarioTriplet = (
        compute_stranded_pct_scalar(
            inputs.current_utilization_pct, util_item.low, pue_item.low, constants
        ),
        compute_stranded_pct_scalar(
            inputs.current_utilization_pct, util_item.central, pue_item.central, constants
        ),
        compute_stranded_pct_scalar(
            inputs.current_utilization_pct, util_item.high, pue_item.high, constants
        ),
    )
    pct_values = _clamp_monotonic(raw_pct, max_unused_pct)

    raw_mw: ScenarioTriplet = (
        inputs.facility_mw * (pct_values[0] / 100.0),
        inputs.facility_mw * (pct_values[1] / 100.0),
        inputs.facility_mw * (pct_values[2] / 100.0),
    )
    require_finite(*raw_mw)
    mw_values = _clamp_monotonic(raw_mw, inputs.facility_mw)

    return CapacityScenarioResult(stranded_pct=pct_values, stranded_mw=mw_values)


def generate_range_warnings(
    inputs: EstimateInput,
    constants: EngineConstants = DEFAULT_ENGINE_CONSTANTS,
) -> list[str]:
    """Generate non-blocking warnings when facility_mw is outside 0.5–500 MW (S-03)."""
    warnings: list[str] = []
    if inputs.facility_mw < constants.reference_min_mw:
        warnings.append(
            f"Facility size ({inputs.facility_mw} MW) is below the typical reference calibration "
            f"range ({constants.reference_min_mw}–{constants.reference_max_mw} MW). Interpret "
            "small edge-site economics with caution."
        )
    elif inputs.facility_mw > constants.reference_max_mw:
        warnings.append(
            f"Facility size ({inputs.facility_mw} MW) exceeds the typical reference calibration "
            f"range ({constants.reference_min_mw}–{constants.reference_max_mw} MW). Hyperscale "
            "multi-campus economies of scale may diverge from reference benchmarks."
        )
    return warnings


def run_full_estimate(
    inputs: EstimateInput,
    dataset: BenchmarkDataset,
    constants: EngineConstants = DEFAULT_ENGINE_CONSTANTS,
) -> EstimateOutput:
    """Orchestrate deterministic estimation: capacity, finance, KPIs, sensitivity, and warnings."""
    capacity = compute_stranded_capacity(inputs, dataset, constants)
    finance = compute_financial_metrics(
        stranded_mw=capacity.stranded_mw,
        cooling_type=inputs.cooling_type,
        dataset=dataset,
        constants=constants,
    )

    stranded_pct_range: RangeValue = format_range(
        capacity.stranded_pct,
        unit="%",
        decimals=2,
        max_bound=max(0.0, 100.0 - inputs.current_utilization_pct),
    )
    stranded_mw_range: RangeValue = format_range(
        capacity.stranded_mw,
        unit="MW",
        decimals=2,
        max_bound=inputs.facility_mw,
    )
    annual_loss_range: RangeValue = format_range(
        finance.annual_financial_loss_usd,
        unit="USD/year",
        decimals=2,
    )
    # Guarantee recoverable_value_usd <= annual_financial_loss_usd even after final rounding
    rec_raw: ScenarioTriplet = (
        min(finance.recoverable_value_usd[0], finance.annual_financial_loss_usd[0]),
        min(finance.recoverable_value_usd[1], finance.annual_financial_loss_usd[1]),
        min(finance.recoverable_value_usd[2], finance.annual_financial_loss_usd[2]),
    )
    recoverable_range: RangeValue = format_range(
        rec_raw,
        unit="USD/year",
        decimals=2,
        upper_per_scenario=(
            annual_loss_range.low,
            annual_loss_range.central,
            annual_loss_range.high,
        ),
    )
    recovery_months_range: RangeValue = format_range(
        finance.estimated_recovery_time_months,
        unit="months",
        decimals=2,
    )

    kpis = compute_kpis(
        inputs=inputs,
        stranded_mw_raw=capacity.stranded_mw,
        annual_loss_raw=finance.annual_financial_loss_usd,
        dataset=dataset,
    )

    sensitivity = compute_oat_sensitivity(inputs=inputs, dataset=dataset, constants=constants)
    warnings = generate_range_warnings(inputs, constants)
    assumptions_used = dataset.get_used_assumption_ids(inputs.cooling_type)

    outputs = EstimateOutputs(
        stranded_capacity_pct=stranded_pct_range,
        stranded_capacity_mw=stranded_mw_range,
        annual_financial_loss_usd=annual_loss_range,
        recoverable_value_usd=recoverable_range,
        estimated_recovery_time_months=recovery_months_range,
    )

    return EstimateOutput(
        model_version=MODEL_VERSION,
        dataset_version=dataset.metadata.dataset_version,
        dataset_status=dataset.metadata.status,
        assumptions_used=assumptions_used,
        inputs=inputs,
        outputs=outputs,
        kpis=kpis,
        sensitivity=sensitivity,
        warnings=warnings,
    )
