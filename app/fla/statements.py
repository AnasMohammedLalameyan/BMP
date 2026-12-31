"""Reading a company's financial statements (Excel): which sheets are the balance sheet, the profit and loss account and the notes, which
columns are which year, the unit, and the line behind each item of the return.

Ported from the client's own dashboard (classifySheets, findPeriodColumns, FIN_RULES and the note readers); tests/fla/test_fla_statements.py
compares the two on the same sheets. Where this deliberately differs:
  * columns are matched to the return's own years: last year's accounts fill the previous-year column, not the current one;
  * nothing that was not found is put down as nil, and a guess is offered but not ticked;
  * a line called "Loss" with plain figures is a loss; costs shown in brackets are costs;
  * an overseas company's accounts are converted to full units when they are in thousands or millions, and its profit and loss balance is the
    accumulated one, not the year's profit;
  * a statement with one year only, and one with two sets of columns (standalone and consolidated), are pointed out.
Nothing here touches the database. Amounts are Decimal, as written in the file."""
from __future__ import annotations

import io
import re
from datetime import date, datetime
from decimal import Decimal

from ..errors import bad_request
from ..ipo.capital import check_zip

TYPES = (".xlsx", ".xlsm")
MAX_ROWS, MAX_COLS, MAX_LINES = 8000, 60, 600
KINDS = {"bs": "Balance sheet", "pl": "Profit and loss account", "notes": "Notes"}
# what one unit is worth in rupees (or in the overseas company's currency)
UNITS = {"units": ("In full", Decimal(1)), "thousands": ("Thousands", Decimal(1000)), "lakh": ("Lakh", Decimal(100000)), "million": ("Million", Decimal(1000000)), "crore": ("Crore", Decimal(10000000))}
I = re.I


# ---- cells ---------------------------------------------------------------------------------------------------------
def squash(v) -> str:
    return " ".join(v.split()) if isinstance(v, str) else ""


def num(v) -> Decimal | None:
    """1234.5, "1,23,456.78", "(769.75)"; None for text, dates, "-" and blanks."""
    if isinstance(v, (bool, date)) or v is None:
        return None
    if isinstance(v, (int, float)):
        d = Decimal(repr(v))
        return round(d, 6) if d.is_finite() else None
    if isinstance(v, Decimal):
        return v
    s = re.sub(r"[,\s₹]", "", str(v)).replace("−", "-")
    m = re.fullmatch(r"\((.+)\)", s)
    s = m[1] if m else s
    if not re.fullmatch(r"[-+]?(\d+\.?\d*|\.\d+)", s):
        return None
    return -Decimal(s) if m else Decimal(s)


def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def bare(s: str) -> str:
    """Without its number: "(a) Share capital", "X. Profit before tax", "- Exports"."""
    s = re.sub(r"^\s*[-–—•·*]\s*", "", s)
    return re.sub(r"^\s*(\([a-z0-9]{1,4}\)|[a-z]\)|[ivxlcdm]{1,6}[.)]|\d{1,2}[.)])\s+", "", s, flags=I).strip()


def is_loss(line: dict) -> bool:
    """"Loss for the year 500": the figures are losses, unless one of them has a minus sign, when the signs mean what they say."""
    return bool(re.match(r"\(?(net )?loss\b(?!.*profit)", bare(line["label"]), I)) and not any(v and v.startswith("-") for v in (line["cur"], line["prev"]))


def _marker(s: str) -> bool:
    return bool(re.fullmatch(r"\(?[a-z0-9]{1,4}\)?[.)]?", s, I))


def ref(sheet: str, r: int, c: int) -> str:
    from openpyxl.utils import get_column_letter
    return f"{get_column_letter(c + 1)}{r + 1}"


def words(row: list, upto: int = 6) -> str:
    return " ".join(filter(None, (squash(v) for v in row[:upto])))


def first_text(row: list, upto: int = 6) -> tuple[int, str]:
    return next(((c, squash(v)) for c, v in enumerate(row[:upto]) if squash(v)), (-1, ""))


def longest_text(row: list, upto: int = 6) -> tuple[int, str]:
    return max(((c, squash(v)) for c, v in enumerate(row[:upto])), key=lambda x: len(x[1]), default=(-1, ""))


def _flat(rows: list, n: int) -> str:
    return " ".join(squash(v).lower() for r in rows[:n] for v in r[:26] if isinstance(v, str))


# ---- the workbook ----------------------------------------------------------------------------------------------------
def open_book(raw: bytes) -> dict[str, list[list]]:
    """{sheet: rows}, starting at A1. Hidden sheets are left out."""
    from openpyxl import load_workbook
    try:
        check_zip(raw)
        wb = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
    except Exception:                                                                # noqa: BLE001
        raise bad_request("This Excel file could not be opened. If it has a password, remove it; if it is an older file, save it as .xlsx.", {"file": "Could not be opened"})
    out = {}
    try:
        for ws in wb.worksheets:
            if ws.sheet_state != "visible":
                continue
            ws.reset_dimensions()                                                    # some files claim a million rows
            rows = [list(r) for r in ws.iter_rows(max_row=MAX_ROWS, max_col=MAX_COLS, values_only=True)]
            while rows and all(v is None for v in rows[-1]):
                rows.pop()
            if rows:
                out[ws.title] = rows
    except Exception:                                                                # noqa: BLE001
        raise bad_request("This Excel file could not be read. Open it in Excel, save it again and retry.", {"file": "Could not be read"})
    finally:
        wb.close()
    if not out:
        raise bad_request("This workbook is empty.", {"file": "Empty"})
    return out


_JUNK = re.compile(r"comment|bridge|\bold\b|raw|trial|\btb\b|grouping|pivot|carve\s*-?out|entries|entry|original|reversal|duplicate|change log|movement|control|reference|working|sheet\d+$|rollup|roll up|w\d+|bal\s*sheet\s*mapping")
_NAMES = {"bs": [(10, r"^(bs|balance sheet)$"), (7, r"balance\s*sheet|statement of assets and liabilities"), (6, r"(^|[^a-z0-9])bs([^a-z0-9]|$)")],
          "pl": [(10, r"^(pl|p\s*&\s*l|sopl|is|soci|soi|profit (and|&) loss|income statement)$"), (7, r"statement of profit|profit (and|&) loss|income statement|statement of (comprehensive income|operations)|p\s*&\s*l"),
                 (6, r"(^|[^a-z0-9])(pl|p&l|sopl)([^a-z0-9]|$)")]}
_LOOKS = {"bs": r"equity and liabilities|total assets|share capital|total equity|liabilities (and|&) equit|total for (assets|equit|liabilit)",
          "pl": r"revenue from operations|total (income|expenses)|profit before|gross profit|cost of (revenue|sales|goods sold)|comprehensive (income|loss)|(profit|loss) from operations|income statement|operating (income|profit)|net profit"}


