"""The share capital certificate through the API: files, decisions, the filled certificate, history, access."""
import io
import sys
from datetime import date
from pathlib import Path

from docx import Document

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ipo"))
import ipo_papers as papers  # noqa: E402

BONUS = "equity|2018-04-01|bonus|bonus issue"


def new(sess, company=2):
    return sess.ok(sess.post(f"/companies/{company}/ipo", {"requested_on": "2026-06-01"}), 201)["engagement"]["id"]


def send(sess, i, kind, name=None, raw=None, **form):
    return sess.http.post(f"/api/ipo/{i}/capital/{kind}", files={"file": (name, raw)} if name else None, data=form)


def started(sess, company=2):
    i = new(sess, company)
    return i, sess.ok(send(sess, i, "workbook", "Cap table.xlsx", papers.book(Allotments=papers.ALLOTMENTS, Transfers=papers.TRANSFERS)), 201)


def decide(sess, i, **body):
    return sess.patch(f"/ipo/{i}/capital", body)


def table(d, key):
    return next(t for t in d["annexures"] if t["key"] == key)["rows"]


def test_an_engagement_starts_without_share_capital(manager):
    d = manager.ok(manager.get(f"/ipo/{new(manager)}/capital"))
    assert (d["entries"], d["files"], d["annexures"], d["can_write"]) == (0, [], [], True)


def test_a_workbook_is_read(manager):
    _, d = started(manager)
    assert d["entries"] == 6 and d["counts"] == {"allotments": 4, "reductions": 0, "transfers": 2} and d["reconciled"] == {"total": 6, "missing": [], "repeated": []}
    assert [t["key"] for t in d["annexures"]] == ["B", "C", "D"] and [t["state"] for t in d["to_name"]] == ["open"] and d["base"] == {"given": None, "worked_out": 25000}
    assert {h["name"] for h in d["holders"]} == {"Asha Rao", "Vikram Rao", "Example Ventures Pvt. Ltd", "Meera Iyer", "Sunil Shah"} and "content" not in d["files"][0]


def test_reading_again_replaces_only_the_same_file(manager):
    i, d = started(manager)
    more = papers.ALLOTMENTS + [["01-04-2022", "Rights issue", 50, 10, 200, "Cash", "Asha Rao", 25050]]
    d = manager.ok(send(manager, i, "workbook", "cap TABLE.xlsx", papers.book(Allotments=more)), 201)
    assert d["entries"] == 5 and [f["in_use"] for f in d["files"]] == [True, False]
    d = manager.ok(send(manager, i, "workbook", "Transfers.xlsx", papers.book(T=papers.TRANSFERS)), 201)
    assert d["entries"] == 7
    old = d["files"][-1]["id"]
    d = manager.ok(manager.post(f"/ipo/{i}/capital/files/{old}/use"))
    assert d["entries"] == 8 and any("counted twice" in x["message"] for x in d["differences"])        # the transfers are now in two files
    d = manager.ok(manager.post(f"/ipo/{i}/capital/files/{old}/stop"))
    assert d["entries"] == 2
    assert send(manager, i, "workbook", "a.xlsx", papers.book(A=[["nothing"]])).status_code == 422 and send(manager, i, "workbook", "a.pdf", b"x").status_code == 422
    assert manager.ok(manager.get(f"/ipo/{i}/capital"))["entries"] == 2                                # a file that cannot be read changes nothing


def test_roles_names_and_the_base(manager):
    i, _ = started(manager)
    d = manager.ok(decide(manager, i, holders={"asha rao": {"role": "promoter"}}))
    d = manager.ok(decide(manager, i, holders={"asha rao": {"print_as": " Asha  V. Rao "}, "vikram rao": {"role": "promoter"}}))
    rows = table(d, "C")
    assert [r["text"] for r in rows if r["kind"] == "section"] == ["Asha V. Rao", "Vikram Rao"] and rows[-1]["cells"][:3] == ["Total (A+B)", "", "9,500"] and rows[-1]["cells"][6] == "38.00"
    d = manager.ok(decide(manager, i, pre_offer_shares=50000))
    assert table(d, "C")[-1]["cells"][6] == "19.00"
    d = manager.ok(decide(manager, i, pre_offer_shares=None, holders={"asha rao": {"print_as": None}}))
    assert d["base"]["given"] is None and table(d, "C")[0]["text"] == "Asha Rao"
    for bad in ({}, {"holders": {"nobody": {"role": "promoter"}}}, {"holders": {"asha rao": {"role": "king"}}}, {"holders": []}, {"pre_offer_shares": -1}, {"pre_offer_shares": "5"},
                {"allottees": {"x": []}}, {"allottees": {BONUS: [{"name": "", "shares": 5}]}}, {"allottees": {BONUS: [{"name": "Asha Rao", "shares": 1.5}]}}, {"status": "x"}):
        assert decide(manager, i, **bad).status_code == 422, bad


