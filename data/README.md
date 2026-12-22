# Guía de Datos y Supuestos (`data/`)

**Responsable principal:** Cami (Data Science / Dominio — tarjetas `S1-03`, `S2-01`, `S4-02`).

## Principio de desacoplamiento (`DA-03`)
El motor cuantitativo (`backend/core/`) **nunca hardcodea** tasas, PUE ni costos. Todos los supuestos se leen una sola vez al iniciar la API desde `data/benchmarks.json` y se validan estrictamente con Pydantic v2.

Esto significa que se pueden actualizar valores, rangos y citas **sin tocar código Python ni TypeScript**.

## Archivos de esta carpeta

| Archivo | Para qué sirve |
| :--- | :--- |
| `benchmarks.json` | Dataset que lee el motor: los 10 supuestos (`ASM-001` a `ASM-010`) con valores bajo, central y alto, fuente, justificación y limitaciones. |
| `FUENTES_Y_VALORES_CANDIDATOS.md` | Detalle de fuentes, decisiones de modelado (`DEC-01` a `DEC-08`) y la verificación página por página. |

El JSON de trabajo de la investigación (fuentes `SRC-01` a `SRC-21` y la cadena de componentes) está en [`research/benchmarks_candidatos_v0.1.json`](../research/benchmarks_candidatos_v0.1.json). El motor no lo lee.

## Estado actual (`v1.0.0`, `audited`)
- Aceptado en `S2-01` e integrado en `dev` mediante el PR #11.
- Cada valor con fuente fue verificado contra el documento original (página y cita), en revisión doble e independiente.
- Los valores que son decisiones del equipo están marcados con `source_type` = `team_assumption` o `mixed`.
- Tabla legible y limitaciones abiertas: [`docs/ASSUMPTIONS.md`](../docs/ASSUMPTIONS.md).

## Campos de cada supuesto
Obligatorios: `id`, `variable`, `cooling_type`, `low`, `central`, `high`, `unit`, `source`, `year`, `geography`, `confidence` (`high` / `medium` / `low`), `status` (`preliminary_seed` / `audited`), `justification`, `limitations`.

Metadatos de auditoría (exigidos por `--strict-audit`):
- `region`: región que cubre el dato (no reemplaza a `geography`, que sigue siendo obligatorio).
- `source_type`: `external_source` (sale de una fuente), `team_assumption` (decisión del equipo) o `mixed` (fuente + decisión).
- `reference_period` (opcional): año o período del dato.

## Cómo actualizar el dataset
1. Crear una rama desde `dev`.
2. Editar `benchmarks.json`: subir `metadata.dataset_version`, actualizar `metadata.last_updated` y los supuestos que cambien (valor, fuente, justificación y limitaciones).
3. Validar (debe terminar en `PASS`):
   ```bash
   python -m backend.scripts.validate_dataset --file data/benchmarks.json --strict-audit
   ```
4. Si cambian valores numéricos, regenerar el ejemplo de `POST /api/v1/estimate` de `docs/API_CONTRACT.md` y `frontend/src/mocks/estimateMock.json`:
   ```bash
   python -m backend.scripts.validate_dataset --file data/benchmarks.json --print-golden-master
   ```
5. Correr las pruebas: `RATE_LIMIT_ENABLED=false pytest backend/tests`.
6. Sincronizar la tabla de `docs/ASSUMPTIONS.md` y abrir un Pull Request hacia `dev` con revisión del equipo de Datos.

## Reglas de validación automática (CI)
El archivo `benchmarks.json` debe cumplir:
- `0 <= low <= central <= high` en todos los supuestos.
- Para variables `pue_*`: `low >= 1.0`.
- Para variables en `%`: `high <= 100.0`.
- Los 10 `id` (`ASM-001` a `ASM-010`) y sus `variable` requeridas, sin duplicados.
- Dispersión: `high / low <= 3.5` en cada supuesto (RNF4).
- DEC-04: misma utilización de referencia para los tres tipos de cooling, y PUE aire > híbrido > líquido.
