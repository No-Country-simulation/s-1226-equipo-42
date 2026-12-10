"""Module 4: Deterministic stranded capacity estimation engine (DA-02, DA-03, EC-01)."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from backend.core.finance import (
    compute_financial_metrics,
    compute_kpis,
    format_range,
)
from backend.core.schemas import (
    BenchmarkDataset,
    EstimateInput,
    EstimateOutput,
    EstimateOutputs,
    RangeValue,
)
from backend.core.sensitivity import compute_oat_sensitivity

MODEL_VERSION = "0.1.0"

# Transparent physical/calibration constants (not market assumptions):
IDEAL_PUE = 1.0
# Maps excess PUE (PUE - 1.0) into percentage points of thermal/power-delivery overhead
# contributing to stranded capacity (e.g., PUE 1.58 -> +5.8 percentage points, capped by unused %).
THERMAL_OVERHEAD_FACTOR = 10.0

# Reference calibration range for S-03 non-blocking informational warnings:
REFERENCE_MIN_MW = 0.5
REFERENCE_MAX_MW = 500.0


@dataclass(frozen=True)
class CapacityScenarioResult:
    """Raw high-precision scenario arrays [low, central, high] for capacity outputs."""

    stranded_pct: np.ndarray
    stranded_mw: np.ndarray


def compute_stranded_pct_scalar(
    current_utilization_pct: float,
    utilization_benchmark_pct: float,
    pue: float,
) -> float:
    """Compute stranded capacity percentage for a single scenario point.

    Formula (v0.1.0):
        utilization_gap = max(0, utilization_benchmark_pct - current_utilization_pct)
        thermal_overhead = max(0, pue - 1.0) * THERMAL_OVERHEAD_FACTOR
        stranded_pct = clamp(utilization_gap + thermal_overhead, 0, 100 - current_utilization_pct)

    Properties guaranteed by construction:
    - Always within [0, 100 - current_utilization_pct] <= 100.
    - Collapses strictly to 0.0 when current_utilization_pct == 100.0.
    - Monotonically non-decreasing in utilization_benchmark_pct and pue.
    """
    max_unused_pct = max(0.0, 100.0 - current_utilization_pct)
    utilization_gap = max(0.0, utilization_benchmark_pct - current_utilization_pct)
    thermal_overhead = max(0.0, pue - IDEAL_PUE) * THERMAL_OVERHEAD_FACTOR
    raw_stranded = utilization_gap + thermal_overhead
    return float(min(max(raw_stranded, 0.0), max_unused_pct))


def compute_stranded_capacity(
    inputs: EstimateInput,
    dataset: BenchmarkDataset,
) -> CapacityScenarioResult:
    """Propagate low/central/high cooling benchmarks to stranded capacity (% and MW).

    Scenario ordering:
    - low: conservative benchmark utilization + low PUE (lowest stranded capacity)
    - central: baseline benchmark utilization + central PUE
    - high: ambitious benchmark utilization + high PUE (highest stranded capacity)
    """
    pue_item, util_item = dataset.get_cooling_assumptions(inputs.cooling_type)

    pct_values = np.array(
        [
            compute_stranded_pct_scalar(
                inputs.current_utilization_pct, util_item.low, pue_item.low
            ),
            compute_stranded_pct_scalar(
                inputs.current_utilization_pct, util_item.central, pue_item.central
            ),
            compute_stranded_pct_scalar(
                inputs.current_utilization_pct, util_item.high, pue_item.high
            ),
        ],
        dtype=np.float64,
    )
    # Safeguard monotonicity and bounds against floating-point edge precision
    pct_values = np.clip(pct_values, 0.0, max(0.0, 100.0 - inputs.current_utilization_pct))
    pct_values = np.maximum.accumulate(pct_values)

    mw_values = inputs.facility_mw * (pct_values / 100.0)
    mw_values = np.clip(mw_values, 0.0, inputs.facility_mw)
    mw_values = np.maximum.accumulate(mw_values)

    return CapacityScenarioResult(stranded_pct=pct_values, stranded_mw=mw_values)


def generate_range_warnings(inputs: EstimateInput) -> list[str]:
    """Generate non-blocking warnings when facility_mw is outside 0.5–500 MW (S-03)."""
    warnings: list[str] = []
    if inputs.facility_mw < REFERENCE_MIN_MW:
        warnings.append(
            f"Facility size ({inputs.facility_mw} MW) is below the typical reference calibration "
            f"range ({REFERENCE_MIN_MW}–{REFERENCE_MAX_MW} MW). Interpret small edge-site "
            "economics with caution."
        )
    elif inputs.facility_mw > REFERENCE_MAX_MW:
        warnings.append(
            f"Facility size ({inputs.facility_mw} MW) exceeds the typical reference calibration "
            f"range ({REFERENCE_MIN_MW}–{REFERENCE_MAX_MW} MW). Hyperscale multi-campus economies "
            "of scale may diverge from reference benchmarks."
        )
    return warnings


def run_full_estimate(inputs: EstimateInput, dataset: BenchmarkDataset) -> EstimateOutput:
    """Orchestrate deterministic estimation: capacity, finance, KPIs, sensitivity, and warnings."""
    capacity = compute_stranded_capacity(inputs, dataset)
    finance = compute_financial_metrics(
        stranded_mw=capacity.stranded_mw,
        cooling_type=inputs.cooling_type,
        dataset=dataset,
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
        decimals=4,
        max_bound=inputs.facility_mw,
    )
    annual_loss_range: RangeValue = format_range(
        finance.annual_financial_loss_usd,
        unit="USD/year",
        decimals=2,
    )
    # Guarantee recoverable_value_usd <= annual_financial_loss_usd even after rounding
    rec_raw = np.minimum(finance.recoverable_value_usd, finance.annual_financial_loss_usd)
    recoverable_range: RangeValue = format_range(
        rec_raw,
        unit="USD/year",
        decimals=2,
        upper_per_scenario=np.array(
            [annual_loss_range.low, annual_loss_range.central, annual_loss_range.high],
            dtype=np.float64,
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
        stranded_mw_central_formatted=stranded_mw_range.central,
        annual_loss_raw=finance.annual_financial_loss_usd,
        dataset=dataset,
    )

    sensitivity = compute_oat_sensitivity(inputs=inputs, dataset=dataset)
    warnings = generate_range_warnings(inputs)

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
        inputs=inputs,
        outputs=outputs,
        kpis=kpis,
        sensitivity=sensitivity,
        warnings=warnings,
    )
