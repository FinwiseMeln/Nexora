"""Create, check and recover an offline Vane source snapshot with the Python standard library."""
import argparse
from hashlib import sha256
import json
from pathlib import Path, PureWindowsPath
import re
import subprocess
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


SCRIPT = Path(__file__).resolve()
VANE = 'webui/vane-src-ui/'
TESTS = 'webui/tests/'
BENCH = 'webui/bench/vane/'
SOURCE_TYPES = {'.js', '.jsx', '.cjs', '.mjs', '.ts', '.tsx', '.mts', '.cts'}
HELPERS = {'bridge.py', 'pilot.py', 'revision.py', 'run.py', 'stability.py', 'transfer.py',
           'snapshot.py', 'build-offline.ps1'}
SIDE_FILES = ('source.zip', 'manifest.json', 'RESTORE.md', 'snapshot.py')
SKIP = {'.git', '.next', '.cache', 'node_modules', 'data', 'searxng', 'logs', 'private',
        'credentials', 'secrets', 'certificates', '__pycache__'}
DENY = re.compile(r'(?i)(?:^|[._-])(?:env|credentials?|secrets?|id_rsa|token|password)(?:[._-]|$)'
                  r'|\.(?:log|pem|p12|key|crt|sqlite\d*|db|jsonl|har|bak)$')
# Stop on likely embedded credentials. Only known dummy credentials are permitted.
SENSITIVE = re.compile(r'''(?ix)-----BEGIN\s+(?:[A-Z]+\s+)*PRIVATE\s+KEY-----
    |\b(?:sk-|ghp_|github_pat_|hf_|AKIA)[a-z0-9_-]{14,}
    |\bbearer\s+(?!(?:harbor|session|primary)\b)[a-z0-9._-]{6,}
    |https?://[^\s/:@]+:[^\s/@]+@(?!example\.com/)
    |\b(?:api[_-]?key|password|client[_-]?secret|secret[_-]?key|access[_-]?token|private[_-]?key|secret|token)
     ['"]?\s*[:=]\s*['"](?!(?:lm-studio|dummy)['"])[^'"\r\n]{1,}['"]''')


def digest(data):
    return sha256(data).hexdigest()


def git(repo, *args):
    return subprocess.check_output(['git', '--no-optional-locks', '-C', str(repo), *args],
                                   stderr=subprocess.PIPE).decode('utf8')


def safe_path(name):
    parts = name.split('/')
    if any(not p or p in ('.', '..') or p.endswith((' ', '.')) or PureWindowsPath(p).is_reserved()
           or re.search(r'[\\:\x00-\x1f]', p) for p in parts):
        raise ValueError(f'Invalid member name {name!r}')
    if any(p.lower() in SKIP or (p!='next-env.d.ts' and DENY.search(p)) for p in parts):
        return False
    return (name.startswith(VANE) or (name.startswith(BENCH) and name[len(BENCH):] in HELPERS)
            or bool(re.fullmatch(r'webui/tests/(?:test_vane\w*\.py|vane_\w+\.(?:mjs|cjs|py))', name)))


def inspect_source(name, data):
    if name.endswith(('.gif', '.ico', '.png', '.otf')):
        return
    if b'\0' in data or SENSITIVE.search(data.decode('utf8')):
        raise ValueError(f'Inspect possible credential or unexpected binary in {name} before archiving')


