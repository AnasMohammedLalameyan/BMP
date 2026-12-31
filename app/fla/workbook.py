"""The return as an Excel workbook in the firm's layout: Sections 1 to 4, ready to copy into RBI's FLAIR portal.

Each investor and overseas company has its own amounts; where there are several, their total comes first."""
from __future__ import annotations

import io
from decimal import Decimal

from . import form

SHARES, MONEY, PERCENT = "#,##0", "#,##0.0000", "0.00####"


def write(row: dict, parties: list[dict], work: dict) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, Side
    y, values = row["year_end"], work["values"]
    point, flow = (f"End March {y - 1}", f"End March {y}"), (f"April - March {y - 1}", f"April - March {y}")
    thin, bold = Side(style="thin"), Font(name="Calibri", size=11, bold=True)
    box = Border(left=thin, right=thin, top=thin, bottom=thin)
    wb = Workbook()
    wb.remove(wb.active)

    class Sheet:
        def __init__(self, name: str, title: str, widths: tuple):
            self.ws, self.n = wb.create_sheet(name), 0
            for col, w in zip("ABCDE", widths):
                self.ws.column_dimensions[col].width = w
            self.title(title)
            self.n += 1

        def title(self, text: str) -> None:
            self.n += 1
            c = self.ws.cell(self.n, 1)
            c.value, c.font, c.data_type = text, bold, "s"

        def line(self, *cells, head: bool = False, strong: bool = False, fmt: str = MONEY) -> None:
            self.n += 1
            for i, v in enumerate(cells, 1):
                c = self.ws.cell(self.n, i)
                c.border = box
                if isinstance(v, Decimal):
                    c.value, c.number_format = v, fmt
                elif v is not None:
                    c.value, c.data_type = str(v), "s"                                      # never a formula, whatever it starts with
                c.alignment = Alignment(horizontal="center" if head else None if isinstance(v, Decimal) else "left", vertical="center" if head else "top", wrap_text=not isinstance(v, Decimal))
                if head or strong:
                    c.font = bold

        def table(self, rows: list[dict], store: dict, heads: tuple, prefix: str = "", first: str = "Type of capital (INR lakh)", currency: str | None = None) -> None:
            self.line(first, *heads, head=True)
            if currency is not None:
                self.line("3.1 Reported foreign currency", currency or None, currency or None)
            for r in rows:
                self.line(r["label"], *(store.get(f"{prefix}{r['id']}.{c}") for c in form.AMOUNTS), strong="calc" in r, fmt=SHARES if r.get("whole") else MONEY)
            self.n += 1

    def single(sheet: Sheet, key: str) -> None:
        v = row["figures"].get(key)
        kind = form.SINGLES[key]["type"]
        sheet.line(form.SINGLES[key]["label"], Decimal(v) if v and kind != "month" else v, fmt=PERCENT if kind == "pct" else SHARES)

    s = Sheet("Section 1", "Section 1 - Identification of the Indian company", (6, 54, 50))
    for n, (label, v) in enumerate([("Year (latest financial year)", form.year_text(y))] + [(f["label"], row["particulars"].get(f["id"])) for f in form.PARTICULARS], 1):
        s.line(Decimal(n), label, v, fmt="0")

    s = Sheet("Section 2", "Section 2 - Financial details", (62, 17, 17, 17, 17))
    for b in form.SECTION2:
        s.title(b["title"])
        names = flow if b.get("flow") else point
        if b.get("shares"):
            s.line("Item", "Number of shares", None, "Amount in INR lakh", None, head=True)
            s.line(None, *names, *names, head=True)
            for area in (f"A{s.n - 1}:A{s.n}", f"B{s.n - 1}:C{s.n - 1}", f"D{s.n - 1}:E{s.n - 1}"):
                s.ws.merge_cells(area)
            for r in b["rows"]:
                s.line(r["label"], *(values.get(f"{r['id']}.{c}") for c in form.SHARES + form.AMOUNTS), strong="calc" in r or "pct" in r)
                for c in s.ws[s.n][1:3]:
                    c.number_format = SHARES
                if "pct" in r:
                    for c in s.ws[s.n][3:5]:
                        c.number_format = PERCENT
        else:
            s.line("Item", *names, head=True)
            for r in b["rows"]:
                s.line(r["label"], *(values.get(f"{r['id']}.{c}") for c in form.AMOUNTS), strong="calc" in r, fmt=SHARES if r.get("whole") else MONEY)
        s.n += 1

    for name, sec, title in (("Section 3", "s3", "Section 3 - Foreign liabilities"), ("Section 4", "s4", "Section 4 - Foreign assets")):
        s = Sheet(name, title, (62, 20, 17, 17))
        for key, x in form.SINGLES.items():
            if x["section"] == sec and x["type"] == "month":
                single(s, key)
        s.n += 1
        for kind, shape in form.PARTIES.items():
            if shape["section"] != sec:
                continue
            mine = [p for p in parties if p["kind"] == kind]
            s.title(shape["title"])
            s.line("Number", Decimal(len(mine)), fmt="0")
            if not mine:
                s.n += 1
                continue
            s.line("Country" if shape["by_country"] else "Name", "Country", *(f"% {p}" for p in point), head=True)
            for p in mine:
                s.line(p["name"] or p["country"], p["country"], p["pct_prev"], p["pct_cur"], fmt=PERCENT)
            s.n += 1
            if len(mine) > 1:
                s.title("Total of all of them")
                s.table(shape["rows"], work["sums"][kind], point, "cap.")
            for p in mine:
                s.title(p["name"] or p["country"])
                if shape["accounts"]:
                    s.table(shape["accounts"], work["parties"][p["id"]], point, "acc.", "Its accounts (in its currency)", p["figures"].get("currency", ""))
                s.table(shape["rows"], work["parties"][p["id"]], point, "cap.")
        for b in form.BLOCKS[sec]:
            s.title(b["title"])
            for key, x in form.SINGLES.items():
                if x["section"] == sec and x["type"] != "month" and b["id"] in ("pfIn", "pfAbroad"):
                    single(s, key)
            s.table(b["rows"], values, point, f"{b['id']}.")
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
