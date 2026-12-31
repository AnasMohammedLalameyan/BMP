"""FLA returns: starting one (carried forward from last year, then filled from the platform's records), changing it, its status and its history.

Every function takes the request's connection (one transaction, app.current_user_id set). Records are read through the entity engine,
which applies access scope and the stale-edit rule. Figures can only be changed while a return is a draft."""
from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal

from psycopg.types.json import Jsonb

from ..access import UserCtx
from ..deps import writable_company
from ..errors import ApiError, bad_request, conflict, not_found
from . import form, letters as letters_, records
from .checks import check, percent_done

DRAFT, READY, FILED, NOT_DUE = "Draft", "Ready", "Filed", "Not due"
FIX = "Please correct the highlighted fields."
LETTER_FIELDS = letters_.FIELDS
PARTY_FIELDS = {"name", "country", "pct_prev", "pct_cur", "figures"}


def today(conn) -> date:
    return conn.execute("SELECT current_date AS d").fetchone()["d"]


def _version(payload: dict, row: dict) -> None:
    """The caller holds the row's lock. Times are compared as times: the page has them as text."""
    try:
        given = datetime.fromisoformat(str(payload.get("updated_at")).replace("Z", "+00:00"))
    except ValueError:
        raise bad_request("Reload the page and try again (the version you were editing is missing).", {"updated_at": "Required"})
    if given.tzinfo is None or given != row["updated_at"]:
        raise conflict("This record was changed by someone else. Reload it and try again.", "stale")


# ---- reading -----------------------------------------------------------------------------------------------
def load(conn, engine, ctx: UserCtx, return_id: int, *, write: bool = False, draft: bool = False, lock: bool = True) -> dict:
    engine.get(conn, "fla_return", ctx, str(return_id))                               # access
    row = conn.execute(f"SELECT * FROM core.fla_return WHERE id = %s{' FOR UPDATE' if write and lock else ''}", (return_id,)).fetchone()
    if write:
        writable_company(ctx, row["company_id"])
        if row["is_archived"]:
            raise conflict("This return is archived. Restore it first.")
        if draft and row["status"] != DRAFT:
            raise conflict(f"This return is marked {row['status'].lower()}. Reopen it to make changes.", "not_draft")
    return row


def parties_of(conn, return_id: int) -> list[dict]:
    return conn.execute("""SELECT id, kind, name, country, pct_prev, pct_cur, figures, updated_at FROM core.fla_party WHERE return_id = %s AND NOT is_archived
                           ORDER BY kind, pct_cur DESC NULLS LAST, id""", (return_id,)).fetchall()


def _neighbour(conn, row: dict, year_end: int) -> dict | None:
    return conn.execute("SELECT * FROM core.fla_return WHERE company_id = %s AND year_end = %s AND NOT is_archived", (row["company_id"], year_end)).fetchone()


def closing(row: dict, parties: list[dict]) -> tuple[dict, list[dict]]:
    """A return's figures and parties with what is worked out written in, so they can become another year's opening figures."""
    work = form.work_out(row["particulars"], row["figures"], parties)
    return row["figures"], [{**p, "figures": {**p["figures"], **{k: form.plain(work["parties"][p["id"]][k]) for k in work["worked"][p["id"]]}}} for p in parties]


def _against_last_year(conn, row: dict, figures: dict) -> list[dict]:
    """The previous-year column should be what last year's return reported."""
    last = _neighbour(conn, row, row["year_end"] - 1)
    if not last:
        return []
    reported, off = form.to_next_year(last["figures"]), []
    for k, r in form.RETURN_CELLS.items():
        if k.endswith("Prev") and reported.get(k) not in (None, "") and figures.get(k) not in (None, "") and Decimal(reported[k]) != Decimal(figures[k]):
            off.append((k, reported[k]))
    if not off:
        return []
    k, was = off[0]
    label = form.RETURN_CELLS[k]["label"]
    more = f" (and {len(off) - 1} more)" if len(off) > 1 else ""
    return [{"level": "warning", "section": "s2" if k.split(".")[0] not in ("pfIn", "otherLiab", "pfAbroad", "otherAsset") else "s3" if k.startswith(("pfIn", "otherLiab")) else "s4", "cell": k,
             "text": f"The previous-year figure for “{label}” is {figures[k]}, but last year's return has {was}{more}. This is right only if last year's figures were revised."}]


