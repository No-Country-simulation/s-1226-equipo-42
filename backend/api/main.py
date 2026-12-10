"""FastAPI application composition root (DA-01, DA-03, EC-02, RNF10)."""

from __future__ import annotations

import json
import logging
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from backend.api.middleware import PrivacySafeLoggingMiddleware
from backend.api.routes import build_v1_router
from backend.core.engine import MODEL_VERSION
from backend.core.loader import (
    BenchmarkRepository,
    JsonBenchmarkLoader,
    default_benchmarks_path,
)

error_logger = logging.getLogger("stranded_capacity.error")


def _parse_bool_env(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _parse_cors_origins() -> list[str]:
    raw = os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
    origins = [origin.strip() for origin in raw.split(",") if origin.strip()]
    return origins or ["http://localhost:5173"]


def _resolve_benchmarks_path() -> Path:
    configured = os.getenv("BENCHMARKS_PATH")
    if configured:
        return Path(configured)
    return default_benchmarks_path()


def _configure_logging() -> None:
    level_name = os.getenv("LOG_LEVEL", "INFO").upper()
    level = getattr(logging, level_name, logging.INFO)
    logging.basicConfig(level=level, format="%(message)s")


def create_app(
    *,
    benchmark_repo: BenchmarkRepository | None = None,
    rate_limit_enabled: bool | None = None,
    rate_limit_per_minute: int | None = None,
) -> FastAPI:
    """Create and wire the stateless FastAPI application with injected dependencies."""
    _configure_logging()

    repo: BenchmarkRepository = benchmark_repo or JsonBenchmarkLoader(_resolve_benchmarks_path())
    rl_enabled = (
        rate_limit_enabled
        if rate_limit_enabled is not None
        else _parse_bool_env("RATE_LIMIT_ENABLED", True)
    )
    rl_per_min = (
        rate_limit_per_minute
        if rate_limit_per_minute is not None
        else int(os.getenv("RATE_LIMIT_PER_MINUTE", "60"))
    )
    rate_limit_rule = f"{rl_per_min}/minute"
    limiter = Limiter(key_func=get_remote_address, enabled=rl_enabled)

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        # Load and validate benchmarks.json once at startup into memory (DA-03)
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
        allow_origins=_parse_cors_origins(),
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "X-Request-ID"],
    )
    application.add_middleware(PrivacySafeLoggingMiddleware)

    @application.exception_handler(RequestValidationError)
    async def validation_exception_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        # Sanitized details: never echo back user input values or internal stack traces (EC-02)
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
        trace_id = getattr(request.state, "trace_id", "unknown")
        error_logger.error(
            json.dumps(
                {
                    "event": "unhandled_exception",
                    "trace_id": trace_id,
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
