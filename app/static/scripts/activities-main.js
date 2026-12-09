/* Activities Dashboard: boot, sign-in check, company and financial-year pickers, the eight-register sidebar, routing. */

import * as api from "./api.js";
import * as minApi from "./act-api.js";
import * as register from "./act-register.js";
import * as ai from "./act-ai.js";
import { state } from "./state.js";
import { $, $$, esc, fmtDate, toast } from "./util.js";
import * as D from "./act-drafting-api.js";
import { openMcaImport } from "./act-mca-import.js";
import * as resolutionsScreen from "./act-resolutions.js";
import * as reviewerScreen from "./act-reviewer.js";
import * as calendarScreen from "./act-calendar.js";
import * as templatesScreen from "./act-doc-templates.js";
import { openDocSettings } from "./act-doc-settings.js";

let registers = [];

/* Board Meeting drafting screens (Activities Dashboard only), as in the client's app: Resolution Master, Document
   Reviewer, Compliance Calendar and - for administrators - Document Templates. Document settings is a button at the
   foot of the sidebar (openDocSettings) and the letterhead is set per company from the register (act-letterhead.js). */
const DRAFTING = [
  { key: "resolutions", name: "Resolution Master", screen: resolutionsScreen },
  { key: "reviewer", name: "Document Reviewer", screen: reviewerScreen },
  { key: "calendar", name: "Compliance Calendar", screen: calendarScreen },
  { key: "templates", name: "Document Templates", screen: templatesScreen, admin: true },
];
const draftingFor = () => DRAFTING.filter((d) => (!d.admin || D.isAdmin()) && (d.key !== "resolutions" || D.isStaff()));

function remember(id) {
  try { sessionStorage.setItem("bmp_min_company", String(id)); } catch (e) { /* storage blocked: not remembered */ }
}
function remembered() {
  try { return Number(sessionStorage.getItem("bmp_min_company")) || null; } catch (e) { return null; }
}

async function boot() {
  try {
    const res = await api.me();
    state.user = res.user;
    state.csrf = res.csrf;
  } catch (e) { location.href = "/"; return; }
  try {
    state.companies = (await api.getCompanies()).companies;
    const meta = await minApi.registers();
    registers = meta.registers;
  } catch (e) { toast(e.message); }
  $("#whoName").textContent = state.user.name;
  $("#whoSub").textContent = `${state.user.role || "user"} · ${state.user.email}`;
  $("#btnSignOut").addEventListener("click", async () => {
    try { await api.logout(); } catch (e) { /* already gone */ }
    location.href = "/";
  });
  $("#btnPrint").addEventListener("click", () => window.print());
  window.addEventListener("bmp:unauthenticated", () => { location.href = "/"; });

  await ai.loadStatus();                                      // one call; AI elements stay hidden if it fails or says off
  drawSidebar();
  const co = $("#coSelect");
  co.innerHTML = state.companies.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("");
  const want = remembered();
  state.companyId = state.companies.some((c) => c.id === want) ? want : (state.companies[0] || {}).id || null;
  if (state.companyId != null) co.value = String(state.companyId);
  co.addEventListener("change", async () => {
    state.companyId = Number(co.value);
    remember(state.companyId);
    await loadYears();
    route();
  });
  $("#fySelect").addEventListener("change", () => { state.fy = $("#fySelect").value; route(); });
  $("#btnRefresh").addEventListener("click", () => route());
  window.addEventListener("hashchange", route);
  wireTopbar();
  $("#appShell").classList.remove("d-none");
  if (state.companyId == null) {
    $("#view").innerHTML = `<div class="tbl-card p-5 text-center text-muted">You do not have access to any company yet.</div>`;
    return;
  }
  await loadYears();
  route();
}

/* The drafting screens sit inside Board Meetings: their links are a sub-list under the Board Meetings link, shown only
   while Board Meetings or one of those screens is open. */
function drawSidebar() {
  const sub = draftingFor();
  $("#sideRegisters").innerHTML = registers.map((r) => {
    const link = `<a class="side-link${r.key === "board" && sub.length ? " side-parent" : ""}" data-reg="${r.key}" role="button" href="#/${r.key}"
      ${r.key === "board" && sub.length ? 'aria-controls="boardSub" aria-expanded="false"' : ""}><span class="flex-grow-1">${esc(r.name)}</span>
      <span class="cnt" id="cnt-${r.key}" style="display:none"></span></a>`;
    if (r.key !== "board" || !sub.length) return link;
    return link + `<div class="side-sub" id="boardSub" hidden>${sub.map((d) =>
      `<a class="side-link side-child" data-reg="${d.key}" role="button" href="#/${d.key}"><span class="flex-grow-1">${esc(d.name)}</span></a>`).join("")}</div>`;
  }).join("");
}

