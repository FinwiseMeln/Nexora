"""Run a separate diagnostic or a reviewed transfer after all 18 stage 5.1 controls.

From webui/bench/vane set VANE_STAGE51=1 and VANE_STAGE51_REV to the tested revision.
After checking tariff, start the bridge with the additional files:
  docker compose -p nexora-stage51 -f compose.yaml -f compose.stage51.yaml -f compose.stage51-revision.yaml -f compose.transfer.yaml up -d --no-deps --force-recreate bridge

For an independent batch use these commands, then repeat with balanced and quality:
  python -B transfer.py --diagnostic --pairs --mode speed --check-only
  python -B transfer.py --diagnostic --pairs --mode speed --cap-usd 0.50
Filter pairs with --case space-voyager, or omit --pairs for one candidate (--baseline for original).
Cap is cumulative for stage 5.1. A repeat skips recorded attempts, including failures.

Only for the manual USPSTF transfer, after checking the 18 controls:
  python -B transfer.py --mode quality --reviewed
Repeat for balanced and speed. Restore the standard bridge before another control series:
  docker compose -p nexora-stage51 -f compose.yaml -f compose.stage51.yaml -f compose.stage51-revision.yaml up -d --no-deps --force-recreate bridge
"""
import argparse
from contextlib import chdir, contextmanager
from decimal import Decimal, ROUND_CEILING
import hashlib
import json
import os
import re

import revision as r

CAP = Decimal('0.50')
FILES = [*r.FILES, 'compose.transfer.yaml']
QUESTION_SHA256 = 'd8bfa3dc419cdeff120f3dc0556a668280a9541fc2e240d44a510ad01ccd4255'
CASE = 'uspstf-osteoporosis-65'
ORIGINAL = 'itzcrazykns1337/vane@sha256:a8555014a50eb23712ff3e49653872deb7517b44a72801440f136481eb436951'
ORIGINAL_BOOT_SHA = '4732291e09b52372dcbefdc50caa20c3402c33f948041a247451c6d4212f83f6'
ORIGINAL_L12_SHA = '4c0fd1b5e1db20e8bae790e9670ea430829013feef78e608e97a9792fe888ffc'
CASE_FILE = r.pilot.HERE / 'transfer_cases.json'


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verify_series(folder, build, cases, repeats, snapshot, *, complete):
    rows, remaining = r.accounting(folder, CAP)
    expected = {r.pilot.vane_run.make_attempt_id(folder.name, build, mode, cid, n): (case, mode, n)
                for cid, case in cases.items() for mode in r.pilot.PLAN_MODES for n in repeats}
    if not rows.keys() <= expected.keys() or (complete and rows.keys() != expected.keys()):
        raise RuntimeError('Expected the full 18 controls and only the planned transfer attempts')
    if rows:
        ledger = r.read_json(folder / 'ledger.json')
        if ledger['failed'] or len(ledger['completed']) != len(rows):
            raise RuntimeError('Review failed or duplicate attempts in ' + folder.name)
    files = r.FILES if complete else FILES
    hashes = {name: snapshot[name] for name in ['bridge.py', 'evidence_cases.json', 'pilot.py', *files]}
    for ident, row in rows.items():
        case, mode, n = expected[ident]
        reserved = r.read_json(folder / (ident + '.reserved'))
        if (reserved['attempt_id'] != ident or reserved['question_sha256'] != case['computed_sha256']
                or reserved['target_model'] != r.MODEL or reserved['mode'] != mode
                or reserved['hashes'] != hashes
                or (row['build'], row['case'], row['mode'], row['repeat']) != (build, case['id'], mode, n)
                or row['input']['sources'] != case['sources'] or row['input']['optimizationMode'] != mode
                or row['provider'] != 'tokenharbor' or not row['tokenharbor_direct']
                or any(call.get('http') != 200 for call in row['calls'])):
            raise RuntimeError('Attempt differs from the frozen plan: ' + ident)
        r.check_result(row, case['question'])
    return rows, remaining