def worked(conn, row: dict, parties: list[dict]) -> dict:
    """Totals, what was worked out, and the checks, for the return as given (saved or not)."""
    work = form.work_out(row["particulars"], row["figures"], parties)
    found = [] if row["status"] == NOT_DUE else check(row["particulars"], row["figures"], parties, work) + _against_last_year(conn, row, row["figures"])
    order = {"error": 0, "warning": 1, "note": 2}
    found.sort(key=lambda f: (order[f["level"]], f["section"]))
    text = lambda cells: {k: form.plain(v) for k, v in cells.items() if v is not None}                             # noqa: E731
    return {"values": text(work["values"]), "parties": {str(k): text(v) for k, v in work["parties"].items()}, "worked": {str(k): v for k, v in work["worked"].items() if v},
            "sums": {k: text(v) for k, v in work["sums"].items()}, "findings": found, "percent": percent_done(row["particulars"], row["figures"])}


def _time_left(conn, row: dict) -> dict:
    due = form.due_date(row["year_end"])
    return {"due_on": due, "days_left": (due - today(conn)).days if row["status"] not in (FILED, NOT_DUE) else None}


def detail(conn, ctx: UserCtx, row: dict) -> dict:
    company = conn.execute("SELECT id, name, cin FROM core.company WHERE id = %s", (row["company_id"],)).fetchone()
    parties, can = parties_of(conn, row["id"]), row["company_id"] in ctx.writable
    last, following = _neighbour(conn, row, row["year_end"] - 1), _neighbour(conn, row, row["year_end"] + 1)
    return {"return": {**row, "year": form.year_text(row["year_end"])}, "company": company, "parties": parties, "work": worked(conn, row, parties), **_time_left(conn, row),
            "previous_id": last["id"] if last and last["id"] != row["id"] else None, "next_id": following["id"] if following else None,
            "can_write": can and not row["is_archived"], "can_edit": can and not row["is_archived"] and row["status"] == DRAFT, "can_restore": can and row["is_archived"]}


def listing(conn, company_id: int, archived: bool) -> dict:
    rows = conn.execute("SELECT * FROM core.fla_return WHERE company_id = %s AND (%s OR NOT is_archived) ORDER BY year_end DESC, id DESC", (company_id, archived)).fetchall()
    out = []
    for r in rows:
        w = worked(conn, r, parties_of(conn, r["id"]))
        out.append({**{k: r[k] for k in ("id", "year_end", "status", "is_provisional", "filed_on", "is_archived")}, "year": form.year_text(r["year_end"]), **_time_left(conn, r), "percent": w["percent"],
                    "errors": sum(f["level"] == "error" for f in w["findings"]), "warnings": sum(f["level"] == "warning" for f in w["findings"])})
    now = today(conn)
    return {"returns": out, "suggested_year": now.year if now >= date(now.year, 3, 31) else now.year - 1}


# ---- starting ------------------------------------------------------------------------------------------------
def _add_party(conn, row: dict, p: dict) -> int:
    return conn.execute("INSERT INTO core.fla_party (return_id, company_id, kind, name, country, pct_prev, pct_cur, figures) VALUES (%s, %s, %s, %s, %s, %s, %s, %s) RETURNING id",
                        (row["id"], row["company_id"], p["kind"], p.get("name"), p.get("country"), p.get("pct_prev"), p.get("pct_cur"), Jsonb(p.get("figures") or {}))).fetchone()["id"]


