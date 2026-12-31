"""IPO Due Diligence end to end through the API: engagements, tracker rules, files, follow-up list, workbook, history, access."""
import io
import json
from datetime import date, timedelta

from openpyxl import load_workbook

TODAY = date.today()
ASKED = (TODAY - timedelta(days=25)).isoformat()


def new(sess, company=2, **over):
    return sess.ok(sess.post(f"/companies/{company}/ipo", {"requested_on": ASKED, **over}), 201)


def item(d, ref):
    return next(i for c in d["certificates"] for i in c["items"] if i["ref"] == ref)


def url(d, rest=""):
    return f"/ipo/{d['engagement']['id']}{rest}"


def put(sess, d, ref, **body):
    i = item(d, ref)
    return sess.patch(url(d, f"/items/{i['id']}"), {"updated_at": i["updated_at"], **body})


def edit(sess, d, **body):
    return sess.patch(url(d), {"updated_at": d["engagement"]["updated_at"], **body})


def test_a_new_engagement_has_the_firms_list(manager):
    d = new(manager)
    assert d["engagement"]["reference"].startswith(f"IPO-{TODAY.year}-") and d["counts"]["total"] == 35 and d["counts"]["pending"] == 35
    assert item(d, "E11")["age"] == 25 and d["can_write"]
    listed = manager.ok(manager.get("/companies/2/ipo"))["engagements"]
    assert next(e for e in listed if e["id"] == d["engagement"]["id"])["oldest"] == 25


def test_engagement_rules(manager):
    d = new(manager)
    assert edit(manager, d, target_date=(TODAY - timedelta(days=60)).isoformat()).json()["error"]["fields"].keys() == {"target_date"}
    assert "contact_email" in edit(manager, d, contact_email="nobody").json()["error"]["fields"]
    assert edit(manager, d, reference="X").status_code == 422 and edit(manager, d, requested_on="soon").status_code == 422
    assert edit(manager, d, status="Completed").status_code == 409
    d2 = manager.ok(edit(manager, d, merchant_banker="Example Capital", status="On Hold"))
    assert d2["engagement"]["merchant_banker"] == "Example Capital"
    assert edit(manager, d, notes="old page").json()["error"]["code"] == "stale"


def test_receiving_a_document(manager):
    d = new(manager)
    d = manager.ok(put(manager, d, "A1", is_flagged=True))
    d = manager.ok(put(manager, d, "A1", status="Received"))
    assert (item(d, "A1")["date_received"], item(d, "A1")["is_flagged"], item(d, "A1")["age"]) == (TODAY.isoformat(), False, None)
    d = manager.ok(put(manager, d, "A2", date_received=ASKED))                                    # a date receives a pending item
    assert item(d, "A2")["status"] == "Received"
    d = manager.ok(put(manager, d, "A2", status="Pending"))
    assert item(d, "A2")["date_received"] is None
    d = manager.ok(put(manager, d, "A3", status="Partially Received", date_received=ASKED))
    d = manager.ok(put(manager, d, "A3", status="Received", date_received=None))                  # "received today" on a part-received item
    assert item(d, "A3")["date_received"] == TODAY.isoformat()
    assert "date_received" in put(manager, d, "A4", date_received=(TODAY + timedelta(days=1)).isoformat()).json()["error"]["fields"]
    d = manager.ok(put(manager, d, "A4", status="Not Applicable"))
    assert put(manager, d, "A4", date_received=ASKED).status_code == 422 and put(manager, d, "A4", status="Lost").status_code == 422
    d = manager.ok(put(manager, d, "A2", status="Received", date_received=(TODAY - timedelta(days=40)).isoformat()))
    assert item(d, "A2")["note"] and d["certificates"][0]["state"] == "ready"


def test_asking_again_keeps_the_first_date(manager):
    d, again = new(manager), (TODAY - timedelta(days=5)).isoformat()
    d = manager.ok(put(manager, d, "B1", requested_on=again))
    assert (item(d, "B1")["first_requested_on"], item(d, "B1")["age"]) == (ASKED, 5)
    d = manager.ok(put(manager, d, "B1", requested_on=TODAY.isoformat()))
    assert item(d, "B1")["first_requested_on"] == ASKED
    d = manager.ok(put(manager, d, "B1", requested_on=None))
    assert item(d, "B1")["first_requested_on"] is None and item(d, "B1")["age"] == 25


def test_adding_and_removing_items(manager):
    d = manager.ok(manager.post(url(new(manager), "/items"), {"certificate": "A", "description": "Common seal, if any"}), 201)
    assert item(d, "A5")["status"] == "Pending"
    d = manager.ok(manager.post(url(d, f"/items/{item(d, 'A5')['id']}/archive")))
    assert d["counts"]["total"] == 35 and [i["ref"] for i in d["removed"]] == ["A5"]
    d = manager.ok(manager.post(url(d, "/items"), {"certificate": "A", "description": "Another document"}), 201)
    assert item(d, "A6")                                                                          # a number already sent to the client is not reused
    d = manager.ok(manager.post(url(d, f"/items/{d['removed'][0]['id']}/restore")))
    assert item(d, "A5") and not d["removed"]
    assert manager.post(url(d, "/items"), {"certificate": "Z", "description": ""}).json()["error"]["fields"].keys() == {"certificate", "description"}
    other = new(manager)
    assert manager.patch(url(other, f"/items/{item(d, 'A5')['id']}"), {"status": "Received", "updated_at": item(d, "A5")["updated_at"]}).status_code == 404


