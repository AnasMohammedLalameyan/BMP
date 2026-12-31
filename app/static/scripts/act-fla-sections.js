/* FLA Return: Sections 1 to 4. Totals and checks come from the server as you type; nothing is kept until Save. */

import * as F from "./act-fla-api.js";
import { modal } from "./act-drafting-api.js";
import { openImport } from "./act-fla-import.js";
import { debounce, esc, toast } from "./util.js";

const AMOUNTS = ["amtPrev", "amtCur"], SHARES = ["shPrev", "shCur"];
const points = (r) => [`31 Mar ${r.year_end - 1}`, `31 Mar ${r.year_end}`];
const flows = (r) => [`Apr ${r.year_end - 2} – Mar ${r.year_end - 1}`, `Apr ${r.year_end - 1} – Mar ${r.year_end}`];
const entered = (r) => !r.calc && !r.pct;

/* ---- a table of amounts. o: {rows, store, values, prefix, shares, heads, off, guidance, worked, first} ---- */
function gridHTML(o) {
  const prefix = o.prefix || "", worked = o.worked || {};
  const cell = (r, col) => {
    const key = `${prefix}${r.id}.${col}`, whole = r.whole || SHARES.includes(col);
    if (r.pct && SHARES.includes(col)) return "<td></td>";
    if (!entered(r)) return `<td class="num"><output data-out="${esc(key)}" ${whole ? "data-whole" : ""}>${esc(F.money(o.values[key], whole))}</output>${r.pct ? "%" : ""}</td>`;
    const label = [r.label, o.heads[/Prev$/.test(col) ? 0 : 1], ...(SHARES.includes(col) ? ["shares"] : [])].join(", ");
    const source = F.sourceButton(o.sources, `${o.owner || ""}${key}`);
    if (o.off) return `<td class="num">${source}${esc(F.money(o.store[key] ?? (worked[key] ? o.values[key] : null), whole))}</td>`;
    return `<td>${source}<input class="form-control form-control-sm num" name="${esc(key)}" inputmode="${whole ? "numeric" : "decimal"}" autocomplete="off" aria-label="${esc(label)}" value="${esc(o.store[key] ?? "")}"
      ${worked[key] ? `placeholder="${esc(F.money(o.values[key]))}"` : ""}></td>`;
  };
  const cols = o.shares ? [...SHARES, ...AMOUNTS] : AMOUNTS;
  const typed = (group) => o.rows.some((r) => r.id.replace(/\d+$/, "") === group && cols.some((c) => o.store[`${prefix}${r.id}.${c}`]));
  const group = (r) => (/^(eq|pps)\d+$/.exec(r.id) || [])[1];
  const opener = { "2.1.1": "eq", "2.1.2": "pps" };
  return `<div class="table-responsive"><table class="table table-sm fla-grid mb-0"><thead>${o.shares ? `<tr><th rowspan="2">Item</th><th colspan="2">Number of shares</th><th colspan="2">Amount (₹ lakh)</th></tr><tr>${[...o.heads, ...o.heads].map((h) => `<th>${h}</th>`).join("")}</tr>`
    : `<tr><th>${o.first || "Item"}</th>${o.heads.map((h) => `<th>${h}</th>`).join("")}</tr>`}</thead><tbody>
    ${o.rows.map((r) => { const g = group(r), opens = opener[r.id]; return `<tr class="${entered(r) ? "" : "fla-total"}" ${g ? `data-group="${g}" ${typed(g) || g === "eq" ? "" : "hidden"}` : ""}><th scope="row" class="${r.indent ? "ps-4" : ""}">${esc(r.label)} ${F.helpButton(o.guidance, r.help || r.id)}
      ${opens ? `<button type="button" class="btn btn-sm btn-link p-0 ms-1" data-types="${opens}" aria-expanded="${typed(opens) || opens === "eq"}">${typed(opens) || opens === "eq" ? "Hide" : "Show"} types</button>` : ""}
      ${r.id === "4.2" && !o.off ? `<button type="button" class="btn btn-sm btn-link p-0 ms-1" data-retained>Use 3.5</button>` : ""}</th>${cols.map((c) => cell(r, c)).join("")}</tr>`; }).join("")}</tbody></table></div>`;
}

