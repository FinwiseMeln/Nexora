"""Offline blind review for the frozen 5.1m diagnostic. No network or provider calls."""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import re
import secrets

HERE = Path(__file__).resolve().parent
LAB = HERE.parents[1] / 'private' / 'vane-lab'
REVIEW = LAB / 'review-51m'
PREFIX = 'stage51-stability-m-diagnostic2-'
POINTS = {'space-voyager': 2, 'science-ligo': 4, 'tech-thunderbolt': 4, 'law-ai-act': 3,
          'ai-transformer': 4, 'software-python': 3, 'history-un': 3, 'fact-light': 1,
          'health-activity': 3, 'energy-solar': 3, 'space-mars': 3, 'ai-bert': 3,
          'standards-http': 3}


def blind(row):
    return dict(case=row['case'], question=row['input']['query'], answer=row.get('answer') or '',
                sources=[dict(n=i, url=s.get('url') or '', title=s.get('title') or '',
                              page=s.get('page'), text=s.get('excerpt') or s.get('legacy_context') or '')
                         for i, s in enumerate(row.get('sources', []), 1)])


def validate(score, n):
    if (not re.fullmatch(r'[+.\-]{%d}' % n, score['facts'])
            or not all(re.fullmatch('[01]{%d}' % n, score[k]) for k in ('support', 'primary'))
            or any(type(score[k]) is not bool for k in ('ru', 'format', 'extra_error'))
            or not score['note'].strip()):
        raise ValueError('Invalid score')
    for fact, supported, primary in zip(score['facts'], score['support'], score['primary']):
        if (supported == '1' and fact != '+') or primary > supported:
            raise ValueError('Unsupported fact or primary reference')


def persist(path, data):
    if path.exists():
        if json.loads(path.read_bytes()) != data:
            raise ValueError('Immutable input differs: ' + str(path))
        return
    with path.open('x', encoding='utf8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def prepare():
    (REVIEW / 'blind').mkdir(parents=True, exist_ok=True)
    (REVIEW / 'scores').mkdir(exist_ok=True)
    salt = REVIEW / 'local-salt'
    if not salt.exists():
        with salt.open('xb') as f:
            f.write(secrets.token_bytes(32))
    key = salt.read_bytes()
    index = {}
    for marker in LAB.glob(PREFIX + '*/*.outcome'):
        raw = marker.with_suffix('.json').read_bytes()
        row = json.loads(raw)
        if row['attempt_id'] != marker.stem or row['case'] not in POINTS:
            raise ValueError('Unexpected record')
        opaque = hashlib.sha256(key + marker.stem.encode()).hexdigest()[:12]
        folder = REVIEW / 'blind' / row['case']
        folder.mkdir(exist_ok=True)
        persist(folder / (opaque + '.json'), blind(row))
        if opaque in index:
            raise ValueError('Duplicate packet')
        index[opaque] = (row, json.loads(marker.read_bytes()), hashlib.sha256(raw).hexdigest())
    print('Packets', len(index), 'scores', len(list((REVIEW / 'scores').glob('*.json'))))
    return index


def export(index, dest):
    rows = []
    for opaque, (r, outcome, sha) in index.items():
        case = r['case']
        score = json.loads((REVIEW / 'scores' / (opaque + '.json')).read_bytes())
        validate(score, POINTS[case])
        queries = [q['query'] for q in r['searches']]
        latin = sum(bool(re.search('[a-zA-Z]', q)) and not re.search('[а-яёА-ЯЁ]', q) for q in queries)
        rows.append(dict(case=case, mode=r['mode'], variant='A' if r['build']=='a-original' else 'M',
                         status=outcome['result'], seconds=r['seconds'], peak_mib=round(r['peak_bytes']/2**20, 2),
                         calls=len(r['calls']), usage=r['calls_with_usage'], searches=len(queries), latin=latin,
                         sources=len(r.get('sources', [])), answer_chars=len(r.get('answer') or ''),
                         measured_usd=outcome['measured_usd'], reserve_usd=outcome['reserve_usd'],
                         **{k:score[k] for k in ('facts','support','primary','extra_error','ru','format','note')},
                         id=opaque, raw_sha256=sha))
    if {(x['case'], x['mode'], x['variant']) for x in rows} != {
            (c, m, v) for c in POINTS for m in ('speed', 'balanced', 'quality') for v in ('A', 'M')} or len(rows)!=78:
        raise ValueError('Incomplete or duplicate pairs')
    with dest.open('w', encoding='utf-8-sig', newline='') as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(sorted(rows, key=lambda x: (list(POINTS).index(x['case']), x['mode'], x['variant'])))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--export', type=Path, help='Unblind only after all 78 ratings have been saved')
    args = parser.parse_args()
    records = prepare()
    if args.export:
        export(records, args.export)
