"""Edge-case invariants, Hypothesis properties, and S4-01 quantitative validation (#20 / R01)."""

from __future__ import annotations

import math

import pytest
from hypothesis import assume, given, settings
from hypothesis import strategies as st

from backend.core.constants import DEFAULT_ENGINE_CONSTANTS
from backend.core.engine import compute_stranded_capacity, run_full_estimate
from backend.core.finance import compute_financial_metrics, compute_unit_loss_per_mw_scalar
from backend.core.loader import JsonBenchmarkLoader, default_benchmarks_path
from backend.core.schemas import BenchmarkDataset, CoolingType, EstimateInput

DATASET: BenchmarkDataset = JsonBenchmarkLoader(default_benchmarks_path()).load()
COOLING_TYPES: tuple[CoolingType, ...] = ("air-cooled", "liquid-cooled", "hybrid")
COOLING_STRATEGY = st.sampled_from(COOLING_TYPES)

_UTIL_BENCHMARKS = tuple(DATASET.get_cooling_assumptions(ct)[1] for ct in COOLING_TYPES)
MIN_REF_UTIL_LOW: float = min(item.low for item in _UTIL_BENCHMARKS)
REF_UTIL_CENTRAL: float = _UTIL_BENCHMARKS[0].central
MAX_REF_UTIL_HIGH: float = max(item.high for item in _UTIL_BENCHMARKS)
HIGH_UTIL_BOUNDARIES: tuple[float, ...] = tuple(
    sorted({MAX_REF_UTIL_HIGH, min(100.0, (MAX_REF_UTIL_HIGH + 100.0) / 2.0), 100.0})
)
DOMAIN_EXTREME_UTILIZATIONS: tuple[float, ...] = tuple(
    sorted({0.0, MIN_REF_UTIL_LOW, REF_UTIL_CENTRAL, MAX_REF_UTIL_HIGH, 100.0})
)


def _with_assumption_overrides(
    dataset: BenchmarkDataset,
    overrides: dict[str, tuple[float, float, float]],
) -> BenchmarkDataset:
    """Return a new immutable BenchmarkDataset with updated (low, central, high) triplets."""
    updated_items = []
    for item in dataset.assumptions:
        if item.variable in overrides:
            low, central, high = overrides[item.variable]
            updated_items.append(
                item.model_copy(update={"low": low, "central": central, "high": high})
            )
        else:
            updated_items.append(item)
    return BenchmarkDataset(metadata=dataset.metadata, assumptions=tuple(updated_items))


# ---------------------------------------------------------------------------
# Block 1: Linear proportionality & scale invariance of payback (R01)
# ---------------------------------------------------------------------------


