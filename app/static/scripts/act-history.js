/* The change history of one record and its parts, newest first (Private Placement, IPO Due Diligence). */

import { esc, fmtDate, fmtDateTime, words } from "./util.js";

const shown = (v) => v == null || v === "" ? "blank" : v === true ? "yes" : v === false ? "no" : /^\d{4}-\d{2}-\d{2}T/.test(v) ? fmtDateTime(v) : /^\d{4}-\d{2}-\d{2}$/.test(v) ? fmtDate(v) : words(v);

/** load(offset) -> {entries, has_more} */
export async function renderHistory(host, load) {
  host.innerHTML = `<div data-hist></div><button class="btn btn-sm btn-outline-brand" type="button" hidden>Show older</button>`;
  const list = host.querySelector("[data-hist]"), older = host.querySelector("button");
  let offset = 0;
  const more = async () => {
    try {
      const out = await load(offset);
      if (!host.isConnected) return;
      offset += out.entries.length;
      list.insertAdjacentHTML("beforeend", out.entries.map((e) => `<div class="hist-item hist-op-${esc(e.operation)}"><div class="when">${esc(fmtDateTime(e.at))} · ${esc(e.actor)}</div>
        <div><strong>${esc(e.what)}</strong> ${e.operation === "INSERT" ? "added" : ""}</div>${Object.entries(e.changes).map(([k, c]) => `<div class="chg">${esc(words(k))}: ${esc(shown(c.from))} → ${esc(shown(c.to))}</div>`).join("")}</div>`).join(""));
      older.hidden = !out.has_more;
    } catch (e) { list.innerHTML = `<div class="rec-error">${esc(e.message)}</div>`; }
  };
  older.addEventListener("click", more);
  await more();
}
