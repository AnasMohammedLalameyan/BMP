/* FLA Return: reading figures from an Excel file. The file is read, everything found is shown with the cell it came from, and only what is ticked is saved. */

import * as F from "./act-fla-api.js";
import * as ai from "./act-fla-ai.js";
import { modal } from "./act-drafting-api.js";
import { esc, fmtDate, toast } from "./util.js";

const TITLE = { any: "Upload a file", financials: "Read the financial statements", overseas: "Read the overseas company's accounts", fla_file: "Read an FLA return in Excel" };
const HELP = {
  any: "Last year's FLA return, the company's financial statements, or the accounts of an overseas company, in Excel (.xlsx). The file is recognised, and you see what was read before anything is saved.",
  financials: "The company's own balance sheet, profit and loss account and notes, in Excel (.xlsx). You see every figure and where it is in the file before anything is saved.",
  overseas: "The balance sheet and profit and loss account of this overseas company, in Excel (.xlsx). Amounts stay in its own currency.",
  fla_file: "The firm's Excel of an earlier FLA return, or one downloaded from here (.xlsx). Last year's closing figures go to the previous-year column.",
};

/** Ask for the file, read it, and show what was found. `party`: the overseas company, for its accounts. */
export function openImport(d, kind, hooks, party) {
  const m = modal(`${TITLE[kind]}${party ? `: ${party.name}` : ""}`, `<div class="rec-error mb-2" role="alert" hidden></div><p class="small text-muted">${HELP[kind]}</p>
    <input type="file" class="form-control" accept=".xlsx,.xlsm" aria-label="Excel file">`, [{ label: "Cancel", cls: "btn-outline-secondary" },
    { label: "Read the file", cls: "btn-brand", act: async () => {
      const box = m.body.querySelector(".rec-error"), file = m.body.querySelector("input").files[0];
      if (!file) { box.textContent = "Choose a file."; box.hidden = false; return; }
      box.hidden = true;
      try { const got = await F.readFile(d.return.id, kind, file, party && party.id); m.close(); (got.kind === "fla_file" ? reviewReturn : reviewStatements)(d, got, file, hooks, party || d.parties.find((p) => p.id === got.party_id)); }
      catch (e) { box.textContent = e.message; box.hidden = false; }
    } }], { size: "" });
}

const notesHTML = (notes) => (notes.length ? `<div class="rec-note mb-3"><ul class="mb-0 ps-3">${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div>` : "");
const same = (a, b) => a != null && b != null && a !== "" && b !== "" && Number(a) === Number(b);

async function put(m, d, kind, file, party, choices, hooks) {
  const box = m.body.querySelector(".rec-error");
  box.hidden = true;
  try {
    const saved = await F.applyFile(d.return.id, kind, file, party && party.id, { updated_at: d.return.updated_at, ...(party ? { party_updated_at: party.updated_at } : {}), ...choices });
    m.close();
    toast(`${saved.imported} figure${saved.imported === 1 ? "" : "s"} put in the return.`);
    hooks.onSaved(saved);
  } catch (e) {
    box.textContent = [e.message, ...Object.entries(e.fields || {}).filter(([k]) => k !== "file").map(([, v]) => v)].join(" ");
    box.hidden = false;
    box.scrollIntoView({ block: "center" });
  }
}

