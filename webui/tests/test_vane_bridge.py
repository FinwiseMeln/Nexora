"""Unit tests for the updated Vane evaluation bridge and runner."""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import sys
import time
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bench' / 'vane'))
import bridge  # noqa: E402
import run as vane_run  # noqa: E402

STAGE51 = os.environ.get('VANE_STAGE51') == '1'

CASES_FILE = Path(__file__).resolve().parents[1] / 'bench' / 'vane' / 'evidence_cases.json'


def test_public_evidence_keeps_separate_source_and_fact():
    meta = dict(url='https://example.org/doc?key=private', page=8, kind='extracted_fact',
                excerpt='verbatim', status='ok')
    row = bridge.evidence_summary(dict(content='claim', metadata=meta))
    assert row['url'] == 'https://example.org/doc'
    assert row['excerpt_sha256'] == hashlib.sha256(b'verbatim').hexdigest()
    assert row['sha256'] == hashlib.sha256(b'claim').hexdigest()
    assert 'content' not in bridge.evidence_summary(dict(content='private', metadata=dict(meta, kind='upload')))

def test_evidence_summary_retains_public_span_without_file_data():
    meta = dict(url='https://example.org/doc', kind='extracted_fact', status='ok',
                excerpt='10 kg', start=12, end=17, chunkId='piece-7', version='copy-1')
    row = bridge.evidence_summary(dict(content='10 kg', metadata=meta))
    assert (row['start'], row['end'], row['chunkId'], row['version']) == (12, 17, 'piece-7', 'copy-1')
    meta['kind'] = 'upload'
    assert 'chunkId' not in bridge.evidence_summary(dict(content='10 kg', metadata=meta))


def test_evidence_cases_hashes_valid():
    cases = vane_run.load_cases(CASES_FILE)
    assert 'aspirin-70' in cases
    assert 'backup-5sent' in cases
    assert len(cases) >= 8
    for cid, item in cases.items():
        assert len(item['question_sha256']) == 64
        assert item['question_sha256'] == vane_run.sha256_text(item['question']), cid


def test_runner_detects_question_hash_drift(tmp_path: Path):
    data = json.loads(CASES_FILE.read_text('utf-8'))
    data['cases'][0]['question'] += ' modified'
    bad = tmp_path / 'cases.json'
    bad.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
    with pytest.raises(ValueError, match='hash drift'):
        vane_run.load_cases(bad)


def test_mode_profiles_and_runner_timeouts():
    assert bridge.MODE_PROFILES == {
        'speed': {'deadline': 90, 'calls': 8, 'searches': 9},
        'balanced': {'deadline': 240, 'calls': 24, 'searches': 30},
        'quality': {'deadline': 300, 'calls': 50, 'searches': 27} if STAGE51 else
                   {'deadline': 1200, 'calls': 120, 'searches': 150},
    }
    assert vane_run.compute_timeouts('speed') == (90, 120, 150)
    assert vane_run.compute_timeouts('balanced') == (240, 270, 300)
    assert vane_run.compute_timeouts('quality') == ((300, 330, 360) if STAGE51 else (1200, 1230, 1260))


def test_ledger_prevents_duplicates_and_enforces_cap(tmp_path: Path):
    ledger = tmp_path / 'ledger.json'
    vane_run.reserve_in_ledger('s1__B__speed__aspirin-70__r1', max_total_live=2, ledger_path=ledger)
    with pytest.raises(ValueError, match='Duplicate'):
        vane_run.reserve_in_ledger('s1__B__speed__aspirin-70__r1', max_total_live=2, ledger_path=ledger)
    vane_run.reserve_in_ledger('s1__B__speed__aspirin-70__r2', max_total_live=2, ledger_path=ledger)
    with pytest.raises(ValueError, match='exhausted'):
        vane_run.reserve_in_ledger('s1__B__speed__aspirin-70__r3', max_total_live=2, ledger_path=ledger)
    with pytest.raises(ValueError, match='hard cap'):
        vane_run.reserve_in_ledger('s1__B__speed__aspirin-70__r4', max_total_live=37, ledger_path=ledger)