def check_mounts(snapshot):
    for name in ('compose.transfer.yaml', 'transfer.py', 'transfer_cases.json', 'transfer_bridge.py'):
        snapshot[name] = digest(r.pilot.HERE / name)
    mounted = r.docker(*r.COMPOSE, '-f', 'compose.transfer.yaml', 'exec', '-T', 'bridge', 'python', '-B', '-c',
                       "import hashlib,os,pathlib; p=pathlib.Path(os.environ['VANE_CASES_PATH']); "
                       "print(' '.join(hashlib.sha256(path.read_bytes()).hexdigest() for path in "
                       "[p, pathlib.Path('/app/transfer_bridge.py'), pathlib.Path('/app/bridge.py')]) "
                       "if str(p)=='/lab/transfer_cases.json' else '')")
    if mounted.split() != [snapshot[n] for n in ('transfer_cases.json', 'transfer_bridge.py', 'bridge.py')]:
        raise RuntimeError('Start the matching transfer bridge and case file')


def lock_inputs(out, snapshot, check_only=False):
    path = out / 'frozen.json'
    if not path.exists():
        if (out / 'ledger.json').exists():
            raise RuntimeError('Missing frozen transfer inputs')
        if check_only:
            return
        out.mkdir(exist_ok=True)
        with path.open('x', encoding='utf8') as file:
            json.dump(snapshot, file, indent=2)
    if r.read_json(path) != snapshot:
        raise RuntimeError('Frozen transfer inputs changed')


def verify_inputs(base, out, build):
    original = base / 'frozen.json'
    if not original.is_file():
        raise RuntimeError('Missing frozen controls')
    # Existing snapshots are only compared. Never create a snapshot for the controls.
    image = r.freeze(base, build)
    snapshot = r.read_json(original)
    cases = r.pilot.vane_run.load_cases()
    verify_series(base, build, {cid: cases[cid] for cid in r.pilot.PLAN_CASES},
                  r.pilot.PLAN_REPEATS, snapshot, complete=True)
    snapshot['controls_frozen_sha256'] = digest(original)
    check_mounts(snapshot)
    lock_inputs(out, snapshot)
    return image, snapshot


def revision():
    rev = os.environ.get('VANE_STAGE51_REV', '')
    if not re.fullmatch('[k-z]|[a-z]{2}', rev):
        raise RuntimeError('Set VANE_STAGE51_REV to the tested revision')
    runner = r.pilot.vane_run
    if os.environ.get('VANE_STAGE51') != '1' or runner.MODE_DEADLINES['quality'] != 300:
        raise RuntimeError('Set VANE_STAGE51=1 before starting')
    return rev


def run(mode):
    rev = revision()
    runner = r.pilot.vane_run
    base = r.LAB / ('stage51-stability-' + rev)
    # The stage51-stability- prefix includes this independent ledger in revision.accounting.
    out = r.LAB / (base.name + '-transfer')
    build = 'b-stage5-1' + rev
    cases = {CASE: runner.load_cases(CASE_FILE)[CASE]}
    if (cases[CASE].get('question_sha256') != QUESTION_SHA256
            or cases[CASE]['sources'] != ['web', 'academic']):
        raise RuntimeError('Transfer question or sources changed')
    image, snapshot = verify_inputs(base, out, build)
    rows, remaining = verify_series(out, build, cases, [1], snapshot, complete=False)
    key = runner.make_attempt_id(out.name, build, mode, CASE, 1)
    if key in rows:
        print('SKIP', key, 'remaining', remaining)
        return
    if remaining < Decimal('0.01'):
        raise RuntimeError('Insufficient remaining stage 5.1 budget')
    r.restart(image)
    previous = runner.LEDGER_FILE
    runner.LEDGER_FILE = out / 'ledger.json'
    r.pilot.PROJECTS[build] = dict(project=r.PROJECT, compose=FILES)
    try:
        print('START', key, 'remaining', remaining, flush=True)
        r.pilot.execute_one(out.name, build, cases[CASE], mode, 1, r.MODEL, 3, out, float(remaining))
        r.save_log(out / (key + '.log'))
    finally:
        runner.LEDGER_FILE = previous
        r.pilot.PROJECTS.pop(build, None)
    rows, remaining = verify_series(out, build, cases, [1], snapshot, complete=False)
    if key not in rows or remaining < 0:
        raise RuntimeError('Check the transfer attempt and total cost')
    print('DONE', key, 'remaining', remaining, flush=True)


