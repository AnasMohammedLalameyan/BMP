"""PostgreSQL persistence for the exchange pipeline (schema `exchange`, migration 015).

Replaces the previous implementation's SQLAlchemy `Database` for the methods the collection pipeline uses, with the same
names and the same rules, so `pipeline.py` reads like the old `EvidenceService`. The pipeline's domain objects
(`models.domain.Filing / Event / Obligation`) go in and come out; only this module knows the tables.

Every method runs in its own short transaction on the given `app.db.Database` as `actor` (the refresh worker uses the
privileged connection and the exchange-feed system user, decision D-E3), so it is safe to call from the pipeline's
worker threads. Rows are never deleted: the tables block it.
"""
from __future__ import annotations

import json
from datetime import date, datetime, timedelta

from psycopg.types.json import Jsonb

from app.exchange.collection import CollectionRun, DocumentExtraction, ExtractionStatus
from app.exchange.models.domain import ORIGIN_AUDITOR, ORIGIN_FEED, Event, Filing, Obligation
from app.exchange.models.listing import Listing
from app.exchange.util import ensure_indian, get_indian_now

SYSTEM_USER_EMAIL = "exchange-feed@system.internal"


def _json_default(value):
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    raise TypeError(f"not JSON serialisable: {type(value).__name__}")


def _jsonb(value):
    """Jsonb with datetimes written as ISO text (what the previous tool's JSON columns ended up holding)."""
    if value is None:
        return None
    return Jsonb(json.loads(json.dumps(value, default=_json_default)))


def _aware(value):
    if value is None:
        return None
    if isinstance(value, datetime):
        return ensure_indian(value)
    return ensure_indian(datetime(value.year, value.month, value.day))


def _filing(row) -> Filing:
    return Filing(company_id=row["company_id"], exchange=row["exchange"], filing_type=row["filing_type"],
                  filing_dissemination_datetime=_aware(row["disseminated_at"]),
                  filing_submission_datetime=_aware(row["submitted_at"]), headline=row["headline"],
                  document_url=row["document_url"], file_metadata=row["file_metadata"], raw_payload=row["raw_payload"],
                  filing_id=row["id"])


def _event(row) -> Event:
    return Event(company_id=row["company_id"], exchange=row["exchange"], event_type=row["event_type"],
                 event_datetime=_aware(row["event_at"]), source_filing_id=row["source_filing_id"],
                 event_metadata=row["event_metadata"] or {}, event_id=row["id"], origin=row["origin"],
                 created_by=row["created_by"], created_at=_aware(row["created_at"]), note=row["note"])


def _obligation(row, filings: dict[int, Filing]) -> Obligation:
    return Obligation(company_id=row["company_id"], obligation_type=row["obligation_type"],
                      regulation_id=row["regulation_id"], due_at=_aware(row["due_at"]), event_id=row["event_id"],
                      status=row["status"], obligation_id=row["id"],
                      evidence_filings=[filings[i] for i in (row["evidence_filing_ids"] or []) if i in filings])


FILING_COLS = ("id, company_id, exchange, filing_type, disseminated_at, submitted_at, headline, document_url, "
               "file_metadata, raw_payload")
EVENT_COLS = "id, company_id, exchange, event_type, event_at, source_filing_id, event_metadata, origin, created_by, " \
             "created_at, note"


