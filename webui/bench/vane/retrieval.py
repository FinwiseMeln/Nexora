"""Offline evaluation of ordered stable IDs, once per corpus and granularity.

Usage: python retrieval.py qrels.json ranking.json
Both files are maps keyed by question ID. Values are {id: grade} and [id, ...].
"""
import argparse
import json
from math import log2
from pathlib import Path
from statistics import mean

CUTOFFS = (1, 3, 5, 10, 20)


def dcg(grades):
    return sum((2**grade - 1) / log2(i + 2) for i, grade in enumerate(grades[:10]))


def measure(labels, ranking):
    if not isinstance(labels, dict) or any(type(g) is not int or not 0 <= g <= 3 for g in labels.values()):
        raise ValueError('Relevance grades must be integers from zero to three')
    if not isinstance(ranking, list) or any(not isinstance(key, str) for key in ranking):
        raise ValueError('Ranked IDs must be a list of strings')
    relevant = {key for key, grade in labels.items() if grade >= 2}
    first = {}
    for position, key in enumerate(ranking, 1):
        first.setdefault(key, position)
    hits = [rank for key, rank in first.items() if key in relevant]
    ideal = dcg(sorted(labels.values(), reverse=True))
    actual = dcg([labels.get(key, 0) if first[key] == i else 0 for i, key in enumerate(ranking[:10], 1)])
    return {
        'recall': {k: sum(rank <= k for rank in hits) / len(relevant) if relevant else None for k in CUTOFFS},
        'rr': (1 / min(hits) if hits else 0) if relevant else None,
        'ndcg10': actual / ideal if relevant else None,
        'unjudged10': [key for key, rank in first.items() if rank <= 10 and key not in labels],
    }


def evaluate(qrels, rankings):
    if not qrels or rankings.keys() - qrels.keys():
        raise ValueError('Question IDs do not match the evaluation corpus')
    results = {question: measure(labels, rankings.get(question, [])) for question, labels in qrels.items()}
    positive = [row for row in results.values() if row['rr'] is not None]
    return {
        'positive': len(positive), 'negative': len(results) - len(positive),
        'missing': sorted(qrels.keys() - rankings.keys()),
        'mrr': mean(row['rr'] for row in positive) if positive else None,
        'ndcg10': mean(row['ndcg10'] for row in positive) if positive else None,
        'recall': {k: mean(row['recall'][k] for row in positive) if positive else None for k in CUTOFFS},
        'questions': results,
    }


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('qrels', type=Path)
    parser.add_argument('ranking', type=Path)
    args = parser.parse_args()
    print(json.dumps(evaluate(json.loads(args.qrels.read_bytes()), json.loads(args.ranking.read_bytes())),
                     ensure_ascii=False, indent=2))
