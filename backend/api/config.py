"""Typed environment configuration for the FastAPI service (OCI production ready)."""

from __future__ import annotations

import ipaddress
import json
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from backend.core.loader import default_benchmarks_path

LogLevel = Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"]
IPNetwork = ipaddress.IPv4Network | ipaddress.IPv6Network


class ApiSettings(BaseSettings):
    """Validated runtime settings loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_prefix="",
        case_sensitive=False,
        extra="ignore",
        frozen=True,
    )

    cors_origins: str = Field(
        default="http://localhost:5173,http://127.0.0.1:5173",
        description="Comma-separated list of allowed CORS origins.",
    )
    rate_limit_per_minute: int = Field(
        default=120,
        ge=1,
        le=10000,
        description=(
            "Maximum requests per minute per client on POST /api/v1/estimate "
            "(calibrated to 120/min for interactive slider UX and Demo Day)."
        ),
    )
    rate_limit_enabled: bool = Field(
        default=True,
        description="Enable or disable SlowAPI rate limiting (false in isolated test runs).",
    )
    rate_limit_storage_uri: str = Field(
        default="memory://",
        min_length=1,
        description=(
            "SlowAPI storage backend URI. Defaults to 'memory://' for single-worker OCI "
            "deployment; configure e.g. 'redis://host:6379/0' when scaling beyond --workers 1."
        ),
    )
    trusted_proxies: tuple[str, ...] | str = Field(
        default=("127.0.0.1", "::1"),
        description=(
            "Single source of truth for trusted reverse-proxy IPs or CIDRs allowed to "
            "supply X-Forwarded-For (comma-separated in TRUSTED_PROXIES env var)."
        ),
    )
    docs_enabled: bool = Field(
        default=True,
        description="Expose interactive OpenAPI docs (/docs, /redoc, /openapi.json).",
    )
    max_request_body_bytes: int = Field(
        default=16_384,
        ge=1024,
        description="Maximum allowed HTTP request body size in bytes (default 16 KB).",
    )
    benchmarks_path: Path | None = Field(
        default=None,
        description="Optional override path to benchmarks.json.",
    )
    log_level: LogLevel = Field(
        default="INFO",
        description="Standard Python logging level.",
    )

    @field_validator("log_level", mode="before")
    @classmethod
    def normalize_log_level(cls, value: object) -> str:
        if isinstance(value, str):
            return value.strip().upper()
        return str(value)

    @field_validator("benchmarks_path", mode="before")
    @classmethod
    def empty_path_to_none(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @field_validator("trusted_proxies", mode="before")
    @classmethod
    def parse_trusted_proxies(cls, value: object) -> tuple[str, ...]:
        items: list[str]
        if isinstance(value, str):
            stripped = value.strip()
            if not stripped:
                return ()
            if stripped.startswith("["):
                parsed = json.loads(stripped)
                if not isinstance(parsed, list):
                    raise ValueError(
                        "TRUSTED_PROXIES JSON value must be a list of IP/CIDR strings."
                    )
                items = [str(entry).strip() for entry in parsed if str(entry).strip()]
            else:
                items = [part.strip() for part in stripped.split(",") if part.strip()]
        elif isinstance(value, list | tuple | set):
            items = [str(entry).strip() for entry in value if str(entry).strip()]
        else:
            raise ValueError("TRUSTED_PROXIES must be a comma-separated string or sequence.")

        normalized: list[str] = []
        for entry in items:
            # Validate IP or CIDR early at startup (fail-fast)
            ipaddress.ip_network(entry, strict=False)
            normalized.append(entry)
        return tuple(normalized)

    def parsed_trusted_proxy_networks(self) -> tuple[IPNetwork, ...]:
        """Return parsed ip_network objects for every configured trusted proxy."""
        return tuple(ipaddress.ip_network(entry, strict=False) for entry in self.trusted_proxies)

    def parsed_cors_origins(self) -> list[str]:
        """Parse comma-separated CORS origins safely, rejecting malformed entries."""
        origins: list[str] = []
        for raw in self.cors_origins.split(","):
            candidate = raw.strip().rstrip("/")
            if not candidate:
                continue
            if candidate == "*" or candidate.startswith(("http://", "https://")):
                origins.append(candidate)
            else:
                raise ValueError(
                    f"Invalid CORS origin '{candidate}': must start with http://, https://, or *"
                )
        return origins or ["http://localhost:5173"]

    def resolved_benchmarks_path(self) -> Path:
        """Resolve configured benchmarks path or fall back to repository default."""
        if self.benchmarks_path is not None:
            return self.benchmarks_path
        return default_benchmarks_path()


def load_settings() -> ApiSettings:
    """Instantiate fresh validated settings from current process environment."""
    return ApiSettings()