def start(conn, ctx: UserCtx, company_id: int, payload: dict) -> tuple[int, list[str]]:
    """payload: {year_end, is_provisional?}. Last year's return, if there is one, gives the previous-year column; the platform's records fill what is still blank."""
    if set(payload) - {"year_end", "is_provisional"}:
        raise bad_request("Some fields cannot be set here.", {f: "Cannot be set here" for f in set(payload) - {"year_end", "is_provisional"}})
    y, now = payload.get("year_end"), today(conn)
    if type(y) is not int or not 2005 <= y <= now.year + 1:
        raise bad_request(FIX, {"year_end": "Choose the year of the 31 March the return is for"})
    if type(payload.get("is_provisional", False)) is not bool:
        raise bad_request(FIX, {"is_provisional": "Choose yes or no"})
    conn.execute("SELECT pg_advisory_xact_lock(hashtext('fla_return'), %s::int)", (company_id,))
    if conn.execute("SELECT 1 FROM core.fla_return WHERE company_id = %s AND year_end = %s AND NOT is_archived", (company_id, y)).fetchone():
        raise conflict(f"This company already has a return for {form.year_text(y)}.", "duplicate")
    company = conn.execute("SELECT * FROM core.company WHERE id = %s", (company_id,)).fetchone()
    last = conn.execute("SELECT * FROM core.fla_return WHERE company_id = %s AND year_end = %s AND NOT is_archived", (company_id, y - 1)).fetchone()
    particulars, figures, letters, carried, notes = {}, {}, {}, [], []
    if last:
        was, carried = closing(last, parties_of(conn, last["id"]))
        particulars = {k: v for k, v in last["particulars"].items() if k not in form.ABOUT_THE_YEAR and k != "closing"}
        letters = {k: v for k, v in last["letters"].items() if k not in ("date", "changes")}
        figures = form.to_next_year(was)
        notes.append(f"Carried forward from the {form.year_text(y - 1)} return: its closing figures are now the previous-year column.")
    for k, v in records.company_particulars(company, y).items():
        particulars.setdefault(k, v)
    row = conn.execute("INSERT INTO core.fla_return (company_id, year_end, is_provisional, particulars, figures, letters, carried_from_id, created_by) VALUES (%s, %s, %s, %s, %s, %s, %s, %s) RETURNING *",
                       (company_id, y, payload.get("is_provisional", False), Jsonb(particulars), Jsonb(figures), Jsonb(letters), last["id"] if last else None, ctx.id)).fetchone()
    for p in carried:
        opening = form.to_next_year(p["figures"])
        if p["pct_cur"] == 0 and not any(k != "currency" and Decimal(v) for k, v in opening.items()):
            continue                                                                  # gone before the previous 31 March: nothing left to report
        _add_party(conn, row, {**p, "pct_prev": p["pct_cur"], "pct_cur": None, "figures": opening})
    return row["id"], notes + fill(conn, row)


def fill(conn, row: dict) -> list[str]:
    """Fill what is blank from the platform's records. A group of figures already begun is left alone."""
    found, figures = records.read(conn, row["company_id"], row["year_end"]), dict(row["figures"])
    filled = []
    begun = set()
    for col in form.AMOUNTS:
        for c in (col, col.replace("amt", "sh")):
            for group, items in (("capital", ("1.1a", "1.1b", "1.2")), ("held", tuple(f"{p}{n}" for p in ("eq", "pps") for n in range(1, 13)) + ("2.2",))):
                if any(figures.get(f"{i}.{x}") not in (None, "") for i in items for x in (col, col.replace("amt", "sh"))):
                    begun |= {f"{i}.{c}" for i in items}
    for k, v in found["figures"].items():
        if k not in begun and figures.get(k) in (None, ""):
            figures[k] = v
            filled.append(k)
    if filled:
        conn.execute("UPDATE core.fla_return SET figures = %s WHERE id = %s", (Jsonb(figures), row["id"]))
    mine = parties_of(conn, row["id"])
    changed = 0
    for p in found["parties"]:
        by_country = form.PARTIES[p["kind"]]["by_country"] and p["country"]
        same = lambda m: records.norm(m["country"]) == records.norm(p["country"]) if by_country else records.norm(m["name"]) == records.norm(p["name"])       # noqa: E731
        side = p["kind"][:3]
        known = next((m for m in mine if m["kind"] == p["kind"] and same(m)), None) or (None if by_country else next((m for m in mine if m["kind"][:3] == side and same(m)), None))
        if known is None:
            _add_party(conn, row, p)
            filled.append(p["kind"])
            changed += 1
        else:
            new = {k: known[k] if known[k] is not None else p[k] for k in ("country", "pct_prev", "pct_cur")}
            if any(new[k] != known[k] for k in new):
                conn.execute("UPDATE core.fla_party SET country = %s, pct_prev = %s, pct_cur = %s WHERE id = %s", (new["country"], new["pct_prev"], new["pct_cur"], known["id"]))
                changed += 1
    if not filled and not changed:
        return ["The platform's records had nothing to add."]
    figs = sum(k not in form.PARTIES for k in filled)
    return [f"Filled from the platform's records: {figs} figure(s) and {changed} foreign investor(s) or overseas company(ies)."] + [text for start, text in found["notes"].items() if any(k.startswith(start) for k in filled)]