def classify(book: dict[str, list[list]]) -> dict[str, str]:
    """{sheet: "bs" | "pl" | "notes"}: at most one balance sheet and one profit and loss account, checked by what they hold."""
    kinds, scores = {}, {"bs": [], "pl": []}
    for n, title in enumerate(book):
        name = title.lower().replace("&amp;", "&").strip()
        junk, note = bool(_JUNK.search(name)), bool(re.search(r"note|ntfs|nts|schedul", name))
        if not junk:
            for kind, rules in _NAMES.items():
                score = next((s for s, p in rules if re.search(p, name) and not (s == 6 and note)), 0)
                if score:
                    scores[kind].append((-score, n, title))
            if re.search(r"^(notes?|nts|ntfs|schedule|annex)|notes? to", name):
                kinds[title] = "notes"
        if re.search(r"cash\s*flow|socf", name):
            kinds[title] = "cf"
    for kind, found in scores.items():
        found.sort()
        best = next((t for _, _, t in found if re.search(_LOOKS[kind], _flat(book[t], 400))), None) or next((t for s, _, t in found if s == -10), None)
        if best:
            kinds[best] = kind
    for title, rows in book.items():
        if title in kinds or re.search(r"trial|grouping|audit|entries|pivot|comment|adjustment|casting|(^|[^a-z0-9])(tb|gl|ledger)([^a-z0-9]|$)", title.lower()):
            continue
        t, has = _flat(rows, 400), set(kinds.values())
        if "bs" not in has and ("equity and liabilities" in t and re.search(r"total assets|non-?current assets", t) or "balance sheet" in t and re.search(r"capital account|current liabilities", t) and re.search(r"fixed assets|current assets", t)):
            kinds[title] = "bs"
        elif "pl" not in has and ("revenue from operations" in t and re.search(r"total expenses|profit before", t) or re.search(r"profit\s*&?\s*loss a/c|trading (and|&) profit", t)):
            kinds[title] = "pl"
    for title, rows in book.items():
        if title not in kinds and not _JUNK.search(title.lower()):
            t = _flat(rows, 8)
            if re.search(r"notes?\s+to\b[^.]*\b(financial statements?|accounts?)\b|notes?\s+forming part\b", t):
                kinds[title] = "notes"
    return {t: k for t, k in kinds.items() if k in KINDS}


# ---- unit --------------------------------------------------------------------------------------------------------------
_IN = r"(?:\bin|₹|\brs\.?|\binr|\brupees|\b(?:usd|us\$|sgd|s\$|gbp|eur|aed|jpy|aud|cad|hkd|chf|cny)|[$£€])\s*\(?(?:in\s*)?(?:indian\s*rupees|inr|rs\.?|₹|usd|us\$|sgd|s\$|gbp|eur|aed|[$£€])?\s*(?:in\s*)?"


def unit_of(rows: list[list]) -> str | None:
    """The unit the sheet says it is in, unless its figures are plainly in full."""
    t, unit = _flat(rows, 25), None
    for name, p in (("crore", r"(crores?|cr)\b"), ("million", r"(millions?|mn)\b"), ("lakh", r"(lakhs?|lacs?)\b"), ("thousands", r"thousands?\b")):
        if re.search(_IN + p, t):
            unit = name
            break
    if unit is None and re.search(r"['’`]\s?000", t):
        unit = "thousands"
    if unit is None and re.search(r"(amount|amounts|figures|rs\.?|₹)\s*(in|are in)?\s*(₹|rs\.?|rupees|inr)\s*(?!\s*(lakhs?|lacs?|crores?|millions?|thousands?))([),.]|$|\s)", t):
        unit = "units"
    if unit in ("crore", "million", "lakh"):
        big = [abs(v) >= 10 ** 7 for r in rows[:250] for v in r[:26] if isinstance(v, (int, float)) and not isinstance(v, bool) and abs(v) >= 1000][:400]
        if len(big) >= 4 and sum(big) / len(big) > 0.5:
            unit = "units"
    return unit


# ---- years ---------------------------------------------------------------------------------------------------------------
_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]


def period(v) -> tuple[int, int | None] | None:
    """(year, month) a heading stands for: "31 March 2025", "31.03.2025", "2024-25", a date, 2025."""
    if isinstance(v, (date, datetime)):
        return (v.year, v.month) if 2000 <= v.year <= 2099 else None
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float)):
        return (int(v), None) if v == int(v) and 2000 <= v <= 2099 else None
    s = str(v).lower()
    if m := re.search(r"\b(20\d\d)-(\d\d)-(\d\d)\b", s):
        return int(m[1]), int(m[2])
    if m := re.search(r"(20\d\d)\s*[-–/]\s*(\d{4}|\d{2})\b", s):
        if (int(m[1]) + 1) % 100 == int(m[2]) % 100:
            return int(m[1]) + 1, 3
    if m := re.search(r"\b\d{1,2}[./-](\d{1,2})[./-](20\d\d)\b", s):
        return int(m[2]), int(m[1])
    if m := re.search(r"\b\d{1,2}[./-](\d{1,2})[./-](\d\d)\b", s):
        return 2000 + int(m[2]), int(m[1])
    month = next((n for n, w in enumerate(_MONTHS, 1) if re.search(rf"\b{w}", s)), None)
    if m := re.search(r"\b(20\d\d)\b", s):
        return int(m[1]), month
    if month and (m := re.search(rf"\b{_MONTHS[month - 1]}[a-z]*[\s'’.,-]+(\d\d)\b", s)):
        return 2000 + int(m[1]), month                                               # "Mar-25"
    return None


def columns(rows: list[list], overseas: bool = False) -> dict:
    """{"years": {year: column}, "single": column | None, "twice": bool, "heads": {year: heading}}. An overseas year ending after March counts for the
    next 31 March, the date it is reported at."""
    best = None
    for r, row in enumerate(rows[:16]):
        found = []
        for c, v in enumerate(row):
            p = period(v)
            if p and not (isinstance(v, str) and len(v) > 60):
                y, m = p
                found.append((c, y + 1 if overseas and m and m > 3 else y, m, v))
        if not found:
            continue
        n = len({y for _, y, _, _ in found})
        if n == 1:                                                                   # one year only: a heading over figures, not a title
            under = lambda c: sum(num(x[c]) is not None for x in rows[r + 1:r + 60] if c < len(x))                                      # noqa: E731
            found = [f for f in found if f[0] > 0 and under(f[0]) >= 2]
            if not found:
                continue
        if best is None or n > best[0]:
            best = (n, found)
    if best is None:
        return {"years": {}, "single": _single(rows), "twice": False, "heads": {}}
    found = best[1]
    good = lambda f: (0 if f[2] in ((3, None) if not overseas else (f[2],)) else 1, f[0])                                               # noqa: E731
    years = sorted({f[1] for f in found}, reverse=True)
    cols = {years[0]: min((f for f in found if f[1] == years[0]), key=good)}
    for y in years[1:]:                                                              # from the same set of columns as the latest year
        cols[y] = min((f for f in found if f[1] == y), key=lambda f: (good(f)[0], abs(f[0] - cols[years[0]][0])))
    same = [f for f in found if f[1] == years[0] and f[2] == cols[years[0]][2]]
    return {"years": {y: f[0] for y, f in cols.items()}, "single": None, "twice": len(same) > 1,
            "heads": {y: f"{f[3]:%d %b %Y}" if isinstance(f[3], date) else squash(str(f[3])) for y, f in cols.items()}}


def _single(rows: list[list]) -> int | None:
    """The one amount column of a statement exported without dates."""
    for row in rows[:16]:
        amount = label = None
        for c, v in enumerate(row[:30]):
            s = squash(v)
            if not s or re.search(r"(account|ledger|gl|a/c)\s*code|^code\b", s, I):
                continue
            if label is None and re.search(r"account|particular|description|ledger|head|narration|name", s, I):
                label = c
            if amount is None and not re.search(r"^total\s+(for|of)\b", s, I) and re.search(r"^(total|amount|balance|closing(\s*balance)?|value|net|debit|credit|inr|rs\.?|₹)(\b|$)", s, I):
                amount = c
        if amount is not None and label is not None and amount != label:
            return amount
    return None


