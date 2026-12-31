"""The FLAIR letters on RBI's own Word files, against the wording the client's dashboard gives, and reading an acknowledgement."""
import io
import json
import re
from datetime import date
from pathlib import Path

import pytest
from docx import Document

from app.errors import ApiError
from app.fla import letters, papers

COMPANY = {"name": "Other name", "cin": "", "pan": "", "registered_address": "1 Example Road,\nMumbai 400001"}
ROW = {"year_end": 2026, "particulars": {"name": "EXAMPLE PRIVATE LIMITED", "cin": "U00000MH2000PTC000000", "pan": "AAAAA0000A", "contact": "A Person", "designation": "Manager"},
       "letters": {"pan": "BBBBB1111B", "signer": "A Person", "signer_designation": "Manager", "date": "2026-07-01", "changes": [{"field": "E-mail", "from": "old@example.com", "to": "new@example.com"}]}}
CLIENT = json.loads((Path(__file__).parent / "fixtures" / "client_letters.json").read_text(encoding="utf-8"))


def lines(kind, row=ROW, letterhead=None):
    doc = Document(io.BytesIO(letters.write(kind, letters.details(row, COMPANY, date(2026, 12, 30)), letterhead or {})))
    return [" ".join(p.text.split()) for p in doc.paragraphs if p.text.strip()], [c.text for t in doc.tables for r in t.rows for c in r.cells], doc


def words(text):
    """Only the words: the client retyped the letters, with other punctuation and spacing."""
    return re.findall(r"[A-Za-z0-9@.]+", text.replace("01 / 07 / 2026", "").replace("1 July 2026", ""))


@pytest.mark.parametrize("kind", ["authority", "verification", "change"])
def test_every_word_of_the_clients_letter_is_there(kind):
    text, boxes, _ = lines(kind)
    mine, have = set(words(" ".join(text + boxes))), set(words(re.sub(r"\[.*?\]", "", CLIENT[kind])))
    assert not have - mine, have - mine


def test_blanks_are_filled_in_place():
    text, _, doc = lines("authority")
    assert text[0] == "AUTHORITY LETTER" and "Name and Designation: A Person, Manager" in text and "Permanent Account Number (PAN) BBBBB1111B" in text and "Registered office at 1 Example Road, Mumbai 400001" in text and "and having PAN AAAAA0000A" in text
    assert not any("_" in x or "yyyy" in x for x in text) and "Name: A Person Designation: Manager Date: 01 / 07 / 2026" in text and doc.core_properties.author == ""
    text, boxes, _ = lines("verification")
    assert boxes == ["BBBBB1111B", "U00000MH2000PTC000000"] and text[0] == "EXAMPLE PRIVATE LIMITED" and "Entity’s Corporate Office Address: 1 Example Road, Mumbai 400001" in text


def test_what_is_not_known_stays_blank_and_is_listed():
    row = {"year_end": 2026, "particulars": {}, "letters": {}}
    d = letters.details(row, {**COMPANY, "registered_address": ""} | {"cin": ""}, date(2026, 12, 30))
    assert d["company"] == "Other name" and {"PAN of the authorised person", "CIN / LLPIN", "Registered office address"} <= set(letters.missing("authority", d)) and letters.missing("change", d)[-1] == "The details to change"
    doc = Document(io.BytesIO(letters.write("authority", d, {})))
    assert any(p.text.startswith("Permanent Account Number (PAN) ____") for p in doc.paragraphs) and any("30 / 12 / 2026" in p.text for p in doc.paragraphs)
    with pytest.raises(ApiError):
        letters.write("change", d, {})


def test_markup_in_a_value_is_text():
    row = {**ROW, "letters": {**ROW["letters"], "changes": [{"field": "Name <b>", "from": "", "to": "A & B"}]}}
    assert "1. Name <b>: to “A & B”" in lines("change", row)[0]


@pytest.mark.parametrize("given, field", [({"pan": "x"}, "pan"), ({"date": "1 July"}, "date"), ({"name": 5}, "name"), ({"other": "x"}, "other"), ({"address": "x" * 501}, "address"), ({"changes": [{"field": "x"}]}, "changes"), ({"changes": "x"}, "changes"), ({"changes": [{"a": "x"}]}, "changes")])
def test_details_are_checked(given, field):
    with pytest.raises(ApiError) as e:
        letters.read(given, {})
    assert field in e.value.fields


def test_details_are_tidied_and_cleared():
    assert letters.read({"pan": " bbbbb1111b ", "name": None, "changes": [{"field": "", "from": "", "to": ""}]}, {"name": "Old", "signer": "Kept"}) == {"pan": "BBBBB1111B", "signer": "Kept"}


@pytest.mark.parametrize("text, want", [
    ("Acknowledgement for reporting of annual return on Foreign Liabilities and Assets (FLA) for 2024-2025 To Director U00000MH2000PTC000000 Date and Time of Printing : 15/07/2025 11:30", (2025, date(2025, 7, 15), "U00000MH2000PTC000000")),
    ("(FLA) for 2024-25", (2025, None, None)), ("for 2024-2027", (None, None, None)), ("Incorporated on 01/02/2003", (None, None, None)), ("Date and Time of Printing: 45/07/2025", (None, None, None)), ("", (None, None, None))])
def test_reading_an_acknowledgement(text, want):
    got = papers.parse(text)
    assert (got["year_end"], got["dated"], got["cin"]) == want
