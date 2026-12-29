"""The original diagnostic image needs the same local encoder as the candidate."""
from pathlib import Path
import pytest


def adapter():
    path = Path(__file__).parents[1] / 'bench/vane/boot-original-l12.sh'
    assert path.is_file(), 'The unmodified 1.12.2 registry rejects the shared MiniLM L12 key'
    source = path.read_bytes()
    assert b'\r' not in source
    code = source.decode().split("<<'PY'\n")[1].split('\nPY\n')[0]
    namespace = {'__name__': 'test'}
    exec(compile(code, str(path), 'exec'), namespace)
    return namespace


def test_original_accepts_shared_local_q8_and_preserves_other_models():
    target = adapter()['adapt']
    result = target('before{name:"all-MiniLM-L6-v2",key:"Xenova/all-MiniLM-L6-v2"}middle'
                    'return await a("feature-extraction",this.config.model,{dtype:"fp32"})after')
    assert result.startswith('before{') and '}middle' in result and result.endswith('after')
    assert 'Xenova/paraphrase-multilingual-MiniLM-L12-v2' in result
    assert 'dtype:"q8"' in result and 'dtype:"fp32"' in result
    assert 'Symbol.for("iishko.vane.minilm-l12-q8")' in result


def test_original_adapter_refuses_changed_assets(tmp_path):
    module = adapter()
    path = tmp_path / 'other.js'
    path.write_bytes(b'untouched')
    with pytest.raises(RuntimeError, match='digest'):
        module['install'](path, '0' * 64)
    assert path.read_bytes() == b'untouched'
    with pytest.raises(RuntimeError, match='anchor'):
        module['adapt']('unknown model registry')
