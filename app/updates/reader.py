"""Reads the details of a decision out of the text recorded under an agenda item: names, DIN, amounts, dates, an address.

Nothing is guessed. A detail that the text does not give is left out, and every detail found comes with the sentence it was read from, so
that a person can check it at a glance. No database and no network."""
from __future__ import annotations

import re
from datetime import date
from decimal import Decimal

from ..minutes_extract import _MONTHS, _month

I = re.I
MONTH = "(?:" + "|".join(f"{m[:3]}(?:{m[3:]})?" if len(m) > 3 else m for m in _MONTHS) + "|sept)"
DATE = rf"(?:\d{{1,2}}(?:st|nd|rd|th)?\s+(?:day of\s+)?{MONTH}\.?,?\s+\d{{4}}|{MONTH}\.?\s+\d{{1,2}}(?:st|nd|rd|th)?,?\s+\d{{4}}|\d{{1,2}}[./-]\d{{1,2}}[./-]\d{{4}}|\d{{4}}-\d{{2}}-\d{{2}})"
RUPEES = r"(?:rs\.?|re\.?|inr|₹|rupees)\s*"
NUMBER = r"\d[\d,]*(?:\.\d+)?"
UNIT = r"(?:\s*(crores?|cr|lakhs?|lacs?|million)\b)?"
SCALE = {"c": Decimal(10) ** 7, "l": Decimal(10) ** 5, "m": Decimal(10) ** 6}
TITLE = r"(?:Mr|Mrs|Ms|Dr|Shri|Smt|Sri|CA|CS|Prof)"
WORD = r"(?:[A-Z][A-Za-z'’\-]+|[A-Z]\.?)"
NAME = rf"{WORD}(?:\s+{WORD}){{0,4}}"
FROM = r"(?:with effect from|w\.?\s?e\.?\s?f\.?|effective(?: from| on)?|from the close of business hours (?:on|of)|on and from|commencing (?:on|from))"
NUMBERS = {w: n for n, w in enumerate("one two three four five six seven eight nine ten".split(), 1)}
NOT_A_NAME = re.compile(r"^(the|company|board|director|chair\w*|member\w*|committee|additional|independent|managing|whole|chartered|resolved|din|form)\b", I)


def day(text: str) -> str | None:
    """Any of the usual ways of writing a date -> 2026-10-12."""
    t = text.strip()
    try:
        if m := re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", t):
            return date(int(m[1]), int(m[2]), int(m[3])).isoformat()
        if m := re.fullmatch(r"(\d{1,2})[./-](\d{1,2})[./-](\d{4})", t):
            return date(int(m[3]), int(m[2]), int(m[1])).isoformat()
        if m := re.fullmatch(r"(\d{1,2})(?:st|nd|rd|th)?\s+(?:day of\s+)?([A-Za-z]+)\.?,?\s+(\d{4})", t, I):
            return date(int(m[3]), _month(m[2]) or 0, int(m[1])).isoformat()
        if m := re.fullmatch(r"([A-Za-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})", t, I):
            return date(int(m[3]), _month(m[1]) or 0, int(m[2])).isoformat()
    except ValueError:
        pass
    return None


def money(number: str, unit: str | None = None) -> str | None:
    n = Decimal(number.replace(",", "")) * (SCALE[unit[0].lower()] if unit else 1)
    return f"{n.normalize():f}" if n > 0 else None