def charges(row):
    """Verify the bridge's measured subtotal and reserve full price for missing SSE usage."""
    ident = row['attempt_id']
    calls = row.get('calls')
    if (not isinstance(calls, list) or row.get('target_model') != r.MODEL or row.get('provider') != 'tokenharbor'
            or row.get('provider_switches') or row.get('quota_status') or not row.get('tokenharbor_direct')):
        raise RuntimeError('Cannot verify provider for ' + ident)
    if not calls:
        # An original-image preflight can fail at Vane before any provider contact.
        expected = dict(build='a-original', http=500, failure='HTTPStatusError', attempts=[],
                        provider_switches=[], actual_model=None, calls_with_usage=0,
                        usage_totals=None, estimated_cost_usd=None)
        if (row.get('blocked') or row.get('answer') or row.get('tokenharbor_direct') is not True
                or any(k not in row or row[k] != v for k, v in expected.items())):
            raise RuntimeError('Cannot verify no provider contact for ' + ident)
        return Decimal(0), Decimal(0)
    # The bridge rejects a cost-limited call before setting model/provider or contacting the provider.
    if row.get('blocked') == 'cost_limit' and not any(k in calls[-1] for k in ('model', 'provider', 'http', 'usage')):
        if len(row.get('attempts', [])) != len(calls) - 1 or not calls[-1].get('reserve_usd', 0) > 0:
            raise RuntimeError('Cannot verify unsent call for ' + ident)
        calls = calls[:-1]
    if calls and row.get('actual_model') != r.MODEL:
        raise RuntimeError('Unexpected model for ' + ident)
    totals = dict.fromkeys(('prompt_tokens', 'completion_tokens', 'cached_tokens', 'total_tokens'), 0)
    measured = 0
    reserve = Decimal(0)
    for call in calls:
        if call.get('model') != r.MODEL or call.get('provider') != 'tokenharbor' or call.get('http') != 200:
            raise RuntimeError('Provider error for ' + ident)
        usage = call.get('usage')
        if not usage:
            value = Decimal(call.get('reserve_usd') or 0)
            if not value.is_finite() or value <= 0:
                raise RuntimeError('Missing usage and valid reserve for ' + ident)
            reserve += value.quantize(Decimal('0.00000001'), rounding=ROUND_CEILING)
            continue
        if (any(type(usage.get(k)) is not int or usage[k] < 0 for k in totals)
                or usage['cached_tokens'] > usage['prompt_tokens'] or not usage['total_tokens']
                or usage['total_tokens'] != usage['prompt_tokens'] + usage['completion_tokens']):
            raise RuntimeError('Invalid token counts for ' + ident)
        measured += 1
        for k in totals:
            totals[k] += usage[k]
    if row.get('calls_with_usage') != measured or row.get('usage_totals') != (totals if measured else None):
        raise RuntimeError('Invalid usage subtotal for ' + ident)
    price = row.get('estimated_cost_usd')
    if not measured and price is None:
        return Decimal(0), reserve
    window = row.get('pricing_window')
    if window not in ('standard', 'off_peak') or price is None or not Decimal(price).is_finite() or price <= 0:
        raise RuntimeError('Unknown cost for ' + ident)
    cached = totals['cached_tokens']
    dollars = ((totals['prompt_tokens'] - cached) * Decimal('0.15') + cached * Decimal('0.003')
               + totals['completion_tokens'] * Decimal('0.60')) / (2_000_000 if window == 'off_peak' else 1_000_000)
    if abs(price - dollars) > Decimal('0.000000005'):
        raise RuntimeError('Inconsistent cost for ' + ident)
    return price, reserve


