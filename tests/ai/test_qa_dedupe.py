"""Q&A search: the same document stored twice must not crowd out the other passages."""
from app.ai.index import _dedupe


def passage(text, distance):
    return {"text": text, "meta": {}, "distance": distance}


def test_identical_passages_are_counted_once_and_order_is_closest_first():
    found = [passage("Agenda items 9 to 11.", 0.10), passage("Agenda items 9 to 11.", 0.10),
             passage("Agenda items 1 to 3.", 0.30), passage("Agenda items 1 to 3.", 0.30),
             passage("Agenda items 4 to 6.", 0.20)]
    out = _dedupe(found, 10)
    assert [p["text"] for p in out] == ["Agenda items 9 to 11.", "Agenda items 4 to 6.", "Agenda items 1 to 3."]


def test_copies_that_differ_only_in_spacing_or_punctuation_count_once():
    found = [passage("Held on 20.06.2025, in Mumbai.", 0.1), passage("held on 20.06.2025 in  Mumbai", 0.1)]
    assert len(_dedupe(found, 10)) == 1


def test_never_more_than_k():
    found = [passage(f"passage {i}", i / 100) for i in range(30)]
    assert len(_dedupe(found, 10)) == 10
