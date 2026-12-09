"""Reads the MCA "View Company / LLP Master Data" page (PDF, Word or text) into company fields and directors, for a
person to review before anything is saved. A Python port of parseMcaMasterData, cleanMcaDirectorName and
normaliseDesig in the client's app.js. A field the rules cannot read stays blank - it is never guessed.
"""
from __future__ import annotations

import re

from .drafting.fmt import format_if_monocase


def clean_director_name(raw: str) -> str:
    n = str(raw or "")
    n = re.sub(r"\b\d{1,2}[/\-]\d{1,2}[/\-]\d{2,4}\b", " ", n)
    n = re.sub(r"\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{4}\b", " ", n, flags=re.I)
    n = re.sub(r"\b\d{8}\w*", " ", n)
    n = re.sub(r"\b[A-Z]{5}\d{4}[A-Z]\b", " ", n)
    n = re.sub(r"\b(?:Promoter|Professional|Non-?professional|Executive|Non-?executive|Active|Compliance|Yes|No)\b", " ", n, flags=re.I)
    n = re.sub(r"\b(?:Date of Appointment|Date of Cessation|Beneficial Interest|Designation|DIN\s*/?\s*PAN|Sr\.?\s*No\.?|Name)\b", " ", n, flags=re.I)
    n = re.sub(r"\b(?:Chairperson\s*(?:&|and)\s*Managing\s+Director|Managing\s+Director|Whole-?time\s+Director|Independent\s+Director|"
               r"Nominee\s+Director|Additional\s+Director|Executive\s+Director|Designated\s+Partner|Company\s+Secretary|"
               r"Chief\s+Executive\s+Officer|Chief\s+Financial\s+Officer|Manager|Director|CEO|CFO|CS)\b", " ", n, flags=re.I)
    n = re.sub(r"[^A-Za-z.\s'&-]", " ", n)
    n = re.sub(r"(^|\s)[-–—]+(?=\s|$)", " ", n)
    n = re.sub(r"\s{2,}", " ", n)
    n = re.sub(r"^[\s.-]+|[\s.-]+$", "", n).strip()
    if len(n) >= 3:
        return n
    return re.sub(r"\s{2,}", " ", re.sub(r"[^A-Za-z.\s'&-]", " ", str(raw or ""))).strip()


def normalise_designation(s: str) -> str:
    t = str(s or "").strip()
    if re.search(r"chairperson|chairman", t, re.I) and re.search(r"managing", t, re.I):
        return "Chairperson & Managing Director"
    for rx, out in ((r"managing\s+director", "Managing Director"), (r"whole\s*-?\s*time", "Whole-time Director"),
                    (r"independent", "Independent Director"), (r"nominee", "Nominee Director"), (r"additional", "Additional Director"),
                    (r"designated\s+partner", "Designated Partner"), (r"chief\s+executive|(^|\b)ceo\b", "Chief Executive Officer"),
                    (r"chief\s+financial|(^|\b)cfo\b", "Chief Financial Officer"), (r"company\s+secretary|(^|\b)cs\b", "Company Secretary"),
                    (r"\bmanager\b", "Manager"), (r"director", "Director")):
        if re.search(rx, t, re.I):
            return out
    return t or "Director"


LABELS = [
    ("cin", r"\b(?:CIN|LLPIN)\b", 0), ("name", r"\bCompany Name|\bLLP Name|\bName of Company", re.I),
    ("roc", r"\bROC Name|\bROC Code", re.I), ("regNo", r"\bRegistration Number", re.I),
    ("incDate", r"\bDate of Incorporation", re.I), ("email", r"\bEmail Id|\bEmail", re.I),
    ("regd", r"\bRegistered Address|\bAddress of Registered Office", re.I), ("books", r"\bAddress at which the books", re.I),
    ("listed", r"\bListed in Stock Exchange", re.I), ("category", r"\bCategory of Company", re.I),
    ("subcategory", r"\bSubcategory of the Company", re.I), ("cls", r"\bClass of Company", re.I),
    ("activeStatus", r"\bACTIVE compliance", re.I), ("authCap", r"\bAuthorised Capital", re.I),
    ("paidCap", r"\bPaid up Capital", re.I), ("lastAgm", r"\bDate of last AGM", re.I),
    ("balanceSheet", r"\bDate of Balance Sheet", re.I), ("status", r"\bCompany Status", re.I),
    ("small", r"\bSmall Company", re.I), ("jurisdiction", r"\bJurisdiction", re.I),
    ("totalContribution", r"\bTotal Obligation of Contribution", re.I),
    ("dirHeader", r"\bDirector\s*/\s*Signatory Details|\bDesignated Partner\s*/\s*Signatory details|\bDirector/Signatory Details", re.I),
]
NAME_STOP = re.compile(r"^(?:Company|Name|CIN|LLPIN|Address|Email|Id|ROC|Code|Registration|Number|Director|Signatory|Details|Category|"
                       r"Subcategory|Class|Status|Capital|Authorised|Paid|Date|Incorporation|Jurisdiction|Balance|Sheet|AGM|Listed|"
                       r"Stock|Exchange|Obligation|Contribution|Books|Account|Small|Active|Compliance|Registered|Information)$", re.I)
