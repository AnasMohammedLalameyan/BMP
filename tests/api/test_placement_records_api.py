"""Private placement, stage 3 through the API: importing the list, the MCA page, and posting the allotment to the official records.
Posting uses company 3, so that the capital the other tests read (company 2) stays as seeded."""
import json

import pytest

from tests.api.test_placement_documents_api import answer, fetch, make, words
from tests.api.test_placements_api import edit, finish, load, move, new

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
DAYS = {"OFFER_BOARD_MEETING": "2026-04-05", "EGM": "2026-04-28", "FILE_MGT14": "2026-04-30", "ISSUE_PAS4": "2026-05-02", "RECEIVE_MONEY": "2026-05-05", "ALLOTMENT_MEETING": "2026-05-08"}
CO = 3


def send(sess, pid, text, **form):
    return upload(sess, f"/placements/{pid}/allottees/import", ("list.csv", text.encode(), "text/csv"), form)


def upload(sess, path, file, form=None):
    return sess.http.post("/api" + path, files={"file": file}, data=form or {})


def people(sess, pid):
    return sess.ok(sess.get(f"/placements/{pid}/allottees"))["rows"]


def screen(sess, pid, **q):
    return sess.ok(sess.get(f"/placements/{pid}/official", params=q))


def act(sess, pid, what, **body):
    return sess.post(f"/placements/{pid}/official/{what}", body)


# ---- the list ------------------------------------------------------------------------------------------
def test_a_list_is_shown_first_and_saved_only_when_asked(manager):
    pid = new(manager)["placement"]["id"]
    text = "Name,PAN,No. of shares\nA One,ABCDE1234F,10\nB Two,,twenty\nC Three,,30\n"
    out = manager.ok(send(manager, pid, text))
    assert (out["total"], out["good"], out["securities"], out["columns"]) == (3, 2, 40, ["name", "pan", "number_of_securities"])
    assert out["flagged"][0]["row"] == 3 and people(manager, pid) == []
    assert send(manager, pid, text, mode="add").status_code == 422 and people(manager, pid) == []
    assert manager.ok(send(manager, pid, text, mode="add", skip_problems="true"), 201)["added"] == 2
    again = manager.ok(send(manager, pid, text, mode="add", skip_problems="true"), 201)
    assert (again["added"], again["skipped"], len(people(manager, pid))) == (0, 2, 2)


def test_update_and_replace(manager):
    pid = new(manager)["placement"]["id"]
    manager.ok(send(manager, pid, "Name,PAN,Email\nA One,ABCDE1234F,a@example.com\nB Two,FGHIJ5678K,\n", mode="add"), 201)
    before = {r["name"]: r["id"] for r in people(manager, pid)}
    text = "Name,PAN,Email,Qty\nA One,ABCDE1234F,,15\nC Three,,,5\n"
    assert manager.ok(send(manager, pid, text))["missing"] == 1
    out = manager.ok(send(manager, pid, text, mode="replace"), 201)
    assert (out["added"], out["updated"], out["removed"]) == (1, 1, 1)
    now = {r["name"]: r for r in people(manager, pid)}
    assert set(now) == {"A One", "C Three"} and now["A One"]["id"] == before["A One"]
    assert now["A One"]["email"] == "a@example.com" and now["A One"]["number_of_securities"] == 15           # a blank cell clears nothing
    broken = send(manager, pid, "Name,Qty\nA One,x\nD Four,1\n", mode="replace", skip_problems="true")
    assert broken.status_code == 422 and len(people(manager, pid)) == 2


def test_columns_can_be_corrected(manager):
    pid = new(manager)["placement"]["id"]
    text = "Party,PAN,Qty\nA One,ABCDE1234F,10\n"
    assert manager.ok(send(manager, pid, text))["good"] == 0
    assert send(manager, pid, text, mode="add").status_code == 422
    assert manager.ok(send(manager, pid, text, columns=json.dumps(["name", "pan", "number_of_securities"])))["good"] == 1
    for wrong in (["name", "name", ""], ["name"], ["name", "pan", "secret"], "x", [1, 2, 3]):
        assert send(manager, pid, text, columns=json.dumps(wrong)).status_code == 422


