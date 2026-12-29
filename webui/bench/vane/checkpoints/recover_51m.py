"""Recover the 5.1m source and JS tests without the private snapshot or local edits."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import subprocess
from zipfile import ZipFile

DELTA = Path(__file__).with_name('5.1m-delta.zip')
DIGEST = 'f55fbcf05300452e5ccf049b9dd53d273ae43cf33fe751e48afb21be0f58e245'
BASE = '9e8d883768c43520464345fefe58654f5cee451b'


def recover(repo, target):
    if target.exists():
        raise FileExistsError(target)
    blob = DELTA.read_bytes()
    if sha256(blob).hexdigest() != DIGEST:
        raise ValueError('The checkpoint ZIP has changed')
    archive = subprocess.check_output(['git', '-C', str(repo), 'archive', '--format=zip', BASE])
    files = {}
    with ZipFile(BytesIO(blob)) as delta, ZipFile(BytesIO(archive)) as upstream:
        checks = json.loads(delta.read('checks.json'))
        if checks['base'] != BASE or len(checks['sha256']) != 262:
            raise ValueError('Unexpected checkpoint')
        for name, digest in checks['sha256'].items():
            path = target / name
            if not path.resolve().is_relative_to(target.resolve()):
                raise ValueError('Invalid recovery path')
            data = delta.read(name) if name in delta.namelist() else upstream.read(name.removeprefix('webui/vane-src/'))
            if sha256(data).hexdigest() != digest:
                raise ValueError('Source mismatch: ' + name)
            files[path] = data
    target.mkdir(parents=True, exist_ok=False)
    for path, data in files.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open('xb') as f:
            f.write(data)
        if path.read_bytes() != data:
            raise OSError('Recovery verification failed: ' + str(path))
    print(f'Verified {len(files)} files in {target}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('repo', type=Path, help='Vane repository containing v1.12.2')
    parser.add_argument('target', type=Path, help='New directory, must not exist')
    args = parser.parse_args()
    recover(args.repo, args.target)
