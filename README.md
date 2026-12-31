# Stranded Capacity Platform — Calculadora y Modelo de Estimación (No Country S12-26 · Equipo 42)

[![CI de PR](https://github.com/No-Country-simulation/s-1226-equipo-42/actions/workflows/ci.yml/badge.svg?event=pull_request)](https://github.com/No-Country-simulation/s-1226-equipo-42/actions/workflows/ci.yml)
[![E2E de backend en PR](https://github.com/No-Country-simulation/s-1226-equipo-42/actions/workflows/backend-e2e-proxy.yml/badge.svg?event=pull_request)](https://github.com/No-Country-simulation/s-1226-equipo-42/actions/workflows/backend-e2e-proxy.yml)
[![Staging de dev](https://github.com/No-Country-simulation/s-1226-equipo-42/actions/workflows/deploy-dev.yml/badge.svg?branch=dev)](https://github.com/No-Country-simulation/s-1226-equipo-42/actions/workflows/deploy-dev.yml)

[Contribuir](docs/CONTRIBUTING.md) · [Supuestos](docs/ASSUMPTIONS.md) · [Contrato de la API](docs/API_CONTRACT.md) · [Despliegue](docs/DEPLOYMENT.md)

Calculadora web pública y motor cuantitativo auditable para estimar la **stranded capacity** en data centers —capacidad eléctrica e infraestructura pagada y encendida que no produce cómputo por descoordinación entre capas físicas y operativas— utilizando únicamente **supuestos públicos auditables** y ejecución **100% stateless** (sin persistir datos del operador).

**MVP en desarrollo.** CI valida los PR a `dev` y `main`. E2E se ejecuta en PR que modifican el backend o su workflow. El despliegue de staging cubre cambios seleccionados del backend en `dev`. El frontend se despliega por separado.

> **Estado actual del dataset:** `v1.0.0` (`audited`). Los parámetros de [`data/benchmarks.json`](data/benchmarks.json) fueron verificados contra sus fuentes originales (`S2-01`); el detalle de fuentes, páginas y limitaciones está en [`data/FUENTES_Y_VALORES_CANDIDATOS.md`](data/FUENTES_Y_VALORES_CANDIDATOS.md).

---

## Arquitectura del Monorepo

```text
.
├── .github/workflows/            # CI (tests/build) + auto-deploy de dev a staging
├── data/                         # Benchmarks públicos desacoplados (DA-03)
├── research/                     # Notebooks exploratorios y validación de orden de magnitud
├── backend/
│   ├── core/                     # Motor cuantitativo determinístico, finanzas y sensibilidad OAT
│   ├── api/                      # FastAPI stateless, SlowAPI (120/min), logging privacy-safe
│   ├── scripts/                  # Validador CLI del dataset (validate_dataset.py)
│   ├── tests/                    # Pytest + Hypothesis (invariantes EC-01) + contrato API (EC-02)
│   └── Dockerfile                # Build multi-stage non-root listo para Cloud Run / Render / Railway / OCI
├── frontend/                     # React + Vite + TypeScript + Tailwind + Recharts
├── infra/                        # Deploy: compose OCI, NGINX, env de producción y deploy-vm.sh
└── docs/                         # Contrato API (RF10), ADRs (DA-01..DA-05), Supuestos (RF8), Despliegue, Contributing
```

---

## Setup Reproducible (< 15 min — `EC-09`)

### Prerrequisitos
- **Git Bash**, **Windows CMD** o **PowerShell** (Windows), o **bash** (Linux/macOS)
- **Python 3.12** (el CI y la VM usan 3.12)
- **[uv](https://docs.astral.sh/uv/)** — recomendado en Windows: instala y aísla Python 3.12 sin tocar el Python del sistema
- **Node.js 20+** y `npm`
- *(Opcional)* **Docker** + **Docker Compose**

### 1. Backend local

> Ejecutar siempre desde la **raíz del repositorio**. El entorno virtual se crea en **`.venv`** (con punto inicial; no `venv` ni dentro de `backend/`).

#### Git Bash / Linux / macOS

```bash
# Crear y activar entorno virtual
python -m venv .venv
source .venv/Scripts/activate   # En Linux/macOS: source .venv/bin/activate

# Instalar dependencias
pip install -r backend/requirements.txt

# Ejecutar suite completa de tests + cobertura
RATE_LIMIT_ENABLED=false pytest backend/tests -v --cov=backend/core --cov-report=term-missing

# Levantar API FastAPI en desarrollo (puerto 8000)
uvicorn backend.api.main:app --reload --host 127.0.0.1 --port 8000
```

> El `python` del sistema debe ser **3.12**. Si es más nuevo (p. ej. 3.14), `pip` no encuentra wheels y falla: usá la opción con `uv` de abajo. En Windows, `source .venv/Scripts/activate` requiere que Git Bash incluya `cygpath` en el `PATH` (si falla con `cygpath: command not found` o `python: command not found`, usá **Windows CMD** o **PowerShell**).

#### Windows (CMD / Símbolo del sistema)

```bat
:: Desde la raíz del repositorio (con Python 3.12 en PATH o ruta explícita, p. ej. Anaconda)
python -m venv .venv
.venv\Scripts\activate.bat

:: Instalar dependencias
pip install -r backend/requirements.txt

:: Ejecutar suite completa de tests + cobertura
set "RATE_LIMIT_ENABLED=false" && pytest backend/tests -v --cov=backend/core --cov-report=term-missing

:: Levantar API FastAPI en desarrollo (puerto 8000)
uvicorn backend.api.main:app --reload --host 127.0.0.1 --port 8000
```

> En CMD no uses `source`; el comando correcto es `.venv\Scripts\activate.bat`. Si `python` abre Microsoft Store, indicá la ruta explícita a tu Python 3.12 o usá `uv`.

#### Windows (PowerShell)

**Opción recomendada con `uv`** (desde la raíz del repo):

```powershell
uv --version
uv python list
uv venv --python 3.12 .venv
uv pip install --python .venv\Scripts\python.exe -r backend\requirements.txt
uv run uvicorn backend.api.main:app --reload --host 127.0.0.1 --port 8000
```

**Sin `uv` (Python 3.12 local):**

```powershell
python -m venv .venv

# Si Windows bloquea scripts .ps1 por ExecutionPolicy, habilitar solo para esta sesión:
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\.venv\Scripts\Activate.ps1

pip install -r backend\requirements.txt
$env:RATE_LIMIT_ENABLED="false"; pytest backend/tests -v --cov=backend/core --cov-report=term-missing
uvicorn backend.api.main:app --reload --host 127.0.0.1 --port 8000
```

En desarrollo local, la documentación interactiva de OpenAPI está disponible por defecto en `http://localhost:8000/docs`. En staging y producción, `DOCS_ENABLED=false` deshabilita `/docs`, que devuelve `404`.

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

### Referencia rápida de verificación

- **Frontend** — Ejecuta `npm test` desde `frontend/` después de instalar las dependencias.
- **Dataset** — Ejecuta `python -m backend.scripts.validate_dataset --strict-audit` desde la raíz del repositorio con el entorno virtual activo. Esta auditoría aplica los criterios de aceptación de `S2-01` y puede fallar con el dataset preliminar.

## Endpoints Principales (`RF10`)

| Método | Ruta | Descripción |
| :--- | :--- | :--- |
| `GET` | `/api/v1/health` | Estado del servicio, versión de modelo, versión de dataset y cantidad de supuestos cargados. |
| `GET` | `/api/v1/assumptions` | Devuelve el catálogo completo de supuestos auditables desde memoria (`DA-03`). |
| `POST` | `/api/v1/estimate` | Calcula rangos `low/central/high`, 3 KPIs, análisis de sensibilidad OAT y advertencias de rango. |

Ver especificación completa y ejemplos de payload en [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md).

---

## Privacidad y Calidad

El equipo utiliza ISO/IEC 25010:2023 como marco de referencia orientativo. Esto no implica certificación ni conformidad acreditada.
- **Stateless (`DA-01` / `EC-02`):** Sin base de datos de usuarios ni persistencia de inputs.
- **Logs Privacy-Safe (`RNF8`):** El middleware registra exclusivamente `request_id`, `method`, `path`, `status_code` y `duration_ms`. Jamás imprime cuerpos de solicitud ni valores ingresados por el operador.
- **Invariantes Matemáticas (`EC-01`):** Verificadas automáticamente con `Hypothesis` (`low <= central <= high`, `0 <= stranded_pct <= 100`, `0 <= stranded_mw <= facility_mw`, `recoverable <= loss`, determinismo `RNF5`).

---

## Equipo 42 — División de Responsabilidades

| Integrante | Responsabilidad |
|---|---|
| Marcus Guedes | Project Management, Estrategia Comercial, Frontend y Accesibilidad |
| Cami | Data Science, Investigación y Validación de Supuestos |
| Caleb | Backend, API REST, Infraestructura y Cloud |
| Maxi | AI Engineering, Motor Cuantitativo, Calidad y Visualización |
| Emmanuel Romero | Data Analyst · Verificación independiente de fuentes y supuestos |
| Wido | Rol por confirmar |
