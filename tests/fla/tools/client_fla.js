/* Records what the client's own dashboard works out for a few returns, for tests/fla/test_fla_form.py.
   The client's file is only read: the functions needed are cut out of it and run here.

   node tests/fla/tools/client_fla.js "<path to the client's app.js>" > tests/fla/fixtures/client_fla.json */
const fs = require("fs");
const src = fs.readFileSync(process.argv[2], "utf8").replace(/\r\n/g, "\n");
const cut = (from, to) => { const i = src.indexOf("\n" + from), j = src.indexOf("\n" + to, i); if (i < 0 || j < i) throw new Error(from); return src.slice(i, j); };
const C = new Function([cut("function has(", "function fmt("), "function fmt(n,d){return n==null?'':Number(n).toFixed(d==null?2:d);} function esc(s){return s;} var YESNO=['Yes','No'];",
  "var num=function(v){var n=parseFloat(v);return isNaN(n)?0:n;}; function pct(a,b){return b?(a/b)*100:(a?null:0);} function round4(n){return Math.round(n*1e6)/1e6;}",
  cut("var S1_FIELDS", "/* index every schema row"), cut("var ROW_INDEX", "/* =================================================================="), cut("function s2Resolver(", "/* =================================================================="),
  cut("function ofbvCompute(", "function ofbvSrc("), cut("function validateAll(", "function completeness("), cut("function shiftYear(", "/* ==================================================================")].join("\n")
  + "\nreturn { S1_FIELDS, S2_BLOCKS, S3_PARTS, S4_PARTS, s2Resolver, blockResolver, ofbvCompute, validateAll, shiftYear, shiftEntities };")();

let seed = 7;
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647, some = (max, places) => Number((rand() * max).toFixed(places));
const S1 = { year: "2025-2026", name: "Example Industries Private Limited", pan: "AAAAA0000A", cin: "U00000MH2000PTC000000", contact: "A Person", mobile: "0000000000", emailHead: "a@example.com", emailContact: "b@example.com", designation: "Director",
  closing: "2026-03-31", listed: "No", identification: C.S1_FIELDS.find((f) => f.id === "identification").options[1], coType: "Others", techCollab: "No", anyBusiness: "Yes" };
const cases = [];
for (let n = 0; n < 12; n++) {
  const f = { currentYearEnd: 2026, s1: { ...S1 }, s2: {}, s3: { fdiInvestors: [], fdiLtInvestors: [] }, s4: { dieList: [], diAbroadList: [] } };
  C.S2_BLOCKS.forEach((b) => b.rows.forEach((r) => { if (r.kind === "input") b.cols.forEach((c) => {
    if (n && rand() < 0.35 && !/^(1\.1a|4\.1)$/.test(r.id)) return;
    const nonresident = /^(eq|pps)\d/.test(r.id), signed = /^(3\.1|3\.2|4\.1|4\.2)$/.test(r.id);
    f.s2[`${r.id}.${c.key}`] = String(c.kind === "sh" || r.integer ? Math.floor(rand() * (nonresident ? 5000 : 900000)) : (nonresident ? some(40, 4) : r.id === "1.1a" ? Number((some(4000, 4) + 1200).toFixed(4)) : some(9000, 4)) * (signed && rand() < 0.3 ? -1 : 1)); }); }));
  [["s3", C.S3_PARTS], ["s4", C.S4_PARTS]].forEach(([s, parts]) => parts.forEach((p) => { if (p.type === "capital") p.block.rows.forEach((r) => { if (r.kind === "input") p.block.cols.forEach((c) => {
    if (rand() < 0.3) return;
    f[s][`${p.block.id}.${r.id}.${c.key}`] = String(r.integer ? Math.floor(rand() * 500) : some(r.id === "3.6" ? 90 : 5000, 4)); }); }); }));
  const r = C.s2Resolver(f.s2);
  f.s3.fdiCount = 1; f.s4.odiCount = 1;
  f.s3.fdiInvestors = [{ name: "Example Parent Inc", country: "USA", pctPrev: String(r("2.3", "amtPrev").toFixed(6)), pctCur: String((r("2.3", "amtCur") + (n % 4 === 3 ? 5 : 0)).toFixed(6)) }];
  f.s4.dieList = [{ name: "Example Overseas Ltd", country: "Singapore", pctPrev: "60", pctCur: "60" }];
  delete f.s3["fdi10cap.1.1.amtPrev"]; delete f.s3["fdi10cap.1.1.amtCur"];
  const s2 = {}, blocks = {};
  C.S2_BLOCKS.forEach((b) => b.rows.forEach((x) => { if (x.kind === "calc") b.cols.forEach((c) => { const v = r(x.id, c.key); if (v != null) s2[`${x.id}.${c.key}`] = v; }); }));
  [["s3", C.S3_PARTS], ["s4", C.S4_PARTS]].forEach(([s, parts]) => parts.forEach((p) => { if (p.type === "capital") { const g = C.blockResolver(f[s], p.block); p.block.rows.forEach((x) => { if (x.kind === "calc") p.block.cols.forEach((c) => { blocks[`${p.block.id}.${x.id}.${c.key}`] = g(x.id, c.key); }); }); } }));
  const next = JSON.parse(JSON.stringify(f));
  [next.s2, next.s3, next.s4].forEach(C.shiftYear); [next.s3, next.s4].forEach(C.shiftEntities);
  cases.push({ filing: f, s2, blocks, ofbv: C.ofbvCompute(f).map((x) => [x.col, x.value]), findings: C.validateAll(f).map((x) => [x.level, x.section, x.msg]), next: { s2: next.s2, s3: next.s3, s4: next.s4 } });
}
const rows = (b) => b.rows.map((r) => [r.id, r.kind]);
process.stdout.write(JSON.stringify({ particulars: C.S1_FIELDS.map((f) => [f.id, !!f.req, f.options || null]), section2: C.S2_BLOCKS.map((b) => [b.cols.length === 4, rows(b)]),
  blocks: Object.fromEntries([...C.S3_PARTS, ...C.S4_PARTS].filter((p) => p.type === "capital").map((p) => [p.block.id, rows(p.block)])), cases }));
