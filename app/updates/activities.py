"""What an FLA return and an IPO engagement change in the company's records. Meetings are in kinds.py, private placements in app/placement/official.py.

Everything is worked out from what the activity already holds, compared with the records, and only differences are proposed: once a change is
posted it is no longer proposed, and a later edit of the activity proposes the new difference. Nothing here writes."""
from __future__ import annotations

import re
from collections import Counter
from datetime import date
from decimal import Decimal

from ..drafting.fmt import fmt_date, fy_of
from ..fla import form
from ..fla import service as fla
from ..fla.records import norm as company_norm
from ..ipo import capital_store
from ..ipo import service as ipo
from ..ipo.capital import fmt, norm
from .kinds import KINDS, Kind, Plan, lookup

LAKH = Decimal(100000)
SHOWN = 40                                                      # people listed under one event; the rest are counted


def _none(conn, m) -> list:
    return []


# ---- FLA return ------------------------------------------------------------------------------------------------------
FIGURES = (("turnover", "Turnover ₹", "5.3.amtCur", ("5.1.amtCur", "5.2.amtCur")), ("net_worth", "Net worth ₹", "4.3.amtCur", ("1.1a.amtCur", "4.1.amtCur")),
           ("net_profit", "Net profit after tax ₹", "3.2.amtCur", ("3.2.amtCur",)))


def fla_figures(conn, m, v, p: Plan) -> None:
    row = conn.execute("SELECT * FROM core.company_financials WHERE company_id = %s AND financial_year = %s", (m["company_id"], v["financial_year"])).fetchone()
    p.keys.add(f"financials:{v['financial_year']}")
    if row and row["is_archived"]:
        p.problems.append(f"The financials for {v['financial_year']} are archived. Restore them in Master Data first.")
        return
    new = {}
    for name, label, _, _ in FIGURES:
        if v.get(name) is None or (row and row[name] == Decimal(v[name])):
            continue
        new[name] = v[name]
        p.show(f"{label} {v['financial_year']}", row[name] if row else None, Decimal(v[name]))
    if not new:
        return
    if row:
        p.update("company_financials", row, new)
    else:
        p.create("company_financials", {"company_id": m["company_id"], "financial_year": v["financial_year"], **new})
    if m["provisional"]:
        p.warnings.append("The return is based on provisional (unaudited) accounts.")
    if m["draft"]:
        p.warnings.append("The return is still a draft. If a figure changes later, the difference is proposed again.")


def fla_overseas(conn, m, v, p: Plan) -> None:
    old = [o for o in conn.execute("SELECT * FROM core.odi WHERE company_id = %s AND NOT is_archived ORDER BY id", (m["company_id"],)) if company_norm(o["foreign_subsidiary_name"]) == company_norm(v["name"])]
    p.keys.add(f"odi:{company_norm(v['name'])}")
    if old:
        if v["country"] and not old[0]["country"]:
            p.show(f"{old[0]['foreign_subsidiary_name']}: country", None, v["country"])
            p.update("odi", old[0], {"country": v["country"]})
        return
    p.show("Overseas company", None, v["name"] + (f", {v['country']}" if v["country"] else ""))
    p.create("odi", {"company_id": m["company_id"], "foreign_subsidiary_name": v["name"], "country": v["country"]})
    p.warnings.append("The UIN and the amount invested are not in an FLA return. Add them in Master Data.")


def _fla(conn, engine, ctx, row_id: int, write: bool) -> dict:
    row = fla.load(conn, engine, ctx, row_id, write=write)
    y = row["year_end"]
    return {"row": row, "title": f"FLA return {y - 1}-{y}", "draft": row["status"] == fla.DRAFT, "provisional": row["is_provisional"], "company_id": row["company_id"],
            "wait": "This return is archived." if row["is_archived"] else None}


def _fla_proposals(conn, m) -> list[dict]:
    row = m["row"]
    if row["status"] == fla.NOT_DUE:
        return []
    parties, y = fla.parties_of(conn, row["id"]), row["year_end"]
    values, fy, out = form.work_out(row["particulars"], row["figures"], parties)["values"], f"{y - 1}-{y % 100:02d}", []
    have = {name: f"{(values[cell] * LAKH).quantize(Decimal('0.01')):f}" for name, _, cell, needs in FIGURES
            if values.get(cell) is not None and any(row["figures"].get(n) not in (None, "") for n in needs) and (name != "net_worth" or all(row["figures"].get(n) not in (None, "") for n in needs))}
    if have and date(y, 3, 31) <= m["today"]:
        out.append({"key": "figures", "kind": "fla_figures", "values": {"financial_year": fy, **have}, "from": "Section 2 of the return, ₹ lakh turned into rupees"})
    for x in parties:
        if x["kind"] == "odi_10" and x["name"]:
            out.append({"key": f"odi:{company_norm(x['name'])}", "kind": "fla_overseas", "values": {"name": x["name"], "country": x["country"]}, "from": "Section 4 of the return"})
    if date(y, 3, 31) < m["today"]:
        out.append({"key": "filing", "kind": "form_filed", "from": "The date the return was marked filed" if row["filed_on"] else "The return is due on 15 July",
                    "values": {"form_name": "FLA", "description": f"Annual return on foreign liabilities and assets, {fy}", "financial_year": fy, "due_date": form.due_date(y).isoformat(),
                               "filing_date": row["filed_on"].isoformat() if row["filed_on"] else None}})
    return out


