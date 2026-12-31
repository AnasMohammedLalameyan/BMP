/* IPO Due Diligence > Share capital: read the share history workbook, mark the promoters, check annexures B, C and D, fill the firm's certificate.
   What the workbooks say is worked out on the server each time; only files and decisions are saved. */

import * as I from "./act-ipo-api.js";
import { dropZone, modal, wireDrop } from "./act-drafting-api.js";
import { esc, fmtDate, fmtDateTime, toast } from "./util.js";

const STEPS = [["data", "1. The workbook"], ["holders", "2. Promoters"], ["annex", "3. Annexures and certificate"]];
const LAYOUT = { flat: "one row per allottee", nested: "allottees under each event", transfer: "transfer register" };
const ROLE_CLASS = { promoter: "bs-ok", promoter_group: "bs-prog", selling: "bs-part", other: "bs-na" };
const SHOWN = 200;
const view = { id: null, step: "data", annex: "B", role: "", q: "", related: false, all: false };
const num = (n) => (n == null ? "" : Number(n).toLocaleString("en-US"));
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many || `${one}s`}`;
const note = (html, kind) => `<div class="${kind === "ok" ? "ipo-ok" : "rec-note"} mb-3">${html}</div>`;

export async function render(host, engagementId) {
  if (view.id !== engagementId) Object.assign(view, { id: engagementId, step: "data", annex: "B", role: "", q: "", related: false, all: false });
  let d = null, last = Promise.resolve();
  host.innerHTML = `<div class="text-muted p-3">Loading…</div>`;
  try { d = await I.capital(engagementId, view.related); } catch (e) { host.innerHTML = `<div class="rec-error">${esc(e.message)}</div>`; return; }
  if (!host.isConnected) return;

  const waiting = () => d.to_name.filter((t) => t.state === "open");
  const latest = () => d.files.find((f) => f.kind === "certificate");
  const stepLabel = (k) => {
    const marked = d.holders.filter((h) => h.role === "promoter").length, about = { data: waiting().length ? `${waiting().length} to fill in` : "", holders: marked ? `${marked} marked` : "none marked" }[k];
    return `${STEPS.find(([x]) => x === k)[1]}${about ? ` (${about})` : ""}`;
  };
  const wrong = () => d.reconciled.missing.length || d.reconciled.repeated.length;

  /* ---- the frame ---- */
  function draw() {
    if (!host.isConnected) return;
    const books = d.files.some((f) => f.kind === "workbook");
    if (!d.entries) {
      host.innerHTML = `<p class="small text-muted">Annexures B, C and D of the share capital certificate are built from the client's share capital and transfers workbook, and written into the firm's own certificate file.</p>
        ${d.can_write ? dropZone("ipoCap", ".xlsx,.xlsm", "Share capital and transfers workbook (.xlsx). If they are two files, read one and then the other") : `<div class="tbl-card p-5 text-center text-muted">No workbook has been read.</div>`}
        ${books ? `<div class="mt-3">${fileList("workbook")}</div>` : ""}`;
    } else {
      host.innerHTML = `${wrong() ? note(`<strong>Some entries did not reach an annexure exactly once.</strong> Missing: ${esc(d.reconciled.missing.join("; ")) || "none"}. Repeated: ${esc(d.reconciled.repeated.join("; ")) || "none"}. The certificate cannot be filled.`)
        : note(`<strong>All ${num(d.reconciled.total)} entries are accounted for:</strong> each is in annexure B or D, once.`, "ok")}
        <div class="d-flex gap-2 flex-wrap mb-3" role="group" aria-label="Steps">${STEPS.map(([k]) => `<button type="button" class="btn btn-sm ${view.step === k ? "btn-brand" : "btn-outline-brand"}" data-step="${k}" aria-pressed="${view.step === k}">${stepLabel(k)}</button>`).join("")}</div>
        <div id="ipoStep"></div>`;
      ({ data: stepData, holders: stepHolders, annex: stepAnnex })[view.step](host.querySelector("#ipoStep"));
    }
    if (host.querySelector("#ipoCapFile")) wireDrop(host, "ipoCap", (fs) => upload("workbook", fs[0]));
  }
  const show = (saved) => { d = saved; const y = window.scrollY; draw(); window.scrollTo(0, y); };
  const run = async (work, done) => { try { show(await work()); if (done) toast(done); return true; } catch (e) { toast(e.message); return false; } };
  async function upload(kind, file) {
    toast(`Reading ${file.name}…`);
    const before = d.entries;
    if (await run(() => I.capitalUpload(engagementId, kind, file), "")) toast(kind === "matrix" ? "Matrix read." : `${file.name} read: ${plural(d.entries, "entry", "entries")} in use${before ? ` (${num(before)} before)` : ""}.`);
  }

  /* ---- files ---- */
  function fileRow(f) {
    const can = d.can_write && (f.kind === "workbook" || f.kind === "matrix");
    const about = f.kind === "workbook" ? f.sheets.map((s) => `${esc(s.name)}: ${s.entries ? `${plural(s.entries, "entry", "entries")}, ${LAYOUT[s.mode]}` : esc(s.why)}`).join("<br>")
      : f.kind === "matrix" ? `${plural(f.promoters, "promoter")}, ${plural(f.group, "name")} in the promoter group` : f.kind === "certificate" ? `${f.report.filter((r) => r.filled).length} of ${f.report.length} annexures filled` : "the firm's certificate";
    return `<div class="ipo-paper${f.in_use ? "" : " row-archived"}"><div><button type="button" class="btn btn-link btn-sm p-0 text-start" data-open="${f.document_id}">${esc(f.filename)}</button>
      ${f.in_use ? "" : '<span class="badge-soft bs-na">not in use</span>'}${f.outdated ? ' <span class="badge-soft bs-part" title="The workbooks or decisions have changed since">out of date</span>' : ""}
      <div class="small text-muted">${about}</div><div class="small text-muted">${esc(fmtDateTime(f.created_at))}, ${esc(f.created_by_name || "")}</div></div>
      ${can ? `<button type="button" class="btn btn-sm btn-link" data-use="${f.id}" data-on="${f.in_use ? "" : "1"}">${f.in_use ? "Stop using" : "Use again"}</button>` : ""}</div>`;
  }
  function fileList(kind) {
    const all = d.files.filter((f) => f.kind === kind), used = all.filter((f) => f.in_use), old = all.filter((f) => !f.in_use);
    return `${used.map(fileRow).join("")}${old.length ? `<details class="small mt-1"><summary>Replaced or set aside (${old.length})</summary>${old.map(fileRow).join("")}</details>` : ""}`;
  }

  /* ---- step 1 ---- */
  function stepData(box) {
    const c = d.counts, open = waiting(), done = d.to_name.filter((t) => t.state !== "open"), figure = (l, n) => `<div class="tbl-card p-3"><div class="small text-muted">${l}</div><div class="ipo-figure">${num(n)}</div></div>`;
    const lines = (rows) => `<table class="table table-sm mb-0"><tbody>${rows.join("")}</tbody></table>`;
    const sentence = (t) => `<tr><td><strong>${esc(fmtDate(t.date))}</strong>, ${esc(t.nature)}: ${plural(t.shares, "share")} <span class="small text-muted">${esc(t.where)}</span>
      ${t.why ? `<div class="small text-danger">${esc(t.why)}</div>` : ""}${t.sentence ? `<div class="small text-muted">The workbook says: “${esc(t.sentence.slice(0, 300))}${t.sentence.length > 300 ? "…" : ""}”</div>` : ""}
      ${t.state !== "open" ? `<div class="small">${t.state === "typed" ? "Typed in" : "Read from the sentence"}: ${t.allottees.slice(0, 12).map((a) => `${esc(a.name)} <strong>${num(a.shares)}</strong>`).join(", ")}${t.allottees.length > 12 ? ` and ${t.allottees.length - 12} more` : ""}</div>` : ""}</td>
      <td class="text-end">${d.can_write ? `<button type="button" class="btn btn-sm ${t.state === "open" ? "btn-brand" : "btn-outline-brand"} text-nowrap" data-name="${esc(t.key)}">${t.state === "open" ? "Set allottees" : "Change"}</button>` : ""}</td></tr>`;
    box.innerHTML = `<div class="ipo-figures mb-3">${figure("Entries read", d.entries)}${figure("Allotments", c.allotments)}${figure("Buy-backs and other reductions", c.reductions)}${figure("Transfers", c.transfers)}</div>
      ${open.length ? `<section class="tbl-card p-3 mb-3"><h5>Who received these shares? (${open.length})</h5><p class="small text-muted">The workbook does not list the holders. Annexure B prints [●] for the names until you fill them in; the numbers are already right.</p>${lines(open.map(sentence))}</section>` : ""}
      ${d.issues.length ? `<section class="tbl-card p-3 mb-3"><h5>Rows to check in the workbook (${d.issues.length})</h5><p class="small text-muted">Correct them in the workbook and read it again under the same name.</p>${lines(d.issues.map((i) => `<tr><td>${esc(i.message)} <span class="small text-muted">${esc(i.file)}, ${esc(i.sheet)} row ${i.row}</span></td></tr>`))}</section>` : ""}
      ${d.differences.length ? `<section class="tbl-card p-3 mb-3"><h5>Figures that do not agree (${d.differences.length})</h5><p class="small text-muted">Nothing was changed because of these. Each says what is printed.</p>${lines(d.differences.map((x) => `<tr><td>${x.title ? `<strong>${esc(x.title)}.</strong> ` : ""}${esc(x.message)}
        ${x.where ? `<span class="small text-muted">${esc(x.where)}</span>` : ""}</td></tr>`))}</section>` : ""}
      ${open.length || d.issues.length || d.differences.length ? "" : note("Nothing here needs a decision: every entry names its holders and the figures agree.", "ok")}
      ${done.length ? `<details class="tbl-card p-3 mb-3"><summary>Allottees read from a sentence or typed in (${done.length})</summary>${lines(done.map(sentence))}</details>` : ""}
      ${d.notes.length ? `<details class="tbl-card p-3 mb-3"><summary>Other text in the workbook, not used (${d.notes.length})</summary>${lines(d.notes.map((n) => `<tr><td class="small">${esc(n.text)} <span class="text-muted">${esc(n.sheet)} row ${n.row}</span></td></tr>`))}</details>` : ""}
      <section class="tbl-card p-3"><h5>Workbooks</h5>${fileList("workbook")}${d.can_write ? `<div class="mt-3">${dropZone("ipoCap", ".xlsx,.xlsm", "A workbook of the same name replaces the one in use; another name is added to it")}</div>` : ""}</section>`;
  }

  function nameDialog(t) {
    const m = modal(`Allottees of ${fmtDate(t.date)}`, `<p class="small mb-1">${esc(t.nature)}: ${plural(t.shares, "share")}</p>${t.sentence ? `<p class="small text-muted">The workbook says: “${esc(t.sentence)}”</p>` : ""}
      <label class="form-label small mb-1" for="ipoPeople">One holder on each line: the name, then the number of shares. Two columns copied from Excel can be pasted.</label>
      <textarea class="form-control" id="ipoPeople" rows="10" spellcheck="false">${esc(t.allottees.map((a) => [a.name, a.shares ?? ""].join("\t")).join("\n"))}</textarea><div class="small mt-2" id="ipoSum" aria-live="polite"></div>`,
    [{ label: "Cancel", cls: "btn-outline-secondary" }, { label: "Save", cls: "btn-brand", act: async () => {
      const r = read();
      if (r.bad.length) { toast(`Line ${r.bad[0]} needs a name and a number of shares.`); return; }
      if (await run(() => I.capitalSave(engagementId, { allottees: { [t.key]: r.people } }), r.people.length ? "Allottees saved." : "Allottees cleared.")) m.close();
    } }]);
    const area = m.body.querySelector("#ipoPeople"), sum = m.body.querySelector("#ipoSum");
    const read = () => {
      const people = [], bad = [];
      area.value.split("\n").forEach((line, i) => {
        if (!line.trim()) return;
        const x = line.trim().match(/^(.+?)[\s,;:]+(\d[\d,]*)$/);
        if (x && Number(x[2].replaceAll(",", ""))) people.push({ name: x[1].trim(), shares: Number(x[2].replaceAll(",", "")) }); else bad.push(i + 1);
      });
      return { people, bad };
    };
    const count = () => {
      const r = read(), total = r.people.reduce((s, a) => s + a.shares, 0);
      sum.className = `small mt-2 ${total === t.shares && !r.bad.length ? "text-success" : "text-danger"}`;
      sum.textContent = `${num(total)} of ${num(t.shares)} shares, ${plural(r.people.length, "holder")}${r.bad.length ? `. Not understood: line ${r.bad.join(", ")}` : ""}`;
    };
    area.addEventListener("input", count);
    count();
  }

  /* ---- step 2 ---- */
  function stepHolders(box) {
    const roles = Object.entries(d.roles), can = d.can_write, off = can ? "" : "disabled";
    const chips = () => [["", "All"], ...roles].map(([k, l]) => `<button type="button" class="btn btn-sm ${view.role === k ? "btn-brand" : "btn-outline-brand"}" data-role-filter="${k}" aria-pressed="${view.role === k}">${k === "other" ? "Not marked" : l} (${d.holders.filter((h) => !k || h.role === k).length})</button>`).join(" ");
    const how = (h) => (h.role_by === "matrix" ? "from the matrix" : "");
    const rows = () => d.holders.filter((h) => (!view.role || h.role === view.role) && (!view.q || `${h.name} ${h.print_as || ""}`.toLowerCase().includes(view.q.toLowerCase()))).map((h) => `<tr data-holder="${esc(h.key)}"><td>${esc(h.name)}
      ${h.spellings.length > 1 ? `<div class="small text-muted">also ${esc(h.spellings.filter((s) => s !== h.name).join("; "))}</div>` : ""}</td><td class="num">${h.entries}</td>
      <td><select class="form-select form-select-sm" data-h="role" aria-label="Role of ${esc(h.name)}" ${off}>${roles.map(([k, l]) => `<option value="${k}" ${k === h.role ? "selected" : ""}>${l}</option>`).join("")}</select><div class="small text-muted" data-how>${how(h)}</div></td>
      <td><input class="form-control form-control-sm" data-h="print_as" maxlength="200" value="${esc(h.print_as || "")}" placeholder="${esc(h.name)}" aria-label="Name to print for ${esc(h.name)}" ${off}></td></tr>`).join("") || `<tr><td colspan="4" class="text-center text-muted p-4">No holder matches.</td></tr>`;
    const b = d.base;
    box.innerHTML = `<p class="small text-muted">Annexure C lists only the holders marked as promoters. The name you type on the right is printed instead of the workbook's; give two spellings of one holder the same name and they are taken together.</p>
      <section class="tbl-card p-3 mb-3"><div class="row g-3"><div class="col-lg-6"><h6>Promoter-group matrix (optional)</h6><p class="small text-muted">If the firm has the SEBI matrix for this client in Word, reading it marks the holders it names. A role you set yourself always stands.</p>
        ${fileList("matrix")}${d.unmatched.length ? `<details class="small mt-2"><summary>${plural(d.unmatched.length, "name")} of the matrix not in the workbooks</summary>${d.unmatched.map((u) => esc(u.name)).join("; ")}</details>` : ""}
        ${can ? `<div class="mt-2">${dropZone("ipoMatrix", ".docx", "Promoter-group matrix (.docx)")}</div>` : ""}</div>
        <div class="col-lg-6"><h6><label for="ipoBase">Shares before the Offer, fully diluted</label></h6><input class="form-control form-control-sm w-auto" id="ipoBase" inputmode="numeric" value="${b.given ? num(b.given) : ""}" placeholder="${num(b.worked_out)}" ${off}>
        <p class="small text-muted mt-2">The percentages in annexure C are of this number. Left blank it is ${num(b.worked_out)}: equity plus preference shares, one for one. Enter the number yourself if preference shares convert at another ratio or there are options.</p></div></div></section>
      <div class="list-bar"><div class="left d-flex gap-1 flex-wrap" id="ipoRoles">${chips()}</div><div class="right"><input type="search" class="form-control form-control-sm" id="ipoHolderQ" placeholder="Search holders" aria-label="Search holders" value="${esc(view.q)}"></div></div>
      <div class="tbl-card"><div class="table-responsive"><table class="table table-sm mb-0 ipo-holders"><thead><tr><th>Holder, as in the workbook</th><th class="num">Entries</th><th>Role</th><th>Name to print</th></tr></thead><tbody>${rows()}</tbody></table></div></div>`;
    const body = box.querySelector(".ipo-holders tbody");
    box.querySelector("#ipoHolderQ").addEventListener("input", (e) => { view.q = e.target.value.trim(); body.innerHTML = rows(); });
    box.querySelector("#ipoRoles").addEventListener("click", (e) => {
      const x = e.target.closest("[data-role-filter]");
      if (!x) return;
      view.role = x.dataset.roleFilter;
      box.querySelector("#ipoRoles").innerHTML = chips();
      body.innerHTML = rows();
    });
    if (!can) return;
    wireDrop(box, "ipoMatrix", (fs) => upload("matrix", fs[0]));
    // the table stays as it is after a save, so the box the user has moved on to keeps its focus and text
    const follow = () => {
      host.querySelector("[data-step=holders]").textContent = stepLabel("holders");
      box.querySelector("#ipoRoles").innerHTML = chips();
      body.querySelectorAll("[data-holder]").forEach((tr) => {
        const h = d.holders.find((x) => x.key === tr.dataset.holder), s = tr.querySelector("[data-h=role]");
        if (!h) return;
        if (s !== document.activeElement) s.value = h.role;
        tr.querySelector("[data-how]").textContent = how(h);
      });
    };
    const save = (payload) => { last = last.then(async () => { try { d = await I.capitalSave(engagementId, payload); if (box.isConnected) follow(); } catch (e) { toast([e.message, ...Object.values(e.fields || {})].join(" ")); if (box.isConnected) follow(); } }); };
    body.addEventListener("change", (e) => { const f = e.target.dataset.h; if (f) save({ holders: { [e.target.closest("[data-holder]").dataset.holder]: { [f]: e.target.value.trim() || null } } }); });
    box.querySelector("#ipoBase").addEventListener("change", (e) => {
      const raw = e.target.value.replace(/[\s,]/g, "");
      if (raw && !/^\d+$/.test(raw)) { toast("Enter a whole number of shares."); return; }
      e.target.value = raw ? num(raw) : "";
      save({ pre_offer_shares: raw ? Number(raw) : null });
    });
  }

  /* ---- step 3 ---- */
  const cellsHTML = (r) => r.cells.map((c, i) => (r.nested && r.nested_at === i ? `<td><table class="table table-sm mb-0 ipo-inner"><thead><tr>${r.nested.cols.map((x) => `<th>${esc(x)}</th>`).join("")}</tr></thead><tbody>${r.nested.rows
    .map((x) => `<tr><td>${esc(x[0])}</td><td class="num">${esc(x[1])}</td></tr>`).join("")}</tbody></table></td>` : `<td class="${/^[(\d]/.test(c) && /^[()\d,.\s-]+$/.test(c) ? "num" : ""}">${esc(c)}</td>`)).join("");
  function annexHTML(t) {
    const rows = view.all ? t.rows : t.rows.slice(0, SHOWN);
    return `<p class="small text-muted">${esc(t.about)}</p>${t.rows.length ? `<div class="table-responsive"><table class="table table-sm table-bordered ipo-annex"><thead><tr>${t.cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>
      ${rows.map((r) => (r.text ? `<tr class="ipo-${r.kind}"><td colspan="${t.cols.length}">${esc(r.text)}</td></tr>` : `<tr class="ipo-${r.kind}">${cellsHTML(r)}</tr>`)).join("")}</tbody></table></div>
      ${rows.length < t.rows.length ? `<button type="button" class="btn btn-sm btn-outline-brand" data-all>Show all ${num(t.rows.length)} rows</button>` : ""}` : `<div class="text-muted p-4 text-center">${t.key[0] === "C" ? "Mark at least one promoter in step 2." : "Nothing to list."}</div>`}`;
  }
  function stepAnnex(box) {
    const template = d.files.find((f) => f.kind === "template" && f.in_use), made = d.files.filter((f) => f.kind === "certificate"), cur = d.annexures.find((t) => t.key === view.annex) || d.annexures[0], newest = latest();
    const report = (f) => `<div class="small mt-2">${f.report.map((r) => `<div>${r.filled ? '<span class="badge-soft bs-ok">Filled</span>' : '<span class="badge-soft bs-part">Not filled</span>'} ${esc(r.label)}${r.why ? `: ${esc(r.why)}` : ""}</div>`).join("")}
      ${f.left ? `<div class="mt-1">${plural(f.left, "[●] mark")} left in the file to complete in Word${f.open ? `, among them the holders of ${plural(f.open, "event")}` : ""}.</div>` : ""}</div>`;
    box.innerHTML = `<section class="tbl-card p-3 mb-3"><h5>The certificate</h5><p class="small text-muted">Only the [●] under each annexure heading is replaced; the rest of the firm's file stays as it is. Read the result in Word before anyone signs it.</p>
      ${newest ? `${fileRow(newest)}${report(newest)}${made.length > 1 ? `<details class="small mt-1"><summary>Earlier (${made.length - 1})</summary>${made.slice(1).map(fileRow).join("")}</details>` : ""}` : ""}
      ${d.can_write ? `<div class="my-3"><label class="small"><input type="checkbox" id="ipoRelated" ${view.related ? "checked" : ""}> In annexure D, list only transfers to or from a promoter, the promoter group or a selling shareholder</label></div>
        ${template ? `<button type="button" class="btn btn-brand mb-2" id="ipoRefill">Fill ${esc(template.filename)}</button>` : ""}${dropZone("ipoCert", ".docx", template ? "Or another certificate file of the firm (.docx)" : "The firm's share capital certificate (.docx)")}` : ""}</section>
      <div class="d-flex gap-1 flex-wrap mb-2">${d.annexures.map((t) => `<button type="button" class="btn btn-sm ${t === cur ? "btn-brand" : "btn-outline-brand"}" data-annex="${t.key}" aria-pressed="${t === cur}">${esc(t.label)}</button>`).join("")}</div><section class="tbl-card p-3">${cur.key[0] === "C" && waiting().length ? note(`${plural(waiting().length, "event does", "events do")} not name the holders yet (step 1). Any shares a promoter received in ${waiting().length === 1 ? "it" : "them"} are missing below and in the totals.`) : ""}${annexHTML(cur)}</section>`;
    if (!d.can_write) return;
    const fill = async (file) => {
      toast("Filling the certificate…");
      try { const out = await I.capitalCertificate(engagementId, file, view.related); show(out); toast("Certificate filled."); I.openFile(out.certificate.document_id, out.certificate.filename).catch((e) => toast(e.message)); } catch (e) { toast(e.message); }
    };
    wireDrop(box, "ipoCert", (fs) => fill(fs[0]));
    if (template) box.querySelector("#ipoRefill").addEventListener("click", async (e) => { e.target.disabled = true; await fill(null); e.target.disabled = false; });
    box.querySelector("#ipoRelated").addEventListener("change", (e) => { view.related = e.target.checked; run(() => I.capital(engagementId, view.related)); });
  }

  host.onchange = null;
  host.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.step) { last.then(async () => { view.step = b.dataset.step; if (view.step === "annex" && view.related !== d.related_only) await run(() => I.capital(engagementId, view.related)); else draw(); }); }
    else if (b.dataset.annex) { view.annex = b.dataset.annex; view.all = false; const y = window.scrollY; draw(); window.scrollTo(0, y); }
    else if (b.dataset.open) I.openFile(b.dataset.open, b.textContent.trim()).catch((x) => toast(x.message));
    else if (b.dataset.use) run(() => I.capitalUse(engagementId, b.dataset.use, Boolean(b.dataset.on)), b.dataset.on ? "In use again." : "Set aside. It is kept and can be used again.");
    else if (b.dataset.name) nameDialog(d.to_name.find((t) => t.key === b.dataset.name));
    else if (b.dataset.all != null) { view.all = true; draw(); }
  };
  draw();
}