_CAPITAL = re.compile(r"share capital|capital account|paid.?up|^equit|shareholders?.?\s*fund|preference share|other equity|securities premium|share premium", I)


def _fill_groups(rows: list[list], col: int) -> set[int]:
    """Accounting exports leave a group and its "Total for" line at nil when their formulas were not worked out: add up the lines under them.
    Capital groups are left alone, as they mix share premium with capital. Answers with the rows filled in."""
    depth, value, label = [], [], []
    for row in rows:
        t = next((v for v in row[:4] if isinstance(v, str) and v.strip()), None)
        depth.append(-1 if t is None else len(t) - len(t.lstrip()))
        label.append((t or "").strip())
        value.append(num(row[col]) if col < len(row) else None)
    made = set()
    for i, d in enumerate(depth):
        if d < 0 or value[i] or _CAPITAL.search(label[i]):
            continue
        j = i + 1
        while j < len(rows) and (depth[j] < 0 or depth[j] > d):
            j += 1
        leaves = [v for v in value[i + 1:j] if v]
        if not leaves and re.search(r"^total\s+(for|of)\b", label[i], I):
            k = i - 1
            while k >= 0 and (depth[k] < 0 or depth[k] > d):
                k -= 1
            leaves = [v for v in value[k + 1:i] if v]
        if leaves:
            rows[i].extend([None] * (col + 1 - len(rows[i])))
            rows[i][col] = sum(leaves, Decimal(0))
            made.add(i)
    return made


# ---- which line is which -----------------------------------------------------------------------------------------------------
def _p(*patterns: str) -> list[re.Pattern]:
    return [re.compile(p, I) for p in patterns]


RULES = [                                                                # item, where to look (best place first), what the line is called, what it must not say
    ("1.1a", ("bs", "notes"), _p(r"^equity share capital\b", r"^issued,?\s*subscribed.*paid.?up", r"^issued (and|&)? ?(fully )?paid.?up", r"^paid.?up (equity )?(share )?capital", r"^called.?up (and|&)? ?paid.?up",
                                 r"^ordinary share capital\b", r"^equity shares? of (rs|₹|inr)", r"^share capital\b"), None),
    ("1.2", ("bs", "notes"), _p(r"^non-?participating preference share", r"^(cumulative |optionally |non-?)?(redeemable )?preference share capital", r"redeemable preference share",
                                r"^\d[\d,.]* .*(non-?participating|redeemable|cumulative) preference shares? of"), None),
    ("4.1", ("bs",), _p(r"^other equity\b", r"^reserves? (and|&|,) ?surplus", r"^total (other equity|reserves)", r"^reserves? (and|&) ?other surplus"), None),
    ("3.1", ("pl",), _p(r"^(net )?profit\s*(/?\s*\(?loss\)?)?\s*before (income )?tax", r"^\(?loss\)?\s*before (income )?tax", r"^(profit|earnings)\s*(/?\s*\(?loss\)?)?\s*before (income )?tax",
                        r"before (income )?tax(ation)?\s*(expense)?\s*(\(pbt\))?\s*$"), None),
    ("3.2", ("pl",), _p(r"^(net )?profit\s*(/?\s*\(?loss\)?)?\s*(for the (year|period)|after tax)", r"^\(?loss\)?\s*(for the (year|period)|after tax)", r"^(net )?(profit|earnings)\s*(/?\s*\(?loss\)?)?\s*after (income )?tax",
                        r"^profit\s*(/?\s*\(?loss\)?)?\s*(from|for) (the )?(continuing operations|year|period)"), None),
    ("3.3", ("pl", "notes", "bs"), _p(r"^dividends? (paid|declared|distributed)", r"^(interim|final|proposed) dividend", r"dividend on equity shares", r"^equity dividend\b"), None),
    ("3.4", ("pl", "notes"), _p(r"^tax on dividend", r"dividend distribution tax", r"^dividend tax", r"^(ddt|tax on (proposed |equity )?dividend)"), None),
    ("6.1", ("notes", "pl"), _p(r"^(number|no\.?) of employees", r"employees on payroll", r"^head\s*count", r"number of persons employed", r"^(number|no\.?) of persons on (the )?payroll"), None),
    ("revenue", ("pl",), _p(r"^revenue from operations", r"^total (revenue|income) from operations", r"^(net )?income from operations", r"^operating (revenue|income)\b", r"^revenue\s*(\(net\))?\s*$", r"^revenue,?\s*net\b",
                            r"^sale of (products|services|goods)\b", r"^(net |gross )?sales\b(?!.*(cost|expense|marketing|distribution|promotion|commission|incentive|return|discount))", r"^sales accounts?\b", r"^total sales\b",
                            r"^(gross )?turnover\b", r"^total turnover\b"), None),
    ("exports", ("pl", "notes"), _p(r"^export(s)?\b", r"export (sales|turnover|revenue|of (goods|services|products))", r"revenue from export", r"^f\.?o\.?b\.? value of (goods )?export", r"earnings? in foreign (currency|exchange)",
                                    r"foreign exchange earnings", r"revenue.*\b(outside india|overseas|foreign countr)"), None),
    ("income", ("pl",), _p(r"^total income\b", r"^total revenue\b"), None),
    ("expenses", ("pl",), _p(r"^total expenses\b", r"^total expenditure\b", r"^total (operating )?(expenses|cost)", r"^purchase accounts?\b"), None),
    ("depreciation", ("pl",), _p(r"^depreciation,? (and|&)? ?amorti[sz]ation", r"^depreciation (expense|charge)", r"^depreciation,? ?amorti[sz]ation (and|&) impairment", r"^depreciation\b", r"depreciation (and|&) amorti[sz]ation expense"),
     re.compile(r"\bbefore\b", I)),
    ("imports", ("notes", "pl"), _p(r"total.*(cif|imports)", r"(cif )?value of imports", r"^imports?\b", r"import of (goods|services|raw)", r"expenditure in foreign (currency|exchange)", r"foreign (currency|exchange) (outgo|expenditure)"), None),
    ("additions", ("notes",), _p(r"additions.*(tangible|intangible|fixed assets|property, plant)", r"^additions during the (year|period)"), None),
]
GUESSES = {                                                              # tried when no rule matched: must say, must not say, words that count
    "1.1a": (r"share capital|paid.?up capital|equity shares? of (rs|₹|inr|\d)|ordinary shares?\b", r"reserve|surplus|premium|preference|total equity|other equity|forfeit|deposit", "equity share capital paid ordinary subscribed issued called"),
    "1.2": (r"preference share (capital|\d|of)", r"equity|ordinary|reserve|surplus|dividend|tax|premium", "preference share capital redeemable cumulative"),
    "4.1": (r"reserves?\b|other equity|surplus in the statement|retained earnings", r"share capital|revaluation reserve|^total equity\b|premium account only", "reserves surplus other equity retained general"),
    "3.1": (r"before (income )?tax(ation)?\b", r"after tax|deferred tax|current tax|before interest|before exceptional", "profit loss before tax earnings"),
    "3.2": (r"after (income )?tax\b|for the (year|period)\b|continuing operations", r"before tax|other comprehensive|total comprehensive|per share", "profit loss after tax year period earnings"),
    "3.3": (r"dividend", r"tax on|distribution tax|ddt|receivable|income from|proposed but|received", "dividend paid interim final proposed equity"),
    "revenue": (r"revenue from operations|^turnover|sale of (products|services|goods)|income from operations|operating (revenue|income)", r"other income|deferred|export|^total income\b|interest income", "revenue operations sale sales turnover operating income"),
    "exports": (r"export|earnings in foreign|foreign exchange earnings|fob value", r"import", "export exports foreign earnings overseas fob"),
    "expenses": (r"total (expenses|expenditure|cost)", r"finance cost|^other expenses\b|revenue|income", "total expenses expenditure cost"),
    "depreciation": (r"depreciation|amortis|amortiz", r"accumulated depreciation|\bbefore\b", "depreciation amortisation amortization impairment"),
    "imports": (r"value of imports|\bcif\b|import of|expenditure in foreign", r"export", "imports import cif foreign expenditure"),
    "6.1": (r"employees|persons employed|head\s*count|on (the )?payroll", r"cost|benefit|expense|remuneration|welfare", "employees payroll headcount persons employed"),
}
COSTS = {"3.3", "3.4", "expenses", "depreciation", "imports", "additions"}                 # a bracket here is how a cost is shown, not a minus
_NOTE_ROWS = 3000


