"""The firm's standard wording (DEFAULT_WORDING in app.js), merged with the overrides an administrator saves in
core.doc_settings.wording, and the firm's typography defaults (defaultDocSettings in app.js)."""
from __future__ import annotations

DEFAULT_WORDING = {
    "notice.chair": "The members of the Board attending the meeting can amongst themselves appoint a chairperson to conduct the proceedings of the meeting.",
    "notice.quorum": "The Chairperson shall confirm the presence of the Directors at the meeting. The Chairperson shall ascertain the quorum throughout the meeting. The quorum for a Meeting of the Board of Directors of a Company shall be one third of its total strength or two directors, whichever is higher. No business shall be transacted at any Board Meeting unless there is a valid quorum both at the time when the meeting is called to order and throughout the Meeting.",
    "notice.leave": "The Members of the Board may consider granting leave of absence if any of the directors are not able to attend the meeting.",
    "notice.circular": "The Directors had approved the following resolutions by way of circulation since the previous Board meeting. The Board be hereby informed that as per section 175(2) of the Companies Act, 2013, resolutions passed by circulation shall be noted at a subsequent meeting of the Board and therefore the copy of the resolutions passed by circulation since the last board meeting will be placed before the Board. The Board members be requested to take such circular resolutions on record:",
    "notice.disclosure": "Disclosures by the Directors under Section 184(1) of the Act notifying their interest in other entities, associations, or individuals whether directly or through their relatives (in Form MBP-1), and declarations by the Directors under Section 164 (1) and (2) of the Act (in Form DIR-8) have been received by the Company. The copies of these disclosures and declarations will be tabled before the Board.",
    "notice.anyother": "The Board may discuss any other matter with the permission of the Chair and the majority of the Directors present in the meeting.",
    "minutes.quorum": "The quorum was assessed at the commencement of the Board Meeting of the Company. It was declared that a valid quorum was present in the meeting and the proceedings were accordingly commenced.",
    "minutes.circular": "The Board took note of the Circular Resolutions passed by the Board of Directors of the Company by way of circulation since the previous Board Meeting.",
    "minutes.disclosure": "The disclosures of interest in Form MBP-1 and the declarations in Form DIR-8 received from the Directors under Sections 184 and 164 of the Companies Act, 2013 were tabled before the Board and were noted.",
    "minutes.leadIn": "The Board Members considered and approved the same by passing the following resolution unanimously:",
    "minutes.voteOfThanks": "There being no other business, the meeting concluded with a vote of thanks to the Chair.",
    "disclosureResolution": "“RESOLVED THAT the notices and declarations as required under Section 184 and Section 164 of the Companies Act, 2013 made by the Directors of the Company be and are hereby taken on record.\n\nRESOLVED FURTHER THAT any Director of the Company be and is hereby authorised to do all such acts, deeds and things as would be necessary to give effect to this resolution, including filing of the necessary forms with the Registrar of Companies, if any.”",
}

# The labels the Document settings screen shows (WORDING_FIELDS in app.js), in the client's order.
WORDING_FIELDS = [
    ("notice.chair", "Notice — appoint chairperson"),
    ("notice.quorum", "Notice — quorum note"),
    ("notice.leave", "Notice — leave of absence"),
    ("notice.circular", "Notice — circular resolutions note"),
    ("notice.disclosure", "Notice — disclosures (s.184/164) note"),
    ("notice.anyother", "Notice — any other matter"),
    ("minutes.quorum", "Minutes — quorum"),
    ("minutes.circular", "Minutes — circular resolutions"),
    ("minutes.disclosure", "Minutes — disclosures noted"),
    ("minutes.leadIn", "Minutes — resolution lead-in"),
    ("minutes.voteOfThanks", "Minutes — vote of thanks / conclusion"),
    ("disclosureResolution", "Disclosure resolution (RESOLVED THAT…)"),
]

FONTS = ["Times New Roman", "Arial", "Calibri", "Georgia", "Garamond", "Cambria", "Verdana", "Helvetica"]
SIZES = [9, 10, 10.5, 11, 11.5, 12, 13, 14]
SPACINGS = [1, 1.15, 1.5, 2]


def default_settings() -> dict:
    """defaultDocSettings(): 11 pt Times New Roman, 1.5 line spacing, 18 mm margins, signing place Bengaluru."""
    return {"font": "Times New Roman", "font_size": 11.0, "line_spacing": 1.5, "margin_mm": 18.0,
            "signing_place": "Bengaluru", "wording": {}}


def load_settings(conn) -> dict:
    """The firm row of core.doc_settings merged over the defaults (missing table/row -> defaults)."""
    out = default_settings()
    row = conn.execute("SELECT font, font_size, line_spacing, margin_mm, signing_place, wording "
                       "FROM core.doc_settings WHERE NOT is_archived ORDER BY id LIMIT 1").fetchone()
    if row:
        for k in ("font", "signing_place"):
            if row[k]:
                out[k] = row[k]
        for k in ("font_size", "line_spacing", "margin_mm"):
            if row[k] is not None:
                out[k] = float(row[k])
        out["wording"] = {k: v for k, v in (row["wording"] or {}).items() if k in DEFAULT_WORDING and v}
    return out


def clean_overrides(values: dict) -> dict:
    """Store only real changes (a box left at its default is not an override), as openMasterWordingModal does."""
    out = {}
    for k, v in (values or {}).items():
        if k not in DEFAULT_WORDING:
            continue
        v = str(v or "").strip()
        if v and v != DEFAULT_WORDING[k]:
            out[k] = v
    return out


class Wording:
    def __init__(self, overrides: dict | None = None):
        self.overrides = overrides or {}

    def override(self, key: str) -> str:
        v = self.overrides.get(key)
        return v if v not in (None, "") else ""

    def __call__(self, key: str) -> str:
        return self.override(key) or DEFAULT_WORDING.get(key, "")
