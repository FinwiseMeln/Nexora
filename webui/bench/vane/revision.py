"""Versioned 5.1 runs. Use quality first, then pair after manual review.

From webui/bench/vane, set VANE_STAGE51=1 and VANE_STAGE51_REV=k (or later).
Start bridge with compose.yaml + compose.stage51.yaml + compose.stage51-revision.yaml
in project nexora-stage51. Verify provider tariff before running this paid test.
The USD cap covers all recorded 5.1 runs, including earlier revisions.
"""
import argparse
from contextlib import chdir, contextmanager
from decimal import Decimal
import hashlib
import json
import os
import re
import time

import pilot
from stability import MODEL, PROJECT, docker

LAB = pilot.BASE / 'private' / 'vane-lab'
FILES = ['compose.yaml', 'compose.stage51.yaml', 'compose.stage51-revision.yaml']
COMPOSE = ['compose', '-p', PROJECT, *(item for path in FILES for item in ('-f', path))]
CONTROL = ('aspirin-70', 'quality')
INPUTS = [*FILES, 'pilot.py', 'run.py', 'bridge.py', 'stability.py', 'revision.py',
          'config.json', 'evidence_cases.json', '../../vane/engines.yml', '../../vane/boot-src.sh']


@contextmanager
def exclusive_stand():
    # Shared across revisions, released by the OS on interruption.
    with (LAB / 'stage51.lock').open('a+b') as lock:
        lock.seek(0)
        if os.name == 'nt':
            import msvcrt
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def read_json(path):
    return json.loads(path.read_bytes(), parse_float=Decimal)


def accounting(out, cap):
    """Reconcile identities, not just totals. Never charge an old run against the new attempt count."""
    spent = Decimal(0)
    current = {}
    for folder in [LAB / 'stage51-live', *LAB.glob('stage51-stability-*')]:
        if not folder.is_dir():
            continue
        path = folder / 'ledger.json'
        ledger = read_json(path) if path.exists() else {'reserved': [], 'completed': [], 'failed': []}
        ids = set(ledger['reserved'])
        if (len(ids) != len(ledger['reserved']) or ids != {f.stem for f in folder.glob('*.reserved')}
                or ids != {f.stem for f in folder.glob('*__r*.json')}
                or ids != set(ledger['completed'] + ledger['failed'])):
            raise RuntimeError(f'Unaccounted attempt in {folder.name}')
        for ident in ids:
            row = read_json(folder / (ident + '.json'))
            calls = row.get('calls') or []
            cost = row.get('estimated_cost_usd')
            if (row.get('attempt_id') != ident or row.get('series') != folder.name
                    or row.get('actual_model') != MODEL or not calls or row.get('calls_with_usage') != len(calls)
                    or any(not c.get('usage') or c.get('model') != MODEL or c.get('provider') != 'tokenharbor'
                           for c in calls) or cost is None or cost < 0):
                raise RuntimeError(f'Cannot verify usage for {ident}')
            spent += cost
            if folder == out:
                current[ident] = row
    return current, cap - spent


def check_result(row, question):
    profile = row['profile']
    if (row.get('failure') or row.get('blocked') or row.get('http') != 200 or not row.get('answer', '').strip()
            or row['input']['query'] != question or row.get('provider_switches')
            or not row.get('peak_bytes') or row['peak_bytes'] >= 1.8 * 1024**3
            or row['seconds'] > profile['deadline'] or len(row['calls']) > profile['calls']
            or len(row['searches']) > profile['searches']):
        raise RuntimeError('Review failed attempt: ' + row['attempt_id'])


def freeze(out, build):
    image = docker('image', 'inspect', 'nexora-vane:' + build, '--format', '{{.Id}}')
    bridge = docker('inspect', '--format', '{{.Image}}', PROJECT + '-bridge-1')
    profile = docker(*COMPOSE, 'exec', '-T', 'bridge', 'python', '-B', '-c',
                     "import os;print(' '.join(os.getenv(k,'?') for k in "
                     "['VANE_STAGE51','VANE_TOKENHARBOR_DIRECT','VANE_FREE_ONLY']))")
    if profile != '1 1 0':
        raise RuntimeError('Start bridge with VANE_STAGE51=1 and the evaluation overrides')
    snapshot = {p: hashlib.sha256((pilot.HERE / p).read_bytes()).hexdigest() for p in INPUTS}
    snapshot.update(build=build, image=image, bridge=bridge, model=MODEL)
    path = out / 'frozen.json'
    if not path.exists():
        if (out / 'ledger.json').exists():
            raise RuntimeError('Missing previous frozen inputs')
        with path.open('x', encoding='utf8') as file:
            json.dump(snapshot, file, indent=2)
    if read_json(path) != snapshot:
        raise RuntimeError('Frozen inputs changed. Use a new revision.')
    return image


