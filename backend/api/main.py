"""FastAPI application composition root (DA-01, DA-03, EC-02, RNF10, OCI proxy-aware)."""

from __future__ import annotations

import ipaddress
import json
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from backend.api.config import ApiSettings, load_settings
from backend.api.middleware import PrivacySafeLoggingMiddleware
from backend.api.routes import build_v1_router
from backend.core.constants import MODEL_VERSION
from backend.core.loader import BenchmarkRepository, JsonBenchmarkLoader

error_logger = logging.getLogger("stranded_capacity.error")


def extract_client_ip(request: Request) -> str:
    """Extract real client IP behind reverse proxies (Caddy/NGINX on OCI).

    Reads the first valid IP from `X-Forwarded-For` and falls back to `get_remote_address`.
    Used strictly in-memory for rate-limiting buckets; NEVER logged with operator inputs.
    """
    forwarded_for = request.headers.get("X-Forwarded-For")
    if forwarded_for:
        first_hop = forwarded_for.split(",", 1)[0].strip()
        try:
            return str(ipaddress.ip_address(first_hop))
        except ValueError:
            pass
    return get_remote_address(request)


def _configure_logging(level_name: str) -> None:
    level = getattr(logging, level_name.upper(), logging.INFO)
    logging.basicConfig(level=level, format="%(message)s")


def create_app(
    *,
    settings: ApiSettings | None = None,
    benchmark_repo: BenchmarkRepository | None = None,
    rate_limit_enabled: bool | None = None,
    rate_limit_per_minute: int | None = None,
) -> FastAPI:
    """Create and wire the stateless FastAPI application with injected dependencies."""
    cfg = settings or load_settings()
    _configure_logging(cfg.log_level)

    repo: BenchmarkRepository = benchmark_repo or JsonBenchmarkLoader(
        cfg.resolved_benchmarks_path()
    )
    rl_enabled = (
        rate_limit_enabled if rate_limit_enabled is not None else cfg.rate_limit_enabled
    )
    rl_per_min = (
        rate_limit_per_minute
        if rate_limit_per_minute is not None
        else cfg.rate_limit_per_minute
    )
    rate_limit_rule = f"{rl_per_min}/minute"
    limiter = Limiter(key_func=extract_client_ip, enabled=rl_enabled)

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        # Load and validate benchmarks.json once at startup into immutable memory (DA-03)
        application.state.benchmarks = repo.load()
        yield

    application = FastAPI(
        title="Stranded Capacity Estimator API",
        description=(
            "Stateless quantitative API for estimating data center stranded capacity, "
            "financial impact, and OAT sensitivity using auditable public benchmarks."
        ),
        version=MODEL_VERSION,
        lifespan=lifespan,
    )

    application.state.limiter = limiter

    application.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.parsed_cors_origins(),
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "X-Request-ID"],
    )
    application.add_middleware(PrivacySafeLoggingMiddleware)

    @application.exception_handler(RequestValidationError)
    async def validation_exception_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        # Sanitized details: never echo back user input values, paths, or stack traces (EC-02)
        details = [
            {
                "field": ".".join(str(part) for part in err.get("loc", ())),
                "code": str(err.get("type", "validation_error")),
                "message": str(err.get("msg", "Invalid input value")),
            }
            for err in exc.errors()
        ]
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            content={
                "error": {
                    "code": "VALIDATION_ERROR",
                    "message": (
                        "Invalid request payload. Verify input bounds and cooling_type enum."
                    ),
                    "details": details,
                }
            },
        )

    @application.exception_handler(RateLimitExceeded)
    async def rate_limit_exception_handler(
        request: Request, exc: RateLimitExceeded
    ) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            content={
                "error": {
                    "code": "RATE_LIMIT_EXCEEDED",
                    "message": "Rate limit exceeded. Please retry later.",
                    "details": [],
                }
            },
        )

    @application.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        request_id = getattr(request.state, "request_id", "unknown")
        error_logger.error(
            json.dumps(
                {
                    "event": "unhandled_exception",
                    "request_id": request_id,
                    "method": request.method,
                    "path": request.url.path,
                    "error_type": type(exc).__name__,
                },
                ensure_ascii=True,
            )
        )
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={
                "error": {
                    "code": "INTERNAL_ERROR",
                    "message": "An unexpected internal error occurred.",
                    "details": [],
                }
            },
        )

    application.include_router(build_v1_router(limiter=limiter, rate_limit_rule=rate_limit_rule))
    return application


app = create_app()
