"""The exchange refresh worker. Runs OUTSIDE the web app (one process, so one set of per-host request budgets).

    python -m app.exchange.refresh --watch                 # the service: queued jobs + the daily run + the company lists
    python -m app.exchange.refresh --company 3 --force     # one company now (what the dashboard's Refresh queues)
    python -m app.exchange.refresh --all                   # every listed company, sources that are due
    python -m app.exchange.refresh --jobs                  # process queued jobs once, then exit
    python -m app.exchange.refresh --directory             # download the BSE/NSE company lists into exchange.listed_company

Needs DATABASE_URL_PRIVILEGED (or DATABASE_URL): the worker writes for every company (decision D-E3). It writes as the
inactive system user exchange-feed@system.internal, created on first run.

Settings (.env):
  EXCHANGE_SOURCES   exchanges to collect, default "BSE,NSE" (e.g. "BSE" if NSE blocks the server)
  EXCHANGE_DAILY_AT  hour of the daily run in --watch mode, India time, default 2
  EXCHANGE_AI_*      see app/exchange/api_requests.py (off by default)
"""
from __future__ import annotations

import argparse
import logging
import os
import signal
import threading
from concurrent.futures import ThreadPoolExecutor

from app.config import Settings
from app.db import Database
from app.exchange.api_requests import AI, build_clients
from app.exchange.config_validation import validate_config
from app.exchange.egress import EgressScheduler
from app.exchange.models.models import EventDefinition
from app.exchange.paths import resource_path
from app.exchange.pipeline import RefreshPipeline
from app.exchange.sources import load_source_list
from app.exchange.store import ExchangeStore
from app.exchange.util import get_indian_now

log = logging.getLogger("bmp.exchange")

JOB_POLL_SECONDS = 10


def load_config():
    """sources.json and events.json, cross-checked: a mis-wired pair refuses to start rather than produce a confidently
    wrong verdict (ConfigError)."""
    sources = load_source_list(resource_path("sources.json"))
    events = EventDefinition.load_events_from_file(resource_path("events.json"))
    validate_config(sources, events)
    return sources, events


def enabled_exchanges() -> list[str]:
    raw = os.environ.get("EXCHANGE_SOURCES") or "BSE,NSE"
    return [x.strip().upper() for x in raw.split(",") if x.strip()]


class Worker:
    def __init__(self, settings: Settings | None = None, db: Database | None = None):
        settings = settings or Settings.load()
        if db is None:
            if not settings.db_privileged:
                raise SystemExit("DATABASE_URL_PRIVILEGED (or DATABASE_URL) must be set for the exchange worker")
            db = Database(settings.db_privileged, name="exchange", min_size=1, max_size=10)
            db.open()
            self._own_db = True
        else:
            self._own_db = False
        self.db = db
        self.actor = ExchangeStore.ensure_system_user(db)
        self.store = ExchangeStore(db, self.actor)
        self.sources, self.events = load_config()
        self.egress = EgressScheduler()
        self.clients = build_clients(self.egress, exchanges=enabled_exchanges())
        self.ai = AI()
        self.ai_pool = ThreadPoolExecutor(max_workers=4) if self.ai.enabled else None
        self.pipeline = RefreshPipeline(self.store, self.clients, self.ai, self.events, self.sources, self.egress,
                                        self.ai_pool)
        self.stop = threading.Event()

    def close(self) -> None:
        if self.ai_pool:
            self.ai_pool.shutdown(wait=False)
        try:
            self.egress.close()
        except Exception:                                                       # noqa: BLE001
            pass
        if self._own_db:
            self.db.close()

    # ---- work
    def refresh_company(self, company_id: int, force: bool = False, on_progress=None) -> dict:
        result = self.pipeline.refresh_company(company_id, force=force, on_progress=on_progress)
        log.info("exchange refresh company=%s attempted=%s failed=%s", company_id, result["attempted"],
                 len(result["failed"]))
        return result

    def refresh_all(self, force: bool = False) -> dict:
        done, errors = 0, {}
        for company_id in self.store.companies_with_listings():
            if self.stop.is_set():
                break
            try:
                self.refresh_company(company_id, force=force)
                done += 1
            except Exception as exc:                                            # noqa: BLE001
                log.exception("exchange refresh failed company=%s", company_id)
                errors[str(company_id)] = type(exc).__name__
        return {"companies": done, "errors": errors}

    def refresh_directory(self) -> list[dict]:
        out = []
        for code, client in self.clients.items():
            entries = client.directory.refresh()
            if entries:
                out.append(self.store.replace_directory(code, entries))
            else:
                out.append({"exchange": code, "listed": 0, "error": "the company list could not be downloaded"})
        return out

    def run_jobs_once(self) -> int:
        """Process every queued job. A job is a person's Refresh, so it is forced."""
        ran = 0
        self.store.fail_stale_jobs()
        while not self.stop.is_set():
            job = self.store.claim_next_job()
            if job is None:
                return ran
            progress: dict = {}

            def report(**fields):
                progress.update(fields)
                self.store.update_job_progress(job["id"], progress)

            try:
                if job["company_id"] is None:
                    summary = self.refresh_all()
                else:
                    summary = self.refresh_company(job["company_id"], force=True, on_progress=report)
                progress["summary"] = summary
                self.store.finish_job(job["id"], ok=True, progress=progress)
            except Exception as exc:                                            # noqa: BLE001
                log.exception("exchange refresh job %s failed", job["id"])
                self.store.finish_job(job["id"], ok=False, error=f"The refresh failed ({type(exc).__name__}).",
                                      progress=progress)
            ran += 1
        return ran

    def watch(self) -> None:
        """The service loop: queued jobs every few seconds; once a day the company lists and every listed company."""
        daily_hour = int(os.environ.get("EXCHANGE_DAILY_AT") or 2)
        last_daily = None
        log.info("exchange worker started (exchanges=%s, ai=%s)", ",".join(self.clients), self.ai.enabled)
        while not self.stop.is_set():
            try:
                self.run_jobs_once()
                now = get_indian_now()
                if now.hour >= daily_hour and last_daily != now.date():
                    last_daily = now.date()
                    log.info("exchange daily run: directory %s", self.refresh_directory())
                    log.info("exchange daily run: %s", self.refresh_all())
            except Exception:                                                   # noqa: BLE001
                log.exception("exchange worker loop error (continuing)")
            self.stop.wait(JOB_POLL_SECONDS)


def main(argv=None) -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    p = argparse.ArgumentParser(description="BMP exchange (BSE/NSE) refresh worker")
    g = p.add_mutually_exclusive_group(required=True)
    g.add_argument("--watch", action="store_true", help="run as the service")
    g.add_argument("--company", type=int, help="refresh one company (core.company id)")
    g.add_argument("--all", action="store_true", help="refresh every listed company")
    g.add_argument("--jobs", action="store_true", help="process queued refresh jobs once")
    g.add_argument("--directory", action="store_true", help="download the BSE/NSE company lists")
    p.add_argument("--force", action="store_true", help="ignore the once-a-day gate")
    args = p.parse_args(argv)
    worker = Worker()
    signal.signal(signal.SIGTERM, lambda *_: worker.stop.set())
    signal.signal(signal.SIGINT, lambda *_: worker.stop.set())
    try:
        if args.watch:
            worker.watch()
        elif args.company:
            print(worker.refresh_company(args.company, force=args.force))
        elif args.all:
            print(worker.refresh_all(force=args.force))
        elif args.jobs:
            print({"jobs": worker.run_jobs_once()})
        elif args.directory:
            print(worker.refresh_directory())
    finally:
        worker.close()


if __name__ == "__main__":
    main()
