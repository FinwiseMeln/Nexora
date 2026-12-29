"""Exercise the paid runner entirely offline, using the real reservation code."""
import json
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bench' / 'vane'))
import revision as r  # noqa: E402


@pytest.fixture
def stand(tmp_path, monkeypatch):
    monkeypatch.setenv('VANE_STAGE51_REV', 'k')
    monkeypatch.setenv('VANE_STAGE51', '1')
    monkeypatch.setitem(r.pilot.vane_run.MODE_DEADLINES, 'quality', 300)
    monkeypatch.setattr(r, 'LAB', tmp_path)
    monkeypatch.setattr(r.pilot.vane_run, 'LEDGER_FILE', tmp_path / 'old.json')
    monkeypatch.chdir(r.pilot.HERE)
    cases = r.pilot.vane_run.load_cases()
    calls = []

    def docker(*args):
        if args[0] == 'image' or args[0] == 'inspect':
            return 'test-image'
        if args[0] == 'logs':
            return "vane_research_end {\n  calls: 3,\n  reason: 'budget'\n}\nprivate text"
        if 'exec' in args:
            return '1 1 0' if 'VANE_STAGE51' in args[-1] else 'ready'
        assert 'up' in args and args[-1] == 'vane'
        return ''

    def response(cmd, **_kwargs):
        if 'cat' in cmd:
            return b'1024'
        assert 'bridge' in cmd and 'exec' in cmd
        item, = (tmp_path / ('stage51-stability-' + r.os.environ['VANE_STAGE51_REV'])).glob('ledger.json')
        ident = json.loads(item.read_bytes())['reserved'][-1]
        series, build, mode, case, repeat = ident.split('__')
        calls.append(ident)
        return json.dumps({
            'series': series, 'build': build, 'case': case, 'mode': mode, 'repeat': int(repeat[1:]),
            'attempt_id': ident, 'answer': 'text', 'http': 200, 'input': {'query': cases[case]['question']},
            'profile': {'deadline': 300, 'searches': 27, 'calls': 50}, 'searches': [], 'seconds': 1,
            'calls': [{'model': r.MODEL, 'usage': {'total_tokens': 100}, 'provider': 'tokenharbor'}],
            'calls_with_usage': 1, 'actual_model': r.MODEL, 'estimated_cost_usd': 0.02,
        }).encode()

    monkeypatch.setattr(r, 'docker', docker)
    monkeypatch.setattr(r.pilot.subprocess, 'check_output', response)
    return calls


def execute(command):
    with r.exclusive_stand():
        r.run(r.parse_args(command.split()))


def test_resume_select_and_isolate(stand, monkeypatch):
    pair = 'pair --case backup-5sent --mode quality'
    with pytest.raises(SystemExit):
        execute(pair)
    execute('quality --limit 1')
    assert len(stand) == 1
    with pytest.raises(RuntimeError, match='all three'):
        execute(pair + ' --quality-reviewed')
    execute('quality')
    execute('quality')
    execute(pair + ' --quality-reviewed --limit 2')
    assert len(set(stand)) == len(stand) == 5
    assert not (r.LAB / 'old.json').exists()
    log = (r.LAB / 'stage51-stability-k' / (stand[0] + '.log')).read_text()
    assert 'budget' in log and 'private' not in log
    monkeypatch.setenv('VANE_STAGE51_REV', 'l')
    with pytest.raises(RuntimeError, match='all three'):
        execute(pair + ' --quality-reviewed')
    with pytest.raises(RuntimeError, match='budget'):
        execute('quality --cap-usd 0.105')
    execute('quality --limit 1 --cap-usd 0.15')
    assert stand[-1].startswith('stage51-stability-l__b-stage5-1l__')
    assert stand[-1].endswith('__r1')
    assert r.accounting(r.LAB / 'stage51-stability-l', r.Decimal('0.15'))[1] == r.Decimal('0.03')


def test_frozen_inputs_and_unmatched_reservations(stand, monkeypatch):
    execute('quality --limit 1')
    monkeypatch.setattr(r, 'INPUTS', r.INPUTS[:-1])
    with pytest.raises(RuntimeError, match='Frozen inputs'):
        execute('quality')
    out = r.LAB / 'stage51-stability-k'
    (out / 'extra.reserved').touch()
    with pytest.raises(RuntimeError, match='Unaccounted'):
        execute('quality')
    assert len(stand) == 1


def test_reject_incomplete_usage(stand):
    execute('quality --limit 1')
    path = r.LAB / 'stage51-stability-k' / (stand[0] + '.json')
    record = json.loads(path.read_bytes())
    record['calls_with_usage'] = 0
    path.write_text(json.dumps(record))
    with pytest.raises(RuntimeError, match='verify usage'):
        execute('quality')
    assert len(stand) == 1


@pytest.mark.parametrize('rev', ['j', '../live', 'k:v', ''])
def test_protect_existing_runs(stand, monkeypatch, rev):
    monkeypatch.setenv('VANE_STAGE51_REV', rev)
    with pytest.raises(ValueError, match='VANE_STAGE51_REV'):
        execute('quality')
    assert not stand
