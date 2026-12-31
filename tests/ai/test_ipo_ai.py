"""AI for IPO due diligence: what is sent, and what survives of the model's answer. Fake model, invented papers."""
import pytest

from app.ai import ipo as ai, llm
from app.ai.schemas import AskAnswer, Claim, FileMatch, FileMatches, NoticeCover
from app.errors import ApiError
from tests.ai.helpers import make_ai


@pytest.fixture
def s(tmp_path):
    llm.reset_limiter()
    yield make_ai(tmp_path)
    llm.set_runner(None)


def item(ref, text="Audited financial statements of the Company", status="Pending", n=1, **kw):
    return {"id": n, "ref": ref, "description": text, "status": status, "files": [], "age": None, "date_received": None, "requested_on": None, "first_requested_on": None, "is_flagged": False, "remarks": None, **kw}


ITEMS = [item("A1", "Certified copy of the Articles", n=1), item("B4", n=2), item("D1", "ESOP scheme", "Not Applicable", n=3)]


def says(*matches):
    seen = []
    llm.set_runner(lambda p, sy, u, sc: seen.append(u) or FileMatches(matches=[FileMatch(**m) for m in matches]))
    return seen


def test_only_items_on_the_list_with_words_from_the_file(s):
    page = "AUDITED FINANCIAL STATEMENTS for the year ended 31 March 2025 of Example Limited"
    says({"item": "B4: Audited", "source_quote": "Audited Financial  Statements for the year", "page": 7}, {"item": "A1", "source_quote": "Articles of Association"},
         {"item": "Z9", "source_quote": "Example Limited"}, {"item": "D1", "source_quote": "Example Limited"}, {"item": "A1", "source_quote": "2025"})
    out = ai.match(s, "x.pdf", [page], ITEMS)
    assert [(m["ref"], m["page"], m["complete"]) for m in out["matches"]] == [("B4", 1, False)]


def test_a_shortened_quote_shows_only_what_is_in_the_file(s):
    page = "Sample Limited\nCERTIFIED TRUE COPY of the special resolution\npassed on 5 May 2024\nRESOLVED THAT the new Articles be adopted"
    says({"item": "A1", "source_quote": "Certified true copy of the special resolution ... of great importance to everybody"})
    assert ai.match(s, "x.pdf", [page], ITEMS)["matches"][0]["quote"] == "Certified true copy of the special resolution"
    says({"item": "A1", "source_quote": "Certified true copy - of the special resolution, passed on 5 May 2024"})
    assert ai.match(s, "x.pdf", ["another page", page], ITEMS)["matches"][0]["page"] == 2
    says({"item": "A1", "source_quote": "Memorandum of Association ... adopted by all"})
    assert ai.match(s, "x.pdf", [page], ITEMS)["matches"] == []


def test_what_is_sent_of_a_file(s):
    seen = says()
    ai.match(s, "PAN ABCDE1234F.pdf", ["Register of members. Folio 1208160012345678, DP IN30012345678901, dated 12-09-2025, CIN L24100MH2010PLC178002, a@example.com" + " x" * 1500 + " SECRET TAIL"], ITEMS)
    text = "".join(seen)
    for secret in ("ABCDE1234F", "1208160012345678", "IN30012345678901", "a@example.com", "SECRET TAIL", "D1: ESOP"):
        assert secret not in text, secret
    assert "12-09-2025" in text and "L24100MH2010PLC178002" in text and "B4: Audited" in text


def test_hidden_numbers_come_back_in_the_quote(s):
    says({"item": "A1", "source_quote": "Statement of holding [NUMBER_1]"})
    assert ai.match(s, "x.pdf", ["Statement of holding 1208160012345678"], ITEMS)["matches"][0]["quote"] == "Statement of holding 1208160012345678"


