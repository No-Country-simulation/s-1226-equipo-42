"""API v1 & root health route definitions following RF10 contract."""

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from slowapi import Limiter

from backend.core.constants import MODEL_VERSION
from backend.core.engine import run_full_estimate
from backend.core.schemas import (
    BenchmarkDataset,
    EstimateInput,
    EstimateOutput,
    HealthResponse,
)

ASSUMPTIONS_CACHE_CONTROL = "public, max-age=300"


def _get_dataset(request: Request) -> BenchmarkDataset:
    """Retrieve the in-memory validated benchmark dataset loaded at app startup (DA-03)."""
    dataset: BenchmarkDataset = request.app.state.benchmarks
    return dataset


def build_health_payload(dataset: BenchmarkDataset) -> HealthResponse:
    """Build enriched health payload shared by GET /health and GET /api/v1/health."""
    return HealthResponse(
        status="ok",
        model_version=MODEL_VERSION,
        dataset_version=dataset.metadata.dataset_version,
        dataset_status=dataset.metadata.status,
        assumptions_loaded=len(dataset.assumptions),
    )


def _etag_matches(if_none_match: str | None, current_etag: str) -> bool:
    """Evaluate RFC 9110 If-None-Match header against the deterministic catalog ETag."""
    if not if_none_match:
        return False
    normalized_target = current_etag.removeprefix("W/").strip()
    for raw_tag in if_none_match.split(","):
        candidate = raw_tag.strip()
        if candidate == "*":
            return True
        if candidate.removeprefix("W/").strip() == normalized_target:
            return True
    return False


def build_v1_router(limiter: Limiter, rate_limit_rule: str) -> APIRouter:
    """Construct the /api/v1 router bound to an isolated SlowAPI Limiter instance."""
    router = APIRouter(prefix="/api/v1", tags=["v1"])

    @router.get("/health", response_model=HealthResponse, summary="Service health check (v1)")
    async def health(request: Request) -> HealthResponse:
        return build_health_payload(_get_dataset(request))

    @router.get(
        "/assumptions",
        response_model=BenchmarkDataset,
        response_model_exclude_none=True,
        summary="List auditable benchmark assumptions (RF8) with ETag caching",
    )
    async def assumptions(request: Request) -> Response:
        dataset = _get_dataset(request)
        etag: str = request.app.state.benchmarks_etag
        cache_headers = {
            "ETag": etag,
            "Cache-Control": ASSUMPTIONS_CACHE_CONTROL,
        }
        if _etag_matches(request.headers.get("if-none-match"), etag):
            return Response(status_code=304, headers=cache_headers)
        return JSONResponse(content=dataset.model_dump(exclude_none=True), headers=cache_headers)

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
