"""A private placement's documents through the API: statements, drafting, letters, versions, maker-checker, and who may do what."""
import io
import zipfile

import pytest
from docx import Document

from app.placement.documents import STATEMENTS
from tests.api.test_placements_api import edit, load, new

ANSWERS = {k: {"standard": True} if s.standard else {"text": "None"} for k, s in STATEMENTS.items()}
WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def words(data: bytes) -> str:
    d = Document(io.BytesIO(data))
    return "\n".join([p.text for p in d.paragraphs] + [c.text for t in d.tables for row in t.rows for c in row.cells])


@pytest.fixture
def issue(manager):
    """An issue of 300 shares to two people; returns its id."""
    d = new(manager, number_of_securities=300, issue_price="100", face_value="10", premium="90", total_amount="30000")
    pid = d["placement"]["id"]
    for name, n in (("First Person", 100), ("Second Person", 200)):
        manager.ok(manager.post(f"/placements/{pid}/allottees", {"name": name, "pan": "ABCDE1234F", "number_of_securities": n}), 201)
    return pid


def panel(sess, pid):
    return sess.ok(sess.get(f"/placements/{pid}/documents"))


def one(sess, pid, kind):
    return next(s for s in panel(sess, pid)["documents"] if s["doc_kind"] == kind)


def letters(sess, pid, **q):
    return sess.ok(sess.get(f"/placements/{pid}/letters", params=q))


def make(sess, pid, kind, **body):
    return sess.ok(sess.post(f"/placements/{pid}/documents/{kind}/generate", body), 201)["documents"]


def answer(sess, pid, answers=None):
    return sess.put(f"/placements/{pid}/statements", {"answers": answers or ANSWERS, "updated_at": panel(sess, pid)["updated_at"]})


def fetch(sess, doc_id):
    r = sess.get(f"/placement-documents/{doc_id}/download")
    assert r.status_code == 200, r.text
    return r


def test_every_document_of_an_issue_is_drafted_and_filed(manager, owner, issue):
    p = panel(manager, issue)
    assert [s["doc_kind"] for s in p["documents"]] == ["pas4", "board_offer", "egm_notice", "board_allotment", "pas5", "allottee_list", "mgt1", "capital_statement"]
    assert all(s["current"] is None for s in p["documents"])
    for s in p["documents"]:
        doc = make(manager, issue, s["doc_kind"])[0]
        r = fetch(manager, doc["id"])
        assert r.headers["content-type"] == WORD and "attachment" in r.headers["content-disposition"] and len(words(r.content)) > 200
        assert "<" not in manager.ok(manager.get(f"/placement-documents/{doc['id']}/preview"))["filename"]
        filed = owner.execute("SELECT t.code, d.company_id FROM core.document d JOIN core.document_type t ON t.id = d.document_type_id WHERE d.id = %s", (doc["document_id"],)).fetchone()
        assert filed == {"code": "DRAFT_PLACEMENT", "company_id": 2}
    now = panel(manager, issue)["documents"]
    assert all(s["current"]["status"] == "Draft" and s["current"]["version"] == 1 and not s["outdated"] for s in now)
    listed = words(fetch(manager, one(manager, issue, "allottee_list")["current"]["id"]).content)
    assert "First Person" in listed and "Second Person" in listed and "₹ 30,000" in listed
    register = {r["sr_no"]: r for r in load(manager, {"placement": {"id": issue}})["required_documents"]}
    assert register[6]["status"] == register[10]["status"] == "Drafted" and register[6]["document_id"] and register[1]["status"] == "Pending"


def test_a_changed_detail_shows_and_must_be_drafted_again_before_review(manager, issue):
    doc = make(manager, issue, "board_offer")[0]
    d = load(manager, {"placement": {"id": issue}})
    manager.ok(edit(manager, d, premium="91"))
    assert one(manager, issue, "board_offer")["outdated"] is True
    r = manager.post(f"/placement-documents/{doc['id']}/send-for-review")
    assert r.status_code == 409 and r.json()["error"]["code"] == "outdated"
    second = make(manager, issue, "board_offer")[0]
    s = one(manager, issue, "board_offer")
    assert second["version"] == 2 and s["outdated"] is False and [v["version"] for v in s["versions"]] == [1, 2]
    diff = manager.ok(manager.get(f"/placement-documents/{second['id']}/diff"))
    assert (diff["from"], diff["to"]) == (1, 2) and "91" in str(diff)
    assert manager.post(f"/placement-documents/{doc['id']}/send-for-review").json()["error"]["code"] == "not_current"


