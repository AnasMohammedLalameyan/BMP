"""Q&A reads the relevant document in full and may reason from it. Fake model, dummy data."""
import pytest

from app.ai import llm, qa
from app.ai.schemas import AskAnswer, Claim
from tests.ai.helpers import make_ai

MINUTES = ["Minutes of the 3rd Meeting of the Board of BrightMed Pharma Limited held on 20.06.2025 through video conferencing.",
           "1. To take note of the leave of absence granted to the Directors\n2. To approve the audited financial statements",
           "DATE: 30.06.2025 PLACE: Mumbai"]


@pytest.fixture(autouse=True)
def reset():
    llm.reset_limiter()
    yield
    llm.set_runner(None)


@pytest.fixture
def s(tmp_path):
    return make_ai(tmp_path)


def passage(name, dist, source="company"):
    return {"text": "x", "meta": {"filename": name, "page": 1, "section_ref": name, "source": source}, "distance": dist}


def test_the_closest_document_is_chosen_and_a_far_one_is_not():
    docs = [{"id": 1, "filename": "a.docx", "updated_at": "2026-01-01"}, {"id": 2, "filename": "b.docx", "updated_at": "2026-01-01"}]
    got = qa.pick_documents([passage("a.docx", 0.1), passage("b.docx", 0.5), passage("a.docx", 0.3)], docs)
    assert [d["filename"] for d in got] == ["a.docx"]
    got = qa.pick_documents([passage("a.docx", 0.1), passage("b.docx", 0.15)], docs)
    assert [d["filename"] for d in got] == ["a.docx", "b.docx"]                 # nearly as close: both are read


def test_of_two_copies_of_one_file_the_newest_is_used_and_library_passages_are_not_documents():
    docs = [{"id": 1, "filename": "a.docx", "updated_at": "2026-01-01"}, {"id": 2, "filename": "a.docx", "updated_at": "2026-06-01"}]
    assert [d["id"] for d in qa.pick_documents([passage("a.docx", 0.1), passage("Law", 0.0, "library")], docs)] == [2]


def test_a_quoted_claim_gets_its_page_and_a_reasoned_claim_is_kept_but_marked(s):
    doc = {"filename": "demo_minutes.docx", "pages": ["\n".join(MINUTES)], "hits": []}
    llm.set_runner(lambda p, sy, u, sc: AskAnswer(claims=[
        Claim(text="The meeting was held on 20 June 2025.", chunk_id="d1", quote="held on 20.06.2025 through video conferencing"),
        Claim(text="The minutes were signed in Mumbai, not held there.", chunk_id="d1", quote="")]))
    res = qa.answer_from_documents(s, "When and where was the meeting?", [doc], [])
    assert res["declined"] is False
    assert res["answer"][0]["citation"] == "demo_minutes.docx, page 1" and res["answer"][0]["quote"]
    assert res["answer"][1]["citation"] == "demo_minutes.docx (inferred)" and res["answer"][1]["quote"] == ""


def test_the_model_sees_the_whole_document_and_every_agenda_item_can_be_listed(s):
    seen = []
    doc = {"filename": "demo_minutes.docx", "pages": ["\n".join(MINUTES)], "hits": []}
    llm.set_runner(lambda p, sy, u, sc: (seen.append(u), AskAnswer(claims=[
        Claim(text="Item 1.", chunk_id="d1", quote="To take note of the leave of absence"),
        Claim(text="Item 2.", chunk_id="d1", quote="To approve the audited financial statements")]))[1])
    res = qa.answer_from_documents(s, "What are the agendas?", [doc], [])
    assert "Passages:" in seen[0] and "PLACE: Mumbai" in seen[0] and "audited financial statements" in seen[0]
    assert [c["text"] for c in res["answer"]] == ["Item 1.", "Item 2."]


def test_unanswerable_is_still_declined(s):
    doc = {"filename": "a.docx", "pages": ["Some unrelated text about premises."], "hits": []}
    llm.set_runner(lambda p, sy, u, sc: AskAnswer(insufficient=True))
    assert qa.answer_from_documents(s, "What is the weather?", [doc], [])["declined"] is True


def test_a_long_document_is_cut_down_to_the_matched_passages(s):
    seen = []
    doc = {"filename": "big.docx", "pages": ["filler text " * 5000], "hits": ["the matched passage about quorum"]}
    llm.set_runner(lambda p, sy, u, sc: (seen.append(u), AskAnswer(insufficient=True))[1])
    qa.answer_from_documents(s, "quorum?", [doc], [])
    assert "the matched passage about quorum" in seen[0] and len(seen[0]) < 14000
