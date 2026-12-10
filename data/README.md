# Guía de Datos y Supuestos (`data/`)

**Responsable principal:** Cami (Data Science / Dominio & Demo — Tarjetas `S1-03`, `S2-01`).

## Principio de Desacoplamiento (`DA-03`)
El motor cuantitativo (`backend/core/`) **nunca hardcodea** tasas, PUE ni costos. Todos los supuestos se leen una sola vez al iniciar la API desde `data/benchmarks.json` y se validan estrictamente con Pydantic v2.

Esto significa que podés actualizar valores, rangos y citas **sin tocar código Python ni TypeScript**.

## Estado Actual (`v0.1.0-seed`)
Todos los supuestos actuales están etiquetados con:
- `"status": "preliminary_seed"`
- `"confidence": "preliminary"`

Cuando cierres la curación de fuentes en `S2-01`:
1. Actualizá `metadata.dataset_version` (por ejemplo, `"1.0.0"`), `metadata.status` (`"audited"`) y `metadata.last_updated`.
2. Reemplazá los rangos (`low`, `central`, `high`), `source`, `year`, `geography`, `confidence` (`"high" | "medium" | "low"`), `status` (`"audited"`), `justification` y `limitations` de cada `ASM-xxx`.
3. Sincronizá la tabla auditable en `docs/ASSUMPTIONS.md`.

## Reglas de Validación Automática (CI Gate)
Antes de abrir un Pull Request, el archivo `benchmarks.json` debe cumplir:
- `0 <= low <= central <= high` en todos los supuestos.
- Para variables `pue_*`: `low >= 1.0`.
- Para variables en `%`: `high <= 100.0`.
- Los 10 nombres de `variable` requeridos y los `id` (`ASM-001`..`ASM-010`) deben existir sin duplicados.

### Cómo validar tu cambio en Git Bash (1 comando)
```bash
python -c "from pathlib import Path; from backend.core.loader import JsonBenchmarkLoader; ds = JsonBenchmarkLoader(Path('data/benchmarks.json')).load(); print('VALIDO:', ds.metadata.dataset_version, len(ds.assumptions))"
```