/* ---- financial statements ---- */
function reviewStatements(d, got, file, hooks, party) {
  const over = got.kind === "overseas", y = d.return.year_end, lines = Object.fromEntries(got.lines.map((x) => [x.id, x])), worth = Object.fromEntries(got.units.map(([k, , w]) => [k, Number(w)]));
  const picks = Object.fromEntries(Object.entries(got.inputs).map(([k, i]) => [k, [...i.lines]])), units = Object.fromEntries(got.sheets.map((s) => [s.name, s.unit])), unsure = new Set(Object.keys(got.inputs).filter((k) => got.inputs[k].unsure));
  const byAi = new Set(), ticks = {}, rows = got.groups.flatMap((g) => g.rows), SIDES = [["prev", 0], ["cur", 1]];
  let investor = got.investors.length === 1 ? got.investors[0].id : null;

  const inputValue = (k, side) => {
    const input = got.inputs[k], found = picks[k].map((id) => lines[id]).filter((x) => x && x[side] != null).map((x) => {
      let v = Number(x[side]);
      if (x.loss && (k === "3.1" || k === "3.2")) v = -Math.abs(v);
      if (input.cost) v = Math.abs(v);
      return input.count ? v : v * worth[units[x.sheet] || "units"];
    });
    return found.length ? found.reduce((a, b) => a + b, 0) : null;
  };
  const value = (r, side) => {
    const parts = r.parts.map(([sign, k]) => [sign, inputValue(k, side)]);
    if (parts[0][1] == null) return null;
    const total = parts.reduce((sum, [sign, v]) => sum + (v == null ? 0 : sign === "+" ? v : -v), 0);
    return r.count ? String(Math.round(total)) : plain(over ? total : total / 100000, over ? 2 : 4);
  };
  const now = (cell) => (cell.startsWith("cap.") ? ((got.investors.find((p) => p.id === investor) || {}).figures || {}) : got.now)[cell];
  const doubtful = (r) => r.parts.some(([, k]) => unsure.has(k) && picks[k].length);
  const ticked = (r, cell, v) => (cell in ticks ? ticks[cell] : v != null && !now(cell) && !doubtful(r) && (r.signed || Number(v) >= 0));

  const option = (x, on) => `<option value="${esc(x.id)}" ${on ? "selected" : ""}>${esc(x.label.slice(0, 90))} · ${esc(["prev", "cur"].map((s) => (x[s] == null ? "–" : F.money(x[s]))).join(" / "))} · ${esc(x.sheet)}${esc(x.cells.filter(Boolean).length ? ` ${x.cells.filter(Boolean).pop()}` : "")}</option>`;
  const picker = (k, n) => { const x = lines[picks[k][n]]; return `<select class="form-select form-select-sm" data-pick="${esc(k)}" data-n="${n}" aria-label="Line for ${esc(got.inputs[k].label)}">${x ? option(x, true) : ""}<option value="" ${x ? "" : "selected"}>Not in this file</option></select>`; };
  const inputHTML = (k) => `<div class="fla-from"><span class="small text-muted">${esc(got.inputs[k].label)}${unsure.has(k) && picks[k].length ? ` ${F.badge(byAi.has(k) ? "AI: check" : "Check", "bs-warn")}` : ""}</span><div>${(picks[k].length ? picks[k] : [null]).map((_, n) => picker(k, n)).join("")}
    ${picks[k].length ? `<button type="button" class="btn btn-sm btn-link p-0" data-more="${esc(k)}">+ add another line</button>` : ""}</div></div>`;
  const cellHTML = (r, side) => {
    const cell = r.cells[SIDES.findIndex(([s]) => s === side)], v = value(r, side), was = now(cell);
    if (v == null) return `<td class="num text-muted">–${was ? `<div class="small">Now ${esc(F.money(was, r.count))}</div>` : ""}</td>`;
    if (same(v, was)) return `<td class="num">${esc(F.money(v, r.count))}<div class="small text-muted">Already so</div></td>`;
    return `<td class="num"><label><input type="checkbox" data-cell="${esc(cell)}" ${ticked(r, cell, v) ? "checked" : ""}> ${esc(F.money(v, r.count))}</label>${was ? `<div class="small fla-was">Now ${esc(F.money(was, r.count))}</div>` : ""}</td>`;
  };
  const started = new Set();                                              // an input used by two items is chosen once
  const rowHTML = (r) => {
    const own = r.parts.map(([, k]) => k).filter((k) => !started.has(k));
    own.forEach((k) => started.add(k));
    const how = r.parts.length > 1 ? `<div class="small text-muted">${esc(r.parts.map(([s, k], n) => `${n ? (s === "+" ? " + " : " − ") : ""}${got.inputs[k].label.toLowerCase()}`).join(""))}</div>` : "";
    return `<tr><th scope="row">${esc(r.label)}${how}</th><td class="fla-lines">${own.map(inputHTML).join("")}</td>${cellHTML(r, "prev")}${cellHTML(r, "cur")}</tr>`;
  };
  const tableHTML = () => { started.clear(); return got.groups.map((g) => `<h5 class="mt-3">${esc(g.title)}</h5>${g.title === "Balances with the direct investor" && got.investors.length > 1 ? `<div class="mb-2"><select class="form-select form-select-sm w-auto" data-investor aria-label="Direct investor"><option value="">Choose the investor…</option>${got.investors.map((p) => `<option value="${p.id}" ${p.id === investor ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></div>` : ""}
    <div class="table-responsive"><table class="table table-sm fla-import mb-0"><thead><tr><th>Item</th><th>Line in the file</th><th class="num">${over ? `Up to 31 Mar ${y - 1}` : `31 Mar ${y - 1}`}</th><th class="num">${over ? `Up to 31 Mar ${y}` : `31 Mar ${y}`}</th></tr></thead><tbody>${g.rows.map(rowHTML).join("")}</tbody></table></div>`).join(""); };

  const people = got.people.length ? `<h5 class="mt-3">Shareholders abroad named in the notes</h5>${got.people.map((p, n) => `<div class="small mb-1"><label>${p.known ? "" : `<input type="checkbox" data-person="${n}" ${got.investors.length ? "" : "checked"}> `}${esc(p.name)}${p.country ? `, ${esc(p.country)}` : ""}: ${esc([p.pct_prev, p.pct_cur].map((v) => (v == null ? "–" : `${F.money(v)}%`)).join(" / "))}</label> <span class="text-muted">${esc(p.sheet)} ${esc(p.cell)}${p.known ? " · already in the return" : ""}</span></div>`).join("")}` : "";
  const m = modal(`${party ? `${party.name}: ` : ""}${got.filename}`, `<div class="rec-error mb-2" role="alert" hidden></div>${notesHTML(got.notes)}
    <div class="table-responsive"><table class="table table-sm data-table mb-2"><thead><tr><th>Sheet</th><th>Read as</th><th>Columns</th><th>Figures are in</th></tr></thead><tbody>${got.sheets.map((s) => `<tr><td>${esc(s.name)}</td><td>${esc(s.kind)}</td><td>${esc(s.heads)}</td>
      <td><select class="form-select form-select-sm fla-unit" data-unit="${esc(s.name)}" aria-label="Unit of ${esc(s.name)}">${got.units.map(([k, label]) => `<option value="${k}" ${k === s.unit ? "selected" : ""}>${esc(label)}</option>`).join("")}</select></td></tr>`).join("")}</tbody></table></div>
    <p class="small text-muted mb-0">Below, amounts are in ${over ? "the company's own currency, in full" : "₹ lakh"}. Ticked figures go into the return. A figure that is already entered is only replaced if you tick it.</p>
    ${over && got.currency.found ? `<label class="small mt-2"><input type="checkbox" data-currency ${got.currency.now ? "" : "checked"}> Currency: ${esc(got.currency.found)}${got.currency.now ? ` (now ${esc(got.currency.now)})` : ""}</label>` : ""}
    <div data-ai-box></div><div data-table></div>${people}`, [{ label: "Cancel", cls: "btn-outline-secondary" }, { label: "Put ticked figures in the return", cls: "btn-brand", act: () => {
    const cells = {};
    rows.forEach((r) => r.cells.forEach((cell, n) => { const v = value(r, SIDES[n][0]); if (v != null && !same(v, now(cell)) && ticked(r, cell, v)) cells[cell] = v; }));
    return put(m, d, got.kind, file, party, { picks, units, cells, investor_id: investor, people: [...m.body.querySelectorAll("[data-person]:checked")].map((el) => got.people[Number(el.dataset.person)].name),
      ...(m.body.querySelector("[data-currency]:checked") ? { currency: got.currency.found } : {}) }, hooks);
  } }], { size: "modal-xl" });

  const table = m.body.querySelector("[data-table]"), draw = () => { table.innerHTML = tableHTML(); };
  draw();
  const aiBox = m.body.querySelector("[data-ai-box]"), wanted = () => Object.keys(picks).filter((k) => !picks[k].length && table.querySelector(`[data-pick="${CSS.escape(k)}"]`));
  if (ai.enabled() && d.can_edit && wanted().length) {
    aiBox.innerHTML = `<div class="ai-box mt-3"><button type="button" class="btn btn-sm btn-outline-brand">Look for the lines not found</button> <span class="small text-muted">Only the wording of the lines is sent to the AI service, no amounts. Nothing it suggests is ticked for you.</span><div class="small mt-1" role="status"></div></div>`;
    const btn = aiBox.querySelector("button"), note = aiBox.querySelector("[role=status]");
    btn.addEventListener("click", async () => {
      if (!wanted().length) { note.textContent = "A line is already chosen for every item."; return; }
      btn.disabled = true;
      note.textContent = "Looking…";
      try {
        const out = await ai.findLines(d.return.id, got.kind, file, party, picks), found = Object.keys(out.picks).filter((k) => !picks[k].length);      // not over a line chosen meanwhile
        out.lines.forEach((x) => { if (!lines[x.id]) { lines[x.id] = x; got.lines.push(x); } });
        found.forEach((k) => { picks[k] = out.picks[k]; unsure.add(k); byAi.add(k); });
        rows.filter((r) => r.parts.some(([, k]) => found.includes(k))).forEach((r) => r.cells.forEach((cell) => { delete ticks[cell]; }));
        draw();
        note.textContent = [found.length ? `Suggested for: ${found.map((k) => got.inputs[k].label).join(", ")}. Compare each line with the file, then tick its figures.` : "No other line in this file seems to give these items.",
          out.limited ? "The AI service reached its limit for this minute, so not every line was looked at. Try again in a minute." : out.all_read ? "" : "The file is long: only its first lines were looked at."].filter(Boolean).join(" ");
      } catch (e) { note.textContent = ai.said(e); } finally { btn.disabled = false; }
    });
  }
  const full = (el) => {                                                  // the whole list only once it is opened: there can be hundreds of lines
    if (el.dataset.full) return;
    el.dataset.full = "1";
    const now_ = el.value;
    el.innerHTML = `<option value="">Not in this file</option>${got.lines.map((x) => option(x, x.id === now_)).join("")}`;
    el.value = now_;
  };
  ["mousedown", "focusin"].forEach((type) => table.addEventListener(type, (e) => { if (e.target.matches("[data-pick]")) full(e.target); }));
  m.body.addEventListener("change", (e) => {
    const el = e.target, k = el.dataset.pick;
    if (el.dataset.cell) { ticks[el.dataset.cell] = el.checked; return; }
    if (el.dataset.unit) units[el.dataset.unit] = el.value;
    else if ("investor" in el.dataset) investor = el.value ? Number(el.value) : null;
    else if (k) {
      if (el.value) picks[k][Number(el.dataset.n)] = el.value; else picks[k].splice(Number(el.dataset.n), 1);
      picks[k] = [...new Set(picks[k])];
      unsure.delete(k);
    } else return;
    draw();
    if (k) { const again = table.querySelector(`[data-pick="${CSS.escape(k)}"][data-n="${el.dataset.n}"]`); if (again) again.focus(); }
  });
  table.addEventListener("click", (e) => {
    const more = e.target.closest("[data-more]");
    if (!more) return;
    const n = picks[more.dataset.more].length;
    more.insertAdjacentHTML("beforebegin", picker(more.dataset.more, n));
    table.querySelector(`[data-pick="${CSS.escape(more.dataset.more)}"][data-n="${n}"]`).focus();
    more.remove();
  });
}

/** 12.3000 -> "12.3", never "1e-7". */
function plain(n, places) { const s = n.toFixed(places).replace(/\.?0+$/, ""); return s === "-0" ? "0" : s; }

/* ---- an FLA return in Excel ---- */
function reviewReturn(d, got, file, hooks) {
  const line = (group, id, x, shown) => { const eq = x.now === x.value || same(x.now, x.value); return `<tr><th scope="row"><label>${eq ? "" : `<input type="checkbox" data-${group}="${esc(id)}" ${x.now ? "" : "checked"}> `}${esc(x.label)}</label></th><td class="num fla-wrap">${esc(shown(x.value))}</td><td class="num ${eq || !x.now ? "text-muted" : "fla-was"}">${eq ? "Already so" : x.now ? esc(shown(x.now)) : "–"}</td><td class="small text-muted">${esc(x.from.replace("!", " "))}</td></tr>`; };
  const table = (title, body) => (body ? `<h5 class="mt-3">${title}</h5><div class="table-responsive"><table class="table table-sm fla-import mb-0"><thead><tr><th>Item</th><th class="num">In the file</th><th class="num">In the return now</th><th>Cell</th></tr></thead><tbody>${body}</tbody></table></div>` : "");
  const text = (v) => v, amount = (whole) => (v) => (/^-?\d+(\.\d+)?$/.test(v) ? F.money(v, whole) : v);
  const pct = (p) => [p.pct_prev, p.pct_cur].map((v) => (v == null ? "–" : `${F.money(v)}%`)).join(" / ");
  const m = modal(`${got.filename}${got.year ? ` (return for ${got.year})` : ""}`, `<div class="rec-error mb-2" role="alert" hidden></div>${notesHTML(got.notes)}<p class="small text-muted mb-0">Ticked lines go into the return. Something already entered is only replaced if you tick it. Totals are worked out again here.</p>
    ${table("Company details", got.particulars.map((x) => line("particular", x.id, x, text)).join(""))}
    ${table("Amounts", got.figures.map((x) => line("figure", x.cell, x, amount(x.count))).join(""))}
    ${got.parties.length ? `<h5 class="mt-3">Investors and overseas companies</h5>${got.parties.map((p) => `<div class="small mb-1"><label>${p.known && !p.new ? "" : `<input type="checkbox" data-party="${p.n}" checked> `}<strong>${esc(p.name)}</strong>${p.country && p.country !== p.name ? `, ${esc(p.country)}` : ""}: ${esc(pct(p))}</label> <span class="text-muted">${esc(p.kind)} · ${p.known ? (p.new ? `already in the return; ${p.new} blank${p.new === 1 ? "" : "s"} can be filled` : "already in the return") : `new, with ${p.amounts} amount${p.amounts === 1 ? "" : "s"}`}</span></div>`).join("")}` : ""}`,
  [{ label: "Cancel", cls: "btn-outline-secondary" }, { label: "Put ticked lines in the return", cls: "btn-brand", act: () => {
    const on = (group) => [...m.body.querySelectorAll(`[data-${group}]:checked`)].map((el) => el.dataset[group]);
    return put(m, d, "fla_file", file, null, { particulars: on("particular"), figures: on("figure"), parties: on("party").map(Number) }, hooks);
  } }], { size: "modal-xl" });
}

/* ---- the files of a return ---- */
const KIND = { financials: "Financial statements", overseas: "Overseas company's accounts", fla_file: "FLA return in Excel" };
export function filesHTML(d) {
  if (!d.files.length) return "";
  return `<h5>Files read</h5><div class="tbl-card mb-3"><div class="table-responsive"><table class="table table-sm data-table mb-0"><thead><tr><th>File</th><th>What it is</th><th class="num">Figures used</th><th>Read by</th></tr></thead><tbody>${d.files.map((f) => `<tr><td><button type="button" class="btn btn-link p-0 text-start" data-doc="${f.document_id}">${esc(f.filename)}</button></td>
    <td>${KIND[f.kind]}${f.party ? `: ${esc(f.party)}` : ""}</td><td class="num">${f.figures}</td><td>${esc(f.created_by_name || "–")}, ${esc(fmtDate(f.created_at))}</td></tr>`).join("")}</tbody></table></div></div>`;
}
