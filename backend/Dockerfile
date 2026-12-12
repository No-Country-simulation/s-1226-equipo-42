# Multi-stage production Dockerfile (non-root, trusted-proxy, single-worker) — OCI / Cloud Run / Render
FROM python:3.12-slim AS builder

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /build

COPY backend/requirements.txt ./requirements.txt
RUN python -m venv /opt/venv \
    && /opt/venv/bin/pip install --upgrade pip \
    && /opt/venv/bin/pip install -r requirements.txt

FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH" \
    BENCHMARKS_PATH="/app/data/benchmarks.json" \
    RATE_LIMIT_PER_MINUTE="60" \
    RATE_LIMIT_ENABLED="true" \
    RATE_LIMIT_STORAGE_URI="memory://" \
    TRUSTED_PROXIES="127.0.0.1,::1" \
    FORWARDED_ALLOW_IPS="127.0.0.1" \
    LOG_LEVEL="INFO"

RUN groupadd --gid 10001 appgroup \
    && useradd --uid 10001 --gid appgroup --shell /usr/sbin/nologin --create-home appuser

WORKDIR /app

COPY --from=builder /opt/venv /opt/venv
COPY backend ./backend
COPY data/benchmarks.json ./data/benchmarks.json

RUN chown -R appuser:appgroup /app

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health', timeout=3)"

CMD ["sh", "-c", "exec uvicorn backend.api.main:app --host 0.0.0.0 --port 8000 --workers 1 --proxy-headers --forwarded-allow-ips \"$FORWARDED_ALLOW_IPS\" --no-access-log"]
