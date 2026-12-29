"""Stage 4 paired live pilot runner (direct Token Harbor only, NO ReformBoss).

Runs 36 attempts max in strict pairs:
  (b-stage0, b-stages1-3) for each (case, mode, repeat) using the EXACT SAME model.

Model priority (switches allowed ONLY between pairs on 402/429 quota exhaustion):
  1. deepseek-v4.1-flash-1214
  2. subq-savant-1.5
  3. deepseek-v4.1-flash:free
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
BASE = HERE.parents[1]
sys.path.insert(0, str(HERE))
import run as vane_run  # noqa: E402

MODEL_PRIORITY = [
    'deepseek-v4.1-flash-1214',
    'subq-savant-1.5',
    'deepseek-v4.1-flash:free',
]

PROJECTS = {
    'b-stage0': {'project': 'nexora-pilot-b0', 'compose': [str(HERE / 'compose.yaml'), str(HERE / 'compose.pilot-b0.yaml')]},
    'b-stages1-3': {'project': 'nexora-pilot-b13', 'compose': [str(HERE / 'compose.yaml'), str(HERE / 'compose.pilot-b13.yaml')]},
}

PLAN_CASES = ['backup-5sent', 'aspirin-70']
PLAN_MODES = ['speed', 'balanced', 'quality']
PLAN_REPEATS = [1, 2, 3]


def read_memory_peak(project: str) -> int | None:
    try:
        out = subprocess.check_output(
            ['docker', 'compose', '-p', project, 'exec', '-T', 'vane', 'cat', '/sys/fs/cgroup/memory.peak'],
            timeout=10,
            stderr=subprocess.DEVNULL,
        ).decode().strip()
        return int(out)
    except (subprocess.SubprocessError, ValueError):
        return None


def read_memory_current(project: str) -> int | None:
    try:
        out = subprocess.check_output(
            ['docker', 'compose', '-p', project, 'exec', '-T', 'vane', 'cat', '/sys/fs/cgroup/memory.current'],
            timeout=10,
            stderr=subprocess.DEVNULL,
        ).decode().strip()
        return int(out)
    except (subprocess.SubprocessError, ValueError):
        return None


def execute_one(
    series: str,
    build: str,
    case_def: dict[str, Any],
    mode: str,
    repeat: int,
    target_model: str,
    max_total_live: int,
    out_dir: Path,
    remaining_usd: float = 0,
) -> dict[str, Any]:
    cid = str(case_def['id'])
    sources = list(case_def.get('sources', ['web']))
    proj = PROJECTS[build]['project']
    compose_files = PROJECTS[build]['compose']
    compose = ['docker', 'compose', '-p', proj]
    for cf in compose_files:
        compose.extend(['-f', cf])

    deadline, http_timeout, proc_timeout = vane_run.compute_timeouts(mode)
    attempt_id = vane_run.make_attempt_id(series, build, mode, cid, repeat)
    reserved_file = out_dir / f'{attempt_id}.reserved'
    result_file = out_dir / f'{attempt_id}.json'

    if result_file.exists():
        print(f'SKIP existing result: {attempt_id}', flush=True)
        return json.loads(result_file.read_text('utf-8'))

    ledger = out_dir / 'ledger.json' if build in (
        'b-stage5-1', 'b-stage5-1b', 'b-stage5-1c', 'b-stage5-1d', 'b-stage5-1e',
        'b-stage5-1f', 'b-stage5-1g', 'b-stage5-1h', 'b-stage5-1i', 'b-stage5-1j',
    ) else vane_run.LEDGER_FILE
    vane_run.reserve_in_ledger(attempt_id, max_total_live, ledger)
    mem_before = read_memory_current(proj)
    peak_before = read_memory_peak(proj)

    hashes = {
        Path(p).name: hashlib.sha256(Path(p).read_bytes()).hexdigest()
        for p in [str(HERE / 'bridge.py'), str(HERE / 'evidence_cases.json'), __file__, *compose_files]
        if Path(p).exists()
    }
    with reserved_file.open('x', encoding='utf-8') as out:
        json.dump(
            {
                'attempt_id': attempt_id,
                'target_model': target_model,
                'provider': 'tokenharbor',
                'question_sha256': case_def['computed_sha256'],
                'mode': mode,
                'deadline': deadline,
                'http_timeout': http_timeout,
                'proc_timeout': proc_timeout,
                'mem_before_bytes': mem_before,
                'peak_before_bytes': peak_before,
                'hashes': hashes,
            },
            out,
            indent=2,
            ensure_ascii=False,
        )

    payload = {
        'remaining_usd': remaining_usd,
        'series': series,
        'build': build,
        'mode': mode,
        'repeat': repeat,
        'sources': sources,
        'chat_model': 'search-primary',
        'target_model': target_model,
        'tokenharbor_direct': True,
        'free_only': target_model.endswith(':free'),
        'embedding_model': 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
    }
    code = vane_run.build_exec_script(cid, payload, http_timeout)
    t0 = time.monotonic()
    try:
        raw = subprocess.check_output(
            [*compose, 'exec', '-T', 'bridge', 'python', '-B', '-c', code],
            timeout=proc_timeout,
        )
        record = json.loads(raw)
    except (subprocess.SubprocessError, ValueError) as exc:
        record = {
            'attempt_id': attempt_id,
            'series': series,
            'build': build,
            'case': cid,
            'mode': mode,
            'repeat': repeat,
            'target_model': target_model,
            'provider': 'tokenharbor',
            'failure': type(exc).__name__,
            'seconds': round(time.monotonic() - t0, 3),
        }

    record['mem_before_bytes'] = mem_before
    record['mem_after_bytes'] = read_memory_current(proj)
    record['peak_bytes'] = read_memory_peak(proj)

    ok = bool(record.get('answer')) and not record.get('blocked') and not record.get('failure')
    with result_file.open('x', encoding='utf-8') as out:
        json.dump(record, out, indent=2, ensure_ascii=False)
    vane_run.mark_ledger(attempt_id, ok=ok, ledger_path=ledger)

    peak_mib = round(record['peak_bytes'] / (1024 * 1024), 1) if record.get('peak_bytes') else None
    print(
        f'{attempt_id} | model={record.get("actual_model") or target_model} '
        f'| {record.get("seconds")}s | calls={len(record.get("calls", []))} '
        f'| srch={len(record.get("searches", []))} | src={len(record.get("sources", []))} '
        f'| fail_src={len(record.get("failed_sources", []))} '
        f'| len={len(record.get("answer", ""))} | tok={record.get("usage_totals")} '
        f'| cost=${record.get("estimated_cost_usd")} | peak={peak_mib}MiB '
        f'| err={record.get("failure") or record.get("blocked") or "ok"}',
        flush=True,
    )
    return record


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--series', default='stage4-pilot')
    parser.add_argument('--max-total-live', type=int, default=36)
    parser.add_argument('--cases', nargs='+', default=PLAN_CASES)
    parser.add_argument('--modes', nargs='+', default=PLAN_MODES)
    parser.add_argument('--repeats', nargs='+', type=int, default=PLAN_REPEATS)
    parser.add_argument('--start-model', default=MODEL_PRIORITY[0], choices=MODEL_PRIORITY)
    args = parser.parse_args()

    if args.max_total_live > 36:
        raise SystemExit('Hard cap is 36 attempts')

    cases = vane_run.load_cases()
    out_dir = BASE / 'private' / 'vane-lab' / args.series
    out_dir.mkdir(parents=True, exist_ok=True)

    model_idx = MODEL_PRIORITY.index(args.start_model)
    pairs_summary: list[dict[str, Any]] = []

    for cid in args.cases:
        case_def = cases[cid]
        for mode in args.modes:
            for repeat in args.repeats:
                model = MODEL_PRIORITY[model_idx]
                r0 = execute_one(args.series, 'b-stage0', case_def, mode, repeat, model, args.max_total_live, out_dir)
                r1 = execute_one(args.series, 'b-stages1-3', case_def, mode, repeat, model, args.max_total_live, out_dir)
                pair_info = {
                    'case': cid, 'mode': mode, 'repeat': repeat, 'model': model,
                    'b0_ok': bool(r0.get('answer')) and not r0.get('failure'),
                    'b13_ok': bool(r1.get('answer')) and not r1.get('failure'),
                    'b0_quota': r0.get('quota_status'),
                    'b13_quota': r1.get('quota_status'),
                }
                pairs_summary.append(pair_info)

                if not pair_info['b0_ok'] and not pair_info['b13_ok']:
                    if r0.get('failure') == 'CalledProcessError' and not r0.get('calls'):
                        raise SystemExit('Aborting pilot immediately: runner subprocess error before any model call')
                # Switch model ONLY between pairs on explicit balance/rate-limit exhaustion.
                quota_hit = any(
                    c.get('http') in (402, 429)
                    for rec in (r0, r1)
                    for c in (rec.get('calls') or [])
                ) or r0.get('quota_status') in (402, 429) or r1.get('quota_status') in (402, 429)
                if quota_hit and model_idx + 1 < len(MODEL_PRIORITY):
                    model_idx += 1
                    print(f'SWITCH MODEL BETWEEN PAIRS -> {MODEL_PRIORITY[model_idx]} (quota exhausted on {model})', flush=True)

    summary_path = out_dir / 'pairs_summary.json'
    summary_path.write_text(json.dumps(pairs_summary, indent=2, ensure_ascii=False), encoding='utf-8')
    print(f'DONE. Summary saved to {summary_path}', flush=True)


if __name__ == '__main__':
    main()
