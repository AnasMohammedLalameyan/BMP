"""FLA Return: figures read from a file, through the API: review keeps nothing, only ticked figures are saved, and each keeps its source."""
import json

import pytest

from tests.api.test_fla_api import FOREIGN_OWNED, Y, drop, edit, move, new, ret, url  # noqa: F401
from tests.api.test_fla_api import manager  # noqa: F401
from tests.fla.test_fla_statements import filed, xlsx

HEAD = ["Particulars", "Note", f"31 March {Y}", f"31 March {Y - 1}"]


def book(revenue=800, equity="Equity share capital"):
    return xlsx({
        "Balance Sheet": [["(₹ in lakhs)"], HEAD, [equity, 1, 15, 15], ["Other equity", 2, 85.5, 45], ["Total assets", None, 900, 800]],
        "Profit and Loss": [["(₹ in lakhs)"], HEAD, ["Revenue from operations", 3, revenue, 760], ["Total expenses", None, 700, 690], ["Profit before tax", None, 100, 70], ["Profit for the year", None, 75.25, 52]]})


def overseas():
    head = ["", "Note", f"31 Dec {Y - 1}", f"31 Dec {Y - 2}"]
    return xlsx({"Balance Sheet": [["In USD thousands"], head, ["Total assets", None, 5000, 4000], ["Share capital", 1, 100, 100], ["Retained earnings", None, 30, 20], ["Total equity", None, 130, 120]],
                 "Income Statement": [["In USD thousands"], head, ["Revenue", 2, 900, 800], ["Total expenses", None, 890, 790], ["Profit for the year", None, 10, 10]]})


def send(sess, d, raw, kind, name="accounts.xlsx", choices=None, **more):
    data = {"kind": kind, **more, **({"choices": choices if isinstance(choices, str) else json.dumps(choices)} if choices is not None else {})}
    return sess.http.post("/api" + url(d, "/import" if choices is not None else "/import/read"), data=data, files={"file": (name, raw)})


def answers(got, cells, **more):
    return {"picks": {k: i["lines"] for k, i in got["inputs"].items()}, "units": {s["name"]: s["unit"] for s in got["sheets"]}, "cells": {c: got["values"][c] for c in cells}, **more}


def read(sess, d, raw, kind="financials", **more):
    return sess.ok(send(sess, d, raw, kind, **more))


def test_reading_shows_the_figures_and_saves_nothing(manager, ret):  # noqa: F811
    got = read(manager, ret, book())
    assert {k: got["values"][k] for k in ("1.1a.amtCur", "4.1.amtCur", "3.2.amtCur", "5.1.amtPrev")} == {"1.1a.amtCur": "15", "4.1.amtCur": "85.5", "3.2.amtCur": "75.25", "5.1.amtPrev": "760"}
    assert [s["name"] for s in got["sheets"]] == ["Balance Sheet", "Profit and Loss"] and got["now"] == ret["return"]["figures"] and [p["name"] for p in got["investors"]] == ["Alpine Capital GmbH"]
    after = manager.ok(manager.get(url(ret)))
    assert after["return"]["updated_at"] == ret["return"]["updated_at"] and after["files"] == [] and after["sources"] == {}


def test_only_what_is_ticked_is_saved_with_its_source(manager, ret):  # noqa: F811
    raw = book()
    got = read(manager, ret, raw)
    d = manager.ok(send(manager, ret, raw, "financials", choices={"updated_at": ret["return"]["updated_at"], **answers(got, ["4.1.amtCur", "3.2.amtCur"])}), 201)
    assert d["imported"] == 2 and d["return"]["figures"]["4.1.amtCur"] == "85.5" and "4.1.amtPrev" not in d["return"]["figures"] and "3.1.amtCur" not in d["return"]["figures"]
    assert d["sources"]["4.1.amtCur"] == {"from": "Other equity (Balance Sheet C4)", "file": "accounts.xlsx"} and [(f["filename"], f["kind"], f["figures"]) for f in d["files"]] == [("accounts.xlsx", "financials", 2)]
    stored = manager.get(f"/documents/{d['files'][0]['document_id']}/download")
    assert stored.status_code == 200 and stored.content == raw
    changed = manager.ok(edit(manager, d, figures={"4.1.amtCur": "90"}))
    assert "4.1.amtCur" not in changed["sources"] and "3.2.amtCur" in changed["sources"]                 # typed over: no longer the file's
    assert send(manager, ret, raw, "financials", choices={"updated_at": ret["return"]["updated_at"], **answers(got, ["4.1.amtCur"])}).json()["error"]["code"] == "stale"


