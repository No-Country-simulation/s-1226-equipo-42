"""Core quantitative modeling package (stateless, deterministic, pure float64)."""

from backend.core.constants import (
    DEFAULT_ENGINE_CONSTANTS,
    DEFAULT_IDLE_POWER_RATIO,
    HOURS_PER_YEAR,
    MAX_RNF4_SPREAD_RATIO,
    MODEL_VERSION,
    REFERENCE_MAX_MW,
    REFERENCE_MIN_MW,
    THERMAL_PENALTY_FACTOR,
    EngineConstants,
)
from backend.core.engine import run_full_estimate
from backend.core.loader import (
    BenchmarkLoadError,
    BenchmarkRepository,
    JsonBenchmarkLoader,
    validate_rnf4_spread,
)
from backend.core.schemas import (
    AssumptionItem,
    BenchmarkDataset,
    CoolingType,
    DatasetMetadata,
    EstimateInput,
    EstimateKPIs,
    EstimateOutput,
    EstimateOutputs,
    HealthResponse,
    RangeValue,
    SensitivityItem,
)

__all__ = [
    "DEFAULT_ENGINE_CONSTANTS",
    "DEFAULT_IDLE_POWER_RATIO",
    "HOURS_PER_YEAR",
    "MAX_RNF4_SPREAD_RATIO",
    "MODEL_VERSION",
    "REFERENCE_MAX_MW",
    "REFERENCE_MIN_MW",
    "THERMAL_PENALTY_FACTOR",
    "AssumptionItem",
    "BenchmarkDataset",
    "BenchmarkLoadError",
    "BenchmarkRepository",
    "CoolingType",
    "DatasetMetadata",
    "EngineConstants",
    "EstimateInput",
    "EstimateKPIs",
    "EstimateOutput",
    "EstimateOutputs",
    "HealthResponse",
    "JsonBenchmarkLoader",
    "RangeValue",
    "SensitivityItem",
    "run_full_estimate",
    "validate_rnf4_spread",
]
