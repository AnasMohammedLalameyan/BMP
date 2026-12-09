/* Document Templates: the Word template each document kind is generated from (Board and committee). Download the
   built-in default or the current firm version, change its layout / wording in Word keeping the {{ TAGS }}, and
   upload it back as a new version; it is used on the next Generate. Administrators change templates; staff view. */

import * as D from "./act-drafting-api.js";
import { $, esc, fmtDateTime, toast } from "./util.js";

async function draw() {
  let data;
  try { data = await D.templates(); } catch (e) { $("#view").innerHTML = `<div class="tbl-card p-4 text-danger">${esc(e.message)}</div>`; return; }
  const can = data.can_edit;
  const rows = data.templates.map((t, i) => `<tr><td><strong>${esc(t.label)}</strong><div class="small text-muted">${t.applies_to === "board" ? "Board" : "Committee"}</div></td>
      <td>${t.active ? `firm v${t.active.version} <span class="small text-muted">· ${esc(t.active.filename)} · ${esc(fmtDateTime(t.active.created_at))}</span>` : `<span class="text-muted">built-in default</span>`}</td>
      <td class="text-nowrap"><button class="btn btn-sm btn-link" data-tpl="default" data-i="${i}">Default .docx</button>
        ${t.active ? `<button class="btn btn-sm btn-link" data-tpl="current" data-i="${i}">Current .docx</button>` : ""}
        ${t.versions.length ? `<button class="btn btn-sm btn-link" data-tpl="versions" data-i="${i}">Versions (${t.versions.length})</button>` : ""}
        ${can ? `<button class="btn btn-sm btn-outline-brand" data-tpl="upload" data-i="${i}">Upload new version</button>` : ""}
        ${can && t.active ? `<button class="btn btn-sm btn-link text-danger" data-tpl="reset" data-i="${i}">Use default</button>` : ""}</td></tr>`).join("");
  const tokens = data.tokens.map((t) => `<tr><td><code>${t.block ? `{{p ${esc(t.token)} }}` : `{{ ${esc(t.token)} }}`}</code></td><td class="small">${esc(t.description)}</td></tr>`).join("");
  $("#view").innerHTML = `<div class="tbl-card p-3 mb-3"><table class="table table-sm align-middle mb-0"><thead><tr><th>Document</th><th>In use</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="tbl-card p-3"><h6>Fill-in tags</h6><p class="small text-muted">Inline tags sit inside a sentence. Block tags (paragraphs, lists, tables) must stand alone in their own paragraph. An upload with an unknown tag is refused.</p>
      <table class="table table-sm">${tokens}</table></div>`;
  $("#view").onclick = async (e) => {
    const b = e.target.closest("[data-tpl]");
    if (!b) return;
    const t = data.templates[Number(b.dataset.i)];
    try {
      if (b.dataset.tpl === "default") await D.downloadDefault(t.applies_to, t.doc_kind);
      else if (b.dataset.tpl === "current") await D.downloadTemplate(t.active.id, t.active.filename);
      else if (b.dataset.tpl === "reset") { await D.useDefault(t.applies_to, t.doc_kind); toast("The built-in default will be used."); draw(); }
      else if (b.dataset.tpl === "versions") {
        const heading = t.label + " (" + t.applies_to + ") — versions";
        const m = D.modal(heading, `<table class="table table-sm"><tbody>${t.versions.map((v) => `<tr><td>v${v.version}</td><td>${esc(v.filename)}</td>
            <td>${esc(fmtDateTime(v.created_at))}</td><td>${esc(v.uploaded_by_name || "")}</td><td>${v.is_active ? "<b>in use</b>" : can ? `<button class="btn btn-sm btn-link" data-act="${v.id}">Use this</button>` : ""}</td>
            <td><button class="btn btn-sm btn-link" data-dl="${v.id}" data-name="${esc(v.filename)}">.docx</button></td></tr>`).join("")}</tbody></table>`);
        m.el.addEventListener("click", async (ev) => {
          const a = ev.target.closest("[data-act]"), dl = ev.target.closest("[data-dl]");
          try {
            if (a) { await D.activateTemplate(Number(a.dataset.act)); toast("Template version activated."); m.close(); draw(); }
            if (dl) await D.downloadTemplate(Number(dl.dataset.dl), dl.dataset.name);
          } catch (err) { toast(err.message); }
        });
      } else if (b.dataset.tpl === "upload") {
        const input = document.createElement("input");
        input.type = "file"; input.accept = ".docx";
        input.addEventListener("change", async () => {
          if (!input.files[0]) return;
          try {
            const out = await D.uploadTemplate(t.doc_kind, t.applies_to, input.files[0]);
            toast(`Template v${out.template.version} uploaded and in use (${out.tokens_used.length} tags).`); draw();
          } catch (err) { toast(err.message); }
        });
        input.click();
      }
    } catch (err) { toast(err.message); }
  };
}

export async function show() {
  $("#crumb").textContent = "Activities Dashboard · Drafting";
  $("#pageTitle").textContent = "Document Templates";
  $("#pageSub").textContent = "The firm's Word templates for each document (Board and committee)";
  $("#regActions").innerHTML = "";
  await draw();
}
