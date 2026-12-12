"""Immutable physical, operational, and quality-gate constants for the core engine.

No market assumptions (electricity tariffs, PUE, CAPEX/MW) are hardcoded here (DA-03).
NOTE: `DEFAULT_IDLE_POWER_RATIO` will be migrated into `data/benchmarks.json` as an
auditable benchmark assumption once card S2-01 is merged by the Data team.
"""

from __future__ import annotations

from dataclasses import dataclass

MODEL_VERSION: str = "0.1.0"

HOURS_PER_YEAR: float = 8760.0
KW_PER_MW: float = 1000.0
MONTHS_PER_YEAR: float = 12.0
IDEAL_PUE: float = 1.0

# Transparent operational constant (S-04): fraction of nameplate power drawn by idle
# IT + always-on power/cooling distribution supporting stranded MW.
# Planned migration: move to `data/benchmarks.json` after S2-01 merge.
DEFAULT_IDLE_POWER_RATIO: float = 0.35

# Maps excess PUE (PUE - 1.0) into percentage points of thermal/power-delivery overhead
# contributing to stranded capacity, always clamped to [0, 100 - current_utilization_pct].
THERMAL_PENALTY_FACTOR: float = 10.0

# Reference calibration bounds for non-blocking informational warnings (S-03).
REFERENCE_MIN_MW: float = 0.5
REFERENCE_MAX_MW: float = 500.0

# Safe numerical domain cap (1 TW = 2,000x reference ceiling) preventing float64 overflow
# while keeping non-blocking scale warnings (> 500 MW) fully intact.
MAX_SAFE_FACILITY_MW: float = 1_000_000.0

# RNF4 spread-usefulness quality gate: high / low ratio ceiling for positive assumptions.
MAX_RNF4_SPREAD_RATIO: float = 3.5


class NumericOverflowError(ValueError):
    """Raised when an internal numerical computation yields non-finite (inf/nan) output."""


@dataclass(frozen=True, slots=True)
class EngineConstants:
    """Immutable bundle of physical and calibration constants used by the engine."""

    model_version: str = MODEL_VERSION
    hours_per_year: float = HOURS_PER_YEAR
    kw_per_mw: float = KW_PER_MW
    months_per_year: float = MONTHS_PER_YEAR
    ideal_pue: float = IDEAL_PUE
    default_idle_power_ratio: float = DEFAULT_IDLE_POWER_RATIO
    thermal_penalty_factor: float = THERMAL_PENALTY_FACTOR
    reference_min_mw: float = REFERENCE_MIN_MW
    reference_max_mw: float = REFERENCE_MAX_MW
    max_safe_facility_mw: float = MAX_SAFE_FACILITY_MW
    max_rnf4_spread_ratio: float = MAX_RNF4_SPREAD_RATIO


DEFAULT_ENGINE_CONSTANTS: EngineConstants = EngineConstants()
ENGINE_CONSTANTS: EngineConstants = DEFAULT_ENGINE_CONSTANTS
