# Guía de despliegue en producción (OCI / VM)

Guía reproducible para desplegar **Stranded Capacity Calculator** (backend FastAPI + frontend Vite/React + `data/benchmarks.json`) sin errores de proxy, CORS, mixed-content ni rutas de datos.

Hay dos topologías soportadas. Elegí **una**:

| | Opción A — Docker + NGINX (referencia OCI) | Opción B — systemd + Caddy (VM actual) |
| :--- | :--- | :--- |
| Backend | Contenedor `backend/Dockerfile` | `uv venv` + `systemd` (`fastapi.service`) |
| Proxy / TLS | NGINX `:80` (TLS en `:443` con NGINX/Caddy/OCI LB) | Caddy `:443` (TLS automático) |
| Upstream | `backend:8000` en red privada Docker | `127.0.0.1:8000` (loopback) |
| `TRUSTED_PROXIES` | `172.30.0.20` (IP estática de NGINX) | `127.0.0.1,::1` |
| Actualización | `git pull` + `docker compose ... up -d --build` | `git pull` + `uv pip install` + `systemctl restart fastapi` |

> **Importante:** no mezcles ambas en la misma VM/puerto. El backend nunca debe quedar publicado directo a internet; solo el proxy expone `80/443`.
>
> Trabajar siempre sobre `dev` o una rama desde `dev`. **Nunca** commitear directo a `main`; los cambios llegan por PR.

---

## 1. Mapa de puertos y rutas

```text
Internet
  │  HTTPS :443 (TLS)
  ▼
Proxy (NGINX o Caddy)
  │  HTTP :8000 (red privada / loopback)
  ▼
FastAPI (Uvicorn, 1 worker, --no-proxy-headers --no-access-log)
  ├─ GET  /health                -> 200 (mismo payload que /api/v1/health)
  ├─ GET  /api/v1/health         -> 200 status + model_version + dataset_version + assumptions_loaded
  ├─ GET  /api/v1/assumptions    -> 200 + ETag / 304 Not Modified con If-None-Match
  ├─ POST /api/v1/estimate       -> 200 / 413 (>16 KB) / 422 / 429
  └─ OPTIONS /api/v1/estimate    -> 200 CORS preflight (headers defensivos + X-Request-ID)
```

- En **Docker/OCI**: backend escucha en `0.0.0.0:8000` dentro del contenedor, pero **no se publica** en el host; NGINX lo alcanza por la red privada `172.30.0.0/24`. El backend se ve como `172.30.0.10:8000` y NGINX como `172.30.0.20:80` (`443` lo agrega el terminador TLS).
- El proxy **no debe reescribir el path**: `/health` y `/api/v1/*` se reenvían tal cual (evita `/api/v1/api/v1`).
- `data/benchmarks.json`: en Docker se copia a `/app/data/benchmarks.json` (legible por el usuario no-root `appuser`); `BENCHMARKS_PATH` debe apuntar ahí. En systemd usar `data/benchmarks.json` (relativo a la raíz del repo) o dejar `BENCHMARKS_PATH` vacío.

---

## 2. Variables de entorno

Plantilla única: **`.env.production.example`** (raíz). Copiarla a `.env.production` (ignorada por git) o volcarla en `/etc/fastapi/fastapi.env` para systemd.

| Variable | Valor de producción | Notas |
| :--- | :--- | :--- |
| `CORS_ORIGINS` | `https://<tu-frontend>` (coma-separado) | Origen(es) exactos, **sin slash final**, con esquema `https://`. Debe incluir el dominio público del frontend. |
| `RATE_LIMIT_ENABLED` | `true` | Activo detrás del proxy. |
| `RATE_LIMIT_PER_MINUTE` | `120` | Calibrado para slider con debounce 250–300 ms. |
| `RATE_LIMIT_STORAGE_URI` | `memory://` | Un solo worker/instancia; usar Redis si se escala. |
| `TRUSTED_PROXIES` | `172.30.0.20` (Docker) / `127.0.0.1,::1` (systemd+Caddy) | Única fuente de verdad para confiar en `X-Forwarded-For`. |
| `DOCS_ENABLED` | `false` | Oculta `/docs`, `/redoc` y `/openapi.json` (404). |
| `MAX_REQUEST_BODY_BYTES` | `16384` | Guard ASGI de 16 KB → `413 PAYLOAD_TOO_LARGE`. |
| `BENCHMARKS_PATH` | `/app/data/benchmarks.json` (Docker) / `data/benchmarks.json` (VM) | Ruta al dataset. |
| `LOG_LEVEL` | `INFO` | Logs JSON sin payloads ni IPs. |

