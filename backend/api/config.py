"""Typed environment configuration for the FastAPI service (OCI production ready)."""

from __future__ import annotations

from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from backend.core.loader import default_benchmarks_path

LogLevel = Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"]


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
        default=60,
        ge=1,
        le=10000,
        description="Maximum requests per minute per client on POST /api/v1/estimate.",
    )
    rate_limit_enabled: bool = Field(
        default=True,
        description="Enable or disable SlowAPI rate limiting (false in isolated test runs).",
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