function redraw(root, values, worked) {
  root.querySelectorAll("[data-out]").forEach((el) => { el.textContent = F.money(values[el.dataset.out], "whole" in el.dataset); });
  if (worked) AMOUNTS.forEach((c) => { const el = root.querySelector(`[name="cap.1.1.${c}"]`); if (el) el.placeholder = worked[`cap.1.1.${c}`] ? F.money(values[`cap.1.1.${c}`]) : ""; });
}

/** What was typed since the page was drawn: {name: text or null}. */
function changes(root, before) {
  const out = {};
  root.querySelectorAll("[name]").forEach((el) => { const v = el.value.trim(); if (v !== before[el.name]) out[el.name] = v || null; });
  return out;
}
const snapshot = (root) => Object.fromEntries([...root.querySelectorAll("[name]")].map((el) => [el.name, el.value.trim()]));

function wire(root, guidance, sources) {
  root.addEventListener("input", (e) => { const dot = e.target.parentElement.querySelector(":scope > .fla-src"); if (dot) dot.remove(); });       // changed by hand: no longer the file's
  root.addEventListener("click", (e) => {
    const help = e.target.closest("[data-help]"), types = e.target.closest("[data-types]"), src = e.target.closest("[data-src]");
    if (src) F.openSource(sources[src.dataset.src]);
    if (help) F.openHelp(guidance, help.dataset.help);
    if (types) {
      const open = types.getAttribute("aria-expanded") !== "true";
      types.setAttribute("aria-expanded", String(open));
      types.textContent = `${open ? "Hide" : "Show"} types`;
      root.querySelectorAll(`[data-group="${types.dataset.types}"]`).forEach((tr) => { tr.hidden = !open; });
    }
  });
}

/** Ask for the totals shortly after the last key; an answer that has been overtaken is dropped. */
function live(root, ask, show) {
  let turn = 0;
  const run = debounce(async () => {
    const mine = ++turn;
    try { const w = await ask(); if (mine === turn && root.isConnected) show(w); } catch (e) { /* a half-typed figure: Save reports it */ }
  }, 450);
  root.addEventListener("input", (e) => { e.target.classList.remove("is-invalid"); turn += 1; run(); });
}

function field(f, value, off, guidance, sources = {}) {
  const id = `fla_${f.id}`, off_ = off ? "disabled" : "";
  const box = f.options ? `<select class="form-select form-select-sm" id="${id}" name="${f.id}" aria-label="${esc(f.label)}" ${off_}>${["", ...f.options].map((o) => `<option value="${esc(o)}" ${o === (value || "") ? "selected" : ""}>${esc(o || "Choose…")}</option>`).join("")}</select>`
    : `<input class="form-control form-control-sm" id="${id}" name="${f.id}" aria-label="${esc(f.label)}" type="${f.type === "date" || f.type === "month" ? f.type : "text"}" ${f.type === "pct" ? 'inputmode="decimal"' : f.type === "count" ? 'inputmode="numeric"' : ""} value="${esc(value)}" autocomplete="off" ${off_}>`;
  return `<div class="rec-field"><label for="${id}">${esc(f.label)}${f.required ? ' <span class="req">*</span>' : ""} ${F.helpButton(guidance, f.help || f.id)}${F.sourceButton(sources, f.id)}</label>${box}</div>`;
}