def test_files_that_are_refused(manager, client):
    pid = new(manager)["placement"]["id"]
    for name, data in (("a.pdf", b"%PDF"), ("a.xls", b"x"), ("a.exe", b"x"), ("a.xlsx", b"x"), ("a.csv", b""), ("a.csv", b"hello\nworld\n")):
        assert upload(manager, f"/placements/{pid}/allottees/import", (name, data, "application/octet-stream")).status_code == 422, name
    assert send(client, pid, "Name,PAN\nA,\n", mode="add").status_code in (403, 404)


def test_the_list_as_excel_goes_out_and_comes_back(manager):
    pid = new(manager)["placement"]["id"]
    manager.ok(send(manager, pid, "Name,PAN,Qty\nA One,ABCDE1234F,10\n", mode="add"), 201)
    r = manager.get(f"/placements/{pid}/allottees/file")
    assert r.status_code == 200 and r.headers["content-type"] == XLSX
    out = manager.ok(upload(manager, f"/placements/{pid}/allottees/import", ("a.xlsx", r.content, XLSX)))
    assert (out["good"], out["matched"], out["missing"]) == (1, 1, 0)


# ---- MCA -----------------------------------------------------------------------------------------------
def test_the_company_against_its_mca_page(manager, client, owner):
    pid = new(manager, CO)["placement"]["id"]
    was = owner.execute("SELECT cin, email FROM core.company WHERE id = %s", (CO,)).fetchone()
    page = f"Company Master Data\nCIN {was['cin']}\nCompany Name EXAMPLE PRIVATE LIMITED\nEmail Id new.office@example.com\nAuthorised Capital 100\n".encode()
    out = manager.ok(upload(manager, f"/placements/{pid}/mca", ("m.txt", page, "text/plain")))
    assert {r["key"]: r["found"] for r in out["rows"]}["email"] == "new.office@example.com"
    assert owner.execute("SELECT email FROM core.company WHERE id = %s", (CO,)).fetchone()["email"] == was["email"]               # reading saves nothing
    body = {"values": {"email": "new.office@example.com"}, "updated_at": out["updated_at"]}
    assert manager.put(f"/placements/{pid}/mca", {**body, "values": {"cin": "X"}}).status_code == 422
    manager.ok(manager.put(f"/placements/{pid}/mca", body))
    assert owner.execute("SELECT email FROM core.company WHERE id = %s", (CO,)).fetchone()["email"] == "new.office@example.com"
    assert manager.put(f"/placements/{pid}/mca", body).status_code == 409                                                          # someone changed it since
    assert upload(client, f"/placements/{pid}/mca", ("m.txt", page, "text/plain")).status_code in (403, 404)


# ---- posting -------------------------------------------------------------------------------------------
@pytest.fixture
def member(owner):
    """A shareholder of company 3 holding 1,000 shares under folio GRN-A; returns (id, PAN)."""
    n = owner.execute("SELECT count(*) AS n FROM core.shareholder").fetchone()["n"]
    pan = f"MEMBR{n:04d}A"
    owner.execute("SELECT set_config('app.current_user_id', '1', false)")
    sid = owner.execute("INSERT INTO core.shareholder (name, pan) VALUES ('Old Member', %s) RETURNING id", (pan,)).fetchone()["id"]
    owner.execute("INSERT INTO core.shareholding (company_id, shareholder_id, share_class_id, folio_number, number_of_shares, face_value, valid_from, distinctive_from, distinctive_to) "
                  "SELECT %s, %s, id, %s, 1000, 10, '2020-01-01', '1', '1000' FROM core.share_class WHERE company_id = %s ORDER BY id LIMIT 1", (CO, sid, f"GRN-{n}", CO))
    owner.commit()
    return sid, pan, f"GRN-{n}"


def ready(manager, admin, rows, count, allot=True, **terms):
    d = new(manager, CO, **{"number_of_securities": count, "face_value": "10", "premium": "90", "issue_price": "100", "total_amount": str(count * 100), **terms})
    pid = d["placement"]["id"]
    for r in rows:
        manager.ok(manager.post(f"/placements/{pid}/allottees", r), 201)
    if allot:
        for s in d["steps"]:
            d = finish(manager, admin, d, s["step_key"], DAYS.get(s["step_key"]))
            if s["step_key"] == "ALLOTMENT_MEETING":
                break
    return d


