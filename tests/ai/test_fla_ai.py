"""AI for the FLA return: what is sent, and what survives of the model's answer. Fake model, invented figures."""
import pytest

from app.ai import fla as ai, llm
from app.ai.schemas import AskAnswer, Claim, LinePick, LinePicks, NoticeCover
from app.errors import ApiError
from app.fla.statements import Statements
from tests.ai.helpers import make_ai
from tests.fla.test_fla_statements import statements, xlsx

PARTIES = [{"id": 1, "kind": "fdi_10", "name": "Alpine Capital GmbH", "country": "Germany", "pct_prev": None, "pct_cur": 30, "figures": {}},
           {"id": 2, "kind": "odi_10", "name": "Quokka Pte Ltd", "country": "Singapore", "pct_prev": None, "pct_cur": None, "figures": {"acc.3.2.amtCur": "5"}},
           {"id": 3, "kind": "fdi_10", "name": "Foreign Holdings BV", "country": None, "pct_prev": None, "pct_cur": 20, "figures": {}}]


@pytest.fixture
def s(tmp_path):
    llm.reset_limiter()
    yield make_ai(tmp_path)
    llm.set_runner(None)


def says(*answers):
    """Each call takes the next answer (the last one again and again); what was sent is collected."""
    seen, left = [], list(answers)
    llm.set_runner(lambda p, sy, u, sc: seen.append(u) or (left.pop(0) if len(left) > 1 else left[0]))
    return seen


def pick(item, line, words):
    return LinePick(item=item, line=line, words=words)


def number(seen, words):
    """The number a line was sent under."""
    return next(ln.split(":")[0] for ln in "".join(seen).splitlines() if ln.startswith("L") and ln.endswith(words))


BOOK = xlsx(statements([["Equity share capital", 1, 15, 15], ["Accumulated balance carried forward", 2, 85.5, 45], ["Loan from Alpine Capital GmbH", 3, 7771, 3]],
                       [["Income from software services", 3, 800, 760], ["Sale of goods", 3, 20, 10], ["Gross takings", None, 820, 770], ["Total", None, 1, 1]]))


@pytest.fixture
def st():
    return Statements(BOOK, 2026)


def numbers_of(s, st):
    seen = says(LinePicks())
    ai.lines(s, st, {}, ["revenue"], PARTIES)
    return seen


def test_only_the_wording_of_lines_is_sent(s, st):
    seen = numbers_of(s, st)
    text = "".join(seen)
    assert "Income from software services" in text and "revenue: sales" in text and "Loan from [INVESTOR_1]" in text
    for secret in ("7771", "85.5", "800", "Alpine", ": Total\n", "exports:"):
        assert secret not in text, secret


def test_a_suggested_line_must_be_in_the_file(s, st):
    seen = numbers_of(s, st)
    n = number(seen, "Income from software services")
    says(LinePicks(picks=[pick("revenue", n, "Gross takings"), pick("revenue", "L999", "Income from software services"), pick("made up", n, "Income from software services"), pick("exports", n, "Income from software services")]))
    out = ai.lines(s, st, {}, ["revenue"], PARTIES)
    assert out["picks"] == {} and out["not_found"] == ["Revenue from operations"]
    says(LinePicks(picks=[pick("[revenue]", f"[{n}]", "Income from software services")]))
    out = ai.lines(s, st, {}, ["revenue"], PARTIES)
    assert [st.lines[i]["label"] for i in out["picks"]["revenue"]] == ["Income from software services"] and out["lines"][0]["cur"] == "800" and out["all_read"]


def test_a_total_is_not_added_to_its_parts(s, st):
    seen = numbers_of(s, st)
    says(LinePicks(picks=[pick("revenue", number(seen, w), w) for w in ("Income from software services", "Sale of goods", "Gross takings")]))
    assert [st.lines[i]["label"] for i in ai.lines(s, st, {}, ["revenue"], PARTIES)["picks"]["revenue"]] == ["Gross takings"]
    says(LinePicks(picks=[pick("revenue", number(seen, w), w) for w in ("Income from software services", "Sale of goods", "Equity share capital")]))       # one sheet only
    assert len(ai.lines(s, st, {}, ["revenue"], PARTIES)["picks"]["revenue"]) == 2


def test_a_line_serves_one_item(s, st):
    seen = numbers_of(s, st)
    w = "Accumulated balance carried forward"
    n = number(seen, w)
    says(LinePicks(picks=[pick("4.1", n, w), pick("4.2", n, w), pick("1.2", n, w)]))
    out = ai.lines(s, st, {}, ["4.1", "4.2", "1.2"], PARTIES)
    assert set(out["picks"]) == {"4.1", "4.2"} and out["picks"]["4.1"] == out["picks"]["4.2"]
    chosen = out["picks"]["4.1"]
    seen = says(LinePicks())
    ai.lines(s, st, {"4.1": chosen}, ["4.2"], PARTIES)
    assert w not in "".join(seen)                                                      # what is chosen already is not offered