# ---- IPO: the share capital history --------------------------------------------------------------------------------------
CLASS = {"equity": "EQUITY", "preference": "PREFERENCE"}
REDUCES = {"buyback": "BUYBACK", "cancellation": "REDUCTION", "redemption": "REDUCTION", "forfeiture": "FORFEITURE", "converted": "OTHER"}
INCREASE = ((r"private placement|preferential", "PRIVATE_PLACE"), (r"esop|employee stock", "ESOP"), (r"sweat", "SWEAT_EQUITY"), (r"public (?:issue|offer)|\bipo\b|\bfpo\b", "PUBLIC_ISSUE"))


def _money(v) -> Decimal:
    return Decimal(str(v)).quantize(Decimal("0.01"))


def _records(conn, m) -> dict:
    """The shareholders and the entries the company already has; read once for a whole workbook."""
    if "have" not in m:
        cid = m["company_id"]
        people = conn.execute(
            """SELECT s.id, s.name FROM core.shareholder s WHERE NOT s.is_archived AND (EXISTS (SELECT 1 FROM core.shareholding h WHERE h.shareholder_id = s.id AND h.company_id = %(c)s AND NOT h.is_archived)
               OR EXISTS (SELECT 1 FROM core.allotment a WHERE a.shareholder_id = s.id AND a.company_id = %(c)s AND NOT a.is_archived)
               OR EXISTS (SELECT 1 FROM core.share_transfer t WHERE s.id IN (t.transferor_id, t.transferee_id) AND t.company_id = %(c)s AND NOT t.is_archived)) ORDER BY s.id""", {"c": cid}).fetchall()
        by_name: dict[str, list] = {}
        for s in people:
            by_name.setdefault(norm(s["name"]), []).append(s)
        m["have"] = {"people": by_name, "names": {s["id"]: s["name"] for s in people},
                     "classes": conn.execute("""SELECT sc.id, sc.nominal_value, sc.description, lv.code, lv.label, EXISTS (SELECT 1 FROM core.shareholding h WHERE h.share_class_id = sc.id AND NOT h.is_archived) AS used
                                                FROM core.share_class sc JOIN core.lookup_value lv ON lv.id = sc.class_id WHERE sc.company_id = %s AND NOT sc.is_archived ORDER BY sc.id""", (cid,)).fetchall(),
                     "allotments": conn.execute("SELECT * FROM core.allotment WHERE company_id = %s AND NOT is_archived", (cid,)).fetchall(),
                     "transfers": conn.execute("SELECT * FROM core.share_transfer WHERE company_id = %s AND NOT is_archived", (cid,)).fetchall(),
                     "events": conn.execute("SELECT * FROM core.capital_event WHERE company_id = %s AND NOT is_archived", (cid,)).fetchall()}
    return m["have"]


def _class_of(have: dict, g: dict, p: Plan) -> int | None:
    mine = [c for c in have["classes"] if c["code"] == CLASS[g["cls"]]]
    fits = [c for c in mine if g["face_value"] is not None and c["nominal_value"] == Decimal(str(g["face_value"]))] or mine      # a split changes the face value, not the class
    fits = [c for c in fits if c["used"]] if len([c for c in fits if c["used"]]) == 1 else fits
    if len(fits) == 1:
        return fits[0]["id"]
    p.problems.append(f"The company has no {g['cls']} share class in its records. Add it in Master Data first." if not mine else f"The company has several {g['cls']} share classes, and it is not clear which one this belongs to.")
    return None


def _holder(have: dict, m: dict, name: str, p: Plan, made: dict) -> int | str | None:
    """The shareholder of that name in this company, or "$..." for one to be added. Names are all a workbook gives."""
    if not name:
        p.problems.append("The workbook does not name one of the parties.")
        return None
    shown = m["cap"].shown(name)
    keys = dict.fromkeys((norm(shown), norm(name)))
    found = {s["id"]: s for k in keys for s in have["people"].get(k, [])}
    if len(found) == 1:
        return next(iter(found))
    if len(found) > 1:
        p.problems.append(f"{len(found)} shareholders are recorded as “{shown}”. Correct those records first.")
        return None
    k = norm(shown)
    if k not in made:
        made[k] = f"holder:{k}"                                 # entered once, however many events of one posting name this person
        p.create("shareholder", {"name": shown}, made[k])
    return f"${made[k]}"


