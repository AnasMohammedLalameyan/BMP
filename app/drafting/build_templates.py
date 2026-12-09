"""Writes the default Word templates (app/drafting/templates/*.docx) from the client's DEFAULT_DOC_TEMPLATES.

Each template carries the firm's fixed wording with fill-in tags using the client's token names (docTokens):
inline tags such as {{ COMPANY_UC }} sit inside the sentence; block tags such as {{p MINUTES_BODY }} stand alone in a
paragraph and are replaced by whole paragraphs or tables. Firm staff download one of these from the Document Templates
screen, change the layout or wording in Word, and upload it back as a new version of that template.

Run:  python -m app.drafting.build_templates
"""
from __future__ import annotations

import re
from pathlib import Path

from .html_docx import Typography, html_to_docx
from .tokens import BLOCK_TOKENS, DEFAULT_TEMPLATES

TEMPLATE_DIR = Path(__file__).resolve().parent / "templates"

# kinds with no client template still get a template: the whole generated document as one block
GENERIC = {"agenda": "{{AGENDA_BODY}}", "cmt_agenda": "{{AGENDA_BODY}}", "cmt_ctc": "{{CTC_BODY}}"}
EXTRA_BLOCKS = {"AGENDA_BODY", "CTC_BODY"}


def template_html(key: str) -> str:
    html = DEFAULT_TEMPLATES.get(key) or GENERIC[key]
    blocks = BLOCK_TOKENS | EXTRA_BLOCKS
    html = re.sub(r"<ol>\s*\{\{(\w+)\}\}\s*</ol>", lambda m: f"<p>{{{{p {m[1]} }}}}</p>", html)
    html = html.replace("{{BLANK_LINE}}", "<p></p>")

    def sub(m):
        name = m[1]
        return f"<p>{{{{p {name} }}}}</p>" if name in blocks else f"{{{{ {name} }}}}"
    return re.sub(r"\{\{(\w+)\}\}", sub, html)


def keys() -> list[str]:
    return sorted(set(DEFAULT_TEMPLATES) | set(GENERIC))


def build_one(key: str, typo: Typography | None = None) -> bytes:
    from .html_docx import to_bytes
    return to_bytes(html_to_docx(template_html(key), typo or Typography()))


def build_all(out_dir: Path = TEMPLATE_DIR) -> list[Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    written = []
    for key in keys():
        path = out_dir / f"{key}.docx"
        path.write_bytes(build_one(key))
        written.append(path)
    return written


def default_path(key: str) -> Path:
    path = TEMPLATE_DIR / f"{key}.docx"
    if not path.is_file():
        build_all()
    return path


if __name__ == "__main__":
    for p in build_all():
        print("wrote", p)
