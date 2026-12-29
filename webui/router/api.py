"""Private endpoint for the three search profiles. No upstream traffic on startup."""
import asyncio
import json
import logging
import os
import secrets

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse

from .upstream import ALIAS, DONE, LIMIT, ROUTES, Failure, attempt, first_chunk, sse

logger = logging.getLogger("webui.router")

# A failed page read leaves an empty tool result. Replace it so the model can answer and name the gap.
EMPTY_TOOL_RESULT = ("Инструмент не вернул содержимого (страница не загрузилась или ответ пуст). "
                     "Ответь по уже полученным материалам и перечисли пробелы.")


def has_content(content):
    return isinstance(content, str) and bool(content.strip()) or isinstance(content, list) and bool(content)


def error(message, status):
    return JSONResponse({"error": {"message": message, "code": status}}, status_code=status)


class CommittedStream(StreamingResponse):
    """Close HTTPX on client disconnect, even if the first send is cancelled."""

    def __init__(self, upstream, first, headers):
        self.upstream = upstream

        async def emit():
            yield first
            try:
                while True:
                    async with asyncio.timeout(120):
                        fragment = await anext(upstream)
                    yield fragment
                    if fragment == DONE:
                        return
            except (Failure, TimeoutError, StopAsyncIteration):
                yield sse({"error": {"message": "Ответ прерван. Продолжите вручную по полученным материалам.", "code": 502}})

        super().__init__(emit(), media_type="text/event-stream", headers=headers)

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            await self.upstream.aclose()


async def wait_for_answer(request, upstream, timeout):
    # A provider may be silent for minutes. Stop on browser cancellation without replay.
    first = asyncio.create_task(first_chunk(upstream, timeout))
    disconnect = asyncio.create_task(request.receive())
    try:
        done, _ = await asyncio.wait({first, disconnect}, return_when=asyncio.FIRST_COMPLETED)
        if disconnect in done and disconnect.result()["type"] == "http.disconnect":
            return None
        return await first
    finally:
        disconnect.cancel()
        first.cancel()
        await asyncio.gather(first, disconnect, return_exceptions=True)


async def forward(request, payload, keys, transport):
    routes = ROUTES if len(keys) == len(ROUTES) else [ROUTES[1]]
    for index, key in enumerate(keys):
        _, model, timeout = routes[index]
        route_index = index if len(keys) == len(ROUTES) else 1
        final_only = len(keys) > 1 and index > 0 and payload["messages"][-1]["role"] == "tool"
        upstream = attempt(payload, route_index, key, transport, final_only=final_only)
        committed = False
        try:
            first = await wait_for_answer(request, upstream, timeout)
            if first is None:
                return Response(status_code=499)
            if index:
                logger.warning("Reserve response started: %s", model)
            headers = {"X-Search-Model": model, "Cache-Control": "no-store"}
            if payload.get("stream"):
                result = CommittedStream(upstream, first, headers)
                committed = True
                return result
            return Response(first, media_type="application/json", headers=headers)
        except Failure as failure:
            if not failure.retryable:
                status = failure.status if 400 <= failure.status < 500 else 502
                return error("Провайдер отклонил запрос. Проверьте доступ и параметры модели.", status)
            wait = failure.wait
            status = failure.status
        finally:
            if not committed:
                await upstream.aclose()

        if index + 1 == len(keys):
            break
        if wait > 5 and routes[index + 1][0] == routes[index][0]:
            break
        if 0 < wait <= 5:
            await asyncio.sleep(wait)
        if await request.is_disconnected():
            return Response(status_code=499)
        logger.warning("Switching %s (status %s) to %s", model, status, routes[index + 1][1])
    return error("Модели временно недоступны. Сохраните полученные материалы и повторите позже.", 503)


def create_app(*, local_token=None, primary_key=None, reserve_key=None, transport=None):
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    def configured(value, name):
        return (os.getenv(name, "") if value is None else value).strip()

    token = configured(local_token, "ROUTER_TOKEN")
    primary = configured(primary_key, "REFORMBOSS_API_KEY")
    reserve = configured(reserve_key, "TOKENHARBOR_API_KEY")
    credentials = (token, primary, reserve) if reserve else (token, primary)
    ready = len(set(credentials)) == len(credentials) and all(
        key and key.isascii() and key.isprintable() and " " not in key for key in credentials
    )
    keys = (reserve, primary, reserve) if reserve else (primary,)

    @app.get("/health")
    async def health():
        if not ready:
            return error("Проверьте конфигурацию маршрутизатора.", 503)
        return {"status": "ok", "reserve": bool(reserve)}

    def authorize(request):
        if not ready:
            return error("Маршрутизатор не настроен.", 503)
        headers = request.headers.getlist("authorization")
        if len(headers) != 1 or not secrets.compare_digest(headers[0].encode(), ("Bearer " + token).encode()):
            return error("Unauthorized", 401)
        return None

    @app.get("/v1/models")
    async def models(request: Request):
        if refusal := authorize(request):
            return refusal
        return {"object": "list", "data": [{"id": ALIAS, "object": "model", "created": 1, "owned_by": "local"}]}

    @app.post("/v1/chat/completions")
    async def completions(request: Request):
        if refusal := authorize(request):
            return refusal
        raw = bytearray()
        async for chunk in request.stream():
            if len(raw) + len(chunk) > LIMIT:
                return error("Запрос слишком большой.", 413)
            raw.extend(chunk)
        try:
            payload = json.loads(raw)
        except (ValueError, RecursionError):
            return error("Некорректный JSON.", 400)
        if not isinstance(payload, dict) or payload.get("model") != ALIAS:
            return error("Неизвестная модель.", 400)
        messages = payload.get("messages")
        if (not isinstance(payload.get("stream", False), bool)
                or not isinstance(messages, list) or not messages
                or not all(isinstance(item, dict) and item.get("role") in
                           ("system", "developer", "user", "assistant", "tool") for item in messages)):
            return error("Проверьте формат сообщений.", 400)
        last = messages[-1]
        if last.get("role") == "tool" and not has_content(last.get("content")):
            payload["messages"] = messages = [*messages[:-1], {**last, "content": EMPTY_TOOL_RESULT}]
        content = messages[-1].get("content")
        if not has_content(content):
            return error("Последнее сообщение пусто.", 400)
        return await forward(request, payload, keys, transport)

    return app


app = create_app()
