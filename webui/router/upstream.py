"""Provider-independent handling of JSON and OpenAI event streams."""
from __future__ import annotations

import asyncio
import json
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from math import ceil

import httpx
import re


ALIAS = "search-primary"
PRIMARY = "https://api.reformboss.com/v1/chat/completions"
BACKUP = "https://tokenharbor.ai/v1/chat/completions"
# Token Harbor first (owner decision, 26 Dec 2026): ReformBoss repeatedly
# stayed silent past the first-chunk timeout or returned 429 on search legs.
ROUTES = (
    (BACKUP, "deepseek-v4.1-flash:free", 75),
    (PRIMARY, "deepseek-v4.1-flash-1214", 90),
    (BACKUP, "mimo-v2.6-flash:free", 75),
)
DONE = b"data: [DONE]\n\n"
LIMIT = 8 * 1024 * 1024
PARAMS = set("""messages stream stream_options temperature top_p max_tokens max_completion_tokens
                frequency_penalty presence_penalty logit_bias seed stop response_format tools tool_choice
                parallel_tool_calls reasoning_effort""".split())
MESSAGE_KEYS = {"role", "content", "tool_calls", "tool_call_id", "reasoning_content", "name", "refusal"}
# Tool-call markup in plain content is a failed attempt, never an answer:
# final-only legs have no tools at all, and on tooled legs a markup opener
# at the very start means no native tool call was produced.
TOOL_MARKUP_RE = re.compile(r"<[｜|]{2}\s*DSML\s*[｜|]{2}|DSML\s*[｜|]{2}\s*(?:invoke|calls|parameter)\b|<\s*tool_call\b|<\s*function\s*=|<\s*invoke\b|\[\s*TOOL_CALLS\s*\]", re.I)
MARKUP_STARTS = ("<tool_call", "<function=", "<invoke", "<｜｜DSML｜｜", "<|DSML|>", "[TOOL_CALLS]")


class Failure(Exception):
    """A sanitized status, never the upstream exception, body or headers."""

    def __init__(self, status=502, wait=0):
        self.status = status
        self.wait = wait
        self.retryable = status in (404, 408, 429) or 500 <= status <= 599


def retry_seconds(value):
    if not value:
        return 0
    try:
        if value.isdecimal():
            return int(value)
        delay = parsedate_to_datetime(value) - datetime.now(timezone.utc)
        return max(0, ceil(delay.total_seconds()))
    except (TypeError, ValueError, OverflowError):
        return 6  # Skip the next model on this host if its cooldown is unknown.


def upstream_body(payload, model, final_only):
    # Only OpenAI generation parameters travel upstream. Never forward client headers.
    body = {key: value for key, value in payload.items() if key in PARAMS}
    body["messages"] = [
        {key: value for key, value in item.items() if key in MESSAGE_KEYS}
        for item in payload["messages"]
    ]
    body["model"] = model
    if final_only:
        # The saved tool result already contains evidence. No new tool is offered.
        for key in ("tools", "parallel_tool_calls", "tool_choice"):
            body.pop(key, None)
    return body