def diagnostic_accounting(cap):
    """Reconcile each stage 5.1 ledger against its files, without repairing old records."""
    records = {}
    spent = extra = Decimal(0)
    for folder in [r.LAB / 'stage51-live', *r.LAB.glob('stage51-stability-*')]:
        if not folder.is_dir():
            continue
        path = folder / 'ledger.json'
        ledger = r.read_json(path) if path.exists() else dict(reserved=[], completed=[], failed=[])
        ids = set(ledger['reserved'])
        finished = ledger['completed'] + ledger['failed']
        if (len(ids) != len(ledger['reserved']) or len(ids) != len(finished) or ids != set(finished)
                or ids != {p.stem for p in folder.glob('*.reserved')}
                or ids != {p.stem for p in folder.glob('*__r*.json')}):
            raise RuntimeError('Unaccounted attempt in ' + folder.name)
        for key in ids:
            row = r.read_json(folder / (key + '.json'))
            reservation = r.read_json(folder / (key + '.reserved'))
            expected = r.pilot.vane_run.make_attempt_id(folder.name, row['build'], row['mode'], row['case'], row['repeat'])
            ok = bool(row.get('answer')) and not row.get('blocked') and not row.get('failure')
            if (key != expected or key != row['attempt_id'] or key != reservation['attempt_id']
                    or row['series'] != folder.name or ok != (key in ledger['completed'])
                    or reservation['mode'] != row['mode'] or reservation['target_model'] != r.MODEL
                    or reservation['provider'] != 'tokenharbor' or reservation['question_sha256'] !=
                    r.pilot.vane_run.sha256_text(row['input']['query'])):
                raise RuntimeError('Wrong reservation or identity for ' + key)
            cost, reserved = charges(row)
            spent += cost
            extra += reserved
            records[key] = row
    return records, cap - spent - extra, extra


def diagnostic_inputs(base, build):
    snapshot = {name: digest(r.pilot.HERE / name) for name in r.INPUTS}
    candidate = r.docker('image', 'inspect', 'nexora-vane:' + build, '--format', '{{.Id}}')
    bridge = r.docker('inspect', '--format', '{{.Image}}', r.PROJECT + '-bridge-1')
    profile = r.docker(*r.COMPOSE, 'exec', '-T', 'bridge', 'python', '-B', '-c',
                       "import os;print(' '.join(os.getenv(k,'?') for k in "
                       "['VANE_STAGE51','VANE_TOKENHARBOR_DIRECT','VANE_FREE_ONLY']))")
    if profile != '1 1 0' or not candidate or not bridge:
        raise RuntimeError('Start the stage 5.1 direct bridge')
    original = base / 'frozen.json'
    if original.exists():
        if r.read_json(original) != dict(snapshot, build=build, image=candidate, bridge=bridge, model=r.MODEL):
            raise RuntimeError('Frozen control inputs changed')
        snapshot['controls_frozen_sha256'] = digest(original)
    elif (base / 'ledger.json').exists():
        raise RuntimeError('Missing original control snapshot')
    baseline = r.docker('image', 'inspect', ORIGINAL, '--format', '{{.Id}}')
    snapshot['../../vane/boot.sh'] = digest(r.pilot.HERE / '../../vane/boot.sh')
    snapshot['boot-original-l12.sh'] = digest(r.pilot.HERE / 'boot-original-l12.sh')
    if (not baseline or baseline == candidate or snapshot['../../vane/boot.sh'] != ORIGINAL_BOOT_SHA
            or snapshot['boot-original-l12.sh'] != ORIGINAL_L12_SHA):
        raise RuntimeError('Unexpected original image or boot script')
    check_mounts(snapshot)
    return dict(snapshot, baseline=baseline, candidate=candidate, original_ref=ORIGINAL,
                bridge=bridge, model=r.MODEL, candidate_build=build)


