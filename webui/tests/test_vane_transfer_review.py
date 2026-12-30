import json
import sys
from pathlib import Path
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bench' / 'vane'))
import transfer_review as review


def test_prepare_verifies_snapshot_and_reuses_packet_id(tmp_path, monkeypatch):
    monkeypatch.setattr(review, 'LAB', tmp_path)
    monkeypatch.setattr(review, 'REVIEW', tmp_path / 'review')
    originals = review.REVIEW / 'originals'
    originals.mkdir(parents=True)
    snapshot = dict(url='https://example.org/limits', page=3, version='v1', text='📦 10 kg')
    (originals / 'page.json').write_text(json.dumps(snapshot))
    run = tmp_path / (review.PREFIX + 'test')
    run.mkdir()
    source = dict(snapshot, kind='extracted_fact', status='ok', start=3, end=8, excerpt='10 kg')
    row = dict(attempt_id='sample', case='fact-light', input={'query': 'limit'}, sources=[source])
    (run / 'sample.json').write_text(json.dumps(row))
    (run / 'sample.outcome').write_text('{}')
    index = review.prepare()
    assert len(index) == 1 and review.prepare() == index
    packet = review.REVIEW / 'blind' / 'fact-light' / (next(iter(index)) + '.json')
    assert json.loads(packet.read_bytes())['sources'][0]['verified']


def test_review_requires_a_checked_original_for_every_supported_fact():
    packet = review.blind(dict(case='sample', input={'query': 'limit'}, sources=[
        {'legacy_context': '90 kg'}, {'kind': 'snippet', 'excerpt': '90 kg'},
        {'kind': 'extracted_fact', 'status': 'ok', 'excerpt': '10 kg', 'start': 0, 'end': 5},
    ]))
    for evidence in [1, 2, 3]:
        with pytest.raises(ValueError):
            review.validate_support(packet, dict(support='1', citations=[[evidence]]))
    original = review.verify_excerpt(packet['sources'][2], '10 kg')
    assert original['verified'] and not review.verify_excerpt(original, '90 kg')['verified']
    packet['sources'][2] = original
    review.validate_support(packet, dict(support='1', citations=[[3]]))


def test_equal_text_preserves_provenance_without_identifying_the_build():
    packet = review.blind(dict(case='sample', input={'query': 'limit'}, sources=[
        {'legacy_context': '10 kg'}, {'kind': 'snippet', 'excerpt': '10 kg'},
        {'kind': 'extracted_fact', 'excerpt': '10 kg', 'status': 'ok', 'start': 7, 'end': 12},
        {'kind': 'full_text', 'status': 'ok', 'excerpt': '10 kg'},
    ]))
    assert [s['origin'] for s in packet['sources']] == ['unknown', 'snippet', 'quotation', 'full_text']
    assert packet['sources'][2]['start'] == 7
    assert not any(s['verified'] for s in packet['sources'])


def test_blind_preserves_order_and_omits_metadata():
    row = dict(mode='speed', build='a-original', case='space-voyager', seconds=30,
               input={'query': 'Когда?'}, answer='Ответ [2]', sources=[
                   {'legacy_context': 'summary', 'url': 'https://example.org'},
                   {'excerpt': 'passage', 'status': 'ok', 'kind': 'snippet', 'page': 3},
                   {'content': 'unsupported claim'}])
    packet = review.blind(row)
    assert set(packet) == {'case', 'question', 'answer', 'sources'}
    assert [s['text'] for s in packet['sources']] == ['summary', 'passage', '']
    assert packet['sources'][1]['page'] == 3
    assert packet['sources'][1]['n'] == 2
    assert packet['sources'][0].keys() == packet['sources'][1].keys()


def test_scores_are_per_fact_and_strict():
    score = dict(facts='+-..', support='1000', primary='0000', extra_error=False,
                 ru=True, format=True, note='Пропуск')
    review.validate(score, 4)
    for change in [dict(facts='++'), dict(support='1100'), dict(primary='0001'),
                   dict(ru='1'), dict(format=None), dict(note='')]:
        with pytest.raises(ValueError):
            review.validate({**score, **change}, 4)


def test_count_points_from_frozen_cases():
    assert len(review.POINTS) == 13
    assert sum(review.POINTS.values()) == 39
