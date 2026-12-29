"""Contract checks for an empty Docker installation."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_install_and_lifecycle():
    launcher = (ROOT / 'Vane.bat').read_text('ascii')
    assert '--build' in launcher and '--wait' in launcher
    assert 'TOKENHARBOR_API_KEY' in launcher and 'tokenharbor.yaml' in launcher
    assert 'Vane.bat' in (ROOT / 'Vane-install.bat').read_text('ascii')
    assert 'compose.yaml" stop' in (ROOT / 'Vane-stop.bat').read_text('ascii')
    assert 'down -v' not in launcher


def test_no_local_prerequisites():
    compose = (ROOT / 'webui/vane/compose.yaml').read_text()
    recipe = (ROOT / 'webui/vane-src-ui/Dockerfile.nexora').read_text()
    assert 'Dockerfile.nexora' in compose and 'http://search:8080' in compose
    assert '127.0.0.1:' in compose
    assert all(s not in compose for s in ('external: true', 'private/', 'tokenharbor.key', 'image: sha256:', 'pull_policy: never'))
    assert 'nexora-vane:' not in recipe and 'itzcrazykns1337/vane' not in recipe
    assert 'yarn install --frozen-lockfile' in recipe and 'yarn build' in recipe
    assert 'environment: TOKENHARBOR_API_KEY' in (ROOT / 'webui/vane/tokenharbor.yaml').read_text()
