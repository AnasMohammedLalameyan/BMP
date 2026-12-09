"""Load the firm's resolution library into core.model_resolution (migration 016) as built-in items.

  * the 98 docket resolutions in Files_shared_by_bmp/supporting files/resolutions-master.js (the JSON array assigned to
    window.RESOLUTION_DOCKET; titles title-cased as the client's app does)       -> source 'docket'
  * the firm's built-ins that live in app.js: the 3 Routine items and the 5 CSR Committee items, extracted to
    app/drafting/data/firm_builtins.json by tests/drafting/tools/extract_builtins.js -> source 'builtin'

Idempotent: an item whose normalised title is already a built-in is skipped, so re-running adds nothing.
The client's folder is only read, never changed.

Usage:  python scripts/import_resolution_docket.py            (uses DATABASE_URL, the owner login, from .env)
        python scripts/import_resolution_docket.py --dry-run  (count only)
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE))

DOCKET = BASE / "Files_shared_by_bmp" / "supporting files" / "resolutions-master.js"


def docket_items(path: Path = DOCKET) -> list[dict]:
    text = path.read_text(encoding="utf-8")
    start, end = text.index("["), text.rindex("]")
    return json.loads(text[start:end + 1])


def library_rows() -> list[dict]:
    from app.drafting.agenda_rules import firm_builtins
    from app.drafting.fmt import smart_title_case
    rows = []
    for r in docket_items():
        rows.append({"title": smart_title_case(str(r.get("title") or "")).strip(), "category": r.get("cat") or "General",
                     "kind": r.get("type") if r.get("type") in ("Resolution", "Noting", "Special") else "Resolution",
                     "notice_preamble": r.get("noticePreamble") or None, "minutes_preamble": r.get("minutesPreamble") or None,
                     "body": r.get("body") or None, "tables": r.get("tables") or [], "source": "docket"})
    fb = firm_builtins()
    for r in fb["routine"] + fb["csr_committee"]:
        rows.append({"title": r["title"].strip(), "category": r.get("cat") or "General",
                     "kind": r.get("type") if r.get("type") in ("Resolution", "Noting", "Special") else "Resolution",
                     "notice_preamble": r.get("noticePreamble") or None, "minutes_preamble": r.get("minutesPreamble") or None,
                     "body": r.get("body") or None, "tables": r.get("tables") or [], "source": "builtin"})
    return rows


def load(conn) -> dict:
    """Insert the built-ins that are not there yet. `conn` must have app.current_user_id set (the audit trigger)."""
    from psycopg.types.json import Jsonb
    from app.drafting.resolutions import title_key
    added = {"docket": 0, "builtin": 0}
    skipped = 0
    for r in library_rows():
        exists = conn.execute("SELECT 1 FROM core.model_resolution WHERE is_builtin AND NOT is_archived AND title_key = %s",
                              (title_key(r["title"]),)).fetchone()
        if exists:
            skipped += 1
            continue
        conn.execute("""INSERT INTO core.model_resolution (title, category, kind, notice_preamble, minutes_preamble, body,
                                                           resolution_tables, source, is_builtin)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, true)""",
                     (r["title"], r["category"], r["kind"], r["notice_preamble"], r["minutes_preamble"], r["body"],
                      Jsonb(r["tables"]), r["source"]))
        added[r["source"]] += 1
    return {"added": added, "skipped": skipped}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    rows = library_rows()
    print(f"{sum(1 for r in rows if r['source'] == 'docket')} docket + {sum(1 for r in rows if r['source'] == 'builtin')} firm built-ins read")
    if args.dry_run:
        return 0
    import psycopg
    from psycopg.rows import dict_row
    from dotenv import load_dotenv
    load_dotenv(BASE / ".env")
    url = (os.environ.get("DATABASE_URL") or "").replace("postgresql+psycopg://", "postgresql://")
    if not url:
        print("ERROR: DATABASE_URL is not set in .env")
        return 1
    with psycopg.connect(url, row_factory=dict_row) as conn:
        actor = conn.execute("SELECT id FROM core.app_user WHERE NOT is_archived ORDER BY (email = 'admin@bmpco.in') DESC, id LIMIT 1").fetchone()
        conn.execute("SELECT set_config('app.current_user_id', %s, true)", (str(actor["id"]) if actor else "0",))
        result = load(conn)
        conn.commit()
        total = conn.execute("SELECT source, count(*) AS n FROM core.model_resolution WHERE is_builtin AND NOT is_archived "
                             "GROUP BY source ORDER BY source").fetchall()
    print(f"added {result['added']}, skipped {result['skipped']} already present; built-ins now: "
          + ", ".join(f"{r['source']} {r['n']}" for r in total))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
