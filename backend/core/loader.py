"""Decoupled benchmark repository protocol and JSON loader (DA-03, ARCH-DIP-001)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Protocol

from pydantic import ValidationError

from backend.core.schemas import BenchmarkDataset


class BenchmarkLoadError(RuntimeError):
    """Raised when benchmark data cannot be read, parsed, or validated."""


class BenchmarkRepository(Protocol):
    """Domain port for loading and serving validated benchmark datasets (ARCH-DIP-001)."""

    def load(self) -> BenchmarkDataset:
        """Load and validate the benchmark dataset."""
        ...


class JsonBenchmarkLoader:
    """Concrete file adapter that loads and caches benchmarks.json once in memory."""

    def __init__(self, file_path: Path) -> None:
        self._file_path = Path(file_path)
        self._cached: BenchmarkDataset | None = None

    @property
    def file_path(self) -> Path:
        return self._file_path

    def load(self) -> BenchmarkDataset:
        """Load, validate with Pydantic v2, and cache the dataset in memory."""
        if self._cached is not None:
            return self._cached

        if not self._file_path.exists():
            raise BenchmarkLoadError(f"Benchmark file not found: {self._file_path.name}")

        try:
            with self._file_path.open("r", encoding="utf-8") as handle:
                raw_data = json.load(handle)
        except json.JSONDecodeError as exc:
            raise BenchmarkLoadError("Benchmark JSON file is malformed.") from exc
        except OSError as exc:
            raise BenchmarkLoadError("Unable to read benchmark JSON file.") from exc

        try:
            dataset = BenchmarkDataset.model_validate(raw_data)
        except ValidationError as exc:
            raise BenchmarkLoadError(
                f"Benchmark dataset validation failed ({exc.error_count()} errors)."
            ) from exc

        self._cached = dataset
        return dataset

    def reload(self) -> BenchmarkDataset:
        """Clear cache and re-read from disk (explicitly triggered only when required)."""
        self._cached = None
        return self.load()


def default_benchmarks_path() -> Path:
    """Resolve the repository's default data/benchmarks.json path using pathlib."""
    repo_root = Path(__file__).resolve().parents[2]
    return repo_root / "data" / "benchmarks.json"
