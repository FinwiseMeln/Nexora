"""Exercise the separate transfer ledger offline, with Docker calls replaced."""
import ast
from decimal import Decimal
import hashlib
import json
import os
from pathlib import Path
import sys

import pytest

BENCH = Path(__file__).resolve().parents[1] / 'bench' / 'vane'
sys.path.insert(0, str(BENCH))
import revision as r  # noqa: E402
import transfer  # noqa: E402


def test_mandatory_review_before_live_attempt(stand):
    with pytest.raises(SystemExit):
        transfer.main(['--mode', 'quality'])
    assert not stand['requests']


def test_transfer_question_matches_the_offline_probe():
    question = ('Что рекомендует USPSTF для скрининга остеопороза у женщин 65 лет и старше? '
                'Укажите дату публикации рекомендации, оценку Grade и отдельный уровень доказательности, если он указан.')
    case = r.pilot.vane_run.load_cases(BENCH / 'transfer_cases.json')['uspstf-osteoporosis-65']
    assert case['question'] == question
    assert case['question_sha256'] == hashlib.sha256(question.encode()).hexdigest()
    assert case['sources'] == ['web', 'academic']


@pytest.fixture
def stand(tmp_path, monkeypatch):
    monkeypatch.chdir(BENCH)
    monkeypatch.setenv('VANE_STAGE51', '1')
    monkeypatch.setenv('VANE_STAGE51_REV', 'm')
    monkeypatch.setitem(r.pilot.vane_run.MODE_DEADLINES, 'quality', 300)
    monkeypatch.setattr(r, 'LAB', tmp_path)
    monkeypatch.setattr(r.pilot.vane_run, 'LEDGER_FILE', tmp_path / 'stage4.json')
    transfer_file = BENCH / 'transfer_cases.json'
    state = dict(base=tmp_path / 'stage51-stability-m', out=tmp_path / 'stage51-stability-m-transfer',
                 requests=[], image='same-image', digest=hashlib.sha256(transfer_file.read_bytes()).hexdigest())
    cases = r.pilot.vane_run.load_cases() | r.pilot.vane_run.load_cases(transfer_file)

    def docker(*args):
        if args[0] == 'image' and args[2].startswith('itzcrazykns1337/vane@sha256:'):
            return 'original-image'
        if args[0] == 'inspect' and args[-1].endswith('-vane-1') and 'VANE_TRANSFER_BOOT' in os.environ:
            if os.environ['VANE_TRANSFER_BOOT'] == 'boot-original-l12.sh':
                return 'original-image'
            assert os.environ['VANE_TRANSFER_BOOT'] == '../../vane/boot-src.sh'
        if args[0] in ('image', 'inspect'):
            return state['image']
        if args[0] == 'logs':
            return 'vane_research_end {}'
        assert args[:3] == ('compose', '-p', 'nexora-stage51')
        if 'exec' in args:
            if 'VANE_CASES_PATH' in args[-1]:
                return ' '.join([state['digest'], *(hashlib.sha256((BENCH/name).read_bytes()).hexdigest()
                                                    for name in ['transfer_bridge.py', 'bridge.py'])])
            return '1 1 0' if 'VANE_STAGE51' in args[-1] else 'ready'
        assert 'up' in args and args[-1] == 'vane'
        return ''

    def response(cmd, **kwargs):
        if 'cat' in cmd:
            return state.get('memory', b'1024')
        assert cmd[:4] == ['docker', 'compose', '-p', 'nexora-stage51']
        payload, = [json.loads(node.args[0].value) for node in ast.walk(ast.parse(cmd[-1]))
                    if isinstance(node, ast.Call) and getattr(node.func, 'attr', '') == 'loads']
        series, mode = payload['series'], payload['mode']
        ident = r.read_json(tmp_path / series / 'ledger.json')['reserved'][-1]
        _, build, _, case, repeat = ident.split('__')
        assert '/control/' + case in cmd[-1]
        state['requests'].append(payload)
        usage = dict(prompt_tokens=10000, cached_tokens=0, completion_tokens=1000, total_tokens=11000)
        record = {**payload, 'case': case, 'attempt_id': ident, 'build': build, 'repeat': int(repeat[1:]),
                           'http': 200, 'answer': 'answer', 'provider': 'tokenharbor', 'actual_model': r.MODEL,
                           'input': {'query': cases[case]['question'], 'sources': payload['sources'], 'optimizationMode': mode},
                           'calls': [{'model': r.MODEL, 'provider': 'tokenharbor', 'usage': usage, 'http': 200}],
                           'usage_totals': usage, 'pricing_window': 'standard',
                           'calls_with_usage': 1, 'seconds': 1, 'estimated_cost_usd': 0.0021, 'searches': [],
                           'profile': {'deadline': r.pilot.vane_run.MODE_DEADLINES[mode], 'searches': 9, 'calls': 8}}
        if 'diagnostic' in series and 'mutate' in state:
            state['mutate'](record)
        return json.dumps(record).encode()

    monkeypatch.setattr(r, 'docker', docker)
    monkeypatch.setattr(r.pilot.subprocess, 'check_output', response)
    r.run(r.parse_args(['quality']))
    for case in r.pilot.PLAN_CASES:
        for mode in r.pilot.PLAN_MODES:
            if (case, mode) != r.CONTROL:
                r.run(r.parse_args(['pair', '--case', case, '--mode', mode, '--quality-reviewed']))
    assert len(state['requests']) == 18
    state['requests'].clear()
    return state


