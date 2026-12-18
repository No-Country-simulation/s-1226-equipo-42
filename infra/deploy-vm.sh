#!/usr/bin/env bash
# Deploy the latest commit of a branch on the VM (Option B: systemd + Caddy snap).
#
# Usage:
#   ./infra/deploy-vm.sh [branch]
#   PUBLIC_URL=https://your-backend ./infra/deploy-vm.sh
#
# Optional env vars:
#   REPO             repo path (default: parent of this script)
#   FASTAPI_SERVICE  systemd unit name (default: fastapi)
#   HEALTH_URL       local health URL (default: http://127.0.0.1:8000/health)
#   PUBLIC_URL       public base URL to verify through Caddy (optional)
#   HEALTH_ATTEMPTS  health-check attempts before giving up (default: 15)
#   HEALTH_DELAY     seconds between health-check attempts (default: 2)
set -euo pipefail

export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"

REPO="${REPO:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
BRANCH="${1:-dev}"
SERVICE="${FASTAPI_SERVICE:-fastapi}"
VENV="${REPO}/.venv"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:8000/health}"
PUBLIC_URL="${PUBLIC_URL:-}"
HEALTH_ATTEMPTS="${HEALTH_ATTEMPTS:-15}"
HEALTH_DELAY="${HEALTH_DELAY:-2}"

# Poll instead of a fixed sleep: uvicorn startup on this VM takes 1-3s, and a
# single curl fails instantly on connection-refused before the socket binds.
wait_for_health() {
    local url="$1"
    local attempt
    for attempt in $(seq 1 "$HEALTH_ATTEMPTS"); do
        if curl -fsS --max-time 5 "$url" >/dev/null 2>&1; then
            return 0
        fi
        if [ "$attempt" -lt "$HEALTH_ATTEMPTS" ]; then
            sleep "$HEALTH_DELAY"
        fi
    done
    return 1
}

cd "$REPO"

if [ ! -x "$VENV/bin/uvicorn" ]; then
    echo "ERROR: no se encontró $VENV/bin/uvicorn. Crear el venv con Python 3.12 (ver docs/DEPLOYMENT.md §4.1)." >&2
    exit 1
fi

echo "==> 1/5 Pull de $BRANCH"
BEFORE=$(git rev-parse HEAD)
git fetch origin
git checkout "$BRANCH"
git pull --ff-only origin "$BRANCH"
AFTER=$(git rev-parse HEAD)

if [ "$BEFORE" = "$AFTER" ]; then
    echo "    Sin cambios nuevos ($AFTER). Nada que desplegar."
    exit 0
fi
echo "    $BEFORE -> $AFTER"

echo "==> 2/5 Dependencias"
if git diff --quiet "$BEFORE" "$AFTER" -- backend/requirements.txt; then
    echo "    requirements.txt sin cambios"
else
    echo "    requirements.txt cambió; instalando con uv..."
    if ! command -v uv >/dev/null 2>&1; then
        echo "ERROR: uv no está en PATH. Instalar uv o ejecutar manualmente 'uv pip install -r backend/requirements.txt'." >&2
        exit 1
    fi
    uv pip install --python "$VENV/bin/python" -r backend/requirements.txt
fi

echo "==> 3/5 Reiniciando $SERVICE"
sudo systemctl restart "$SERVICE"

echo "==> 4/5 Verificando servicio y salud local"
if ! systemctl is-active --quiet "$SERVICE"; then
    echo "ERROR: $SERVICE no está activo. Últimos logs:" >&2
    sudo journalctl -u "$SERVICE" -n 30 --no-pager >&2
    exit 1
fi
if ! wait_for_health "$HEALTH_URL"; then
    echo "ERROR: $HEALTH_URL no responde tras $HEALTH_ATTEMPTS intentos. Últimos logs:" >&2
    sudo journalctl -u "$SERVICE" -n 30 --no-pager >&2
    exit 1
fi

if [ -n "$PUBLIC_URL" ]; then
    echo "==> 5/5 Verificando vía Caddy ($PUBLIC_URL)"
    if ! wait_for_health "${PUBLIC_URL%/}/health"; then
        echo "ERROR: ${PUBLIC_URL%/}/health no responde tras $HEALTH_ATTEMPTS intentos. Revisar Caddy: sudo journalctl -u snap.caddy.server.service -n 30 --no-pager" >&2
        exit 1
    fi
fi

echo "==> Deploy OK: $(git rev-parse --short HEAD) ($(git branch --show-current))"
PID=$(pgrep -f 'uvicorn backend.api.main' | head -n1 || true)
if [ -n "$PID" ]; then
    ps -o pid,lstart,cmd -p "$PID" --no-headers
fi
