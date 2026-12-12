"""API v1 route definitions following RF10 contract."""

from fastapi import APIRouter, Request
from slowapi import Limiter

from backend.core.constants import MODEL_VERSION
from backend.core.engine import run_full_estimate
from backend.core.schemas import (
    BenchmarkDataset,
    EstimateInput,
    EstimateOutput,
    HealthResponse,
)


def _get_dataset(request: Request) -> BenchmarkDataset:
    """Retrieve the in-memory validated benchmark dataset loaded at app startup (DA-03)."""
    dataset: BenchmarkDataset = request.app.state.benchmarks
    return dataset


def build_v1_router(limiter: Limiter, rate_limit_rule: str) -> APIRouter:
    """Construct the /api/v1 router bound to an isolated SlowAPI Limiter instance."""
    router = APIRouter(prefix="/api/v1", tags=["v1"])

    @router.get("/health", response_model=HealthResponse, summary="Service health check")
    async def health(request: Request) -> HealthResponse:
        dataset = _get_dataset(request)
        return HealthResponse(
            status="ok",
            model_version=MODEL_VERSION,
            dataset_version=dataset.metadata.dataset_version,
            assumptions_loaded=len(dataset.assumptions),
        )

    @router.get(
        "/assumptions",
        response_model=BenchmarkDataset,
        summary="List auditable benchmark assumptions (RF8)",
    )
    async def assumptions(request: Request) -> BenchmarkDataset:
        return _get_dataset(request)

    @router.post(
        "/estimate",
        response_model=EstimateOutput,
        summary="Estimate stranded capacity, financial impact, KPIs, and OAT sensitivity",
    )
    @limiter.limit(rate_limit_rule)
    async def estimate(request: Request, payload: EstimateInput) -> EstimateOutput:
        dataset = _get_dataset(request)
        return run_full_estimate(inputs=payload, dataset=dataset)

    return router