def execute(mode='quality'):
    transfer.main(['--mode', mode, '--reviewed'])


def test_resume_without_touching_original_and_charge_shared_cap(stand):
    base, out = stand['base'], stand['out']
    before = {p: p.read_bytes() for p in base.iterdir()}
    for mode in ['quality', 'quality', 'speed', 'balanced', 'speed']:
        execute(mode)
    assert [body['mode'] for body in stand['requests']] == ['quality', 'speed', 'balanced']
    assert [body['remaining_usd'] for body in stand['requests']] == [0.4622, 0.4601, 0.458]
    assert {p: p.read_bytes() for p in base.iterdir()} == before
    assert not (r.LAB / 'stage4.json').exists()
    assert 'b-stage5-1m' not in r.pilot.PROJECTS
    assert r.pilot.vane_run.LEDGER_FILE == r.LAB / 'stage4.json'
    assert len(r.read_json(out / 'ledger.json')['completed']) == 3
    assert r.accounting(base, Decimal('0.50'))[1] == Decimal('0.4559')
    for path in out.glob('*.reserved'):
        assert r.read_json(path)['question_sha256'] == 'd8bfa3dc419cdeff120f3dc0556a668280a9541fc2e240d44a510ad01ccd4255'


@pytest.mark.parametrize('fault', ['wrong_bridge_case', 'image', 'missing_freeze', 'inputs', 'failed',
                                   'incomplete', 'wrong_query', 'wrong_hash', 'missing_hashes', 'blocked', 'budget'])
def test_refuse_unsafe_start_before_any_new_attempt(stand, monkeypatch, fault):
    base = stand['base']
    ledger = r.read_json(base / 'ledger.json')
    key = ledger['completed'][5]
    row = base / (key + '.json')
    if fault == 'wrong_bridge_case':
        stand['digest'] = 'wrong'
    elif fault == 'image':
        stand['image'] = 'different-image'
    elif fault == 'missing_freeze':
        (base / 'frozen.json').unlink()
    elif fault == 'inputs':
        monkeypatch.setattr(r, 'INPUTS', r.INPUTS[:-1])
    elif fault == 'failed':
        ledger['completed'].remove(key)
        ledger['failed'].append(key)
        (base / 'ledger.json').write_text(json.dumps(ledger))
    elif fault == 'incomplete':
        ledger['reserved'].remove(key)
        ledger['completed'].remove(key)
        (base / 'ledger.json').write_text(json.dumps(ledger))
        row.unlink()
        row.with_suffix('.reserved').unlink()
    elif fault in ('wrong_hash', 'missing_hashes'):
        reserved = row.with_suffix('.reserved')
        patch = {'question_sha256': 'wrong'} if fault == 'wrong_hash' else {'hashes': {}}
        reserved.write_text(json.dumps({**r.read_json(reserved), **patch}))
    else:
        data = json.loads(row.read_bytes())
        if fault == 'wrong_query':
            data['input']['query'] = 'another question'
        elif fault == 'blocked':
            data['blocked'] = 'cost_limit'
        else:
            data['estimated_cost_usd'] = 0.46
        row.write_text(json.dumps(data))
    with pytest.raises(RuntimeError):
        execute()
    assert not stand['requests']
    assert not (stand['out'] / 'ledger.json').exists()