# ---- changing --------------------------------------------------------------------------------------------------
def _read(names: set, given, read, prefix: str) -> tuple[dict, dict]:
    if not isinstance(given, dict):
        raise bad_request(FIX, {prefix: "Not valid"})
    values, errors = {}, {}
    for k, v in given.items():
        if k not in names:
            errors[k] = "Not a field of this return"
            continue
        try:
            values[k] = read(k, v)
        except ValueError as e:
            errors[k] = str(e)
    return values, errors


def merged(row: dict, payload: dict) -> dict:
    """The return with the given particulars and figures put in, checked. Blank clears."""
    s1, e1 = _read({f["id"] for f in form.PARTICULARS}, payload.get("particulars", {}), form.particular, "particulars")
    fig, e2 = _read(set(form.RETURN_CELLS) | set(form.SINGLES), payload.get("figures", {}), form.figure, "figures")
    if e1 or e2:
        raise bad_request(FIX, e1 | e2)
    keep = lambda old, new: {k: v for k, v in {**old, **new}.items() if v is not None}                          # noqa: E731
    return {**row, "particulars": keep(row["particulars"], s1), "figures": keep(row["figures"], fig)}


def update(conn, row: dict, payload: dict) -> None:
    _version(payload, row)
    extra = set(payload) - {"particulars", "figures", "is_provisional", "notes", "updated_at"}
    if extra:
        raise bad_request("Some fields cannot be changed here.", {f: "Cannot be changed here" for f in extra})
    new = merged(row, payload)
    if type(payload.get("is_provisional", False)) is not bool or not isinstance(payload.get("notes", "") or "", str):
        raise bad_request(FIX, {"notes": "Not valid"})
    conn.execute("UPDATE core.fla_return SET particulars = %s, figures = %s, is_provisional = %s, notes = %s WHERE id = %s",
                 (Jsonb(new["particulars"]), Jsonb(new["figures"]), payload.get("is_provisional", row["is_provisional"]),
                  ((payload["notes"] or "").strip() or None) if "notes" in payload else row["notes"], row["id"]))


def set_status(conn, row: dict, payload: dict) -> None:
    """Draft -> Ready (nothing to put right) -> Filed (with its date), or Draft -> Not due (the client has confirmed it); each back to Draft."""
    _version(payload, row)
    to, now = payload.get("status"), today(conn)
    if (row["status"], to) not in ((DRAFT, READY), (READY, DRAFT), (READY, FILED), (FILED, DRAFT), (DRAFT, NOT_DUE), (NOT_DUE, DRAFT)):
        raise conflict(f"A return marked {row['status'].lower()} cannot be marked {str(to).lower()}.")
    filed = None
    if to in (READY, FILED):
        errors = [f for f in worked(conn, row, parties_of(conn, row["id"]))["findings"] if f["level"] == "error"]
        if errors:
            raise ApiError(409, "not_ready", f"{len(errors)} thing(s) must be put right first. They are listed under Checks.")
        if now <= date(row["year_end"], 3, 31):
            raise conflict(f"The year ends on 31 March {row['year_end']}. The return cannot be marked {to.lower()} before that.")
    if to == NOT_DUE:
        _nothing_due(conn, row)
    if to == FILED:
        try:
            filed = date.fromisoformat(str(payload.get("filed_on") or ""))
        except ValueError:
            raise bad_request(FIX, {"filed_on": "Enter the date it was filed"})
        if not date(row["year_end"], 3, 31) < filed <= now:
            raise bad_request(FIX, {"filed_on": f"Enter a date after 31 March {row['year_end']}, up to today"})
    conn.execute("UPDATE core.fla_return SET status = %s, filed_on = %s WHERE id = %s", (to, filed, row["id"]))