@contextmanager
def diagnostic_project(build, folder):
    """Use the same bridge, resetting only Vane on every attempt."""
    runner = r.pilot.vane_run
    settings = {'VANE_TRANSFER_IMAGE': ORIGINAL if build == 'a-original' else 'nexora-vane:' + build,
                'VANE_TRANSFER_BOOT': 'boot-original-l12.sh' if build == 'a-original' else '../../vane/boot-src.sh'}
    saved = {k: os.environ.get(k) for k in settings}
    old_ledger, compose = runner.LEDGER_FILE, r.COMPOSE
    try:
        os.environ.update(settings)
        r.COMPOSE = [*compose, '-f', 'compose.transfer.yaml']
        runner.LEDGER_FILE = folder / 'ledger.json'
        r.pilot.PROJECTS[build] = dict(project=r.PROJECT, compose=FILES)
        yield
    finally:
        runner.LEDGER_FILE, r.COMPOSE = old_ledger, compose
        r.pilot.PROJECTS.pop(build, None)
        for key, value in saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value


def outcome(row):
    if row.get('blocked') in ('deadline', 'calls', 'searches', 'cost_limit'):
        return row['blocked']
    if row.get('blocked'):
        raise RuntimeError('Stop on bridge error: ' + row['blocked'])
    if row.get('peak_bytes', 0) and row['peak_bytes'] >= 1.8 * 1024**3:
        return 'memory'
    if row['seconds'] > row['profile']['deadline']:
        return 'deadline'
    failure = row.get('failure')
    if failure == 'HTTPStatusError' and 500 <= row.get('http', 0) < 600:
        return 'vane_http_' + str(row['http'])
    if failure in ('ReadTimeout', 'WriteTimeout', 'ConnectTimeout', 'PoolTimeout', 'TimeoutError'):
        return 'vane_timeout'
    if failure in ('ReadError', 'RemoteProtocolError'):
        return 'vane_connection_error'
    if not failure and row.get('http') == 200 and not row.get('answer', '').strip():
        return 'empty_answer'
    r.check_result(row, row['input']['query'])
    return 'ok'