def test_what_the_page_sends_has_to_be_in_the_file(manager, ret):  # noqa: F811
    raw = book()
    got, base = read(manager, ret, raw), {"updated_at": ret["return"]["updated_at"]}
    ok = answers(got, ["4.1.amtCur"])
    for bad in ({**ok, "cells": {"4.1.amtCur": "1"}}, {**ok, "cells": {"4.1.amtCur": "x"}}, {**ok, "cells": {"1.2.amtCur": "5"}}, {**ok, "cells": {}}, {**ok, "picks": {"4.1": ["nope"]}}, {**ok, "picks": {"other": []}}, {**ok, "picks": {"4.1": [["x"]]}},
                {**ok, "units": {"Balance Sheet": "dozen"}}, {**ok, "units": {"Balance Sheet": ["lakh"]}}, {**ok, "people": ["Nobody"]}, {**ok, "people": "x"}, {**ok, "cells": []}):
        assert send(manager, ret, raw, "financials", choices={**base, **bad}).status_code in (409, 422), bad
    assert send(manager, ret, raw, "financials", choices="{").status_code == 422 and send(manager, ret, raw, "financials", choices="[]").status_code == 422 and send(manager, ret, raw, "financials", choices=ok).status_code == 422
    assert send(manager, ret, book(revenue=801), "financials", choices={**base, **answers(got, ["5.1.amtCur"])}).json()["error"]["code"] == "changed"      # another file than the one reviewed
    for call in (send(manager, ret, b"x", "financials"), send(manager, ret, raw, "financials", name="a.pdf"), send(manager, ret, raw, "other"), send(manager, ret, raw, "overseas"), send(manager, ret, raw, "fla_file"), send(manager, ret, b"", "financials")):
        assert call.status_code == 422
    assert manager.ok(manager.get(url(ret)))["files"] == []


def test_a_balance_goes_to_the_chosen_investor(manager, ret):  # noqa: F811
    raw, party = book(), ret["parties"][0]
    got = read(manager, ret, raw)
    line = next(x["id"] for x in got["lines"] if x["label"] == "Other equity")
    picks = {"updated_at": ret["return"]["updated_at"], "picks": {"payable": [line]}, "units": {}, "cells": {"cap.2.1.amtCur": "85.5"}}
    assert send(manager, ret, raw, "financials", choices=picks).status_code == 422
    d = manager.ok(send(manager, ret, raw, "financials", choices={**picks, "investor_id": party["id"]}), 201)
    assert d["parties"][0]["figures"]["cap.2.1.amtCur"] == "85.5" and f"p{party['id']}:cap.2.1.amtCur" in d["sources"]


def test_an_overseas_companys_accounts(manager, ret):  # noqa: F811
    d = manager.ok(manager.post(url(ret, "/parties"), {"kind": "odi_10", "name": "Example Overseas Pte Ltd", "country": "Singapore", "pct_cur": "60"}), 201)
    p, raw = next(x for x in d["parties"] if x["kind"] == "odi_10"), overseas()
    got = read(manager, d, raw, "overseas", party_id=p["id"])
    assert got["values"]["acc.3.2.amtCur"] == "100000" and got["currency"] == {"found": "USD", "now": None}
    given = {"updated_at": d["return"]["updated_at"], "party_updated_at": p["updated_at"], "currency": "USD", **answers(got, ["acc.3.2.amtCur", "acc.3.7.amtCur"])}
    assert send(manager, d, raw, "overseas", choices={**given, "party_updated_at": None}, party_id=p["id"]).status_code == 422
    after = manager.ok(send(manager, d, raw, "overseas", choices=given, party_id=p["id"]), 201)
    q = next(x for x in after["parties"] if x["id"] == p["id"])
    assert (q["figures"]["currency"], q["figures"]["acc.3.2.amtCur"], q["figures"]["acc.3.7.amtCur"]) == ("USD", "100000", "900000") and after["files"][0]["party"] == "Example Overseas Pte Ltd"
    assert send(manager, d, raw, "overseas", party_id=ret["parties"][0]["id"]).status_code == 422


def test_this_years_lines_are_found_again_next_year(manager, ret):  # noqa: F811
    raw = book(equity="Owners' stake")
    got = read(manager, ret, raw)
    line = next(x["id"] for x in got["lines"] if x["label"] == "Owners' stake")
    assert "1.1a.amtCur" not in got["values"]
    manager.ok(send(manager, ret, raw, "financials", choices={"updated_at": ret["return"]["updated_at"], "picks": {"1.1a": [line]}, "units": {}, "cells": {"1.1a.amtCur": "15"}}), 201)
    assert read(manager, ret, book(equity="Owners' stake"))["values"]["1.1a.amtCur"] == "15"


