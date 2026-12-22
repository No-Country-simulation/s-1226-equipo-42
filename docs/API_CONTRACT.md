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
  "dataset_version": "1.0.0",
  "dataset_status": "audited",
  "assumptions_loaded": 10
}
```

---

## 2. `GET /api/v1/assumptions`

Expone todos los supuestos públicos cargados en memoria desde `data/benchmarks.json` (`RF8`, `DA-03`) con caché HTTP condicional.

- **Headers de caché:** `ETag` determinista (`"<dataset_version>-<sha256_16>"`) y `Cache-Control: public, max-age=300`.
- **Revalidación (`If-None-Match`):** Si el cliente envía `If-None-Match` coincidente con el `ETag` vigente, el endpoint responde **`304 Not Modified`** sin body, conservando `ETag`, `Cache-Control: public, max-age=300`, `X-Request-ID` y headers defensivos.

### Respuesta `200 OK`

Ejemplo con el dataset `v1.0.0` (se muestra solo el primer supuesto; `notes`, `justification`, `limitations` y parte de `source` están recortados con `...`). El header `ETag` de esta versión es `"1.0.0-467d0e1be5bcd01c"`.

```json
{
  "metadata": {
    "dataset_version": "1.0.0",
    "model_version": "0.1.0",
    "status": "audited",
    "last_updated": "2026-12-17",
    "maintainer": "Cami — Data Science & Dominio (Equipo 42)",
    "notes": "...",
    "base_currency": "USD"
  },
  "assumptions": [
    {
      "id": "ASM-001",
      "variable": "pue_air_cooled",
      "cooling_type": "air-cooled",
      "low": 1.38,
      "central": 1.54,
      "high": 1.91,
      "unit": "ratio",
      "source": "Bajo: NVIDIA/Vertiv, paper ASME (caso 100 % aire, PUE 1,38). Central: Uptime Institute, Global Data Center Survey 2025 (...). Alto: LBNL, 2024 United States Data Center Energy Usage Report (LBNL-2001637), Figura 4.5 (p. 46) (...)",
      "year": 2025,
      "geography": "Global",
      "region": "Global / Estados Unidos",
      "confidence": "medium",
      "status": "audited",
      "justification": "...",
      "limitations": "...",
      "source_type": "external_source",
      "reference_period": "2023-2025"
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
  "dataset_version": "1.0.0",
  "dataset_status": "audited",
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
      "low": 13.8,
      "central": 22.9,
      "high": 34.1,
      "unit": "%"
    },
    "stranded_capacity_mw": {
      "low": 2.76,
      "central": 4.58,
      "high": 6.82,
      "unit": "MW"
    },
    "annual_financial_loss_usd": {
      "low": 6292979.15,
      "central": 13164662.23,
      "high": 27845754.61,
      "unit": "USD/year"
    },
    "recoverable_value_usd": {
      "low": 1887893.74,
      "central": 6582331.12,
      "high": 19492028.23,
      "unit": "USD/year"
    },
    "estimated_recovery_time_months": {
      "low": 5.91,
      "central": 14.01,
      "high": 40.45,
      "unit": "months"
    }
  },
  "kpis": {
    "usd_per_mw_lost": {
      "low": 2280064.91,
      "central": 2874380.4,
      "high": 4082955.22,
      "unit": "USD/MW-year"
    },
    "utilization_vs_benchmark_pct": {
      "current": 55.0,
      "benchmark_central": 72.5,
      "gap_pct": -17.5,
      "unit": "%"
    },
    "effective_vs_paid_capacity_mw": {
      "paid_mw": 20.0,
      "effective_central_mw": 15.42,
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
      "low_input": 65.0,
      "central_input": 72.5,
      "high_input": 80.0,
      "low_output_usd": 8853091.63,
      "central_output_usd": 13164662.23,
      "high_output_usd": 17476232.83,
      "impact_usd_delta": 8623141.2,
      "explanation": "Modificar la utilización objetivo alcanzable altera directamente la brecha de capacidad varada estimada."
    },
    {
      "rank": 2,
      "assumption_id": "ASM-008",
      "variable": "annual_infra_cost_per_mw",
      "label": "Costo Anual de Infraestructura por MW",
      "unit": "USD/MW-year",
      "low_input": 1920000.0,
      "central_input": 2355000.0,
      "high_input": 3300000.0,
      "low_output_usd": 11172362.23,
      "central_output_usd": 13164662.23,
      "high_output_usd": 17492762.23,
      "impact_usd_delta": 6320400.0,
      "explanation": "Variar el costo anualizado de infraestructura (CAPEX amortizado + OPEX/MW) impacta proporcionalmente la pérdida por MW varado."
    },
    {
      "rank": 3,
      "assumption_id": "ASM-001",
      "variable": "pue_air_cooled",
      "label": "Eficiencia Térmica PUE (air-cooled)",
      "unit": "ratio",
      "low_input": 1.38,
      "central_input": 1.54,
      "high_input": 1.91,
      "low_output_usd": 12014984.09,
      "central_output_usd": 13164662.23,
      "high_output_usd": 15955566.31,
      "impact_usd_delta": 3940582.22,
      "explanation": "Un PUE mayor incrementa tanto el overhead térmico de capacidad varada como el consumo eléctrico asociado."
    },
    {
      "rank": 4,
      "assumption_id": "ASM-007",
      "variable": "electricity_cost_kwh",
      "label": "Tarifa Eléctrica Industrial",
      "unit": "USD/kWh",
      "low_input": 0.0851,
      "central_input": 0.11,
      "high_input": 0.1337,
      "low_output_usd": 12626196.96,
      "central_output_usd": 13164662.23,
      "high_output_usd": 13677177.37,
      "impact_usd_delta": 1050980.4,
      "explanation": "Variar el costo de la electricidad (USD/kWh) modifica directamente el gasto energético desperdiciado por la potencia ociosa."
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