def inventory(repo, prefix, paths):
    head = git(repo, 'rev-parse', 'HEAD').strip()
    base = {}
    for entry in git(repo, 'ls-tree', '-r', '-z', head, '--', *paths).split('\0')[:-1]:
        details, name = entry.split('\t', 1)
        mode, kind, blob = details.split()
        if safe_path(prefix + name):
            if kind != 'blob' or mode not in ('100644', '100755'):
                raise ValueError(f'Unexpected Git object mode for {name}')
            base[name] = (mode, blob)
    listed = git(repo, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', *paths)
    untracked = set(git(repo, 'ls-files', '-z', '--others', '--exclude-standard', '--', *paths).split('\0'))
    names = set(base)
    for name in listed.split('\0')[:-1]:
        if not safe_path(prefix + name):
            continue
        if prefix == VANE and name not in base:
            if not name.startswith('src/lib/') or Path(name).suffix not in SOURCE_TYPES:
                continue
        names.add(name)
    changed = set(git(repo, 'diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', head,
                      '--', *paths).split('\0'))
    files, deleted = {}, []
    for name in sorted(names):
        path = repo / name
        if path.is_symlink() or path.resolve() != path:
            raise ValueError(f'Unexpected link {name}')
        if not path.is_file():
            if name in base and name in changed:
                deleted.append(prefix + name)
                continue
            raise FileNotFoundError(path)
        mode, blob = base.get(name, ('100644', None))
        status = 'added' if not blob else ('modified' if name in changed else 'unchanged')
        if name in untracked:
            status = 'untracked'
        files[prefix + name] = dict(status=status, mode=mode, base_blob=blob)
    return head, files, deleted


def collect(root):
    vane, files, deleted = inventory(root / VANE, VANE, ['.'])
    nexora, other, missing = inventory(root, '', [TESTS, BENCH])
    files.update(other)
    return dict(format=1, base_commits={'vane': vane, 'nexora': nexora},
                deleted=sorted(deleted + missing), files=dict(sorted(files.items())))


def instructions(doc):
    return f'''# Восстановление исходников Vane {doc['revision']}

Базовый коммит Vane — {doc['base_commits']['vane']}.
Базовый коммит Nexora для тестов и вспомогательных программ — {doc['base_commits']['nexora']}.

В source.zip находятся рабочие копии {len(doc['files'])} файлов с исходными переводами строк.
Для каждого пути в manifest.json записаны размер, SHA-256, режим, статус и идентификатор
базового объекта Git при наличии. Статус untracked обозначает файлы вне Git. Список deleted
показывает отсутствующие в рабочей копии файлы. Восстановление не требует репозитория.

Скопируйте всю папку снимка в доверенное место. Сверьте SHA-256 файла SHA256SUMS
с отдельно сохранённым значением и проверьте хеш snapshot.py перед его запуском.
Хеши обнаруживают повреждения, но сами по себе не удостоверяют автора архива.
Выполните в PowerShell из папки снимка с Python 3.11 или новее.

    Get-FileHash -Algorithm SHA256 SHA256SUMS, snapshot.py
    Get-Content SHA256SUMS
    python -B ./snapshot.py verify .
    python -B ./snapshot.py restore . ../vane-recovered
    python -B ./snapshot.py check . ../vane-recovered

Укажите новый путь, которого ещё нет. Программа не перезаписывает рабочий каталог.
В новой копии можно запустить автономные проверки с Node.js 24.

    Set-Location ../vane-recovered
    node --test webui/tests/vane_stage*.mjs webui/tests/vane_transfer_other.mjs

Снимок сохраняет исходники Vane, тесты Vane и вспомогательные программы стенда.
В него не входят история Git, зависимости, данные приложения, настройки SearXNG,
секреты окружения, конфигурация стенда, входные наборы живых вопросов, PDF и журналы
прогонов. В локальных тестах остаются их собственные тестовые примеры. Для запуска
стенда, Python-тестов интеграции и сборки приложения потребуются отдельное окружение,
конфигурация и зависимости. Снимок не является образом запущенного сервиса.

Для нового снимка запустите из корня полной рабочей копии с двумя Git-репозиториями
следующую команду, указав новую папку и нужную версию.

    python -B webui/bench/vane/snapshot.py create webui/private/vane-lab/archive-new --revision {doc['revision']}
'''


def create(folder, revision):
    root = SCRIPT.parents[3]
    if not re.fullmatch(r'[0-9A-Za-z_.-]{1,40}', revision):
        raise ValueError('Invalid revision')
    manifest = collect(root)
    manifest['revision'] = revision
    files = manifest['files']
    if BENCH+'snapshot.py' not in files or VANE+'package.json' not in files:
        raise ValueError('Incomplete source tree')
    payload = {}
    for name, info in files.items():
        data = (root / name).read_bytes()
        inspect_source(name, data)
        payload[name] = data
        info.update(bytes=len(data), sha256=digest(data))
    folder.mkdir(parents=True, exist_ok=False)
    with ZipFile(folder / 'source.zip', 'x') as archive:
        for name, data in payload.items():
            member = ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            member.create_system = 3
            member.external_attr = int(files[name]['mode'], 8) << 16
            archive.writestr(member, data, compress_type=ZIP_DEFLATED, compresslevel=6)
    (folder / 'manifest.json').write_bytes((json.dumps(manifest, ensure_ascii=False, sort_keys=True, indent=2)+'\n').encode())
    (folder / 'snapshot.py').write_bytes(payload[BENCH+'snapshot.py'])
    (folder / 'RESTORE.md').write_bytes(instructions(manifest).encode())
    (folder / 'SHA256SUMS').write_bytes(checksums(folder))
    verify(folder)
    # Reject a source tree that changed while the ZIP was being written.
    after = collect(root)
    if after['base_commits']!=manifest['base_commits'] or after['files'].keys()!=files.keys() or after['deleted']!=manifest['deleted']:
        raise ValueError('Source inventory changed during capture')
    check(root, files, exact=False)


def checksums(folder):
    return ''.join(f'{digest((folder/name).read_bytes())}  {name}\n' for name in SIDE_FILES).encode()


def check(target, files, exact=True):
    if exact:
        present = {p.relative_to(target).as_posix() for p in target.rglob('*') if p.is_file()}
        if present != set(files):
            raise ValueError('Restored file list differs from the manifest')
    for name, info in files.items():
        path = target / name
        if path.resolve()!=path or digest(path.read_bytes())!=info['sha256']:
            raise ValueError(f'Source mismatch for {name}')


def verify(folder, restore=None):
    if checksums(folder) != (folder/'SHA256SUMS').read_bytes():
        raise ValueError('Checksum mismatch in snapshot folder')
    manifest = json.loads((folder/'manifest.json').read_bytes())
    files = manifest['files']
    if manifest['format']!=1 or not files or len(set(name.casefold() for name in files))!=len(files):
        raise ValueError('Unsupported or ambiguous manifest')
    if digest((folder/'snapshot.py').read_bytes())!=files[BENCH+'snapshot.py']['sha256']:
        raise ValueError('Recovery script mismatch')
    with ZipFile(folder / 'source.zip') as archive:
        if archive.namelist()!=sorted(files):
            raise ValueError('ZIP member list mismatch')
        for name, item in files.items():
            member = archive.getinfo(name)
            if (not safe_path(name) or item['mode'] not in ('100644', '100755') or
                    member.external_attr >> 16 != int(item['mode'], 8) or member.file_size != item['bytes']
                    or digest(archive.read(name))!=item['sha256']):
                raise ValueError(f'Invalid member {name}')
        if restore is not None:
            restore.mkdir(parents=True, exist_ok=False)
            for name, item in files.items():
                path = restore / name
                path.parent.mkdir(parents=True, exist_ok=True)
                with path.open('xb') as out:
                    out.write(archive.read(name))
                if item['mode']=='100755':
                    path.chmod(0o755)
            check(restore, files)
    return files


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest='action', required=True)
    for action in ['create', 'verify', 'restore', 'check']:
        parser = commands.add_parser(action)
        parser.add_argument('folder', type=Path)
        if action=='create':
            parser.add_argument('--revision', required=True)
        elif action in ('check', 'restore'):
            parser.add_argument('target', type=Path)
    args = cli.parse_args()
    folder = args.folder.resolve()
    if args.action=='create':
        create(folder, args.revision)
    files = verify(folder, args.target.resolve() if args.action=='restore' else None)
    if args.action=='check':
        check(args.target.resolve(), files)
    print(f'{args.action} OK, {len(files)} files, {(folder/"source.zip").stat().st_size} ZIP bytes')
    print('SHA256SUMS SHA-256', digest((folder / 'SHA256SUMS').read_bytes()))


if __name__ == '__main__':
    main()
