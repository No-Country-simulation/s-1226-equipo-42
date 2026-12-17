# Research & Exploratory Analysis (`research/`)

**Responsable principal:** Cami (Data Science / Dominio — Tarjetas `S1-03`, `S2-01`, `S4-02`).

## Propósito
Espacio reservado para:
- Notebooks exploratorios de curación de benchmarks públicos (Uptime Institute, IEA, Lawrence Berkeley National Laboratory, EIA, etc.).
- Validación de orden de magnitud de outputs (`stranded_capacity_mw`, `annual_financial_loss_usd`, `estimated_recovery_time_months`).
- Análisis de sensibilidad complementarios y notas técnicas de respaldo para `docs/ASSUMPTIONS.md`.

## Reglas
- No subir datasets pesados (> 5 MB) ni archivos con datos confidenciales de terceros.
- Limpiar salidas temporales o checkpoints (`.ipynb_checkpoints/` ya está excluido en `.gitignore`).
- Toda fuente que pase a producción debe quedar trazada en `data/benchmarks.json` y `docs/ASSUMPTIONS.md` con su `ASM-xxx`.

## Archivos
- `benchmarks_candidatos_v0.1.json`: JSON de trabajo de la investigación de S2-01 (fuentes SRC-01 a SRC-21, decisiones DEC-01 a DEC-08 y la cadena de componentes de la stranded capacity). El motor no lo lee; se conserva por trazabilidad. Movido desde `data/` el 17/12.