@pytest.mark.parametrize('target', ['base', 'out'])
def test_resume_detects_modified_snapshot_even_if_json_still_valid(stand, target):
    execute()
    frozen = stand[target] / 'frozen.json'
    data = r.read_json(frozen)
    if target == 'out':
        data['transfer_cases.json'] = 'drift'
    frozen.write_text(json.dumps(data))
    with pytest.raises(RuntimeError):
        execute('speed')
    assert len(stand['requests']) == 1


def diagnostic(*options):
    transfer.main(['--diagnostic', '--mode', 'speed', *options])


def test_alternating_batch_separate_ledgers_and_safe_resume(stand):
    diagnostic('--pairs', '--check-only')
    assert not stand['requests']
    diagnostic('--pairs', '--case', 'space-voyager')
    diagnostic('--pairs')
    diagnostic('--pairs')
    rows = stand['requests']
    assert len(rows) == 26
    assert [row['build'] for row in rows[:4]] == ['a-original', 'b-stage5-1m', 'b-stage5-1m', 'a-original']
    assert len({row['series'] for row in rows}) == 2
    for series in {row['series'] for row in rows}:
        folder = r.LAB / series
        assert '-diagnostic2-' in series
        frozen = r.read_json(folder / 'frozen.json')
        assert frozen['boot-original-l12.sh'] == hashlib.sha256((BENCH / 'boot-original-l12.sh').read_bytes()).hexdigest()
        assert frozen['../../vane/boot.sh'] == transfer.ORIGINAL_BOOT_SHA
        assert len(r.read_json(folder / 'ledger.json')['reserved']) == 13
        assert not list(folder.glob('*uspstf*'))
        assert {r.read_json(p)['build'] for p in folder.glob('*__r*.json')} == {r.read_json(folder / 'frozen.json')['build']}


def test_diagnostic_never_reopens_uspstf(stand):
    with pytest.raises((SystemExit, RuntimeError)):
        diagnostic('--case', 'uspstf-osteoporosis-65')
    assert not stand['requests']


def test_charge_missing_usage_in_addition_to_known_costs(stand):
    row = next(stand['base'].glob('*__r1.json'))
    data = json.loads(row.read_bytes())
    data['calls'].append({'http': 200, 'provider': 'tokenharbor', 'model': r.MODEL, 'reserve_usd': 0.01})
    row.write_text(json.dumps(data))
    before = row.read_bytes()
    with pytest.raises(RuntimeError):
        diagnostic('--baseline', '--case', 'space-voyager', '--cap-usd', '0.055')
    diagnostic('--baseline', '--case', 'space-voyager', '--cap-usd', '1.00')
    assert [p['remaining_usd'] for p in stand['requests']] == [0.50]  # bridge's per-request ceiling
    assert transfer.diagnostic_accounting(Decimal('1.00'))[1:] == (Decimal('0.9501'), Decimal('0.01'))
    assert row.read_bytes() == before


@pytest.mark.parametrize('bad', ['reserve', 'provider', 'price', 'model', 'identity', 'ledger', 'quota'])
def test_diagnostic_stops_on_accounting_or_provider_error(stand, bad):
    row = next(stand['base'].glob('*__r1.json'))
    data = json.loads(row.read_bytes())
    if bad == 'reserve':
        data['calls'].append({'http': 200, 'provider': 'tokenharbor', 'model': r.MODEL, 'reserve_usd': 0})
    elif bad == 'price':
        data['estimated_cost_usd'] = 0.0001
    elif bad == 'identity':
        data['case'] = 'wrong'
    elif bad == 'ledger':
        ledger = stand['base'] / 'ledger.json'
        obj = r.read_json(ledger)
        obj['completed'].append(obj['completed'][0])
        ledger.write_text(json.dumps(obj))
    elif bad == 'quota':
        data['calls'][0]['http'] = 429
    else:
        data['calls'][0][bad] = 'wrong'
    row.write_text(json.dumps(data))
    with pytest.raises(RuntimeError):
        diagnostic('--pairs', '--case', 'space-voyager')
    assert not stand['requests']