/** Section `sec` (s1..s4). hooks: {setDirty, isDirty, onSaved(detail), reload}. `jump`: the finding to go to. */
export function render(host, d, shape, sec, hooks, jump) {
  const r = d.return, off = !d.can_edit, g = shape.guidance, grid = (o) => gridHTML({ store: r.figures, values: d.work.values, sources: d.sources, off, guidance: g, heads: points(r), ...o });
  const section = (title, body, tools) => `<section class="rec-section"><div class="d-flex justify-content-between align-items-start gap-2 flex-wrap"><h4>${esc(title)}</h4>${tools || ""}</div>${body}</section>`;
  const singles = Object.entries(shape.singles).filter(([, s]) => s.section === sec).map(([id, s]) => ({ id, ...s }));
  let body = "";
  if (sec === "s1") body = section("Company details", `<div class="rec-grid">${shape.particulars.map((f) => field(f, r.particulars[f.id], off, g, d.sources)).join("")}</div>`);
  if (sec === "s2") body = shape.section2.map((b) => section(b.title, grid({ rows: b.rows, shares: b.shares, heads: b.flow ? flows(r) : points(r) }))).join("");
  if (sec === "s3" || sec === "s4") {
    const start = singles.filter((s) => s.type === "month"), rest = singles.filter((s) => s.type !== "month");
    body = `<section class="rec-section"><div class="rec-grid">${start.map((f) => field(f, r.figures[f.id], off, g, d.sources)).join("")}</div></section>`
      + Object.entries(shape.parties).filter(([, p]) => p.section === sec).map(([kind, p]) => partiesHTML(d, kind, p, off, section, g)).join("")
      + shape.blocks[sec].map((b, n) => section(b.title, `${n ? "" : `<div class="rec-grid mb-2">${rest.map((f) => field(f, r.figures[f.id], off, g, d.sources)).join("")}</div>`}${grid({ rows: b.rows, prefix: `${b.id}.`, first: "Amount (₹ lakh)" })}`)).join("");
  }
  const found = d.work.findings.filter((f) => f.section === sec && f.level !== "note");
  host.innerHTML = `<form novalidate><div class="rec-error mb-2" role="alert" hidden></div>${found.length ? `<div class="rec-note mb-2">${found.length === 1 ? esc(found[0].text) : `${found.length} things to look at in this section. <a href="#/fla/${r.id}/checks">See the checks</a>`}</div>` : ""}
    ${sec === "s2" ? `<p class="small text-muted">Amounts are in ₹ lakh: ₹1,50,000 is 1.5. ${F.helpButton(g, "topic:inrlakh")} ${off ? "" : `<button type="button" class="btn btn-sm btn-outline-brand ms-2" data-read>Read from the financial statements…</button>`}${Object.keys(d.sources).length ? `<span class="d-block small mt-1"><span class="fla-src d-inline-block" aria-hidden="true"></span> Read from a file. Click the dot to see where.</span>` : ""}</p>` : ""}${body}
    ${off ? "" : `<div class="pp-savebar"><button type="submit" class="btn btn-brand">Save</button><span class="small text-muted" data-state></span></div>`}</form>`;
  const root = host.querySelector("form"), box = root.querySelector(".rec-error"), before = snapshot(root);
  wire(root, g, d.sources);
  const pay = () => { const c = changes(root, before); return sec === "s1" ? { particulars: c } : { figures: c }; };
  root.addEventListener("click", (e) => {
    const add = e.target.closest("[data-add]"), open = e.target.closest("[data-party]"), read = e.target.closest("[data-read]");
    if (!add && !open && !read) return;
    if (hooks.isDirty()) { toast("Save the changes on this page first."); return; }
    if (read) { openImport(d, "financials", hooks); return; }
    partyForm(d, shape, add ? { kind: add.dataset.add } : d.parties.find((p) => p.id === Number(open.dataset.party)), hooks);
  });
  if (!off) {
    const dirty = (on) => { hooks.setDirty(on); root.querySelector("[data-state]").textContent = on ? "Changes not saved" : ""; };
    root.addEventListener("input", () => dirty(true));
    live(root, () => F.workOut(r.id, pay()), (w) => redraw(root, w.values));
    const use = root.querySelector("[data-retained]");
    if (use) use.addEventListener("click", async () => {
      try {
        const w = await F.workOut(r.id, pay());
        AMOUNTS.forEach((c) => { if (w.values[`3.5.${c}`] != null) root.elements[`4.2.${c}`].value = w.values[`3.5.${c}`]; });
        dirty(true);
      } catch (e) { F.showErrors(root, e, box); }
    });
    root.addEventListener("submit", async (e) => {
      e.preventDefault();
      const body = pay(), btn = root.querySelector("[type=submit]");
      if (!Object.keys(Object.values(body)[0]).length) { dirty(false); toast("Nothing to save."); return; }
      btn.disabled = true;
      box.hidden = true;
      try { const saved = await F.save(r.id, { ...body, updated_at: r.updated_at }); dirty(false); toast("Saved."); hooks.onSaved(saved); }
      catch (err) {
        F.showErrors(root, err, box);
        if (err.code === "stale") {
          const again = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-sm btn-outline-brand ms-2", textContent: "Reload (your changes here are lost)" });
          again.addEventListener("click", () => { dirty(false); hooks.reload(); });
          box.append(again);
        }
      } finally { btn.disabled = false; }
    });
  }
  if (jump && jump.party) { const p = d.parties.find((x) => x.id === jump.party); if (p) partyForm(d, shape, p, hooks); }
  else if (jump) {
    const name = jump.field || jump.cell, el = name && (root.querySelector(`[name="${CSS.escape(name)}"]`) || root.querySelector(`[data-out="${CSS.escape(name)}"]`));
    if (el) { el.scrollIntoView({ block: "center" }); if (el.focus) el.focus({ preventScroll: true }); }
  }
}