@settings(max_examples=200, deadline=None)
@given(
    facility_mw=st.floats(
        min_value=0.1, max_value=10_000.0, allow_nan=False, allow_infinity=False
    ),
    scale_k=st.floats(min_value=0.1, max_value=100.0, allow_nan=False, allow_infinity=False),
    current_utilization_pct=st.floats(
        min_value=0.0, max_value=100.0, allow_nan=False, allow_infinity=False
    ),
    cooling_type=COOLING_STRATEGY,
)
def test_linear_proportionality_and_payback_scale_invariance(
    facility_mw: float,
    scale_k: float,
    current_utilization_pct: float,
    cooling_type: CoolingType,
) -> None:
    """Block 1 — Proporcionalidad lineal e invariancia de escala del payback (Mitigación R01).

    (1) Condición matemática:
        Para todo `cooling_type`, `current_utilization_pct` en [0, 100] y factor `k > 0` tal que
        `0 < facility_mw * k <= 1_000_000`:
        - `stranded_capacity_pct(k * MW) == stranded_capacity_pct(MW)` (invariante exacto).
        - `stranded_capacity_mw(k * MW) ≈ k * stranded_capacity_mw(MW)`,
          `annual_financial_loss_usd(k * MW) ≈ k * annual_financial_loss_usd(MW)` y
          `recoverable_value_usd(k * MW) ≈ k * recoverable_value_usd(MW)` dentro de la cota
          de propagación del redondeo a 2 decimales (`abs_tol = 0.01 * (1 + k)`).
        - Con `stranded_capacity_mw > 0`, `estimated_recovery_time_months(k * MW) ==
          estimated_recovery_time_months(MW)` (constante frente a la escala en MW).

    (2) Excepciones de borde:
        Cuando `current_utilization_pct == 100.0`, `stranded_capacity_mw == 0` y
        `estimated_recovery_time_months == (0.0, 0.0, 0.0)` para cualquier `k`, preservando
        la igualdad trivial. Para `facility_mw * k < 0.1`, `format_range` aumenta la precisión
        de `stranded_capacity_mw` a 8 decimales; la cota `0.01 * (1 + k)` sigue cubriendo el
        redondeo del caso base a 2 decimales.

    (3) Justificación de dominio:
        Mitigación explícita de R01: el motor v0.1.0 es lineal por MW y no modela economías de
        escala en CAPEX/OPEX ni descuentos por volumen eléctrico; además, la capacidad varada
        estructural (brecha frente al benchmark + overhead térmico) no equivale a la capacidad
        ociosa total (`100% - current_utilization_pct`). El payback resulta independiente de
        `facility_mw` porque tanto el costo de implementación como el valor recuperable anual
        escalan linealmente con los MW varados.
    """
    scaled_mw = facility_mw * scale_k
    assume(0.0 < scaled_mw <= DEFAULT_ENGINE_CONSTANTS.max_safe_facility_mw)

    base = run_full_estimate(
        EstimateInput(
            facility_mw=facility_mw,
            current_utilization_pct=current_utilization_pct,
            cooling_type=cooling_type,
        ),
        DATASET,
    ).outputs
    scaled = run_full_estimate(
        EstimateInput(
            facility_mw=scaled_mw,
            current_utilization_pct=current_utilization_pct,
            cooling_type=cooling_type,
        ),
        DATASET,
    ).outputs

    # 1. Stranded percentage is strictly scale-invariant
    assert scaled.stranded_capacity_pct == base.stranded_capacity_pct

    # 2. Extensive outputs scale linearly by k within contract rounding propagation
    abs_tol = 0.01 * (1.0 + scale_k)
    for field_name in (
        "stranded_capacity_mw",
        "annual_financial_loss_usd",
        "recoverable_value_usd",
    ):
        base_r = getattr(base, field_name)
        scaled_r = getattr(scaled, field_name)
        for scenario in ("low", "central", "high"):
            assert math.isclose(
                getattr(scaled_r, scenario),
                scale_k * getattr(base_r, scenario),
                rel_tol=1e-11,
                abs_tol=abs_tol,
            )

    # 3. Payback months is constant with respect to facility_mw (evaluated on raw float64 MW)
    assert scaled.estimated_recovery_time_months == base.estimated_recovery_time_months
    if current_utilization_pct == 100.0:
        assert scaled.estimated_recovery_time_months.low == 0.0
        assert scaled.estimated_recovery_time_months.central == 0.0
        assert scaled.estimated_recovery_time_months.high == 0.0


# ---------------------------------------------------------------------------
# Block 2: Payback monotonicity under defined conditions & boundary exceptions
# ---------------------------------------------------------------------------