**Reglas clave:**
- La app lee `os.getenv(...)`; **no carga `.env` automáticamente**. En systemd usar `EnvironmentFile=`; en Docker `env_file:` del compose; en local `uvicorn --env-file ...`.
- Uvicorn debe correr con `--no-proxy-headers`; **no** configurar `FORWARDED_ALLOW_IPS`.
- `TRUSTED_PROXIES` debe ser la IP/CIDR del proxy (no rangos públicos). Si el proxy corre en el host y llega al contenedor por el puerto publicado, usar la IP del bridge de Docker (p. ej. `172.17.0.1`); si es un contenedor NGINX en red privada, su IP (p. ej. `172.30.0.20`).

---

## 3. Opción A — Docker + NGINX (referencia OCI)

Archivos: `docker-compose.oci.yml`, `nginx/nginx.conf`, `backend/Dockerfile`, `.env.production.example`.

### 3.1 Primera puesta en marcha
```bash
cp .env.production.example .env.production
# Editar .env.production:
#   CORS_ORIGINS=https://<tu-frontend>
#   TRUSTED_PROXIES=172.30.0.20   (coincide con la IP fija de NGINX en el compose)

docker compose -f docker-compose.oci.yml up -d --build --wait
```

- El compose carga **todas** las variables desde `.env.production`; no hay valores hardcodeados en el YAML.
- `depends_on: condition: service_healthy` espera el `HEALTHCHECK` del Dockerfile.
- NGINX publica `:80`. Para evitar mixed-content, terminá TLS en `:443` (NGINX con certificados, Caddy delante o OCI Load Balancer) y apuntá el frontend a `https://<tu-backend>`.
- `nginx/nginx.conf` ya incluye `proxy_http_version 1.1`, `Host`, `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`, `access_log off` y no reescribe URIs. No habilitar `proxy_cache` ni reescribir `ETag` (el `304` debe pasar intacto).
- `client_max_body_size 1m` se deja **por encima** del guard ASGI de 16 KB a propósito: así los cuerpos >16 KB llegan a FastAPI y reciben el `413` JSON del contrato (con CORS y `X-Request-ID`) en lugar de un HTML de NGINX.

### 3.2 Verificación
```bash
docker compose -f docker-compose.oci.yml ps
curl -i http://127.0.0.1/health
curl -i http://127.0.0.1/api/v1/health
curl -sS -D - -o /dev/null http://127.0.0.1/api/v1/assumptions   # guardar ETag
curl -i -H 'If-None-Match: "<ETAG>"' http://127.0.0.1/api/v1/assumptions   # 304
curl -i -X OPTIONS http://127.0.0.1/api/v1/estimate \
  -H 'Origin: https://<tu-frontend>' -H 'Access-Control-Request-Method: POST'
```
Con TLS configurado, repetir contra `https://<tu-backend>`.

### 3.3 Actualización
```bash
git pull
docker compose -f docker-compose.oci.yml up -d --build --wait
```
Si cambia `data/benchmarks.json` o el `Dockerfile`, el rebuild incorpora el nuevo archivo en `/app/data/benchmarks.json`. No hace falta reiniciar NGINX si solo cambió el backend; sí reutilizar el mismo `TRUSTED_PROXIES`.

---

## 4. Opción B — systemd + Caddy (VM actual)

Requisitos: Python 3.12 vía `uv`, repo clonado en `~/s-1226-equipo-42`, Caddy con TLS automático.

### 4.1 Entorno y dependencias
```bash
cd ~/s-1226-equipo-42
uv venv --python 3.12
source .venv/bin/activate
uv pip install -r backend/requirements.txt
```
> `uv venv` no incluye `pip`: usar siempre `uv pip install -r ...` (no `pip install`).

### 4.2 Variables de entorno (systemd)
Crear `/etc/fastapi/fastapi.env` (permisos `644`, sin `export`, sin comillas):
```ini
CORS_ORIGINS=https://<tu-frontend>
RATE_LIMIT_ENABLED=true
RATE_LIMIT_PER_MINUTE=120
RATE_LIMIT_STORAGE_URI=memory://
TRUSTED_PROXIES=127.0.0.1,::1
DOCS_ENABLED=false
MAX_REQUEST_BODY_BYTES=16384
BENCHMARKS_PATH=data/benchmarks.json
LOG_LEVEL=INFO
```