def test_statements_are_answered_by_a_named_person_before_review(manager, admin, issue):
    doc = make(manager, issue, "pas4")[0]
    assert "NIL" not in words(fetch(manager, doc["id"]).content)
    r = manager.post(f"/placement-documents/{doc['id']}/send-for-review")
    assert r.status_code == 409 and r.json()["error"]["code"] == "statements_open"
    for bad in ({"nonsense": {"standard": True}}, {"litigation": {"text": " "}}, {"prior_allotments": {"standard": True}}):
        assert list(answer(manager, issue, bad).json()["error"]["fields"]) == list(bad)
    seen = panel(manager, issue)["updated_at"]
    out = manager.ok(answer(manager, issue))
    assert all(s["answered"] for s in out["statements"]["items"]) and out["statements"]["confirmed_by_name"] == manager.user["name"]
    assert manager.put(f"/placements/{issue}/statements", {"answers": ANSWERS, "updated_at": seen}).status_code == 409
    assert one(manager, issue, "pas4")["outdated"] is True
    doc = make(manager, issue, "pas4")[0]
    assert "NIL" in words(fetch(manager, doc["id"]).content)
    manager.ok(manager.post(f"/placement-documents/{doc['id']}/send-for-review"))
    # one answer withdrawn: the others stay
    out = manager.ok(answer(manager, issue, {"litigation": None}))
    assert [s["key"] for s in out["statements"]["items"] if not s["answered"]] == ["litigation"]
    # the statements cannot be slipped in another way
    d = load(manager, {"placement": {"id": issue}})
    assert edit(manager, d, disclosures=ANSWERS).status_code == 422
    v = d["placement"]["updated_at"]
    assert admin.patch(f"/entities/private_placement/{issue}", {"disclosures": ANSWERS, "updated_at": v}).status_code == 422


def test_a_document_is_checked_by_somebody_else(manager, admin, issue):
    doc = make(manager, issue, "pas5")[0]
    url = f"/placement-documents/{doc['id']}"
    assert manager.post(url + "/signed").status_code == 409
    manager.ok(manager.post(url + "/send-for-review"))
    assert one(manager, issue, "pas5")["current"]["requested_by_name"] == manager.user["name"]
    assert manager.post(url + "/decision", {"decision": "approve"}).status_code == 403                    # not one's own
    assert manager.post(f"/placements/{issue}/documents/pas5/generate").status_code == 409                # nor changed meanwhile
    assert manager.post(url + "/upload-version", files={"file": ("x.docx", fetch(manager, doc["id"]).content, WORD)}, json=None).status_code == 409
    queue = admin.ok(admin.get("/drafting/reviews"))["placements"]
    assert [(q["placement_id"], q["mine"]) for q in queue if q["id"] == doc["id"]] == [(issue, False)]
    assert admin.post(url + "/decision", {"decision": "return"}).status_code == 422                       # say why
    admin.ok(admin.post(url + "/decision", {"decision": "return", "note": "Check the bank account"}))
    s = one(manager, issue, "pas5")["current"]
    assert s["status"] == "Draft" and s["review_note"] == "Check the bank account"
    manager.ok(manager.post(url + "/send-for-review"))
    admin.ok(admin.post(url + "/decision", {"decision": "approve"}))
    assert admin.post(url + "/decision", {"decision": "approve"}).status_code == 409
    assert manager.ok(manager.post(url + "/signed"))["document"]["status"] == "Signed"
    entries = str(manager.ok(manager.get(f"/placements/{issue}/history")))
    assert "Approval: Form PAS-5 - Record of Offer v1" in entries
    # the status cannot be set by editing the record
    v = one(admin, issue, "pas5")["current"]["updated_at"]
    assert admin.patch(f"/entities/placement_document/{doc['id']}", {"status": "Draft", "updated_at": v}).status_code == 422
    assert admin.post("/entities/placement_document", {"doc_kind": "pas5"}).status_code == 405


def test_a_document_edited_in_word_comes_back_as_the_next_version(manager, issue):
    doc = make(manager, issue, "board_allotment")[0]
    d = Document(io.BytesIO(fetch(manager, doc["id"]).content))
    d.add_paragraph("Typed in Word.")
    out = io.BytesIO()
    d.save(out)
    url = f"/placement-documents/{doc['id']}/upload-version"
    assert manager.http.post("/api" + url, files={"file": ("x.docx", b"not word", WORD)}).status_code == 422
    v2 = manager.ok(manager.http.post("/api" + url, files={"file": ("mine.docx", out.getvalue(), WORD)}), 201)["document"]
    assert (v2["version"], v2["origin"], v2["status"]) == (2, "uploaded", "Draft")
    s = one(manager, issue, "board_allotment")
    assert "Typed in Word." in words(fetch(manager, v2["id"]).content) and s["missing"] == [] and s["outdated"] is False