def test_two_kinds_of_long_number_keep_their_own_placeholder():
    text, mapping = ai.hide("1208160012345678 and 9999888877776666")
    text2, _ = ai.hide("again 9999888877776666", mapping)
    assert text == "[NUMBER_1] and [NUMBER_2]" and text2 == "again [NUMBER_2]"
    for plain in ("Total 1,00,00,000 on 2025-09-12", "Years 2023 2024", "dated 12-09-2025"):
        assert ai.hide(plain)[0] == plain
    for number in ("1208160012345678", "IN30012345678901", "1208 1600 1234 5678"):
        for around in ("{}", "x,{},y", "({}).", "5,{}, next"):
            assert number not in ai.hide(around.format(number))[0], (number, around)


def test_a_long_file_is_sampled_within_the_limit(s):
    seen = says()
    out = ai.match(s, "x.pdf", [f"Heading {n} " + "y " * 900 for n in range(1, 41)], ITEMS)
    assert len(seen) <= ai.MAX_PIECES and out["pages"] == 40 and out["pages_read"] == list(range(1, 41)) and out["beginnings"]
    out = ai.match(s, "x.pdf", ["word " * 100] * 3000, ITEMS)
    assert 0 < len(out["pages_read"]) < 3000


def test_the_limit_part_way_keeps_what_was_read(s):
    calls = []

    def runner(p, sy, u, sc):
        calls.append(1)
        if len(calls) > 1:
            raise ApiError(429, "ai_rate_limited", "busy")
        return FileMatches(matches=[FileMatch(item="B4", source_quote="Heading 1 of this")])
    llm.set_runner(runner)
    out = ai.match(s, "x.pdf", [f"Heading {n} of this " + "y " * 900 for n in range(1, 41)], ITEMS)
    assert out["limited"] and [m["ref"] for m in out["matches"]] == ["B4"]
    with pytest.raises(ApiError):
        ai.match(s, "x.pdf", ["Heading"], ITEMS)


def test_an_answer_needs_its_quote_and_no_figure_of_its_own(s):
    facts = [{"title": "Totals", "text": "Pending: 12"}]
    paper = [{"text": "The ESOP scheme was approved on 5 May 2024.", "meta": {"filename": "scheme.pdf", "page": 3}}]
    llm.set_runner(lambda p, sy, u, sc: AskAnswer(claims=[Claim(text="It was approved on 5 May 2024.", chunk_id="d1", quote="ESOP scheme was approved on 5 May 2024"),
                                                          Claim(text="13 are pending.", chunk_id="f1", quote="Pending: 12 in all"), Claim(text="Made up.", chunk_id="d9", quote="ESOP scheme was approved")]))
    out = ai.ask(s, "When was the scheme approved?", facts, paper, [])
    assert [(c["citation"], c["source"]) for c in out["answer"]] == [("scheme.pdf, page 3", "document")] and "left out" in out["note"]
    llm.set_runner(lambda p, sy, u, sc: AskAnswer(insufficient=True))
    out = ai.ask(s, "Weather?", facts, [], [{"text": "Section 62", "meta": {"section_ref": "s62"}}])
    assert out["declined"] and "attached" in out["message"]


def dossier(**e):
    return {"engagement": {"contact_name": "Asha Example", "target_date": None, **e}, "company": {"name": "Example Limited"}, "notes": []}


def test_a_reminder_is_put_together_by_code(s):
    seen = []
    llm.set_runner(lambda p, sy, u, sc: seen.append(u) or NoticeCover(cover="Dear {recipient_name},\nWe are still waiting for the papers in the list below. Kindly send them to us."))
    out = ai.message(s, "reminder", dossier(), "THE LIST")
    assert out["text"].startswith("Dear Asha Example,\n\nWe are still waiting") and out["text"].endswith("THE LIST") and not out["standard"] and "Example" not in seen[0]
    for bad in ("Send them within 7 days or else please.", "You may face penalties if you do not send these.", "Short", "Kindly send [the papers] to us at once."):
        llm.set_runner(lambda p, sy, u, sc, bad=bad: NoticeCover(cover=bad))
        out = ai.message(s, "again", dossier(contact_name=None), "THE LIST")
        assert out["standard"] and "Dear {recipient_name}," in out["text"], bad


def test_the_standard_wordings_are_themselves_fit():
    assert all(not ai.UNFIT.search(m[3]) and 20 <= len(m[3]) <= 1200 for m in ai.MESSAGES.values())
