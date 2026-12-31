"""The text recorded under each agenda item, and the details read from it for the popup "Update company records". Invented text only."""
from app.minutes_extract import attach_recorded
from app.updates import reader

LINES = ["1. To appoint Ms. Asha Verma as an", "Additional Director", "The Chairman explained the proposal.", "RESOLVED THAT Ms. Asha Verma (DIN: 01234567) be and is hereby appointed as an Additional",
         "Director with effect from 3rd March, 2026.", "2. To declare an interim dividend", "RESOLVED THAT an interim dividend of Rs. 2.50 per equity share, amounting to Rs. 5 lakh, be paid; the record date shall be 20 March 2026."]
KNOWN = {"people": [("7", "Rohan Das"), ("8", "Asha Verma")], "committees": [], "members": [], "classes": []}


def test_headings_found_by_ai_get_the_text_of_the_document():
    items = [{"text": "To appoint Ms. Asha Verma as an Additional Director"}, {"text": "To declare an interim dividend"}, {"text": "To approve something the file does not have"}]
    attach_recorded(items, LINES)
    assert items[0]["resolution_text"].startswith("RESOLVED THAT Ms. Asha Verma") and "dividend" not in items[0]["resolution_text"] and "2.50" in items[1]["resolution_text"]
    assert not items[2].get("resolution_text")


def one(kind, *text):
    found = reader.read(kind, reader.Text(*text), {}, KNOWN)
    return found[0].values, found[0]


def test_details_are_read_from_the_resolution():
    v, f = one("director_appointed", "Appointment of director", " ".join(LINES[3:5]))
    assert (v["full_name"], v["din"], v["designation"], v["start_date"]) == ("Asha Verma", "01234567", "ADD_DIR", "2026-03-03") and "01234567" in f.quotes[0]
    v, _ = one("dividend", "To declare an interim dividend", LINES[-1])
    assert (v["rate_per_share"], v["amount"], v["record_date"]) == ("2.5", "500000", "2026-03-20")


def test_nothing_is_guessed():
    v, _ = one("director_appointed", "To appoint an Additional Director", "The matter was discussed.")
    assert not v.get("full_name") and not v.get("din")
    v, f = one("director_ceased", "Resignation of director", "RESOLVED THAT the resignation of Mr. Unknown Person from the Board be and is hereby noted.")
    assert not v.get("directorship_id") and f.unknown == ["Unknown Person"]