@settings(max_examples=200, deadline=None)
@given(
    facility_mw=st.floats(min_value=0.5, max_value=1000.0, allow_nan=False, allow_infinity=False),
    current_utilization_pct=st.floats(
        min_value=0.0,
        max_value=MIN_REF_UTIL_LOW,
        exclude_max=True,
        allow_nan=False,
        allow_infinity=False,
    ),
    cooling_type=COOLING_STRATEGY,
    factor=st.floats(min_value=1.05, max_value=1.40, allow_nan=False, allow_infinity=False),
)
def test_payback_monotonicity_under_assumption_shifts(
    facility_mw: float,
    current_utilization_pct: float,
    cooling_type: CoolingType,
    factor: float,
) -> None:
    """Block 2A — Monotonía del payback ante perturbaciones de supuestos financieros.

    (1) Condición matemática:
        Con `facility_mw`, `cooling_type` y `current_utilization_pct < ref_utilization.low`
        (derivado dinámicamente del dataset cargado, garantizando `stranded_capacity_mw > 0`
        y `recoverable_value_usd > 0` en los 3 escenarios) y multiplicador `factor > 1.0`:
        - Incrementar `ASM-010` (`recovery_implementation_cost_per_mw`) incrementa
          monotónicamente `estimated_recovery_time_months` en `(low, central, high)`.
        - Incrementar `ASM-009` (`recoverable_share_pct`), `ASM-007` (`electricity_cost_kwh`) o
          `ASM-008` (`annual_infra_cost_per_mw`) reduce monotónicamente
          `estimated_recovery_time_months` en `(low, central, high)`.

    (2) Excepciones de borde:
        `factor` se acota a `<= 1.40` para que `ASM-009.high * factor <= 98.0 <= 100.0` (límite
        de esquema porcentual en `AssumptionItem`). El caso `stranded_capacity_mw == 0` o
        `recoverable_value_usd == 0` se verifica por separado en las pruebas de borde.

    (3) Justificación de dominio:
        Un mayor costo de implementación alarga el periodo de repago, mientras que una mayor
        fracción recuperable o un mayor costo unitario de la capacidad varada (energía o
        infraestructura) eleva el retorno anual recuperado y acelera el repago.
    """
    inputs = EstimateInput(
        facility_mw=facility_mw,
        current_utilization_pct=current_utilization_pct,
        cooling_type=cooling_type,
    )
    base_out = run_full_estimate(inputs, DATASET).outputs
    assert base_out.stranded_capacity_mw.low > 0.0
    base_payback = base_out.estimated_recovery_time_months

    # Increasing ASM-010 (implementation cost) increases payback monotonically
    impl = DATASET.get_by_variable("recovery_implementation_cost_per_mw")
    ds_higher_impl = _with_assumption_overrides(
        DATASET,
        {
            "recovery_implementation_cost_per_mw": (
                impl.low * factor,
                impl.central * factor,
                impl.high * factor,
            )
        },
    )
    payback_higher_impl = run_full_estimate(
        inputs, ds_higher_impl
    ).outputs.estimated_recovery_time_months
    assert payback_higher_impl.low >= base_payback.low
    assert payback_higher_impl.central >= base_payback.central
    assert payback_higher_impl.high >= base_payback.high

    # Increasing ASM-009, ASM-007, or ASM-008 reduces payback monotonically
    for var_name in (
        "recoverable_share_pct",
        "electricity_cost_kwh",
        "annual_infra_cost_per_mw",
    ):
        item = DATASET.get_by_variable(var_name)
        ds_higher = _with_assumption_overrides(
            DATASET,
            {var_name: (item.low * factor, item.central * factor, item.high * factor)},
        )
        payback_higher = run_full_estimate(inputs, ds_higher).outputs.estimated_recovery_time_months
        assert payback_higher.low <= base_payback.low
        assert payback_higher.central <= base_payback.central
        assert payback_higher.high <= base_payback.high


