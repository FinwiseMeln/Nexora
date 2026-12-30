"""Attempt-scoped gate for the private Vane evaluation network.

Enforces per-mode budgets (time, model calls, SearXNG queries), forbids
duplicate attempt execution, records the actual upstream model and any
provider switches, and can restrict routing strictly to free models with no
paid fallback.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException, Request
from fastapi.responses import Response

from webui.router import api
from webui.router.upstream import BACKUP, Failure

DEFAULT_EMBEDDING_KEY = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
DEFAULT_FREE_MODEL = 'deepseek-v4.1-flash:free'
TOKENHARBOR_ALLOWED_MODELS = (
    'deepseek-v4.1-flash-1214',
    'subq-savant-1.5',
    'deepseek-v4.1-flash:free',
)
TOKENHARBOR_PRICING_USD_PER_1M: dict[str, dict[str, float]] = {
    'deepseek-v4.1-flash-1214': {'input': 0.15, 'output': 0.60, 'cache_read': 0.003,
                                 'off_peak_input': 0.075, 'off_peak_output': 0.30, 'off_peak_cache_read': 0.0015},
    'subq-savant-1.5': {'input': 0.05, 'output': 0.25, 'cache_read': 0.005},
    'deepseek-v4.1-flash:free': {'input': 0.0, 'output': 0.0, 'cache_read': 0.0},
}
CASES_PATH = Path(os.environ.get('VANE_CASES_PATH', '/lab/evidence_cases.json'))
VANE_BASE_URL = os.environ.get('VANE_BASE_URL', 'http://vane:3000').rstrip('/')
SEARXNG_BASE_URL = os.environ.get('VANE_SEARXNG_URL', 'http://vane:8080').rstrip('/')
FREE_ONLY = os.environ.get('VANE_FREE_ONLY', '1') == '1'
TOKENHARBOR_DIRECT = os.environ.get('VANE_TOKENHARBOR_DIRECT', '0') == '1'
monotonic = time.monotonic

MODE_PROFILES: dict[str, dict[str, int]] = {
    'speed': {'deadline': 90, 'calls': 8, 'searches': 9},
    'balanced': {'deadline': 240, 'calls': 24, 'searches': 30},
    'quality': {'deadline': 1200, 'calls': 120, 'searches': 150},
}

if os.environ.get('VANE_STAGE51') == '1':
    MODE_PROFILES['quality'] = {'deadline': 300, 'calls': 50, 'searches': 27}

VALID_MODES = tuple(MODE_PROFILES.keys())
VALID_SOURCES = ('web', 'academic', 'discussions')

app = api.create_app(local_token='local-test-placeholder')
active: dict[str, Any] | None = None
used: set[str] = set()
original_attempt = api.attempt


def load_cases(path: Path | None = None) -> dict[str, dict[str, Any]]:
    target = path if path is not None else CASES_PATH
    raw = json.loads(target.read_bytes())
    items = raw['cases'] if isinstance(raw, dict) and 'cases' in raw else raw
    result: dict[str, dict[str, Any]] = {}
    for item in items:
        cid = str(item['id'])
        if cid in result:
            raise ValueError(f'Duplicate case id: {cid}')
        result[cid] = item
    return result


def make_attempt_id(series: str, build: str, mode: str, case_id: str, repeat: int) -> str:
    safe = re.compile(r'^[A-Za-z0-9._-]+$')
    for label, val in (('series', series), ('build', build), ('mode', mode), ('case', case_id)):
        if not safe.match(val):
            raise ValueError(f'Invalid {label}: {val!r}')
    if repeat < 1:
        raise ValueError('repeat must be >= 1')
    return f'{series}__{build}__{mode}__{case_id}__r{repeat}'


def is_free_model(model_name: str) -> bool:
    return model_name.endswith(':free')


async def free_only_attempt(payload: dict[str, Any], index: int, key: str, transport: Any, final_only: bool | None = None):
    """Route strictly to the confirmed free model on Token Harbor, no paid fallback."""
    url, model, _ = api.ROUTES[index]
    if not is_free_model(model):
        raise Failure(403)
    async for part in original_attempt(payload, index, key, transport, final_only=final_only):
        yield part


async def counted_attempt(payload: dict[str, Any], index: int, *args: Any, **kwargs: Any):
    if active is None:
        gen = original_attempt(payload, index, *args, **kwargs)
        try:
            async for part in gen:
                yield part
        finally:
            await gen.aclose()
        return
    url, model, _ = api.ROUTES[index]
    if active.get('free_only', FREE_ONLY) and not is_free_model(model):
        active['blocked'] = 'paid_route_forbidden'
        raise api.Failure(403)
    previous_models = [e['model'] for e in active['attempts']]
    if previous_models and previous_models[-1] != model:
        active['provider_switches'].append({'from': previous_models[-1], 'to': model, 'at': time.time()})
    event: dict[str, Any] = {'model': model, 'url': url, 'started': time.time()}
    active['attempts'].append(event)
    runner = free_only_attempt if active.get('free_only', FREE_ONLY) else original_attempt
    gen = runner(payload, index, *args, **kwargs)
    try:
        async for part in gen:
            event['status'] = 200
            active['actual_model'] = model
            yield part
    except api.Failure as failure:
        event['status'] = failure.status
        raise
    finally:
        await gen.aclose()


api.attempt = counted_attempt


def reserve(field: str, limit: int) -> dict[str, Any] | None:
    if active is None:
        return None
    if monotonic() >= active['deadline']:
        active['blocked'] = 'deadline'
        return None
    if len(active[field]) >= limit:
        active['blocked'] = field
        return None
    event: dict[str, Any] = {}
    active[field].append(event)
    return event


def estimate_cost_usd(model: str, usage: dict[str, int], utc_hour: int) -> float | None:
    rates = TOKENHARBOR_PRICING_USD_PER_1M.get(model)
    if not rates or not usage:
        return None
    prompt = int(usage.get('prompt_tokens') or 0)
    cached = int(usage.get('cached_tokens') or 0)
    uncached = max(0, prompt - cached)
    completion = int(usage.get('completion_tokens') or 0)
    off_peak = model == 'deepseek-v4.1-flash-1214' and (utc_hour >= 14 or utc_hour < 0)
    in_rate = rates['off_peak_input'] if off_peak and 'off_peak_input' in rates else rates['input']
    out_rate = rates['off_peak_output'] if off_peak and 'off_peak_output' in rates else rates['output']
    cache_rate = rates['off_peak_cache_read'] if off_peak and 'off_peak_cache_read' in rates else rates['cache_read']
    return round((uncached * in_rate + cached * cache_rate + completion * out_rate) / 1_000_000, 8)


def extract_usage_dict(raw_usage: Any) -> dict[str, int]:
    if not isinstance(raw_usage, dict):
        return {}
    prompt = int(raw_usage.get('prompt_tokens') or 0)
    completion = int(raw_usage.get('completion_tokens') or 0)
    total = int(raw_usage.get('total_tokens') or (prompt + completion))
    details = raw_usage.get('prompt_tokens_details') or {}
    cached = int(
        raw_usage.get('cache_read_input_tokens')
        or (details.get('cached_tokens') if isinstance(details, dict) else 0)
        or 0
    )
    return {
        'prompt_tokens': prompt,
        'completion_tokens': completion,
        'total_tokens': total,
        'cached_tokens': cached,
    }


def _direct_tokenharbor_key() -> str:
    key = os.environ.get('TOKENHARBOR_API_KEY', '').strip()
    if not key:
        raise Failure(401)
    return key


async def direct_tokenharbor_request(payload: dict[str, Any], event: dict[str, Any]) -> Response:
    """Route directly to Token Harbor ONLY (never ReformBoss, never api.ROUTES)."""
    from fastapi.responses import StreamingResponse

    model = str((active or {}).get('target_model') or payload.get('model') or '')
    if model not in TOKENHARBOR_ALLOWED_MODELS:
        if active is not None:
            active['blocked'] = 'disallowed_model'
        return Response(status_code=403)
    if (active or {}).get('free_only', FREE_ONLY) and not is_free_model(model):
        if active is not None:
            active['blocked'] = 'paid_route_forbidden'
        return Response(status_code=403)

    key = _direct_tokenharbor_key()
    body = dict(payload)
    body['model'] = model
    if os.environ.get('VANE_STAGE51') == '1':
        if model != 'deepseek-v4.1-flash-1214' or active is None:
            return Response(status_code=403)
        key_out = 'max_completion_tokens' if 'max_completion_tokens' in body else 'max_tokens'
        body[key_out] = min(int(body.get(key_out) or 8192), 8192)
        # Charge outstanding calls at full uncached price until usage arrives.
        size = len(json.dumps(body, ensure_ascii=False).encode()) + 4096
        event['reserve_usd'] = (size * 0.15 + body[key_out] * 0.60) / 1e6
        reserved = sum(estimate_cost_usd(model, c.get('usage') or {}, 0)
                       or c.get('reserve_usd', 0) for c in active['calls'])
        if reserved > active.get('remaining_usd', 0):
            active['blocked'] = 'cost_limit'
            return Response(status_code=403)
    streaming = bool(body.get('stream', False))
    if streaming:
        opts = dict(body.get('stream_options') or {})
        opts['include_usage'] = True
        body['stream_options'] = opts

    t0 = monotonic()
    attempt_ev: dict[str, Any] = {'model': model, 'provider': 'tokenharbor', 'url': BACKUP, 'started': time.time()}
    if active is not None:
        active['attempts'].append(attempt_ev)
    event['requested_model'] = payload.get('model')
    event['model'] = model
    event['provider'] = 'tokenharbor'

    if not streaming:
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(120, connect=15), trust_env=False, follow_redirects=False) as client:
                r = await client.post(BACKUP, json=body, headers={'Authorization': f'Bearer {key}'})
            attempt_ev['status'] = r.status_code
            event['http'] = r.status_code
            event['duration_ms'] = round((monotonic() - t0) * 1000, 1)
            if r.status_code != 200:
                if active is not None and r.status_code in (402, 429):
                    active['quota_status'] = r.status_code
                return Response(content=r.content, status_code=r.status_code, media_type='application/json')
            data = r.json()
            returned_model = str(data.get('model') or model)
            attempt_ev['actual_model'] = returned_model
            event['model'] = returned_model
            usage = extract_usage_dict(data.get('usage'))
            if usage:
                event['usage'] = usage
            if active is not None:
                active['actual_model'] = returned_model
                active['provider'] = 'tokenharbor'
            return Response(
                content=json.dumps(data, ensure_ascii=False),
                status_code=200,
                media_type='application/json',
                headers={'x-search-model': returned_model, 'x-search-provider': 'tokenharbor'},
            )
        except (httpx.HTTPError, ValueError, TimeoutError) as exc:
            status = 504 if isinstance(exc, (TimeoutError, httpx.TimeoutException)) else 502
            attempt_ev['status'] = status
            event['http'] = status
            event['error'] = type(exc).__name__
            return Response(status_code=status)

    # Streaming response: proxy SSE chunks verbatim while capturing model & final usage.
    client = httpx.AsyncClient(timeout=httpx.Timeout(180, connect=15), trust_env=False, follow_redirects=False)
    try:
        req = client.build_request('POST', BACKUP, json=body, headers={'Authorization': f'Bearer {key}'})
        resp = await client.send(req, stream=True)
    except (httpx.HTTPError, TimeoutError) as exc:
        await client.aclose()
        status = 504 if isinstance(exc, (TimeoutError, httpx.TimeoutException)) else 502
        attempt_ev['status'] = status
        event['http'] = status
        event['error'] = type(exc).__name__
        return Response(status_code=status)

    attempt_ev['status'] = resp.status_code
    event['http'] = resp.status_code
    if resp.status_code != 200:
        err_bytes = await resp.aread()
        await resp.aclose()
        await client.aclose()
        if active is not None and resp.status_code in (402, 429):
            active['quota_status'] = resp.status_code
        return Response(content=err_bytes, status_code=resp.status_code, media_type='application/json')

    async def stream_gen():
        first_chunk_at: float | None = None
        returned_model = model
        try:
            async for line in resp.aiter_lines():
                if line.startswith('data: '):
                    raw_payload = line[6:].strip()
                    if raw_payload and raw_payload != '[DONE]':
                        try:
                            chunk = json.loads(raw_payload)
                            if chunk.get('model'):
                                returned_model = str(chunk['model'])
                            if first_chunk_at is None and any(
                                (c.get('delta') or {}).get('content') or (c.get('delta') or {}).get('tool_calls')
                                for c in (chunk.get('choices') or [])
                            ):
                                first_chunk_at = monotonic()
                                event['ttft_ms'] = round((first_chunk_at - t0) * 1000, 1)
                            if chunk.get('usage'):
                                event['usage'] = extract_usage_dict(chunk['usage'])
                        except ValueError:
                            pass
                yield (line + '\n').encode('utf-8')
        finally:
            event['duration_ms'] = round((monotonic() - t0) * 1000, 1)
            event['model'] = returned_model
            attempt_ev['actual_model'] = returned_model
            if active is not None:
                active['actual_model'] = returned_model
                active['provider'] = 'tokenharbor'
            await resp.aclose()
            await client.aclose()

    return StreamingResponse(
        stream_gen(),
        status_code=200,
        media_type=resp.headers.get('content-type', 'text/event-stream'),
        headers={'x-search-model': model, 'x-search-provider': 'tokenharbor', 'cache-control': 'no-store'},
    )


@app.middleware('http')
async def meter(request: Request, call_next):
    if request.url.path != '/v1/chat/completions':
        return await call_next(request)
    if active is None:
        return Response(status_code=403)
    limit = active['profile']['calls']
    event = reserve('calls', limit)
    if event is None:
        return Response(status_code=403)
    data = await request.json()
    event['stream'] = data.get('stream', False)
    event['schema'] = (data.get('response_format') or {}).get('type')
    event['tools'] = bool(data.get('tools'))
    event['requested_model'] = data.get('model')
    stage = request.headers.get('x-vane-stage')
    event['stage'] = stage if stage in {
        'classifier', 'researcher', 'picker', 'extractor', 'verifier', 'writer', 'widget'
    } else 'unknown'
    event['previous_actions'] = [
        c.get('function', {}).get('name')
        for m in data.get('messages', [])
        for c in m.get('tool_calls', [])
    ]
    if active.get('tokenharbor_direct', TOKENHARBOR_DIRECT):
        return await direct_tokenharbor_request(data, event)
    response = await call_next(request)
    actual = response.headers.get('x-search-model') or active.get('actual_model')
    event.update(http=response.status_code, model=actual)
    return response


def link(url: str | None) -> str:
    p = urlsplit(url or '')
    return f'{p.scheme}://{p.hostname}{p.path}' if p.scheme in ('http', 'https') else ''


@app.get('/search')
async def searx(request: Request):
    if active is None:
        return Response(status_code=403)
    limit = active['profile']['searches']
    event = reserve('searches', limit)
    if event is None:
        return Response(status_code=403)
    params = dict(request.query_params)
    event['query'] = re.sub(r'https?://[^\s]+', lambda m: link(m[0]), params.get('q', ''))[:500]
    event['categories'] = params.get('categories', '')
    async with httpx.AsyncClient(trust_env=False, timeout=9.8) as client:
        try:
            r = await client.get(f'{SEARXNG_BASE_URL}/search', params=params)
            event['http'] = r.status_code
            payload = r.json()
            hits = payload.get('results', [])
            event['urls'] = [link(h.get('url')) for h in hits]
            event['engines'] = sorted({h.get('engine', '') for h in hits})
            event['failed_engines'] = [e[0] for e in payload.get('unresponsive_engines', [])]
            return Response(r.content, status_code=r.status_code, media_type='application/json')
        except (ValueError, httpx.HTTPError) as e:
            event['error'] = type(e).__name__
            return Response(status_code=502)


def evidence_summary(item: dict[str, Any]) -> dict[str, Any]:
    text = item.get('content') or ''
    meta = item.get('metadata') or {}
    url = link(meta.get('url'))
    public = {}
    if url and meta.get('kind') in ('snippet', 'extracted_fact', 'full_text') and meta.get('status') == 'ok':
        excerpt = meta.get('excerpt') or (text if meta['kind'] != 'extracted_fact' else '')
        public = {key: meta[key] for key in ('start', 'end', 'chunkId', 'version') if key in meta}
        public.update({'content': text, 'excerpt': excerpt,
                  'excerpt_sha256': hashlib.sha256(excerpt.encode()).hexdigest() if excerpt else None})
    return {
        **public,
        'url': link(meta.get('url')),
        'title': (meta.get('title') or '')[:220],
        'page': meta.get('page'),
        'kind': meta.get('kind'),
        'status': meta.get('status'),
        'characters': len(text),
        'sha256': hashlib.sha256(text.encode()).hexdigest(),
    }


def parse_control_options(raw_body: dict[str, Any], case_def: dict[str, Any]) -> dict[str, Any]:
    mode = str(raw_body.get('mode') or 'balanced')
    if mode not in MODE_PROFILES:
        raise HTTPException(400, f'Unsupported mode: {mode}')
    sources = raw_body.get('sources')
    if sources is None:
        sources = list(case_def.get('sources', ['web']))
    if not isinstance(sources, list) or any(s not in VALID_SOURCES for s in sources):
        raise HTTPException(400, f'Invalid sources: {sources!r}')
    chat_model = str(raw_body.get('chat_model') or 'search-primary')
    target_model = raw_body.get('target_model')
    tokenharbor_direct = bool(raw_body.get('tokenharbor_direct', TOKENHARBOR_DIRECT))
    embedding_model = str(raw_body.get('embedding_model') or DEFAULT_EMBEDDING_KEY)
    series = str(raw_body.get('series') or 'default')
    build = str(raw_body.get('build') or 'B')
    repeat = int(raw_body.get('repeat') or 1)
    free_only = bool(raw_body.get('free_only', FREE_ONLY))
    if target_model is not None and target_model not in TOKENHARBOR_ALLOWED_MODELS:
        raise HTTPException(403, f'Disallowed target_model: {target_model!r}')
    if tokenharbor_direct and not target_model:
        target_model = TOKENHARBOR_ALLOWED_MODELS[0]
    if free_only and target_model and not is_free_model(target_model):
        raise HTTPException(403, f'Paid target_model blocked by free_only: {target_model!r}')
    override_deadline = raw_body.get('deadline_seconds')
    profile = dict(MODE_PROFILES[mode])
    if override_deadline is not None:
        val = float(override_deadline)
        if val <= 0 or val > profile['deadline']:
            raise HTTPException(400, 'deadline_seconds must be in (0, mode_limit]')
        profile['deadline'] = val  # type: ignore[assignment]
    attempt_id = make_attempt_id(series, build, mode, str(case_def['id']), repeat)
    return {
        'attempt_id': attempt_id,
        'series': series,
        'build': build,
        'mode': mode,
        'repeat': repeat,
        'sources': sources,
        'chat_model': chat_model,
        'target_model': target_model,
        'tokenharbor_direct': tokenharbor_direct,
        'embedding_model': embedding_model,
        'free_only': free_only,
        'profile': profile,
    }


@app.post('/control/{case_id}')
async def control(case_id: str, request: Request):
    global active
    if request.client is None or request.client.host != '127.0.0.1':
        raise HTTPException(403)
    cases = load_cases()
    if case_id not in cases:
        raise HTTPException(404, f'Unknown case: {case_id}')
    raw_bytes = await request.body()
    raw_body = json.loads(raw_bytes) if raw_bytes else {}
    opts = parse_control_options(raw_body, cases[case_id])
    attempt_id = opts['attempt_id']
    if active is not None or attempt_id in used:
        raise HTTPException(409, f'Attempt busy or already executed: {attempt_id}')
    used.add(attempt_id)

    deadline_seconds = float(opts['profile']['deadline'])
    started = monotonic()
    body = {
        'optimizationMode': opts['mode'],
        'sources': opts['sources'],
        'query': cases[case_id]['question'],
        'chatModel': {'providerId': 'router', 'key': opts['chat_model']},
        'embeddingModel': {'providerId': 'local', 'key': opts['embedding_model']},
        'history': [],
        'stream': False,
    }
    record: dict[str, Any] = {
        'remaining_usd': min(0.50, float(raw_body.get('remaining_usd', 0))),
        'attempt_id': attempt_id,
        'series': opts['series'],
        'build': opts['build'],
        'case': case_id,
        'mode': opts['mode'],
        'repeat': opts['repeat'],
        'sources_requested': opts['sources'],
        'profile': opts['profile'],
        'free_only': opts['free_only'],
        'tokenharbor_direct': opts['tokenharbor_direct'],
        'target_model': opts['target_model'],
        'provider': 'tokenharbor' if opts['tokenharbor_direct'] else None,
        'utc': datetime.now(UTC).isoformat(),
        'input': body,
        'deadline': started + deadline_seconds,
        'calls': [],
        'attempts': [],
        'searches': [],
        'provider_switches': [],
        'actual_model': None,
        'tavily': 0,
    }
    active = record
    try:
        async with (
            asyncio.timeout(deadline_seconds),
            httpx.AsyncClient(trust_env=False, timeout=deadline_seconds) as client,
        ):
            job = asyncio.create_task(client.post(f'{VANE_BASE_URL}/api/search', json=body))
            try:
                while not job.done():
                    await asyncio.wait([job], timeout=0.5)
                    if record.get('blocked') or any(c.get('http', 0) >= 400 for c in record['calls']):
                        raise RuntimeError(record.get('blocked') or 'upstream_error')
                r = job.result()
                record['http'] = r.status_code
                r.raise_for_status()
                result = r.json()
                record['answer'] = result['message']
                record['answer_status'] = result.get('status', 'legacy')
                record['answer_reason'] = result.get('reason')
                if record['answer_status'] not in ('legacy', 'completed'):
                    record['failure'] = 'IncompleteAnswer'
                record['sources'] = [evidence_summary(s) for s in result.get('sources', [])]
                record['failed_sources'] = result.get('failedSources', [])
            finally:
                if not job.done():
                    job.cancel()
                    await asyncio.gather(job, return_exceptions=True)
    except TimeoutError:
        record['failure'] = 'TimeoutError'
        record['blocked'] = record.get('blocked') or 'deadline'
    except (RuntimeError, ValueError, KeyError, TypeError, httpx.HTTPError) as e:
        record['failure'] = type(e).__name__
    finally:
        active = None
        record.pop('deadline', None)
        record['seconds'] = round(monotonic() - started, 3)
        totals = {'prompt_tokens': 0, 'completion_tokens': 0, 'total_tokens': 0, 'cached_tokens': 0}
        calls_with_usage = 0
        for c in record['calls']:
            u = c.get('usage')
            if isinstance(u, dict) and u:
                calls_with_usage += 1
                for k in totals:
                    totals[k] += int(u.get(k) or 0)
        record['usage_totals'] = totals if calls_with_usage else None
        record['calls_with_usage'] = calls_with_usage
        model_for_cost = record.get('actual_model') or record.get('target_model')
        utc_hour = datetime.now(UTC).hour
        record['by_stage'] = {}
        for call in record['calls']:
            stats = record['by_stage'].setdefault(call.get('stage', 'unknown'), {
                'count': 0, 'duration_ms': 0, 'usage': dict.fromkeys(totals, 0), 'measured': 0})
            stats['count'] += 1
            stats['duration_ms'] += call.get('duration_ms') or 0
            if call.get('usage'):
                stats['measured'] += 1
                for k in totals:
                    stats['usage'][k] += int(call['usage'].get(k) or 0)
        for stats in record['by_stage'].values():
            stats['estimated_cost_usd'] = (
                estimate_cost_usd(model_for_cost, stats['usage'], utc_hour)
                if model_for_cost and stats['measured'] == stats['count'] else None)
        record['estimated_cost_usd'] = (
            estimate_cost_usd(model_for_cost, totals, utc_hour)
            if model_for_cost and calls_with_usage
            else None
        )
        record['pricing_window'] = (
            'off_peak' if model_for_cost == 'deepseek-v4.1-flash-1214' and utc_hour >= 14 else 'standard'
        )
    return record