/* ---- foreign investors and overseas companies ---- */
function partiesHTML(d, kind, p, off, section, g) {
  const r = d.return, mine = d.parties.filter((x) => x.kind === kind), [was, now] = points(r), sum = d.work.sums[kind], one = (id, k) => (d.work.parties[id] || {})[k];
  const amounts = (get) => ["cap.1.0", "cap.2.0"].flatMap((k) => AMOUNTS.map((c) => `<td class="num">${esc(F.money(get(`${k}.${c}`)))}</td>`)).join("");
  const add = off ? "" : `<button type="button" class="btn btn-sm btn-outline-brand" data-add="${kind}">+ Add ${p.one === "investor" || p.one === "overseas company" ? `an ${p.one}` : `a ${p.one}`}</button>`;
  return section(p.title, `<div class="small text-muted mb-2">${F.helpButton(g, { fdi_10: "s3:investor", fdi_lt10: "s3:lt10" }[kind] || "s4:overview")} ${p.by_country ? "One line for each country, with the holding of all its investors together." : `Each ${p.one} has its own amounts.`}</div>
    ${mine.length ? `<div class="table-responsive"><table class="table table-sm data-table fla-parties mb-0"><thead><tr><th>${p.by_country ? "Country" : "Name"}</th>${p.by_country ? "" : "<th>Country</th>"}<th class="num">% ${was}</th><th class="num">% ${now}</th><th class="num">Equity ${was}</th><th class="num">Equity ${now}</th><th class="num">Other capital ${was}</th><th class="num">Other capital ${now}</th></tr></thead>
      <tbody>${mine.map((x) => `<tr data-party="${x.id}"><td><button type="button" class="btn btn-link p-0 text-start">${esc(p.by_country ? x.country || x.name : x.name)}</button></td>${p.by_country ? "" : `<td>${esc(x.country || "–")}</td>`}<td class="num">${x.pct_prev == null ? "–" : esc(F.money(x.pct_prev))}</td><td class="num">${x.pct_cur == null ? "–" : esc(F.money(x.pct_cur))}</td>
        ${amounts((k) => one(x.id, k))}</tr>`).join("")}${mine.length > 1 ? `<tr class="fla-total"><td>Total</td>${p.by_country ? "" : "<td></td>"}<td></td><td></td>${amounts((k) => sum[k])}</tr>` : ""}</tbody></table></div>` : `<div class="small text-muted">None entered.</div>`}`, add);
}

