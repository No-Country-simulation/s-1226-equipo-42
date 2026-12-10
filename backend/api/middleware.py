"""Privacy-safe structured HTTP access logging middleware (EC-02, RNF8, ARCH-LOGS-001)."""

from __future__ import annotations

import json
import logging
import time
import uuid
from collections.abc import Awaitable, Callable

from fastapi import Request, Response
from starlette.middleware.base import BaseHTTPMiddleware

access_logger = logging.getLogger("stranded_capacity.access")


class PrivacySafeLoggingMiddleware(BaseHTTPMiddleware):
    """Logs strictly technical request metadata without ever inspecting or logging payloads.

    Logged fields (JSON):
    - trace_id: correlation UUID attached as X-Request-ID header
    - method: HTTP verb
    - path: URL path only (no query string, no body, no client IP paired with inputs)
    - status_code: HTTP status code
    - duration_ms: elapsed processing time in milliseconds
    """

    async def dispatch(
        self,
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        trace_id = str(uuid.uuid4())
        request.state.trace_id = trace_id
        start = time.perf_counter()

        status_code = 500
        try:
            response = await call_next(request)
            status_code = response.status_code
            response.headers["X-Request-ID"] = trace_id
            return response
        finally:
            duration_ms = round((time.perf_counter() - start) * 1000.0, 2)
            payload = {
                "event": "http_request",
                "trace_id": trace_id,
                "method": request.method,
                "path": request.url.path,
                "status_code": status_code,
                "duration_ms": duration_ms,
            }
            access_logger.info(json.dumps(payload, ensure_ascii=True))