@pytest.mark.parametrize("cooling_type", COOLING_TYPES)
@pytest.mark.parametrize("current_utilization_pct", HIGH_UTIL_BOUNDARIES)
def test_payback_boundary_high_utilization_and_zero_recoverable(
    cooling_type: CoolingType,
    current_utilization_pct: float,
) -> None:
    """Block 2B — Excepciones de borde del payback con utilización >= benchmark y retorno nulo.

    (1) Condición matemática:
        - Cuando `stranded_capacity_mw == (0, 0, 0)` (en el dataset vivo con
          `current_utilization_pct == 100.0`, o con `pue == 1.0` y
          `current_utilization_pct >= ref_utilization.high`), el motor evita la división
          por cero y retorna exactamente `estimated_recovery_time_months == (0.0, 0.0, 0.0)`.
        - Cuando `recoverable_share_pct == (0.0, 0.0, 0.0)` con `stranded_capacity_mw > 0`, el
          motor retorna exactamente `(0.0, 0.0, 0.0)` sin `NaN` ni `Inf`.
        - En el dataset vivo con `ref_utilization.high <= current_utilization_pct < 100.0`,
          `utilization_gap == 0` pero `thermal_overhead > 0` (`pue > 1.0`), por lo que el
          payback sigue siendo finito y no negativo.

    (2) Excepciones de borde:
        Esta prueba documenta explícitamente la diferencia entre `utilization_gap == 0` con
        `pue > 1.0` (donde existe capacidad varada térmica residual) y los casos de capacidad
        varada o valor recuperable estrictamente nulos.

    (3) Justificación de dominio:
        El contrato API exige valores finitos no negativos en todos los rangos sin lanzar
        excepciones aritméticas cuando un operador reporta saturación total (100 %) o cuando el
        supuesto de fracción recuperable es 0 %.
    """
    inputs = EstimateInput(
        facility_mw=20.0,
        current_utilization_pct=current_utilization_pct,
        cooling_type=cooling_type,
    )

    # Case 1: Live dataset at or above ref_utilization.high (up to 100%)
    live_out = run_full_estimate(inputs, DATASET).outputs
    for v in (
        live_out.estimated_recovery_time_months.low,
        live_out.estimated_recovery_time_months.central,
        live_out.estimated_recovery_time_months.high,
    ):
        assert math.isfinite(v)
        assert v >= 0.0

    if current_utilization_pct == 100.0:
        assert live_out.stranded_capacity_mw.high == 0.0
        assert live_out.recoverable_value_usd.high == 0.0
        assert (
            live_out.estimated_recovery_time_months.low,
            live_out.estimated_recovery_time_months.central,
            live_out.estimated_recovery_time_months.high,
        ) == (0.0, 0.0, 0.0)

    # Case 2: Ideal PUE = 1.0 + utilization >= benchmark high => zero stranded MW => (0, 0, 0)
    pue_item, _ = DATASET.get_cooling_assumptions(cooling_type)
    ds_ideal_pue = _with_assumption_overrides(DATASET, {pue_item.variable: (1.0, 1.0, 1.0)})
    ideal_out = run_full_estimate(inputs, ds_ideal_pue).outputs
    assert ideal_out.stranded_capacity_mw.high == 0.0
    assert (
        ideal_out.estimated_recovery_time_months.low,
        ideal_out.estimated_recovery_time_months.central,
        ideal_out.estimated_recovery_time_months.high,
    ) == (0.0, 0.0, 0.0)

    # Case 3: recoverable_share_pct == 0 => zero recoverable USD => (0, 0, 0) payback
    ds_zero_rec = _with_assumption_overrides(DATASET, {"recoverable_share_pct": (0.0, 0.0, 0.0)})
    zero_rec_out = run_full_estimate(inputs, ds_zero_rec).outputs
    assert zero_rec_out.recoverable_value_usd.high == 0.0
    assert (
        zero_rec_out.estimated_recovery_time_months.low,
        zero_rec_out.estimated_recovery_time_months.central,
        zero_rec_out.estimated_recovery_time_months.high,
    ) == (0.0, 0.0, 0.0)


# ---------------------------------------------------------------------------
# Block 3: OAT sensitivity driver stability & domain extremes
# ---------------------------------------------------------------------------


