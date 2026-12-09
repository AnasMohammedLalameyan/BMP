"""Board Meeting drafting in the browser: Activities Dashboard only (Documents panel, Insert resolution, every Drafting
screen), and nothing new on the Database Dashboard.

Opt-in like the other browser tests (BMP_UI_TESTS=1). They run against the database named in .env, so they need
migrations 016-018 applied and the docket loaded (scripts/import_resolution_docket.py); otherwise they are skipped.
"""
import pytest

from .helpers import api

DRAFTING = ["Resolution Master", "Document Reviewer", "Compliance Calendar", "Document Templates"]   # under Board Meetings, as in the client


@pytest.fixture
def activities(open_app, server):
    def _open(email="admin@bmpco.in"):
        page = open_app(email)
        if api(page, "GET", "/doc-settings").get("error", {}).get("code") == "internal":
            pytest.skip("migrations 016-018 are not applied to this database yet")
        page.goto(server + "/activities-dashboard#/board")
        page.wait_for_selector("#appShell:not(.d-none)")
        page.wait_for_selector("#pageTitle:has-text('Board Meetings')")
        return page
    return _open


def test_drafting_screens_sit_under_board_meetings(activities):
    page = activities()
    assert page.is_visible("#boardSub")                                   # Board Meetings is open: its sub-list shows
    for name in DRAFTING:
        page.click(f"#boardSub .side-link:has-text('{name}')")
        page.wait_for_selector(f"#pageTitle:has-text('{name}')")
        assert page.is_visible("#boardSub")
        assert page.get_attribute("#sideRegisters .side-parent", "aria-expanded") == "true"
    page.click("#sideRegisters .side-link[data-reg='audit']")
    page.wait_for_selector("#pageTitle:has-text('Audit Committee')")
    assert not page.is_visible("#boardSub")                               # another register: the sub-list is closed


def test_admin_only_screens_hidden_from_a_manager(activities):
    page = activities("manager@bmpco.in")
    side = page.inner_text("#sideRegisters")
    assert "Resolution Master" in side and "Document Templates" not in side
    assert not page.is_visible("#btnMca")


def test_document_settings_button_and_letterhead_button_open_popups(activities):
    page = activities()
    assert "Letterhead" not in page.inner_text("#sideRegisters") and "Document settings" not in page.inner_text("#sideRegisters")
    page.click("#btnDocSettings")
    page.wait_for_selector(".modal.show .modal-title:has-text('Document settings')")
    assert not page.is_visible("#dsWordingBox")
    page.click("#dsWordingToggle")
    page.wait_for_selector("#dsWordingBox textarea")
    page.click(".modal.show .btn-close")
    page.wait_for_selector(".modal.show", state="detached")
    page.click("[data-meet-action='letterhead']")
    page.wait_for_selector(".modal.show .modal-title:has-text('Letterhead')")


def test_insert_resolution_and_documents_panel(activities):
    page = activities()
    page.select_option("#coSelect", label="BrightMed Pharma Limited")
    page.wait_for_selector("#pageTitle:has-text('Board Meetings')")
    page.click("[data-meet-action='add']")
    page.fill("[data-f='meeting_number']", "UI/2026-27")
    page.fill("[data-f='meeting_date']", "2026-08-12")
    page.dispatch_event("[data-f='meeting_date']", "change")
    page.wait_for_selector("#rosterBox .dir-chip")
    page.click("[data-meet-action='std-items']")
    page.wait_for_selector("tr[data-ag='7']")
    page.click("[data-meet-action='add-agenda']")
    last = page.locator("tr[data-ag]").count() - 1
    page.fill(f"[data-res-q='{last}']", "statutory auditor appointment")
    page.wait_for_selector(f"[data-res-for='{last}'] .res-hit")
    page.click(f"[data-res-for='{last}'] .res-hit >> nth=0")
    page.wait_for_selector(f"tr[data-ag-d='{last}']:not([hidden])")
    assert page.input_value(f"tr[data-ag-d='{last}'] [data-a='notice_preamble']")
    assert page.input_value(f"tr[data-ag-d='{last}'] [data-a='minutes_preamble']")
    page.click("[data-meet-action='tick-all']")
    page.click("[data-meet-action='save']")
    card = page.locator(".meet-card:has-text('UI/2026-27')")
    card.locator("[data-doc-act='toggle']").click()
    card.locator(".doc-panel [data-doc-act='generate'] >> nth=0").click()
    card.locator(".doc-panel :text('v1')").first.wait_for()
    card.locator(".doc-panel [data-doc-act='preview'] >> nth=0").click()
    page.wait_for_selector(".modal.show .doc-preview:has-text('DETAILED NOTES TO AGENDA')")


def test_database_dashboard_has_no_drafting_links(open_app):
    page = open_app()
    side = page.inner_text("#sidebar")
    for name in DRAFTING + ["Import from MCA", "Document settings", "Letterhead"]:
        assert name not in side