class ExchangeStore:
    #: How far either side of an obligation's span a hand-entered event's evidence is looked for (as before).
    AUDITOR_EVIDENCE_WINDOW = timedelta(days=45)

    def __init__(self, db, actor: int):
        self.db = db
        self.actor = actor

    def _tx(self, readonly: bool = False):
        return self.db.tx(self.actor, readonly=readonly)

    # ------------------------------------------------------------------ system user
    @staticmethod
    def ensure_system_user(db) -> int:
        """The account the refresh worker writes as. Inactive, so it can never sign in. Created once, by the seed
        system user (or, failing that, the first admin) so the audit log names who created it."""
        with db.tx(None, readonly=True) as conn:
            row = conn.execute("SELECT id FROM core.app_user WHERE email = %s", (SYSTEM_USER_EMAIL,)).fetchone()
            if row:
                return row["id"]
            creator = conn.execute(
                """SELECT u.id FROM core.app_user u LEFT JOIN core.role r ON r.id = u.role_id
                   WHERE u.email = 'seed@system.internal' OR r.name = 'admin'
                   ORDER BY (u.email = 'seed@system.internal') DESC, u.id LIMIT 1""").fetchone()
        if creator is None:
            raise RuntimeError("no seed or admin user exists to create the exchange-feed system user")
        with db.tx(creator["id"]) as conn:
            return conn.execute(
                "INSERT INTO core.app_user (email, name, is_active) VALUES (%s, %s, false) RETURNING id",
                (SYSTEM_USER_EMAIL, "Exchange feed (system)")).fetchone()["id"]

    # ------------------------------------------------------------------ listings
    @staticmethod
    def _listing(row) -> Listing:
        return Listing(company_id=row["company_id"], exchange=row["exchange"], symbol=row["symbol"],
                       identifier=row["identifier"], name=row["name"], index=row["segment"], isin=row.get("isin"),
                       listing_id=row["id"], tracked_from=row["tracked_from"])

    def listings_for_company(self, company_id: int) -> list[Listing]:
        with self._tx(readonly=True) as conn:
            rows = conn.execute(
                """SELECT l.*, c.isin FROM exchange.company_listing l JOIN core.company c ON c.id = l.company_id
                   WHERE l.company_id = %s AND NOT l.is_archived AND NOT c.is_archived ORDER BY l.exchange""",
                (company_id,)).fetchall()
        return [self._listing(r) for r in rows]

    def companies_with_listings(self) -> list[int]:
        with self._tx(readonly=True) as conn:
            return [r["company_id"] for r in conn.execute(
                """SELECT DISTINCT l.company_id FROM exchange.company_listing l JOIN core.company c ON c.id = l.company_id
                   WHERE NOT l.is_archived AND NOT c.is_archived ORDER BY 1""").fetchall()]

    # ------------------------------------------------------------------ directory (public lists)
    def replace_directory(self, exchange: str, entries) -> dict:
        """Upsert the exchange's company list; companies no longer on it are marked inactive (never deleted)."""
        now = get_indian_now()
        with self._tx() as conn:
            with conn.cursor() as cur:
                cur.executemany(
                    """INSERT INTO exchange.listed_company (exchange, identifier, isin, symbol, name, segment, is_active,
                                                           refreshed_at)
                       VALUES (%s, %s, %s, %s, %s, %s, true, %s)
                       ON CONFLICT (exchange, identifier) DO UPDATE SET isin = EXCLUDED.isin, symbol = EXCLUDED.symbol,
                           name = EXCLUDED.name, segment = EXCLUDED.segment, is_active = true,
                           refreshed_at = EXCLUDED.refreshed_at""",
                    [(exchange, e.identifier, e.isin, e.symbol, e.name or "", e.index, now) for e in entries])
            gone = conn.execute(
                """UPDATE exchange.listed_company SET is_active = false
                   WHERE exchange = %s AND is_active AND refreshed_at < %s""", (exchange, now)).rowcount
        return {"exchange": exchange, "listed": len(entries), "delisted": gone}

    # ------------------------------------------------------------------ cursors and runs
    def get_cursor(self, listing: Listing, source_id: str):
        with self._tx(readonly=True) as conn:
            return conn.execute("SELECT * FROM exchange.source_cursor WHERE listing_id = %s AND source_id = %s",
                                (listing.listing_id, source_id)).fetchone()

    def add_cursor(self, listing: Listing, source_id: str, start: datetime) -> dict:
        with self._tx() as conn:
            conn.execute(
                """INSERT INTO exchange.source_cursor (company_id, listing_id, source_id, cursor_at, next_attempt_at)
                   VALUES (%s, %s, %s, %s, %s) ON CONFLICT (listing_id, source_id) DO NOTHING""",
                (listing.company_id, listing.listing_id, source_id, start, start))
            return conn.execute("SELECT * FROM exchange.source_cursor WHERE listing_id = %s AND source_id = %s",
                                (listing.listing_id, source_id)).fetchone()

    def update_cursor(self, cursor_id: int, cursor_at: datetime, next_attempt_at: datetime) -> None:
        with self._tx() as conn:
            conn.execute("UPDATE exchange.source_cursor SET cursor_at = %s, next_attempt_at = %s WHERE id = %s",
                         (cursor_at, next_attempt_at, cursor_id))

    def add_collection_run(self, listing: Listing, run: CollectionRun) -> None:
        with self._tx() as conn:
            conn.execute(
                """INSERT INTO exchange.collection_run (company_id, listing_id, source_id, started_at, status,
                                                       record_count, error)
                   VALUES (%s, %s, %s, %s, %s, %s, %s)""",
                (listing.company_id, listing.listing_id, run.source_id, run.started_at, run.status, run.record_count,
                 (run.error or None) and str(run.error)[:2000]))

    def get_latest_collection_runs(self, company_id: int) -> dict[str, CollectionRun]:
        """The most recent run per source for this company (source ids already name their exchange)."""
        with self._tx(readonly=True) as conn:
            rows = conn.execute(
                """SELECT DISTINCT ON (source_id) * FROM exchange.collection_run WHERE company_id = %s
                   ORDER BY source_id, started_at DESC, id DESC""", (company_id,)).fetchall()
        return {r["source_id"]: CollectionRun(company_id=r["company_id"], source_id=r["source_id"],
                                              started_at=_aware(r["started_at"]), status=r["status"],
                                              record_count=r["record_count"], error=r["error"], run_id=r["id"])
                for r in rows}

    def get_unverified_source_ids(self, company_id: int, known_source_ids=()) -> frozenset[str]:
        """Sources whose latest run did not tell us what the company filed, plus those that have NEVER run: an absence
        of evidence from either is not evidence of a violation."""
        runs = self.get_latest_collection_runs(company_id)
        unverified = {sid for sid, run in runs.items() if not run.verified}
        unverified.update(sid for sid in known_source_ids if sid not in runs)
        return frozenset(unverified)

    # ------------------------------------------------------------------ document extractions
    def get_document_extractions(self, source_id: str, urls, prompt_fingerprint: str) -> dict[str, DocumentExtraction]:
        urls = [u for u in set(urls or ()) if u]
        if not urls:
            return {}
        with self._tx(readonly=True) as conn:
            rows = conn.execute(
                """SELECT * FROM exchange.document_extraction
                   WHERE source_id = %s AND prompt_fingerprint = %s AND document_url = ANY(%s)""",
                (source_id, prompt_fingerprint, urls)).fetchall()
        return {r["document_url"]: DocumentExtraction(
            source_id=r["source_id"], document_url=r["document_url"], prompt_fingerprint=r["prompt_fingerprint"],
            status=ExtractionStatus(r["status"]), metadata=r["extracted_metadata"] or {},
            extracted_at=_aware(r["extracted_at"])) for r in rows}

    def add_document_extractions(self, extractions: list[DocumentExtraction]) -> None:
        """Upsert: two companies can link the same document (a market-wide notice)."""
        if not extractions:
            return
        now = get_indian_now()
        with self._tx() as conn:
            with conn.cursor() as cur:
                cur.executemany(
                    """INSERT INTO exchange.document_extraction (source_id, document_url, prompt_fingerprint, status,
                                                                extracted_metadata, extracted_at)
                       VALUES (%s, %s, %s, %s, %s, %s)
                       ON CONFLICT (source_id, document_url, prompt_fingerprint) DO UPDATE
                       SET status = EXCLUDED.status, extracted_metadata = EXCLUDED.extracted_metadata,
                           extracted_at = EXCLUDED.extracted_at""",
                    [(e.source_id, e.document_url, e.prompt_fingerprint, ExtractionStatus(e.status).value,
                      _jsonb(dict(e.metadata or {})), e.extracted_at or now) for e in extractions])

    # ------------------------------------------------------------------ filings
    def add_filings(self, listing: Listing, filings: list[Filing]) -> list[Filing]:
        """Insert the filings not already on record (same company, exchange, type, submission and dissemination time,
        as before). Returns the new ones."""
        new = []
        with self._tx() as conn:
            for f in filings:
                submitted = _aware(f.filing_submission_datetime)
                disseminated = _aware(f.filing_dissemination_datetime)
                exists = conn.execute(
                    """SELECT 1 FROM exchange.filing WHERE company_id = %s AND exchange = %s AND filing_type = %s
                       AND submitted_at IS NOT DISTINCT FROM %s AND disseminated_at = %s LIMIT 1""",
                    (listing.company_id, f.exchange, f.filing_type, submitted, disseminated)).fetchone()
                if exists:
                    continue
                row = conn.execute(
                    f"""INSERT INTO exchange.filing (company_id, listing_id, exchange, filing_type, disseminated_at,
                                                    submitted_at, headline, document_url, file_metadata, raw_payload)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING {FILING_COLS}""",
                    (listing.company_id, listing.listing_id, f.exchange, f.filing_type, disseminated, submitted,
                     f.headline, f.document_url, _jsonb(f.file_metadata), _jsonb(f.raw_payload))).fetchone()
                new.append(_filing(row))
        return new

    def get_filings_since(self, company_id: int, start: datetime) -> list[Filing]:
        with self._tx(readonly=True) as conn:
            rows = conn.execute(f"SELECT {FILING_COLS} FROM exchange.filing WHERE company_id = %s AND submitted_at >= %s",
                                (company_id, start)).fetchall()
        return [_filing(r) for r in rows]

    # ------------------------------------------------------------------ events and obligations
    def _listing_id(self, conn, company_id: int, exchange: str) -> int | None:
        row = conn.execute("SELECT id FROM exchange.company_listing WHERE company_id = %s AND exchange = %s "
                           "AND NOT is_archived", (company_id, exchange)).fetchone()
        return row["id"] if row else None

    def add_event(self, event: Event) -> Event | None:
        """Insert this event, or reconcile it onto one already on record (as before).

        A feed event matching an auditor's hand-entered one UPDATES that one instead of inserting a second; the match is
        on the calendar date (India time), because the auditor types 14:30 and the feed says 14:32. The auditor's own
        datetime survives the merge: it is the occurrence key their answers are filed under.
        """
        at = _aware(event.event_datetime)
        with self._tx() as conn:
            exact = conn.execute(
                """SELECT * FROM exchange.event WHERE company_id = %s AND event_type = %s AND event_at = %s
                   AND exchange = %s AND NOT is_archived""",
                (event.company_id, event.event_type, at, event.exchange)).fetchone()
            if exact is not None:
                if event.origin == ORIGIN_FEED and exact["origin"] == ORIGIN_AUDITOR:
                    self._attach_source_filing(conn, exact, event)
                return None
            if event.origin == ORIGIN_FEED:
                same_day = conn.execute(
                    """SELECT * FROM exchange.event WHERE company_id = %s AND event_type = %s AND exchange = %s
                       AND origin = 'auditor' AND NOT is_archived
                       AND (event_at AT TIME ZONE 'Asia/Kolkata')::date = %s LIMIT 1""",
                    (event.company_id, event.event_type, event.exchange, at.date())).fetchone()
                if same_day is not None:
                    self._attach_source_filing(conn, same_day, event)
                    return None
            listing_id = self._listing_id(conn, event.company_id, event.exchange)
            if listing_id is None:
                return None
            row = conn.execute(
                f"""INSERT INTO exchange.event (company_id, listing_id, exchange, event_type, event_at, source_filing_id,
                                               event_metadata, origin, created_by, note)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING {EVENT_COLS}""",
                (event.company_id, listing_id, event.exchange, event.event_type, at, event.source_filing_id,
                 _jsonb(event.event_metadata), event.origin or ORIGIN_FEED, event.created_by, event.note)).fetchone()
        return _event(row)

    @staticmethod
    def _attach_source_filing(conn, row, event: Event) -> None:
        merged = dict(row["event_metadata"] or {})
        merged.update(event.event_metadata or {})
        conn.execute("UPDATE exchange.event SET source_filing_id = coalesce(%s, source_filing_id), event_metadata = %s "
                     "WHERE id = %s", (event.source_filing_id, _jsonb(merged), row["id"]))

    def add_events(self, events: list[Event]) -> list[Event]:
        return [e for e in (self.add_event(ev) for ev in events) if e is not None]

    def get_events(self, company_id: int, start: datetime | None = None) -> list[Event]:
        """Events with their obligations and each obligation's evidence filings (archived ones left out)."""
        with self._tx(readonly=True) as conn:
            sql = f"SELECT {EVENT_COLS} FROM exchange.event WHERE company_id = %s AND NOT is_archived"
            params: list = [company_id]
            if start is not None:
                sql += " AND event_at >= %s"
                params.append(start)
            events = [_event(r) for r in conn.execute(sql + " ORDER BY event_at, id", params).fetchall()]
            if not events:
                return []
            obl = conn.execute("SELECT * FROM exchange.obligation WHERE event_id = ANY(%s) AND NOT is_archived "
                               "ORDER BY id", ([e.event_id for e in events],)).fetchall()
            ids = sorted({i for o in obl for i in (o["evidence_filing_ids"] or [])})
            filings = {r["id"]: _filing(r) for r in conn.execute(
                f"SELECT {FILING_COLS} FROM exchange.filing WHERE id = ANY(%s)", (ids,)).fetchall()} if ids else {}
        by_event: dict[int, list] = {}
        for o in obl:
            by_event.setdefault(o["event_id"], []).append(_obligation(o, filings))
        for e in events:
            e.obligations = by_event.get(e.event_id, [])
            for o in e.obligations:
                o.event = e
        return events

    def update_events(self, events: list[Event]) -> None:
        """Saves event metadata and inserts the obligations newly appended by assign_obligations; never changes an
        existing obligation (as before)."""
        with self._tx() as conn:
            for event in events:
                if event.event_id is None:
                    continue
                conn.execute("UPDATE exchange.event SET event_metadata = %s WHERE id = %s",
                             (_jsonb(event.event_metadata), event.event_id))
                for o in event.obligations:
                    if o.obligation_id is not None:
                        continue
                    conn.execute(
                        """INSERT INTO exchange.obligation (company_id, event_id, obligation_type, regulation_id, due_at,
                                                           status)
                           VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT (event_id, obligation_type) DO NOTHING""",
                        (o.company_id, event.event_id, o.obligation_type, o.regulation_id, _aware(o.due_at), o.status))

    def update_obligation(self, obligation: Obligation) -> None:
        ids = [f.filing_id for f in obligation.evidence_filings if f.filing_id is not None]
        with self._tx() as conn:
            conn.execute("UPDATE exchange.obligation SET status = %s, evidence_filing_ids = %s, checked_at = now() "
                         "WHERE id = %s", (obligation.status, ids, obligation.obligation_id))

    def select_filings_for_obligation(self, obligation: Obligation, obligation_def) -> list[Filing]:
        """The filings that can evidence this obligation (as before): matched on the event's metadata for a feed or
        calendar event; by a date window cut short by the neighbouring occurrences for an auditor's event."""
        with self._tx(readonly=True) as conn:
            event = conn.execute("SELECT * FROM exchange.event WHERE id = %s", (obligation.event_id,)).fetchone()
            if not event:
                return []
            evidence = obligation_def.evidence.get(event["exchange"])
            if evidence is None or not evidence.source_id:
                return []
            if event["origin"] == ORIGIN_AUDITOR:
                return self._select_by_window(conn, obligation, evidence, event)
            metadata = event["event_metadata"] or {}
            keys = evidence.result_key if isinstance(evidence.result_key, (list, tuple)) else [evidence.result_key]
            sql = (f"SELECT {FILING_COLS} FROM exchange.filing WHERE company_id = %s AND exchange = %s "
                   f"AND filing_type = %s")
            params: list = [obligation.company_id, event["exchange"], evidence.source_id]
            for key in keys:
                value = metadata.get(key)
                if value is None:              # SQL NULL = NULL is never true: no filing can match (as before)
                    return []
                sql += " AND file_metadata -> %s = %s::jsonb"
                params += [key, json.dumps(value, default=_json_default)]
            return [_filing(r) for r in conn.execute(sql, params).fetchall()]

    def _select_by_window(self, conn, obligation, evidence, event) -> list[Filing]:
        moments = [m for m in (_aware(event["event_at"]), _aware(obligation.due_at)) if m is not None]
        if not moments:
            return []
        start = min(moments) - self.AUDITOR_EVIDENCE_WINDOW
        end = max(moments) + self.AUDITOR_EVIDENCE_WINDOW
        moment = _aware(event["event_at"])
        for sib in conn.execute(
                """SELECT event_at FROM exchange.event WHERE company_id = %s AND exchange = %s AND event_type = %s
                   AND id <> %s AND NOT is_archived""",
                (event["company_id"], event["exchange"], event["event_type"], event["id"])).fetchall():
            other = _aware(sib["event_at"])
            if other < moment:
                start = max(start, other)
            elif other > moment:
                end = min(end, other)
        rows = conn.execute(
            f"""SELECT {FILING_COLS} FROM exchange.filing WHERE company_id = %s AND exchange = %s AND filing_type = %s
                AND coalesce(submitted_at, disseminated_at) BETWEEN %s AND %s""",
            (obligation.company_id, event["exchange"], evidence.source_id, start, end)).fetchall()
        return [_filing(r) for r in rows]

    # ------------------------------------------------------------------ calendar events
    def get_time_generation(self, listing: Listing):
        with self._tx(readonly=True) as conn:
            row = conn.execute("SELECT last_generated_at FROM exchange.time_event_generation WHERE listing_id = %s",
                               (listing.listing_id,)).fetchone()
        return _aware(row["last_generated_at"]) if row else None

    def set_time_generation(self, listing: Listing, at: datetime) -> None:
        with self._tx() as conn:
            conn.execute(
                """INSERT INTO exchange.time_event_generation (company_id, listing_id, last_generated_at)
                   VALUES (%s, %s, %s) ON CONFLICT (listing_id) DO UPDATE SET last_generated_at = EXCLUDED.last_generated_at""",
                (listing.company_id, listing.listing_id, at))

    # ------------------------------------------------------------------ refresh jobs
    def claim_next_job(self):
        """The oldest queued job, marked running. SKIP LOCKED so two workers never take the same job."""
        with self._tx() as conn:
            row = conn.execute(
                """SELECT * FROM exchange.refresh_job WHERE status = 'queued' ORDER BY requested_at, id
                   LIMIT 1 FOR UPDATE SKIP LOCKED""").fetchone()
            if row is None:
                return None
            conn.execute("UPDATE exchange.refresh_job SET status = 'running', started_at = now() WHERE id = %s",
                         (row["id"],))
            return row

    def update_job_progress(self, job_id: int, progress: dict) -> None:
        with self._tx() as conn:
            conn.execute("UPDATE exchange.refresh_job SET progress = %s WHERE id = %s", (_jsonb(progress), job_id))

    def finish_job(self, job_id: int, ok: bool, error: str | None = None, progress: dict | None = None) -> None:
        with self._tx() as conn:
            conn.execute(
                """UPDATE exchange.refresh_job SET status = %s, finished_at = now(), error = %s,
                       progress = coalesce(%s, progress) WHERE id = %s""",
                ("done" if ok else "failed", error, _jsonb(progress), job_id))

    def fail_stale_jobs(self, older_than: timedelta = timedelta(hours=2)) -> int:
        """Jobs left 'running' by a worker that died: marked failed so the company can be refreshed again."""
        with self._tx() as conn:
            return conn.execute(
                """UPDATE exchange.refresh_job SET status = 'failed', finished_at = now(),
                       error = 'The refresh worker stopped before finishing.'
                   WHERE status = 'running' AND started_at < now() - %s""", (older_than,)).rowcount
