"""Pydantic v2 domain schemas and contracts for the Stranded Capacity engine (RF8, RF9, RF10)."""

from __future__ import annotations

import math
from typing import Literal

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, field_validator, model_validator

from backend.core.constants import ENGINE_CONSTANTS

DATASET_VERSION_PATTERN = r"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$"

CoolingType = Literal["air-cooled", "liquid-cooled", "hybrid"]
AssumptionCoolingType = Literal["air-cooled", "liquid-cooled", "hybrid", "all"]
ConfidenceLevel = Literal["preliminary", "low", "medium", "high"]
DatasetStatus = Literal["preliminary_seed", "audited"]
SourceType = Literal["external_source", "team_assumption", "mixed"]

COMMON_ASSUMPTION_VARIABLES: tuple[str, ...] = (
    "electricity_cost_kwh",
    "annual_infra_cost_per_mw",
    "recoverable_share_pct",
    "recovery_implementation_cost_per_mw",
)

REQUIRED_ASSUMPTION_VARIABLES: frozenset[str] = frozenset(
    {
        "pue_air_cooled",
        "pue_liquid_cooled",
        "pue_hybrid",
        "utilization_benchmark_air",
        "utilization_benchmark_liquid",
        "utilization_benchmark_hybrid",
        *COMMON_ASSUMPTION_VARIABLES,
    }
)

COOLING_VARIABLE_MAP: dict[CoolingType, tuple[str, str]] = {
    "air-cooled": ("pue_air_cooled", "utilization_benchmark_air"),
    "liquid-cooled": ("pue_liquid_cooled", "utilization_benchmark_liquid"),
    "hybrid": ("pue_hybrid", "utilization_benchmark_hybrid"),
}


class DatasetMetadata(BaseModel):
    """Immutable metadata describing the loaded benchmark dataset version and provenance."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    dataset_version: str = Field(..., min_length=1, pattern=DATASET_VERSION_PATTERN)
    model_version: str = Field(..., min_length=1)
    status: DatasetStatus
    last_updated: str = Field(..., min_length=4)
    maintainer: str = Field(..., min_length=1)
    notes: str = Field(default="")
    reference_region: str | None = Field(
        default=None,
        min_length=1,
        validation_alias=AliasChoices("reference_region", "region"),
    )
    methodology_notes: str | None = Field(default=None, min_length=1)
    global_limitations: str | None = Field(default=None, min_length=1)
    reference_year: int | None = Field(default=None, ge=2000, le=2100)
    base_currency: str | None = Field(default=None, min_length=3, max_length=10)


class AssumptionItem(BaseModel):
    """Immutable auditable benchmark assumption following RF8 and PR #3 transparency contract."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    id: str = Field(..., pattern=r"^ASM-\d{3}$")
    variable: str = Field(..., min_length=1)
    cooling_type: AssumptionCoolingType
    low: float = Field(..., ge=0.0, allow_inf_nan=False)
    central: float = Field(..., ge=0.0, allow_inf_nan=False)
    high: float = Field(..., ge=0.0, allow_inf_nan=False)
    unit: str = Field(..., min_length=1)
    source: str = Field(..., min_length=1)
    year: int = Field(..., ge=2000, le=2100)
    geography: str = Field(..., min_length=1)
    region: str | None = Field(default=None, min_length=1)
    confidence: ConfidenceLevel
    status: DatasetStatus
    justification: str = Field(..., min_length=1)
    limitations: str = Field(..., min_length=1)
    source_type: SourceType | None = Field(default=None)
    reference_period: str | None = Field(default=None, min_length=1)
    source_year: int | None = Field(default=None, ge=2000, le=2100)

    @field_validator("limitations")
    @classmethod
    def ensure_non_blank_limitations(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Assumption limitations must be a non-empty string.")
        return value

    @model_validator(mode="after")
    def validate_bounds_and_semantics(self) -> AssumptionItem:
        if not (self.low <= self.central <= self.high):
            raise ValueError(
                f"Assumption {self.id} ({self.variable}) violates low <= central <= high: "
                f"{self.low}, {self.central}, {self.high}"
            )
        if self.variable.startswith("pue_") and self.low < 1.0:
            raise ValueError(
                f"PUE assumption {self.id} ({self.variable}) must be >= 1.0; got low={self.low}"
            )
        if self.unit == "%" and self.high > 100.0:
            raise ValueError(
                f"Percentage assumption {self.id} ({self.variable}) must be <= 100%; "
                f"got high={self.high}"
            )
        return self


class BenchmarkDataset(BaseModel):
    """Complete immutable validated benchmark dataset loaded once in memory (DA-03)."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    metadata: DatasetMetadata
    assumptions: tuple[AssumptionItem, ...] = Field(..., min_length=1)

    @model_validator(mode="after")
    def validate_completeness_and_uniqueness(self) -> BenchmarkDataset:
        ids = [item.id for item in self.assumptions]
        if len(ids) != len(set(ids)):
            raise ValueError("Duplicate assumption IDs detected in benchmarks dataset.")

        variables = [item.variable for item in self.assumptions]
        if len(variables) != len(set(variables)):
            raise ValueError("Duplicate assumption variable names detected in benchmarks dataset.")

        missing = REQUIRED_ASSUMPTION_VARIABLES - set(variables)
        if missing:
            missing_str = ", ".join(sorted(missing))
            raise ValueError(f"Missing required benchmark variables: {missing_str}")

        return self

    def get_by_variable(self, variable: str) -> AssumptionItem:
        """Return an assumption by its canonical variable name."""
        for item in self.assumptions:
            if item.variable == variable:
                return item
        raise KeyError(f"Unknown benchmark variable: {variable}")

    def get_cooling_assumptions(
        self, cooling_type: CoolingType
    ) -> tuple[AssumptionItem, AssumptionItem]:
        """Return (pue_assumption, utilization_benchmark_assumption) for a cooling type."""
        pue_var, util_var = COOLING_VARIABLE_MAP[cooling_type]
        return self.get_by_variable(pue_var), self.get_by_variable(util_var)

    def get_used_assumption_ids(self, cooling_type: CoolingType) -> list[str]:
        """Return sorted ASM-xxx IDs strictly used for the requested cooling_type."""
        pue_item, util_item = self.get_cooling_assumptions(cooling_type)
        used = [
            pue_item.id,
            util_item.id,
            *(self.get_by_variable(var).id for var in COMMON_ASSUMPTION_VARIABLES),
        ]
        return sorted(used)


class EstimateInput(BaseModel):
    """Validated immutable operator inputs for POST /api/v1/estimate."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    facility_mw: float = Field(
        ...,
        gt=0.0,
        le=ENGINE_CONSTANTS.max_safe_facility_mw,
        allow_inf_nan=False,
        description=(
            "Facility contracted/nameplate electrical capacity in MW "
            "(0 < facility_mw <= 1,000,000)."
        ),
    )
    current_utilization_pct: float = Field(
        ...,
        ge=0.0,
        le=100.0,
        allow_inf_nan=False,
        description="Approximate current electrical utilization percentage (0 to 100).",
    )
    cooling_type: CoolingType = Field(
        ...,
        description="Primary cooling architecture: air-cooled, liquid-cooled, or hybrid.",
    )

    @field_validator("facility_mw", "current_utilization_pct")
    @classmethod
    def ensure_finite(cls, value: float) -> float:
        if not math.isfinite(value):
            raise ValueError("Numeric input must be finite.")
        return value


