import hashlib
import json
from pathlib import Path
from zipfile import ZipFile
import sys

import pytest

CHECKPOINT = Path(__file__).resolve().parents[1] / 'bench/vane/checkpoints'
sys.path.insert(0, str(CHECKPOINT))


def test_pinned_medical_sources_and_node_tests_are_portable():
    from recover_51m import DELTA, DIGEST
    assert hashlib.sha256(DELTA.read_bytes()).hexdigest() == DIGEST
    with ZipFile(DELTA) as z:
        expected = json.loads(z.read('checks.json'))['sha256']
        assert len(expected) == 262
        assert 'webui/vane-src/src/lib/agents/search/researcher/guidelineDigest.ts' in z.namelist()
        assert 'webui/tests/vane_stage51_digest.mjs' in z.namelist()
        for name in set(z.namelist()) - {'checks.json'}:
            assert hashlib.sha256(z.read(name)).hexdigest() == expected[name]


def test_recovery_refuses_an_existing_folder(tmp_path):
    from recover_51m import recover
    with pytest.raises(FileExistsError):
        recover(tmp_path, tmp_path)
    assert not list(tmp_path.iterdir())
