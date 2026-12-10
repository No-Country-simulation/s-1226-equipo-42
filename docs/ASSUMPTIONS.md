# Registro Auditable de Supuestos (`RF8`)

**Versión de dataset:** `0.1.0-seed`  
**Estado:** `preliminary_seed` *(Pendiente de curación final con fuentes primarias en tarjeta `S2-01` — Responsable: Cami)*  
**Fuente de verdad ejecutable:** [`data/benchmarks.json`](../data/benchmarks.json)

> **Advertencia de transparencia:** Los valores listados abajo corresponden a la semilla técnica inicial (`preliminary_seed`) creada para habilitar pruebas E2E, invariantes matemáticas y desarrollo de UI. No representan citas auditadas finales hasta que el equipo de Datos complete `S2-01` y actualice el estado a `audited`.

---

## Tabla Trazable de Supuestos (`ASM-001` a `ASM-010`)

| ID | Variable | Cooling | Low | Central | High | Unidad | Geografía | Año | Confianza | Estado | Fuente / Cita | Limitaciones |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| `ASM-001` | `pue_air_cooled` | `air-cooled` | 1.45 | 1.58 | 1.75 | `ratio` | Global | 2026 | `preliminary` | `preliminary_seed` | Pendiente S2-01 | Semilla inicial; varía por clima y diseño mecánico. |
| `ASM-002` | `pue_liquid_cooled` | `liquid-cooled` | 1.08 | 1.15 | 1.25 | `ratio` | Global | 2026 | `preliminary` | `preliminary_seed` | Pendiente S2-01 | Semilla inicial; varía por tecnología DLC/inmersión. |
| `ASM-003` | `pue_hybrid` | `hybrid` | 1.22 | 1.32 | 1.45 | `ratio` | Global | 2026 | `preliminary` | `preliminary_seed` | Pendiente S2-01 | Semilla inicial; depende del mix aire/líquido. |
| `ASM-004` | `utilization_benchmark_air` | `air-cooled` | 70.0 | 78.0 | 85.0 | `%` | Global | 2026 | `preliminary` | `preliminary_seed` | Pendiente S2-01 | Semilla inicial; no separa colocation vs AI dedicados. |
| `ASM-005` | `utilization_benchmark_liquid` | `liquid-cooled` | 78.0 | 85.0 | 92.0 | `%` | Global | 2026 | `preliminary` | `preliminary_seed` | Pendiente S2-01 | Semilla inicial; requiere validación en clusters GPU. |
| `ASM-006` | `utilization_benchmark_hybrid` | `hybrid` | 74.0 | 82.0 | 88.0 | `%` | Global | 2026 | `preliminary` | `preliminary_seed` | Pendiente S2-01 | Semilla inicial; depende de fracción líquida. |
| `ASM-007` | `electricity_cost_kwh` | `all` | 0.065 | 0.085 | 0.115 | `USD/kWh` | NA / Global | 2026 | `preliminary` | `preliminary_seed` | Pendiente S2-01 | Alta dispersión regional y contractual (PPA vs spot). |
| `ASM-008` | `annual_infra_cost_per_mw` | `all` | 850,000 | 1,150,000 | 1,450,000 | `USD/MW-year` | Global | 2026 | `preliminary` | `preliminary_seed` | Pendiente S2-01 | Varía por Tier de redundancia (N+1 vs 2N) y CAPEX local. |
| `ASM-009` | `recoverable_share_pct` | `all` | 40.0 | 55.0 | 70.0 | `%` | Global | 2026 | `preliminary` | `preliminary_seed` | Pendiente S2-01 | No toda brecha es recuperable por márgenes operativos. |
| `ASM-010` | `recovery_implementation_cost_per_mw` | `all` | 180,000 | 280,000 | 420,000 | `USD/MW` | Global | 2026 | `preliminary` | `preliminary_seed` | Pendiente S2-01 | Excluye obra civil mayor o reemplazo de subestaciones. |

---

## Constantes Físicas y de Conversión Documentadas en el Motor (`v0.1.0`)
- `HOURS_PER_YEAR = 8760` h/año
- `KW_PER_MW = 1000` kW/MW
- `MONTHS_PER_YEAR = 12` meses/año
- `IDEAL_PUE = 1.0`
- `THERMAL_OVERHEAD_FACTOR = 10.0` (mapeo transparente de exceso de PUE `(PUE - 1.0) * 10` a puntos porcentuales de restricción térmica/eléctrica, acotado siempre a `100 - current_utilization_pct`)
- `IDLE_POWER_RATIO = 0.35` (fracción conservadora de potencia base consumida por infraestructura energética/térmica e IT ociosa)

---

## Checklist para Cierre de `S2-01` (Cami)
- [ ] Reemplazar cada `source` con cita primaria verificable (organización, título de reporte, año y URL o DOI).
- [ ] Confirmar rangos `low / central / high` y documentar justificación y limitaciones en `data/benchmarks.json`.
- [ ] Actualizar `"status"` a `"audited"` y `"confidence"` a `"high" | "medium" | "low"`.
- [ ] Ejecutar validación local de esquema + `pytest` y abrir PR hacia `dev`.
