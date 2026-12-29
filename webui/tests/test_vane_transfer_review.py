import sys
from pathlib import Path
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bench' / 'vane'))
import transfer_review as review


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