def _on_file(have: dict, who) -> str:
    return "Existing shareholder" if isinstance(who, int) else "New shareholder, by name only"


def ipo_event(conn, m, v, p: Plan) -> None:
    g = next((g for g in m["cap"].groups if g["key"] == v["event"]), None)
    if g is None:
        p.problems.append("This event is no longer in the workbooks in use.")
        return
    have, on = _records(conn, m), date.fromisoformat(g["date"])
    if on > m["today"]:
        p.problems.append("The event is dated in the future.")
    cls, made, new, there, listed, blocked = _class_of(have, g, p), {}, 0, Counter(), 0, False

    def show(label: str, before, after) -> None:
        nonlocal listed
        listed += 1
        if listed <= SHOWN:
            p.show(label, before, after)

    if g["kind"] == "transfer":
        for t in have["transfers"]:
            if t["transfer_date"] == on and t["share_class_id"] == cls:
                there[(t["transferor_id"], t["transferee_id"], t["number_of_shares"])] += 1
        for e in g["rows"]:
            n = e["shares"]
            if not n or n != int(n):
                p.problems.append("A transfer has no whole number of shares.")
                blocked = True
                continue
            n = abs(int(n))
            a, b = _holder(have, m, e.get("from"), p, made), _holder(have, m, e.get("to"), p, made)
            if there[(a, b, n)]:
                there[(a, b, n)] -= 1
                continue
            if clash := next((k for k, c in there.items() if c and k[2] == n and (k[0] == a or k[1] == b)), None):
                p.problems.append(f"A transfer of {n:,} shares on this day is recorded from {have['names'].get(clash[0])} to {have['names'].get(clash[1])}, but the workbook says from {e['from']} to {e['to']}. Settle which is right.")
            show(f"{fmt(n)} shares", None, f"{m['cap'].shown(e['from'] or '')} → {m['cap'].shown(e['to'] or '')}" + (f", ₹ {fmt(e['issue_price'], 2)} each" if e["issue_price"] is not None else ""))
            for side, who in ((e.get("from"), a), (e.get("to"), b)):
                if isinstance(who, str):
                    show(m["cap"].shown(side), None, _on_file(have, who))
            price = e["issue_price"]
            p.create("share_transfer", {"company_id": m["company_id"], "transferor_id": a, "transferee_id": b, "share_class_id": cls, "number_of_shares": n, "transfer_date": g["date"],
                                        "face_value": str(_money(e["face_value"])) if e["face_value"] is not None else None, "consideration": str(_money(Decimal(str(price)) * n)) if price is not None else None})
            new += 1
    elif g["kind"] == "split":
        kind = "consolidation" if g["ratio"] < 1 else "split"
        if not any(e["event_type"] == kind and e["event_date"] == on for e in have["events"]):
            what = f"Face value from ₹ {fmt(g['old_face_value']) or '?'} to ₹ {fmt(g['face_value']) or '?'} a share; {fmt(g['cum'])} shares afterwards"
            p.create("capital_event", {"company_id": m["company_id"], "financial_year": fy_of(on), "event_type": kind, "event_date": g["date"], "details": what})
            show("Consolidation of shares" if kind == "consolidation" else "Split of shares", None, what)
            new += 1
    else:
        less, people = g["kind"] in REDUCES, m["cap"].allottees(g)
        if less:                                                                    # only the reduction itself is recorded, not from whom
            pass
        elif g["unnamed"] and not people:
            if sum(t["number_of_shares"] for t in have["allotments"] if t["allotment_date"] == on and t["share_class_id"] == cls) != abs(g["shares"]):
                blocked = True
            p.problems.append("The workbook does not name the holders. Set them under Share capital, and this becomes ready.")
        elif abs(sum(abs(a["shares"] or 0) for a in people) - abs(g["shares"])) > 0.5:
            p.problems.append("The holders' shares do not add up to the event. See the differences under Share capital.")
        if not less:
            free = m["cap"]._no_price(g)
            face, price = g["face_value"], g["issue_price"]
            if face is None:
                p.problems.append("The workbook gives no face value for this allotment.")
            if price is None and not free:
                p.problems.append("The workbook gives no issue price for this allotment.")
            elif price is None and g["kind"] != "bonus":
                p.warnings.append("The workbook gives no price; the issue price is recorded as 0.")
            for t in have["allotments"]:
                if t["allotment_date"] == on and t["share_class_id"] == cls:
                    there[(t["shareholder_id"], t["number_of_shares"])] += 1
            others = sum(there.values())
            face, price = _money(face or 0), _money(price or 0)
            premium = max(price - face, Decimal(0))
            for a in people:
                n = a["shares"]
                if not n or n != int(n):
                    p.problems.append(f"{a['name']} has no whole number of shares.")
                    blocked = True
                    continue
                n, who = int(n), _holder(have, m, a["name"], p, made)
                if there[(who, n)]:
                    there[(who, n)] -= 1
                    others -= 1
                    continue
                show(m["cap"].shown(a["name"]), None, f"{fmt(n)} shares. {_on_file(have, who)}")
                paid = min(price, face) if price else Decimal(0)
                p.create("allotment", {"company_id": m["company_id"], "round_reference": g["nature"][:200], "shareholder_id": who, "share_class_id": cls, "number_of_shares": n, "allotment_date": g["date"],
                                       "face_value": str(face), "premium_per_share": str(premium), "issue_price": str(price), "face_value_amount": str(paid * n), "premium_amount": str(premium * n),
                                       "total_amount": str(price * n)})
                new += 1
            if new and others:
                p.problems.append(f"{others} other allotment(s) of this class are already recorded for {fmt_date(on)}. Settle which entries are right first.")
        kind = "decrease" if less else "increase"
        if (new or less) and not any(e["event_type"] == kind and e["event_date"] == on for e in have["events"]):
            code = REDUCES.get(g["kind"]) if less else _reason(g)
            reason = next((r["id"] for r in lookup(conn, "CAPITAL_DECREASE_REASON" if less else "CAPITAL_INCREASE_REASON") if r["code"] == code), None)
            what = f"{g['nature']}: {fmt(abs(g['shares']))} {g['cls']} shares"
            p.create("capital_event", {"company_id": m["company_id"], "financial_year": fy_of(on), "event_type": kind, "reason_id": reason, "event_date": g["date"], "details": what})
            p.show("Reduction of capital" if less else "Increase of capital", None, f"{what}; {fmt(g['cum'])} in issue afterwards")
            new += 1
    p.keys.add(f"event:{g['key']}")
    if not new and not blocked:                                                                      # everything is on record already
        p.steps, p.changes, p.warnings, p.problems = [], [], [], []
        return
    if listed > SHOWN:
        p.changes.append({"label": "And", "before": None, "after": f"{listed - SHOWN} more line(s) of this event"})
    if made:
        p.warnings.append(("A name is not among the company's shareholders and will be added by name only. If it is" if len(made) == 1 else f"{len(made)} names are not among the company's shareholders and will be added by name only. If one is")
                          + " another spelling, set “print as” under Share capital first.")