def restart(image):
    docker(*COMPOSE, 'up', '-d', '--force-recreate', '--no-deps', 'vane')
    if docker('inspect', '--format', '{{.Image}}', PROJECT + '-vane-1') != image:
        raise RuntimeError('Image changed')
    for _ in range(20):
        if docker(*COMPOSE, 'exec', '-T', 'bridge', 'python', '-B', '-c',
                  "import socket\ntry:\n for p in [3000,8080]: socket.create_connection(('vane',p),1).close()"
                  "\n print('ready')\nexcept OSError: pass") == 'ready':
            return
        time.sleep(1)
    raise RuntimeError('Stand not ready')


def save_log(path):
    # Node splits long object summaries across lines. Keep their numeric fields too.
    lines = []
    in_summary = False
    for line in docker('logs', PROJECT + '-vane-1').splitlines():
        if line.startswith(('vane_memory ', 'vane_passages ', 'vane_units ', 'vane_evidence ',
                            'vane_pdf_ms ', 'vane_research_end ')):
            lines.append(line)
            in_summary = line.strip() == 'vane_research_end {'
        elif in_summary and re.fullmatch(r"\s*(?:(?:calls|queries|remaining): -?\d+|reason: '[\w-]+'),?|}", line):
            lines.append(line)
            in_summary = line != '}'
    path.write_text('\n'.join(lines), encoding='utf8')


def run(args):
    rev = os.environ.get('VANE_STAGE51_REV', 'k')
    if not re.fullmatch('[k-z]|[a-z]{2}', rev):
        raise ValueError('Set VANE_STAGE51_REV to k through z, or two lowercase letters')
    if os.environ.get('VANE_STAGE51') != '1' or pilot.vane_run.MODE_DEADLINES['quality'] != 300:
        raise RuntimeError('Set VANE_STAGE51=1 before starting')
    series, build = 'stage51-stability-' + rev, 'b-stage5-1' + rev
    out = LAB / series
    out.mkdir(parents=True, exist_ok=True)
    cases = pilot.vane_run.load_cases()
    case, mode = CONTROL if args.phase == 'quality' else (args.case, args.mode)
    def attempt(pair, n):
        return pilot.vane_run.make_attempt_id(series, build, pair[1], pair[0], n)

    # pilot.py routes all tags newer than 5.1j to the stage 4 ledger by default.
    # Keep this redirect local to the locked command, including its explicit path arguments.
    pilot.PROJECTS[build] = dict(project=PROJECT, compose=FILES)
    previous = pilot.vane_run.LEDGER_FILE
    pilot.vane_run.LEDGER_FILE = out / 'ledger.json'
    try:
        records, remaining = accounting(out, args.cap_usd)
        if args.phase == 'pair':
            for n in pilot.PLAN_REPEATS:
                key = attempt(CONTROL, n)
                if key not in records:
                    raise RuntimeError('Need all three Quality results for this revision')
                check_result(records[key], cases[CONTROL[0]]['question'])
        pending = [n for n in pilot.PLAN_REPEATS if attempt((case, mode), n) not in records]
        for n in pending[:args.limit]:
            if remaining < Decimal('0.01'):
                raise RuntimeError('Stop before total stage 5.1 budget is exhausted')
            image = freeze(out, build)
            restart(image)
            key = attempt((case, mode), n)
            print('START', key, 'remaining', remaining, 'cap', args.cap_usd, flush=True)
            pilot.execute_one(series, build, cases[case], mode, n, MODEL, 18, out, float(remaining))
            save_log(out / (key + '.log'))
            records, remaining = accounting(out, args.cap_usd)
            check_result(records[key], cases[case]['question'])
        print('DONE', series, case, mode, 'remaining', remaining, flush=True)
    finally:
        pilot.vane_run.LEDGER_FILE = previous
        pilot.PROJECTS.pop(build, None)


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('phase', choices=['quality', 'pair'])
    parser.add_argument('--limit', type=int, choices=[1, 2, 3], default=3, help='Maximum NEW attempts')
    parser.add_argument('--cap-usd', type=Decimal, default=Decimal('0.50'), help='Cumulative cap for stage 5.1')
    parser.add_argument('--case', choices=pilot.PLAN_CASES)
    parser.add_argument('--mode', choices=pilot.PLAN_MODES)
    parser.add_argument('--quality-reviewed', action='store_true', help='Confirm manual acceptance of all three controls')
    args = parser.parse_args(argv)
    if not args.cap_usd.is_finite() or args.cap_usd <= 0:
        parser.error('Provide a positive finite cap in USD')
    if args.phase == 'pair':
        if not (args.case and args.mode and args.quality_reviewed) or (args.case, args.mode) == CONTROL:
            parser.error('Select a non-control pair with --case, --mode and --quality-reviewed')
    elif args.case or args.mode or args.quality_reviewed:
        parser.error('Use quality without pair flags')
    return args


if __name__ == '__main__':
    options = parse_args()
    LAB.mkdir(parents=True, exist_ok=True)
    with chdir(pilot.HERE), exclusive_stand():
        run(options)
