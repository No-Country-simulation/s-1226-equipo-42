# Contrato de API REST (`RF10`)

**Versión de contrato:** `v1`  
**Versión de modelo:** `0.1.0`  
**Base URL local:** `http://localhost:8000`  
**Content-Type:** `application/json`

---

## Políticas Transversales
1. **Privacidad (`EC-02` / `RNF8`):** La API es 100% stateless. Ningún endpoint persiste inputs del operador ni registra valores del payload ni IPs de clientes en logs de aplicación (incluyendo eventos `429` de SlowAPI y excepciones `500`).
2. **Cebolla ASGI de 3 Capas, Headers Defensivos y CORS Universal:**
   - Orden de capas de afuera hacia adentro: `SecurityHeadersLoggingASGIMiddleware` (externa) → `CORSMiddleware` (intermedia) → `PrivacyAndPayloadBoundaryMiddleware` (interna).
   - **Todas** las respuestas HTTP —incluyendo preflights `OPTIONS`, `304`, `413`, `422`, `429` y errores internos `500`— garantizan `X-Request-ID`, `X-Content-Type-Options: nosniff` y `X-Frame-Options: DENY`, además de conservar `Access-Control-Allow-Origin` para orígenes permitidos.
   - `POST /api/v1/estimate` es 100% stateless y devuelve **`Cache-Control: no-store`** en todos los estados (`200`, `413`, `422`, `429`, `500`).
   - Todos los errores (`413`, `422`, `429`, `500`) incluyen `error.request_id` idéntico al header `X-Request-ID`.
3. **Límite de Payload (`413 PAYLOAD_TOO_LARGE`):** Todo request HTTP cuyo body supere `MAX_REQUEST_BODY_BYTES` (por defecto **16 KB / 16 384 bytes**, verificado tanto por `Content-Length` como por conteo de chunks en `Transfer-Encoding: chunked`) es rechazado con `413 PAYLOAD_TOO_LARGE` antes de entrar al router.
4. **Modelo Unificado de Confianza de Proxies, Cuota Interactiva y Despliegue OCI (`RNF10`):**
   - **Única fuente de verdad (`TRUSTED_PROXIES`):** Uvicorn corre explícitamente con `--no-proxy-headers` (sin `FORWARDED_ALLOW_IPS`). La aplicación evalúa únicamente `TRUSTED_PROXIES` (por defecto `127.0.0.1,::1`, soportando IPs y CIDRs) contra el peer TCP real (`request.client.host`). Si el peer no pertenece a `TRUSTED_PROXIES`, se ignora `X-Forwarded-For` (anti-spoofing); si pertenece, se recorre `X-Forwarded-For` de **derecha a izquierda** saltando proxies confiables hasta obtener el primer IP válido no confiable.
   - **Topologías OCI con Caddy/NGINX:**
     - *Opción A (Docker Compose en red interna privada):* configurar `TRUSTED_PROXIES` con la IP o subred CIDR privada del contenedor proxy (p. ej. `172.20.0.2` o `172.20.0.0/24`).
     - *Opción B (Proxy en host OCI hacia puerto publicado del contenedor):* configurar `TRUSTED_PROXIES` con la IP del bridge gateway de Docker (p. ej. `172.17.0.1`) o `127.0.0.1`.
   - **Cuota interactiva y debounce:** `POST /api/v1/estimate` usa por defecto `120/minute` (`RATE_LIMIT_PER_MINUTE=120`) para soportar sliders interactivos y Demo Day sin falsos `429` (se recomienda igualmente **debounce de 250–300 ms** en el frontend).
   - **Despliegue single-worker y escalado:** El contenedor Docker corre con `--workers 1` y `RATE_LIMIT_STORAGE_URI=memory://`. **Prerequisito para escalar sobre `--workers 1` o múltiples réplicas:** configurar un backend compartido Redis (`RATE_LIMIT_STORAGE_URI=redis://host:6379/0`).
5. **Control de OpenAPI (`DOCS_ENABLED`):** La variable `DOCS_ENABLED` (default `true`) habilita o deshabilita `/docs`, `/redoc` y `/openapi.json` (`404` cuando es `false`).
6. **Errores limpios:** Ninguna respuesta de error (`413`, `422`, `429`, `500`) expone stack traces, rutas locales del servidor, versiones internas, valores del usuario ni nombres de campos desconocidos (`extra_forbidden` se sanitiza como `unknown_field`).

---

## 1. `GET /health` y `GET /api/v1/health`