def _content_text(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(_content_text(part.get("text") or part.get("content")) if isinstance(part, dict) else "" for part in content)
    return ""


def _chunk_text(data):
    parts = []
    for choice in data.get("choices") or []:
        if not isinstance(choice, dict):
            continue
        message = choice.get("delta") or choice.get("message") or {}
        if isinstance(message, dict):
            parts.append(_content_text(message.get("content") or message.get("refusal")))
    return "".join(parts)


def validated(data, *, final_only):
    if not isinstance(data, dict):
        raise Failure()
    if data.get("error") is not None:
        error = data["error"]
        raw_code = error.get("code") if isinstance(error, dict) else None
        code = str(raw_code)
        raise Failure(int(code) if len(code) == 3 and code.isascii() and code.isdigit() else 502)
    choices = data.get("choices")
    if not isinstance(choices, list) or not all(isinstance(choice, dict) for choice in choices):
        raise Failure()
    meaningful = False
    for choice in choices:
        message = choice.get("delta") or choice.get("message") or {}
        if not isinstance(message, dict):
            raise Failure()
        calls = message.get("tool_calls") or message.get("function_call")
        if final_only and (calls or choice.get("finish_reason") in {"tool_calls", "function_call"}):
            raise Failure()
        content = message.get("content") or message.get("refusal")
        text = _content_text(content)
        if text and (TOOL_MARKUP_RE.search(text) if final_only else TOOL_MARKUP_RE.match(text.lstrip())):
            raise Failure()
        if isinstance(content, str):
            content = content.strip()
        if content or calls:
            meaningful = True
        if choice.get("finish_reason") == "error":
            raise Failure()
        if choice.get("finish_reason") == "content_filter" and not meaningful:
            raise Failure(400)
    data["model"] = ALIAS
    return meaningful


def sse(data):
    return b"data: " + json.dumps(data, ensure_ascii=False, allow_nan=False).encode() + b"\n\n"


async def stream_events(response, final_only):
    """Hold role/usage/reasoning preamble until an answer or tool call commits the route."""
    pending = []
    size = 0
    started = False
    probe = ""
    async for line in response.aiter_lines():
        if len(line) > LIMIT:
            raise Failure()
        if not line.startswith("data:"):
            if line.startswith("event:") and line[6:].strip() == "error":
                raise Failure()
            continue
        content = line[5:].strip()
        if not content:
            continue
        if content == "[DONE]":
            if not started:
                raise Failure()
            yield DONE
            return
        data = json.loads(content)
        meaningful = validated(data, final_only=final_only)
        frame = sse(data)
        if started:
            yield frame
            continue
        size += len(frame)
        if size > LIMIT:
            raise Failure()
        pending.append(frame)
        # Hold a suspicious opening briefly so tool markup split across
        # deltas is caught before the route commits; ordinary openings
        # starting with a letter commit as before.
        probe = (probe + _chunk_text(data))[:4096]
        stripped = probe.lstrip()
        if stripped and ((final_only and TOOL_MARKUP_RE.search(probe)) or TOOL_MARKUP_RE.match(stripped)):
            raise Failure()
        finish = any(isinstance(choice, dict) and choice.get("finish_reason") for choice in data.get("choices") or [])
        hold = final_only or stripped.startswith(("<", "["))
        if (meaningful or probe.strip()) and (finish or len(probe) >= 32 or not hold):
            started = True
            yield b"".join(pending)
            pending.clear()
        continue
    raise Failure()  # EOF without [DONE]


async def answer(response, *, streaming, final_only):
    if response.status_code != 200:
        raise Failure(response.status_code, retry_seconds(response.headers.get("retry-after")))
    media_type = response.headers.get("content-type", "").lower()
    if streaming and "application/json" not in media_type:
        async for event in stream_events(response, final_only):
            yield event
        return

    raw = bytearray()
    async for chunk in response.aiter_bytes():
        if len(raw) + len(chunk) > LIMIT:
            raise Failure()
        raw.extend(chunk)
    data = json.loads(raw)
    if not validated(data, final_only=final_only):
        raise Failure()
    if not streaming:
        yield json.dumps(data, allow_nan=False, ensure_ascii=False).encode()
        return
    # Some OpenAI-compatible services return a single JSON object even with stream=true.
    for choice in data["choices"]:
        choice["delta"] = choice.pop("message", {})
        for index, call in enumerate(choice["delta"].get("tool_calls") or []):
            call.setdefault("index", index)
    data["object"] = "chat.completion.chunk"
    yield sse(data)
    yield DONE


async def attempt(payload, index, key, transport, final_only=None):
    url, model, _ = ROUTES[index]
    if final_only is None:
        final_only = index > 0 and payload["messages"][-1]["role"] == "tool"
    body = upstream_body(payload, model, final_only)
    # Isolate connection pools and cookies. The URL is never derived from request data.
    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(120, connect=10), trust_env=False,
            follow_redirects=False, transport=transport,
        ) as client:
            async with client.stream(
                "POST", url, json=body, headers={"Authorization": "Bearer " + key},
            ) as response:
                async for fragment in answer(response, streaming=bool(body.get("stream")), final_only=final_only):
                    yield fragment
    except (httpx.HTTPError, ValueError, TimeoutError, RecursionError) as exc:
        raise Failure(504 if isinstance(exc, (TimeoutError, httpx.TimeoutException)) else 502) from None


async def first_chunk(upstream, timeout):
    try:
        async with asyncio.timeout(timeout):
            return await anext(upstream)
    except TimeoutError:
        raise Failure(504) from None