@pytest.mark.asyncio
async def test_three_repeats_and_duplicate_rejection(monkeypatch):
    monkeypatch.setattr(bridge, 'CASES_PATH', CASES_FILE)
    monkeypatch.setattr(bridge, 'used', set())
    monkeypatch.setattr(bridge, 'active', None)
    seen_bodies: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_bodies.append(json.loads(request.content))
        return httpx.Response(200, json={'message': 'ok', 'sources': []})

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        bridge.httpx,
        'AsyncClient',
        lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw),
    )

    async with real_client(transport=httpx.ASGITransport(app=bridge.app), base_url='http://127.0.0.1') as client:
        for r in (1, 2, 3):
            resp = await client.post(
                '/control/backup-5sent',
                json={'series': 't1', 'build': 'B', 'mode': 'speed', 'repeat': r, 'sources': ['web']},
            )
            assert resp.status_code == 200
            data = resp.json()
            assert data['attempt_id'] == f't1__B__speed__backup-5sent__r{r}'
            assert data['input']['optimizationMode'] == 'speed'
            assert data['input']['embeddingModel']['key'] == bridge.DEFAULT_EMBEDDING_KEY
            assert data['answer'] == 'ok'
        dup = await client.post(
            '/control/backup-5sent',
            json={'series': 't1', 'build': 'B', 'mode': 'speed', 'repeat': 1, 'sources': ['web']},
        )
        assert dup.status_code == 409
    assert len(seen_bodies) == 3


@pytest.mark.asyncio
async def test_free_only_blocks_paid_route(monkeypatch):
    monkeypatch.setattr(bridge, 'active', {'free_only': True, 'attempts': [], 'provider_switches': []})
    paid_index = next(i for i, (_, m, _) in enumerate(bridge.api.ROUTES) if not m.endswith(':free'))
    with pytest.raises(bridge.api.Failure) as exc:
        async for _ in bridge.counted_attempt({'messages': []}, paid_index, 'key', None):
            pass
    assert exc.value.status == 403
    assert bridge.active['blocked'] == 'paid_route_forbidden'


