"""FLA Return: FLAIR letters, RBI's acknowledgement and nil-return e-mails, through the API."""
import io

import fitz
import pytest
from docx import Document

from tests.api.test_fla_api import FOREIGN_OWNED, Y, complete, drop, edit, manager, move, new, ret, url  # noqa: F401


def pdf(text):
    doc = fitz.open()
    doc.new_page().insert_textbox(fitz.Rect(40, 40, 550, 800), text)
    return doc.tobytes()


def ack(sess, d, text, name="ack.pdf", raw=None):
    return sess.http.post("/api" + url(d, "/acknowledgement"), files={"file": (name, raw if raw is not None else pdf(text))})


def text_for(year, cin="U74110MH2018PTC201005", day="01/07/"):
    return f"Acknowledgement for reporting of annual return on Foreign Liabilities and Assets (FLA) for {year - 1}-{year}\nCIN {cin}\nDate and Time of Printing : {day}{year}"


def save_letters(sess, d, **body):
    return sess.patch(url(d, "/letters"), {"updated_at": d["return"]["updated_at"], **body})


@pytest.fixture
def quiet(manager):  # noqa: F811
    """A return of a year with nothing foreign in it."""
    d = new(manager, FOREIGN_OWNED, Y - 9)
    for p in d["parties"]:
        d = manager.ok(manager.post(url(d, f"/parties/{p['id']}/archive")))
    d = manager.ok(edit(manager, d, figures={k: None for k in d["return"]["figures"]}))
    yield d
    drop(manager, d)


def test_letters_are_filled_from_the_return(manager, ret):  # noqa: F811
    d = manager.ok(edit(manager, ret, particulars={"contact": "A Person", "designation": "Manager"}))
    assert d["letters"]["used"]["name"] == "A Person" and "PAN of the authorised person" in d["letters"]["letters"][0]["missing"]
    d = manager.ok(save_letters(manager, d, pan="bbbbb1111b", signer="B Person", signer_designation="Director", date=f"{Y}-07-01", changes=[{"field": "E-mail", "from": "a@example.com", "to": "b@example.com"}]))
    assert d["return"]["letters"]["pan"] == "BBBBB1111B" and "name" not in d["return"]["letters"]
    for kind in ("authority", "verification", "change"):
        r = manager.get(url(d, f"/letters/{kind}"))
        doc = Document(io.BytesIO(r.content))
        said = " ".join(p.text for p in doc.paragraphs) + " ".join(c.text for t in doc.tables for x in t.rows for c in x.cells)
        assert r.status_code == 200 and "A Person" in said and ret["company"]["cin"] in said and "FLAIR.docx" in r.headers["content-disposition"]
    assert "On Entity" in " ".join(p.text for p in Document(io.BytesIO(manager.get(url(d, "/letters/authority?blank=true")).content)).paragraphs)
    for bad in ("other", "change?blank=true", "authority?format=txt"):
        assert manager.get(url(d, f"/letters/{bad}")).status_code == 422
    assert save_letters(manager, ret, pan="x").json()["error"]["code"] == "stale" and save_letters(manager, d, pan="x").json()["error"]["fields"].keys() == {"pan"}
    seen = manager.ok(manager.get(url(d, "/history")))["entries"][0]["changes"]
    assert seen["Letters: PAN of the authorised person"]["to"] == "BBBBB1111B" and "E-mail: b@example.com" in str(seen)


def test_a_change_request_needs_a_change(manager, ret):  # noqa: F811
    assert manager.get(url(ret, "/letters/change")).status_code == 422


def test_an_acknowledgement_is_kept_and_read(manager, ret):  # noqa: F811
    r = ack(manager, ret, text_for(Y, cin=ret["company"]["cin"]))
    d = manager.ok(r, 201)
    p = d["papers"][0]
    assert d["check"] == [] and (p["year_end"], p["dated"], p["filename"]) == (Y, f"{Y}-07-01", "ack.pdf") and manager.get(f"/documents/{p['document_id']}/download").status_code == 200
    d = manager.ok(ack(manager, ret, text_for(Y - 1, cin="U00000MH2000PTC000000"), "other.pdf"), 201)
    assert [x["filename"] for x in d["papers"]] == ["other.pdf"] and len(d["check"]) == 2                  # the first one was replaced
    d = manager.ok(ack(manager, ret, "Nothing to read"), 201)
    p = d["papers"][0]
    assert p["dated"] is None and "Enter it" in d["check"][0]
    one = url(ret, f"/papers/{p['id']}")
    for bad in ({"dated": "x"}, {"dated": "2999-01-01"}, {"body": "x"}):
        assert manager.patch(one, {**bad, "updated_at": p["updated_at"]}).status_code == 422
    assert manager.patch(one, {"dated": f"{Y}-07-02"}).status_code == 422
    d = manager.ok(manager.patch(one, {"dated": f"{Y}-07-02", "updated_at": p["updated_at"]}))
    assert d["papers"][0]["dated"] == f"{Y}-07-02" and manager.patch(one, {"dated": None, "updated_at": p["updated_at"]}).json()["error"]["code"] == "stale"
    assert manager.ok(manager.post(one + "/archive"))["papers"] == [] and manager.post(one + "/archive").status_code == 404
    assert ack(manager, ret, "", raw=b"plain").status_code == 422 and ack(manager, ret, "", name="a.docx", raw=b"x").status_code == 422


