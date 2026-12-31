"""AI for IPO due diligence through the API: off means off, access, nothing written, holders never sent. Fake model."""
import sys
from pathlib import Path

import pytest

from app.ai import index, llm
from app.ai.schemas import AskAnswer, Claim, FileMatch, FileMatches, NoticeCover
from tests.ai.helpers import docx_bytes, fake_embed, make_ai
from tests.api.test_ipo_api import item, new, put, url

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ipo"))
import ipo_papers as papers  # noqa: E402

TABLES = ("core.ipo_engagement", "core.ipo_requirement", "core.ipo_requirement_document", "core.document", "core.ipo_capital")


@pytest.fixture
def ai_on(app, tmp_path):
    app.state.ai_settings = make_ai(tmp_path)
    llm.reset_limiter()
    index.set_embedder(fake_embed)
    yield app.state.ai_settings
    llm.set_runner(None)
    index.set_embedder(None)
    app.state.ai_settings = None


def state(owner):
    out = [owner.execute(f"SELECT count(*) AS n, max(updated_at) AS m FROM {t}").fetchone() for t in TABLES]
    owner.commit()
    return out


def match(sess, d, data=None, name="fs.docx", **form):
    return sess.http.post(f"/api/ai{url(d, '/match')}", files={"file": (name, data)} if data is not None else None, data=form)


def store(sess, lines, name, company=2):
    r = sess.http.post("/api/documents/upload", data={"company_id": company}, files={"file": (name, docx_bytes(lines))})
    return sess.ok(r, 201)["document"]["id"]


def test_off_means_off(app, manager, tmp_path):
    d = new(manager)
    app.state.ai_settings = make_ai(tmp_path, enabled=False)
    try:
        for r in (match(manager, d, b"x"), manager.post("/ai" + url(d, "/ask"), {"question": "q"}), manager.post("/ai" + url(d, "/message"), {"kind": "reminder"})):
            assert r.status_code == 503
    finally:
        app.state.ai_settings = None


def test_a_file_is_matched_and_nothing_is_written(ai_on, manager, client, owner):
    d, raw = new(manager), docx_bytes(["AUDITED FINANCIAL STATEMENTS", "for the year ended 31 March 2025"])
    before = state(owner)
    llm.set_runner(lambda p, sy, u, sc: FileMatches(matches=[FileMatch(item="B4", source_quote="Audited financial statements")]))
    out = manager.ok(match(manager, d, raw))
    assert [(m["ref"], m["item_id"], m["attached"]) for m in out["matches"]] == [("B4", item(d, "B4")["id"], False)] and state(owner) == before
    doc = store(manager, ["AUDITED FINANCIAL STATEMENTS"], "FS 2025.docx")
    manager.ok(manager.post(url(d, f"/items/{item(d, 'B4')['id']}/files"), {"document_id": doc}), 201)
    out = manager.ok(match(manager, d, document_id=str(doc)))
    assert out["document_id"] == doc and out["matches"][0]["attached"]
    assert match(manager, d).status_code == 422 and match(manager, d, b"x", "v.exe").status_code == 422
    assert match(manager, d, document_id="99999999").status_code == 404
    assert match(client, d, raw).status_code in (403, 404)
    manager.ok(manager.post(url(d, "/archive")))
    assert match(manager, d, raw).status_code == 409


def test_questions_use_the_tracker_and_only_its_own_files(ai_on, manager, client, owner):
    d = manager.ok(put(manager, new(manager, contact_name="Zebediah Contact", contact_email="z@example.com"), "D1", remarks="Being traced by the client"))
    own, other = store(manager, ["The ESOP scheme quokka was approved in May"], "Scheme quokka.docx"), store(manager, ["Unrelated wombat paper about the ESOP scheme"], "Wombat.docx")
    manager.ok(manager.post(url(d, f"/items/{item(d, 'D1')['id']}/files"), {"document_id": own}), 201)
    seen, before = [], state(owner)

    def runner(p, sy, u, sc):
        seen.append(u)
        return AskAnswer(claims=[Claim(text="The scheme was approved in May.", chunk_id="d1", quote="ESOP scheme quokka was approved in May")])
    llm.set_runner(runner)
    out = manager.ok(manager.post("/ai" + url(d, "/ask"), {"question": "When was the ESOP scheme approved?"}))
    assert out["answer"][0]["citation"] == "Scheme quokka.docx, page 1" and state(owner) == before and other
    assert "Being traced by the client" in seen[0] and "waiting 25 days" in seen[0]
    for secret in ("wombat", "Wombat", "Zebediah", "z@example.com"):
        assert secret not in seen[0], secret
    assert manager.post("/ai" + url(d, "/ask"), {"question": " "}).status_code == 422
    assert client.post("/ai" + url(d, "/ask"), {"question": "q"}).status_code == 404


def test_holders_of_the_share_capital_are_not_sent(ai_on, manager):
    d, raw = new(manager), papers.book(Allotments=papers.ALLOTMENTS, Transfers=papers.TRANSFERS)
    manager.ok(manager.http.post(f"/api{url(d, '/capital/workbook')}", files={"file": ("cap.xlsx", raw)}), 201)
    names = [h["name"] for h in manager.ok(manager.get(url(d, "/capital")))["holders"]]
    seen = []
    llm.set_runner(lambda p, sy, u, sc: seen.append(u) or AskAnswer(insufficient=True))
    manager.ok(manager.post("/ai" + url(d, "/ask"), {"question": "How many entries?"}))
    assert names and "Entries read from the workbooks" in seen[0] and not [n for n in names if n in seen[0]]


def test_without_the_search_model_the_tracker_still_answers(ai_on, manager):
    d = new(manager)
    manager.ok(manager.post(url(d, f"/items/{item(d, 'D1')['id']}/files"), {"document_id": store(manager, ["ESOP"], "s.docx")}), 201)

    def broken(texts):
        from app.errors import ApiError
        raise ApiError(503, "ask_unavailable", "x")
    index.set_embedder(broken)
    llm.set_runner(lambda p, sy, u, sc: AskAnswer(claims=[Claim(text="35 are pending.", chunk_id="f2", quote="Pending: 35")] if "Pending: 35" in u else []))
    out = manager.ok(manager.post("/ai" + url(d, "/ask"), {"question": "How many are pending?"}))
    assert out["declined"] or "could not be searched" in out["note"]


def test_reminders(ai_on, manager, client):
    d = new(manager, contact_name="Asha Example")
    kinds = [k["key"] for k in manager.ok(manager.get("/ai/ipo-messages"))["kinds"]]
    llm.set_runner(lambda p, sy, u, sc: NoticeCover(cover="Dear {recipient_name},\nKindly send us the papers in the list below."))
    send = lambda who, k: who.post("/ai" + url(d, "/message"), {"kind": k})                       # noqa: E731
    out = manager.ok(send(manager, "reminder"))
    assert out["text"].startswith("Dear Asha Example,") and "Total outstanding items: 35" in out["text"]
    assert send(manager, "part").status_code == 409 and send(manager, "x").status_code == 422 and send(client, "reminder").status_code in (403, 404)
    d = manager.ok(put(manager, d, "A1", status="Received"))
    for k in kinds:
        manager.ok(send(manager, k))
    for c in d["certificates"]:
        for i in c["items"]:
            d = manager.ok(put(manager, d, i["ref"], status="Not Applicable"))
    assert send(manager, "reminder").status_code == 409