class Statements:
    """One workbook read for one return: `lines` (every figure that can be used, with its cells), `picks` {item: [line ids]}, `unsure` items, `notes`."""

    def __init__(self, raw: bytes, year_end: int, overseas: bool = False, remembered: dict | None = None):
        self.year, self.overseas = year_end, overseas
        self.book = open_book(raw)
        self.kinds = classify(self.book)
        self.order = sorted(self.kinds, key=lambda t: list(KINDS).index(self.kinds[t]))                                      # stable: the workbook's order within a kind
        self.cols, self.made, self.lines, self.picks, self.unsure, self.notes = {}, {}, {}, {}, set(), []
        self.people, self.face = [], None
        for t in self.order:
            self.cols[t] = columns(self.book[t], overseas)
            if self.cols[t]["single"] is not None:
                self.made[t] = _fill_groups(self.book[t], self.cols[t]["single"])
        years = [y for t in self.order if self.kinds[t] in ("bs", "pl") for y in self.cols[t]["years"]] or [y for t in self.order for y in self.cols[t]["years"]]
        self.latest = max(years, default=None)
        self._units((remembered or {}).get("units") or {})
        if not self.kinds:
            return
        self._gather()
        self._rules()
        self._learned((remembered or {}).get("lines") or {})
        self._notes_readers()
        self._guesses()
        self._warnings()

    # -- columns and units --
    def pair(self, t: str) -> tuple[int | None, int | None]:
        """The columns of (current, previous) year on a sheet."""
        c = self.cols[t]
        return (c["years"].get(self.year), c["years"].get(self.year - 1)) if c["years"] else (c["single"], None)

    def usable(self, t: str) -> bool:
        return not self.cols[t]["years"] or self.pair(t) != (None, None)

    def place(self, first, second):
        """Two figures given latest first, as (current, previous) for this return."""
        late = 0 if self.latest is None else self.year - self.latest
        return (first, second) if late == 0 else (None, first) if late == 1 else (None, None)

    def _units(self, remembered: dict) -> None:
        said = {t: unit_of(self.book[t]) for t in self.order}
        known = next((said[t] for t in self.order if said[t]), None)
        said = {t: said[t] or (remembered[t] if remembered.get(t) in UNITS else None) for t in self.order}                    # what the file says comes first
        known = known or next((said[t] for t in self.order if said[t]), None)
        self.guessed = known is None
        if known is None:
            most = max((abs(v) for t in self.order if self.kinds[t] != "notes" for c in self.pair(t) if c is not None for r in self.book[t] if c < len(r) for v in [num(r[c])] if v is not None), default=Decimal(0))
            known = "units" if self.overseas or most >= 100000 or not most else "lakh"
        self.units = {t: said[t] or known for t in self.order}

    def amounts(self, t: str, row: list, label_col: int) -> tuple:
        """((value, column) | None, the same) for the current and the previous year of a row."""
        cur, prev = self.pair(t)
        if self.cols[t]["years"] or self.cols[t]["single"] is not None:
            at = lambda c: (num(row[c]), c) if c is not None and c < len(row) and num(row[c]) is not None else None          # noqa: E731
            return at(cur), at(prev)
        found = [(num(v), c) for c, v in enumerate(row) if c > label_col and num(v) is not None]
        if len(found) >= 2 and found[0][0] == found[0][0].to_integral_value() and abs(found[0][0]) < 100 and (abs(found[1][0]) >= 100 or len(found) >= 3):
            found = found[1:]                                                        # the number of a note
        return self.place(found[0] if found else None, found[1] if len(found) > 1 else None)

    # -- lines --
    def add(self, label: str, t: str, cur, prev, cells: tuple = (None, None), key: str | None = None, made: bool = False) -> str:
        key = key or f"made:{norm(label)[:60]}"
        text = lambda v: None if v is None else format(v.normalize() if v else Decimal(0), "f")                               # noqa: E731
        self.lines[key] = {"id": key, "label": label, "sheet": t, "cur": text(cur), "prev": text(prev), "cells": [c or None for c in cells], "made": made}
        return key

    def _gather(self) -> None:
        for t in self.order:
            if not self.usable(t):
                continue
            seen = set()
            for r, row in enumerate(self.book[t][:_NOTE_ROWS]):
                for lc, v in enumerate(row[:4]):
                    label = squash(v)
                    if len(label) < 3 or len(label) > 120 or _marker(label) or re.match(r"\d[\d.\-/]*$", label) or re.match(r"(particulars|notes?|as at|for the year|statement of)\b", label, I):
                        continue
                    cur, prev = self.amounts(t, row, lc)
                    if cur is None and prev is None:
                        continue
                    if len(self.lines) < MAX_LINES * 3:
                        self.add(label, t, cur and cur[0], prev and prev[0], (cur and ref(t, r, cur[1]), prev and ref(t, r, prev[1])), f"{t}!{r + 1}", r in self.made.get(t, ()))
                        seen.add(r)
                    break

    def _on(self, kind: str):
        for t in self.order:
            if self.kinds[t] == kind:
                yield t, [x for x in self.lines.values() if x["sheet"] == t and "!" in x["id"]]

    def _rules(self) -> None:
        for item, where, names, bad in RULES:
            for kind in where:
                hit = next((x for _, mine in self._on(kind) for x in mine for label in [x["label"]] if any(p.search(label) or p.search(bare(label)) for p in names) and not (bad and bad.search(label))), None)
                if hit:
                    self.picks[item] = [hit["id"]]
                    break

    def _learned(self, remembered: dict) -> None:
        """What was chosen for this company the last time, found again by its wording. It goes before the rules."""
        by = {}
        for x in self.lines.values():
            by.setdefault((x["sheet"], norm(x["label"])), x["id"])
            by.setdefault(norm(x["label"]), x["id"])
        for item, was in remembered.items():
            found = [by.get((s, norm(label))) or by.get(norm(label)) for s, label in was]
            if found and all(found):
                self.picks[item] = list(dict.fromkeys(found))

    def _guesses(self) -> None:
        for item, (must, bad, count) in GUESSES.items():
            if self.picks.get(item):
                continue
            best = None
            for x in self.lines.values():
                label = bare(x["label"])
                if x["made"] or not re.search(must, label, I) or re.search(bad, label, I) or not any(v and Decimal(v) for v in (x["cur"], x["prev"])):
                    continue
                score = (sum(w in norm(label).split() for w in count.split()), -len(label))
                if score[0] >= 1 and (best is None or score > best[0]):
                    best = (score, x["id"])
            if best:
                self.picks[item] = [best[1]]
                self.unsure.add(item)

    # -- the notes --
    def _tables(self, kinds=("notes", "bs")):
        for kind in kinds:
            for t in self.order:
                if self.kinds[t] == kind and self.usable(t):
                    yield t, self.book[t]

    def _nothing(self, item: str) -> bool:
        """No line, or one that only says nil."""
        return not any(v and abs(Decimal(v)) >= Decimal("0.5") for i in self.picks.get(item, ()) for v in (self.lines[i]["cur"], self.lines[i]["prev"]))

    def _notes_readers(self) -> None:
        nonzero = lambda x: x and any(v for v in x[:2])                                                                        # noqa: E731
        if "expenses" not in self.picks:
            inc, pbt = (self.lines[self.picks[k][0]] if self.picks.get(k) else None for k in ("income", "3.1"))
            inc = inc or (self.lines[self.picks["revenue"][0]] if self.picks.get("revenue") else None)
            if inc and pbt:
                less = lambda k: Decimal(inc[k]) - Decimal(pbt[k]) if inc[k] is not None and pbt[k] is not None else None      # noqa: E731
                self.picks["expenses"] = [self.add("Total income less profit before tax", inc["sheet"], less("cur"), less("prev"), made=True)]
        self.picks.pop("income", None)
        flows = {"imports": [r"value of imports|imports? on c\.?\s?i\.?\s?f|c\.?\s?i\.?\s?f\.? (value|basis)|import of (goods|raw|materials)", r"expenditure in foreign (currency|exchange)|foreign (currency|exchange) (outgo|expenditure)"],
                 "exports": [r"earnings in foreign (currency|exchange)|export of (goods|services)|foreign (currency|exchange) earnings|revenue from export"]}
        for item, heads in flows.items():
            if self._nothing(item):
                x = next((x for h in heads for x in [self._section_sum(re.compile(h, I))] if nonzero(x)), None)
                if x:
                    self.picks[item] = [self.add({"imports": "Imports or spending in foreign currency (added up from the note)", "exports": "Earnings in foreign currency (added up from the note)"}[item], x[2], x[0], x[1], x[3], made=True)]
        x = self._additions()
        if nonzero(x):
            self.picks["additions"] = [self.add("Additions to fixed assets (property, plant, equipment and intangibles)", x[2], x[0], x[1], x[3], made=True)]
            self.unsure.add("additions")
        elif "additions" in self.picks:
            self.unsure.add("additions")
        split = self._capital_split()
        if split:
            t, eq, pps = split
            self.picks["1.1a"] = [self.add("Equity shares, fully and partly paid (added up from the note)", t, eq[0], eq[1], (eq[2], None), made=True)]
            self.picks["1.1b"] = [self.add("Convertible preference shares and instruments entirely equity in nature (added up from the note)", t, pps[0], pps[1], (pps[2], None), made=True)]
            self.unsure.add("1.1b")
            self.notes.append("The capital note has equity shares and preference shares that are equity in nature. The second went to 1.1(b), participating. If they do not share in surplus profit, choose them under 1.2 instead.")
        else:
            x = self._closing(re.compile(r"reconciliation of.*compulsor\w*\s+convertible\s+preference", I))
            if x and "1.2" not in self.picks:
                self.picks["1.2"] = [self.add("Compulsorily convertible preference shares, at the end of the year", x["t"], *x["amount"], x["amount_cells"], made=True)]
                self.notes.append("Compulsorily convertible preference shares went to 1.2, non-participating. Move them to 1.1(b) if they are participating.")
        self._share_count()
        x = self._retained()
        if x:
            self.picks["4.2"] = [x]
            self.unsure.add("4.2")
        if self.overseas:
            self._overseas_equity()
        else:
            self._related_parties()
            self._shareholders()

    def _section_sum(self, head: re.Pattern):
        """The lines of a note under a heading, added up, without its own totals."""
        stop = re.compile(r"^\d+\.\s*[a-z]|earnings (in foreign|per share)|expenditure in foreign|cif value of imports|employee benefit|related part|segment (information|report)|contingent|commitment|^note\s*\d", I)
        total = re.compile(r"\b(total|outflow|aggregate|sub-?total|net (outflow|expenditure))\b", I)
        cur = prev = sheet = None
        cells = ([], [])
        for t, rows in self._tables(("pl", "notes")):
            done = -1
            for r, row in enumerate(rows[:1500]):
                if r <= done or not head.search(words(row)):
                    continue
                for k in range(r + 1, min(len(rows), r + 16)):
                    label = words(rows[k])
                    if label and stop.search(label):
                        break
                    if total.search(label):
                        done = k
                        continue
                    a, b = self.amounts(t, rows[k], 0)
                    if a:
                        cur = (cur or 0) + a[0]
                        cells[0].append(ref(t, k, a[1]))
                    if b:
                        prev = (prev or 0) + b[0]
                        cells[1].append(ref(t, k, b[1]))
                    if a or b:
                        sheet, done = sheet or t, k
        return (cur, prev, sheet, tuple(", ".join(c[:6]) for c in cells)) if sheet else None

    def _additions(self):
        """The "Additions" lines of the fixed asset tables, before depreciation: the last one is the latest year."""
        first = second = sheet = None
        cells = ([], [])
        for t, rows in self.book.items():
            if self.kinds.get(t) != "notes" and not re.search(r"\bppe\b|property|fixed asset|intangible|tangible", t, I):
                continue
            head = " ".join(words(r, 16) for r in rows[:20]).lower()
            if not re.search(r"property,? plant|intangible asset|tangible asset|fixed asset", head) or re.search(r"right.?of.?use|\brou\b|lease (asset|liabilit)", head) or not re.search(r"reconciliation|gross carrying|carrying amount|gross block", head):
                continue
            top = next(((r, max(c for c, v in enumerate(row) if re.match(r"total\b", squash(v), I))) for r, row in enumerate(rows[:40]) if any(re.match(r"total\b", squash(v), I) for v in row)), None)
            if top is None:
                continue
            found = []
            for r in range(top[0] + 1, min(len(rows), top[0] + 80)):
                label = first_text(rows[r], 5)[1].lower()
                if re.search(r"accumulated (depreciation|amorti)|net carrying|net block", label):
                    break
                v = num(rows[r][top[1]]) if top[1] < len(rows[r]) else None
                if re.match(r"additions?\b", label) and v is not None:
                    found.append((v, ref(t, r, top[1])))
            if found:
                sheet = sheet or t
                first = (first or 0) + found[-1][0]
                cells[0].append(f"{t} {found[-1][1]}")
                if len(found) > 1:
                    second = (second or 0) + found[-2][0]
                    cells[1].append(f"{t} {found[-2][1]}")
        if sheet is None:
            return None
        if sheet not in self.units:
            self.units[sheet], self.kinds[sheet], self.cols[sheet] = unit_of(self.book[sheet]) or next(iter(self.units.values())), "notes", {"years": {}, "single": None, "twice": False, "heads": {}}
            self.order.append(sheet)
        return (*self.place(first, second), sheet, self.place(*(", ".join(c) or None for c in cells)))

    def _capital_split(self):
        """Equity shares and equity-like preference shares, fully and partly paid, when the capital note has both. Never the authorised capital."""
        for t, rows in self._tables():
            start = next((r for r, row in enumerate(rows[:2500]) for s in [words(row).lower()] if "equity share capital" in s and not re.search(r"other equity|total equity\b", s)), None)
            cur, prev = self.pair(t)
            if start is None or (cur is None and prev is None):
                continue
            sums, issued, group = {"eq": [None, None, None], "pps": [None, None, None]}, False, None
            for r in range(start, min(len(rows), start + 140)):
                row, label = rows[r], first_text(rows[r])[1].lower()
                if r > start + 2 and re.match(r"(reserves? and surplus|other equity\b|borrowing|trade payable|provision|deferred tax|note\s*\d)", label) or re.search(r"reconciliation|rights attached|terms\s*/\s*rights|shareholders? holding|shares held by", label):
                    break
                if re.search(r"authoris(ed|ation)|authoriz(ed|ation)", label):
                    issued = False
                    continue
                if re.search(r"issued.*subscribed|subscribed.*paid|paid.?up", label):
                    issued = True
                if re.fullmatch(r"equity shares?", label) or re.search(r"instruments? entirely equity in nature|participating preference|^preference shares?$", label):
                    group = "eq" if re.fullmatch(r"equity shares?", label) else "pps"
                    continue
                if not issued or not re.search(r"\bshares?\b|series\s+[a-z]|convertible|preference", label):
                    continue
                a, b = (num(row[c]) if c is not None and c < len(row) else None for c in (cur, prev))
                if a is None and b is None:
                    continue
                into = "pps" if re.search(r"preference|convertible|cumulative|series\s+[a-z]|instruments? entirely equity", label) else "eq" if re.search(r"equity shares?", label) else group
                if into:
                    s = sums[into]
                    s[0], s[1] = (x if v is None else (x or 0) + v for x, v in zip(s, (a, b)))
                    s[2] = s[2] or ref(t, r, cur if a is not None else prev)
            if all(any(s[:2]) for s in sums.values()):
                return t, sums["eq"], sums["pps"]
        return None

    def _closing(self, head: re.Pattern, bad: re.Pattern | None = None):
        """The "at the end of the year" line of a share reconciliation: numbers and amounts, both years."""
        for t, rows in self._tables():
            for r, row in enumerate(rows[:2500]):
                if not head.search(words(row, 8)) or bad and bad.search(words(row, 8)):
                    continue
                shares, money, when = [], [], {}
                for h in range(r, min(len(rows), r + 6)):
                    for c, v in enumerate(rows[h]):
                        if h > r and (p := period(v)):
                            when[c] = p[0]
                        if re.search(r"(number|no\.?|nos\.?) (of|in)? ?shares?|^(nos\.?|number)$", squash(v), I) and h > r:
                            shares.append(c)
                        elif re.match(r"\s*(amount|rs\.?|₹|value)", squash(v), I) and h > r:
                            money.append(c)
                    if shares:
                        break
                if not shares:
                    continue
                for k in range(r + 1, min(len(rows), r + 18)):
                    if not re.search(r"at the end of the (year|period)|closing balance|balance (as )?at the end|outstanding at the end", longest_text(rows[k], 4)[1], I):
                        continue
                    get = lambda c: (num(rows[k][c]), ref(t, k, c)) if c is not None and c < len(rows[k]) and num(rows[k][c]) is not None else (None, None)       # noqa: E731, B023
                    out = []
                    for c in shares[:2]:
                        year = next((when[x] for x in sorted(when, reverse=True) if x <= c), None)
                        out.append((year, get(c), get(min((m for m in money if m > c), default=None))))
                    if len(out) == 2 and out[0][0] and out[1][0] and out[0][0] != out[1][0]:
                        by = {y: (s, m) for y, s, m in out}
                        a, b = by.get(self.year), by.get(self.year - 1)
                    else:
                        a, b = self.place(out[0][1:], out[1][1:] if len(out) > 1 else None)
                    none = ((None, None), (None, None))
                    a, b = a or none, b or none
                    return {"t": t, "shares": (a[0][0], b[0][0]), "share_cells": (a[0][1], b[0][1]), "amount": (a[1][0], b[1][0]), "amount_cells": (a[1][1], b[1][1])}
        return None

    def _share_count(self) -> None:
        """Number of equity shares: the reconciliation, else as written in the capital note, else capital divided by the face value (a guess)."""
        x = self._closing(re.compile(r"reconciliation of.*shares|shares outstanding at the beginning", I), re.compile(r"preference|debenture", I))
        if x and any(x["shares"]):
            self.picks["shares"] = [self.add("Equity shares at the end of the year", x["t"], *x["shares"], x["share_cells"], made=True)]
            return
        for t, rows in self._tables():
            start = next((r for r, row in enumerate(rows[:_NOTE_ROWS]) for s in [words(row).lower()] if re.search(r"\bshare capital\b", s) and not re.search(r"other equity|preference share", s)), None)
            if start is None:
                continue
            issued, one, two, at = False, None, None, None
            for r in range(start, min(len(rows), start + 120)):
                label = first_text(rows[r])[1]
                if re.search(r"reconciliation|rights attached|shareholders? holding|shares held by", label, I):
                    break
                if re.search(r"authori[sz](ed|ation)", label, I):
                    issued = False
                    continue
                if re.search(r"issued.*subscribed|subscribed.*paid|paid.?up", label, I):
                    issued = True
                m = re.match(r"\s*(\d[\d,]{2,})\b(.*?)equity shares?", label, I) if issued else None
                if m:
                    one = (one or 0) + int(m[1].replace(",", ""))
                    at = at or ref(t, r, first_text(rows[r])[0])
                    if p := re.search(r"[-–:]\s*(\d[\d,]{2,})\s*\)", m[2]):
                        two = (two or 0) + int(p[1].replace(",", ""))
            if one:
                a, b = self.place(Decimal(one), None if two is None else Decimal(two))
                self.picks["shares"] = [self.add("Number of equity shares as worded in the capital note", t, a, b, (at if a is not None else None, at if b is not None else None), made=True)]
                return
        face = self._face_value()
        cap = self.picks.get("1.1a")
        if face and cap:
            x = self.lines[cap[0]]
            worth = UNITS[self.units[x["sheet"]]][1]
            count = lambda v: None if v is None else (Decimal(v) * worth / face).to_integral_value()                          # noqa: E731
            self.picks["shares"] = [self.add(f"Equity capital ÷ face value of ₹{face.normalize():f}", x["sheet"], count(x["cur"]), count(x["prev"]), made=True)]
            self.unsure.add("shares")

    def _face_value(self) -> Decimal | None:
        cur = r"(?:rs\.?|₹|inr|re\.?)"
        texts = _p(rf"shares? of\s*{cur}?\s*([\d.,]+)\s*(?:/-)?\s*each", rf"{cur}\s*([\d.,]+)\s*(?:/-)?\s*(?:par value|face value)", rf"(?:par value|face value)\D{{0,12}}{cur}?\s*([\d.,]+)")
        ok = lambda v: v if v is not None and 0 < v <= 10000 else None                                                       # noqa: E731
        for t, rows in self._tables():
            for row in rows[:1500]:
                line = words(row)
                for p in texts:
                    if (m := p.search(line)) and (v := ok(num(m[1].rstrip(".,")))):
                        return v
                for c, x in enumerate(row[:4]):
                    if re.search(r"nominal value of (equity )?shares?|face value (per|of).*shares?", squash(x), I) and (v := next(filter(None, (ok(num(y)) for y in row[c + 1:])), None)):
                        return v
        return None

    def _retained(self) -> str | None:
        """The accumulated profit and loss balance: on its own line, or the closing line of its table."""
        head = re.compile(r"^retained earnings\b|surplus in (the )?statement of profit (and|&) loss|\(?deficit\)? in (the )?statement of profit (and|&) loss|profit (and|&) loss (account )?balance|balance in statement of profit"
                          + (r"|^\(?accumulated (loss(es)?|deficit|profits?|earnings)" if self.overseas else ""), I)
        close = re.compile(r"balance (as )?at the end|at the end of the (year|period)|closing balance|balance.*end of", I)
        for t, rows in self._tables(("notes", "bs") if not self.overseas else ("bs", "notes")):
            for r, row in enumerate(rows[:1500]):
                c, label = first_text(row, 4)
                if not label or not head.search(bare(label)):
                    continue
                a, b = self.amounts(t, row, c)
                if any(x and abs(x[0]) >= 1 for x in (a, b)):
                    return self._own(t, r, label, a, b)
                for k in range(r + 1, min(len(rows), r + 9)):
                    kc, kl = first_text(rows[k], 4)
                    if kl and close.search(kl):
                        a, b = self.amounts(t, rows[k], kc)
                        if a or b:
                            return self._own(t, k, f"{label}: {kl}", a, b)
                        break
        return None

    def _own(self, t: str, r: int, label: str, a, b) -> str:
        return self.add(label, t, a and a[0], b and b[0], (a and ref(t, r, a[1]), b and ref(t, r, b[1])), f"{t}!{r + 1}")

    def _overseas_equity(self) -> None:
        """Balance sheets abroad seldom have one line for reserves: total equity less share capital."""
        for t, mine in self._on("bs"):
            find = lambda p: next((x for x in mine if re.search(p, bare(x["label"]), I)), None)                              # noqa: E731, B023
            total = find(r"^total (shareholders'?|stockholders'?|owners'?)?\s*equity\b(?!.*liabilit)|^net worth\b|^shareholders'? funds\b|^total equity attributable")
            paid = find(r"^(issued (and|&) )?paid.?up (share )?capital\b|^share capital\b|^ordinary share capital\b|^equity share capital\b|^called.?up (share )?capital\b|^(common|capital) stock\b|^ordinary shares\b")
            if paid and "1.1a" not in self.picks:
                self.picks["1.1a"] = [paid["id"]]
            capital = self.lines[self.picks["1.1a"][0]] if self.picks.get("1.1a") else None
            if total and capital and "4.1" not in self.picks:
                less = lambda k: Decimal(total[k]) - Decimal(capital[k]) if total[k] is not None and capital[k] is not None else None       # noqa: E731, B023
                both = tuple(f"{a} less {b}" if a and b else None for a, b in zip(total["cells"], capital["cells"]))
                self.picks["4.1"] = [self.add("Total equity less share capital", t, less("cur"), less("prev"), both, made=True)]

    def _related_parties(self) -> None:
        """What is owed to and by the holding company at the year end: a column of its own, or balances named by type."""
        claims, owed = re.compile(r"receivable|due from|recoverable from|loan(s)? (to|given)|advance(s)? (to|recoverable)", I), re.compile(r"payable|due to|loan(s)? (from|taken)|borrowing|advance(s)? (from|received)", I)
        balances, dealings = re.compile(r"balances? (as )?at (the )?(year|period).?\s*end|balances? outstanding|closing balances?|amounts? (receivable|payable)", I), re.compile(r"transactions? (during|for)", I)
        pay2 = re.compile(r"amount(s)? payable|payable as (on|at)|(closing|outstanding|net) payable|balance(s)? payable|due to (holding|related|group)", I)
        get2 = re.compile(r"amount(s)? receivable|other receivable|receivable as (on|at)|(closing|outstanding|net) receivable|balance(s)? receivable|due from (holding|related|group)", I)
        after = re.compile(r"employee benefit|segment (info|report)|contingent|commitment|earnings per share|deferred tax|fair value|financial instrument|^\s*note\s*\d|capital management", I)
        for t, rows in self._tables():
            for r, row in enumerate(rows[:_NOTE_ROWS]):
                if not re.search(r"related part|disclosure in respect of transactions", words(row), I):
                    continue
                sums, who = {"payable": [None, None, [], []], "receivable": [None, None, [], []]}, "the holding company"

                def put(kind: str, k: int, a, b) -> None:                             # noqa: B023
                    s = sums[kind]                                                   # noqa: B023
                    for n, x in enumerate((a, b)):
                        if x is not None and x[0] is not None:
                            s[n] = (s[n] or 0) + x[0]
                            s[2 + n].append(ref(t, k, x[1]))                         # noqa: B023
                at = lambda rw, c: (num(rw[c]), c) if c is not None and c < len(rw) and num(rw[c]) is not None else None          # noqa: E731
                cols = self._holding_columns(rows, r)
                if cols:
                    start = next((b for b in range(r, min(len(rows), r + 200)) for s in [longest_text(rows[b])[1]] if balances.search(s) and not dealings.search(s)), None)
                    for k in range(start + 1, min(len(rows), start + 40)) if start is not None else ():
                        label = longest_text(rows[k], 4)[1]
                        if dealings.search(label):
                            break
                        a, b = (at(rows[k], c) for c in cols)
                        if label and (a or b) and bool(claims.search(label)) != bool(owed.search(label)):
                            put("receivable" if claims.search(label) else "payable", k, a, b)
                if not any(s[2] or s[3] for s in sums.values()):
                    for k in range(r + 1, min(len(rows), r + 130)):
                        label = words(rows[k])
                        if k > r + 4 and after.search(label):
                            break
                        kind = "receivable" if get2.search(label) else "payable" if pay2.search(label) else None
                        a, b = self.amounts(t, rows[k], first_text(rows[k])[0]) if kind else (None, None)
                        if a or b:
                            put(kind, k, a, b)
                            who = "related parties"
                for kind, s in sums.items():
                    if s[2] or s[3]:
                        self.picks[kind] = [self.add(f"{kind.capitalize()}, {who}, at the year end", t, s[0], s[1], tuple(", ".join(c[:6]) or None for c in s[2:]), made=True)]
                        self.unsure.add(kind)
                if any(k in self.picks for k in sums):
                    return

    def _holding_columns(self, rows: list[list], start: int) -> tuple | None:
        for r in range(start, min(len(rows), start + 120)):
            row = rows[r]
            c = next((c for c, v in enumerate(row) if c and re.search(r"\bholding compan", squash(v), I) and not re.search(r"ultimate|intermediate|fellow|subsidiar|associate", squash(v), I)), None)
            if c is None:
                continue
            end = next((x for x in range(c + 1, len(row)) if len(squash(row[x])) > 2), MAX_COLS)
            for h in range(r, min(len(rows), r + 4)):
                years = {p[0]: x for x in range(c, min(len(rows[h]), end)) if (p := period(rows[h][x]))}
                if len(years) >= 2:
                    return years.get(self.year), years.get(self.year - 1)
        return None

    def _shareholders(self) -> None:
        """Holders of more than 5% whose names say they are abroad: [{name, country, pct_cur, pct_prev, cell}]."""
        head = re.compile(r"shares held by shareholders holding|held by shareholders holding more than|shares held by holding company|shareholders holding more than 5|details of shareholders", I)
        pct = re.compile(r"%\s*(of\s*)?(holding|shares|shareholding|equity|total)|holding\s*%|shareholding\s*%|%\s*held|percentage\s*(of\s*)?(holding|share)|^\s*%\s*$", I)
        for t, rows in self._tables():
            for r, row in enumerate(rows[:1500]):
                if not head.search(words(row)):
                    continue
                cols, top = [], r
                for h in range(r + 1, min(len(rows), r + 6)):
                    cols = [c for c, v in enumerate(rows[h]) if pct.search(squash(v))]
                    if cols:
                        top = h
                        break
                if not cols:
                    continue
                for k in range(top + 1, min(len(rows), top + 25)):
                    c, name = longest_text(rows[k], 4)
                    if self.people and re.search(r"^\s*[a-z]\)|^\d+\.|reserves|there are no|rights|reconciliation|shares reserved|promoter", name, I):
                        break
                    if len(name) < 4 or re.search(r"number of shares|% of holding|^equity shares|as at|particulars|there are no|^total\b", name, I):
                        continue
                    share = lambda x: None if x is None else round(x * 100 if x <= 1 else x, 6)                             # noqa: E731
                    got = [share(num(rows[k][x])) if x < len(rows[k]) else None for x in cols[:2]] + [None]
                    if got[0] is None and got[1] is None or any(v is not None and not 0 <= v <= 100 for v in got):
                        continue
                    name = re.sub(r",?\s*the holding company.*", "", re.sub(r"\(20\d\d[^)]*\)", "", name), flags=I).strip()
                    a, b = self.place(got[0], got[1])
                    if foreign(name) and not any(norm(p["name"]) == norm(name) for p in self.people):
                        self.people.append({"name": name, "country": country(name), "pct_cur": a, "pct_prev": b, "sheet": t, "cell": ref(t, k, cols[0])})
                    elif not self.people:
                        self.residents = True
                if self.people:
                    return

    def _warnings(self) -> None:
        y, say = self.year, self.notes.append
        main = [t for t in self.order if self.kinds[t] in ("bs", "pl")]
        for kind in ("bs", "pl"):
            if kind not in self.kinds.values():
                say(f"No {KINDS[kind].lower()} was recognised in this file. Name its sheet “{KINDS[kind]}”, or add its file as well.")
        off = [t for t in main if not self.usable(t)]
        if off:
            say(f"“{off[0]}” is for {', '.join(str(x) for x in sorted(self.cols[off[0]]['years'], reverse=True))}, not for this return's years ({y} and {y - 1}). It was not used.")
        elif self.latest == y - 1:
            say(f"The latest year in this file is {y - 1}, the return's previous year. Only the previous-year column can be filled from it.")
        if any(not self.cols[t]["years"] and self.cols[t]["single"] is None for t in main):
            say("The years could not be told from the column headings, so the first figure of a line was taken as the current year. Check every figure.")
        elif any(self.cols[t]["single"] is not None for t in main):
            say("The statements have one amount column without a date. It was taken as the current year.")
        if any(self.cols[t]["twice"] for t in main):
            say("A statement has more than one set of columns for the same year (often standalone and consolidated). The first set was used. RBI wants the company's own figures, not the group's.")
        if any("consolidated" in _flat(self.book[t], 6) for t in main):
            say("These look like consolidated statements. RBI wants the company's own (standalone) figures.")
        if self.made and any(self.made.values()):
            say("Some group totals are empty in the file. They were added up from the lines under them.")
        if self.guessed and main:
            say(f"The file does not say its unit. It was taken as {UNITS[self.units[main[0]]][0].lower()} from the size of the figures. Check it.")
        cap = self.picks.get("1.1a")
        if cap and self.lines[cap[0]]["sheet"] in main and re.fullmatch(r"share capital", bare(self.lines[cap[0]]["label"]), I) and (self.picks.get("1.2") or self.picks.get("1.1b")):
            say("“Share capital” on the balance sheet usually includes preference shares, which are also listed on their own. Check that 1.1(a) has the equity shares alone.")
        for item, ids in self.picks.items():
            for i in ids:
                x = self.lines[i]
                if item in ("3.1", "3.2") and is_loss(x) and any(v and Decimal(v) for v in (x["cur"], x["prev"])):
                    say(f"“{x['label']}” has no minus sign in the file. It was taken as a loss.")
                if item == "additions":
                    say("Check the additions to fixed assets: a file often has several such tables.")

    # -- the outcome --
    def value(self, item: str, ids: list[str], col: str, units: dict | None = None) -> Decimal | None:
        """An item in full units (rupees, or the overseas currency; a count as it is): the lines chosen for it, added up."""
        found = []
        for i in ids:
            x = self.lines[i]
            if x[col] is None:
                continue
            v = Decimal(x[col])
            if item in ("3.1", "3.2") and is_loss(x):
                v = -v
            if item in COSTS:
                v = abs(v)
            found.append(v if item in COUNTS else v * UNITS[(self.units if units is None else units).get(x["sheet"], "units")][1])
        return sum(found, Decimal(0)) if found else None