def test_nothing_due_needs_the_clients_email(manager, quiet):  # noqa: F811
    assert move(manager, quiet, "Not due").json()["error"]["code"] == "no_email"
    for bad in ({}, {"dated": f"{Y}-01-01"}, {"body": "x"}, {"dated": "2999-01-01", "body": "x"}, {"dated": f"{Y}-01-01", "body": "x", "kind": "x"}, {"dated": f"{Y}-01-01", "body": 5}):
        assert manager.post(url(quiet, "/emails"), bad).status_code == 422, bad
    d = manager.ok(manager.post(url(quiet, "/emails"), {"dated": f"{Y}-01-01", "subject": "Nothing", "body": "We have no foreign investment."}), 201)
    p = d["papers"][0]
    d = manager.ok(manager.patch(url(d, f"/papers/{p['id']}"), {"subject": "Nothing due", "updated_at": p["updated_at"]}))
    assert (d["papers"][0]["subject"], d["papers"][0]["body"]) == ("Nothing due", "We have no foreign investment.")
    d = manager.ok(move(manager, d, "Not due"))
    assert d["return"]["status"] == "Not due" and d["work"]["findings"] == [] and d["days_left"] is None and not d["can_edit"] and edit(manager, d, notes="x").status_code == 409
    assert manager.post(url(d, f"/papers/{p['id']}/archive")).status_code == 409 and move(manager, d, "Filed", filed_on=f"{Y}-07-01").status_code == 409
    d = manager.ok(move(manager, d, "Draft"))
    assert manager.ok(manager.post(url(d, f"/papers/{p['id']}/archive")))["papers"] == []


def test_a_return_with_foreign_investment_is_due(manager, ret):  # noqa: F811
    manager.ok(manager.post(url(ret, "/emails"), {"dated": f"{Y}-01-01", "body": "Nothing"}), 201)
    assert move(manager, ret, "Not due").json()["error"]["code"] == "outstanding"


def test_letter_details_go_to_next_year_without_date_and_changes(manager):  # noqa: F811
    first = new(manager, FOREIGN_OWNED, Y - 6)
    try:
        manager.ok(save_letters(manager, first, pan="BBBBB1111B", date="2020-07-01", changes=[{"field": "E-mail", "to": "b@example.com"}]))
        after = new(manager, FOREIGN_OWNED, Y - 5)
        drop(manager, after)
        assert after["return"]["letters"] == {"pan": "BBBBB1111B"}
    finally:
        drop(manager, first)


def test_who_may(manager, client, anon, ret):  # noqa: F811
    d = manager.ok(manager.post(url(ret, "/emails"), {"dated": f"{Y}-01-01", "body": "Nothing"}), 201)
    p = d["papers"][0]["id"]
    assert anon.get(url(ret, "/letters/authority")).status_code == 401
    for call in (client.get(url(ret, "/letters/authority")), client.patch(url(ret, "/letters"), {}), ack(client, ret, "x"), client.post(url(ret, "/emails"), {}), client.patch(url(ret, f"/papers/{p}"), {}), client.post(url(ret, f"/papers/{p}/archive"))):
        assert call.status_code in (403, 404)
    assert manager.post("/entities/fla_paper", {}).status_code == 405 and manager.patch(f"/entities/fla_paper/{p}", {"body": "x"}).status_code == 422
    other = new(manager, FOREIGN_OWNED, Y - 7)
    assert manager.post(url(other, f"/papers/{p}/archive")).status_code == 404
    drop(manager, other)


def test_the_meeting_assistant_does_not_get_the_acknowledgement(manager, ret):  # noqa: F811
    from app.routers.ai import _company_documents
    d = manager.ok(ack(manager, ret, text_for(Y)), 201)
    with manager.http.app.state.db.tx(1, readonly=True) as conn:
        assert d["papers"][0]["document_id"] not in [x["id"] for x in _company_documents(conn, FOREIGN_OWNED)]