@settings(max_examples=200, deadline=None)
@given(
    facility_mw=st.floats(
        min_value=0.1, max_value=100_000.0, allow_nan=False, allow_infinity=False
    ),
    current_utilization_pct=st.floats(
        min_value=0.0, max_value=99.9, allow_nan=False, allow_infinity=False
    ),
    cooling_type=COOLING_STRATEGY,
)
def test_oat_sensitivity_drivers_stability(
    facility_mw: float,
    current_utilization_pct: float,
    cooling_type: CoolingType,
) -> None:
    """Block 3A — Estabilidad de drivers OAT sobre el dataset vivo (Hypothesis >= 200).

    (1) Condición matemática:
        Para cualquier combinación válida con `stranded_capacity_mw > 0`:
        - `len(sensitivity) == 4` con rangos consecutivos `rank == [1, 2, 3, 4]`.
        - Todos los valores de salida son finitos y `impact_usd_delta >= 0.0`.
        - Orden no creciente por `impact_usd_delta`, con desempate determinista ascendente por
          `variable`.
        - Ningún driver corresponde a `ASM-009` (`recoverable_share_pct`) ni a `ASM-010`
          (`recovery_implementation_cost_per_mw`).

    (2) Excepciones de borde:
        Cuando `current_utilization_pct >= ref_utilization.high`, el driver de utilización
        puede tener `impact_usd_delta == 0.0`, pero sigue presente con valor finito no negativo
        y orden determinista por `variable` ante empates.

    (3) Justificación de dominio:
        El gráfico Tornado (RF9) mide sensibilidad sobre la pérdida financiera bruta anual
        (`annual_financial_loss_usd`). Excluir `ASM-009` y `ASM-010` evita barras fantasma de
        impacto estructuralmente nulo sobre la pérdida bruta.
    """
    result = run_full_estimate(
        EstimateInput(
            facility_mw=facility_mw,
            current_utilization_pct=current_utilization_pct,
            cooling_type=cooling_type,
        ),
        DATASET,
    )
    items = result.sensitivity

    assert len(items) == 4
    assert [item.rank for item in items] == [1, 2, 3, 4]

    excluded_ids = {"ASM-009", "ASM-010"}
    excluded_vars = {"recoverable_share_pct", "recovery_implementation_cost_per_mw"}

    for item in items:
        assert item.assumption_id not in excluded_ids
        assert item.variable not in excluded_vars
        assert math.isfinite(item.low_output_usd) and item.low_output_usd >= 0.0
        assert math.isfinite(item.central_output_usd) and item.central_output_usd >= 0.0
        assert math.isfinite(item.high_output_usd) and item.high_output_usd >= 0.0
        assert math.isfinite(item.impact_usd_delta) and item.impact_usd_delta >= 0.0

    for left, right in zip(items, items[1:], strict=False):
        assert left.impact_usd_delta >= right.impact_usd_delta
        if left.impact_usd_delta == right.impact_usd_delta:
            assert left.variable < right.variable


@pytest.mark.parametrize("facility_mw", [1e-6, DEFAULT_ENGINE_CONSTANTS.max_safe_facility_mw])
@pytest.mark.parametrize("current_utilization_pct", DOMAIN_EXTREME_UTILIZATIONS)
@pytest.mark.parametrize("cooling_type", COOLING_TYPES)
def test_domain_extremes_stability_and_sensitivity_invariants(
    facility_mw: float,
    current_utilization_pct: float,
    cooling_type: CoolingType,
) -> None:
    """Block 3B — Extremos de dominio parametrizados (MW mínimo/máximo y utilización clave).

    (1) Condición matemática:
        En los extremos `facility_mw in {1e-6, 1_000_000}` y `current_utilization_pct in
        {0.0, min_ref_low, ref_central, max_ref_high, 100.0}` (derivados dinámicamente del
        dataset cargado) para los 3 `cooling_type`:
        - Ejecución sin excepciones ni desbordamiento float64.
        - Todos los rangos de salida, KPIs y spreads OAT son finitos (`math.isfinite`) y no
          negativos.
        - `len(sensitivity) == 4`, ordenado de forma no creciente, sin spreads negativos.

    (2) Excepciones de borde:
        En `current_utilization_pct == 100.0`, los 4 spreads OAT son `0.0` y se ordenan
        alfabéticamente por `variable`. En `facility_mw == 1e-6` (< 0.5 MW) y `1_000_000 MW`
        (> 500 MW) se emiten advertencias no bloqueantes de calibración (S-03).

    (3) Justificación de dominio:
        Asegura robustez numérica en los límites exactos aceptados por `EstimateInput` (desde
        micro-edge hasta el techo seguro de 1 TW) y en los puntos críticos de quiebre del
        benchmark de utilización (`ref_utilization.low`, `ref_utilization.central`,
        `ref_utilization.high`).
    """
    result = run_full_estimate(
        EstimateInput(
            facility_mw=facility_mw,
            current_utilization_pct=current_utilization_pct,
            cooling_type=cooling_type,
        ),
        DATASET,
    )

    for range_val in (
        result.outputs.stranded_capacity_pct,
        result.outputs.stranded_capacity_mw,
        result.outputs.annual_financial_loss_usd,
        result.outputs.recoverable_value_usd,
        result.outputs.estimated_recovery_time_months,
        result.kpis.usd_per_mw_lost,
    ):
        for v in (range_val.low, range_val.central, range_val.high):
            assert math.isfinite(v)
            assert v >= 0.0

    assert len(result.sensitivity) == 4
    for item in result.sensitivity:
        assert math.isfinite(item.impact_usd_delta)
        assert item.impact_usd_delta >= 0.0
    for left, right in zip(result.sensitivity, result.sensitivity[1:], strict=False):
        assert left.impact_usd_delta >= right.impact_usd_delta

    # Non-blocking calibration warning expected outside [0.5, 500] MW
    assert len(result.warnings) >= 1