COUNTS = {"6.1", "shares"}

# ---- who is abroad ----------------------------------------------------------------------------------------------------------------
_T = lambda s: rf"(?:^|[^a-z])(?:{s})(?:[^a-z]|$)"                                                                                 # noqa: E731
_PLACES = [(r"singapore|\bpte\b", "Singapore"), (r"mauritius", "Mauritius"), (r"netherlands|" + _T(r"b\.?v\.?"), "Netherlands"), (r"united states|" + _T(r"u\.?s\.?a\.?") + r"|\binc\b|\bllc\b", "United States"),
           (r"united kingdom|" + _T(r"u\.?k\.?") + r"|\bltd\b.*\blondon\b", "United Kingdom"), (r"germany|\bgmbh\b", "Germany"), (r"japan|kabushiki|" + _T(r"k\.?k\.?"), "Japan"), (r"hong kong", "Hong Kong"),
           (r"france|" + _T(r"s\.?a\.?s\.?"), "France"), (r"\bchina\b", "China"), (r"switzerland|\bag\b", "Switzerland"), (r"luxembourg", "Luxembourg"), (r"cayman", "Cayman Islands"),
           (r"dubai|emirates|" + _T(r"u\.?a\.?e\.?"), "United Arab Emirates"), (r"australia|\bpty\b", "Australia"), (r"\bkorea\b", "South Korea")]