### 4.3 Servicio `/etc/systemd/system/fastapi.service`
```ini
[Unit]
Description=Stranded Capacity FastAPI Backend
After=network.target

[Service]
User=ubuntu
Group=ubuntu
WorkingDirectory=/home/ubuntu/s-1226-equipo-42
EnvironmentFile=/etc/fastapi/fastapi.env
ExecStart=/home/ubuntu/s-1226-equipo-42/.venv/bin/uvicorn backend.api.main:app --host 127.0.0.1 --port 8000 --workers 1 --no-proxy-headers --no-access-log
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now fastapi
```
- **No** usar `--reload` en producción.
- El backend escucha solo en `127.0.0.1:8000` (no abrir el 8000 en OCI/firewall).

### 4.4 Caddy (HTTPS → backend)
Caddy escucha en `:80/:443` con TLS automático y hace `reverse_proxy 127.0.0.1:8000` para `<tu-dominio-backend>`. Verificar que Caddy quede habilitado al reiniciar (`systemctl is-enabled snap.caddy.server.service` o el nombre del servicio instalado) y que el firewall permita solo `80/443`.

### 4.5 Actualización de código
```bash
cd ~/s-1226-equipo-42
git fetch origin
git checkout dev
git pull --ff-only origin dev
source .venv/bin/activate
uv pip install -r backend/requirements.txt   # necesario si cambió requirements.txt
sudo systemctl restart fastapi
curl -fsS http://127.0.0.1:8000/health
```
Caddy no se reinicia si solo cambia el backend. Si cambia el Caddyfile, recargar Caddy y verificar `ss -tlnp | grep -E ':80|:443'`.

---

## 5. Frontend (Vite/React)

- La variable real es **`VITE_API_URL`** (definida en `frontend/src/services/apiClient.ts`), no `VITE_API_BASE_URL`.
- En build de producción, copiar `frontend/.env.production.example` a `frontend/.env.production` (o configurar la variable en el panel de Render/Vercel):
  ```env
  VITE_API_URL=https://<tu-backend>
  ```
  Debe ser **HTTPS** (sin slash final) para evitar mixed-content si el frontend se sirve por HTTPS.
- Agregar el origen exacto del frontend (p. ej. `https://<tu-frontend>`) a `CORS_ORIGINS` del backend. Si en cambio el proxy sirve frontend y API bajo el mismo dominio (`/api` → backend), no hay CORS entre ambos.
- Build y publicación:
  ```bash
  cd frontend
  npm ci
  npm run build
  # publicar dist/ en Vercel, Render o file_server de NGINX/Caddy
  ```

---

## 6. Verificación y evidencia (Trello / PR)

Con el backend arriba (local o dominio público):
```bash
# 1) Health
curl -i https://<tu-backend>/health
curl -i https://<tu-backend>/api/v1/health

# 2) ETag / 304
ETAG=$(curl -sS -D - -o /dev/null https://<tu-backend>/api/v1/assumptions \
  | awk -F': ' 'tolower($1)=="etag"{print $2}' | tr -d '\r')
curl -sS -o /dev/null -w "If-None-Match -> HTTP %{http_code}\n" \
  -H "If-None-Match: $ETAG" https://<tu-backend>/api/v1/assumptions

# 3) Estimate 200 y 422
curl -sS -o /dev/null -w "valido -> HTTP %{http_code}\n" -X POST https://<tu-backend>/api/v1/estimate \
  -H 'Content-Type: application/json' \
  -d '{"facility_mw":20,"current_utilization_pct":35,"cooling_type":"air-cooled"}'
curl -sS -o /dev/null -w "facility_mw=1500000 -> HTTP %{http_code}\n" -X POST https://<tu-backend>/api/v1/estimate \
  -H 'Content-Type: application/json' \
  -d '{"facility_mw":1500000,"current_utilization_pct":55,"cooling_type":"air-cooled"}'

# 4) CORS preflight
curl -i -X OPTIONS https://<tu-backend>/api/v1/estimate \
  -H 'Origin: https://<tu-frontend>' -H 'Access-Control-Request-Method: POST'
```
Resultados esperados: `health` 200 con `"dataset_version":"0.1.0-seed"` (en `dev`) y `assumptions_loaded: 10`; `assumptions` 200 con ETag y luego 304; estimate 200/422 con `request_id` igual a `X-Request-ID`; `OPTIONS` 200 con `Access-Control-Allow-Origin: https://<tu-frontend>`; `/docs` 404 con `DOCS_ENABLED=false`; logs de FastAPI sin payloads ni IPs.