# ---------------------------------------------------------------------------
# Block 4: Null effect of ASM-009 & ASM-010 on stranded capacity & annual loss
# ---------------------------------------------------------------------------


@settings(max_examples=200, deadline=None)
@given(
    facility_mw=st.floats(
        min_value=0.5, max_value=50_000.0, allow_nan=False, allow_infinity=False
    ),
    current_utilization_pct=st.floats(
        min_value=0.0, max_value=95.0, allow_nan=False, allow_infinity=False
    ),
    cooling_type=COOLING_STRATEGY,
    rec_shift=st.floats(min_value=5.0, max_value=25.0, allow_nan=False, allow_infinity=False),
    impl_mult=st.floats(min_value=1.2, max_value=3.0, allow_nan=False, allow_infinity=False),
)
def test_asm009_and_asm010_have_null_effect_on_stranded_capacity_and_annual_loss(
    facility_mw: float,
    current_utilization_pct: float,
    cooling_type: CoolingType,
    rec_shift: float,
    impl_mult: float,
) -> None:
    """Block 4 — Efecto nulo de ASM-009 y ASM-010 sobre capacidad varada y pérdida anual.

    (1) Condición matemática:
        Al variar `ASM-009` (`recoverable_share_pct`) y `ASM-010`
        (`recovery_implementation_cost_per_mw`) dentro de rangos válidos del esquema:
        - `stranded_capacity_pct`, `stranded_capacity_mw` y `annual_financial_loss_usd` son
          idénticos bit a bit (`==`), al igual que `kpis` y `sensitivity`.
        - Solo `recoverable_value_usd` (dependiente de `ASM-009`) y
          `estimated_recovery_time_months` (dependiente de `ASM-009` y `ASM-010`) cambian.

    (2) Excepciones de borde:
        Se restringe `current_utilization_pct <= 95.0` y `facility_mw >= 0.5` para que
        `annual_financial_loss_usd` sea suficientemente grande y el cambio en
        `recoverable_value_usd` supere el redondeo a 2 decimales.

    (3) Justificación de dominio:
        Garantiza separación estricta de responsabilidades del modelo: cuánto está varado y
        cuánto cuesta hoy es un diagnóstico físico-financiero independiente de las decisiones
        de remediación (`ASM-009` y `ASM-010`).
    """
    inputs = EstimateInput(
        facility_mw=facility_mw,
        current_utilization_pct=current_utilization_pct,
        cooling_type=cooling_type,
    )
    rec = DATASET.get_by_variable("recoverable_share_pct")
    impl = DATASET.get_by_variable("recovery_implementation_cost_per_mw")

    mutated_dataset = _with_assumption_overrides(
        DATASET,
        {
            "recoverable_share_pct": (
                rec.low + rec_shift,
                rec.central + rec_shift,
                min(100.0, rec.high + rec_shift),
            ),
            "recovery_implementation_cost_per_mw": (
                impl.low * impl_mult,
                impl.central * impl_mult,
                impl.high * impl_mult,
            ),
        },
    )

    base = run_full_estimate(inputs, DATASET)
    mutated = run_full_estimate(inputs, mutated_dataset)

    # Bit-for-bit identical physical & gross-loss outputs
    assert mutated.outputs.stranded_capacity_pct == base.outputs.stranded_capacity_pct
    assert mutated.outputs.stranded_capacity_mw == base.outputs.stranded_capacity_mw
    assert mutated.outputs.annual_financial_loss_usd == base.outputs.annual_financial_loss_usd
    assert mutated.kpis == base.kpis
    assert mutated.sensitivity == base.sensitivity

    # Recovery outputs do reflect ASM-009 / ASM-010 changes
    assert mutated.outputs.recoverable_value_usd != base.outputs.recoverable_value_usd

    # Changing only ASM-010 changes payback while keeping recoverable_value_usd identical
    only_impl_ds = _with_assumption_overrides(
        DATASET,
        {
            "recovery_implementation_cost_per_mw": (
                impl.low * impl_mult,
                impl.central * impl_mult,
                impl.high * impl_mult,
            )
        },
    )
    only_impl = run_full_estimate(inputs, only_impl_ds)
    assert only_impl.outputs.recoverable_value_usd == base.outputs.recoverable_value_usd
    assert (
        only_impl.outputs.estimated_recovery_time_months
        != base.outputs.estimated_recovery_time_months
    )


