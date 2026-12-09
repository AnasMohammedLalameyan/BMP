import calendar
from dataclasses import dataclass
from datetime import datetime
from zoneinfo import ZoneInfo

from app.exchange.models.domain import ANNUAL_PERIOD

# Key constants for params
INDIA_TZ = ZoneInfo('Asia/Kolkata')
TRUE = "TRUE"
FALSE = "FALSE"

def monthStrToInt(month_str):
    month_map = {
        'January': 1,
        'February': 2,
        'March': 3,
        'April': 4,
        'May': 5,
        'June': 6,
        'July': 7,
        'August': 8,
        'September': 9,
        'October': 10,
        'November': 11,
        'December': 12
    }
    return month_map.get(month_str, None)

def abbrevMonthsToFull(month_str: str) -> str | None:
    month_str = month_str.lower()
    month_map = {
        'jan': 'January',
        'feb': 'February',
        'mar': 'March',
        'apr': 'April',
        'may': 'May',
        'jun': 'June',
        'jul': 'July',
        'aug': 'August',
        'sep': 'September',
        'oct': 'October',
        'nov': 'November',
        'dec': 'December'
    }
    if month_map.get(month_str) is None:
        return None
    return month_map.get(month_str)

def qtr_to_month_year(qtr: str) -> tuple[str, str]:
    """
    Convert a quarter string (e.g., 'June 2023') to a tuple of month and year.
    """
    if not qtr:
        return None, None
    parts = qtr.split(' ')
    if len(parts) != 2:
        return None, None
    return parts[0], parts[1]

def calculate_most_recent_quarter(date):
    india_tz = INDIA_TZ
    current_datetime = date.astimezone(india_tz)
    month = current_datetime.month
    year = current_datetime.year
    if month < 4:
        return f'December {year - 1}'
    elif month < 7:
        return f'March {year}'
    elif month < 10:
        return f'June {year}'
    else:
        return f'September {year}'
    
def calculate_current_fiscal_year():
    india_tz = INDIA_TZ
    current_datetime = datetime.now(india_tz)
    month = current_datetime.month
    year = current_datetime.year
    if month < 4:  # Before April, last finished FY ended last March
        return year - 1, year
    else:  # From April onwards, last finished FY ended this March
        return year, year + 1
    
def calculate_current_fiscal_year_start_date():
    return ensure_indian(datetime(calculate_current_fiscal_year()[0], 4, 1))
    
def calculate_current_fiscal_year_end_date():
    return ensure_indian(datetime(calculate_current_fiscal_year()[1], 3, 31, 23, 59, 59))

# Calculate the fiscal year based on the current date in India
def calculate_recent_fiscal_year():
    india_tz = INDIA_TZ
    current_datetime = datetime.now(india_tz)
    month = current_datetime.month
    year = current_datetime.year
    if month < 4:  # Before April, last finished FY ended last March
        return year - 2, year - 1
    else:  # From April onwards, last finished FY ended this March
        return year - 1, year

def recent_fiscal_year_start_date():
    return ensure_indian(datetime(calculate_recent_fiscal_year()[0], 4, 1))
    
def recent_fiscal_year_end_date():
    return ensure_indian(datetime(calculate_recent_fiscal_year()[1], 3, 31, 23, 59, 59))

# --- Indian financial years -------------------------------------------------
#
# An Indian FY runs 1 April to 31 March and is written "2024-25". The dashboard
# scopes everything by one, so the label is the identity the API, the saved
# auditor responses and the roll-up window all agree on.

def financial_year_label(start_year: int) -> str:
    """2024 -> '2024-25'."""
    return f"{start_year}-{(start_year + 1) % 100:02d}"


def financial_year_start_year(label: str) -> int:
    """'2024-25' -> 2024. Raises ValueError on anything else, so a hand-typed
    query string cannot silently select the wrong window."""
    head = str(label).split("-")[0]
    if not head.isdigit() or len(head) != 4:
        raise ValueError(f"not a financial year label: {label!r}")
    return int(head)