OBF_EMAIL = r"[A-Za-z0-9._%+\-]+(?:\s*\[dot\]\s*[A-Za-z0-9._%+\-]+)*\s*\[at\]\s*[A-Za-z0-9.\-]+(?:\s*\[dot\]\s*[A-Za-z0-9.\-]+)+"
ID = r"(?:[A-Z*]{5}\d{4}[A-Z]|\d{8})"
DESIG_ALT = (r"Chairperson\s*(?:&|and)\s*Managing\s+Director|Additional Director|Managing Director|Whole-?time Director|Nominee Director|"
             r"Independent Director|Executive Director|Designated Partner|Chief Executive Officer|Chief Financial Officer|"
             r"Company Secretary|Manager|Director|CEO|CFO|CS")


def _num(s):
    m = re.search(r"\d+(?:\.\d+)?", re.sub(r"[,\s]", "", str(s)))
    return float(m[0]) if m else None


def parse(text: str) -> dict:
    t = re.sub(r"\s*\n\s*", " ", re.sub(r"[ \t]+", " ", str(text or "").replace(" ", " "))).strip()
    found = []
    for key, rx, flags in LABELS:
        m = re.search(rx, t, flags)
        if m:
            found.append({"key": key, "idx": m.start(), "end": m.end()})
    found.sort(key=lambda f: f["idx"])
    vals = {}
    for i, f in enumerate(found):
        nxt = found[i + 1] if i + 1 < len(found) else None
        vals[f["key"]] = t[f["end"]:(nxt["idx"] if nxt else f["end"] + 120)].strip()
    company: dict = {}
    if vals.get("cin"):
        m = re.search(r"[A-Z]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}|[A-Z]{3}-?\d{4}", vals["cin"], re.I)
        company["cin"] = (m[0] if m else vals["cin"].split()[0]).upper() if vals["cin"].split() else ""
    name_label = next((f for f in found if f["key"] == "name"), None)
    if name_label:
        i = found.index(name_label)
        prev = found[i - 1] if i > 0 else None
        nxt = found[i + 1] if i + 1 < len(found) else None
        start = prev["end"] if prev else max(0, name_label["idx"] - 120)
        w = re.sub(r"Company Name|LLP Name|Name of Company", " ", t[start:(nxt["idx"] if nxt else name_label["end"] + 120)], flags=re.I)
        toks = [x for x in w.split() if re.search(r"[A-Za-z]", x) and not re.search(r"\d", x) and not NAME_STOP.match(x)]
        cand = re.sub(r"\s{2,}", " ", " ".join(toks)).strip()
        if len(cand) >= 6 and re.search(r"(?:limited|llp)$", cand, re.I):
            company["name"] = cand
    if not company.get("name"):
        best = None
        for lm in re.finditer(r"\b(?:PRIVATE\s+|PUBLIC\s+)?LIMITED\b|\bLLP\b", t, re.I):
            end = lm.end()
            words = t[max(0, end - 220):end].split()
            got = []
            for wd in reversed(words):
                if NAME_STOP.match(wd) or re.search(r"\d", wd) or not re.search(r"[A-Za-z]", wd):
                    break
                got.insert(0, wd)
            cand = " ".join(got).strip()
            if len(cand) >= 6 and not re.fullmatch(r"(?:private\s+|public\s+)?limited", cand, re.I) and re.search(r"(?:limited|llp)$", cand, re.I):
                if best is None:
                    best = cand
                if name_label and end >= name_label["end"]:
                    best = cand
                    break
        if best:
            company["name"] = best
    if not company.get("name") and vals.get("name"):
        company["name"] = re.sub(r"\s{2,}", " ", vals["name"]).strip()
    clean = re.search(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}", t)
    if clean:
        company["email"] = clean[0]
    else:
        obf = re.search(OBF_EMAIL, t, re.I)
        em = re.sub(r"^[:\-]+", "", re.sub(r"\s+", "", re.sub(r"\[at\]", "@", re.sub(r"\[dot\]", ".", obf[0] if obf else vals.get("email", ""), flags=re.I), flags=re.I)))
        if "@" in em:
            company["email"] = em
    regd_label = next((f for f in found if f["key"] == "regd"), None)
    if regd_label:
        i = found.index(regd_label)
        prev = found[i - 1] if i > 0 else None
        nxt = found[i + 1] if i + 1 < len(found) else None
        w = t[(prev["end"] if prev else regd_label["end"]):(nxt["idx"] if nxt else regd_label["end"] + 220)]
        w = re.sub(r"\bRegistered Address|\bAddress of Registered Office", " ", w, flags=re.I)
        w = re.sub(r"\bEmail Id|\bEmail", " ", w, flags=re.I)
        w = re.sub(OBF_EMAIL, " ", w, flags=re.I)
        w = re.sub(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}", " ", w)
        w = re.sub(r"^[\s,:\-]+|[\s,]+$", "", re.sub(r"\s{2,}", " ", w)).strip()
        if w and not re.fullmatch(r"-?", w) and len(w) >= 4:
            company["registered_address"] = format_if_monocase(w)
    if vals.get("cls"):
        if re.search(r"private", vals["cls"], re.I):
            company["category"] = "Private"
        elif re.search(r"public", vals["cls"], re.I):
            company["category"] = "Public"
    if re.match(r"yes", vals.get("listed", ""), re.I):
        company["is_listed"] = True
    elif vals.get("listed"):
        company["is_listed"] = False
    if vals.get("authCap"):
        company["authorised_capital"] = _num(vals["authCap"])
    if vals.get("paidCap"):
        company["paid_up_capital"] = _num(vals["paidCap"])
    if vals.get("incDate"):
        dm = re.search(r"(\d{1,2})[/\-](\d{1,2})[/\-](\d{4})", vals["incDate"])
        if dm:
            company["date_of_incorporation"] = f"{dm[3]}-{int(dm[2]):02d}-{int(dm[1]):02d}"
    if vals.get("roc"):
        company["roc"] = re.sub(r"\s{2,}", " ", vals["roc"]).strip()[:60]

    directors: list[dict] = []
    dir_start = next((f for f in found if f["key"] == "dirHeader"), None)
    if dir_start:
        seg = t[dir_start["end"]:]
        if re.search(r"DIN\s*/?\s*PAN\s+(?:" + ID + r"\s+){1,}" + ID, seg, re.I):
            id_block = (re.search(r"DIN\s*/?\s*PAN\s+([\s\S]*?)(?=\bName\b|$)", seg, re.I) or [None, ""])[1]
            dins = re.findall(ID, id_block)
            region = (re.search(r"\bName\b([\s\S]*?)(?=\bCategory\b|\bDate of Appointment\b|\bCessation\b|\bSignatory\b|$)", seg, re.I) or [None, ""])[1]
            region = re.sub(r"\s{2,}", " ", re.sub(r"\bDesignation\b", " ", region, flags=re.I))
            seen, k = set(), 0
            for pm in re.finditer(r"([A-Z][A-Z.&'’\-]*(?:\s+[A-Z][A-Z.&'’\-]*){0,5}?)\s+(" + DESIG_ALT + r")\b", region):
                nm = clean_director_name(pm[1])
                key = nm.lower()
                if len(nm) < 3 or key in seen:
                    continue
                seen.add(key)
                idc = dins[k] if k < len(dins) else ""
                desig = normalise_designation(pm[2])
                directors.append({"name": nm, "din": idc if re.fullmatch(r"\d{8}", idc) else "",
                                  "pan": idc if re.fullmatch(r"[A-Z]{5}\d{4}[A-Z]", idc) else "", "designation": desig,
                                  "is_director": bool(re.fullmatch(r"\d{8}", idc)) or bool(re.search(r"director|designated partner", desig, re.I))})
                k += 1
            if directors:
                return {"company": company, "directors": directors}
        first = re.search(r"\d{1,3}\s+" + ID + r"\b", seg)
        if first and first.start() > 0:
            seg = seg[first.start():]
        rows = []
        for m in re.finditer(r"(\d{1,3})\s+(" + ID + r")\s+([\s\S]*?)(?=\s+\d{1,3}\s+" + ID + r"\b|\s*$)", seg, re.I):
            idc = m[2].upper()
            row_text = re.sub(r"\s{2,}", " ", m[3]).strip()
            if not row_text:
                continue
            dm = re.search(r"(?:" + DESIG_ALT + r")\b", row_text, re.I)
            desig = normalise_designation(dm[0] if dm else "Director")
            nm = clean_director_name(row_text)
            if len(nm) < 3 or re.search(r"ministry of corporate|signatory details", nm, re.I):
                continue
            is_din = bool(re.fullmatch(r"\d{8}", idc))
            rows.append({"name": nm, "din": idc if is_din else "", "pan": idc if re.fullmatch(r"[A-Z]{5}\d{4}[A-Z]", idc) else "",
                         "designation": desig, "is_director": is_din or bool(re.search(r"director", desig, re.I))})
        by_name: dict = {}
        for r in rows:
            key = re.sub(r"\s+", " ", r["name"].lower())
            cur = by_name.get(key)
            if not cur or (r["is_director"] and not cur["is_director"]) or (r["is_director"] and cur["is_director"] and r["din"] and not cur["din"]):
                by_name[key] = r
        directors = list(by_name.values())
    return {"company": company, "directors": directors}