# ---------------------------------------------------------------------------
# Block 5: Dimensional coherence & temporal comparability (S4-01 audit)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("cooling_type", COOLING_TYPES)
def test_dimensional_coherence_and_temporal_comparability_s4_01(
    cooling_type: CoolingType,
) -> None:
    """Block 5 — Coherencia dimensional y comparabilidad temporal (auditoría cuantitativa S4-01).

    (1) Condición matemática:
        Sobre el dataset vivo (`data/benchmarks.json`) y las constantes físicas de
        `DEFAULT_ENGINE_CONSTANTS` (`kw_per_mw=1000`, `hours_per_year=8760`,
        `months_per_year=12`, `default_idle_power_ratio=0.35`):
        - `usd_per_mw_lost == electricity_cost_kwh * 1000 * 8760 * pue * idle_power_ratio +
          annual_infra_cost_per_mw` [USD/(MW·año)].
        - `annual_financial_loss_usd == stranded_mw * usd_per_mw_lost` [USD/año].
        - `recoverable_value_usd == annual_financial_loss_usd * (recoverable_share_pct / 100)`
          [USD/año], siempre con `0 <= recoverable <= loss`.
        - `payback_months` en `finance.py`:
          * `central == (stranded_mw_central * impl_central / recoverable_central) * 12` [meses]
          * `low == (impl_low * 12) / (unit_loss_high * rec_share_high / 100)` [meses]
          * `high == (impl_high * 12) / (unit_loss_low * rec_share_low / 100)` [meses]

    (2) Excepciones de borde:
        La verificación se realiza en un punto operativo con `stranded_capacity_mw > 0`
        (`20 MW`, `55 %`) para evitar la rama degenerada `recoverable == 0` y permite únicamente
        la tolerancia de redondeo a 2 decimales del contrato (`abs_tol = 0.01`).

    (3) Justificación de dominio:
        Auditoría independiente de consistencia dimensional (S4-01): asegura que no exista
        mezcla de bases temporales (mensual vs. anual, kW vs. MW, porcentaje vs. fracción) en
        ninguno de los 3 escenarios (`low`, `central`, `high`) ni en los 3 tipos de cooling.
    """
    inputs = EstimateInput(
        facility_mw=20.0,
        current_utilization_pct=55.0,
        cooling_type=cooling_type,
    )
    c = DEFAULT_ENGINE_CONSTANTS
    result = run_full_estimate(inputs, DATASET, c)
    capacity = compute_stranded_capacity(inputs, DATASET, c)
    finance = compute_financial_metrics(capacity.stranded_mw, cooling_type, DATASET, c)

    pue_item, _ = DATASET.get_cooling_assumptions(cooling_type)
    elec = DATASET.get_by_variable("electricity_cost_kwh")
    infra = DATASET.get_by_variable("annual_infra_cost_per_mw")
    rec_share = DATASET.get_by_variable("recoverable_share_pct")
    impl_cost = DATASET.get_by_variable("recovery_implementation_cost_per_mw")

    # Explicit unit checks (temporal and dimensional comparability)
    assert result.kpis.usd_per_mw_lost.unit == "USD/MW-year"
    assert result.outputs.annual_financial_loss_usd.unit == "USD/year"
    assert result.outputs.recoverable_value_usd.unit == "USD/year"
    assert result.outputs.estimated_recovery_time_months.unit == "months"

    pue_triplet = (pue_item.low, pue_item.central, pue_item.high)
    elec_triplet = (elec.low, elec.central, elec.high)
    infra_triplet = (infra.low, infra.central, infra.high)
    rec_triplet = (rec_share.low, rec_share.central, rec_share.high)

    unit_losses_expected: list[float] = []
    for idx, scenario in enumerate(("low", "central", "high")):
        expected_unit_loss = (
            elec_triplet[idx] * c.kw_per_mw * c.hours_per_year * pue_triplet[idx]
            * c.default_idle_power_ratio
            + infra_triplet[idx]
        )
        unit_losses_expected.append(expected_unit_loss)

        # 1. Unit loss per MW identity
        assert math.isclose(
            compute_unit_loss_per_mw_scalar(
                infra_triplet[idx], elec_triplet[idx], pue_triplet[idx], c
            ),
            expected_unit_loss,
            rel_tol=1e-12,
            abs_tol=1e-9,
        )
        assert math.isclose(
            getattr(result.kpis.usd_per_mw_lost, scenario),
            expected_unit_loss,
            rel_tol=1e-12,
            abs_tol=0.01,
        )

        # 2. Annual financial loss = stranded_mw * usd_per_mw_lost (USD/year)
        expected_annual_loss = capacity.stranded_mw[idx] * expected_unit_loss
        assert math.isclose(
            finance.annual_financial_loss_usd[idx],
            expected_annual_loss,
            rel_tol=1e-12,
            abs_tol=1e-9,
        )
        assert math.isclose(
            getattr(result.outputs.annual_financial_loss_usd, scenario),
            expected_annual_loss,
            rel_tol=1e-12,
            abs_tol=0.01,
        )

        # 3. Recoverable value = annual_loss * (recoverable_share_pct / 100) (USD/year)
        expected_recoverable = expected_annual_loss * (rec_triplet[idx] / 100.0)
        assert 0.0 <= expected_recoverable <= expected_annual_loss
        assert math.isclose(
            finance.recoverable_value_usd[idx],
            expected_recoverable,
            rel_tol=1e-12,
            abs_tol=1e-9,
        )
        out_rec = getattr(result.outputs.recoverable_value_usd, scenario)
        out_loss = getattr(result.outputs.annual_financial_loss_usd, scenario)
        assert 0.0 <= out_rec <= out_loss
        assert math.isclose(out_rec, expected_recoverable, rel_tol=1e-12, abs_tol=0.01)

    # 4. Payback months dimensional identity (cross-paired low/high & direct central formula)
    expected_central_months = (
        (capacity.stranded_mw[1] * impl_cost.central) / finance.recoverable_value_usd[1]
    ) * c.months_per_year
    expected_low_months = (impl_cost.low * c.months_per_year) / (
        unit_losses_expected[2] * (rec_triplet[2] / 100.0)
    )
    expected_high_months = (impl_cost.high * c.months_per_year) / (
        unit_losses_expected[0] * (rec_triplet[0] / 100.0)
    )

    assert math.isclose(
        result.outputs.estimated_recovery_time_months.low,
        expected_low_months,
        rel_tol=1e-12,
        abs_tol=0.01,
    )
    assert math.isclose(
        result.outputs.estimated_recovery_time_months.central,
        expected_central_months,
        rel_tol=1e-12,
        abs_tol=0.01,
    )
    assert math.isclose(
        result.outputs.estimated_recovery_time_months.high,
        expected_high_months,
        rel_tol=1e-12,
        abs_tol=0.01,
    )
