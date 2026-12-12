"""Privacy-safe structured access logging and defensive security headers (EC-02, RNF8)."""

from __future__ import annotations

import json
import logging
import time
import uuid
from collections.abc import Awaitable, Callable

from fastapi import Request, Response
from starlette.middleware.base import BaseHTTPMiddleware

access_logger = logging.getLogger("stranded_capacity.access")

ESTIMATE_PATH = "/api/v1/estimate"


class PrivacySafeLoggingMiddleware(BaseHTTPMiddleware):
    """Logs strictly technical metadata and attaches defensive HTTP security headers.

    Logged fields (JSON):
    - request_id: correlation UUID attached as X-Request-ID header
    - method: HTTP verb
    - path: URL path only (NEVER body, payload, operator inputs, or IP paired with inputs)
    - status_code: HTTP status code
    - duration_ms: elapsed processing time in milliseconds

    Defensive response headers:
    - X-Request-ID: per-request UUID
    - X-Content-Type-Options: nosniff
    - X-Frame-Options: DENY
    - Cache-Control: no-store (specifically on /api/v1/estimate)
    """

    async def dispatch(
        self,
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        request_id = str(uuid.uuid4())
        request.state.request_id = request_id
        start = time.perf_counter()

        status_code = 500
        try:
            response = await call_next(request)
            status_code = response.status_code
            response.headers["X-Request-ID"] = request_id
            response.headers["X-Content-Type-Options"] = "nosniff"
            response.headers["X-Frame-Options"] = "DENY"
            if request.url.path.rstrip("/") == ESTIMATE_PATH:
                response.headers["Cache-Control"] = "no-store"
            return response
        finally:
            duration_ms = round((time.perf_counter() - start) * 1000.0, 2)
            payload = {
                "event": "http_request",
                "request_id": request_id,
                "method": request.method,
                "path": request.url.path,
                "status_code": status_code,
                "duration_ms": duration_ms,
            }
            access_logger.info(json.dumps(payload, ensure_ascii=True))