def outstanding(row: dict, parties: list[dict]) -> bool:
    """Does the current-year column show foreign investment, in India or abroad?"""
    values = form.work_out(row["particulars"], row["figures"], parties)["values"]
    held = [k for k in (*(f"{p}{n}.amtCur" for p in ("eq", "pps") for n in range(1, 13)), "2.2.amtCur") if values.get(k)] + [k for k, v in row["figures"].items() if k.split(".")[0] in ("pfIn", "otherLiab", "pfAbroad", "otherAsset") and k.endswith("Cur") and Decimal(v)]
    return bool(held) or any(p["pct_cur"] or any(k.endswith("amtCur") and v and Decimal(v) for k, v in p["figures"].items()) for p in parties)


def _nothing_due(conn, row: dict) -> None:
    """RBI's FAQ (Q13): no return is due when no foreign investment, inward or outward, is outstanding at the end of March."""
    if not conn.execute("SELECT 1 FROM core.fla_paper WHERE return_id = %s AND kind = 'nil_email' AND NOT is_archived", (row["id"],)).fetchone():
        raise conflict("Record the client's e-mail confirming that nothing is due first.", "no_email")
    if outstanding(row, parties_of(conn, row["id"])):
        raise conflict(f"This return has foreign investment outstanding at 31 March {row['year_end']}, so it is due. Correct Sections 2 to 4 first if that is wrong.", "outstanding")


# ---- foreign investors and overseas companies --------------------------------------------------------------------------
def party_values(kind: str, payload: dict, old: dict | None = None) -> dict:
    """What a party would be with the payload put in, checked."""
    extra = set(payload) - PARTY_FIELDS - {"kind", "updated_at"}
    if extra:
        raise bad_request("Some fields cannot be changed.", {f: "Cannot be changed" for f in extra})
    shape, now = form.PARTIES[kind], old or {"name": None, "country": None, "pct_prev": None, "pct_cur": None, "figures": {}}
    allowed = set(form.PARTY_CELLS[kind]) | ({"currency"} if shape["accounts"] else set())
    fig, errors = _read(allowed, payload.get("figures", {}), lambda k, v: form.party_figure(kind, k, v), "figures")
    out = {"kind": kind, "figures": {k: v for k, v in {**now["figures"], **fig}.items() if v is not None}}
    for k in ("name", "country"):
        v = payload.get(k, now[k])
        if v is not None and (not isinstance(v, str) or len(v) > 300):
            errors[k] = "Not valid"
        else:
            out[k] = " ".join((v or "").split()) or None
    for k in ("pct_prev", "pct_cur"):
        try:
            s = form.percent(payload[k]) if k in payload else now[k]
            out[k] = Decimal(s) if s is not None else None
        except ValueError as e:
            errors[k] = str(e)
    need = "country" if shape["by_country"] else "name"
    if not errors.get(need) and not out.get(need):
        errors[need] = "Enter the country" if shape["by_country"] else "Enter the name"
    if errors:
        raise bad_request(FIX, errors)
    return out


def kind_of(payload: dict) -> str:
    if payload.get("kind") not in form.PARTIES:
        raise bad_request(FIX, {"kind": "Choose where it belongs"})
    return payload["kind"]


def party_of(conn, row: dict, party_id: int, *, archived: bool = False) -> dict:
    p = conn.execute("SELECT * FROM core.fla_party WHERE id = %s AND return_id = %s AND is_archived = %s FOR UPDATE", (party_id, row["id"], archived)).fetchone()
    if p is None:
        raise not_found("Entry")
    return p


def save_party(conn, row: dict, party_id: int | None, payload: dict) -> int:
    if party_id is None:
        return _add_party(conn, row, party_values(kind_of(payload), payload))
    p = party_of(conn, row, party_id)
    _version(payload, p)
    v = party_values(p["kind"], {k: x for k, x in payload.items() if k != "kind"}, p)
    conn.execute("UPDATE core.fla_party SET name = %s, country = %s, pct_prev = %s, pct_cur = %s, figures = %s WHERE id = %s",
                 (v["name"], v["country"], v["pct_prev"], v["pct_cur"], Jsonb(v["figures"]), party_id))
    return party_id


def archive_party(conn, row: dict, party_id: int, ctx: UserCtx) -> None:
    party_of(conn, row, party_id)
    conn.execute("UPDATE core.fla_party SET is_archived = true, archived_at = now(), archived_by = %s WHERE id = %s", (ctx.id, party_id))