Verifica la disponibilidad del servicio (`HEALTHCHECK` Docker usa `GET /health`), la versión del modelo y el estado del dataset cargado en memoria.

### Respuesta `200 OK`
```json
{
  "status": "ok",
  "model_version": "0.1.0",
  "dataset_version": "0.1.0-seed",
  "dataset_status": "preliminary_seed",
  "assumptions_loaded": 10
}
```

---

## 2. `GET /api/v1/assumptions`

Expone todos los supuestos públicos cargados en memoria desde `data/benchmarks.json` (`RF8`, `DA-03`) con caché HTTP condicional.

- **Headers de caché:** `ETag` determinista (`"<dataset_version>-<sha256_16>"`) y `Cache-Control: public, max-age=300`.
- **Revalidación (`If-None-Match`):** Si el cliente envía `If-None-Match` coincidente con el `ETag` vigente, el endpoint responde **`304 Not Modified`** sin body, conservando `ETag`, `Cache-Control: public, max-age=300`, `X-Request-ID` y headers defensivos.

### Respuesta `200 OK`
```json
{
  "metadata": {
    "dataset_version": "0.1.0-seed",
    "model_version": "0.1.0",
    "status": "preliminary_seed",
    "last_updated": "2026-12-10",
    "maintainer": "Cami — Data Science & Dominio (Equipo 42)",
    "notes": "..."
  },
  "assumptions": [
    {
      "id": "ASM-001",
      "variable": "pue_air_cooled",
      "cooling_type": "air-cooled",
      "low": 1.45,
      "central": 1.58,
      "high": 1.75,
      "unit": "ratio",
      "source": "PRELIMINARY_SEED — Pendiente de curacion con citas primarias auditadas (S2-01)",
      "year": 2026,
      "geography": "Global",
      "confidence": "preliminary",
      "status": "preliminary_seed",
      "justification": "...",
      "limitations": "..."
    }
  ]
}
```

---

## 3. `POST /api/v1/estimate`

Ejecuta el motor cuantitativo determinístico (`low / central / high` en `float64` puro sin redondeo intermedio), calcula los 3 KPIs obligatorios y el análisis de sensibilidad One-at-a-Time (`RF9`) sobre las 4 variables activas que afectan `annual_financial_loss_usd`.

- **Ejecución:** 100% stateless.
- **Header de caché obligatorio:** `Cache-Control: no-store`.
- **Trazabilidad:** `assumptions_used` lista exclusivamente los IDs `ASM-xxx` aplicados al `cooling_type` solicitado (ordenados alfabéticamente).

### Request Body
| Campo | Tipo | Regla de validación | Descripción |
| :--- | :--- | :--- | :--- |
| `facility_mw` | `number` | `0 < x <= 1,000,000` (finito; tope seguro de 1 TW contra overflow `float64`). Rango de referencia: `0.5` a `500` MW (fuera de rango agrega `warnings` sin fallar). | Capacidad eléctrica contratada/instalada del facility en MW. |
| `current_utilization_pct` | `number` | `0 <= x <= 100` (finito) | Utilización eléctrica aproximada actual en porcentaje. |
| `cooling_type` | `string` | Enum: `"air-cooled" \| "liquid-cooled" \| "hybrid"` | Arquitectura principal de refrigeración del data center. |

#### Ejemplo de Request
```json
{
  "facility_mw": 20.0,
  "current_utilization_pct": 55.0,
  "cooling_type": "air-cooled"
}
```