def test_each_allottee_gets_their_own_letters(manager, admin, issue):
    manager.ok(answer(manager, issue))
    out = letters(manager, issue)
    ids = out["ids"]
    assert out["listed"] == 2 and len(ids) == 2 and out["counts"]["pas4"]["drafted"] == 0
    assert manager.get(f"/placements/{issue}/letters/pas4/zip").status_code == 422
    docs = make(manager, issue, "pas4", allottee_ids=ids)
    make(manager, issue, "covering_letter", allottee_ids=ids)
    first, second = (words(fetch(manager, d["id"]).content) for d in docs)
    assert "First Person" in first and "Second Person" not in first and "Second Person" in second and "First Person" not in second
    assert one(manager, issue, "pas4")["current"] is None                                                  # the specimen is its own document
    assert [r["name"] for r in letters(manager, issue, q="second")["rows"]] == ["Second Person"]
    r = manager.get(f"/placements/{issue}/letters/pas4/zip")
    names = zipfile.ZipFile(io.BytesIO(r.content)).namelist()
    assert r.headers["content-type"] == "application/zip" and len(names) == 2 and "First Person" in names[0]
    # all of them at once
    act = f"/placements/{issue}/letters/pas4/"
    assert manager.ok(manager.post(act + "send")) == {"done": 2, "refused": []}
    assert [letters(s, issue)["counts"]["pas4"]["to_check"] for s in (manager, admin)] == [0, 2]
    mine = manager.ok(manager.post(act + "approve"))
    assert mine["done"] == 0 and len(mine["refused"]) == 2                                                 # not one's own
    assert manager.post(f"/placements/{issue}/documents/pas4/generate", {"allottee_ids": ids}).status_code == 409
    assert admin.ok(admin.post(act + "approve"))["done"] == 2
    assert letters(manager, issue)["counts"]["pas4"] == {"drafted": 2, "draft": 0, "under_review": 0, "approved": 2, "to_check": 0}


def test_the_word_file_is_laid_out_to_be_read(manager, issue):
    d = Document(io.BytesIO(fetch(manager, make(manager, issue, "mgt1")[0]["id"]).content))
    page = d.sections[0]
    widths = [c.width for c in d.tables[0].rows[0].cells]
    room = page.page_width - page.left_margin - page.right_margin
    assert page.page_width > page.page_height and 0.99 * room < sum(widths) < 1.01 * room and widths[2] > widths[7]   # the status gets more than the certificate no.
    d = Document(io.BytesIO(fetch(manager, make(manager, issue, "pas4")[0]["id"]).content))
    assert not [p.text for p in d.paragraphs if "\n" in p.text and p.alignment is not None and p.alignment == 3]   # 3: justified


def test_what_drafting_refuses(manager, issue):
    other = new(manager)["placement"]["id"]
    ids = letters(manager, issue)["ids"]
    tries = [(issue, "nothing", {}, 422), (issue, "covering_letter", {}, 422), (issue, "pas5", {"allottee_ids": ids}, 422),
             (issue, "pas4", {"allottee_ids": []}, 422), (issue, "pas4", {"allottee_ids": ["1"]}, 422), (issue, "pas4", {"allottee_ids": list(range(1, 60))}, 422),
             (other, "pas4", {"allottee_ids": ids}, 404)]
    for pid, kind, body, status in tries:
        assert manager.post(f"/placements/{pid}/documents/{kind}/generate", body).status_code == status, (kind, body)
    doc = make(manager, issue, "pas5")[0]
    assert manager.get(f"/placement-documents/{doc['id']}/download", params={"format": "exe"}).status_code == 422
    assert manager.get(f"/placement-documents/{doc['id']}/diff").status_code == 422
    manager.ok(manager.post(f"/placements/{issue}/archive"))
    assert manager.post(f"/placements/{issue}/documents/pas5/generate").status_code in (404, 409, 422)


def test_who_may_see_and_draft(admin, client, manager, anon):
    pid = new(admin, 1)["placement"]["id"]
    doc = make(admin, pid, "pas5")[0]
    assert panel(client, pid)["can_write"] is False and client.get(f"/placement-documents/{doc['id']}/download").status_code == 200
    writes = [("post", f"/placements/{pid}/documents/pas5/generate", {}), ("put", f"/placements/{pid}/statements", {"answers": ANSWERS, "updated_at": "2026-01-01"}),
              ("post", f"/placements/{pid}/letters/pas4/send", {}), *(("post", f"/placement-documents/{doc['id']}/{a}", {}) for a in ("send-for-review", "decision", "signed"))]
    for sess, status in ((client, 403), (manager, 404)):
        assert [getattr(sess, m)(u, b).status_code for m, u, b in writes] == [status] * len(writes)
    for path in (f"/placements/{pid}/documents", f"/placements/{pid}/letters", f"/placement-documents/{doc['id']}/download", f"/placement-documents/{doc['id']}/preview"):
        assert manager.get(path).status_code == 404 and anon.get(path).status_code == 401
