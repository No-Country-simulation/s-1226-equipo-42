# Stranded Capacity Platform — Calculadora y Modelo de Estimación (No Country S12-26 · Equipo 42)

Calculadora web pública y motor cuantitativo auditable para estimar la **stranded capacity** en data centers —capacidad eléctrica e infraestructura pagada y encendida que no produce cómputo por descoordinación entre capas físicas y operativas— utilizando únicamente **supuestos públicos auditables** y ejecución **100% stateless** (sin persistir datos del operador).

> **Estado actual del dataset:** `v0.1.0-seed` (`preliminary_seed`). Los parámetros iniciales en [`data/benchmarks.json`](data/benchmarks.json) permiten ejecutar, testear y validar la plataforma de punta a punta mientras el equipo de Datos finaliza la curación con fuentes primarias auditadas (`S2-01`).

---

## Arquitectura del Monorepo

```text
.
├── .github/workflows/ci.yml      # Gate CI: valida benchmarks.json, pytest >= 80% core, build frontend
├── data/                         # Benchmarks públicos desacoplados (DA-03) — Cami
├── research/                     # Notebooks exploratorios y validación de orden de magnitud — Cami
├── backend/
│   ├── core/                     # Motor cuantitativo determinístico, finanzas y sensibilidad OAT — Maxi
│   ├── api/                      # FastAPI stateless, SlowAPI (60/min), logging privacy-safe — Caleb
│   ├── tests/                    # Pytest + Hypothesis (invariantes EC-01) + contrato API (EC-02)
│   └── Dockerfile                # Build multi-stage non-root listo para Cloud Run / Render / Railway / OCI
├── frontend/                     # React + Vite + TypeScript + Tailwind + Recharts (Vercel) — Marcus & Maxi
└── docs/                         # Contrato API (RF10), ADRs (DA-01..DA-05), Supuestos (RF8), Contributing
```

---

## Setup Reproducible (< 15 min — `EC-09`)

### Prerrequisitos
- **Git Bash** (Windows) o bash (Linux/macOS)
- **Python 3.11+** (probado en Python 3.12)
- **Node.js 20+** y `npm`
- *(Opcional)* **Docker** + **Docker Compose**

### 1. Backend local (Git Bash)
```bash
# Crear y activar entorno virtual
python -m venv .venv
source .venv/Scripts/activate   # En Linux/macOS: source .venv/bin/activate

# Instalar dependencias
pip install -r backend/requirements.txt

# Ejecutar suite completa de tests + cobertura
RATE_LIMIT_ENABLED=false pytest backend/tests -v --cov=backend/core --cov-report=term-missing

# Levantar API FastAPI en desarrollo (puerto 8000)
uvicorn backend.api.main:app --reload --host 0.0.0.0 --port 8000
```
Documentación interactiva OpenAPI disponible en `http://localhost:8000/docs`.

### 2. Frontend local (Git Bash)
```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev
```
La aplicación estará disponible en `http://localhost:5173`.

### 3. Ejecución con Docker Compose
```bash
# Solo backend (puerto 8000)
docker compose up --build backend

# Backend + Frontend en modo desarrollo (puertos 8000 y 5173)
docker compose --profile frontend up --build
```

---

## Endpoints Principales (`RF10`)

| Método | Ruta | Descripción |
| :--- | :--- | :--- |
| `GET` | `/api/v1/health` | Estado del servicio, versión de modelo, versión de dataset y cantidad de supuestos cargados. |
| `GET` | `/api/v1/assumptions` | Devuelve el catálogo completo de supuestos auditables desde memoria (`DA-03`). |
| `POST` | `/api/v1/estimate` | Calcula rangos `low/central/high`, 3 KPIs, análisis de sensibilidad OAT y advertencias de rango. |

Ver especificación completa y ejemplos de payload en [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md).

---

## Privacidad y Calidad (`ISO/IEC 25010:2023`)
- **Stateless (`DA-01` / `EC-02`):** Sin base de datos de usuarios ni persistencia de inputs.
- **Logs Privacy-Safe (`RNF8`):** El middleware registra exclusivamente `trace_id`, `method`, `path`, `status_code` y `duration_ms`. Jamás imprime cuerpos de solicitud ni valores ingresados por el operador.
- **Invariantes Matemáticas (`EC-01`):** Verificadas automáticamente con `Hypothesis` (`low <= central <= high`, `0 <= stranded_pct <= 100`, `0 <= stranded_mw <= facility_mw`, `recoverable <= loss`, determinismo `RNF5`).

---

## Equipo 42 — División de Responsabilidades
- **Cami (Data Science / Dominio & Demo):** `data/`, `research/`, `docs/ASSUMPTIONS.md`
- **Caleb (Backend, API REST & Cloud):** `backend/api/`, `backend/Dockerfile`
- **Maxi (AI Engineering, Motor Cuantitativo & Calidad):** `backend/core/`, `backend/tests/`, co-diseño `frontend/`
- **Marcus (PM, Estrategia Comercial & Frontend):** `frontend/`, copy B2B, despliegue Vercel y coordinación
