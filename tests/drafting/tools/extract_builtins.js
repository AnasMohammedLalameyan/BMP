/* Writes app/drafting/data/firm_builtins.json: the firm's own built-in library items that live in app.js rather than
   in resolutions-master.js (the three Routine items kept by RESOLUTION_MASTER, and the five CSR Committee items).
   Run: node tests/drafting/tools/extract_builtins.js   (reads the client files, never modifies them) */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.resolve(__dirname, "..", "..", "..");
const SRC = path.join(ROOT, "Files_shared_by_bmp", "supporting files");
const noop = () => {};
const el = () => ({ addEventListener: noop, querySelector: () => null, querySelectorAll: () => [], classList: { add: noop, remove: noop, toggle: noop }, style: {}, dataset: {} });
const sb = { console, Date, Math, JSON, Intl, RegExp, Set, Map, Promise, TextEncoder, TextDecoder, Uint8Array, Int32Array, setTimeout,
  performance: { now: () => 1 }, navigator: {}, location: { protocol: "file:" }, localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  document: { addEventListener: noop, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: el, body: el() } };
sb.window = sb; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(SRC, "resolutions-master.js"), "utf8"), sb);
let code = fs.readFileSync(path.join(SRC, "app.js"), "utf8").replace(/^﻿/, "");
code = code.replace("window.__bmms = {", "window.__x = { RESOLUTION_MASTER, CSR_COMMITTEE_ITEMS };\n  window.__bmms = {");
vm.runInContext(code, sb);
const routine = sb.__x.RESOLUTION_MASTER.filter((r) => r.cat === "Routine").map((r) => ({ title: r.title, cat: r.cat, type: r.type,
  noticePreamble: r.noticePreamble || r.preamble || "", minutesPreamble: r.minutesPreamble || "", body: r.body || "", tables: r.resolutionTables || [] }));
const csr = sb.__x.CSR_COMMITTEE_ITEMS.map((r) => ({ title: r.title, cat: r.cat, type: r.type, noticePreamble: r.noticePreamble || "",
  minutesPreamble: r.minutesPreamble || "", body: r.body || "", tables: r.tables || [] }));
const out = path.join(ROOT, "app", "drafting", "data", "firm_builtins.json");
fs.writeFileSync(out, JSON.stringify({ source: "Files_shared_by_bmp/supporting files/app.js (RESOLUTION_MASTER_BUILTIN Routine items, CSR_COMMITTEE_ITEMS)", routine, csr_committee: csr }, null, 1), "utf8");
console.log("wrote", out, routine.length, "routine,", csr.length, "CSR committee");