def counts(owner):
    out = [owner.execute(f"SELECT count(*) AS n FROM core.{t}").fetchone()["n"] for t in ("shareholder", "allotment", "shareholding", "capital_event", "share_class")]
    owner.commit()
    return out


def test_an_allotment_is_posted_once_by_two_people(manager, admin, owner, member):
    sid, pan, folio = member
    new_pan = "NEWPE" + pan[5:]
    d = ready(manager, admin, [{"name": "Old Member", "pan": pan, "number_of_securities": 200, "distinctive_from": 1001, "distinctive_to": 1200, "amount_received": "20000"},
                               {"name": "New Person", "pan": new_pan, "folio_no": "IN30012312345678", "category": "Individual", "is_non_resident": True, "number_of_securities": 100, "amount_received": "9000"}], 300)
    pid = d["placement"]["id"]
    manager.ok(answer(manager, pid))
    drafted = {k: words(fetch(manager, make(manager, pid, k)[0]["id"]).content) for k in ("pas4", "capital_statement")}
    before, s = counts(owner), screen(manager, pid)
    assert s["state"] == "open" and s["problems"] == [] and s["new_shareholders"] == 1 and (s["securities"], float(s["total"])) == (300, 30000)
    assert [(p["held_before"], p["held_after"], p["shareholder_id"]) for p in s["people"]] == [(1000, 1200, sid), (0, 100, None)]
    assert any("not paid the full amount" in w for w in s["warnings"])
    assert act(manager, pid, "confirm").status_code == 409                                                                       # nobody has asked
    s = manager.ok(act(manager, pid, "ask"))
    assert s["state"] == "asked" and not s["can_confirm"] and not s["changed"] and act(manager, pid, "ask").status_code == 409
    assert act(manager, pid, "confirm").status_code == 403 and counts(owner) == before                                           # not by the same person
    assert any(p["placement_id"] == pid and not p["mine"] for p in admin.ok(admin.get("/drafting/reviews"))["postings"])
    assert screen(admin, pid)["can_confirm"]
    s = admin.ok(act(admin, pid, "confirm"))
    assert s["state"] == "posted" and s["posted_by"] == admin.user["name"] and len(s["people"]) == 2
    assert [b - a for a, b in zip(before, counts(owner))] == [1, 2, 2, 1, 0]
    # the holding: the old row ends the day before, the new one starts with the total, and nothing is counted twice
    held = owner.execute("SELECT * FROM core.shareholding WHERE shareholder_id = %s ORDER BY valid_from", (sid,)).fetchall()
    assert [(h["number_of_shares"], str(h["valid_from"]), str(h["valid_to"]), h["folio_number"]) for h in held] == [(1000, "2020-01-01", "2026-05-07", folio), (1200, "2026-05-08", "None", folio)]
    assert (held[1]["distinctive_from"], held[1]["distinctive_to"]) == ("1", "1200")
    p = owner.execute("SELECT s.*, h.dp_id, h.client_id, h.is_demat, lv.code FROM core.shareholder s JOIN core.shareholding h ON h.shareholder_id = s.id LEFT JOIN core.lookup_value lv ON lv.id = s.category_id WHERE s.pan = %s", (new_pan,)).fetchone()
    assert (p["dp_id"], p["client_id"], p["is_demat"], p["code"], p["is_foreign"]) == ("IN300123", "12345678", True, "PUB_IND", True)
    a = owner.execute("SELECT * FROM core.allotment WHERE shareholder_id = %s", (sid,)).fetchone()
    assert (a["number_of_shares"], a["issue_price"], a["face_value_amount"], a["premium_amount"], a["total_amount"], str(a["allotment_date"])) == (200, 100, 2000, 18000, 20000, "2026-05-08")
    owner.commit()
    # once only, and locked whichever way it is tried
    assert act(admin, pid, "confirm").status_code == 409 and act(manager, pid, "ask").status_code == 409
    d, row = load(manager, d), people(manager, pid)[0]
    assert edit(manager, d, issue_price="101", premium="91").status_code == 422
    assert edit(manager, d, status="Cancelled").status_code == 422
    assert manager.ok(edit(manager, d, notes="Still open to notes"))["placement"]["notes"] == "Still open to notes"
    assert manager.post(f"/placements/{pid}/allottees", {"name": "Late"}).status_code == 422
    assert manager.patch(f"/placements/{pid}/allottees/{row['id']}", {"number_of_securities": 1, "updated_at": row["updated_at"]}).status_code == 422
    assert manager.post(f"/placements/{pid}/allottees/{row['id']}/archive").status_code == 422
    assert send(manager, pid, "Name,PAN\nLate,\n", mode="add").status_code == 409
    assert manager.patch(f"/entities/placement_allottee/{row['id']}", {"allotment_id": None, "updated_at": row["updated_at"]}).status_code == 422
    # the documents still show the capital before the allotment as it was, and the history tells who did it
    for k, text in drafted.items():
        assert words(fetch(manager, make(manager, pid, k)[0]["id"]).content) == text, k
    what = [e["what"] for e in manager.ok(manager.get(f"/placements/{pid}/history"))["entries"]]
    assert what.count("Approval: posting to the official records") == 2
    # the next issue starts from the capital with these shares in it
    first = d["placement"]["existing_equity_shares"]
    assert new(manager, CO)["placement"]["existing_equity_shares"] == first + 300


