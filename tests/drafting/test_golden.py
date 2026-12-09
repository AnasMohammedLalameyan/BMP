"""Golden documents: the Python port must produce the same documents as the CLIENT'S OWN generators.

tests/drafting/fixtures/client_golden.json is written by tests/drafting/tools/client_golden.js, which runs the client's
app.js (read only) on one seeded company: three Board meetings (the first of the year with the disclosure resolution;
a physical meeting with leave, invitees, a circular resolution, a special item and the pre-AGM items; a VC meeting at
shorter notice) and one CSR Committee meeting with the CSR pack. Each document is compared twice: as HTML (markup the
same once whitespace between tags is ignored) and as the plain text a reader sees.
"""
import html
import json
import re
from pathlib import Path

import pytest

from app.drafting.generators import Drafter
from app.drafting import html_docx

FIX = json.loads((Path(__file__).parent / "fixtures" / "client_golden.json").read_text(encoding="utf-8"))
SCEN = FIX["scenario"]


def drafter():
    return Drafter(SCEN["company"], SCEN["meetings"], {"place": SCEN["docSettings"]["place"]})


def meeting(mid):
    return next(m for m in SCEN["meetings"] if m["id"] == mid)


def squash(h: str) -> str:
    return re.sub(r"\s*(<[^>]+>)\s*", r"\1", re.sub(r"\s+", " ", h)).strip()


def text(h: str) -> str:
    t = re.sub(r"<br\s*/?>|</p>|</li>|</tr>|</td>|</th>", " ", h)
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", t))).strip()


CASES = [(mid, kind) for mid in ("m0", "m1", "m2", "mc1") for kind in FIX["docs"][mid] if kind != "ctc"]


@pytest.mark.parametrize("mid,kind", CASES)
def test_document_matches_client(mid, kind):
    want = FIX["docs"][mid][kind]
    got = drafter().generate(kind, meeting(mid))
    assert text(got) == text(want)
    assert squash(got) == squash(want)


@pytest.mark.parametrize("mid", ["m0", "m1", "m2", "mc1"])
def test_ctc_one_per_resolution_matches_client(mid):
    d, m = drafter(), meeting(mid)
    want = FIX["docs"][mid]["ctc"]
    got = d.ctc_resolution_items(m)
    assert [a["id"] for a in got] == [w["agenda_id"] for w in want]
    for a, w in zip(got, want):
        assert squash(d.generate("ctc", m, agenda_id=a["id"])) == squash(w["html"])


@pytest.mark.parametrize("mid", ["m0", "m1", "m2"])
def test_dates_first_meeting_and_conflicts_match_client(mid):
    from app.drafting.agenda_rules import detect_conflicts
    d, m, ex = drafter(), meeting(mid), FIX["extra"][mid]
    assert d.is_first_bm(m) == ex["first_bm"]
    got = d.bm_dates(m)
    want = ex["dates"]
    assert (got["prev"] or {}).get("date") == want["prev"]
    for k in ("noticeDue", "draftMinutesCirc", "minutesEntry", "nextDue", "gapFromPrev"):
        assert got[k] == want[k], k
    assert detect_conflicts(m["agenda"]) == ex["conflicts"]
    assert d.quorum() == FIX["extra"]["quorum"]


def test_default_wording_is_the_clients():
    from app.drafting.wording import DEFAULT_WORDING
    assert DEFAULT_WORDING == FIX["default_wording"]


@pytest.mark.parametrize("mid,kind", [("m1", "notice"), ("m1", "minutes"), ("mc1", "minutes"), ("m0", "attendance")])
def test_word_file_carries_the_same_text_and_tables(mid, kind):
    """The .docx built from a document keeps every word and the table structure."""
    import io
    import docx
    want = FIX["docs"][mid][kind]
    data = html_docx.html_to_docx_bytes(want, html_docx.Typography())
    doc = docx.Document(io.BytesIO(data))
    body = re.sub(r"(^|\n)\d+\.\t", r"\1", html_docx.docx_text(doc))          # <ol> numbers are written as "1.<tab>"
    words = re.sub(r"\s+", " ", body).strip()
    assert words.replace(" ", "") == text(want).replace(" ", "")
    assert len(doc.tables) == want.count("<table")


KIND = {"shorter": "shorter_consent", "ackNotice": "ack_notice", "ackDraft": "ack_draft_minutes", "ackSigned": "ack_signed_minutes"}
GEN_DOC = [(mid, k) for mid in FIX["gen_doc"] for k in FIX["gen_doc"][mid]]


@pytest.mark.parametrize("mid,key", GEN_DOC)
def test_drafting_tab_output_matches_client_gendoc(mid, key):
    """genDoc - the client's default templates filled with docTokens - is what our Generate produces."""
    from app.drafting.tokens import document_html
    got = document_html(drafter(), KIND.get(key, key), meeting(mid))
    want = FIX["gen_doc"][mid][key]
    assert text(got) == text(want)
    assert squash(got) == squash(want)


def test_default_templates_are_the_clients():
    from app.drafting.tokens import DEFAULT_TEMPLATES
    ours = {k.replace("cmt_ack_notice", "cmt_ackNotice").replace("cmt_ack_draft_minutes", "cmt_ackDraft")
            .replace("cmt_ack_signed_minutes", "cmt_ackSigned").replace("shorter_consent", "shorter"): v
            for k, v in DEFAULT_TEMPLATES.items()}
    assert {k: squash(v) for k, v in ours.items()} == {k: squash(v) for k, v in FIX["default_templates"].items()}