def try_out(conn, row: dict, payload: dict) -> dict:
    """The return as it would be with what is on the screen. Nothing is saved."""
    new, parties = merged(row, payload), parties_of(conn, row["id"])
    typed = payload.get("party")
    if typed is not None:
        if not isinstance(typed, dict):
            raise bad_request(FIX, {"party": "Not valid"})
        old = next((p for p in parties if p["id"] == typed.get("id")), None)
        v = party_values(old["kind"] if old else kind_of(typed), {k: x for k, x in typed.items() if k not in ("id", "kind")}, old)
        parties = [{**p, **v} if old and p["id"] == old["id"] else p for p in parties] + ([] if old else [{"id": 0, **v}])
    return worked(conn, new, parties)


# ---- history ---------------------------------------------------------------------------------------------------------
_COLUMN = {"amtPrev": "previous year", "amtCur": "current year", "shPrev": "shares, previous year", "shCur": "shares, current year"}
_BLOCK = {b["id"]: b["title"].split(". ", 1)[1] for s in form.BLOCKS.values() for b in s}


def cell_label(key: str, kind: str | None = None) -> str:
    if key in form.SINGLES:
        return form.SINGLES[key]["label"]
    cells = form.PARTY_CELLS[kind] if kind else form.RETURN_CELLS
    if key not in cells:
        return key
    head = key.split(".")[0]
    label = cells[key]["label"] if head[:2] not in ("eq", "pp") else ("Equity: " if head.startswith("eq") else "Participating preference: ") + cells[key]["label"].split(". ", 1)[1]
    return f"{_BLOCK[head] + ': ' if head in _BLOCK else ''}{label} ({_COLUMN[key.rsplit('.', 1)[1]]})"


def _lines(row: dict, table: str) -> dict:
    """An audited row as one line per field."""
    out = {k: v for k, v in row.items() if k not in ("figures", "particulars", "letters", "updated_at", "archived_at", "archived_by")}
    names = {f["id"]: f["label"] for f in form.PARTICULARS}
    out |= {names.get(k, k): v for k, v in (row.get("particulars") or {}).items()}
    out |= {f"Letters: {LETTER_FIELDS.get(k, 'details to change')}": "; ".join(f"{c['field']}: {c['to']}" for c in v) if k == "changes" else v for k, v in (row.get("letters") or {}).items()}
    return out | {cell_label(k, row.get("kind") if table == "fla_party" else None): v for k, v in (row.get("figures") or {}).items()}


def history(conn, row: dict, limit: int, offset: int) -> list[dict]:
    """What the audit log holds. `conn` is the privileged, read-only connection; the caller has checked access to `row`."""
    rows = conn.execute(
        """SELECT l.id, l.table_name, l.operation, l.changed_at, l.old_row, l.new_row, coalesce(u.name, 'User #' || l.actor) AS actor
           FROM audit.log l LEFT JOIN core.app_user u ON u.id = l.actor
           WHERE l.table_schema = 'core' AND ((l.table_name = 'fla_return' AND l.record_id = %(id)s) OR (l.table_name = 'fla_party' AND l.new_row->>'return_id' = %(id)s::text) OR (l.table_name = 'fla_paper' AND l.new_row->>'return_id' = %(id)s::text))
           ORDER BY l.id DESC LIMIT %(limit)s OFFSET %(offset)s""", {"id": row["id"], "limit": limit, "offset": offset}).fetchall()
    out = []
    for r in rows:
        old, new = _lines(r["old_row"] or {}, r["table_name"]), _lines(r["new_row"] or {}, r["table_name"])
        what = "Return" if r["table_name"] == "fla_return" else {"acknowledgement": "Acknowledgement", "nil_email": "E-mail: nothing due"}[r["new_row"]["kind"]] if r["table_name"] == "fla_paper" else f"{form.PARTIES[r['new_row']['kind']]['one'].capitalize()}: {r['new_row']['name'] or r['new_row']['country']}"
        changes = {} if r["operation"] == "INSERT" else {k: {"from": old.get(k), "to": new.get(k)} for k in dict.fromkeys([*new, *old]) if old.get(k) != new.get(k)}
        out.append({"id": r["id"], "at": r["changed_at"], "actor": r["actor"], "operation": r["operation"], "what": what, "changes": changes})
    return out