def test_what_must_be_settled_first(manager, admin, owner):
    d = ready(manager, admin, [{"name": "One", "folio_no": "Z1", "number_of_securities": 10, "distinctive_from": 1, "distinctive_to": 9}, {"name": "Two", "folio_no": "z1"},
                               {"name": "Three", "is_existing_member": True, "number_of_securities": 5}], 100, allot=False, premium="80")
    text = " ".join(screen(manager, d["placement"]["id"])["problems"])
    for part in ("step 9", "is not the face value and premium", "add up to 15", "do not cover 10", "Two: enter the number", "no such shareholder"):
        assert part in text, part
    assert act(manager, d["placement"]["id"], "ask").status_code == 409
    w = new(manager, CO, security_type="Warrants")["placement"]["id"]
    assert not screen(manager, w)["supported"] and act(manager, w, "ask").status_code == 409


def test_a_change_after_asking_must_be_asked_for_again(manager, admin, owner):
    d = ready(manager, admin, [{"name": "Changing", "folio_no": "CH-1", "number_of_securities": 50}], 50)
    pid = d["placement"]["id"]
    manager.ok(act(manager, pid, "ask"))
    row, before = people(manager, pid)[0], counts(owner)
    manager.ok(manager.patch(f"/placements/{pid}/allottees/{row['id']}", {"name": "Changed Name", "updated_at": row["updated_at"]}))
    assert screen(admin, pid)["changed"] and act(admin, pid, "confirm").json()["error"]["code"] == "changed" and counts(owner) == before
    assert act(admin, pid, "return").status_code == 422                                                                          # a note is needed
    s = admin.ok(act(admin, pid, "return", note="Check the name"))
    assert s["state"] == "open" and s["returned"]["note"] == "Check the name"
    manager.ok(act(manager, pid, "ask", share_class_id="new"))
    assert manager.ok(act(manager, pid, "return"))["state"] == "open"                                                            # withdrawn by its maker, no note
    manager.ok(act(manager, pid, "ask", share_class_id="new"))
    admin.ok(act(admin, pid, "confirm"))
    assert [b - a for a, b in zip(before, counts(owner))] == [1, 1, 1, 1, 1]


def test_another_confirmation_record_cannot_stand_in(manager, admin):
    d = ready(manager, admin, [{"name": "Solo", "folio_no": "SO-1", "number_of_securities": 5}], 5)
    pid = d["placement"]["id"]
    manager.post("/entities/confirmation", {"subject_type": "placement_allotment", "subject_id": pid})
    assert screen(admin, pid)["state"] == "open" and act(admin, pid, "confirm").status_code == 409


def test_a_read_only_user_cannot_post(manager, client, owner):
    pid = new(manager)["placement"]["id"]
    for what in ("ask", "confirm", "return"):
        assert act(client, pid, what).status_code in (403, 404)