def financial_year_window(label: str) -> tuple[datetime, datetime]:
    """The half-open-in-spirit window for an FY, as India-local datetimes."""
    start_year = financial_year_start_year(label)
    return (
        ensure_indian(datetime(start_year, 4, 1, 0, 0, 0)),
        ensure_indian(datetime(start_year + 1, 3, 31, 23, 59, 59)),
    )


# --- the periods inside a financial year ------------------------------------
#
# A handful of checklist rows fall due more than once a year, each occurrence a
# separate deadline with its own filing and evidence. checklist.json says which
# through `periodicity`; this turns that word into the windows for a given FY.
# Everything else has one period, the year itself, so callers need not branch.

QUARTERLY = "quarterly"
HALF_YEARLY = "half_yearly"
#: A row whose subject is an *occurrence* rather than a window of the calendar:
#: a board meeting, an AGM. Its periods depend on what the company actually
#: did, so `financial_year_periods` refuses to answer for one and
#: `ChecklistService.item_periods` derives them from the events on record.
PER_EVENT = "per_event"

#: Recognised values of a checklist item's `periodicity`. Absent or null means
#: annual.
PERIODICITIES = (QUARTERLY, HALF_YEARLY, PER_EVENT)

#: (code, first month, last month). Months are calendar months, and anything
#: before April belongs to the *second* calendar year of the FY - Q4 of 2024-25
#: is Jan-Mar 2025.
_PERIOD_MONTHS = {
    QUARTERLY: (("Q1", 4, 6), ("Q2", 7, 9), ("Q3", 10, 12), ("Q4", 1, 3)),
    HALF_YEARLY: (("H1", 4, 9), ("H2", 10, 3)),
}


@dataclass(frozen=True)
class Period:
    """One occurrence of a recurring checklist row, within one FY.

    `code` is the storage key - it joins the primary key of a saved auditor
    response - so it is a stable short string and never a formatted date.
    `label` is only ever shown.

    The last three are set only on a `per_event` row, where the occurrence is
    a board meeting or an AGM rather than a window of the calendar. They carry
    which event this line is about, so the roll-up can pick that event's
    obligations out by id instead of by date, and so the dashboard can say who
    put it on record. They default, which is what keeps every existing caller
    - and every calendar period - working unchanged.
    """

    code: str
    label: str
    start: datetime
    end: datetime
    event_id: int | None = None
    origin: str | None = None
    event_type: str | None = None


def _period_window(code: str, first_month: int, last_month: int,
                   start_year: int) -> Period:
    def calendar_year(month: int) -> int:
        return start_year if month >= 4 else start_year + 1

    start = ensure_indian(datetime(calendar_year(first_month), first_month, 1))
    end_year = calendar_year(last_month)
    last_day = calendar.monthrange(end_year, last_month)[1]
    end = ensure_indian(
        datetime(end_year, last_month, last_day, 23, 59, 59)
    )
    label = (
        f"{start:%b}–{end:%b} {end.year}"
        if start.year == end.year
        else f"{start:%b} {start.year}–{end:%b} {end.year}"
    )
    return Period(code=code, label=label, start=start, end=end)


#: Prefix on an occurrence key, so one is recognisable as such wherever it
#: turns up - a stored `period`, a query string, a directory of uploaded
#: evidence - without a lookup.
EVENT_PERIOD_PREFIX = "ev_"


def event_period_code(code: str, moment: datetime) -> str:
    """The storage key for one occurrence: `ev_bmfr_20250812T1430`.

    A natural key derived from the event's own uniqueness constraint
    (`uix_company_event`), not the event id. The auditor adds the 12 August
    board meeting today, next week's refresh finds the intimation filing, and
    the two have to be **the same line** with the auditor's answer still
    attached. An id would make them two.

    Minute resolution, and a short `code` from events.json rather than the full
    event type, so the key stays inside `secure_filename`'s alphabet and under
    30 characters - it is a primary key and also an evidence directory name.
    """
    return f"{EVENT_PERIOD_PREFIX}{code}_{ensure_indian(moment):%Y%m%dT%H%M}"