function partyForm(d, shape, party, hooks) {
  const r = d.return, p = shape.parties[party.kind], off = !d.can_edit, g = shape.guidance, isNew = !party.id;
  const store = party.figures || {}, values = d.work.parties[party.id] || {}, worked = d.work.worked[party.id] || {}, [was, now] = points(r);
  const grid = (o) => gridHTML({ store, values, worked, sources: d.sources, owner: `p${party.id}:`, off, guidance: g, heads: points(r), ...o });
  const fields = [...(p.by_country ? [] : [{ id: "name", label: p.one === "investor" ? "Name of the investor" : "Name of the overseas company", required: true, help: "-" }]), { id: "country", label: "Country of residence", required: true, help: "-" },
    { id: "pct_prev", label: `Holding %, ${was}`, type: "pct", help: "-" }, { id: "pct_cur", label: `Holding %, ${now}`, type: "pct", help: "-" }];
  const m = modal(isNew ? `Add ${p.one === "country" ? "a country" : `an ${p.one}`}` : (p.by_country ? party.country : party.name) || party.name || "", `<form novalidate><div class="rec-error mb-2" role="alert" hidden></div><div class="rec-grid mb-3">${fields.map((f) => field(f, party[f.id] == null ? "" : f.type === "pct" ? String(Number(party[f.id])) : party[f.id], off, g)).join("")}</div>
    ${p.accounts ? `<div class="d-flex justify-content-between align-items-start gap-2 flex-wrap"><h5>Its accounts, in its own currency</h5>${off || isNew ? "" : `<button type="button" class="btn btn-sm btn-outline-brand" data-accounts>Read its accounts…</button>`}</div><div class="rec-grid mb-2">${field({ id: "currency", label: "3.1 Currency (three-letter code)", help: "die:fin" }, store.currency, off, g)}</div>${grid({ rows: p.accounts, prefix: "acc.", first: "In that currency, in full (not lakh)" })}` : ""}
    <h5 class="mt-3">Capital, in ₹ lakh</h5><div class="small text-muted mb-1" data-how>${how(worked)}</div>${grid({ rows: p.rows, prefix: "cap.", first: "Amount (₹ lakh)" })}</form>`, off ? null : [
    ...(isNew ? [] : [{ label: "Remove", cls: "btn-outline-secondary me-auto", act: async () => {
      if (!window.confirm(`Remove ${party.name || party.country} from this return?`)) return;
      try { const saved = await F.removeParty(r.id, party.id); m.close(); toast("Removed."); hooks.onSaved(saved); } catch (e) { F.showErrors(root, e, box); }
    } }]), { label: "Cancel", cls: "btn-outline-secondary" },
    { label: "Save", cls: "btn-brand", act: async () => {
      box.hidden = true;
      try { const saved = isNew ? await F.addParty(r.id, body()) : await F.saveParty(r.id, party.id, { ...body(), updated_at: party.updated_at }); m.close(); toast("Saved."); hooks.onSaved(saved); }
      catch (e) { F.showErrors(root, e, box); }
    } }], { size: "modal-xl" });
  const root = m.body.querySelector("form"), box = root.querySelector(".rec-error"), before = isNew ? {} : snapshot(root), top = ["name", "country", "pct_prev", "pct_cur"];
  function body() {
    const c = changes(root, before), out = { figures: {} };
    Object.entries(c).forEach(([k, v]) => { if (top.includes(k)) out[k] = v; else out.figures[k] = v; });
    return isNew ? { kind: party.kind, ...out } : out;
  }
  root.addEventListener("submit", (e) => e.preventDefault());
  wire(root, g, d.sources);
  const accounts = root.querySelector("[data-accounts]");
  if (accounts) accounts.addEventListener("click", () => {
    if (Object.keys(changes(root, before)).length) { toast("Save your changes first."); return; }
    m.close();
    openImport(d, "overseas", hooks, party);
  });
  if (!off) live(root, () => F.workOut(r.id, { party: { id: party.id, kind: party.kind, ...body() } }), (w) => {
    const mine = w.worked[party.id || 0] || {};
    redraw(root, w.parties[party.id || 0] || {}, mine);
    root.querySelector("[data-how]").textContent = how(mine);
  });
}
const how = (worked) => { const w = Object.values(worked)[0]; return w ? `1.1 is worked out while it is blank: ${w}. Type an amount to use that instead.` : ""; };
