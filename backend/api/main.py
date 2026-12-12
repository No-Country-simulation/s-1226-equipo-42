"""FastAPI application composition root (DA-01, DA-03, EC-02, RNF10, trusted-proxy OCI)."""

from __future__ import annotations

import ipaddress
import logging
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from backend.api.config import ApiSettings, IPNetwork, load_settings
from backend.api.middleware import SecurityPrivacyASGIMiddleware
from backend.api.routes import build_v1_router
from backend.core.constants import MODEL_VERSION, NumericOverflowError
from backend.core.loader import BenchmarkRepository, JsonBenchmarkLoader

IPAddress = ipaddress.IPv4Address | ipaddress.IPv6Address


class _SilenceSlowApiFilter(logging.Filter):
    """Prevents SlowAPI from emitting client IP addresses in logs when 429 triggers (EC-02)."""

    def filter(self, record: logging.LogRecord) -> bool:
        return False


def _silence_slowapi_ip_logs() -> None:
    """Mute SlowAPI loggers so rate-limit triggers never write client IPs to application logs."""
    for logger_name in ("slowapi", "slowapi.extension"):
        slowapi_logger = logging.getLogger(logger_name)
        slowapi_logger.setLevel(logging.CRITICAL)
        slowapi_logger.propagate = False
        if not any(isinstance(f, _SilenceSlowApiFilter) for f in slowapi_logger.filters):
            slowapi_logger.addFilter(_SilenceSlowApiFilter())


def _parse_ip(raw: str) -> IPAddress | None:
    try:
        return ipaddress.ip_address(raw.strip())
    except ValueError:
        return None


def _is_trusted_proxy(ip: IPAddress, trusted_networks: tuple[IPNetwork, ...]) -> bool:
    return any(ip in network for network in trusted_networks)


def extract_client_ip(
    request: Request,
    trusted_networks: tuple[IPNetwork, ...] = (),
) -> str:
    """Extract client identity safely with trusted-proxy validation (anti-XFF spoofing).

    - Direct peer NOT in `trusted_networks`: ignores `X-Forwarded-For` completely and returns
      the direct peer address.
    - Direct peer IN `trusted_networks`: walks `X-Forwarded-For` right-to-left, skips any hop
      that is also a trusted proxy, and returns the first valid untrusted IP (fallback: peer).
    Used strictly in-memory for SlowAPI buckets; NEVER logged alongside operator inputs.
    """
    if request.client and request.client.host:
        peer_host = request.client.host
    else:
        peer_host = get_remote_address(request)
    peer_ip = _parse_ip(peer_host)

    if peer_ip is None or not _is_trusted_proxy(peer_ip, trusted_networks):
        return str(peer_ip) if peer_ip is not None else peer_host

    forwarded_for = request.headers.get("X-Forwarded-For", "")
    if forwarded_for:
        for raw_hop in reversed(forwarded_for.split(",")):
            hop_ip = _parse_ip(raw_hop)
            if hop_ip is None:
                continue
            if not _is_trusted_proxy(hop_ip, trusted_networks):
                return str(hop_ip)

    return str(peer_ip)


def _build_ip_key_func(trusted_networks: tuple[IPNetwork, ...]) -> Callable[[Request], str]:
    def _key_func(request: Request) -> str:
        return extract_client_ip(request, trusted_networks=trusted_networks)

    return _key_func


def _configure_logging(level_name: str) -> None:
    level = getattr(logging, level_name.upper(), logging.INFO)
    logging.basicConfig(level=level, format="%(message)s")
    _silence_slowapi_ip_logs()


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
    trusted_networks = cfg.parsed_trusted_proxy_networks()
    limiter = Limiter(
        key_func=_build_ip_key_func(trusted_networks),
        enabled=rl_enabled,
        storage_uri=cfg.rate_limit_storage_uri,
    )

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

    # Middleware order (LIFO): SecurityPrivacyASGIMiddleware INSIDE, CORSMiddleware OUTSIDE.
    # This guarantees that 500 responses generated by SecurityPrivacyASGIMiddleware flow out
    # through CORSMiddleware and retain Access-Control-Allow-Origin for allowed origins.
    application.add_middleware(SecurityPrivacyASGIMiddleware)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.parsed_cors_origins(),
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "X-Request-ID"],
    )

    @application.exception_handler(RequestValidationError)
    async def validation_exception_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        # Sanitized details: never echo back operator values, unknown keys, or stack traces (EC-02)
        details = []
        for err in exc.errors():
            loc = tuple(err.get("loc", ()))
            err_type = str(err.get("type", "validation_error"))
            if err_type == "extra_forbidden":
                sanitized_loc = (*loc[:-1], "unknown_field") if loc else ("unknown_field",)
                field = ".".join(str(part) for part in sanitized_loc)
                message = "Extra inputs are not permitted"
            else:
                field = ".".join(str(part) for part in loc)
                message = str(err.get("msg", "Invalid input value"))
            details.append({"field": field, "code": err_type, "message": message})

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

    @application.exception_handler(NumericOverflowError)
    async def numeric_overflow_exception_handler(
        request: Request, exc: NumericOverflowError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            content={
                "error": {
                    "code": "NUMERIC_OVERFLOW",
                    "message": "Input values exceed safe numerical computation bounds.",
                    "details": [],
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

    application.include_router(build_v1_router(limiter=limiter, rate_limit_rule=rate_limit_rule))
    return application


app = create_app()
