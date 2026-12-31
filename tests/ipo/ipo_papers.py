"""Invented papers for the share capital tests: a workbook, the firm's certificate and a promoter-group matrix."""
import io

from docx import Document
from docx.enum.section import WD_ORIENT, WD_SECTION
from openpyxl import Workbook

HEAD = ["Date of allotment", "Nature of allotment", "Number of equity shares", "Face value", "Issue price", "Nature of consideration", "Names of allottees", "Cumulative number of equity shares"]
ALLOTMENTS = [["Equity share capital"], HEAD, ["05-09-2014", "Subscription to MoA", 6000, 10, 10, "Cash", "Asha Rao", 6000], ["05-09-2014", "Subscription to MoA", 4000, 10, 10, "Cash", "Vikram Rao", 10000],
              ["01-04-2018", "Bonus issue", 10000, 10, None, "Bonus", "In the ratio of 1:1", 20000], ["01-04-2020", "Private placement", 5000, 10, 100, "Cash", "Example Ventures Pvt. Ltd", 25000]]
TRANSFERS = [["Date of transfer", "Name of the transferor", "Name of the transferee", "No. of shares transferred", "Face value", "Transfer price", "Nature of consideration"],
             ["01-06-2019", "Vikram Rao", "Meera Iyer", 500, 10, 50, "Cash"], ["01-07-2021", "Example Ventures Private Limited", "Sunil Shah", 100, 10, 150, "Cash"]]


def book(**sheets) -> bytes:
    wb, out = Workbook(), io.BytesIO()
    wb.remove(wb.active)
    for name, rows in sheets.items():
        ws = wb.create_sheet(name)
        for r in rows:
            ws.append(r)
    wb.save(out)
    return out.getvalue()


def _bytes(d) -> bytes:
    out = io.BytesIO()
    d.save(out)
    return out.getvalue()


def certificate(preference: bool = True) -> bytes:
    d = Document()
    d.add_paragraph("CERTIFICATE ON SHARE CAPITAL BUILD UP")
    d.add_paragraph("We have examined the build-up of equity share capital of the Company, CIN [●], set out in Annexure B.")
    d.add_paragraph("The records examined are listed in Annexure A.")
    s = d.add_section(WD_SECTION.NEW_PAGE)
    s.orientation, s.page_width, s.page_height = WD_ORIENT.LANDSCAPE, s.page_height, s.page_width
    d.add_paragraph("Annexure B")
    p = d.add_paragraph("Build-up of ")                                      # Word splits a heading over several runs
    p.add_run("equity share").bold = True
    p.add_run(" capital")
    d.add_paragraph("")
    d.add_paragraph("[●]")
    if preference:
        d.add_paragraph("Build-up of preference share capital")
        d.add_paragraph("[●]")
    d.add_paragraph("Annexure C")
    d.add_paragraph("Build-up of the Promoters’ equity shareholding")
    d.add_paragraph("[●]")
    d.add_paragraph("Annexure D")
    d.add_paragraph("Details of transfers of Shares by the Promoters, members of the Promoter Group and Selling Shareholders")
    d.add_paragraph("[●]")
    d.add_paragraph("For BMP & Co. LLP, UDIN [●]")
    return _bytes(d)


def matrix() -> bytes:
    d = Document()
    d.add_paragraph("Promoter 1")
    rows = [("Sr.", "Particulars", "Name of the individual / entity"), ("Asha Rao",), ("1", "Spouse", "1.Vikram Rao 2.Meera Iyer"), ("2", "Father", "NA"),
            ("3", "Bodies corporate", "Example Holdings Private Limited – 51.68% holding by Asha Rao")]
    t = d.add_table(rows=len(rows), cols=3)
    for r, cells in zip(t.rows, rows):
        for c, text in zip(r.cells, cells):
            c.text = text
    return _bytes(d)
