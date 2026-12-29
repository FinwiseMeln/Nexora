"""Exercise the production ASGI layer against provider responses held in memory."""
import json
import asyncio

import httpx
import pytest

from webui.router.api import create_app

CHAT = "/v1/chat/completions"
AUTH = {"Authorization": "Bearer local"}
QUESTION = {"model": "search-primary", "messages": [{"role": "user", "content": "Цена?"}]}
CALL = {"id": "q1", "type": "function", "function": {"name": "smart_search", "arguments": '{"queries":["цены"]}'}}
TOOLS = [{"type": "function", "function": {"name": "smart_search", "parameters": {"type": "object"}}}]
ANSWER = {"id": "chatcmpl-1", "object": "chat.completion", "model": "provider", "created": 1,
          "choices": [{"index": 0, "message": {"role": "assistant", "content": "12 ₽ [1]"}, "finish_reason": "stop"}],
          "usage": {"prompt_tokens": 10, "completion_tokens": 2, "total_tokens": 12}}


def event(delta, finish=None):
    data = {"id": "chatcmpl-1", "object": "chat.completion.chunk", "model": "provider", "created": 1,
            "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}
    return ("data: " + json.dumps(data, ensure_ascii=False) + "\r\n\r\n").encode()


ROLE = b": ping\n\n" + event({"role": "assistant", "content": ""})
DONE = b"data: [DONE]\n\n"
FINISH = event({"content": "12 ₽ [1]"}) + event({}, "stop") + DONE


class Bytes(httpx.AsyncByteStream):
    def __init__(self, *chunks):
        self.chunks = chunks
        self.closed = False

    async def __aiter__(self):
        for chunk in self.chunks:
            if isinstance(chunk, Exception):
                raise chunk
            yield chunk

    async def aclose(self):
        self.closed = True


def harness(*replies, **settings):
    sent = []

    def handle(request):
        sent.append(request)
        reply = replies[len(sent) - 1]
        if isinstance(reply, Exception):
            raise reply
        if isinstance(reply, int):
            return httpx.Response(reply, json={"error": {"message": "secret diagnostics"}})
        if isinstance(reply, Bytes):
            return httpx.Response(200, stream=reply, headers={"Content-Type": "text/event-stream"})
        return reply

    options = {"local_token": "local", "primary_key": "main", "reserve_key": "second", **settings}
    app = create_app(transport=httpx.MockTransport(handle), **options)
    return sent, httpx.AsyncClient(base_url="http://local", transport=httpx.ASGITransport(app=app))


async def test_catalog_authorization_and_stable_alias():
    sent, client = harness()
    async with client:
        assert (await client.get("/health")).status_code == 200
        assert (await client.get("/v1/models")).status_code == 401
        assert (await client.post(CHAT, json=QUESTION)).status_code == 401
        assert (await client.post(CHAT, json=QUESTION, headers={"Authorization": "Bearer main"})).status_code == 401
        response = await client.get("/v1/models", headers=AUTH)
        assert [m["id"] for m in response.json()["data"]] == ["search-primary"]
        assert (await client.post(CHAT, json={**QUESTION, "model": "unknown"}, headers=AUTH)).status_code == 400
        assert (await client.post(CHAT, json={**QUESTION, "messages": []}, headers=AUTH)).status_code == 400
    assert not sent


@pytest.mark.parametrize("keys", [{"local_token": ""}, {"primary_key": ""}, {"primary_key": "local"},
                                  {"reserve_key": "main"}, {"reserve_key": "local"}])
async def test_bad_configuration_cannot_send_keys_to_the_wrong_provider(keys):
    sent, client = harness(**keys)
    async with client:
        assert (await client.get("/health")).status_code == 503
        assert (await client.post(CHAT, json=QUESTION, headers=AUTH)).status_code >= 400
    assert not sent


async def test_primary_nonstream_does_not_expose_webui_metadata():
    sent, client = harness(httpx.Response(200, json=ANSWER))
    async with client:
        payload = {**QUESTION, "user": "private", "metadata": {"chat_id": "private"},
                   "api_key": "private", "temperature": 0.25, "messages": [{**QUESTION["messages"][0], "id": "private"}]}
        response = await client.post(CHAT, json=payload, headers={**AUTH, "Cookie": "secret", "X-OpenWebUI-User-Id": "private"})
    assert response.status_code == 200
    assert response.json()["model"] == "search-primary"
    assert response.json()["choices"] == ANSWER["choices"]
    assert response.json()["usage"] == ANSWER["usage"]
    assert response.headers["x-search-model"] == "deepseek-v4.1-flash:free"
    assert len(sent) == 1
    request = sent[0]
    assert str(request.url) == "https://tokenharbor.ai/v1/chat/completions"
    assert request.headers["authorization"] == "Bearer second"
    assert "cookie" not in request.headers and "x-openwebui-user-id" not in request.headers
    assert b"private" not in request.content and json.loads(request.content)["temperature"] == 0.25


async def test_third_route_keeps_tool_evidence_without_authorizing_a_second_search():
    messages = [*QUESTION["messages"], {"role": "assistant", "content": "", "tool_calls": [CALL]},
                {"role": "tool", "tool_call_id": "q1", "content": "Источник [1], 12 ₽"}]
    sent, client = harness(503, 429, Bytes(ROLE, FINISH[:12], FINISH[12:]))
    async with client:
        response = await client.post(CHAT, headers=AUTH, json={**QUESTION, "stream": True, "messages": messages,
                                     "tools": TOOLS, "tool_choice": "auto", "parallel_tool_calls": True})
    assert response.status_code == 200 and "text/event-stream" in response.headers["content-type"]
    assert "12 ₽ [1]" in response.text and response.content.endswith(DONE)
    assert response.headers["x-search-model"] == "mimo-v2.6-flash:free"
    bodies = [json.loads(req.content) for req in sent]
    assert [(req.url.host, req.headers["authorization"], body["model"]) for req, body in zip(sent, bodies)] == [
        ("tokenharbor.ai", "Bearer second", "deepseek-v4.1-flash:free"),
        ("api.reformboss.com", "Bearer main", "deepseek-v4.1-flash-1214"),
        ("tokenharbor.ai", "Bearer second", "mimo-v2.6-flash:free")]
    assert bodies[0]["tools"] == TOOLS
    assert all(body["messages"] == messages for body in bodies)
    for body in bodies[1:]:
        assert "tools" not in body and "parallel_tool_calls" not in body and body.get("tool_choice", "none") == "none"


@pytest.mark.parametrize("failure", [404, 408, 502, httpx.ConnectTimeout("secret"), httpx.ReadTimeout("secret"),
                                      httpx.Response(200, json={"choices": []}),
                                      httpx.Response(200, json={"error": {"code": 429, "message": "secret"}})])
async def test_failover_before_tool_call_preserves_tool_contract(failure):
    result = {**ANSWER, "choices": [{"index": 0, "message": {"role": "assistant", "content": None, "tool_calls": [CALL]},
                                    "finish_reason": "tool_calls"}]}
    sent, client = harness(failure, httpx.Response(200, json=result))
    async with client:
        response = await client.post(CHAT, headers=AUTH, json={**QUESTION, "tools": TOOLS, "tool_choice": "auto"})
    assert response.json()["choices"] == result["choices"]
    assert len(sent) == 2 and json.loads(sent[1].content)["tools"] == TOOLS
    assert "secret" not in response.text


@pytest.mark.parametrize("failure", [400, 401, 402, 403, 422, httpx.Response(307, headers={"Location": "https://example.org/"})])
async def test_auth_input_and_redirect_failures_are_terminal(failure):
    sent, client = harness(failure)
    async with client:
        response = await client.post(CHAT, headers=AUTH, json=QUESTION)
    assert "error" in response.json() and response.status_code >= 400
    assert "secret" not in response.text and len(sent) == 1


@pytest.mark.parametrize("prefix", [b"", ROLE, ROLE + DONE, ROLE + event({}, "stop") + DONE,
                                   ROLE + b'data: {"error":{"message":"secret","code":503}}\n\n',
                                   ROLE + event({"reasoning_content": "invisible"}) + DONE])
async def test_empty_stream_never_commits_a_response(prefix):
    first = Bytes(prefix)
    second = Bytes(ROLE, FINISH)
    sent, client = harness(first, second)
    async with client:
        response = await client.post(CHAT, headers=AUTH, json={**QUESTION, "stream": True})
    assert response.status_code == 200 and len(sent) == 2
    assert "invisible" not in response.text and "secret" not in response.text
    assert "12 ₽ [1]" in response.text and response.text.count("[DONE]") == 1
    assert first.closed and second.closed


@pytest.mark.parametrize("delta", [{"content": "Часть"}, {"tool_calls": [{"index": 0, **CALL}]}])
@pytest.mark.parametrize("tail", [b"", httpx.ReadError("secret"), b'data: {"error":{"message":"secret"}}\n\n'])
async def test_truncated_or_broken_output_after_start_never_replays(delta, tail):
    first = Bytes(ROLE, event(delta), tail)
    sent, client = harness(first)
    async with client:
        response = await client.post(CHAT, headers=AUTH, json={**QUESTION, "stream": True, "tools": TOOLS})
    assert len(sent) == 1 and first.closed
    assert "secret" not in response.text and '"error"' in response.text
    assert ("Часть" if "content" in delta else "smart_search") in response.text


async def test_no_extra_attempt_when_all_routes_are_down():
    sent, client = harness(503, 503, 503)
    async with client:
        response = await client.post(CHAT, headers=AUTH, json={**QUESTION, "stream": True})
    assert response.status_code == 503 and "error" in response.json() and "secret" not in response.text
    assert len(sent) == 3


async def test_respect_retry_after_before_using_same_provider_again(monkeypatch):
    waits = []

    async def delay(seconds):
        waits.append(seconds)

    monkeypatch.setattr(asyncio, "sleep", delay)
    sent, client = harness(503, httpx.Response(429, headers={"Retry-After": "2"}), httpx.Response(200, json=ANSWER))
    async with client:
        response = await client.post(CHAT, headers=AUTH, json=QUESTION)
    assert len(sent) == 3 and response.status_code == 200 and 2 in waits
    sent, client = harness(503, httpx.Response(429, headers={"Retry-After": "120"}), httpx.Response(200, json=ANSWER))
    async with client:
        response = await client.post(CHAT, headers=AUTH, json=QUESTION)
    assert len(sent) == 3 and response.status_code == 200 and waits == [2]


@pytest.mark.parametrize("messages", [[{"role": "user"}], [{"role": "user", "content": "  "}],
                                        [{"role": "assistant", "content": ""}], [{"role": "user", "content": []}]])
async def test_empty_messages_never_reach_any_provider(messages):
    sent, client = harness()
    async with client:
        response = await client.post(CHAT, headers=AUTH, json={**QUESTION, "messages": messages})
    assert response.status_code == 400 and not sent


async def test_empty_tool_result_is_replaced_not_rejected():
    messages = [*QUESTION["messages"], {"role": "assistant", "content": "", "tool_calls": [CALL]},
                {"role": "tool", "tool_call_id": "q1", "content": ""}]
    sent, client = harness(httpx.Response(200, json=ANSWER))
    async with client:
        response = await client.post(CHAT, headers=AUTH, json={**QUESTION, "messages": messages})
    assert response.status_code == 200 and len(sent) == 1


async def test_only_sanitized_switch_and_success_are_logged(caplog):
    caplog.set_level("INFO", logger="webui.router")
    sent, client = harness(404, httpx.Response(200, json=ANSWER))
    async with client:
        response = await client.post(CHAT, headers=AUTH, json=QUESTION)
    logs = "\n".join(r.getMessage() for r in caplog.records if r.name.startswith("webui.router"))
    assert response.status_code == 200 and len(sent) == 2
    assert "deepseek-v4.1-flash-1214" in logs and "404" in logs
    assert "deepseek-v4.1-flash:free" in logs
    assert all(secret not in logs for secret in ("Цена?", "12 ₽", "second", "secret", "main", "Bearer"))


async def test_no_duplicate_tool_when_reserve_ignores_final_only():
    messages = [*QUESTION["messages"], {"role": "assistant", "content": "", "tool_calls": [CALL]},
                {"role": "tool", "tool_call_id": "q1", "content": "Цена 12 ₽ [1]"}]
    sent, client = harness(502, Bytes(ROLE, event({"tool_calls": [{"index": 0, **CALL}]}), DONE), Bytes(FINISH))
    async with client:
        response = await client.post(CHAT, headers=AUTH, json={**QUESTION, "stream": True,
                                                               "messages": messages, "tools": TOOLS})
    assert response.status_code == 200 and len(sent) == 3
    assert "12 ₽ [1]" in response.text and "smart_search" not in response.text


async def test_dsml_markup_from_reserve_final_leg_is_not_emitted():
    messages = [*QUESTION["messages"], {"role": "assistant", "content": "", "tool_calls": [CALL]},
                {"role": "tool", "tool_call_id": "q1", "content": "Цена 12 ₽ [1]"}]
    sent, client = harness(429, Bytes(ROLE, event({"content": "<｜｜DS"}), event({"content": "ML｜｜ calls>"}), DONE), Bytes(FINISH))
    async with client:
        response = await client.post(CHAT, headers=AUTH, json={**QUESTION, "stream": True,
                                                               "messages": messages, "tools": TOOLS})
    assert response.status_code == 200 and len(sent) == 3
    assert response.headers["x-search-model"] == "mimo-v2.6-flash:free"
    assert "12 ₽ [1]" in response.text and "DSML" not in response.text and "smart_search" not in response.text


async def test_dsml_markup_in_nonstream_reserve_answer_falls_through():
    messages = [*QUESTION["messages"], {"role": "assistant", "content": "", "tool_calls": [CALL]},
                {"role": "tool", "tool_call_id": "q1", "content": "Цена 12 ₽ [1]"}]
    dsml_answer = {**ANSWER, "choices": [{"index": 0, "message": {"role": "assistant", "content": "<｜｜DSML｜｜ calls>"}, "finish_reason": "stop"}]}
    sent, client = harness(429, httpx.Response(200, json=dsml_answer), httpx.Response(200, json=ANSWER))
    async with client:
        response = await client.post(CHAT, headers=AUTH, json={**QUESTION, "messages": messages, "tools": TOOLS})
    assert response.status_code == 200 and len(sent) == 3
    assert response.headers["x-search-model"] == "mimo-v2.6-flash:free"
    assert response.json()["choices"] == ANSWER["choices"] and "DSML" not in response.text


async def test_xml_tool_markup_from_reserve_final_leg_falls_through():
    messages = [*QUESTION["messages"], {"role": "assistant", "content": "", "tool_calls": [CALL]},
                {"role": "tool", "tool_call_id": "q1", "content": "Цена 12 ₽ [1]"}]
    xml_answer = {**ANSWER, "choices": [{"index": 0, "message": {"role": "assistant", "content": "<tool_call><function=open_url><parameter=url>https://example.test</parameter></function></tool_call>"}, "finish_reason": "stop"}]}
    sent, client = harness(429, httpx.Response(200, json=xml_answer), httpx.Response(200, json=ANSWER))
    async with client:
        response = await client.post(CHAT, headers=AUTH, json={**QUESTION, "messages": messages, "tools": TOOLS})
    assert response.status_code == 200 and len(sent) == 3
    assert response.headers["x-search-model"] == "mimo-v2.6-flash:free"
    assert response.json()["choices"] == ANSWER["choices"] and "tool_call" not in response.text


async def test_markup_at_start_on_primary_leg_falls_through():
    xml_answer = {**ANSWER, "choices": [{"index": 0, "message": {"role": "assistant", "content": "<tool_call><function=open_url><parameter=url>https://example.test</parameter></function></tool_call>"}, "finish_reason": "stop"}]}
    sent, client = harness(httpx.Response(200, json=xml_answer), httpx.Response(200, json=ANSWER))
    async with client:
        response = await client.post(CHAT, headers=AUTH, json={**QUESTION, "tools": TOOLS, "tool_choice": "auto"})
    assert response.status_code == 200 and len(sent) == 2
    assert response.headers["x-search-model"] == "deepseek-v4.1-flash-1214"
    assert response.json()["choices"] == ANSWER["choices"] and "tool_call" not in response.text


def test_route_order_tokenharbor_first_reformboss_reserve():
    from webui.router.upstream import ROUTES
    assert [(model, timeout) for _, model, timeout in ROUTES] == [
        ("deepseek-v4.1-flash:free", 75), ("deepseek-v4.1-flash-1214", 90), ("mimo-v2.6-flash:free", 75)]


async def test_primary_only_without_reserve():
    sent, client = harness(503, reserve_key="")
    async with client:
        assert (await client.get("/health")).json()["reserve"] is False
        response = await client.post(CHAT, headers=AUTH, json=QUESTION)
    assert response.status_code == 503 and len(sent) == 1


async def test_role_preamble_does_not_cancel_the_first_response_deadline(monkeypatch):
    import webui.router.api as api

    class Slow(Bytes):
        async def __aiter__(self):
            yield ROLE
            await asyncio.sleep(3)
            yield FINISH

    monkeypatch.setattr(api, "ROUTES", [(url, name, 0.08) for url, name, _ in api.ROUTES])
    slow = Slow()
    sent, client = harness(slow, Bytes(FINISH))
    async with client, asyncio.timeout(1):
        response = await client.post(CHAT, headers=AUTH, json={**QUESTION, "stream": True})
    assert response.status_code == 200 and len(sent) == 2 and slow.closed


async def test_disconnect_cancels_wait_before_the_first_real_event():
    from webui.router.api import forward
    from starlette.requests import Request
    from httpx import MockTransport, Response

    sent = []
    waiting = asyncio.Event()

    class Hanging(Bytes):
        async def __aiter__(self):
            yield ROLE
            waiting.set()
            await asyncio.sleep(3)
            yield FINISH

    stream = Hanging()

    def serve(request):
        sent.append(request)
        return Response(200, stream=stream, headers={"Content-Type": "text/event-stream"})

    async def disconnected():
        await waiting.wait()
        return {"type": "http.disconnect"}

    request = Request({"type": "http"}, receive=disconnected)
    async with asyncio.timeout(1):
        result = await forward(request, {**QUESTION, "stream": True}, ("main", "second", "second"), MockTransport(serve))
    assert result.status_code == 499 and len(sent) == 1 and stream.closed