def is_event_period(period: str | None) -> bool:
    """Whether a period code names an occurrence rather than a calendar window."""
    return bool(period) and period.startswith(EVENT_PERIOD_PREFIX)


def financial_year_periods(label: str, periodicity: str | None = None) -> list[Period]:
    """The windows one checklist row is answered over, for this FY, in order.

    A row with no periodicity gets a single period covering the whole year, so
    the rest of the app has one shape to handle rather than two. The windows
    partition the FY exactly, which is what lets an obligation be filed into one
    of them by its event date and land in exactly one.

    A `per_event` row is refused rather than quietly given the year: its
    occurrences are the company's board meetings, which no function that knows
    only the FY can enumerate. Answering "one period, the whole year" would put
    every meeting the company held into a single answer slot, which is the bug
    this periodicity exists to fix.
    """
    if periodicity == PER_EVENT:
        raise ValueError(
            "a per_event row's periods depend on the company's events - "
            "ask ChecklistService.item_periods, not the calendar"
        )
    start_year = financial_year_start_year(label)
    months = _PERIOD_MONTHS.get(periodicity or "")
    if not months:
        start, end = financial_year_window(label)
        return [Period(code=ANNUAL_PERIOD, label=label, start=start, end=end)]
    return [
        _period_window(code, first, last, start_year)
        for code, first, last in months
    ]


def financial_year_of(date: datetime) -> str:
    """The FY a date falls in."""
    date = ensure_indian(date)
    return financial_year_label(date.year if date.month >= 4 else date.year - 1)


def financial_years_between(start_date: datetime, end_date: datetime) -> list[str]:
    """Every FY a company's tracked range touches, newest first.

    Newest first because that is the one an auditor almost always wants, and it
    makes the first entry the sensible default for the FY selector.
    """
    if start_date is None:
        return []
    first = financial_year_start_year(financial_year_of(start_date))
    last = financial_year_start_year(financial_year_of(end_date or get_indian_now()))
    if last < first:
        last = first
    return [financial_year_label(year) for year in range(last, first - 1, -1)]


def combine_search(results: dict) -> list[dict]:
    """One row per company across every directory that was searched.

    Takes `{exchange: [DirectoryEntry, ...]}` and keys on ISIN, the only
    identifier the exchanges agree on.

    `exchanges` and `codes` are lists, where this used to emit a `BSE`/`NSE`
    flag pair and a fixed `BSE_ID`/`BSE_SYMBOL`/`NSE_SYMBOL` column set. That
    is the whole difference: a third directory now needs no change here and
    none in the dropdown that renders these.

    The name comes from the first directory that lists the company. Callers
    pass registry order, so that is BSE's where both have it - as before.
    """
    entries: dict[str, dict] = {}
    for exchange, found in results.items():
        for entry in found or ():
            if not entry.isin:
                continue
            row = entries.get(entry.isin)
            if row is None:
                row = entries[entry.isin] = {
                    'ISIN': entry.isin,
                    'NAME': entry.name,
                    'exchanges': [],
                    'codes': [],
                }
            if exchange not in row['exchanges']:
                row['exchanges'].append(exchange)
            # The scrip code and the trading symbol are what an auditor
            # recognises the company by; both are shown, neither is required.
            for code in (entry.identifier, entry.symbol):
                if code and code not in row['codes']:
                    row['codes'].append(code)
    return list(entries.values())

def get_indian_now():
    return datetime.now(INDIA_TZ)


def ensure_indian(dt: datetime) -> datetime | None:
    """
    Ensure a datetime is timezone-aware in India timezone.
    - If `dt` is None, returns None.
    - If `dt` is naive, localize it to Asia/Kolkata.
    - If `dt` is aware, convert it to Asia/Kolkata.
    """
    if dt is None:
        return None
    if dt.tzinfo is None:
        # zoneinfo has no localize(): India has no DST, so attaching the zone is exact.
        return dt.replace(tzinfo=INDIA_TZ)
    else:
        return dt.astimezone(INDIA_TZ)