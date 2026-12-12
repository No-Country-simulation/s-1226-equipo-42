"""Pure ASGI security & privacy boundary middleware (EC-02, RNF8, guaranteed 500 headers/CORS)."""

from __future__ import annotations

import json
import logging
import time
import uuid

from fastapi.responses import JSONResponse
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

access_logger = logging.getLogger("stranded_capacity.access")

ESTIMATE_PATH = "/api/v1/estimate"


class SecurityPrivacyASGIMiddleware:
    """Pure ASGI middleware providing privacy-safe logging, headers, and 500 containment.

    Mounted INSIDE `CORSMiddleware` so even synthetic/unhandled 500 errors:
    - Never escape to Starlette's `ServerErrorMiddleware` or Uvicorn (zero tracebacks/secrets).
    - Always include `X-Request-ID`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
      and `Cache-Control: no-store` on `/api/v1/estimate`.
    - Flow back out through `CORSMiddleware`, preserving `Access-Control-Allow-Origin`.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request_id = str(uuid.uuid4())
        state = scope.setdefault("state", {})
        if isinstance(state, dict):
            state["request_id"] = request_id

        method = str(scope.get("method", "UNKNOWN"))
        path = str(scope.get("path", ""))
        is_estimate_path = path.rstrip("/") == ESTIMATE_PATH
        start = time.perf_counter()

        response_started = False
        status_code = 500
        error_type: str | None = None

        async def send_wrapper(message: Message) -> None:
            nonlocal response_started, status_code
            if message["type"] == "http.response.start":
                response_started = True
                status_code = int(message["status"])
                headers = MutableHeaders(scope=message)
                headers["X-Request-ID"] = request_id
                headers["X-Content-Type-Options"] = "nosniff"
                headers["X-Frame-Options"] = "DENY"
                if is_estimate_path:
                    headers["Cache-Control"] = "no-store"
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        except Exception as exc:
            # Never re-raise to ServerErrorMiddleware/Uvicorn and never log str(exc)/repr(exc)
            error_type = type(exc).__name__
            status_code = 500
            if not response_started:
                error_response = JSONResponse(
                    status_code=500,
                    content={
                        "error": {
                            "code": "INTERNAL_SERVER_ERROR",
                            "message": "An unexpected internal error occurred.",
                            "request_id": request_id,
                        }
                    },
                )
                await error_response(scope, receive, send_wrapper)
        finally:
            duration_ms = round((time.perf_counter() - start) * 1000.0, 2)
            payload: dict[str, object] = {
                "event": "http_request",
                "request_id": request_id,
                "method": method,
                "path": path,
                "status_code": status_code,
                "duration_ms": duration_ms,
            }
            if error_type is not None:
                payload["error_type"] = error_type
                access_logger.error(json.dumps(payload, ensure_ascii=True))
            else:
                access_logger.info(json.dumps(payload, ensure_ascii=True))