class RangeValue(BaseModel):
    """Deterministic low/central/high range output with explicit unit (DA-02)."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    low: float = Field(..., ge=0.0, allow_inf_nan=False)
    central: float = Field(..., ge=0.0, allow_inf_nan=False)
    high: float = Field(..., ge=0.0, allow_inf_nan=False)
    unit: str = Field(..., min_length=1)

    @model_validator(mode="after")
    def validate_monotonicity(self) -> RangeValue:
        if not (self.low <= self.central <= self.high):
            raise ValueError(
                f"RangeValue violates low <= central <= high: "
                f"{self.low}, {self.central}, {self.high}"
            )
        if not all(math.isfinite(v) for v in (self.low, self.central, self.high)):
            raise ValueError("RangeValue contains non-finite numbers.")
        return self


class EstimateOutputs(BaseModel):
    """Five mandatory quantitative outputs expressed as ranges with explicit units."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    stranded_capacity_pct: RangeValue
    stranded_capacity_mw: RangeValue
    annual_financial_loss_usd: RangeValue
    recoverable_value_usd: RangeValue
    estimated_recovery_time_months: RangeValue


class UtilizationBenchmarkKPI(BaseModel):
    """Comparison of current utilization against cooling-specific benchmark central value."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    current: float = Field(..., ge=0.0, le=100.0, allow_inf_nan=False)
    benchmark_central: float = Field(..., ge=0.0, le=100.0, allow_inf_nan=False)
    gap_pct: float = Field(..., allow_inf_nan=False)
    unit: str = Field(default="%")


class EffectiveCapacityKPI(BaseModel):
    """Paid electrical capacity vs central effective productive capacity in MW."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    paid_mw: float = Field(..., gt=0.0, allow_inf_nan=False)
    effective_central_mw: float = Field(..., ge=0.0, allow_inf_nan=False)
    unit: str = Field(default="MW")


class EstimateKPIs(BaseModel):
    """Three mandatory business KPIs."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    usd_per_mw_lost: RangeValue
    utilization_vs_benchmark_pct: UtilizationBenchmarkKPI
    effective_vs_paid_capacity_mw: EffectiveCapacityKPI


class SensitivityItem(BaseModel):
    """One-at-a-Time (OAT) sensitivity driver ranked for Tornado chart visualization (RF9)."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    rank: int = Field(..., ge=1)
    assumption_id: str = Field(..., min_length=1)
    variable: str = Field(..., min_length=1)
    label: str = Field(..., min_length=1)
    unit: str = Field(..., min_length=1)
    low_input: float = Field(..., allow_inf_nan=False)
    central_input: float = Field(..., allow_inf_nan=False)
    high_input: float = Field(..., allow_inf_nan=False)
    low_output_usd: float = Field(..., ge=0.0, allow_inf_nan=False)
    central_output_usd: float = Field(..., ge=0.0, allow_inf_nan=False)
    high_output_usd: float = Field(..., ge=0.0, allow_inf_nan=False)
    impact_usd_delta: float = Field(..., ge=0.0, allow_inf_nan=False)
    explanation: str = Field(..., min_length=1)


class EstimateOutput(BaseModel):
    """Complete RF10 response payload for POST /api/v1/estimate."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    model_version: str
    dataset_version: str
    dataset_status: DatasetStatus
    assumptions_used: list[str] = Field(..., min_length=1)
    inputs: EstimateInput
    outputs: EstimateOutputs
    kpis: EstimateKPIs
    sensitivity: list[SensitivityItem]
    warnings: list[str] = Field(default_factory=list)


class HealthResponse(BaseModel):
    """Response payload for GET /health and GET /api/v1/health."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    status: Literal["ok"]
    model_version: str
    dataset_version: str
    dataset_status: DatasetStatus
    assumptions_loaded: int = Field(..., ge=1)