def test_a_long_file_is_read_in_parts(s):
    raw = xlsx(statements([[f"Line of the balance sheet with quite a long wording number {'x' * (i % 40)}{i}", None, i + 1, i] for i in range(400)], [["Takings", None, 5, 4]]))
    st = Statements(raw, 2026)
    seen = says(LinePicks())
    out = ai.lines(s, st, {}, ["revenue"], [])
    assert len(seen) == min(ai.MAX_PIECES, len(seen)) > 1 and all(len(u) < 3000 * 4 for u in seen)
    calls = []

    def limited(p, sy, u, sc):
        calls.append(u)
        if len(calls) > 1:
            raise ApiError(429, "ai_rate_limited", "busy")
        return LinePicks()
    llm.set_runner(limited)
    out = ai.lines(s, st, {}, ["revenue"], [])
    assert out["limited"] and not out["all_read"]


def test_names_are_replaced_and_put_back(s):
    seen = says(AskAnswer(claims=[Claim(text="[INVESTOR_1] holds 30%.", chunk_id="f1", quote="[INVESTOR_1]: holding 30%"), Claim(text="It holds 31%.", chunk_id="f1", quote="[INVESTOR_1]: holding 30%")]))
    out = ai.ask(s, "How much does Alpine hold, and Foreign?", [{"title": "Alpine  Capital GmbH", "text": "Alpine Capital GmbH: holding 30%. QUOKKA PTE LTD. PAN ABCDE1234F, a@example.com"}], PARTIES)
    text = "".join(seen)
    assert not any(x in text for x in ("Alpine", "Quokka", "QUOKKA", "ABCDE1234F", "a@example.com")) and "[OVERSEAS_1]" in text and "and Foreign?" in text
    assert [a["text"] for a in out["answer"]] == ["Alpine Capital GmbH holds 30%."] and out["answer"][0]["citation"] == "Alpine  Capital GmbH" and "left out" in out["note"]


def test_no_verdict_is_given(s):
    facts = [{"title": "Return", "text": "Status: Draft\nDays late: 168"}]
    late, verdict = Claim(text="The return is 168 days late.", chunk_id="f1", quote="Days late: 168"), Claim(text="This breaches the rule.", chunk_id="f1", quote="Days late: 168")
    says(AskAnswer(claims=[late, verdict]))
    out = ai.ask(s, "Is it correct?", facts, [])
    assert [a["text"] for a in out["answer"]] == ["The return is 168 days late."] and "for you to decide" in out["note"]
    says(AskAnswer(claims=[verdict]))
    assert ai.ask(s, "Is it correct?", facts, [])["declined"]


def test_the_guidance_that_fits(s):
    first = lambda q: ai.guidance(q)[0]["title"]                                          # noqa: E731
    assert "4.2" in first("What goes in 4.2?") and "1.1(a)" in first("Do we enter 1.1(a) at face value?") and "Due date" in first("When do we file if the accounts are unaudited?")
    assert ai.guidance("weather in Pune") == [] and all(len(ai.guidance(q)) <= 5 for q in ("equity shares of the company", "what"))


def detail(**r):
    ret = {"year_end": 2026, "year": "2025-2026", "status": "Draft", "is_provisional": False, "particulars": {"name": "Sample Limited"}, "figures": {}, **r}
    return {"return": ret, "company": {"name": "Sample Limited"}, "parties": PARTIES, "work": {"findings": []}, "due_on": "2026-07-15", "days_left": -3}


def test_what_the_client_still_has_to_give():
    none = {"saved": {}, "letters": [{"kind": "authority", "missing": ["Signer"]}]}
    text = "\n".join(ai.awaited(detail(), none))
    assert "PAN" in text and "balance sheet" in text and "Foreign Holdings BV: country" in text and "Quokka Pte Ltd: percentage held" in text and "Quokka Pte Ltd: the currency" in text and "FLAIR" not in text
    assert "FLAIR registration letters: Signer" in "\n".join(ai.awaited(detail(), {**none, "saved": {"date": "2026-01-01"}}))
    full = detail(particulars={f["id"]: "x" for f in ai.form.PARTICULARS}, figures={"1.1a.amtCur": "1", "3.2.amtCur": "1", "4.1.amtCur": "0", "5.2.amtCur": "1"})
    full["parties"] = PARTIES[:1]
    assert ai.awaited(full, none) == []


def test_messages_are_worded_by_the_model_and_filled_by_code(s):
    seen = says(NoticeCover(cover="Dear {recipient_name},\nWe are preparing the return and still need the details below."))
    out = ai.message(s, "missing", detail(), ["Details of the company: PAN"])
    assert out["text"].startswith("Dear {recipient_name},\n\nWe are preparing") and "1. Details of the company: PAN" in out["text"] and "was due by" in out["text"] and not out["standard"]
    assert "Sample" not in "".join(seen) and "PAN" not in "".join(seen)
    says(NoticeCover(cover="Dear {recipient_name},\nPlease pay a penalty of Rs. 7500 by Monday."))
    out = ai.message(s, "nil", detail(particulars={"contact": "Asha Example"}), [])
    assert out["standard"] and out["text"].startswith("Dear Asha Example,") and "7500" not in out["text"] and "31 March 2026" in out["text"]
