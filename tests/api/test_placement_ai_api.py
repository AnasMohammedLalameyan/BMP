"""AI for private placements through the API: off means off, access, nothing written, allottees never sent. Fake model."""
import pytest

from app.ai import index, llm
from app.ai.schemas import AskAnswer, Claim, Found, NoticeCover
from tests.ai.helpers import docx_bytes, fake_embed, make_ai
from tests.api.test_placement_documents_api import make
from tests.api.test_placements_api import new

TABLES = ("core.private_placement", "core.placement_allottee", "core.document", "core.placement_document", "ops.confirmation")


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


def suggest(sess, pid, data=None, name="v.docx", **form):
    return sess.http.post(f"/api/ai/placements/{pid}/suggest", files={"file": (name, data)} if data is not None else None, data=form)


def test_off_means_off(app, manager, tmp_path):
    pid = new(manager)["placement"]["id"]
    app.state.ai_settings = make_ai(tmp_path, enabled=False)
    try:
        for r in (manager.post("/ai/placements/describe", {"company_id": 2, "text": "x"}), suggest(manager, pid, b"x"), manager.post(f"/ai/placements/{pid}/ask", {"question": "q"}),
                  manager.post(f"/ai/placements/{pid}/message", {"kind": "offer"})):
            assert r.status_code == 503 and r.json()["error"]["code"] == "ai_unavailable"
    finally:
        app.state.ai_settings = None


def test_a_report_is_read_and_nothing_is_written(ai_on, manager, client, owner):
    pid = new(manager)["placement"]["id"]
    before = state(owner)
    llm.set_runner(lambda p, sy, u, sc: sc(value_per_security=Found(value="Rs. 95", source_quote="value of one share is Rs. 95")))
    raw = docx_bytes(["Report of the registered valuer for the proposed issue", "The fair value of one share is Rs. 95"])
    out = manager.ok(suggest(manager, pid, raw))
    assert [(f["key"], f["proposed"], f["tier"]) for f in out["fields"]] == [("value_per_security", "95", "high")] and out["document"] == "v.docx"
    assert state(owner) == before
    assert suggest(manager, pid).status_code == 422 and suggest(manager, pid, b"x", "v.exe").status_code == 422
    other = owner.execute("SELECT id FROM core.document WHERE company_id = 1 LIMIT 1").fetchone()
    owner.commit()
    if other:
        assert suggest(manager, pid, document_id=str(other["id"])).status_code == 404
    assert suggest(client, pid, raw).status_code in (403, 404)


def test_questions_send_no_allottee(ai_on, manager, client, owner):
    pid = new(manager, number_of_securities=100, issue_price="10", bank_account_no="50200012345678", valuer_email="v@example.com")["placement"]["id"]
    manager.ok(manager.post(f"/placements/{pid}/allottees", {"name": "Zebediah Private", "pan": "ABCDE1234F", "email": "z@example.com", "number_of_securities": 100}), 201)
    seen, before = [], state(owner)

    def runner(p, sy, u, sc):
        seen.append(u)
        return AskAnswer(claims=[Claim(text="One allottee is listed for 100 securities.", chunk_id="f4", quote="Securities taken: 100")])
    llm.set_runner(runner)
    out = manager.ok(manager.post(f"/ai/placements/{pid}/ask", {"question": "How many allottees?"}))
    assert out["answer"][0]["citation"] == "Allottees" and state(owner) == before
    assert "Compliance check" in seen[0] and "Step 1 " in seen[0]
    for secret in ("Zebediah", "ABCDE1234F", "example.com", "50200012345678"):
        assert secret not in seen[0], secret
    assert manager.post(f"/ai/placements/{pid}/ask", {"question": " "}).status_code == 422
    assert client.post(f"/ai/placements/{pid}/ask", {"question": "q"}).status_code == 404


def test_messages_and_descriptions(ai_on, manager, client):
    pid = new(manager)["placement"]["id"]
    kinds = manager.ok(manager.get("/ai/placement-messages"))["kinds"]
    llm.set_runner(lambda p, sy, u, sc: NoticeCover(cover="Dear {recipient_name},\nPlease find the papers attached for you."))
    for k in kinds:
        assert "Dear {recipient_name}," in manager.ok(manager.post(f"/ai/placements/{pid}/message", {"kind": k["key"]}))["text"]
    assert manager.post(f"/ai/placements/{pid}/message", {"kind": "x"}).status_code == 422
    assert client.post(f"/ai/placements/{pid}/message", {"kind": "offer"}).status_code in (403, 404)
    llm.set_runner(lambda p, sy, u, sc: sc(issue_price=Found(value="100", source_quote="at Rs. 100 each")))
    assert manager.ok(manager.post("/ai/placements/describe", {"company_id": 2, "text": "shares at Rs. 100 each"}))["fields"][0]["proposed"] == "100"
    assert client.post("/ai/placements/describe", {"company_id": 2, "text": "x"}).status_code in (403, 404)
    assert manager.post("/ai/placements/describe", {"company_id": 2, "text": "x" * 2001}).status_code == 422


def test_papers_of_an_issue_stay_out_of_the_meeting_assistant(ai_on, manager):
    pid = new(manager)["placement"]["id"]
    before = {d["id"] for d in manager.ok(manager.get("/ai/documents", params={"company_id": 2}))["documents"]}
    make(manager, pid, "capital_statement")
    assert {d["id"] for d in manager.ok(manager.get("/ai/documents", params={"company_id": 2}))["documents"]} == before
