"""Pure ASGI 3-layer onion middleware: outer security/logging, middle CORS, inner 413/500 guard."""

from __future__ import annotations

import json
import logging
import time
import uuid

from fastapi.responses import JSONResponse
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

access_logger = logging.getLogger("stranded_capacity.access")

ESTIMATE_PATH = "/api/v1/estimate"
METHODS_WITH_BODY = frozenset({"POST", "PUT", "PATCH"})


class SecurityHeadersLoggingASGIMiddleware:
    """OUTER ASGI layer (registered LAST): request_id, defensive headers, and privacy-safe logs.

    Wraps `CORSMiddleware` and `PrivacyAndPayloadBoundaryMiddleware`, guaranteeing that EVERY
    HTTP response — including CORS preflights (`OPTIONS`), `304`, `413`, `422`, `429`, and `500` —
    receives `X-Request-ID`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and
    `Cache-Control: no-store` on `/api/v1/estimate`.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request_id = str(uuid.uuid4())
        scope["request_id"] = request_id
        state = scope.setdefault("state", {})
        if isinstance(state, dict):
            state["request_id"] = request_id

        method = str(scope.get("method", "UNKNOWN"))
        path = str(scope.get("path", ""))
        is_estimate_path = path.rstrip("/") == ESTIMATE_PATH
        start = time.perf_counter()
        status_code = 500

        async def send_wrapper(message: Message) -> None:
            nonlocal status_code
            if message["type"] == "http.response.start":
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
            error_type = scope.get("error_type")
            if isinstance(error_type, str) and error_type:
                payload["error_type"] = error_type
                access_logger.error(json.dumps(payload, ensure_ascii=True))
            else:
                access_logger.info(json.dumps(payload, ensure_ascii=True))


class PrivacyAndPayloadBoundaryMiddleware:
    """INNER ASGI layer (registered FIRST): 16 KB body guard (413) and 500 exception containment.

    Mounted INSIDE `CORSMiddleware` so both `413 Payload Too Large` and sanitized `500` responses
    flow back out through `CORSMiddleware` (retaining `Access-Control-Allow-Origin`) and through
    `SecurityHeadersLoggingASGIMiddleware` (retaining defensive headers and `X-Request-ID`).
    """

    def __init__(self, app: ASGIApp, *, max_body_bytes: int = 16_384) -> None:
        self.app = app
        self.max_body_bytes = max_body_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request_id = str(scope.get("request_id") or uuid.uuid4())
        req_headers = Headers(scope=scope)
        method = str(scope.get("method", "GET")).upper()

        # 1. Fast-path Content-Length guard before reading any body bytes
        raw_content_length = req_headers.get("content-length")
        if raw_content_length is not None:
            try:
                declared_length = int(raw_content_length.strip())
            except ValueError:
                declared_length = -1
            if declared_length > self.max_body_bytes:
                await self._send_payload_too_large(scope, receive, send, request_id)
                return

        # 2. Bounded stream reader for methods/transfers that carry a body (covers chunked streams
        #    without Content-Length before FastAPI's body parser can convert errors to HTTP 400).
        app_receive = receive
        has_transfer_encoding = "transfer-encoding" in req_headers
        if method in METHODS_WITH_BODY or has_transfer_encoding or raw_content_length is not None:
            buffered = bytearray()
            disconnected = False
            while True:
                message = await receive()
                msg_type = message["type"]
                if msg_type == "http.disconnect":
                    disconnected = True
                    break
                if msg_type == "http.request":
                    chunk = message.get("body", b"")
                    if chunk:
                        if len(buffered) + len(chunk) > self.max_body_bytes:
                            await self._send_payload_too_large(scope, receive, send, request_id)
                            return
                        buffered.extend(chunk)
                    if not message.get("more_body", False):
                        break

            body_bytes = bytes(buffered)
            body_sent = False

            async def replay_receive() -> Message:
                nonlocal body_sent
                if disconnected:
                    return {"type": "http.disconnect"}
                if not body_sent:
                    body_sent = True
                    return {"type": "http.request", "body": body_bytes, "more_body": False}
                return await receive()

            app_receive = replay_receive

        response_started = False

        async def send_tracker(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, app_receive, send_tracker)
        except Exception as exc:
            # Never re-raise to ServerErrorMiddleware/Uvicorn and never log str(exc)/repr(exc)
            scope["error_type"] = type(exc).__name__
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
                await error_response(scope, app_receive, send)

    @staticmethod
    async def _send_payload_too_large(
        scope: Scope,
        receive: Receive,
        send: Send,
        request_id: str,
    ) -> None:
        response = JSONResponse(
            status_code=413,
            content={
                "error": {
                    "code": "PAYLOAD_TOO_LARGE",
                    "message": "Request body exceeds maximum allowed size.",
                    "request_id": request_id,
                }
            },
        )
        await response(scope, receive, send)