def test_allottees_typed_in_survive_a_corrected_workbook(manager):
    i, _ = started(manager)
    people = [{"name": "Asha Rao", "shares": 6000}, {"name": "Vikram Rao", "shares": 4000}]
    d = manager.ok(decide(manager, i, allottees={BONUS: people}))
    assert d["to_name"][0]["state"] == "typed" and table(d, "B")[1]["nested"]["rows"] == [["Asha Rao", "6,000"], ["Vikram Rao", "4,000"]]
    d = manager.ok(send(manager, i, "workbook", "Cap table.xlsx", papers.book(A=papers.ALLOTMENTS)), 201)
    assert d["to_name"][0]["state"] == "typed"
    d = manager.ok(decide(manager, i, allottees={BONUS: []}))
    assert d["to_name"][0]["state"] == "open"


def test_the_matrix_marks_holders_but_not_over_a_role_set_by_hand(manager):
    i, _ = started(manager)
    manager.ok(decide(manager, i, holders={"meera iyer": {"role": "selling"}}))
    d = manager.ok(send(manager, i, "matrix", "Matrix.docx", papers.matrix()), 201)
    roles = {h["name"]: (h["role"], h["role_by"]) for h in d["holders"]}
    assert roles["Asha Rao"] == ("promoter", "matrix") and roles["Vikram Rao"] == ("promoter_group", "matrix") and roles["Meera Iyer"] == ("selling", "hand")
    assert [u["name"] for u in d["unmatched"]] == ["Example Holdings Private Limited"]
    assert send(manager, i, "matrix", "Matrix.docx", papers.certificate()).status_code == 422


def test_the_certificate(manager):
    i, _ = started(manager)
    assert send(manager, new(manager), "certificate", "Cert.docx", papers.certificate()).status_code == 409 and send(manager, i, "certificate").status_code == 422
    manager.ok(decide(manager, i, holders={"asha rao": {"role": "promoter"}, "vikram rao": {"role": "promoter"}}))
    d = manager.ok(send(manager, i, "certificate", "Cert.docx", papers.certificate()), 201)
    made = d["files"][0]
    assert made["filename"] == f"Cert (filled {date.today()}).docx" and [r["key"] for r in made["report"] if r["filled"]] == ["B", "C", "D"] and made["open"] == 1 and not made["outdated"]
    got = manager.get(f"/documents/{d['certificate']['document_id']}/download")
    assert [len(t.rows) for t in Document(io.BytesIO(got.content)).tables] == [4, 9, 3]
    d = manager.ok(decide(manager, i, holders={"vikram rao": {"role": "other"}}))
    assert d["files"][0]["outdated"]
    d = manager.ok(send(manager, i, "certificate", related_only="true"), 201)                          # the same file of the firm again
    assert not d["files"][0]["outdated"] and d["files"][0]["id"] != made["id"] and sum(f["kind"] == "template" for f in d["files"]) == 1 and len(table(d, "D")) == 0
    assert "D" not in [r["key"] for r in d["files"][0]["report"] if r["filled"]]
    empty = io.BytesIO()
    Document().save(empty)
    assert send(manager, i, "certificate", "x.docx", empty.getvalue()).status_code == 422
    assert manager.ok(manager.get(f"/ipo/{i}/capital"))["files"][0]["id"] == d["files"][0]["id"]


def test_history_names_the_decisions(manager):
    i, _ = started(manager)
    manager.ok(decide(manager, i, holders={"asha rao": {"role": "promoter"}}))
    h = manager.ok(manager.get(f"/ipo/{i}/history"))["entries"]
    assert [e["what"] for e in h] == ["Share capital", "Share capital workbook Cap table.xlsx", "Engagement"] and h[0]["changes"] == {"asha rao: role": {"from": None, "to": "promoter"}}


def test_who_may_do_what(manager, client, admin):
    i, d = started(manager)
    assert client.get(f"/ipo/{i}/capital").status_code == 404 and send(client, i, "workbook", "a.xlsx", b"x").status_code == 404
    j, _ = started(admin, 1)
    seen = client.ok(client.get(f"/ipo/{j}/capital"))
    assert not seen["can_write"] and seen["entries"] == 6
    for r in (decide(client, j, pre_offer_shares=5), send(client, j, "workbook", "a.xlsx", papers.book(A=papers.ALLOTMENTS)), client.post(f"/ipo/{j}/capital/files/{seen['files'][0]['id']}/stop"),
              send(client, j, "certificate", "c.docx", papers.certificate())):
        assert r.status_code == 403
    assert manager.post(f"/ipo/{i}/capital/files/{seen['files'][0]['id']}/stop").status_code == 404   # a file of another engagement
    f = d["files"][0]["id"]
    assert manager.post("/entities/ipo_capital_file", {}).status_code == 405
    assert manager.patch(f"/entities/ipo_capital_file/{f}", {"in_use": False, "updated_at": "2026-01-01T00:00:00Z"}).status_code == 422
    manager.ok(manager.post(f"/ipo/{i}/archive"))
    assert decide(manager, i, pre_offer_shares=5).status_code == 409


def test_the_meeting_assistant_is_not_offered_these_papers(manager, owner):
    _, d = started(manager)
    ours = {f["document_id"] for f in d["files"]}
    from app.routers.ai import _company_documents
    assert ours and not ours & {r["id"] for r in _company_documents(owner, 2)}