/** Highlight the open screen, and open the Board Meetings sub-list when Board Meetings or a drafting screen is shown. */
function markSidebar(key) {
  $$("#sideRegisters .side-link").forEach((a) => a.classList.toggle("active", a.dataset.reg === key));
  const open = key === "board" || draftingFor().some((d) => d.key === key);
  const sub = $("#boardSub"), parent = $('#sideRegisters .side-parent');
  if (sub) sub.hidden = !open;
  if (parent) {
    parent.setAttribute("aria-expanded", String(open));
    parent.classList.toggle("open", open);
  }
}

/* ---- top bar: search across meetings and agenda text, and Import from MCA ---- */
async function selectCompany(id, fy) {
  state.companyId = id;
  $("#coSelect").value = String(id);
  remember(id);
  await loadYears();
  if (fy && state.years.includes(fy)) { state.fy = fy; $("#fySelect").value = fy; }
}

function wireTopbar() {
  const box = $("#topSearch"), out = $("#topSearchResults");
  let t = null;
  const close = () => { out.hidden = true; };
  box.addEventListener("input", () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      const q = box.value.trim();
      if (q.length < 2) { close(); return; }
      try {
        const { results } = await D.search(q);
        out.innerHTML = results.length ? results.map((r) => `<button type="button" class="res-hit" data-go-co="${r.company_id}" data-go-fy="${r.fy}"
            data-go-reg="${r.register}"><span>${esc(r.company_name)} · ${esc(r.meeting_number || fmtDate(r.meeting_date))}</span>
            <span class="small text-muted">${esc(fmtDate(r.meeting_date))}${r.matched_item ? " · " + esc(r.matched_item.slice(0, 80)) : ""}</span></button>`).join("")
          : `<div class="small text-muted p-2">No meeting or agenda item matches.</div>`;
        out.hidden = false;
      } catch (e) { toast(e.message); }
    }, 250);
  });
  box.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  document.addEventListener("click", async (e) => {
    const hit = e.target.closest("[data-go-co]");
    if (!hit) { if (!e.target.closest("#topSearchWrap")) close(); return; }
    close();
    await selectCompany(Number(hit.dataset.goCo), hit.dataset.goFy);
    if (location.hash === `#/${hit.dataset.goReg}`) route(); else location.hash = `#/${hit.dataset.goReg}`;
  });
  const ds = $("#btnDocSettings");                    // the client's "⚙ Document settings" button (staff; admins edit)
  if (D.isStaff()) { ds.hidden = false; ds.addEventListener("click", openDocSettings); } else ds.remove();
  const mca = $("#btnMca");
  if (!D.isAdmin()) { mca.remove(); return; }
  mca.addEventListener("click", () => openMcaImport(async (co) => {
    state.companies = (await api.getCompanies()).companies;
    $("#coSelect").innerHTML = state.companies.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("");
    await selectCompany(co.id);
    route();
  }));
}

async function loadYears() {
  let years = [], current = null;
  try {
    const res = await api.getYears(state.companyId);
    years = res.years.slice();
    current = res.current;
  } catch (e) { toast(e.message); }
  if (current && !years.includes(current)) years.unshift(current);
  years.sort().reverse();
  if (!years.length) years = [current || ""];
  state.years = years;
  if (!years.includes(state.fy)) state.fy = current && years.includes(current) ? current : years[0];
  $("#fySelect").innerHTML = years.map((y) => `<option value="${y}">${esc(y)}</option>`).join("");
  $("#fySelect").value = state.fy;
}

async function refreshCounts() {
  try {
    const { counts } = await minApi.counts(state.companyId, state.fy);
    registers.forEach((r) => {
      const el = $(`#cnt-${r.key}`);
      if (!el) return;
      const n = counts[r.key] || 0;
      el.textContent = n;
      el.style.display = n ? "" : "none";
    });
  } catch (e) { /* counts are decoration */ }
}

export async function route() {
  const key = location.hash.replace(/^#\//, "").split("/")[0] || "board";
  const screen = draftingFor().find((d) => d.key === key);
  if (screen) {
    markSidebar(key);
    window.scrollTo(0, 0);
    await screen.screen.show({ companyId: () => state.companyId,
      openRegister: async (cid, fy, hash) => { await selectCompany(cid, fy); location.hash = hash; } });
    return;
  }
  const cfg = registers.find((r) => r.key === key) || registers[0];
  if (!cfg) return;
  markSidebar(cfg.key);
  window.scrollTo(0, 0);
  await register.show(cfg, refreshCounts);
  refreshCounts();
}

boot();