def upload(sess, company, name="moa.txt"):
    r = sess.http.post("/api/documents/upload", data={"company_id": company}, files={"file": (name, b"x")})
    return sess.ok(r, 201)["document"]["id"]


def test_files(manager, admin):
    d = new(manager)
    doc, path = upload(manager, 2), url(d, f"/items/{item(d, 'A1')['id']}/files")
    d = manager.ok(manager.post(path, {"document_id": doc}), 201)
    assert item(d, "A1")["files"][0]["filename"] == "moa.txt" and item(d, "A1")["status"] == "Pending"
    assert manager.post(path, {"document_id": doc}).status_code == 409
    assert manager.post(path, {"document_id": upload(admin, 1)}).status_code in (404, 422) and manager.post(path, {"document_id": "1"}).status_code == 422
    d = manager.ok(manager.post(f"{path}/{item(d, 'A1')['files'][0]['id']}/archive"))
    assert item(d, "A1")["files"] == []


def test_the_list_for_the_client(manager):
    d = manager.ok(put(manager, new(manager), "A1", status="Received"))
    d = manager.ok(put(manager, d, "A2", status="Partially Received", remarks="2019 resolution awaited"))
    text = manager.ok(manager.get(url(d, "/request-list")))["text"]
    assert "Certified copy of the Memorandum" not in text and "[part received]" in text and "Note: 2019 resolution awaited" in text
    assert "Total outstanding items: 34" in text and max(map(len, text.splitlines())) <= 80


def send(sess, d, raw, **form):
    return sess.http.post("/api" + url(d, "/workbook"), files={"file": ("t.xlsx", raw)}, data=form)


def test_the_workbook_goes_out_and_comes_back(manager):
    d = manager.ok(put(manager, new(manager), "A1", status="Received", remarks="=1+1"))
    raw = manager.get(url(d, "/workbook")).content
    same = manager.ok(send(manager, d, raw))
    assert same["rows"] == [] and same["same"] == 35 and same["missing"] == []
    wb = load_workbook(io.BytesIO(raw))
    ws = wb.active
    rows = {ws.cell(r, 3).value: r for r in range(1, ws.max_row + 1)}
    a1, a2, a3 = (rows[item(d, k)["description"]] for k in ("A1", "A2", "A3"))
    assert ws.cell(a1, 6).data_type == "s"
    ws.cell(a1, 4).value = "Pending"
    ws.cell(a1, 5).value = None
    ws.cell(a2, 4).value = "Received"                                                             # no date: it is not known
    ws.cell(a3, 4).value = None                                                                   # blank: leave as it is
    ws.insert_rows(a3 + 1)
    ws.cell(a3 + 1, 2).value, ws.cell(a3 + 1, 3).value, ws.cell(a3 + 1, 4).value = "9", "A document the client added", "Received"
    out = io.BytesIO()
    wb.save(out)
    plan = manager.ok(send(manager, d, out.getvalue()))
    assert [(r["ref"], r["kind"], r["back"]) for r in plan["rows"]] == [("A1", "change", True), ("A2", "change", False), ("A", "new", False)]
    assert manager.ok(manager.get(url(d)))["counts"]["received"] == 1                             # nothing saved yet
    keys = json.dumps([r["key"] for r in plan["rows"][1:]])
    assert send(manager, d, out.getvalue(), keys=keys, token="old").json()["error"]["code"] == "stale"
    assert send(manager, d, out.getvalue(), keys='["item:1"]', token=plan["token"]).status_code == 422
    done = manager.ok(send(manager, d, out.getvalue(), keys=keys, token=plan["token"]))
    assert (done["changed"], done["added"]) == (1, 1) and item(done, "A2")["date_received"] is None and item(done, "A2")["status"] == "Received"
    assert item(done, "A1")["status"] == "Received" and item(done, "A5")["status"] == "Received"


def test_history(manager):
    d = manager.ok(put(manager, new(manager), "C2", status="Received"))
    h = manager.ok(manager.get(url(d, "/history")))["entries"]
    assert [e["what"] for e in h] == ["Item C2", "Engagement"] and h[0]["changes"]["status"] == {"from": "Pending", "to": "Received"}


def test_who_may_do_what(manager, client, admin):
    d = new(manager)
    for r in (client.get(url(d)), client.get(url(d, "/workbook")), client.get(url(d, "/request-list")), client.get(url(d, "/history"))):
        assert r.status_code == 404
    assert client.get("/companies/2/ipo").status_code in (403, 404)
    mine = new(admin, 1)
    seen = client.ok(client.get(url(mine)))                                                       # may read, not change
    assert not seen["can_write"] and put(client, seen, "A1", status="Received").status_code == 403 and client.post("/companies/1/ipo", {}).status_code == 403
    manager.ok(manager.post(url(d, "/archive")))
    assert put(manager, d, "A1", status="Received").status_code == 409
    manager.ok(manager.post(url(d, "/restore")))
    assert manager.post("/entities/ipo_requirement", {}).status_code == 405
    i = item(manager.ok(manager.get(url(d))), "A1")
    assert manager.patch(f"/entities/ipo_requirement/{i['id']}", {"status": "Received", "updated_at": i["updated_at"]}).status_code == 422