Comando completo para generar un archivo Markdown listo para pegar en la tarjeta de Trello:
```bash
{
  echo "## Evidencia deploy OCI — $(date -u +%FT%TZ)"
  echo "- Commit: $(git -C ~/s-1226-equipo-42 rev-parse --short HEAD) ($(git -C ~/s-1226-equipo-42 branch --show-current))"
  echo "- Backend: https://<tu-backend>"
  echo; echo '### GET /health'; curl -sS -i https://<tu-backend>/health
  echo; echo '### ETag / 304'
  ETAG=$(curl -sS -D - -o /dev/null https://<tu-backend>/api/v1/assumptions | awk -F': ' 'tolower($1)=="etag"{print $2}' | tr -d '\r')
  echo "ETag: $ETAG"
  curl -sS -o /dev/null -w "If-None-Match -> HTTP %{http_code}\n" -H "If-None-Match: $ETAG" https://<tu-backend>/api/v1/assumptions
  echo; echo '### Estimate 200 / 422'
  curl -sS -o /dev/null -w "valido -> HTTP %{http_code}\n" -X POST https://<tu-backend>/api/v1/estimate -H 'Content-Type: application/json' -d '{"facility_mw":20,"current_utilization_pct":35,"cooling_type":"air-cooled"}'
  curl -sS -o /dev/null -w "facility_mw=1500000 -> HTTP %{http_code}\n" -X POST https://<tu-backend>/api/v1/estimate -H 'Content-Type: application/json' -d '{"facility_mw":1500000,"current_utilization_pct":55,"cooling_type":"air-cooled"}'
  echo; echo '### OPTIONS CORS'
  curl -sS -i -X OPTIONS https://<tu-backend>/api/v1/estimate -H 'Origin: https://<tu-frontend>' -H 'Access-Control-Request-Method: POST' | sed -n '1,15p'
  echo; echo '### Logs backend'; sudo journalctl -u fastapi -n 15 --no-pager
} | tee ~/evidencia-deploy-$(date +%F).md
```

---

## 7. Problemas comunes

| Síntoma | Causa probable | Solución |
| :--- | :--- | :--- |
| `502 Bad Gateway` en el proxy | Upstream/puerto incorrecto o backend caído | Verificar `systemctl status fastapi` o `docker compose ps`; upstream `127.0.0.1:8000` / `backend:8000`. |
| CORS bloqueado en el navegador | `CORS_ORIGINS` no coincide exacto | Usar origen exacto con `https://`, sin `/` final; agregar el dominio del frontend separado por coma. |
| `429` en todas las requests | Proxy no confiable o `TRUSTED_PROXIES` mal | Ajustar `TRUSTED_PROXIES` a la IP/CIDR real del proxy; Uvicorn con `--no-proxy-headers`. |
| `413` HTML de NGINX en vez de JSON | `client_max_body_size` ≤ 16 KB | Mantener `1m` (por encima del guard ASGI) para que el `413` JSON lo emita FastAPI. |
| Frontend bloquea la llamada (mixed content) | `VITE_API_URL` en `http://` desde frontend HTTPS | Usar `https://<tu-backend>` y rebuild del frontend. |
| `/health` muestra `0.2.0-candidates` | Se desplegó `main`/dataset viejo | Desplegar `dev` (dataset `0.1.0-seed`) o esperar la promoción alineada. |
| Cambios no aparecen tras `git pull` | Proceso viejo en memoria | `systemctl restart fastapi` (systemd) o `docker compose ... up -d --build` (Docker). |
| `pip` intenta usar Python del sistema | `.venv` creado con `uv` no trae `pip` | Usar `uv pip install -r backend/requirements.txt`. |

---

## 8. Checklist de seguridad

- [ ] Backend solo accesible vía proxy (`127.0.0.1:8000` o red privada Docker; nunca `0.0.0.0:8000` público).
- [ ] TLS/HTTPS activo en `:443`; puertos públicos solo `80/443`.
- [ ] `DOCS_ENABLED=false`, `TRUSTED_PROXIES` acotado, `MAX_REQUEST_BODY_BYTES=16384`.
- [ ] `CORS_ORIGINS` con dominios exactos del frontend (sin `*`).
- [ ] `.env.production` / `.env` reales fuera de git y con permisos restringidos.
- [ ] Uvicorn con `--workers 1 --no-proxy-headers --no-access-log` y sin `--reload`.
- [ ] `systemctl is-enabled fastapi` y el servicio de Caddy/NGINX `enabled`.
- [ ] CI + E2E del repo en verde antes de mergear (PR a `dev`).