### Respuesta `200 OK`
```json
{
  "model_version": "0.1.0",
  "dataset_version": "0.1.0-seed",
  "dataset_status": "preliminary_seed",
  "assumptions_used": [
    "ASM-001",
    "ASM-004",
    "ASM-007",
    "ASM-008",
    "ASM-009",
    "ASM-010"
  ],
  "inputs": {
    "facility_mw": 20.0,
    "current_utilization_pct": 55.0,
    "cooling_type": "air-cooled"
  },
  "outputs": {
    "stranded_capacity_pct": {
      "low": 19.5,
      "central": 28.8,
      "high": 37.5,
      "unit": "%"
    },
    "stranded_capacity_mw": {
      "low": 3.9,
      "central": 5.76,
      "high": 7.5,
      "unit": "MW"
    },
    "annual_financial_loss_usd": {
      "low": 4441984.95,
      "central": 8995759.49,
      "high": 15502743.75,
      "unit": "USD/year"
    },
    "recoverable_value_usd": {
      "low": 1776793.98,
      "central": 4947667.72,
      "high": 10851920.62,
      "unit": "USD/year"
    },
    "estimated_recovery_time_months": {
      "low": 1.49,
      "central": 3.91,
      "high": 11.06,
      "unit": "months"
    }
  },
  "kpis": {
    "usd_per_mw_lost": {
      "low": 1138970.5,
      "central": 1561763.8,
      "high": 2067032.5,
      "unit": "USD/MW-year"
    },
    "utilization_vs_benchmark_pct": {
      "current": 55.0,
      "benchmark_central": 78.0,
      "gap_pct": -23.0,
      "unit": "%"
    },
    "effective_vs_paid_capacity_mw": {
      "paid_mw": 20.0,
      "effective_central_mw": 14.24,
      "unit": "MW"
    }
  },
  "sensitivity": [
    {
      "rank": 1,
      "assumption_id": "ASM-004",
      "variable": "utilization_benchmark_air",
      "label": "Benchmark de Utilización (air-cooled)",
      "unit": "%",
      "low_input": 70.0,
      "central_input": 78.0,
      "high_input": 85.0,
      "low_output_usd": 6496937.41,
      "central_output_usd": 8995759.49,
      "high_output_usd": 11182228.81,
      "impact_usd_delta": 4685291.4,
      "explanation": "Modificar la utilización objetivo alcanzable altera directamente la brecha de capacidad varada estimada."
    },
    {
      "rank": 2,
      "assumption_id": "ASM-008",
      "variable": "annual_infra_cost_per_mw",
      "label": "Costo Anual de Infraestructura por MW",
      "unit": "USD/MW-year",
      "low_input": 850000.0,
      "central_input": 1150000.0,
      "high_input": 1450000.0,
      "low_output_usd": 7267759.49,
      "central_output_usd": 8995759.49,
      "high_output_usd": 10723759.49,
      "impact_usd_delta": 3456000.0,
      "explanation": "Variar el costo anualizado de infraestructura (CAPEX amortizado + OPEX/MW) impacta proporcionalmente la pérdida por MW varado."
    },
    {
      "rank": 3,
      "assumption_id": "ASM-007",
      "variable": "electricity_cost_kwh",
      "label": "Tarifa Eléctrica Industrial",
      "unit": "USD/kWh",
      "low_input": 0.065,
      "central_input": 0.085,
      "high_input": 0.115,
      "low_output_usd": 8437698.43,
      "central_output_usd": 8995759.49,
      "high_output_usd": 9832851.07,
      "impact_usd_delta": 1395152.64,
      "explanation": "Variar el costo de la electricidad (USD/kWh) modifica directamente el gasto energético desperdiciado por la potencia ociosa."
    },
    {
      "rank": 4,
      "assumption_id": "ASM-001",
      "variable": "pue_air_cooled",
      "label": "Eficiencia Térmica PUE (air-cooled)",
      "unit": "ratio",
      "low_input": 1.45,
      "central_input": 1.58,
      "high_input": 1.75,
      "low_output_usd": 8403364.75,
      "central_output_usd": 8995759.49,
      "high_output_usd": 9797011.75,
      "impact_usd_delta": 1393647.0,
      "explanation": "Un PUE mayor incrementa tanto el overhead térmico de capacidad varada como el consumo eléctrico asociado."
    }
  ],
  "warnings": []
}
```

### Errores Estándar

#### `413 Payload Too Large` (Body > 16 KB)
```json
{
  "error": {
    "code": "PAYLOAD_TOO_LARGE",
    "message": "Request body exceeds maximum allowed size.",
    "request_id": "550e8400-e29b-41d4-a716-446655440000"
  }
}
```

#### `422 Unprocessable Entity` (Error de validación de entrada)
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request payload. Verify input bounds and cooling_type enum.",
    "request_id": "550e8400-e29b-41d4-a716-446655440000",
    "details": [
      {
        "field": "body.facility_mw",
        "code": "greater_than",
        "message": "Input should be greater than 0"
      }
    ]
  }
}
```

#### `429 Too Many Requests` (Rate limit excedido)
```json
{
  "error": {
    "code": "RATE_LIMIT_EXCEEDED",
    "message": "Rate limit exceeded. Please retry later.",
    "request_id": "550e8400-e29b-41d4-a716-446655440000",
    "details": []
  }
}
```

#### `500 Internal Server Error`
```json
{
  "error": {
    "code": "INTERNAL_SERVER_ERROR",
    "message": "An unexpected internal error occurred.",
    "request_id": "550e8400-e29b-41d4-a716-446655440000"
  }
}
```