def test_an_earlier_return_in_excel(manager, ret):  # noqa: F811
    old = new(manager, FOREIGN_OWNED, Y - 6)
    try:
        old = manager.ok(edit(manager, old, figures={"4.1.amtCur": "45", "6.1.amtCur": "9"}, particulars={"contact": "A Person", "merged": "No"}))
        same_year = manager.get(url(old, "/workbook")).content
        got = read(manager, old, same_year, "fla_file")
        assert {f["cell"]: f["value"] for f in got["figures"]}["4.1.amtCur"] == "45"
        assert not any("another company" in n for n in got["notes"])
        assert "another company's return" in read(manager, old, filed(Y - 6)[2], "fla_file")["notes"][0]
        later = new(manager, FOREIGN_OWNED, Y - 5)
        try:
            later = manager.ok(edit(manager, later, figures={"4.1.amtPrev": None}))
            got = read(manager, later, same_year, "fla_file")
            assert next(f for f in got["figures"] if f["cell"] == "4.1.amtPrev")["value"] == "45" and "merged" not in [x["id"] for x in got["particulars"]]
            given = {"updated_at": later["return"]["updated_at"], "particulars": ["contact"], "figures": ["4.1.amtPrev"], "parties": []}
            assert send(manager, later, same_year, "fla_file", choices={**given, "figures": ["4.1.amtCur"]}).status_code == 422 and send(manager, later, same_year, "fla_file", choices={**given, "parties": [99]}).status_code == 422
            d = manager.ok(send(manager, later, same_year, "fla_file", choices=given), 201)
            assert d["return"]["figures"]["4.1.amtPrev"] == "45" and d["return"]["particulars"]["contact"] == "A Person" and d["sources"]["4.1.amtPrev"]["from"].startswith("Section 2 ")
        finally:
            drop(manager, later)
    finally:
        drop(manager, old)


def test_who_may_read_a_file_in_and_when(manager, client, anon, ret):  # noqa: F811
    raw = book()
    assert send(anon, ret, raw, "financials").status_code == 401 and send(client, ret, raw, "financials").status_code in (403, 404) and send(client, ret, raw, "financials", choices={}).status_code in (403, 404)
    d = manager.ok(send(manager, ret, raw, "financials", choices={"updated_at": ret["return"]["updated_at"], **answers(read(manager, ret, raw), ["4.1.amtCur"])}), 201)
    doc = d["files"][0]["document_id"]
    assert client.get(f"/documents/{doc}/download").status_code in (403, 404) and manager.post("/entities/fla_import", {"return_id": ret["return"]["id"]}).status_code == 405
    assert manager.patch(f"/entities/fla_import/{d['files'][0]['id']}", {"applied": {}}).status_code == 422
    archived = new(manager, FOREIGN_OWNED, Y - 7)
    drop(manager, archived)
    assert send(manager, archived, raw, "financials", choices={"updated_at": archived["return"]["updated_at"], "cells": {}}).status_code in (404, 409)


def test_the_meeting_assistant_does_not_get_the_source_files(manager, ret):  # noqa: F811
    from app.routers.ai import _company_documents
    raw = book()
    d = manager.ok(send(manager, ret, raw, "financials", choices={"updated_at": ret["return"]["updated_at"], **answers(read(manager, ret, raw), ["4.1.amtCur"])}), 201)
    db = manager.http.app.state.db
    with db.tx(1, readonly=True) as conn:
        assert d["files"][0]["document_id"] not in [x["id"] for x in _company_documents(conn, FOREIGN_OWNED)]


def test_an_uploaded_file_is_recognised(manager, ret):  # noqa: F811
    """One button: the kind of file and the overseas company are worked out, and the company's own figures never take an overseas company's place."""
    assert read(manager, ret, book(), "any")["kind"] == "financials"
    r = send(manager, ret, overseas(), "any")
    assert r.status_code == 422 and "no overseas company yet" in r.json()["error"]["message"]
    d = manager.ok(manager.post(url(ret, "/parties"), {"kind": "odi_10", "name": "Named Overseas Pte. Ltd.", "country": "Singapore", "pct_cur": "60"}), 201)
    pid = next(x["id"] for x in d["parties"] if x["kind"] == "odi_10")
    assert "do not name one" in send(manager, d, overseas(), "any").json()["error"]["message"]
    head = ["", "Note", f"31 Dec {Y - 1}", f"31 Dec {Y - 2}"]
    raw = xlsx({"Balance Sheet": [["Named Overseas Pte Ltd - Balance Sheet"], ["In USD thousands"], head, ["Total assets", None, 5000, 4000], ["Share capital", 1, 100, 100], ["Retained earnings", None, 30, 20]]})
    got = read(manager, d, raw, "any")
    assert (got["kind"], got["party_id"], got["values"]["acc.3.2.amtCur"]) == ("overseas", pid, "100000")
    assert "not recognised" in send(manager, d, xlsx({"List": [["Name", "Town"], ["A", "B"]]}), "any").json()["error"]["message"]
