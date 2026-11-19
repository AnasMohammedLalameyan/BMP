"""The citation check for Q&A: tolerant of wording, strict about numbers."""
from app.ai.qa import _quote_in

PASSAGE = ("Minutes of the 3rd Meeting of the Board of Directors of BrightMed Pharma Limited, held on 20.06.2025 "
           "through video conferencing. The Chairman\u2019s welcome was noted. DATE: 30.06.2025 PLACE: Mumbai")


def test_exact_and_formatting_differences_are_accepted():
    assert _quote_in("held on 20.06.2025 through video conferencing", PASSAGE)
    assert _quote_in("HELD ON 20.06.2025  THROUGH   VIDEO CONFERENCING", PASSAGE)          # case and spacing
    assert _quote_in("The Chairman's welcome was noted", PASSAGE)                          # curly vs straight apostrophe


def test_small_wording_slips_are_accepted():
    assert _quote_in("held on 20.06.2025 via video conferencing", PASSAGE)                 # one word changed
    assert _quote_in("Meeting of the Board of Directors of BrightMed Pharma Ltd, held on 20.06.2025", PASSAGE)


def test_wrong_numbers_or_dates_are_rejected():
    assert not _quote_in("held on 20.06.2026 through video conferencing", PASSAGE)         # wrong year
    assert not _quote_in("held on 21.06.2025 through video conferencing", PASSAGE)         # wrong day
    assert not _quote_in("the 5th Meeting of the Board of Directors of BrightMed", PASSAGE)


def test_invented_or_too_short_quotes_are_rejected():
    assert not _quote_in("The board approved a dividend of ten rupees per share", PASSAGE)
    assert not _quote_in("Mumbai", PASSAGE)                                                # too short to prove anything
    assert not _quote_in("", PASSAGE)