def test_per_attempt_deadline_does_not_cancel_pair(stand):
    def block_first(record):
        if record['build'] == 'a-original':
            record.update(blocked='deadline', failure='TimeoutError', answer='')
    stand['mutate'] = block_first
    diagnostic('--pairs', '--case', 'space-voyager')
    diagnostic('--pairs', '--case', 'space-voyager')
    assert len(stand['requests']) == 2
    first = r.LAB / stand['requests'][0]['series']
    assert len(r.read_json(first / 'ledger.json')['failed']) == 1


def vane_preflight_failure(record):
    record.update(http=500, failure='HTTPStatusError', calls=[], attempts=[], provider_switches=[],
                  actual_model=None, calls_with_usage=0, usage_totals=None, estimated_cost_usd=None)
    record.pop('answer')


@pytest.mark.parametrize('fault, status, remaining', [('preflight', 'vane_http_500', 0.4622),
                                                     ('server', 'vane_http_500', 0.4601),
                                                     ('timeout', 'vane_timeout', 0.4501),
                                                     ('empty', 'empty_answer', 0.4601)])
def test_vane_failure_does_not_cancel_or_replay_pair(stand, fault, status, remaining):
    def fail_first(record):
        if record['build'] == 'a-original':
            if fault == 'preflight':
                vane_preflight_failure(record)
            elif fault == 'server':
                record.update(http=500, failure='HTTPStatusError', answer='')
            elif fault == 'timeout':
                record.pop('http')
                record.update(failure='ReadTimeout', answer='')
                record['calls'].append({'http': 200, 'provider': 'tokenharbor', 'model': r.MODEL, 'reserve_usd': 0.01})
            else:
                record['answer'] = ''
    stand['mutate'] = fail_first
    for _ in range(2):
        diagnostic('--pairs', '--case', 'space-voyager')
    assert len(stand['requests']) == 2
    first = r.LAB / stand['requests'][0]['series']
    assert len(r.read_json(first / 'ledger.json')['failed']) == 1
    assert r.read_json(next(first.glob('*.outcome')))['result'] == status
    assert stand['requests'][1]['remaining_usd'] == remaining


@pytest.mark.parametrize('bad', ['attempt', 'calls', 'subtotal', 'provider', 'unexpected', 'cost'])
def test_vane_failure_cannot_mask_unknown_charges(stand, bad):
    def fail_first(record):
        if bad == 'provider':
            record.update(http=500, failure='HTTPStatusError', answer='')
            record['calls'][0]['http'] = 500
            return
        vane_preflight_failure(record)
        if bad == 'attempt':
            record['attempts'].append({'status': 200})
        elif bad == 'calls':
            record.pop('calls')
        elif bad == 'subtotal':
            record['calls_with_usage'] = 1
        elif bad == 'unexpected':
            record['failure'] = 'TimeoutExpired'
        else:
            record.pop('estimated_cost_usd')
    stand['mutate'] = fail_first
    with pytest.raises(RuntimeError):
        diagnostic('--pairs', '--case', 'space-voyager')
    assert len(stand['requests']) == 1


def test_unsent_request_stops_batch_and_never_bills_the_rejected_call(stand):
    def over_budget(record):
        if record['build'] == 'a-original':
            record.update(blocked='cost_limit', answer='', attempts=[{'status': 200}])
            record['calls'].append({'reserve_usd': 0.03, 'stream': True})
    stand['mutate'] = over_budget
    for _ in range(2):
        with pytest.raises(RuntimeError, match='cost_limit'):
            diagnostic('--pairs', '--case', 'space-voyager', '--cap-usd', '0.06')
        assert len(stand['requests']) == 1
    assert transfer.diagnostic_accounting(Decimal('0.06'))[1:] == (Decimal('0.0201'), Decimal(0))
    diagnostic('--pairs', '--case', 'space-voyager', '--cap-usd', '0.10')
    assert [req['build'] for req in stand['requests']] == ['a-original', 'b-stage5-1m']


def test_memory_limit_is_reported_even_with_nonempty_answer(stand):
    stand['memory'] = b'2147483648'
    diagnostic('--pairs', '--case', 'space-voyager')
    first = r.LAB / stand['requests'][0]['series']
    assert r.read_json(next(first.glob('*.outcome')))['result'] == 'memory'
    assert len(stand['requests']) == 2