def _reason(g: dict) -> str:
    if g["kind"] == "conversion":
        return "CONV_PREF_DEB"
    return next((code for pattern, code in INCREASE if re.search(pattern, g["nature"], re.I)), "OTHER")


def _ipo(conn, engine, ctx, row_id: int, write: bool) -> dict:
    row = ipo.load(conn, engine, ctx, row_id, write=write)
    return {"row": row, "title": f"IPO due diligence {row['reference']}", "company_id": row["company_id"], "cap": capital_store.build(capital_store.files(conn, row), capital_store.decisions(conn, row)),
            "wait": "This engagement is archived." if row["is_archived"] else None}


def _ipo_proposals(conn, m) -> list[dict]:
    out = []
    for g in m["cap"].groups:
        if g["cls"] in CLASS and g["date"]:
            out.append({"key": f"event:{g['key']}", "kind": "ipo_event", "label": f"{fmt_date(date.fromisoformat(g['date']))}: {g['nature']}", "values": {"event": g["key"]},
                        "from": m["cap"]._where(g)})
    return out


NOTHING = {"fla": "The return has no figures yet that belong in the company's records. They are proposed here as soon as the return has them.",
           "ipo": "The document checklist changes nothing in the company's records. Upload a share history workbook under Share capital, and its allotments and transfers are proposed here."}
NOTES = {"ipo": "Present holdings are not changed: the history adds past allotments, transfers and changes of capital. Names are matched exactly, because a workbook gives no PAN or folio. Debentures have no register here.",
         "fla": "Amounts are compared with the company's records; only differences are listed."}

KINDS |= {"fla_figures": Kind("Year's figures", _none, fla_figures), "fla_overseas": Kind("Overseas company", _none, fla_overseas), "ipo_event": Kind("Share capital history", _none, ipo_event)}

LOAD = {"fla": _fla, "ipo": _ipo}
PROPOSE = {"fla": _fla_proposals, "ipo": _ipo_proposals}
