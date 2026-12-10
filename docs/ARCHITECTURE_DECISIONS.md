# Architecture Decision Records (ADRs) y Supuestos del Equipo

Registro consolidado de decisiones de arquitectura (`DA-01` a `DA-05`) alineadas con **ISO/IEC 25010:2023** y supuestos operativos del proyecto (`S-01` a `S-06`).

---

## Decisiones de Arquitectura

### DA-01 — Ejecución Stateless y Cero Persistencia de Datos del Operador
- **Decisión:** La API REST en FastAPI opera de forma 100% stateless, sin base de datos de usuarios ni almacenamiento de consultas. El middleware de logging registra únicamente metadatos técnicos (`trace_id`, `method`, `path`, `status_code`, `duration_ms`), excluyendo cuerpos de petición, parámetros de entrada e IPs asociadas a inputs.
- **Trazabilidad:** `EC-02`, `RNF3`, `RNF8`.
- **Consecuencia:** Reduce la fricción de adopción comercial B2B (cero riesgo de fuga de información confidencial del data center) y simplifica el despliegue horizontal en contenedores.

### DA-02 — Propagación Determinística de Rangos y Sensibilidad OAT
- **Decisión:** Todas las salidas principales se reportan como rangos consistentes (`low`, `central`, `high`) con unidades explícitas, acompañadas de un análisis de sensibilidad One-at-a-Time (OAT) sobre la pérdida financiera anual.
- **Trazabilidad:** `EC-01`, `RNF4`, `RNF5`, `RF9`.
- **Consecuencia:** Evita la falsa precisión puntual, garantiza 100% de reproducibilidad determinística y permite auditar exactamente qué variable explica mayor varianza financiera.

### DA-03 — Desacoplamiento Total entre Motor Cuantitativo y Supuestos
- **Decisión:** Todos los parámetros de dominio residen exclusivamente en `data/benchmarks.json`, validados al arranque mediante Pydantic v2 y mantenidos en memoria a través de la abstracción `BenchmarkRepository` (`ARCH-DIP-001`). El motor nunca hardcodea tarifas eléctricas, PUE ni costos por MW.
- **Trazabilidad:** `EC-03`, `EC-08`, `RNF1`, `RNF6`.
- **Consecuencia:** El equipo de Datos puede curar y actualizar benchmarks mediante Pull Requests sin modificar código de backend ni frontend.

### DA-04 — Stack Pragmático para MVP Auditable
- **Decisión:**
  - **Backend & Core:** Python 3.11+, FastAPI, Uvicorn, Pydantic v2, NumPy, SlowAPI (`60 req/min` — `RNF10`), `pytest`, `hypothesis`, `pytest-cov`, Docker multi-stage non-root.
  - **Frontend:** React 18+, Vite, TypeScript, Tailwind CSS, Recharts, desplegable en Vercel.
- **Trazabilidad:** `EC-09`, `RNF10`.
- **Consecuencia:** Setup reproducible en menos de 15 minutos, alta velocidad de iteración para un equipo de 4 personas y bajo costo de operación.

### DA-05 — Gobernanza vía Git/GitHub sin Panel Admin en MVP
- **Decisión:** No se implementa panel administrativo ni autenticación en el MVP. Los cambios sobre supuestos y modelo se gobiernan mediante Pull Requests sobre ramas protegidas con validación automática en GitHub Actions (`.github/workflows/ci.yml`).
- **Trazabilidad:** `EC-06`, `RNF9`.
- **Consecuencia:** Historial inmutable, auditable y revisado por pares para cada actualización de versión de dataset.

---

## Supuestos Operativos del Equipo (`S-01` a `S-06`)

| ID | Supuesto | Impacto en Diseño |
| :--- | :--- | :--- |
| **S-01** | Uso exclusivo de fuentes públicas auditables sin telemetría privada del operador. | Rango `low/central/high` obligatorio en todos los outputs. |
| **S-02** | El catálogo inicial (`v0.1.0-seed`) sirve como andamiaje técnico hasta el cierre de curación documental (`S2-01`). | Etiquetado explícito `"status": "preliminary_seed"` en dataset y respuesta API. |
| **S-03** | El rango típico de calibración del modelo es `0.5` a `500` MW; fuera de ese rango el modelo no rompe, sino que informa. | Campo `"warnings": []` en `POST /api/v1/estimate`. |
| **S-04** | La infraestructura ociosa y de refrigeración consume potencia eléctrica base aun sin producir cómputo (`IDLE_POWER_RATIO = 0.35`, documentado explícitamente en `backend/core/finance.py`). | Estimación conservadora de desperdicio energético + costo amortizado de infraestructura. |
| **S-05** | La separación estricta de carpetas por rol evita conflictos de merge entre los 4 integrantes. | `data/` + `research/` (Cami), `backend/api/` (Caleb), `backend/core/` + `tests/` (Maxi), `frontend/` (Marcus & Maxi). |
| **S-06** | El frontend debe poder diseñarse e iterarse incluso antes del despliegue cloud del backend. | Mock oficial `frontend/src/mocks/estimateMock.json` sincronizado 1-a-1 con `RF10` y fallback degradado en `apiClient.ts`. |
