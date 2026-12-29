"""Run selected Vane evaluation controls through an isolated Docker Compose project.

Enforces:
- unified evidence_cases.json with question SHA-256 verification
- attempt IDs composed of series/build/mode/case/repeat (no duplicates)
- persistent cross-process live attempt budget (hard cap 36)
- per-mode timeouts aligned with bridge.py (HTTP = deadline+30s, process = deadline+60s)
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
BASE = HERE.parents[1]
CASES_FILE = HERE / 'evidence_cases.json'
LEDGER_FILE = BASE / 'private' / 'vane-lab' / 'attempt_ledger.json'
HARD_LIVE_CAP = 36

MODE_DEADLINES: dict[str, int] = {
    'speed': 90,
    'balanced': 240,
    'quality': 300 if os.environ.get('VANE_STAGE51') == '1' else 1200,
}


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


def load_cases(path: Path = CASES_FILE) -> dict[str, dict[str, Any]]:
    raw = json.loads(path.read_bytes())
    items = raw['cases'] if isinstance(raw, dict) and 'cases' in raw else raw
    cases: dict[str, dict[str, Any]] = {}
    for item in items:
        cid = str(item['id'])
        expected = item.get('question_sha256') or ''
        actual = sha256_text(item['question'])
        if expected and expected != actual:
            raise ValueError(f'Question hash drift for case {cid}: expected {expected}, got {actual}')
        item = {**item, 'computed_sha256': actual}
        cases[cid] = item
    return cases


def make_attempt_id(series: str, build: str, mode: str, case_id: str, repeat: int) -> str:
    return f'{series}__{build}__{mode}__{case_id}__r{repeat}'


def reserve_in_ledger(attempt_id: str, max_total_live: int, ledger_path: Path = LEDGER_FILE) -> dict[str, Any]:
    if max_total_live > HARD_LIVE_CAP:
        raise ValueError(f'Refusing max_total_live={max_total_live} > hard cap {HARD_LIVE_CAP}')
    ledger_path.parent.mkdir(parents=True, exist_ok=True)
    if ledger_path.exists():
        ledger = json.loads(ledger_path.read_text('utf-8'))
    else:
        ledger = {'hard_cap': HARD_LIVE_CAP, 'reserved': [], 'completed': [], 'failed': []}
    if attempt_id in ledger['reserved']:
        raise ValueError(f'Duplicate attempt refused: {attempt_id}')
    if len(ledger['reserved']) >= max_total_live:
        raise ValueError(f'Live budget exhausted: {len(ledger["reserved"])}/{max_total_live}')
    ledger['reserved'].append(attempt_id)
    tmp = ledger_path.with_suffix('.tmp')
    tmp.write_text(json.dumps(ledger, indent=2, ensure_ascii=False), encoding='utf-8')
    tmp.replace(ledger_path)
    return ledger


def mark_ledger(attempt_id: str, ok: bool, ledger_path: Path = LEDGER_FILE) -> None:
    ledger = json.loads(ledger_path.read_text('utf-8'))
    bucket = 'completed' if ok else 'failed'
    if attempt_id not in ledger[bucket]:
        ledger[bucket].append(attempt_id)
    tmp = ledger_path.with_suffix('.tmp')
    tmp.write_text(json.dumps(ledger, indent=2, ensure_ascii=False), encoding='utf-8')
    tmp.replace(ledger_path)


def compute_timeouts(mode: str) -> tuple[int, int, int]:
    deadline = MODE_DEADLINES[mode]
    return deadline, deadline + 30, deadline + 60


def build_exec_script(case_id: str, body: dict[str, Any], http_timeout: int) -> str:
    encoded = json.dumps(body, ensure_ascii=True)
    return (
        'import httpx, json; '
        f'r=httpx.post("http://127.0.0.1:4000/control/{case_id}", '
        f'json=json.loads({encoded!r}), timeout={http_timeout}); '
        'r.raise_for_status(); print(r.text)'
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('cases', nargs='+')
    parser.add_argument('--live', action='store_true')
    parser.add_argument('--series', required=True)
    parser.add_argument('--build', required=True)
    parser.add_argument('--mode', required=True, choices=tuple(MODE_DEADLINES.keys()))
    parser.add_argument('--repeats', type=int, default=1)
    parser.add_argument('--repeat-start', type=int, default=1)
    parser.add_argument('--sources', nargs='*', choices=('web', 'academic', 'discussions'))
    parser.add_argument('--chat-model', default='search-primary')
    parser.add_argument('--embedding-model', default='Xenova/paraphrase-multilingual-MiniLM-L12-v2')
    parser.add_argument('--max-total-live', type=int, default=0)
    parser.add_argument('--compose-file', action='append', default=[])
    parser.add_argument('--project', default='iishko-vane-eval')
    args = parser.parse_args()

    if not args.live or args.max_total_live <= 0:
        parser.error('Explicit --live and --max-total-live > 0 required (default live limit is 0)')
    if args.max_total_live > HARD_LIVE_CAP:
        parser.error(f'--max-total-live cannot exceed {HARD_LIVE_CAP}')

    cases = load_cases()
    for cid in args.cases:
        if cid not in cases:
            parser.error(f'Unknown case id: {cid}')

    deadline, http_timeout, proc_timeout = compute_timeouts(args.mode)
    out_dir = BASE / 'private' / 'vane-lab' / args.series
    out_dir.mkdir(parents=True, exist_ok=True)

    compose_files = args.compose_file or [str(HERE / 'compose.yaml')]
    compose = ['docker', 'compose', '-p', args.project]
    for cf in compose_files:
        compose.extend(['-f', cf])

    hash_inputs = [HERE / 'bridge.py', CASES_FILE, Path(__file__), *[Path(cf) for cf in compose_files]]
    hashes = {f.name: hashlib.sha256(f.read_bytes()).hexdigest() for f in hash_inputs if f.exists()}

    for cid in args.cases:
        case_def = cases[cid]
        sources = args.sources if args.sources is not None else list(case_def.get('sources', ['web']))
        for offset in range(args.repeats):
            repeat = args.repeat_start + offset
            attempt_id = make_attempt_id(args.series, args.build, args.mode, cid, repeat)
            reserved_file = out_dir / f'{attempt_id}.reserved'
            result_file = out_dir / f'{attempt_id}.json'
            if reserved_file.exists() or result_file.exists():
                raise SystemExit(f'Attempt already exists: {attempt_id}')

            reserve_in_ledger(attempt_id, args.max_total_live)
            with reserved_file.open('x', encoding='utf-8') as out:
                json.dump(
                    {
                        'attempt_id': attempt_id,
                        'question_sha256': case_def['computed_sha256'],
                        'mode': args.mode,
                        'deadline': deadline,
                        'http_timeout': http_timeout,
                        'proc_timeout': proc_timeout,
                        'hashes': hashes,
                    },
                    out,
                    indent=2,
                    ensure_ascii=False,
                )

            payload = {
                'series': args.series,
                'build': args.build,
                'mode': args.mode,
                'repeat': repeat,
                'sources': sources,
                'chat_model': args.chat_model,
                'embedding_model': args.embedding_model,
                'free_only': True,
            }
            code = build_exec_script(cid, payload, http_timeout)
            try:
                response = subprocess.check_output(
                    [*compose, 'exec', '-T', 'bridge', 'python', '-B', '-c', code],
                    timeout=proc_timeout,
                )
                record = json.loads(response)
            except (subprocess.SubprocessError, ValueError) as exc:
                record = {
                    'attempt_id': attempt_id,
                    'case': cid,
                    'mode': args.mode,
                    'repeat': repeat,
                    'failure': type(exc).__name__,
                }
                with result_file.open('x', encoding='utf-8') as out:
                    json.dump(record, out, indent=2, ensure_ascii=False)
                mark_ledger(attempt_id, ok=False)
                raise SystemExit(f'Attempt failed: {attempt_id} ({type(exc).__name__})')

            if record.get('input', {}).get('query') != case_def['question']:
                mark_ledger(attempt_id, ok=False)
                raise ValueError(f'Runtime question mismatch for {attempt_id}')

            ok = bool(record.get('answer')) and not record.get('blocked') and not record.get('failure')
            with result_file.open('x', encoding='utf-8') as out:
                json.dump(record, out, indent=2, ensure_ascii=False)
            mark_ledger(attempt_id, ok=ok)
            print(
                attempt_id,
                record.get('seconds'),
                len(record.get('calls', [])),
                len(record.get('searches', [])),
                len(record.get('sources', [])),
                len(record.get('answer', '')),
                record.get('actual_model'),
                record.get('failure'),
                flush=True,
            )
            if not ok:
                raise SystemExit(f'Review attempt before continuing: {attempt_id}')


if __name__ == '__main__':
    main()
