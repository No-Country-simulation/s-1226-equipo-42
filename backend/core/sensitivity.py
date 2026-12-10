"""Module 7 (RF9): One-at-a-Time (OAT) sensitivity analysis ranked for Tornado charts."""

from __future__ import annotations

from backend.core.finance import compute_annual_loss_scalar
from backend.core.schemas import BenchmarkDataset, EstimateInput, SensitivityItem

# Local import helper constant (matches engine.py without circular import)
_IDEAL_PUE = 1.0
_THERMAL_OVERHEAD_FACTOR = 10.0


def _eval_annual_loss(
    *,
    facility_mw: float,
    current_utilization_pct: float,
    utilization_benchmark_pct: float,
    pue: float,
    electricity_cost_kwh: float,
    annual_infra_cost_per_mw: float,
) -> float:
    """Evaluate single-point annual financial loss (USD/year) for OAT perturbation."""
    max_unused_pct = max(0.0, 100.0 - current_utilization_pct)
    util_gap = max(0.0, utilization_benchmark_pct - current_utilization_pct)
    thermal_overhead = max(0.0, pue - _IDEAL_PUE) * _THERMAL_OVERHEAD_FACTOR
    stranded_pct = min(max(util_gap + thermal_overhead, 0.0), max_unused_pct)
    stranded_mw = min(max(facility_mw * (stranded_pct / 100.0), 0.0), facility_mw)
    return compute_annual_loss_scalar(
        stranded_mw=stranded_mw,
        annual_infra_cost_per_mw=annual_infra_cost_per_mw,
        electricity_cost_kwh=electricity_cost_kwh,
        pue=pue,
    )


def compute_oat_sensitivity(
    inputs: EstimateInput,
    dataset: BenchmarkDataset,
) -> list[SensitivityItem]:
    """Run One-at-a-Time (OAT) sensitivity analysis around central benchmark assumptions.

    Holds all parameters at their `central` values and varies each key driver independently
    between its `low` and `high` benchmark bounds, measuring the absolute swing
    (`impact_usd_delta`) on `annual_financial_loss_usd`.

    Returns items sorted descending by `impact_usd_delta` (tie-broken deterministically
    by variable name) with rank = 1, 2, ...
    """
    pue_item, util_item = dataset.get_cooling_assumptions(inputs.cooling_type)
    elec_item = dataset.get_by_variable("electricity_cost_kwh")
    infra_item = dataset.get_by_variable("annual_infra_cost_per_mw")
    rec_item = dataset.get_by_variable("recoverable_share_pct")

    base_kwargs = {
        "facility_mw": inputs.facility_mw,
        "current_utilization_pct": inputs.current_utilization_pct,
        "utilization_benchmark_pct": util_item.central,
        "pue": pue_item.central,
        "electricity_cost_kwh": elec_item.central,
        "annual_infra_cost_per_mw": infra_item.central,
    }
    central_output = _eval_annual_loss(**base_kwargs)

    specs = [
        (
            elec_item,
            "Tarifa Eléctrica Industrial",
            "electricity_cost_kwh",
            (
                "Variar el costo de la electricidad (USD/kWh) modifica directamente "
                "el gasto energético desperdiciado por la potencia ociosa."
            ),
        ),
        (
            infra_item,
            "Costo Anual de Infraestructura por MW",
            "annual_infra_cost_per_mw",
            (
                "Variar el costo anualizado de infraestructura (CAPEX amortizado + OPEX/MW) "
                "impacta proporcionalmente la pérdida por MW varado."
            ),
        ),
        (
            pue_item,
            f"Eficiencia Térmica PUE ({inputs.cooling_type})",
            "pue",
            (
                "Un PUE mayor incrementa tanto el overhead térmico de capacidad varada "
                "como el consumo eléctrico asociado."
            ),
        ),
        (
            util_item,
            f"Benchmark de Utilización ({inputs.cooling_type})",
            "utilization_benchmark_pct",
            (
                "Modificar la utilización objetivo alcanzable altera directamente "
                "la brecha de capacidad varada estimada."
            ),
        ),
        (
            rec_item,
            "Fracción Recuperable",
            None,
            (
                "Afecta el valor anualmente recuperable (recoverable_value_usd) "
                "y el tiempo de repago, sin alterar la pérdida bruta anual."
            ),
        ),
    ]

    raw_results: list[dict[str, object]] = []
    for item, label, param_key, explanation in specs:
        if param_key is None:
            low_out = central_output
            high_out = central_output
        else:
            low_kwargs = dict(base_kwargs)
            low_kwargs[param_key] = item.low
            low_out = _eval_annual_loss(**low_kwargs)

            high_kwargs = dict(base_kwargs)
            high_kwargs[param_key] = item.high
            high_out = _eval_annual_loss(**high_kwargs)

        delta = abs(high_out - low_out)
        raw_results.append(
            {
                "assumption_id": item.id,
                "variable": item.variable,
                "label": label,
                "unit": item.unit,
                "low_input": item.low,
                "central_input": item.central,
                "high_input": item.high,
                "low_output_usd": round(low_out, 2),
                "central_output_usd": round(central_output, 2),
                "high_output_usd": round(high_out, 2),
                "impact_usd_delta": round(delta, 2),
                "explanation": explanation,
            }
        )

    # Sort descending by impact_usd_delta; deterministic tie-break by variable name (RNF5)
    raw_results.sort(key=lambda r: (-float(r["impact_usd_delta"]), str(r["variable"])))

    return [
        SensitivityItem(rank=idx, **entry)  # type: ignore[arg-type]
        for idx, entry in enumerate(raw_results, start=1)
    ]
