"""Legacy search context is auditable without being labelled a verbatim quote."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bench' / 'vane'))
import bridge
import transfer_bridge


def test_baseline_search_result_survives_without_false_quote(monkeypatch):
    assert transfer_bridge.app is bridge.app
    monkeypatch.setattr(bridge, 'active', {'series': 'stage51-stability-m-diagnostic2-baseline-speed'})
    source = bridge.evidence_summary({'content': 'Possible summary', 'metadata': {'url': 'https://example.org/doc?key=secret'}})
    assert source.get('legacy_context') == 'Possible summary'
    assert source['url'] == 'https://example.org/doc'
    assert 'excerpt' not in source


def test_no_legacy_text_outside_public_diagnostic_sources(monkeypatch):
    for series, meta in [('stage4', {}), ('stage51-stability-m-diagnostic2-speed', {}),
                         ('stage51-stability-m-diagnostic2-baseline-speed', {'kind': 'upload'}),
                         ('stage51-stability-m-diagnostic2-baseline-speed', {'status': 'failed'}),
                         ('stage51-stability-m-diagnostic2-baseline-speed', {'url': 'file:///private'})]:
        monkeypatch.setattr(bridge, 'active', {'series': series})
        source = bridge.evidence_summary({'content': 'text', 'metadata': {'url':'https://example.org/doc', **meta}})
        assert 'legacy_context' not in source