def country(name: str) -> str | None:
    return next((c for p, c in _PLACES if re.search(p, name.lower())), None)


def foreign(name: str) -> bool:
    """Only when the name plainly says so; a personal name alone does not."""
    if re.search(r"\b(india|indian|private limited|pvt\.? ?ltd|llp)\b", name, I):
        return False
    return bool(country(name) or re.search(r"\b(llc|gmbh|pte|inc|fze|sdn\s*bhd|b\.?v|s\.?a|s\.?p\.?a|k\.?k)\b", name, I))


def currency(book: dict[str, list[list]], sheets: list[str]) -> str | None:
    """The currency an overseas company's statements name, if they name one."""
    t = " ".join(_flat(book[s], 25) for s in sheets)
    found = {c for c, p in (("USD", r"\busd\b|us\$|u\.s\. dollars?|us dollars?|united states dollars?"), ("SGD", r"\bsgd\b|s\$|singapore dollars?"), ("GBP", r"\bgbp\b|£|pounds? sterling"), ("EUR", r"\beur\b|€|\beuros?\b"),
                            ("AED", r"\baed\b|dirhams?"), ("JPY", r"\bjpy\b|japanese yen"), ("AUD", r"\baud\b|a\$|australian dollars?"), ("CAD", r"\bcad\b|canadian dollars?"), ("HKD", r"\bhkd\b|hk\$|hong kong dollars?"),
                            ("CHF", r"\bchf\b|swiss francs?"), ("CNY", r"\b(cny|rmb)\b|renminbi"), ("MYR", r"\bmyr\b|ringgit"), ("LKR", r"\blkr\b"), ("BDT", r"\bbdt\b|\btaka\b"), ("ZAR", r"\bzar\b"), ("SAR", r"\bsar\b|riyals?")) if re.search(p, t)}
    return found.pop() if len(found) == 1 else None
