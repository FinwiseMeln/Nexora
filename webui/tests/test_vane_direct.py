"""Regression checks for standalone Vane startup. No credentials or Docker required."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_lifecycle_uses_only_vane():
    for name, action in [('Vane.bat', 'up'), ('Vane-stop.bat', 'stop')]:
        script = (ROOT / name).read_text(encoding='ascii').lower()
        assert 'docker compose -p nexora-vane' in script
        assert f'compose.yaml" {action} ' in script
        assert all(word not in script for word in ('python', 'gateway', 'router.env', '19431'))


def test_direct_secret_is_mounted_read_only():
    compose = (ROOT / 'webui/vane/compose.yaml').read_text()
    assert 'target: /run/secrets/tokenharbor' in compose
    assert 'read_only: true' in compose
    assert 'create_host_path: false' in compose
    assert '127.0.0.1:3030:3000' in compose
    assert all(word not in compose for word in ('/lab/config.json', 'router.env', '19431'))