def diagnostics(args):
    rev = revision()
    if len(rev) == 1 and rev < 'm':
        raise RuntimeError('Diagnostics require 5.1m or later')
    base = r.LAB / ('stage51-stability-' + rev)
    candidate = 'b-stage5-1' + rev
    runner = r.pilot.vane_run
    cases = runner.load_cases(CASE_FILE)
    if len(cases) != len(r.read_json(CASE_FILE)['cases']):
        raise RuntimeError('Duplicate case identifier')
    cases = {cid: case for cid, case in cases.items() if case['kind'] == 'diagnostic' and cid != CASE}
    if (not 0 < len(cases) <= runner.HARD_LIVE_CAP or (args.case and args.case not in cases)
            or any(not re.fullmatch('[a-z][a-z0-9-]*', cid) or case.get('question_sha256') != case['computed_sha256']
                   or not case['sources'] or set(case['sources']) - {'web', 'academic', 'discussions'}
                   for cid, case in cases.items())):
        raise RuntimeError('Invalid diagnostic cases or requested id')
    snapshot = diagnostic_inputs(base, candidate)
    for path in r.LAB.glob(base.name + '-diagnostic2-*/frozen.json'):
        previous = r.read_json(path)
        if any(previous.get(k) != value for k, value in snapshot.items()):
            raise RuntimeError('Diagnostic series inputs differ across modes or builds')
    rows, remaining, extra = diagnostic_accounting(args.cap_usd)
    print('BUDGET remaining', remaining, 'cap', args.cap_usd, 'reserved for missing usage', extra, flush=True)
    builds = ['a-original', candidate] if args.pairs else ['a-original' if args.baseline else candidate]
    folders, plan = {}, []
    hashes = {name: snapshot[name] for name in [*FILES, 'bridge.py', 'evidence_cases.json', 'pilot.py']}
    for build in builds:
        prefix = base.name + '-diagnostic2' + ('-baseline' if build == 'a-original' else '')
        folder = r.LAB / (prefix + '-' + args.mode)
        image = snapshot['baseline' if build == 'a-original' else 'candidate']
        frozen = dict(snapshot, image=image, build=build, mode=args.mode)
        lock_inputs(folder, frozen, args.check_only)
        folders[build] = folder, frozen
        for key, row in rows.items():
            if row['series'] != folder.name:
                continue
            case = cases.get(row['case'])
            reservation = r.read_json(folder / (key + '.reserved'))
            if (not case or row['build'] != build or row['mode'] != args.mode or row['repeat'] != 1
                    or case['question'] != row['input']['query'] or case['sources'] != row['input']['sources']
                    or reservation['hashes'] != hashes):
                raise RuntimeError('Unexpected previous diagnostic attempt: ' + key)
            if outcome(row) == 'cost_limit':
                path = folder / (key + '.outcome')
                if not path.is_file() or args.cap_usd <= Decimal(r.read_json(path)['cap_usd']):
                    raise RuntimeError('Prior cost_limit needs a larger cumulative cap')
    for index, (cid, case) in enumerate(cases.items()):
        if args.case and args.case != cid:
            continue
        for build in builds[::-1] if index % 2 else builds:
            folder, frozen = folders[build]
            key = runner.make_attempt_id(folder.name, build, args.mode, cid, 1)
            if key not in rows:
                plan.append((key, folder, frozen, case))
    print('PENDING', len(plan), 'mode', args.mode, flush=True)
    if plan and remaining < Decimal('0.01'):
        raise RuntimeError('Insufficient stage 5.1 budget')
    if args.check_only:
        return
    for key, folder, frozen, case in plan:
        if remaining < Decimal('0.01'):
            raise RuntimeError('Insufficient stage 5.1 budget')
        if diagnostic_inputs(base, candidate) != snapshot or r.read_json(folder / 'frozen.json') != frozen:
            raise RuntimeError('Diagnostic inputs changed mid-batch')
        build = frozen['build']
        with diagnostic_project(build, folder):
            r.restart(frozen['image'])
            print('START', key, 'remaining', remaining, flush=True)
            r.pilot.execute_one(folder.name, build, case, args.mode, 1, r.MODEL, len(cases), folder,
                                float(min(remaining, CAP)))
            r.save_log(folder / (key + '.log'))
        rows, remaining, extra = diagnostic_accounting(args.cap_usd)
        row = rows[key]
        if remaining < 0 or row['input']['query'] != case['question'] or row['input']['sources'] != case['sources']:
            raise RuntimeError('Budget or diagnostic case mismatch: ' + key)
        status = outcome(row)
        cost, reserve = charges(row)
        with (folder / (key + '.outcome')).open('x', encoding='utf8') as log:
            json.dump(dict(result=status, measured_usd=str(cost), reserve_usd=str(reserve),
                           remaining_usd=str(remaining), cap_usd=str(args.cap_usd)), log)
        print('RESULT', key, status, 'remaining', remaining, 'reserved for missing usage', extra, flush=True)
        if status == 'cost_limit':
            raise RuntimeError('Stop on bridge cost_limit')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--mode', choices=r.pilot.PLAN_MODES, required=True)
    purpose = parser.add_mutually_exclusive_group(required=True)
    purpose.add_argument('--reviewed', action='store_true', help='Confirm manual review of all 18 controls for USPSTF')
    purpose.add_argument('--diagnostic', action='store_true', help='Separate series for diagnostic cases only')
    variant = parser.add_mutually_exclusive_group()
    variant.add_argument('--pairs', action='store_true', help='Alternate original and candidate in each pair')
    variant.add_argument('--baseline', action='store_true', help='Run just the pinned original image')
    parser.add_argument('--case', help='Single diagnostic id, optional for --pairs')
    parser.add_argument('--cap-usd', type=Decimal, default=CAP, help='Cumulative diagnostic cap including prior 5.1 costs')
    parser.add_argument('--check-only', action='store_true', help='Verify diagnostic inputs and budget without requests')
    args = parser.parse_args(argv)
    if not args.cap_usd.is_finite() or args.cap_usd <= 0:
        parser.error('Set a positive finite cap')
    if args.reviewed and (args.case or args.pairs or args.baseline or args.check_only or args.cap_usd != CAP):
        parser.error('USPSTF takes --reviewed and --mode only')
    if args.diagnostic and not (args.case or args.pairs):
        parser.error('Choose --case or --pairs')
    with chdir(r.pilot.HERE), r.exclusive_stand():
        if args.diagnostic:
            diagnostics(args)
        else:
            run(args.mode)


if __name__ == '__main__':
    main()
