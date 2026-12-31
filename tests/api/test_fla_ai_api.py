"""AI for the FLA return through the API: off means off, access, nothing written, private details never sent. Fake model."""
import json

import pytest

from app.ai import llm
from app.ai.schemas import AskAnswer, Claim, LinePick, LinePicks, NoticeCover
from tests.ai.helpers import make_ai
from tests.api.test_fla_api import Y, complete, edit, ret, url  # noqa: F401
from tests.api.test_fla_api import manager  # noqa: F401
from tests.api.test_fla_import_api import book

TABLES = ("core.fla_return", "core.fla_party", "core.fla_import", "core.fla_paper", "core.document")


@pytest.fixture
def ai_on(app, tmp_path):
    app.state.ai_settings = make_ai(tmp_path)
    llm.reset_limiter()
    yield app.state.ai_settings
    llm.set_runner(None)
    app.state.ai_settings = None


def state(owner):
    out = [owner.execute(f"SELECT count(*) AS n, max(updated_at) AS m FROM {t}").fetchone() for t in TABLES]
    owner.commit()
    return out


def lines(sess, d, raw, picks="{}", kind="financials", **more):
    return sess.http.post(f"/api/ai{url(d, '/lines')}", files={"file": ("a.xlsx", raw)}, data={"kind": kind, "picks": picks if isinstance(picks, str) else json.dumps(picks), **more})


def ask(sess, d, q="What is left?"):
    return sess.post("/ai" + url(d, "/ask"), {"question": q})


def mail(sess, d, kind="missing"):
    return sess.post("/ai" + url(d, "/message"), {"kind": kind})


def test_off_means_off(app, manager, ret, tmp_path):  # noqa: F811
    app.state.ai_settings = make_ai(tmp_path, enabled=False)
    try:
        assert {r.status_code for r in (ask(manager, ret), mail(manager, ret), lines(manager, ret, book()))} == {503}
    finally:
        app.state.ai_settings = None


def test_a_question(ai_on, manager, client, ret, owner):  # noqa: F811
    d = complete(manager, ret)
    d = manager.ok(edit(manager, d, particulars={"contact": "Zebediah Contact", "mobile": "9812345678", "emailHead": "head@secret.example"}))
    seen, before = [], state(owner)
    llm.set_runner(lambda p, sy, u, sc: seen.append(u) or AskAnswer(claims=[Claim(text=f"Reserves and surplus (4.1) are 85 lakh at 31 March {Y}.", chunk_id=next(b.split("]")[0].strip("[") for b in u.split("\n\n") if "4.1 Reserves" in b),
                                                                                  quote=f"4.1 Reserves and surplus: at 31 March {Y - 1}: 45; at 31 March {Y}: 85")]))
    out = manager.ok(ask(manager, d, "What are the reserves of the company with Alpine?"))
    assert out["answer"][0]["citation"].startswith("Section 2, Reserves") and state(owner) == before
    text = "".join(seen)
    assert not any(x in text for x in ("Zebediah", "9812345678", "secret.example", "AAAAA0000A", "Alpine")) and "[INVESTOR_1]" in text and "Name of the contact person: entered" in text and "Guidance: " in text
    assert ask(manager, d, " ").status_code == 422 and ask(client, d).status_code in (403, 404)


def test_lines_are_suggested_and_nothing_is_written(ai_on, manager, client, ret, owner):  # noqa: F811
    raw, before = book(equity="Members' funds contributed"), state(owner)
    got = manager.ok(manager.http.post("/api" + url(ret, "/import/read"), data={"kind": "financials"}, files={"file": ("a.xlsx", raw)}))
    picks = {k: i["lines"] for k, i in got["inputs"].items()}
    assert not picks["1.1a"]

    def runner(p, sy, u, sc):
        n = next(ln.split(":")[0] for ln in u.splitlines() if ln.endswith("Members' funds contributed"))
        return LinePicks(picks=[LinePick(item="1.1a", line=n, words="Members' funds contributed"), LinePick(item="4.1", line=n, words="Members' funds contributed")])
    llm.set_runner(runner)
    out = manager.ok(lines(manager, ret, raw, picks))
    assert list(out["picks"]) == ["1.1a"] and out["lines"][0]["cur"] == "15" and state(owner) == before
    assert lines(manager, ret, raw, {"1.1a": ["nowhere"]}).status_code == 422 and lines(manager, ret, raw, "[").status_code == 422 and lines(manager, ret, raw, kind="fla_file").status_code == 422
    assert lines(manager, ret, raw, kind="overseas").status_code == 422 and lines(client, ret, raw).status_code in (403, 404)
    # what was suggested can be applied like any other line
    sent = {"updated_at": ret["return"]["updated_at"], "picks": out["picks"], "units": {}, "cells": {"1.1a.amtCur": "15"}}
    d = manager.ok(manager.http.post("/api" + url(ret, "/import"), data={"kind": "financials", "choices": json.dumps(sent)}, files={"file": ("a.xlsx", raw)}), 201)
    assert d["sources"]["1.1a.amtCur"]["from"].startswith("Members' funds contributed")


def test_messages(ai_on, manager, client, ret, owner):  # noqa: F811
    seen, before = [], state(owner)
    llm.set_runner(lambda p, sy, u, sc: seen.append(u) or NoticeCover(cover="Dear {recipient_name},\nWe still need the details below to prepare the return."))
    out = manager.ok(mail(manager, ret))
    assert f"31 March {Y}" in out["text"] and "Details of the company:" in out["text"] and state(owner) == before and ret["company"]["name"] not in "".join(seen)
    assert mail(manager, ret, "nil").status_code == 409 and mail(manager, ret, "x").status_code == 422 and mail(client, ret).status_code in (403, 404)
    for p in ret["parties"]:
        manager.ok(manager.post(url(ret, f"/parties/{p['id']}/archive")))
    d = manager.ok(manager.get(url(ret)))
    d = manager.ok(edit(manager, d, figures={k: None for k in d["return"]["figures"]}))
    assert "resident outside India" in manager.ok(mail(manager, d, "nil"))["text"]
    manager.ok(manager.post(url(d, "/emails"), {"dated": f"{Y}-04-01", "body": "None"}), 201)
    d = manager.ok(manager.get(url(d)))
    manager.ok(manager.post(url(d, "/status"), {"status": "Not due", "updated_at": d["return"]["updated_at"]}))
    assert mail(manager, d).status_code == 409
    assert {k["key"] for k in manager.ok(manager.get("/ai/fla-messages"))["kinds"]} == {"missing", "again", "nil"}