def flat(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", re.sub(rf"\b{TITLE}\b\.?", " ", str(name or ""), flags=I).lower()).strip()


class Text:
    """The heading and what is recorded under it."""

    def __init__(self, heading: str, *body: str):
        self.heading = re.sub(r"\s+", " ", heading or "").strip()
        self.body = re.sub(r"[ \t]+", " ", "\n".join(b for b in body if b)).strip()
        self.all = f"{self.heading}\n{self.body}"

    def first(self, pattern: str, flags=I) -> re.Match | None:
        """In what was resolved first, in the heading only when it is not there."""
        return re.search(pattern, self.body, flags) or re.search(pattern, self.heading, flags)

    def sentence(self, m: re.Match) -> str:
        """The sentence the match stands in."""
        s, (a, b) = m.string, m.span()
        ends = [x.end() for x in re.finditer(r"(?<!\bRs)(?<!\bRe)(?<!\bMr)(?<!\bMs)(?<!\bDr)(?<!\bNo)(?<!\bM/s)(?<!Mrs)(?<!Smt)(?<!\b[A-Z])[.;]\s+(?=[“\"A-Z])|\n", s)]
        start = max((e for e in ends if e <= a), default=0)
        return re.sub(r"\s+", " ", s[start:min((e for e in ends if e >= b), default=len(s))]).strip()[:600]


class Found:
    """What was read for one change, and from where."""

    def __init__(self, text: Text, values: dict | None = None):
        self.text, self.values, self.quotes, self.unknown = text, {k: v for k, v in (values or {}).items() if v is not None}, [], []

    def put(self, name: str, value, m: re.Match | None) -> None:
        if value in (None, "", []):
            return
        self.values[name] = value
        if m is not None:
            q = self.text.sentence(m)
            if q and q not in self.quotes:
                self.quotes.append(q)

    def take(self, name: str, pattern: str, convert=lambda m: m[1], flags=I) -> re.Match | None:
        m = self.text.first(pattern, flags)
        if m:
            self.put(name, convert(m), m)
        return m


# ---- the parts the kinds share --------------------------------------------------------------------------------------
def _from(f: Found, name: str) -> None:
    f.take(name, rf"{FROM}\s+({DATE})", lambda m: day(m[1]))


def _named(t: Text) -> list[tuple[str, str | None, re.Match]]:
    """The people the text names, with a title or a DIN: (name, DIN, where)."""
    out: dict[str, tuple] = {}
    source = t.body if re.search(rf"\b{TITLE}\b\.?\s+[A-Z]|DIN", t.body) else t.heading
    for m in re.finditer(rf"(?:\b{TITLE}\b\.?\s+)({NAME})|({NAME})(?=\s*[(\[,]?\s*(?:holding\s+)?DIN\b)", source):
        name = m[1] or m[2]
        while NOT_A_NAME.match(name) and " " in name:
            name = name.split(" ", 1)[1]
        if NOT_A_NAME.match(name) or len(flat(name)) < 3:
            continue
        near = re.match(r"\s*,?\s*[(\[]?\s*(?:holding\s+)?(?:DIN|Director Identification Number)\b\s*(?:No\.?|Number)?\s*[:.\-–]*\s*(\d{8})\b", source[m.end():], I)
        old = out.get(flat(name))
        if not old or (near and not old[1]):
            out[flat(name)] = (name, near[1] if near else None, m)
    return list(out.values())


def _on_record(t: Text, people: list[tuple[str, str]]) -> tuple[list[tuple[str, re.Match]], list[str]]:
    """(people of the records that the text names, in the order it names them; names the records do not have)"""
    found = []
    source = t.body if any(_where(n, t.body) for _, n in people) else t.heading
    for i, name in people:
        m = _where(name, source)
        if m:
            found.append((i, m))
    known = [flat(n) for _, n in people]
    unknown = [n for n, _, _ in _named(t) if not any(_same(flat(n), k) for k in known)]
    return sorted(found, key=lambda x: x[1].start()), unknown


def _where(name: str, text: str) -> re.Match | None:
    words = [w for w in flat(name).split()]
    return re.search(r"\b" + r"[\s.]+".join(re.escape(w) + r"\.?" for w in words) + r"(?!\w)", text, I) if words else None


def _same(a: str, b: str) -> bool:
    return a == b or a.startswith(b + " ") or a.endswith(" " + b)


ROLES = [(r"chairman[\s-]*(?:cum|and|&)[\s-]*managing director", "CMD"), (r"chairman[\s-]*(?:cum|and|&)[\s-]*whole[\s-]*time director", "CWMD"), (r"managing director", "MD"),
         (r"whole[\s-]*time director|executive director(?<!non-executive director)", "WTD"), (r"additional director", "ADD_DIR"), (r"independent director", "IND_DIR"), (r"nominee director", "NOM_DIR"),
         (r"alternate director", "ALT_DIR"), (r"company secretary", "CS"), (r"chief financial officer|\bcfo\b", "CFO"), (r"chief executive officer|\bceo\b", "CEO"),
         (r"\bmanager\b", "MANAGER"), (r"(?<!managing )(?<!time )(?<!additional )(?<!independent )(?<!nominee )(?<!alternate )\bdirector\b(?! identification)", "DIRECTOR")]


def _designation(f: Found, after: str = r"\b(?:as|to|office of)\b") -> None:
    """The post named straight after "as": "appointed as an Additional Director (Independent)" is an independent director."""
    m = f.text.first(rf"{after}\s+(?:an?\s+|the\s+)?((?:[^.;\n]|\.(?=\S)){{0,90}})")
    for source in (m[1] if m else None, None if f.values.get("designation") else f.text.heading):
        if not source:
            continue
        hits = [(re.search(p, source, I), code) for p, code in ROLES]
        hits = sorted(((h.start(), code) for h, code in hits if h), key=lambda x: x[0])
        if hits:
            f.put("designation", hits[0][1], m if source != f.text.heading else None)
            return


# ---- one reader for each kind of change ---------------------------------------------------------------------------------
def _appointed(t: Text, values: dict, known: dict) -> list[Found]:
    out, people = [], _named(t)
    for name, din, m in people if len(people) == 1 or all(d for _, d, _ in people) else [p for p in people if p[1]] or people[:1]:
        f = Found(t, values)
        f.put("full_name", name, m)
        f.put("din", din, m)
        if len(people) == 1:
            f.take("pan", r"\b([A-Z]{5}\d{4}[A-Z])\b", flags=0)
            f.take("email", r"\b([\w.+-]+@[\w-]+(?:\.[\w-]+)+)\b")
        _designation(f, r"\bas\b")
        _from(f, "start_date")
        out.append(f)
    return out or [Found(t, values)]


def _in_office(t: Text, values: dict, known: dict, name_date: str, post: bool = False) -> list[Found]:
    """A change to people already on record."""
    people, unknown = _on_record(t, known["people"])
    out = []
    for i, m in people or [(None, None)]:
        f = Found(t, values)
        f.put("directorship_id", i, m)
        if post:
            _designation(f, r"\b(?:as|to)\b")
        _from(f, name_date)
        f.unknown = unknown if i is None else []
        out.append(f)
    return out


def _ceased(t: Text, values: dict, known: dict) -> list[Found]:
    out = _in_office(t, values, known, "end_date")[:1]
    for reason, pattern in (("Resigned", r"\bresign"), ("Death", r"\b(?:demise|death|passed away|deceased)\b"), ("Removed", r"\bremov"), ("Office vacated", r"\bvacat"), ("Term completed", r"(?:completion|expiry) of (?:his |her |the |their )?(?:term|tenure)"),
                            ("Retired", r"\bretire")):
        if "reason" not in out[0].values and (m := t.first(pattern)):
            out[0].put("reason", reason, m)
    return out


def _auditor(t: Text, values: dict, known: dict) -> list[Found]:
    f = Found(t, values)
    end = r"(?=\s*,?\s*\(|\s*,?\s*(?:a firm of\s+)?(?:Practi[sc]ing\s+|Chartered|Cost\s|Company Secretar)|\s*[,;]|\s+(?:be|is|are|was|were|as|having|to|for|bearing|having|with|who)\b|[”\".]?\s*(?:$|\n))"
    m = t.first(rf"\bM\s*/\s*s\b\.?\s*(.+?){end}") or t.first(rf"(?:appoint\w*(?: of)?)\s+(?:{TITLE}\.?\s+)?((?:{WORD}|&)(?:\s+(?:{WORD}|&)){{1,6}}){end}", 0)
    if m:
        f.put("name", re.sub(r"\s+", " ", m[1]).strip(" ,.") + ("." if re.search(r"\bCo$", m[1].strip(" ,.")) else ""), m)
    f.take("frn", r"(?:\bFRN\b|Firm(?:['’]s)?\s+Reg(?:istration|n|d)?\.?(?:\s+(?:No|Number))?)\s*(?:No\b\.?|Number)?\s*[:.\-–]*\s*([0-9]{3,6}\s?[A-Z]?(?:/[A-Z0-9]+)?)\b", lambda m: m[1].replace(" ", "").upper())
    f.take("pan", r"\b([A-Z]{5}\d{4}[A-Z])\b", flags=0)
    f.take("email", r"\b([\w.+-]+@[\w-]+(?:\.[\w-]+)+)\b")
    f.take("term_years", r"\b(?:(\d{1,2})|(one|two|three|four|five|six|seven|eight|nine|ten))\s*(?:\(\w+\)\s*)?(?:consecutive\s+|financial\s+)?years?\b(?!\s+ended)", lambda m: m[1] or str(NUMBERS[m[2].lower()]))
    y = r"(20\d\d)\s*[-–/]\s*(?:20)?\d\d"
    if m := t.first(rf"financial years?\s+(?:from\s+)?{y}\s+(?:to|till|until|up to)\s+(?:the financial year\s+)?{y}"):
        f.put("account_period_from", f"{m[1]}-04-01", m)
        f.put("account_period_to", f"{int(m[2]) + 1}-03-31", m)
    elif m := t.first(rf"for (?:the )?financial year\s+{y}"):
        f.put("account_period_from", f"{m[1]}-04-01", m)
        f.put("account_period_to", f"{int(m[1]) + 1}-03-31", m)
    return [f]


def _office(t: Text, values: dict, known: dict) -> list[Found]:
    f = Found(t, values)
    stop = r"(?=\s*,?\s+(?:with effect|w\.?\s?e\.?\s?f|effective|in terms of|pursuant|within the (?:local|same)|be and|and (?:that|the|to)\b|under)|\s*[”\"]|\.\s|\.?\s*$|\n)"
    best = None
    for m in re.finditer(rf"\b(?:to|at)\s+(?=[\"“]?[\dA-Z])[\"“]?(.+?){stop}", t.body, re.M):
        address = m[1].strip(" ,.“”\"")
        pin = re.search(r"\b\d{3}\s?\d{3}\b", address)
        if pin or address.count(",") >= 2:
            best = (address, m)                                                  # "from the old address to the new one": the last is the new one
    if best:
        address = best[0]
        if (old := re.search(r"^.*?\b\d{3}\s?\d{3}\b.*?\bto\s+(?=[\dA-Z])", address)) and re.search(r"\b\d{3}\s?\d{3}\b", address[old.end():]):
            address = address[old.end():]
        f.put("address", address, best[1])
    _from(f, "effective")
    return [f]


def _committee_name(text: str) -> re.Match | None:
    return re.search(r"\b((?:Audit|Nomination (?:and|&) Remuneration|Stakeholders?['’]?s? Relationship|Corporate Social Responsibility|CSR|Risk Management|Finance|Executive|Investment|Allotment|Share Transfer|Independent Directors?['’]?|"
                     r"Management|Borrowing|Banking|IPO|Internal Complaints|(?:[A-Z][a-z]+ ){1,3}?)\s*Committee)\b", text, 0) or re.search(r"\b((?:audit|nomination (?:and|&) remuneration|stakeholders?['’]?s? relationship|csr|risk management) committee)\b", text, I)


CHAIR = r"(?:Chair(?:man|person|woman)?)\b"


def _chair(t: str, people: list[tuple[str, re.Match]]) -> str | None:
    """Who the text calls the chairperson: "X as Chairperson", "X - Chairman", "X (Chairperson)", "chaired by X", "Chairperson: X"."""
    for n, (i, m) in enumerate(people):
        upto = people[n + 1][1].start() if n + 1 < len(people) else len(t)
        after = t[m.end():min(upto, m.end() + 90)]
        if re.match(rf"\s*(?:\(\s*DIN[^)]*\))?\s*(?:,|[-–:(]|as|is|be|shall be|will be|the|an?|independent director|director|non-executive|\s)*\s*{CHAIR}", after, I):
            return i
        if re.search(rf"(?:chaired by|chairmanship of|chairpersonship of|headed by|{CHAIR}\s*[:\-–])\s*(?:{TITLE}\.?\s*)?$", t[:m.start()], I):
            return i
    return None


def _committee(t: Text, values: dict, known: dict) -> list[Found]:
    f = Found(t, values)
    m = _committee_name(t.body) or _committee_name(t.heading)
    if m and not values.get("name"):
        f.put("name", re.sub(r"^(?:The|An?|To|Constitute|Constitution|Of)\s+", "", m[1]).strip(), m)
    _from(f, "constituted_on")
    people, unknown = _on_record(t, known["people"])
    chair = _chair(people[0][1].string, people) if people else None
    if people:
        f.put("chairperson_id", chair, people[0][1])
        f.put("members", [i for i, _ in people if i != chair], people[0][1])
        for i, m in people:
            f.put("members", f.values.get("members"), m)
    f.unknown = unknown
    f.take("meeting_frequency", r"\b(?:shall |will |to )?meet\s+((?:at least\s+)?(?:once|twice|\w+ times|every)\s+(?:in |a |an |each |every )?[^.;,\n]{3,40})")
    return [f]


def _which_committee(t: Text, committees: list[tuple[str, str]]) -> tuple[str | None, re.Match | None]:
    for i, name in sorted(committees, key=lambda c: -len(c[1])):
        if m := _where(name, t.body) or _where(name, t.heading):
            return i, m
    return None, None


def _joined(t: Text, values: dict, known: dict) -> list[Found]:
    people, unknown = _on_record(t, known["people"])
    joins = [(i, m) for i, m in people if not re.search(r"in place of|in the place of|ceas\w+ of|resignation of|outgoing", m.string[max(0, m.start() - 45):m.start()], I)]
    chair, out = _chair(joins[0][1].string, joins) if joins else None, []
    committee, where = _which_committee(t, known["committees"])
    for i, m in joins or [(None, None)]:
        f = Found(t, values)
        f.put("committee_id", committee, where)
        f.put("directorship_id", i, m)
        if i and i == chair:
            f.put("is_chairperson", True, m)
        _from(f, "start_date")
        f.unknown = unknown if i is None else []
        out.append(f)
    return out


def _left(t: Text, values: dict, known: dict) -> list[Found]:
    f = Found(t, values)
    _, where = _which_committee(t, known["committees"])
    hits = [(i, _where(name, t.all)) for i, name, c in known["members"] if (where is None or flat(c) == flat(where[0])) and _where(name, t.all)]
    if len(hits) == 1:
        f.put("member_id", *hits[0])
    _from(f, "end_date")
    return [f]


def _capital(t: Text, values: dict, known: dict) -> list[Found]:
    """"... to Rs. 3,00,00,000 divided into 30,00,000 equity shares of Rs. 10 each": the last number given for a class is the new one."""
    out, hits = [], {}
    pattern = rf"({NUMBER})(?:\s*\([^)]*\))?\s+(equity|preference)\s+shares?(?:\s+of\s+(?:(?:the\s+)?(?:face|nominal|par)\s+value\s+(?:of\s+)?)?{RUPEES}({NUMBER}))?"
    source = t.body if re.search(pattern, t.body, I) else t.heading
    for m in re.finditer(pattern, source, I):
        hits[(m[2].lower(), money(m[3]) if m[3] else None)] = m
    for (kind, face), m in hits.items():
        fits = [c for c in known["classes"] if c["code"].lower() == kind and (face is None or c["face"] == Decimal(face))]
        f = Found(t, values)
        if len(fits) != 1:
            fits = [c for c in fits if c["used"]] if len([c for c in fits if c["used"]]) == 1 else []
        if fits:
            f.put("share_class_id", fits[0]["id"], m)
        f.put("authorised_shares", m[1].replace(",", ""), m)
        out.append(f)
    if not out:
        f, equity = Found(t, values), [c for c in known["classes"]]
        m = t.first(rf"\bto\s+{RUPEES}({NUMBER}){UNIT}")
        if m and len(equity) == 1 and equity[0]["face"]:                          # one class of shares only: the amount gives the number
            n = Decimal(money(m[1], m[2])) / equity[0]["face"]
            if n == int(n):
                f.put("share_class_id", equity[0]["id"], m)
                f.put("authorised_shares", str(int(n)), m)
        out = [f]
    for f in out:
        _from(f, "effective")
    return out


def _dividend(t: Text, values: dict, known: dict) -> list[Found]:
    f = Found(t, values)
    f.take("dividend_type", r"\b(interim|final)\s+dividend", lambda m: m[1].upper())
    f.take("financial_year", r"(?:financial year|F\.?\s?Y\.?)\s*(?:ended\s+|ending\s+)?(20\d\d)\s*[-–/]\s*(?:20)?(\d\d)\b", lambda m: f"{m[1]}-{m[2]}")
    if "financial_year" not in f.values:
        f.take("financial_year", rf"year\s+end(?:ed|ing)\s+(?:on\s+)?({DATE})", lambda m: (lambda d: f"{int(d[:4]) - 1}-{d[2:4]}" if d and d[5:] == "03-31" else None)(day(m[1])))
    f.take("rate_per_share", rf"{RUPEES}({NUMBER})\s*(?:/-)?\s*(?:\([^)]*\)\s*)?(?:per|for each|for every|on each|on every|an?)\s+(?:fully\s+paid[\s-]*up\s+|paid[\s-]*up\s+)?(?:equity\s+|preference\s+|ordinary\s+)?share", lambda m: money(m[1]))
    f.take("amount", rf"(?:amount(?:ing|s)? to|aggregat\w+(?: to| of)?|total(?:l?ing)?(?: (?:pay\s?out|outgo|amount))?(?: to| of)?|absorbing|sum of)\s+{RUPEES}({NUMBER}){UNIT}", lambda m: money(m[1], m[2]))
    f.take("record_date", rf"record date[^.;\n]{{0,60}}?({DATE})|({DATE})(?:(?!{DATE})[^.;\n]){{0,30}}as the record date", lambda m: day(m[1] or m[2]))
    return [f]


def _borrowing(t: Text, values: dict, known: dict) -> list[Found]:
    f = Found(t, values)
    f.take("amount", rf"(?:loan|borrow\w*|facility|credit|avail\w*|deposits?)[^.;\n]{{0,80}}?{RUPEES}({NUMBER}){UNIT}", lambda m: money(m[1], m[2]))
    if "amount" not in f.values:
        f.take("amount", rf"{RUPEES}({NUMBER}){UNIT}[^.;\n]{{0,60}}(?:loan|facility|borrowing)", lambda m: money(m[1], m[2]))
    if m := t.first(r"\bunsecured\b"):
        f.put("borrowing_type", "Unsecured loans", m)
    elif m := t.first(r"\bsecured\b|hypothecat|mortgag|against the security|charge (?:on|over)|pledge"):
        f.put("borrowing_type", "Secured loans (excluding deposits)", m)
    elif m := t.first(r"\b(?:public|inter[\s-]*corporate)?\s*deposits?\b"):
        f.put("borrowing_type", "Deposits", m)
    return [f]


READERS = {"director_appointed": _appointed, "director_ceased": _ceased, "designation_changed": lambda t, v, k: _in_office(t, v, k, "start_date", True)[:1], "auditor_appointed": _auditor,
           "registered_office": _office, "committee_formed": _committee, "committee_joined": _joined, "committee_left": _left, "authorised_capital": _capital, "dividend": _dividend, "borrowing": _borrowing}


def read(kind: str, text: Text, values: dict, known: dict) -> list[Found]:
    """One entry for each change of this kind that the text describes; at least one, however little it says."""
    if kind not in READERS:
        return [Found(text, values)]
    return READERS[kind](text, values, known)