@pytest.mark.asyncio
async def test_quality_budget_allows_beyond_280s_and_aborts_on_overrun(monkeypatch):
    monkeypatch.setattr(bridge, 'CASES_PATH', CASES_FILE)
    monkeypatch.setattr(bridge, 'used', set())
    monkeypatch.setattr(bridge, 'active', None)

    # Exercise the configured Quality profile just above the old 280 s limit.
    elapsed = 290.0 if STAGE51 else 350.0
    t_now = [1000.0]
    monkeypatch.setattr(bridge, 'monotonic', lambda: t_now[0])

    async def slow_ok(request: httpx.Request) -> httpx.Response:
        t_now[0] += elapsed
        await asyncio.sleep(0)
        return httpx.Response(200, json={'message': 'long quality ok', 'sources': []})

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        bridge.httpx,
        'AsyncClient',
        lambda **kw: real_client(transport=httpx.MockTransport(slow_ok), **kw),
    )

    async with real_client(transport=httpx.ASGITransport(app=bridge.app), base_url='http://127.0.0.1') as client:
        resp = await client.post(
            '/control/aspirin-70',
            json={'series': 'sim', 'build': 'B', 'mode': 'quality', 'repeat': 1},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data['profile']['deadline'] == (300 if STAGE51 else 1200)
        assert data['seconds'] >= elapsed
        assert data['answer'] == 'long quality ok'
        assert not data.get('failure')

    # 2) Verify overrun cleanly cancels and records deadline failure.
    async def hang_forever(request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(10)
        return httpx.Response(200, json={'message': 'never', 'sources': []})

    monkeypatch.setattr(bridge, 'monotonic', time.monotonic)
    monkeypatch.setattr(
        bridge.httpx,
        'AsyncClient',
        lambda **kw: real_client(transport=httpx.MockTransport(hang_forever), **kw),
    )

    async with real_client(transport=httpx.ASGITransport(app=bridge.app), base_url='http://127.0.0.1') as client:
        resp = await client.post(
            '/control/aspirin-70',
            json={'series': 'sim', 'build': 'B', 'mode': 'quality', 'repeat': 2, 'deadline_seconds': 0.25},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data['failure'] == 'TimeoutError'
        assert data['blocked'] == 'deadline'


def test_tokenharbor_cost_and_usage_extraction():
    usage = bridge.extract_usage_dict({
        'prompt_tokens': 1000,
        'completion_tokens': 200,
        'total_tokens': 1200,
        'cache_read_input_tokens': 400,
    })
    assert usage == {'prompt_tokens': 1000, 'completion_tokens': 200, 'total_tokens': 1200, 'cached_tokens': 400}
    # Off-peak deepseek-v4.1-flash-1214 (UTC 20:00): 600*0.075 + 400*0.0015 + 200*0.30 / 1e6
    cost = bridge.estimate_cost_usd('deepseek-v4.1-flash-1214', usage, 20)
    assert cost == round((600 * 0.075 + 400 * 0.0015 + 200 * 0.30) / 1_000_000, 8)
    assert bridge.estimate_cost_usd('deepseek-v4.1-flash:free', usage, 20) == 0.0


@pytest.mark.asyncio
async def test_tokenharbor_direct_blocks_disallowed_models_and_never_uses_reformboss(monkeypatch):
    monkeypatch.setattr(bridge, 'CASES_PATH', CASES_FILE)
    monkeypatch.setattr(bridge, 'used', set())
    monkeypatch.setattr(bridge, 'active', {'target_model': 'gpt-4o', 'free_only': False, 'attempts': []})
    ev: dict = {}
    resp = await bridge.direct_tokenharbor_request({'model': 'search-primary', 'messages': []}, ev)
    assert resp.status_code == 403
    assert bridge.active['blocked'] == 'disallowed_model'

    monkeypatch.setenv('TOKENHARBOR_API_KEY', 'test-th-key')
    seen_urls: list[str] = []
    seen_models: list[str] = []

    def th_handler(request: httpx.Request) -> httpx.Response:
        seen_urls.append(str(request.url))
        body = json.loads(request.content)
        seen_models.append(body['model'])
        return httpx.Response(200, json={
            'model': 'deepseek-v4.1-flash-1214',
            'choices': [{'message': {'role': 'assistant', 'content': 'ok'}}],
            'usage': {'prompt_tokens': 10, 'completion_tokens': 5, 'total_tokens': 15},
        })

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        bridge.httpx,
        'AsyncClient',
        lambda **kw: real_client(transport=httpx.MockTransport(th_handler), **kw),
    )
    ev2: dict = {}
    monkeypatch.setattr(bridge, 'active', {'target_model': 'deepseek-v4.1-flash-1214',
                        'free_only': False, 'attempts': [], 'calls': [ev2], 'remaining_usd': 0.01})
    ok = await bridge.direct_tokenharbor_request({'model': 'search-primary', 'stream': False, 'messages': [{'role': 'user', 'content': 'hi'}]}, ev2)
    assert ok.status_code == 200
    assert seen_urls == ['https://tokenharbor.ai/v1/chat/completions']
    assert 'reformboss' not in seen_urls[0].lower()
    assert seen_models == ['deepseek-v4.1-flash-1214']
    assert ev2['usage']['total_tokens'] == 15
    assert ev2['provider'] == 'tokenharbor'
    if STAGE51:
        bridge.active['remaining_usd'] = 0.00001
        blocked = {}
        bridge.active['calls'].append(blocked)
        resp = await bridge.direct_tokenharbor_request({'messages': []}, blocked)
        assert resp.status_code == 403 and bridge.active['blocked'] == 'cost_limit'
        assert len(seen_urls) == 1


def test_build_exec_script_handles_json_booleans_and_null():
    import ast
    script = vane_run.build_exec_script(
        'backup-5sent',
        {'tokenharbor_direct': True, 'free_only': False, 'extra': None, 'sources': ['web']},
        120,
    )
    ast.parse(script)
    assert 'json.loads(' in script
