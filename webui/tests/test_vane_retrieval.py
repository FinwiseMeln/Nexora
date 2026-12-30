"""Hand-calculated, model-independent controls from docs/search-audit.md."""
from pathlib import Path
import sys
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bench' / 'vane'))


def test_known_ranks_include_ideal_documents_outside_the_top_k():
    from retrieval import measure
    labels = {'a': 2, 'b': 3, 'x': 0, 'y': 0}
    result = measure(labels, ['x', 'a', 'y', 'b'])
    assert [result['recall'][k] for k in (1, 3, 5)] == [0, 0.5, 1]
    assert result['rr'] == 0.5
    assert result['ndcg10'] == pytest.approx(0.5519, abs=0.0001)
    assert measure(labels, ['b', 'a'])['ndcg10'] == 1


def test_duplicates_occupy_positions_but_never_gain_twice():
    from retrieval import measure
    labels = {'a': 3, 'b': 3, 'x': 0}
    assert measure(labels, ['a', 'a', 'b'])['ndcg10'] == measure(labels, ['a', 'x', 'b'])['ndcg10']
    assert measure(labels, ['a', 'a'])['recall'][5] == 0.5
    assert measure(labels, ['unjudged', 'x'])['unjudged10'] == ['unjudged']


def test_failures_count_as_zero_and_negative_cases_have_separate_denominators():
    from retrieval import evaluate
    report = evaluate({'q1': {'a': 2}, 'q2': {'b': 3}, 'q3': {'x': 0}},
                      {'q1': ['a'], 'q3': []})
    assert report['positive'] == 2 and report['negative'] == 1
    assert report['missing'] == ['q2']
    assert report['mrr'] == report['ndcg10'] == report['recall'][10] == 0.5
    with pytest.raises(ValueError):
        evaluate({'q': {'a': 4}}, {'q': ['a']})
