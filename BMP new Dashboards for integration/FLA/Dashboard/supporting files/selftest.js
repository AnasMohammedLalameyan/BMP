/* =====================================================================
   BMP & Co. LLP — RBI FLA Return Dashboard
   selftest.js — in-browser self-test suite (logic + UI).
   Loaded only when the URL contains ?selftest=1 (see index.html).
   Exposes window.__flaSelfTest() → runs all tests, renders a report
   panel, and returns a summary object. Snapshots & restores app data
   so running it never disturbs real filings.
   ===================================================================== */
(function () {
"use strict";
function run() {
  var F = window.__fla;
  if (!F || !window.XLSX) { console.error("[selftest] app not ready"); return { error: "app not ready" }; }

  var results = [], groupName = "";
  function group(g) { groupName = g; }
  function push(name, pass, detail) { results.push({ group: groupName, name: name, pass: !!pass, detail: pass ? "" : (detail || "") }); }
  function ok(name, cond, detail) { push(name, cond, detail); }
  function eq(name, got, exp) { push(name, got === exp, "got " + JSON.stringify(got) + " · exp " + JSON.stringify(exp)); }
  function approx(name, got, exp, tol) { push(name, got != null && Math.abs(got - exp) <= (tol == null ? 0.01 : tol), "got " + got + " · exp " + exp); }
  function throws(name, fn) { try { fn(); push(name, false, "did not throw / no error expected"); } catch (e) { push(name, true); } }
  function noThrow(name, fn) { try { fn(); push(name, true); } catch (e) { push(name, false, String(e && e.message || e)); } }

  var snap = F.snapshot();          // preserve real data
  var prevCurrent = F.current();
  if (F.setBackup) F.setBackup(false);   // don't pollute local backups with test data
  try {
    testFormulas(F);
    testValidation(F);
    testImportClassify(F);
    testImportExtract(F);
    testKyndrylPatterns(F);
    testManagementExport(F);
    testEquitySplit(F);
    testEtiplPatterns(F);
    testEbitdaAndPpe(F);
    testCoTypeAndEmployeeExport(F);
    testOtherInvestmentKB(F);
    testKbCoverage(F);
    testPrecision(F);
    testScaleAndAmounts(F);
    testDerived(F);
    testShares(F);
    testUnmapped(F);
    testMappingMemory(F);
    testExportsRevenue(F);
    testCINDerive(F);
    testPeriodColumns(F);
    testWizardAndCompleteness(F);
    testRollForward(F);
    testShareholdersAndNotes(F);
    testCCPSandNotesClass(F);
    testRelatedPartyOtherCapital(F);
    testSection1CarryForward(F);
    testFlairDocuments(F);
    testExportAndMerge(F);
    testKB(F);
    testKbFromPdf(F);
    testVariantRecognition(F);
    testValidationNav(F);
    testFieldPickerAndHighlight(F);
    testMixedUnitAndRPT(F);
    testOdiForeignFinancials(F);
    testBackups(F);
    testUI(F);
  } catch (e) {
    push("harness", false, "suite crashed: " + (e && e.stack || e));
  } finally {
    F.restore(snap); F.setCurrent(prevCurrent || null); try { F.save(); } catch (e) {}
    if (F.setBackup) F.setBackup(true);
    try { F.setCurrent(null); F.go("list"); } catch (e) {}
  }

  var total = results.length, passed = results.filter(function (r) { return r.pass; }).length;
  renderReport(results, passed, total);
  var summary = { total: total, passed: passed, failed: total - passed, failures: results.filter(function (r) { return !r.pass; }).map(function (r) { return r.group + " › " + r.name + " (" + r.detail + ")"; }) };
  window.__flaSelfTestResults = summary;
  console.log("[selftest] " + passed + "/" + total + " passed", summary.failures);
  return summary;

  /* ---------------- helpers to build fixtures ---------------- */
  function mkFiling(F) {
    var f = F.newFiling();
    f.currentYearEnd = 2025;
    f.s1 = { year: "2024-2025", name: "Test Co Pvt Ltd", pan: "AAICG7692M", cin: "U72900KA2021PTC142940",
      contact: "A B", mobile: "9999999999", emailHead: "head@x.com", emailContact: "c@x.com",
      designation: "CS", closing: "2025-03-31", listed: "No", identification: "Subsidiary of Foreign Entity (single foreign investor holds more than 50% of equity)",
      coType: "Others", techCollab: "Yes", anyBusiness: "Yes" };
    f.s2 = {}; f.s3 = { fdiInvestors: [], fdiLtInvestors: [] }; f.s4 = { dieList: [], diAbroadList: [] };
    return f;
  }
  function sheet(wb, name, aoa) { XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), name); }

  /* ---------------- 1. Formula engine ---------------- */
  function testFormulas(F) {
    group("Formula engine (Section 2)");
    var f = mkFiling(F);
    f.s2["1.1a.amtCur"] = 100; f.s2["1.1b.amtCur"] = 20; f.s2["1.2.amtCur"] = 30;
    f.s2["eq1.amtCur"] = 60; f.s2["eq2.amtCur"] = 30; // NR equity 90
    f.s2["3.2.amtCur"] = 500; f.s2["3.3.amtCur"] = 100; f.s2["3.4.amtCur"] = 10;
    f.s2["4.1.amtCur"] = 200; f.s2["5.1.amtCur"] = 10; f.s2["5.2.amtCur"] = 5;
    f.s2["5.4.amtCur"] = 40; f.s2["5.5.amtCur"] = 6;
    var r = F.s2Resolver(f.s2);
    approx("1.1 = 1.1a+1.1b", r("1.1", "amtCur"), 120);
    approx("1.0 = 1.1+1.2", r("1.0", "amtCur"), 150);
    approx("2.1.1 = sum(eq1..12)", r("2.1.1", "amtCur"), 90);
    approx("2.1 = 2.1.1+2.1.2", r("2.1", "amtCur"), 90);
    approx("2.3 = 2.1/1.1*100 (=75%)", r("2.3", "amtCur"), 75);
    approx("3.5 = 3.2-3.3-3.4", r("3.5", "amtCur"), 390);
    approx("4.3 = 1.1+4.1", r("4.3", "amtCur"), 320);
    approx("5.3 = 5.1+5.2", r("5.3", "amtCur"), 15);
    approx("5.6 = 5.4+5.5", r("5.6", "amtCur"), 46);
    eq("empty column resolves to 0/null cleanly", r("1.0", "amtPrev"), 0);

    group("Formula engine (Sections 3 & 4)");
    var blk = F.findCapBlock("s3", "fdi10cap");
    f.s3["fdi10cap.1.1.amtCur"] = 500; f.s3["fdi10cap.1.2.amtCur"] = 200;
    f.s3["fdi10cap.2.1.amtCur"] = 80; f.s3["fdi10cap.2.2.amtCur"] = 30;
    var rb = F.blockResolver(f.s3, blk);
    approx("FDI 1.0 = 1.1-1.2", rb("1.0", "amtCur"), 300);
    approx("FDI 2.0 = 2.1-2.2", rb("2.0", "amtCur"), 50);
    var pf = F.findCapBlock("s3", "pfIn");
    f.s3["pfIn.2.1.amtCur"] = 7; f.s3["pfIn.2.2.amtCur"] = 3;
    approx("Portfolio 2.0 = 2.1+2.2", F.blockResolver(f.s3, pf)("2.0", "amtCur"), 10);
    var ol = F.findCapBlock("s3", "otherLiab");
    f.s3["otherLiab.1.1.amtCur"] = 1; f.s3["otherLiab.1.2.amtCur"] = 2; f.s3["otherLiab.1.3.amtCur"] = 3; f.s3["otherLiab.1.4.amtCur"] = 4;
    approx("Other-investment Total = sum(1.1..1.4)", F.blockResolver(f.s3, ol)("T", "amtCur"), 10);
    var dieFin = F.findCapBlock("s4", "dieFin");
    f.s4["dieFin.3.2.amtCur"] = 1000; f.s4["dieFin.3.4.amtCur"] = 250;
    approx("DIE 3.5 net worth = 3.2+3.4", F.blockResolver(f.s4, dieFin)("3.5", "amtCur"), 1250);
  }

  /* ---------------- 2. Validation ---------------- */
  function testValidation(F) {
    group("Validation engine");
    var clean = mkFiling(F);
    // give it enough to pass mandatory-field checks
    var v0 = F.validateAll(clean);
    ok("clean filing has no missing-mandatory errors", v0.filter(function (x) { return x.level === "error" && /^Missing:/.test(x.msg); }).length === 0, JSON.stringify(v0.filter(function (x) { return x.level === "error"; }).map(function (x) { return x.msg; })));

    var bad = mkFiling(F); bad.s1.pan = ""; bad.s1.mobile = "";
    var v1 = F.validateAll(bad);
    ok("missing PAN raises an error", v1.some(function (x) { return x.level === "error" && /PAN/.test(x.msg); }));

    var nr = mkFiling(F); nr.s2["1.1a.amtCur"] = 100; nr.s2["eq1.amtCur"] = 150; // NR equity > total
    ok("NR equity > total equity → error", F.validateAll(nr).some(function (x) { return x.level === "error" && /exceeds total equity/.test(x.msg); }));

    var cinL = mkFiling(F); cinL.s1.cin = "L72900KA2021PTC142940"; cinL.s1.listed = "No";
    ok("CIN 'L' + listed No → warning", F.validateAll(cinL).some(function (x) { return /starts with 'L'/.test(x.msg); }));

    var recon = mkFiling(F);
    recon.s2["1.1a.amtCur"] = 100; recon.s2["eq1.amtCur"] = 50; // 2.3 = 50%
    recon.s3.fdiCount = "1"; recon.s3.fdiInvestors = [{ name: "X", country: "US", pctCur: "90" }];
    ok("Section 3 % ≠ Section 2 · 2.3 → reconciliation warning", F.validateAll(recon).some(function (x) { return /does not match Section 2/.test(x.msg); }));

    var big = mkFiling(F); big.s2["4.1.amtCur"] = 9e7;
    ok("very large amount → INR-lakh sanity warning", F.validateAll(big).some(function (x) { return /INR lakh/.test(x.msg); }));
  }

  /* ---------------- 3. Sheet classification ---------------- */
  function testImportClassify(F) {
    group("Import · sheet classification");
    var wb = XLSX.utils.book_new();
    sheet(wb, "BS-Comment", [["comments"], ["Equity and liabilities"]]);
    sheet(wb, "Trial Balance", [["TB"], ["Revenue from operations", null, 1]]);
    sheet(wb, "Audit Entries 24-25", [["x"]]);
    sheet(wb, "Grouping-I", [["x"]]);
    sheet(wb, "BS", [["Balance Sheet"], ["EQUITY AND LIABILITIES"], ["Total assets", null, 5], ["Share capital", 1, 10]]);
    sheet(wb, "PL", [["Statement of Profit and Loss"], ["Revenue from operations", 1, 100], ["Total expenses", null, 90], ["Profit before tax", null, 10]]);
    var sheets = F.classifySheets(wb);
    function kindOf(n) { var s = sheets.filter(function (x) { return x.name === n; })[0]; return s ? s.kind : "?"; }
    eq("BS recognised", kindOf("BS"), "bs");
    eq("PL recognised", kindOf("PL"), "pl");
    eq("BS-Comment skipped", kindOf("BS-Comment"), "other");
    eq("Trial Balance skipped", kindOf("Trial Balance"), "other");
    eq("Audit Entries skipped", kindOf("Audit Entries 24-25"), "other");
    eq("exactly one BS chosen", sheets.filter(function (s) { return s.kind === "bs"; }).length, 1);
    eq("exactly one PL chosen", sheets.filter(function (s) { return s.kind === "pl"; }).length, 1);
  }

  /* -------- 4b. Kyndryl-style: "1_BS" name, far-down equity, empty 'Other equity'
                header, and exports on a '-Exports' revenue-split line -------- */
  function testKyndrylPatterns(F) {
    group("Kyndryl-style import (name-token BS, empty header, revenue-split exports)");
    // rowAmounts: period cols detected but blank on this row → null (don't grab a stray far column)
    var pcols = { headerRow: 0, curCol: 4, prevCol: 5, curYear: 2026 };
    eq("rowAmounts ignores a blank-period header row (no stray far-column grab)",
      F.rowAmounts(["Other equity", null, null, null, null, null, null, null, null, null, null, null, null, null, null, 0], 5, 0, pcols), null);
    ok("rowAmounts reads the period columns of a real value row",
      F.rowAmounts(["Reserves and surplus", 13, null, null, 16674.34, 17104.69], 6, 0, pcols).cur.v === 16674.34);

    var wb = XLSX.utils.book_new();
    sheet(wb, "1_BS", [
      ["Kyndryl"], ["Balance Sheet as at March 31, 2026"], ["Particulars", "Note", "As at 31 March 2026", "As at 31 March 2025"],
      ["ASSETS"], ["Non-current assets"], ["Property, plant and equipment", 5, 5000, 4000], ["Current assets"], ["Total assets", null, 61670.9, 46077.23],
      ["EQUITY AND LIABILITIES"],
      ["Equity share capital", 12, 767.86, 767.86],
      ["Other equity", null, null, null, null, null, null, null, null, null, null, null, null, null, null, 0],
      ["Reserves and surplus", 13, 16674.34, 17104.69],
      ["Total equity and liabilities", null, 61670.9, 46077.23]
    ]);
    sheet(wb, "2_PL", [["Kyndryl"], ["Statement of profit and loss"], ["Particulars", "Note", "2026", "2025"],
      ["Revenue from operations", 19, 85871.63, 83026.36], ["Total expenses", null, 80000, 74000], ["Profit before tax", null, 4549.52, 8572.66], ["Profit for the year", null, 2549.98, 6722.83]]);
    sheet(wb, "12_NTFS 3 PL", [
      ["Kyndryl"], ["Notes to standalone financial statements"], ["", "19", "Revenue from operations"],
      ["Particulars", null, "March 31, 2026", "March 31, 2025"], ["Sale of services:"],
      ["-Domestic (sale of services to third parties)", null, 19999.31, 20000],
      ["-Exports (sale of services to Kyndryl group)", null, 57317.57, 59382.16],
      ["Total revenue from operations", null, 85871.63, 83026.36]
    ]);
    var sheets = F.classifySheets(wb);
    ok("'1_BS' name-token classified as balance sheet", sheets.some(function (s) { return s.name === "1_BS" && s.kind === "bs"; }));
    var cands = F.extractCandidates(wb, sheets, "kyn.xlsx", {}, {});
    approx("1.1a share capital captured (767.86)", cands["1.1a"] && cands["1.1a"].cur.v, 767.86, 0.01);
    approx("4.1 picks 'Reserves and surplus', not the empty 'Other equity' header/stray 0", cands["4.1"] && cands["4.1"].cur.v, 16674.34, 0.01);
    approx("exports read from the '-Exports' revenue line (dash marker stripped)", cands.exports && cands.exports.cur.v, 57317.57, 0.01);

    // End-to-end: BS labels in COLUMN D (index 3). The review's line-list
    // (gatherLines) must scan col D too, else the source shows "not found".
    var wbD = XLSX.utils.book_new();
    sheet(wbD, "1_BS", [
      ["Kyndryl"], ["Balance Sheet as at March 31, 2026"],
      [null, null, null, "Particulars", "Note", "As at 31 March 2026", "As at 31 March 2025"],
      [null, null, null, "ASSETS"], [null, null, null, "Total assets", null, 61670, 46077],
      [null, null, null, "EQUITY AND LIABILITIES"],
      [null, null, null, "Equity share capital", 12, 767.86, 767.86],
      [null, null, null, "Reserves and surplus", 13, 16674.34, 17104.69],
      [null, null, null, "Total equity and liabilities", null, 61670, 46077]
    ]);
    sheet(wbD, "2_PL", [["Kyndryl"], ["Statement of profit and loss"], [null, null, null, "Particulars", "Note", "2026", "2025"],
      [null, null, null, "Revenue from operations", 19, 85871, 83026], [null, null, null, "Total expenses", null, 80000, 74000], [null, null, null, "Profit before tax", null, 4549, 8572], [null, null, null, "Profit for the year", null, 2549, 6722]]);
    var fD = mkFiling(F); fD.s2 = {}; F.DB().filings.push(fD); F.openFiling(fD);
    F.runImport(fD, wbD, "kynD.xlsx");
    var combos = [].slice.call((document.getElementById("modalBody") || document.body).querySelectorAll(".src-combo-input")).map(function (i) { return i.value; });
    ok("review pre-fills 1.1a from a column-D label (not 'not found')", combos.some(function (v) { return /Equity share capital/.test(v); }));
    ok("review pre-fills 4.1 from a column-D label", combos.some(function (v) { return /Reserves and surplus/.test(v); }));
    var mcD = document.getElementById("modalClose"); if (mcD) mcD.click();
  }

  /* -------- 4c. Management / Zoho / Tally export: a newly-incorporated
     company's FIRST statements — ONE "Total" amount column (no comparative),
     a separate numeric "Account Code" column, indented account leaves, and
     every group / "Total for X" row left at 0 (roll-ups not calculated in the
     file). The importer must classify both sheets, read the Total column (never
     the account-code column), and SUM the zero group rows from their leaves. -- */
  function testManagementExport(F) {
    group("Management / Zoho export (single 'Total' column, account codes, zero subtotals)");
    var wb = XLSX.utils.book_new();
    sheet(wb, "Balance Sheet 2025-26", [
      ["Comida-like Co"], ["Account", "Account Code", "Total"],
      ["Assets"],
      ["   Bank"],
      ["      HDFC Bank", "1002", 5000], ["      RBL Bank", "1003", 3000],
      ["   Total for Bank", "", 0],
      ["Liabilities & Equities"],
      ["   Equities"],
      ["      Share Capital", "3000", 0],
      ["         Foreign Parent Ltd", "3000-1", 11040],
      ["         Resident Founder (Share Capital)", "3000-2", 10],
      ["         Share premium", "", 144000000],
      ["      Total for Share Capital", "3000", 0],
      ["      Retained Earnings", "3100", -339000000],
      ["   Total for Equities", "", 0]
    ]);
    sheet(wb, "Profit and Loss 2025-26", [
      ["Comida-like Co"], ["Account", "Account Code", "Total"],
      ["Operating Income"],
      ["   Software development income", "4200", 0],
      ["      Software development income - Export revenue", "4200-1", 98000],
      ["   Subscriptions Revenue", "4000", 0],
      ["      Subscription A", "4000-1", 110000], ["      Subscription B", "4000-2", 40000],
      ["   Total for Subscriptions Revenue", "4000", 0],
      ["Total for Operating Income", "", 0],
      ["Operating Expense"],
      ["   Depreciation And Amortizations", "", 1649],
      ["   Salaries", "6000", 0], ["      Salary A", "6000-1", 17000],
      ["Total for Operating Expense", "", 0],
      ["Net Profit/Loss", "", 0]
    ]);
    var sheets = F.classifySheets(wb);
    ok("Zoho 'Balance Sheet' classified as bs (equity markers past row 150 / 'Liabilities & Equities')",
      sheets.some(function (s) { return /Balance Sheet/.test(s.name) && s.kind === "bs"; }));
    ok("Zoho 'Profit and Loss' classified as pl (Operating Income / Net Profit markers)",
      sheets.some(function (s) { return /Profit and Loss/.test(s.name) && s.kind === "pl"; }));
    var rowsBs = XLSX.utils.sheet_to_json(wb.Sheets["Balance Sheet 2025-26"], { header: 1, defval: null });
    var pc = F.findPeriodColumns(rowsBs);
    ok("single 'Total' amount column detected (col C), account-code column skipped", pc && pc.single === true && pc.curCol === 2 && pc.prevCol == null);
    var cands = F.extractCandidates(wb, sheets, "zoho.xlsx", {}, {});
    approx("revenue = SUM of the zero 'Operating Income' group's leaves (98k+110k+40k)", cands.totalRevenue && cands.totalRevenue.cur.v, 248000, 0.5);
    approx("depreciation read from its leaf (1649)", cands.depreciation && cands.depreciation.cur.v, 1649, 0.5);
    ok("paid-up 1.1a is NOT the premium-inflated capital-group sum (stays 0 → a manual pick)", cands["1.1a"] && cands["1.1a"].cur.v === 0);
    var lines = F.gatherLines(wb, sheets, true) || [];
    ok("picker reads the Total column, not the account code (HDFC = 5000, never 1002)",
      lines.some(function (l) { return /HDFC/.test(l.label) && l.cur.v === 5000; }) && !lines.some(function (l) { return l.cur.v === 1002; }));
    ok("picker offers the computed group total (Operating Income = 248000)",
      lines.some(function (l) { return Math.abs(l.cur.v - 248000) < 0.5; }));
    ok("picker no longer lists bare account codes as line names", !lines.some(function (l) { return /^\d[\d.\-\/]*$/.test(l.label); }));
  }

  /* -------- 4d. Equity vs participating-preference split + partly-paid.
     A paid-up-capital note that lists "Equity shares" and "Instruments entirely
     equity in nature" (participating preference), across BOTH a fully-paid and a
     NOT-fully-paid section. FLA 1.1(a) = equity (fully+partly), 1.1(b) =
     participating preference (fully+partly); both feed Net Worth. Authorised
     capital must be ignored. (Perfios-style.) -------------------------------- */
  function testEquitySplit(F) {
    group("Equity vs participating-preference split (partly-paid, instruments entirely equity)");
    var wb = XLSX.utils.book_new();
    sheet(wb, "BS", [["Co"], ["Balance Sheet"], ["Particulars", "Note", "As at 31 March 2026", "As at 31 March 2025"],
      ["Equity share capital", 13, 507, 502], ["Other equity", 14, 9000, 8000], ["Total equity", null, 9507, 8502]]);
    sheet(wb, "13", [
      ["Notes to the standalone financial statements"],
      [13, "Equity share capital"],
      ["Particulars", "", "As at March 31, 2026", "As at March 31, 2025"],
      ["Authorised share capital"],
      ["Equity shares"],
      ["5,00,00,000 equity shares of Rs.1 each", "", 500, 500],
      ["Issued, subscribed and fully paid-up:"],
      ["Equity shares"],
      ["1,00,00,000 equity shares of Rs.1 each", "", 100, 95],
      ["Instruments entirely equity in nature"],
      ["4,00,000 Series A 0.01% Cumulative Compulsorily Convertible Preference Shares", "", 400, 400],
      ["Issued, subscribed but not fully paid-up:"],
      ["Equity shares"],
      ["5,00,000 equity shares of Rs.1 each, Rs.0.50 paid up", "", 5, 5],
      ["Instruments entirely equity in nature"],
      ["20,000 Series B 0.01% Compulsorily Convertible Preference Shares", "", 2, 2]
    ]);
    var sheets = F.classifySheets(wb);
    var scb = F.extractShareCapitalBreakdown(wb, sheets);
    ok("share-capital note recognised & split emitted", !!(scb && scb.equity && scb.pps));
    approx("1.1(a) Equity = fully-paid 100 + partly-paid 5 (Authorised 500 ignored)", scb && scb.equity.cur, 105, 0.01);
    approx("1.1(a) Equity previous year = 95 + 5", scb && scb.equity.prev, 100, 0.01);
    approx("1.1(b) Participating Preference = 400 + 2 (instruments entirely equity in nature)", scb && scb.pps.cur, 402, 0.01);
    approx("1.1(a)+1.1(b) ties to the BS Equity share capital (507)", scb && (scb.equity.cur + scb.pps.cur), 507, 0.01);
    approx("face value of equity share captured (Re.1)", scb && scb.faceEq, 1, 0.001);
    approx("exact issued equity share count = fully-paid 1,00,00,000 + partly-paid 5,00,000 (NOT amount÷face)", scb && scb.equityShares, 10500000, 0.5);
    // A plain equity-only note must NOT trigger a split (nothing to separate).
    var wb2 = XLSX.utils.book_new();
    sheet(wb2, "BS", [["Co"], ["Balance Sheet"], ["Particulars", "Note", "As at 31 March 2026", "As at 31 March 2025"], ["Equity share capital", 3, 100, 100], ["Other equity", 4, 50, 40]]);
    sheet(wb2, "3", [["Notes to financial statements"], [3, "Equity share capital"], ["Particulars", "", "As at March 31, 2026", "As at March 31, 2025"],
      ["Issued, subscribed and fully paid-up:"], ["10,00,000 equity shares of Rs.10 each", "", 100, 100]]);
    ok("plain equity-only note → no split (returns null)", !F.extractShareCapitalBreakdown(wb2, F.classifySheets(wb2)));
  }

  /* -------- 4e. ETIPL-reported issues: roman-numeral P&L markers (PBT/PAT),
     country substring false-positives, and the ACTUAL share count. ---------- */
  function testEtiplPatterns(F) {
    group("Roman-numeral P&L markers + country false-positives + actual share count");
    // (a) Ind-AS P&L numbers its lines "X. …", "XII. …" — stripMarker must strip
    // roman+period so PBT/PAT are recognised (were coming back blank).
    var wb = XLSX.utils.book_new();
    sheet(wb, "BS", [["Co"], ["Balance Sheet"], ["Particulars", "Note", "As at 31 March 2026", "As at 31 March 2025"], ["Share capital", 3, 100, 100], ["Other equity", 4, 50, 40]]);
    sheet(wb, "PL", [["Co"], ["Statement of Profit and Loss"], ["Particulars", "Note", "2026", "2025"],
      ["I. Revenue from operations (net)", "", 1000, 900],
      ["III. Total Income (I+II)", "", 1100, 950],
      ["Total expenses", "", 800, 700],
      ["X. Profit/(loss) before tax (IX-X)", "", 300, 250],
      ["XII. Profit (Loss) for the year (XI-XII)", "", 220, 180]]);
    var sheets = F.classifySheets(wb);
    var cands = F.extractCandidates(wb, sheets, "etipl.xlsx", {}, {});
    approx("3.1 PBT read from 'X. Profit/(loss) before tax' (roman marker stripped)", cands["3.1"] && cands["3.1"].cur.v, 300, 0.01);
    approx("3.2 PAT read from 'XII. Profit (Loss) for the year'", cands["3.2"] && cands["3.2"].cur.v, 220, 0.01);
    // (b) guessCountry must not match an abbreviation as a substring of a name.
    eq("guessCountry('Mukul Mahavir Agrawal') is blank (NOT UK — 'uk' inside Mukul)", F.guessCountry("Mukul Mahavir Agrawal"), "");
    eq("guessCountry('Sourajit Mukherjee') is blank (NOT UK)", F.guessCountry("Sourajit Mukherjee"), "");
    eq("guessCountry('Zephyr Mantra LLC') = United States", F.guessCountry("Zephyr Mantra LLC"), "United States");
    eq("guessCountry('Tarkett Asia Pacific Pte Ltd') = Singapore", F.guessCountry("Tarkett Asia Pacific Pte Ltd"), "Singapore");
    // (c) looksForeign is conservative — residents (incl. Indian companies) are NOT foreign.
    ok("looksForeign('Mukul Mahavir Agrawal') = false (resident individual)", !F.looksForeign("Mukul Mahavir Agrawal"));
    ok("looksForeign('ZP India Advisory Private Limited') = false (Indian co)", !F.looksForeign("ZP India Advisory Private Limited"));
    ok("looksForeign('VenturEast EtoE LLP') = false (Indian LLP)", !F.looksForeign("VenturEast EtoE LLP"));
    ok("looksForeign('Zephyr Mantra LLC') = true (foreign LLC)", F.looksForeign("Zephyr Mantra LLC"));
    // (d) ACTUAL share count read verbatim from the note (not amount÷face rounding).
    var wbS = XLSX.utils.book_new();
    sheet(wbS, "BS", [["Co"], ["Balance Sheet"], ["Particulars", "Note", "As at 31 March 2026", "As at 31 March 2025"], ["Share capital", 3, 1725.76, 37.63]]);
    sheet(wbS, "13", [["Notes to the standalone financial statements"], [3, "Share capital"], ["Particulars", "", "As at March 31, 2026", "As at March 31, 2025"],
      ["Authorised share capital"],
      ["5,30,00,000 (March 31, 2025- 5,30,00,000) equity shares of Rs 10 each", "", 5300, 5300],
      ["Issued, subscribed and fully paid-up shares"],
      ["1,72,57,570 (March 31, 2025 - 3,76,290) equity shares of Rs 10 each fully paid up", "", 1725.76, 37.63]]);
    var ec = F.extractEquityShareCount(wbS, F.classifySheets(wbS));
    approx("actual CY share count = 1,72,57,570 (verbatim, Authorised ignored)", ec && ec.cur, 17257570, 0.5);
    approx("actual PY share count = 3,76,290 (from the parenthetical, not amount÷face 3,76,300)", ec && ec.prev, 376290, 0.5);
  }

  /* -------- 4f. Section 3/4 "Other Investment" (item 4) — a SEPARATE per-row
     info bubble for Trade Credit / Loans / Currency & Deposits / Other (each
     with its own "where to find it"), not one shared block overview. Also
     guards the openKB fix that surfaces an inline row's `instruction`. -------- */
  function testOtherInvestmentKB(F) {
    group("Section 3/4 Other Investment — per-row info bubbles");
    ["S3_PARTS", "S4_PARTS"].forEach(function (sk) {
      var parts = F.schema[sk];
      var cap = parts.filter(function (p) { return p.type === "capital" && /other investment/i.test(p.block.title); })[0];
      ok(sk + ": Other Investment block present", !!cap);
      if (!cap) return;
      var blk = cap.block;
      ["1.1", "1.2", "1.3", "1.4"].forEach(function (id) {
        var row = blk.rows.filter(function (r) { return r.id === id; })[0];
        ok(sk + " " + id + " '" + (row && row.label) + "' has its OWN guidance (what + where-to-find + faq)",
          !!(row && row.kb && row.kb.what && row.kb.instruction && row.kb.faq));
        // renders as a UNIQUE per-row key, NOT the shared block overview
        var kbKey = blk.kbKey ? (row && row.kb ? blk.id + ":" + row.id : blk.kbKey) : row && row.id;
        eq(sk + " " + id + " resolves to its own key (not the block 'otherinv')", kbKey, blk.id + ":" + id);
      });
    });
    // openKB must show an inline row's `instruction` (was dropped — only the
    // named-KB entry's instruction was read).
    var s3 = F.schema.S3_PARTS;
    var tc = s3.filter(function (p) { return p.type === "capital" && /other investment/i.test(p.block.title); })[0].block.rows.filter(function (r) { return r.id === "1.1"; })[0];
    ok("Trade Credit instruction tells WHERE to find it (trade payables note)", /trade payable/i.test(tc.kb.instruction) && /where to find/i.test(tc.kb.instruction));
  }

  /* -------- 4g. Knowledge Base is COMPLETE — every field with form guidance is
     also a browsable card (named entry or auto-surfaced from the schema). ----- */
  function testKbCoverage(F) {
    group("Knowledge Base — comprehensive field coverage");
    var kb = F.effectiveKB(), sc = F.schemaKbCards();
    var missing = [];
    F.schema.S2_BLOCKS.forEach(function (b) { b.rows.forEach(function (r) { if (!/^[0-9]/.test(r.id)) return; if (!kb[r.id] && !sc.map[r.id]) missing.push(r.id); }); });
    ok("every numbered Section-2 field has a KB card (missing: " + (missing.join(",") || "none") + ")", missing.length === 0);
    ["1.1a", "1.1b", "2.1.1", "2.1.2", "2.2", "3.1", "3.2", "3.3", "3.4", "4.2"].forEach(function (id) { ok("named Section-2 card '" + id + "' present", !!kb[id]); });
    ok("Section 3 FDI capital rows auto-surfaced as cards", sc.sections.s3.some(function (c) { return /Liabilities to Direct Investor/.test(c.e.title); }));
    ok("Section 4 ODI capital rows auto-surfaced (Claims side)", sc.sections.s4.some(function (c) { return /Claims on Direct Investment Enterprise/.test(c.e.title); }));
    ok("Other Investment not double-listed (oi:* cards cover it, schema skips it)", !sc.map["otherLiab:1.1"] && !sc.map["otherAsset:1.1"]);
    var k = sc.sections.s3[0] && sc.sections.s3[0].key;
    ok("a schema card is resolvable for openKB via the map", !!(k && sc.map[k] && (sc.map[k].what || sc.map[k].calc)));
    // Item cards lead with the ITEM name (prominent), with the block as a small
    // kicker — so a search for "trade credit" surfaces it, not "Other Investment".
    ok("Trade Credit card leads with the item, block as kicker", kb["oi:trade"] && /^1\.1 Trade Credit/.test(kb["oi:trade"].title) && /Other Investment/.test(kb["oi:trade"].kicker || ""));
    ok("auto capital-row cards carry a kicker + item title", sc.sections.s3.every(function (c) { return c.e.kicker && c.e.title && c.e.title.indexOf(" · ") === -1; }));
    // No card title should still embed the block via ' · ' (kicker handles it).
    var joined = [];
    ["s2", "s3", "s4"].forEach(function (sec) { sc.sections[sec].forEach(function (c) { if (/ · /.test(c.e.title)) joined.push(c.key); }); });
    ok("no auto card title embeds the block prefix (bare: " + (joined.join(",") || "none") + ")", joined.length === 0);
    // No card should be formula-only — every card carries some theory (what/instruction).
    var bare = [];
    Object.keys(kb).forEach(function (id) { var e = kb[id]; if (!e.what && !e.instruction) bare.push(id); });
    ["s2", "s3", "s4"].forEach(function (sec) { sc.sections[sec].forEach(function (c) { if (!c.e.what && !c.e.instruction) bare.push(c.key); }); });
    ok("no KB card is formula-only — all carry theory (bare: " + (bare.join(",") || "none") + ")", bare.length === 0);
  }

  /* -------- 4h. Amounts must NOT be rounded off — a share capital of ₹1,72,575,696
     = 1725.75696 lakh must round-trip exactly (the old 4-dp rounding cut it to
     1725.757); float noise is still cleaned. -------------------------------- */
  function testPrecision(F) {
    group("Amount precision — share-capital / financial values not rounded off");
    approx("1725.75696 lakh (₹1,72,575,696) preserved exactly, not 1725.757", F.round4(1725.75696), 1725.75696, 1e-7);
    approx("a second 5-decimal value round-trips", F.round4(1241.75812), 1241.75812, 1e-7);
    ok("float noise is still cleaned (0.1 + 0.2 → 0.3)", F.round4(0.1 + 0.2) === 0.3);
    ok("old 4-dp rounding would have LOST precision (sanity)", Math.round(1725.75696 * 10000) / 10000 !== 1725.75696);
  }

  /* -------- 4i. EBITDA-format P&L: the depreciation charge must be read, NOT
     the "Expenses/Earnings before … depreciation and amortisation" subtotal; and
     additions to fixed assets must come from the PPE matrix note's current-year
     Total, not a stray "Additions during the year" on a right-of-use schedule. */
  function testEbitdaAndPpe(F) {
    group("EBITDA-format depreciation + PPE-matrix additions");
    var wb = XLSX.utils.book_new();
    sheet(wb, "PL", [["Co"], ["Statement of profit and loss"], ["Particulars", "Note", "2026", "2025"],
      ["Revenue from operations", 23, 1000, 900],
      ["Expenses before finance costs, depreciation and amortisation expense (B)", "", 800, 700],
      ["Finance costs (C)", 28, 50, 40],
      ["Depreciation and amortisation expense (D)", 29, 120, 100],
      ["Total expenses (E) = (B+C+D)", "", 970, 840],
      ["Profit before tax", "", 30, 60], ["Profit for the year", "", 20, 45]]);
    sheet(wb, "Note 5 ROU", [["Co"], ["Notes to financial statements"], [5, "Right-of-use assets"],
      ["Reconciliation of carrying amount"], ["Particulars", "", "Buildings", "Total"],
      ["Gross carrying amount", "", 500, 500], ["Additions during the year", "", 999, 999]]);
    sheet(wb, "4 PPE", [["Co"], ["Notes to financial statements"], [4, "Property, plant and equipment"],
      ["Reconciliation of carrying amount"],
      ["Particulars", "", "Leasehold improvements", "Plant and machinery", "Total"],
      ["Gross carrying amount as at 01 April 2024", "", 100, 200, 300],
      ["Additions", "", 10, 20, 30],
      ["Disposals", "", 0, 0, 0],
      ["Balance as at 31 March 2025", "", 110, 220, 330],
      ["Additions", "", 15, 25, 40],
      ["Balance as at 31 March 2026", "", 125, 245, 370],
      ["Accumulated depreciation", "", 0, 0, 0],
      ["Depreciation for the year", "", 5, 10, 15]]);
    var sheets = F.classifySheets(wb);
    var cands = F.extractCandidates(wb, sheets, "ebitda.xlsx", {}, {});
    approx("depreciation = the CHARGE (120), not the 'before … depreciation' subtotal (800)", cands.depreciation && cands.depreciation.cur.v, 120, 0.01);
    var aa = F.extractAssetAdditions(wb, sheets);
    approx("additions = current-year PPE Total (40), not previous (30)", aa && aa.cur, 40, 0.01);
    approx("additions previous year = 30", aa && aa.prev, 30, 0.01);
    ok("additions NOT taken from the right-of-use note (999 ignored)", !!aa && aa.cur !== 999 && aa.sheet && /ppe/i.test(aa.sheet));
  }

  /* -------- 4j. RBI-portal "Type of company" options + employee-count export
     format (a head-count is not an INR-lakh amount). ----------------------- */
  function testCoTypeAndEmployeeExport(F) {
    group("Type-of-company options + employee-count export format");
    var ct = F.schema.S1_FIELDS.filter(function (x) { return x.id === "coType"; })[0];
    ok("'Type of company' options match the RBI portal (Financial / Other Financial / Others)",
      ct && ct.options.join("|") === "Financial Company|Other Financial Company|Others");
    var f = F.newFiling(); f.currentYearEnd = 2026; f.s1 = { name: "X" }; f.s2 = { "6.1.amtCur": 150, "6.1.amtPrev": 140 };
    var s2 = F.exportExcelSheets(f).filter(function (s) { return s.name === "Section 2"; })[0];
    var empRow = null, hdr = null;
    s2.rows.forEach(function (row) {
      if (!row || !row[0]) return; var c0 = String(row[0].v || "");
      if (/6\.1 No\. of employees/i.test(c0) && row.length > 1) empRow = row;
      if (/^Item$/i.test(c0) && row[1] && /actual numbers/i.test(String(row[1].v || ""))) hdr = row;
    });
    ok("employee count uses the INTEGER style (5 = '#,##0'), not the ₹-lakh amount style (6 = '#,##0.0000')",
      empRow && empRow[empRow.length - 1].s === 5 && empRow[empRow.length - 2].s === 5);
    ok("employee block header reads 'In actual numbers', not 'Amount in INR lakh'", !!hdr);
  }

  /* ---------------- 4. Candidate extraction ---------------- */
  function testImportExtract(F) {
    group("Import · line-item recognition");
    var wb = XLSX.utils.book_new();
    sheet(wb, "BS", [["Balance Sheet"], ["(Amount in ₹)"], ["Particulars", "Note", "As at 31 March 2025", "As at 31 March 2024"],
      ["Equity share capital", 13, 767864160, 767864160], ["Other equity", 14, 15420703116, 11100740000]]);
    sheet(wb, "PL", [["Statement of Profit and Loss"], ["(Amount in ₹)"], ["Particulars", "Note", "2025", "2024"],
      ["Revenue from operations", 21, 80682195978, 80667260000], ["Profit before tax", null, 6209502290, 5732930000],
      ["Profit for the year", null, 4294733585, 4085420000]]);
    var sheets = F.classifySheets(wb);
    var c = F.extractCandidates(wb, sheets, "t.xlsx", null);
    ok("equity share capital → 1.1a", c["1.1a"] && c["1.1a"].cur.v === 767864160);
    ok("'Other equity' → 4.1 (Ind-AS synonym)", c["4.1"] && c["4.1"].cur.v === 15420703116);
    ok("profit before tax → 3.1", c["3.1"] && c["3.1"].cur.v === 6209502290);
    ok("profit for the year → 3.2", c["3.2"] && c["3.2"].cur.v === 4294733585);
    ok("revenue helper captured", c.totalRevenue && c.totalRevenue.cur.v === 80682195978);
    ok("note-number column skipped (prev year captured)", c["1.1a"] && c["1.1a"].prev && c["1.1a"].prev.v === 767864160);
  }

  /* ---------------- 5. Scale & row amounts ---------------- */
  function testScaleAndAmounts(F) {
    group("Import · scale detection");
    eq("rupees", F.detectScale([["(Amount in ₹)"]]), "rupees");
    eq("lakh", F.detectScale([["(Amount in ₹ lakhs)"]]), "lakh");
    eq("crore", F.detectScale([["Amount in Rs. crores"]]), "crore");
    eq("million", F.detectScale([["Figures in INR million"]]), "million");
    eq("thousands", F.detectScale([["Amounts in '000"]]), "thousands");
    eq("unknown → null", F.detectScale([["Particulars"]]), null);
    group("Import · row amount parsing");
    var a = F.rowAmounts(["Equity share capital", 13, 767864160, 700000000], 0, 0);
    ok("skips leading note number", a && a.cur.v === 767864160 && a.prev.v === 700000000);
  }

  /* ---------------- 6. Derived rows (firm working formulas) ---------------- */
  function testDerived(F) {
    group("Import · derived sales/purchase rows");
    var cands = {
      totalRevenue: { cur: { v: 806821.95978 }, prev: { v: 806672.6 }, _mul: 1, srcLabel: "Revenue" },
      exports: { cur: { v: 570027.3 }, prev: { v: 576924.9 }, _mul: 1, srcLabel: "Exports" },
      totalExpenses: { cur: { v: 749718.8 }, prev: { v: 757567.6 }, _mul: 1 },
      depreciation: { cur: { v: 21751 }, prev: { v: 30577.6 }, _mul: 1 },
      imports: { cur: { v: 64444.96 }, prev: { v: 51968.35 }, _mul: 1 },
      assetAdditions: { cur: { v: 7721.1 }, prev: { v: 5381.8 }, _mul: 1 }
    };
    var d = F.derivedRows(cands, 1);
    function byT(t) { return d.filter(function (x) { return x.target === t; })[0]; }
    approx("5.1 Domestic Sales = revenue − exports", byT("5.1").cur.v, 236794.65978, 0.01);
    approx("5.2 Exports carried", byT("5.2").cur.v, 570027.3, 0.01);
    approx("5.5 Imports carried", byT("5.5").cur.v, 64444.96, 0.01);
    approx("5.4 Domestic purchase = exp − dep + add − imp", byT("5.4").cur.v, 749718.8 - 21751 + 7721.1 - 64444.96, 0.1);
  }

  /* ---------------- 7. Share-count extraction ---------------- */
  function testShares(F) {
    group("Import · share-count recognition");
    var wb = XLSX.utils.book_new();
    sheet(wb, "Notes 1-4", [["Notes to financial statements"], ["Share capital"],
      ["Equity shares of ₹10 each", 76786416, 76786416, 767864160, 767864160]]);
    var sheets = F.classifySheets(wb);
    var sc = F.extractShares(wb, sheets);
    ok("share count found via count×face=amount cross-check", sc && sc.cur.v === 76786416);
    eq("face value parsed", sc && sc.face, 10);
    // negative case: no 'each' pattern
    var wb2 = XLSX.utils.book_new();
    sheet(wb2, "Notes 1-4", [["Notes"], ["Some line", 123, 456]]);
    ok("no false positive when pattern absent", F.extractShares(wb2, F.classifySheets(wb2)) == null);
  }

  /* ---------------- 8. Unmapped extraction ---------------- */
  function testUnmapped(F) {
    group("Import · unrecognised rows");
    var wb = XLSX.utils.book_new();
    sheet(wb, "PL", [["Statement of Profit and Loss"], ["(Amount in ₹)"], ["Particulars", "Note", "2025", "2024"],
      ["Realisation from job-work services", 21, 90000, 80000], ["Profit before tax", null, 10000, 9000]]);
    var sheets = F.classifySheets(wb);
    var c = F.extractCandidates(wb, sheets, "t.xlsx", null);
    var used = {}; Object.keys(c).forEach(function (k) { if (c[k].srcLabel) used[F.normLabel(c[k].srcLabel)] = true; });
    var un = F.extractUnmapped(wb, sheets, used);
    ok("novel label surfaces as unrecognised", un.some(function (u) { return /realisation from job-work/i.test(u.srcLabel); }));
    ok("already-mapped label excluded", !un.some(function (u) { return /profit before tax/i.test(u.srcLabel); }));
  }

  /* ---------------- 9. Mapping memory (global + per-company) ---------------- */
  function testMappingMemory(F) {
    group("Mapping memory");
    // isolate: clear mappings for the test
    var db = F.DB(); db.mappings = { global: {}, companies: {} };
    var f1 = mkFiling(F); f1.s1.cin = "U11111KA2020PTC000001";
    F.learnMapping(f1, "Turnover from principal operations", "5.1", "PL", "fy25.xlsx");
    eq("learned into global", F.globalMap()["turnover from principal operations"].target, "5.1");
    ok("learned into company bucket", db.mappings.companies[F.companyKey(f1)]["turnover from principal operations"].target === "5.1");

    // reuse on a DIFFERENT filing via effective (global) map
    var f2 = mkFiling(F); f2.s1.cin = "U22222KA2020PTC000002";
    var wb = XLSX.utils.book_new();
    sheet(wb, "PL", [["Statement of Profit and Loss"], ["(Amount in ₹)"], ["Particulars", "Note", "2026", "2025"],
      ["Turnover from principal operations", 21, 90000000000, 80000000000]]);
    var c = F.extractCandidates(wb, F.classifySheets(wb), "fy26.xlsx", f2);
    ok("novel label auto-recognised on later import (learned pass)", c["5.1"] && c["5.1"].learned === true);

    // per-company override precedence
    var f3 = mkFiling(F); f3.s1.cin = "U33333KA2020PTC000003";
    F.learnMapping(f3, "Special line", "4.1", "BS", "x");     // global + company3
    F.learnMapping(f3, "Special line", "5.1", "BS", "x");     // reassign for company3 (and global)
    var eff = F.effectiveMap(f3);
    eq("company-specific mapping wins", eff["special line"].target, "5.1");

    // forget
    F.forgetMapping("turnover from principal operations");
    ok("forget removes from global", !F.globalMap()["turnover from principal operations"]);
  }

  /* ---------------- 9b. Exports vs revenue (foreign-aware) ---------------- */
  function testExportsRevenue(F) {
    group("Exports vs revenue");
    // explicit exports → split
    var d1 = F.derivedRows({ totalRevenue: { cur: { v: 1000 }, _mul: 1 }, exports: { cur: { v: 300 }, _mul: 1, srcLabel: "Export of services" } }, 1);
    function byT(d, t) { return d.filter(function (x) { return x.target === t; })[0]; }
    approx("explicit exports: 5.1 = revenue − exports", byT(d1, "5.1").cur.v, 700);
    approx("explicit exports: 5.2 = exports", byT(d1, "5.2").cur.v, 300);
    // no exports but related-party (foreign holding) revenue → treated as exports (verify)
    var d2 = F.derivedRows({ totalRevenue: { cur: { v: 1000 }, _mul: 1 }, relatedRev: { cur: { v: 400 }, _mul: 1, srcLabel: "Revenue from holding company" } }, 1);
    approx("related-party revenue → 5.2 exports", byT(d2, "5.2").cur.v, 400);
    approx("related-party revenue → 5.1 = revenue − related", byT(d2, "5.1").cur.v, 600);
    ok("5.2 note flags it needs verification", /VERIFY|verify/.test(byT(d2, "5.2").label + byT(d2, "5.2").srcText));
    // neither → total stays as sales, NOT assumed all-domestic-with-nil-exports silently
    var d3 = F.derivedRows({ totalRevenue: { cur: { v: 1000 }, _mul: 1 } }, 1);
    ok("no exports info → single sales row flagged to split manually", byT(d3, "5.1") && /manually|not auto-detected/i.test(byT(d3, "5.1").label + byT(d3, "5.1").srcText));
    ok("no exports info → does NOT fabricate a 5.2 exports=0 row", !byT(d3, "5.2"));

    // validation: foreign-owned + revenue + nil exports → warning
    var f = mkFiling(F); f.s1.identification = "Subsidiary of Foreign Entity (single foreign investor holds more than 50% of equity)";
    f.s2["5.1.amtCur"] = 500; // total sales > 0, exports blank
    ok("foreign-owned + nil exports → warning", F.validateAll(f).some(function (x) { return /Exports.*nil|foreign holding/i.test(x.msg); }));
  }

  /* ---------------- 9c. CIN-based auto-fill ---------------- */
  function testCINDerive(F) {
    group("CIN auto-fill");
    var f1 = { s1: {} };
    F.deriveFromCIN(f1, "L72900KA2021PLC142940");
    eq("CIN 'L' → listed Yes", f1.s1.listed, "Yes");
    // coType (Financial / Other Financial / Others per the RBI portal) is NOT
    // derivable from the CIN, so it is left untouched.
    ok("coType NOT auto-set from CIN (financial classification, not legal form)", f1.s1.coType == null);
    var f2 = { s1: {} };
    F.deriveFromCIN(f2, "U72900KA2021PTC142940");
    eq("CIN 'U' → listed No", f2.s1.listed, "No");
    var f3 = { s1: { listed: "Yes" } };
    F.deriveFromCIN(f3, "U72900KA2021PTC142940");
    ok("does not overwrite an already-filled listed flag", f3.s1.listed === "Yes");
    var f4 = { s1: {} };
    ok("ignores malformed CIN", F.deriveFromCIN(f4, "TOOSHORT") === false);
  }

  /* ---------------- 9d. Period-column detection + robust value read ---------------- */
  function testPeriodColumns(F) {
    group("Period-column detection & value parsing");
    // text-formatted number parsing
    eq("toNum plain number", F.toNum(1234.5), 1234.5);
    eq("toNum comma string", F.toNum("1,23,456.78"), 123456.78);
    eq("toNum paren negative", F.toNum("(769.75)"), -769.75);
    eq("toNum dash → null", F.toNum("-"), null);
    eq("toNum text → null", F.toNum("Particulars"), null);

    // year parsing
    eq("year from 'As at 31 March 2025'", F.parsePeriodYear("As at 31 March 2025"), 2025);
    eq("year from '2024-25'", F.parsePeriodYear("2024-25"), 2025);
    eq("plain word → null", F.parsePeriodYear("Particulars"), null);

    // clean statement header → picks current (later year) & previous columns
    var clean = [["Balance Sheet"], ["Particulars", "Note", "As at 31 March 2025", "As at 31 March 2024"],
      ["Equity share capital", 13, 7678.64, 7000.00]];
    var pc = F.findPeriodColumns(clean);
    ok("clean header detected", pc != null);
    eq("current-year column = 2025 col (C)", pc && pc.curCol, 2);
    eq("previous-year column = 2024 col (D)", pc && pc.prevCol, 3);
    // rowAmounts uses the period columns, NOT the stray note number
    var a = F.rowAmounts(clean[2], 2, 0, pc);
    approx("reads current-year value from the right column", a.cur.v, 7678.64);
    approx("reads previous-year value", a.prev.v, 7000.00);

    // multi-year comparatives (3–5 columns) → pick the two LATEST years
    var multi = F.findPeriodColumns([["Balance Sheet"], ["Particulars", "Note", "As at 31 March 2025", "As at 31 March 2024", "As at 31 March 2023", "As at 31 March 2022"]]);
    eq("multi-year: current = 2025 col", multi && multi.curCol, 2);
    eq("multi-year: previous = 2024 col (latest comparative)", multi && multi.prevCol, 3);

    // monthly/consolidation working sheet: many cells but ONE distinct year → rejected
    var monthlyHeader = ["Particulars"]; for (var i = 0; i < 14; i++) monthlyHeader.push("March 2025");
    eq("monthly working header rejected (one distinct year → null)", F.findPeriodColumns([monthlyHeader]), null);

    // absolute cell references even when data starts past column A (sheetRows fix)
    var wbB = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbB, XLSX.utils.aoa_to_sheet([[null, "Balance Sheet"], [null, "(Amount in ₹)"],
      [null, "Particulars", "Note", "As at 31 March 2025", "As at 31 March 2024"], [null, "Equity share capital", 13, 7678.64, 7000]]), "Balance Sheet");
    var cB = F.extractCandidates(wbB, F.classifySheets(wbB), "t", null, {});
    eq("cell ref correct when data starts at column B", cB["1.1a"] && cB["1.1a"].cur.cell, "D4");

    // 4.2 accumulated P&L balance — walk the reserves-note sub-table to the closing line
    var wbR = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbR, XLSX.utils.aoa_to_sheet([["Notes to financial statements"], ["Particulars", "Note", "March 31, 2025", "March 31, 2024"],
      ["RESERVES AND SURPLUS"], ["Surplus in the Statement of Profit and Loss"],
      ["Balance as at the beginning of the year", null, 19306131, 15167728],
      ["Add: Profit for the year", null, 4352564, 4138403],
      ["Balance as at the end of the year", null, 23658695, 19306131]]), "Notes 4 to 18");
    var re = F.extractRetainedEarnings(wbR, F.classifySheets(wbR));
    ok("4.2: finds closing P&L balance under the reserves note", re && re.cur && Math.abs(re.cur.v - 23658695) < 1);
    ok("4.2: uses the closing (not opening) balance", re && re.cur && re.cur.v !== 19306131);

    // marker-prefixed labels: "(a) Share Capital" must still map to 1.1a
    var wbMk = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbMk, XLSX.utils.aoa_to_sheet([["Balance Sheet"], ["Particulars", "Note", "As at 31 March 2025", "As at 31 March 2024"],
      ["(a) Share Capital", 3, 975740, 975740], ["(b) Reserves and surplus", 4, 30307066, 27000000]]), "Balance Sheet");
    var cMk = F.extractCandidates(wbMk, F.classifySheets(wbMk), "mk", null, {});
    ok("'(a) Share Capital' maps to 1.1a despite the (a) marker", cMk["1.1a"] && cMk["1.1a"].cur.v === 975740);
    ok("'(b) Reserves and surplus' maps to 4.1", cMk["4.1"] && cMk["4.1"].cur.v === 30307066);

    // face value phrased "Rs. 10 par value"
    var wbPar = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbPar, XLSX.utils.aoa_to_sheet([["Notes"], ["", "3.", "SHARE CAPITAL"], ["", "", "Equity Shares, Rs. 10 par value 97574 shares", null, 975740]]), "Note 3");
    eq("face value parsed from 'Rs. 10 par value'", F.extractFaceValue(wbPar, F.classifySheets(wbPar)), 10);

    // 'Purchases of Stock in Trade' (=0) must NOT beat 'Total expenses'
    var wbPur = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbPur, XLSX.utils.aoa_to_sheet([["Profit and Loss"], ["Particulars", "Note", "2025", "2024"],
      ["Revenue from operations", 18, 251476515, 206116897], ["Purchases of Stock in Trade", null, 0, 0], ["Total expenses", null, 250189385, 205460858], ["Profit before tax", null, 2829475, 1315097]]), "P&L");
    var cPur = F.extractCandidates(wbPur, F.classifySheets(wbPur), "pur", null, {});
    ok("'Total expenses' wins over 'Purchases of Stock in Trade' (=0)", cPur.totalExpenses && cPur.totalExpenses.cur.v === 250189385);

    // extractCandidates on a working sheet flags low confidence via diag
    var wb = XLSX.utils.book_new();
    var aoa = [["Balance Sheet"], ["Particulars"].concat(Array(14).fill("Mar")), ["EQUITY AND LIABILITIES"], ["Equity share capital"].concat([0.03, 0.03, 200, 210, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "Balance Sheet");
    var diag = {};
    F.extractCandidates(wb, F.classifySheets(wb), "wrk.xlsx", null, diag);
    ok("diag reports sheets without clean period columns", diag.noPeriodSheets && diag.noPeriodSheets.indexOf("Balance Sheet") !== -1);
  }

  /* ---------------- 10. Missing-info wizard & completeness ---------------- */
  function testWizardAndCompleteness(F) {
    group("Missing-info wizard & completeness");
    var empty = F.newFiling(); empty.s1 = { name: "X" }; empty.s2 = {}; empty.s3 = {}; empty.s4 = {};
    var miss = F.missingItems(empty);
    ok("empty filing lists many missing mandatory items", miss.length >= 10, "got " + miss.length);
    ok("missing items include PAN", miss.some(function (m) { return /PAN/.test(m.label); }));
    var full = mkFiling(F);
    full.s2["1.1a.amtCur"] = 10; full.s2["4.1.amtCur"] = 10; full.s2["3.2.amtCur"] = 10; full.s2["5.1.amtCur"] = 10;
    var miss2 = F.missingItems(full);
    ok("well-filled filing has few/zero missing items", miss2.length === 0, "got " + miss2.length + ": " + miss2.map(function (m) { return m.label; }).join());
    ok("completeness 100% when key fields present", F.completeness(full) === 100, "got " + F.completeness(full));
  }

  /* ---------------- 11. Roll-forward column shift ---------------- */
  function testRollForward(F) {
    group("Roll-forward");
    var s2 = { "1.1a.amtCur": 500, "1.1a.amtPrev": 400, "1.1a.shCur": 50, "1.1a.shPrev": 40 };
    F.shiftYear(s2);
    eq("current amount → previous", s2["1.1a.amtPrev"], 500);
    ok("current amount cleared", s2["1.1a.amtCur"] === undefined);
    eq("current shares → previous", s2["1.1a.shPrev"], 50);
    var s3 = { fdiInvestors: [{ name: "A", pctPrev: "10", pctCur: "60" }] };
    F.shiftEntities(s3);
    eq("investor % current → previous", s3.fdiInvestors[0].pctPrev, "60");
    eq("investor % current cleared", s3.fdiInvestors[0].pctCur, "");
  }

  /* ---------------- 11b. Shareholders, face value, foreign outflow ---------------- */
  function testShareholdersAndNotes(F) {
    group("Note extractors (face value / shareholders / imports)");
    // face value from the share-capital note
    var wbF = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbF, XLSX.utils.aoa_to_sheet([["Notes"], ["", "3.", "SHARE CAPITAL"], ["", "", "1,88,944 Equity shares of ₹10 each fully paid", null, 1889440]]), "Note 3");
    eq("face value parsed from '… of ₹10 each'", F.extractFaceValue(wbF, F.classifySheets(wbF)), 10);

    // shareholders table — name + holding % (heading in column C behind a 'd)' marker)
    var wbS = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbS, XLSX.utils.aoa_to_sheet([["Notes"],
      ["", "d)", "Details of shares held by shareholders holding more than 5% shares"],
      ["", "", "Equity Shares:", "Number of shares", "% of holding", null, "Number of shares", "% of holding"],
      ["", "", "Tarkett Flooring Singapore Pte Ltd", 188943, 0.9999, null, 188943, 0.9999]]), "Note 3");
    var sh = F.extractShareholders(wbS, F.classifySheets(wbS));
    ok("shareholder name captured despite 'd)' marker in col B", sh.length === 1 && /Tarkett Flooring Singapore/.test(sh[0].name));
    approx("holding % converted from fraction (0.9999 → 99.99)", sh[0] && sh[0].pct, 99.99, 0.01);
    eq("country guessed from name", F.guessCountry(sh[0].name), "Singapore");

    // foreign-currency outflow (imports) = sum of items, skipping subtotal, per year
    var wbO = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbO, XLSX.utils.aoa_to_sheet([["Notes"], ["", "", "Particulars", "March 31, 2025", "March 31, 2024"],
      ["", "28.", "EXPENDITURE IN FOREIGN CURRENCY"],
      ["", "", "Information Technology Services", 2140499, 3503800],
      ["", "", "Professional Fees", null, 66632],
      ["", "", "Outflow in Foreign Currency", 2140499, 3570432],
      ["", "29.", "EARNINGS IN FOREIGN CURRENCY"]]), "Notes 27 to 31");
    var fo = F.extractForeignOutflow(wbO, F.classifySheets(wbO));
    approx("imports cur = IT services (subtotal skipped)", fo && fo.cur, 2140499, 1);
    approx("imports prev = IT + Professional (both years summed, no double count)", fo && fo.prev, 3570432, 1);

    // scale heuristic: a statement already in ₹ lakh (small figures) → default Lakh
    var wbLakh = XLSX.utils.book_new();
    sheet(wbLakh, "Balance Sheet", [["Balance Sheet"], ["Particulars", "Note", "As at 31 March 2025", "As at 31 March 2024"], ["Equity share capital", 3, 11.61, 11.53], ["Other equity", 4, -288.89, -250]]);
    sheet(wbLakh, "Profit and Loss", [["Profit and Loss"], ["Particulars", "Note", "2025", "2024"], ["Revenue from operations", 18, 25233, 18678], ["Total expenses", null, 28169, 21472], ["Profit before tax", null, -2705, -2655], ["Profit for the year", null, -2705, -2655]]);
    var f3 = mkFiling(F); f3.s2 = {}; F.DB().filings.push(f3); F.openFiling(f3);
    F.runImport(f3, wbLakh, "lakh.xlsx");
    var scaleSel = document.querySelector("#modalBody select.f-select");
    ok("small ₹-lakh figures default the scale to Lakh", scaleSel && /lakh/i.test(scaleSel.options[scaleSel.selectedIndex].text));
    var mc3 = document.getElementById("modalClose"); if (mc3) mc3.click();
  }

  /* ---------- 11b-ii. CCPS (1.2) + numeric-note-sheet classification + resident filter ---------- */
  function testCCPSandNotesClass(F) {
    group("CCPS (1.2) & note-sheet classification");

    // Numerically-named schedule ("12-18") is recognised as NOTES via its
    // "Notes to … financial statements" banner (name rules would miss it).
    var wbN = XLSX.utils.book_new();
    sheet(wbN, "12-18", [["Acme Ltd"], ["Notes to standalone financial statements"], ["", "12", "Share capital"]]);
    var cls = F.classifySheets(wbN);
    ok("numeric-named schedule classified as notes via content banner", cls.some(function (s) { return s.name === "12-18" && s.kind === "notes"; }));
    // A trial-balance / working sheet is NOT swept in as notes.
    var wbJ = XLSX.utils.book_new();
    sheet(wbJ, "SAP TB", [["GL No.", "GL Description", "OB", "Debit", "Credit"], ["1001", "Computers", 100, 0, 0]]);
    ok("trial-balance working sheet stays 'other' (not notes)", F.classifySheets(wbJ).every(function (s) { return s.kind !== "notes"; }));

    // CCPS reconciliation "At the end of the year" → closing shares + amount, both years.
    var wbC = XLSX.utils.book_new();
    sheet(wbC, "12-18", [
      ["Acme Ltd"], ["Notes to standalone financial statements"], ["", "12", "Share capital"],
      [null, null, null, null, null, null, "As at 31 March 2025", null, null, "As at 31 March 2024"],
      ["", "", "b) Reconciliation of compulsorily convertible preference shares"],
      [null, null, null, null, null, null, "Number of shares", "Amount", null, "Number of shares", "Amount"],
      ["", "", "At the commencement of the year", null, null, null, 2734993, 2461.43, null, 2708096, 2437.22],
      ["", "", "Add: Additions during the year", null, null, null, 85481, 77.93, null, 26897, 24.21],
      ["", "", "At the end of the year", null, null, null, 2820474, 2539.36, null, 2734993, 2461.43]
    ]);
    var ccps = F.extractCCPS(wbC, F.classifySheets(wbC));
    ok("CCPS reconciliation found", !!ccps);
    approx("CCPS closing amount current (2539.36)", ccps && ccps.cur && ccps.cur.v, 2539.36, 0.01);
    approx("CCPS closing amount previous (2461.43)", ccps && ccps.prev && ccps.prev.v, 2461.43, 0.01);
    eq("CCPS closing shares current", ccps && ccps.curShares, 2820474);
    eq("CCPS closing shares previous", ccps && ccps.prevShares, 2734993);
    ok("CCPS amount reads the Amount column (H9), not the share count (G9)", ccps && ccps.cur && ccps.cur.cell === "H9" && ccps.curSharesCell === "G9");

    // Full import wires CCPS into 1.2 amount + share count (no BS preference line present).
    var wbFull = XLSX.utils.book_new();
    sheet(wbFull, "BS", [["Acme Ltd"], ["Balance sheet"], ["Particulars", "Note", "As at 31 March 2025", "As at 31 March 2024"],
      ["Equity and liabilities"], ["Equity share capital", 12, 11.61, 11.53], ["Other equity", 13, -288.89, -250], ["Total assets", null, 5000, 4000]]);
    sheet(wbFull, "IS", [["Acme Ltd"], ["Statement of profit and loss"], ["Particulars", "Note", "2025", "2024"],
      ["Revenue from operations", 18, 25233, 18678], ["Total expenses", null, 28169, 21472], ["Profit before tax", null, -2705, -2655], ["Profit for the year", null, -2705, -2655]]);
    XLSX.utils.book_append_sheet(wbFull, wbC.Sheets["12-18"], "12-18");
    var f = mkFiling(F); f.s2 = {}; F.DB().filings.push(f); F.openFiling(f);
    F.runImport(f, wbFull, "ccps.xlsx");
    var applyBtn = [].slice.call(document.querySelectorAll("#modalBody button, .modal button, button")).filter(function (b) { return /^apply$/i.test((b.textContent || "").trim()); })[0];
    ok("import modal shows an Apply button", !!applyBtn);
    if (applyBtn) applyBtn.click();
    approx("import writes 1.2 amount from CCPS (2539.36)", f.s2["1.2.amtCur"], 2539.36, 0.01);
    eq("import writes 1.2 share count from CCPS", f.s2["1.2.shCur"], 2820474);
    // derived value (5.4) stores a per-component breakdown (label/value/sign/cell) for source traceability
    var p54 = (f.src["5.4.amtCur"] || {}).parts;
    ok("derived 5.4 stores component breakdown with values", !!p54 && p54.length >= 1 && p54[0].value != null);
    ok("derived 5.4 component carries a source cell (sheet+cell)", !!p54 && p54.some(function (p) { return (p.cells || []).some(function (c) { return c.cell; }); }));
    ok("derived src records a computed result", (f.src["5.4.amtCur"] || {}).result != null);
    var mc = document.getElementById("modalClose"); if (mc) mc.click();

    // Resident individuals excluded from the foreign-investor list; institutions kept.
    ok("resident individual is not treated as foreign", F.looksForeign("Adhil Shetty") === false);
    ok("Mauritius fund treated as foreign (by country)", F.looksForeign("SCI Growth Investments II, Mauritius") === true);
    ok("named holding co treated as foreign (institutional marker)", F.looksForeign("GUS Holdings BV") === true);
  }

  /* ---------- 11b-iii. Related-party balances → Section 3 Other Capital (2.1/2.2) ---------- */
  function testRelatedPartyOtherCapital(F) {
    group("Related-party → Section 3 Other Capital");
    // Ind-AS 24 disclosure: grouped holding-company columns, "Balances as at the
    // year end" with trade receivables (→ 2.2 claims) and payables (→ 2.1 liabilities).
    // Merged group headers sit at the first data column of each year-pair (cols 1,3,5).
    var wb = XLSX.utils.book_new();
    sheet(wb, "BS", [["GWHI Ltd"],["Balance sheet"],["Particulars","Note","As at 31 March 2026","As at 31 March 2025"],
      ["Equity share capital",3,300,300],["Other equity",4,8000,5000],["Total assets",null,20000,15000]]);
    sheet(wb, "IS", [["GWHI Ltd"],["Statement of profit and loss"],["Particulars","Note","2026","2025"],
      ["Revenue from operations",18,19000,17500],["Total expenses",null,15000,14000],["Profit before tax",null,4000,3500],["Profit for the year",null,3000,2600]]);
    sheet(wb, "32", [
      ["GWHI Ltd"],["Notes to standalone financial statements"],
      ["","26","Related Party Disclosure"],
      // parties-list section: "Holding company" appears here as a ROW LABEL (with the
      // party name beside it) BEFORE the transactions table — must be skipped.
      ["","A","Names of related parties and nature of relationship"],
      [null,"(i)","Parties where control exists"],
      [null,"Ultimate holding company",null,null,null,null,"Vista Equity Partners"],
      [null,"Intermediate holding companies",null,null,null,null,"Lightning Acquisition LLC"],
      [null,"Holding company",null,null,null,null,"Greenway Health LLC, USA"],
      ["","B","Disclosure in respect of transactions"],
      ["Particulars","Ultimate Intermediate holding company",null,"Intermediate holding companies",null,"Holding company",null],
      [null,"March 31, 2026","March 31, 2025","March 31, 2026","March 31, 2025","March 31, 2026","March 31, 2025"],
      ["Transactions during the year"],
      ["Sale of services",null,null,null,null,18604.24,17420.87],
      ["Remuneration paid to Directors"],
      [null],
      ["Balances as at the year end"],
      ["Advance from customer",null,null,null,null,0,0],
      ["Trade receivables",null,null,null,null,7536.21,5860.43],
      ["Trade payables",null,null,null,null,1200.50,900.25]
    ]);
    var rpt = F.extractRelatedPartyBalances(wb, F.classifySheets(wb));
    ok("related-party balances found", !!rpt);
    eq("direct-investor column = immediate Holding company", rpt && rpt.investor, "Holding company");
    approx("2.2 Claims = receivables current (7536.21)", rpt && rpt.claims && rpt.claims.cur, 7536.21, 0.01);
    approx("2.2 Claims = receivables previous (5860.43)", rpt && rpt.claims && rpt.claims.prev, 5860.43, 0.01);
    approx("2.1 Liabilities = payables current (1200.50)", rpt && rpt.liab && rpt.liab.cur, 1200.50, 0.01);
    ok("receivable ≠ payable (buckets kept distinct)", rpt && rpt.claims && rpt.liab && rpt.claims.cur !== rpt.liab.cur);

    // full import writes them into Section 3 · Other Capital with source provenance
    var f = mkFiling(F); f.currentYearEnd = 2026; f.s2 = {}; f.s3 = { fdiInvestors: [], fdiLtInvestors: [] }; F.DB().filings.push(f); F.openFiling(f);
    F.runImport(f, wb, "GWHI.xlsx");
    var applyBtn = [].slice.call(document.querySelectorAll("#modalBody button, .modal button, button")).filter(function (b) { return /^apply$/i.test((b.textContent || "").trim()); })[0];
    if (applyBtn) applyBtn.click();
    approx("import writes 2.2 claims to Section 3 Other Capital", f.s3["fdi10cap.2.2.amtCur"], 7536.21, 0.01);
    approx("import writes 2.1 liabilities to Section 3 Other Capital", f.s3["fdi10cap.2.1.amtCur"], 1200.50, 0.01);
    ok("Section 3 imported value carries source provenance", !!(f.src && f.src["fdi10cap.2.2.amtCur"] && f.src["fdi10cap.2.2.amtCur"].cell));
    var mc = document.getElementById("modalClose"); if (mc) mc.click();

    // no related-party note → nothing extracted (no false positives)
    var wb2 = XLSX.utils.book_new();
    sheet(wb2, "BS", [["Co"],["Balance sheet"],["Equity share capital",100],["Total assets",5000]]);
    ok("no RPT note → extractor returns null", F.extractRelatedPartyBalances(wb2, F.classifySheets(wb2)) == null);

    // related-party note with a TRAILING group after "Holding company" still
    // picks the immediate holding column (span-end detection).
    var wb3 = XLSX.utils.book_new();
    sheet(wb3, "N", [
      ["Co"],["Notes to standalone financial statements"],["","32","Related party disclosures"],
      ["B","Disclosure in respect of transactions"],
      ["Particulars","Ultimate holding company",null,"Holding company",null,"Fellow subsidiaries",null],
      [null,"March 31, 2026","March 31, 2025","March 31, 2026","March 31, 2025","March 31, 2026","March 31, 2025"],
      ["Balances as at the year end"],
      ["Trade receivables",null,null,7536.21,5860.43,11,9],
      ["Trade payables",null,null,1200.50,900.25,3,2]
    ]);
    var rpt3 = F.extractRelatedPartyBalances(wb3, F.classifySheets(wb3));
    approx("trailing group: 2.2 still reads Holding company (7536.21)", rpt3 && rpt3.claims && rpt3.claims.cur, 7536.21, 0.01);
    approx("trailing group: 2.1 still reads Holding company (1200.50)", rpt3 && rpt3.liab && rpt3.liab.cur, 1200.50, 0.01);

    // OFBV — 1.1 auto-fills from Net Worth × non-resident %, with the calc stored.
    var fo = mkFiling(F);
    fo.s2 = { "1.1a.amtCur": 300, "1.1a.amtPrev": 300, "4.1.amtCur": 8000, "4.1.amtPrev": 5000 }; // net worth 4.3 = 1.1 + 4.1
    fo.s3 = { fdiCount: "1", fdiInvestors: [{ name: "Parent Pte", country: "Singapore", pctCur: 99, pctPrev: 99 }], fdiLtInvestors: [] };
    fo.src = {};
    var wrote = F.ofbvAutoFill(fo);
    ok("OFBV auto-fills both 1.1 cells", wrote === 2);
    approx("OFBV 1.1 current = (300+8000) × 99%", fo.s3["fdi10cap.1.1.amtCur"], 8217, 0.5);
    approx("OFBV 1.1 previous = (300+5000) × 99%", fo.s3["fdi10cap.1.1.amtPrev"], 5247, 0.5);
    ok("OFBV stores the calculation for cross-check (blue dot)", !!(fo.src["fdi10cap.1.1.amtCur"] && fo.src["fdi10cap.1.1.amtCur"].parts && fo.src["fdi10cap.1.1.amtCur"].result != null));
    ok("OFBV does not overwrite an already-filled 1.1", F.ofbvAutoFill(fo) === 0);
  }

  /* ---------- 11b-iv. Section 1 carry-forward from previous FLA Excel ---------- */
  function testSection1CarryForward(F) {
    group("Section 1 carry-forward (previous FLA Excel)");
    // firm FLA layout: col A = item #, col B = label, col C = value.
    // Includes the real-world quirks: a date as an Excel serial, a double space
    // in "Type of  company", and a differently-worded Identification option.
    var wb = XLSX.utils.book_new();
    sheet(wb, "Section 1", [
      ["1", "Year", "1/04/2024 to 31/03/2025"],
      ["2", "Name of the Indian Company*", "ACME PRIVATE LIMITED"],
      ["3", "PAN number*", "aaaaa0000a"],
      ["4", "CIN number*", "U72900KA2021PTC142940"],
      ["5", "Name of the Contact Person*", "Jane Doe"],
      ["8", "E-Mail ID (Head of the institution)*", "head@acme.com"],
      ["9", "E-Mail of Contact person*", "jane@acme.com"],
      ["12", "Account Closing date*", 45747],
      ["15", "Whether the company is listed?*", "No"],
      ["16", "Identification of the reporting company  (in terms of inward FDI)*", "Subsidiary of Foreign entity (if single foreign invester holds more than 50 % of equity)"],
      ["17", "Type of  company*", "Private Limited Company"],
      ["19", "Whether the Company has Technical Foreign collaboration?*", "Yes"]
    ]);
    var mapped = F.extractSection1(wb);
    ok("Section 1 sheet parsed", !!mapped && mapped.length >= 10);
    function got(id) { var m = (mapped || []).filter(function (x) { return x.id === id; })[0]; return m ? m.val : undefined; }
    eq("year range → 'YYYY-YYYY'", got("year"), "2024-2025");
    eq("company name carried", got("name"), "ACME PRIVATE LIMITED");
    eq("PAN upper-cased", got("pan"), "AAAAA0000A");
    eq("Excel serial date → ISO", got("closing"), "2025-03-31");
    eq("listed Yes/No normalised", got("listed"), "No");
    eq("double-space label 'Type of  company' still matched", got("coType"), "Private Limited Company");
    eq("tech-collaboration captured", got("techCollab"), "Yes");
    ok("Identification fuzzy-matched to a dropdown option", /Subsidiary of Foreign Entity/.test(got("identification") || ""));

    // full apply writes to f.s1 (year unticked by default → not written unless chosen)
    var f = mkFiling(F); f.s1 = {}; F.DB().filings.push(f); F.openFiling(f);
    F.importSection1(f, wb, "prevFLA.xlsx");
    var applyBtn = [].slice.call(document.querySelectorAll("#modalBody button, .modal button, button")).filter(function (b) { return /^apply$/i.test((b.textContent || "").trim()); })[0];
    ok("Section 1 import modal shows Apply", !!applyBtn);
    if (applyBtn) applyBtn.click();
    eq("applied: CIN written to f.s1", f.s1.cin, "U72900KA2021PTC142940");
    eq("applied: closing date written", f.s1.closing, "2025-03-31");
    ok("year left blank by default (period-specific)", !f.s1.year);
    var mc = document.getElementById("modalClose"); if (mc) mc.click();

    // no Section 1 sheet → null (no false import)
    var wb2 = XLSX.utils.book_new(); sheet(wb2, "Sheet1", [["hello"], ["world"]]);
    ok("workbook without a Section 1 sheet → extractSection1 null", F.extractSection1(wb2) == null);
  }

  /* ---------- 11b-v. FLAIR Documents (letters + change request + prefill) ---------- */
  function testFlairDocuments(F) {
    group("FLAIR Documents (letters)");
    var f = mkFiling(F);
    f.s1 = { name: "Acme Private Limited", cin: "U72900KA2021PTC142940", pan: "AAAAA0000A", contact: "Jane Doe", designation: "Director", emailContact: "jane@acme.com", mobile: "9999999999", year: "2025-2026" };
    var x = F.ensureFlair(f); x.regAddress = "1 Main Road, Bengaluru"; x.signPan = "BBBBB1111B";

    var auth = F.flairLetterText(f, "authority");
    ok("authority letter uses the official IIPD/DSIM addressee", /International Investment Position Division \(IIPD\)/.test(auth) && /AUTHORITY LETTER/.test(auth));
    ok("authority letter prefills company name (upper-case)", /ACME PRIVATE LIMITED/.test(auth));
    ok("authority letter prefills company CIN + company PAN", /U72900KA2021PTC142940/.test(auth) && /AAAAA0000A/.test(auth));
    ok("authority letter prefills authorised person's own PAN", /BBBBB1111B/.test(auth));
    ok("authority letter prefills signatory from Section 1", /Jane Doe/.test(auth) && /Director/.test(auth));
    ok("authority letter prefills registered address", /1 Main Road, Bengaluru/.test(auth));
    ok("no unfilled {PLACEHOLDER} tokens remain", !/\{[A-Z_]+\}/.test(auth));

    var ver = F.flairLetterText(f, "verification");
    ok("verification letter uses official subject + authorised-person PAN", /Verification Letter for CIN/.test(ver) && /BBBBB1111B/.test(ver));
    ok("verification letter carries company name + CIN", /ACME PRIVATE LIMITED/.test(ver) && /U72900KA2021PTC142940/.test(ver));

    // change-request letter reflects the changed-details list
    x.changes.push({ field: "E-mail ID", from: "old@acme.com", to: "new@acme.com" });
    var chLines = F.flairChangeLines(f);
    ok("change lines list the field with from→to", /E-mail ID: from .old@acme.com. to .new@acme.com./.test(chLines));
    ok("change letter embeds the change lines", F.flairLetterText(f, "change").indexOf(chLines) !== -1);

    // a manual edit overrides the generated template
    x.edits.authority = "Custom authority wording";
    eq("edited letter text overrides the template", F.flairLetterText(f, "authority"), "Custom authority wording");
    delete x.edits.authority;

    // filename + Word export library
    ok("letter filename is company-scoped", /Acme Private Limited - Authority Letter - FLAIR\.docx/.test(F.flairFileName(f, "Authority Letter", "docx")));
    ok("Word export library (html-docx) available offline", !!window.htmlDocx);

    // acknowledgement + nil-mail stores persist on the filing
    x.ackDate = "2026-07-10";
    x.nilMails.push({ date: "2026-07-01", subject: "Nil FLA", body: "We have nil foreign assets/liabilities." });
    ok("acknowledgement + nil-mail records stored on the filing", f.flair.ackDate === "2026-07-10" && f.flair.nilMails.length === 1);

    // acknowledgement-PDF text parsing → filing year + printing date
    var ackText = "RESERVE BANK OF INDIA Department of Statistics and Information Management Mumbai " +
      "Acknowledgement for reporting of annual return on Foreign Liabilities and Assets (FLA) for 2024-2025 " +
      "To Director TARKETT FLOORING INDIA PRIVATE LIMITED ... Date and Time of Printing : 15/07/2025";
    var ap = F.parseAckPdf(ackText);
    eq("ack PDF → filing year read", ap.fy, "2024-2025");
    eq("ack PDF → printing date → ISO", ap.dateISO, "2025-07-15");

    // official fixed-format templates bundled for offline download
    ok("official Authority + Verification templates bundled", !!(window.FLAIR_TEMPLATE_DOCX && window.FLAIR_TEMPLATE_DOCX.authority && window.FLAIR_TEMPLATE_DOCX.verification));
    ok("filled letter Word HTML uses the reference fonts (Arial body, TNR title)", /font-family:Arial/.test(F.letterDocHtml("AUTHORITY LETTER\nbody")) && /Times New Roman/.test(F.letterDocHtml("AUTHORITY LETTER\nbody")));
  }

  /* ---------------- 11c. Excel export (firm FLA format) + file merge ---------------- */
  function testExportAndMerge(F) {
    group("Excel export (FLA format) & multi-file merge");
    // merge two workbooks (separate BS + P&L)
    var a = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(a, XLSX.utils.aoa_to_sheet([["Balance Sheet"]]), "Balance Sheet");
    var b = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(b, XLSX.utils.aoa_to_sheet([["P&L"]]), "Sheet1");
    var m = F.mergeWorkbooks(a, b);
    eq("merge keeps both sheets", m.SheetNames.length, 2);
    ok("merge preserves both names", m.SheetNames.indexOf("Balance Sheet") !== -1 && m.SheetNames.indexOf("Sheet1") !== -1);

    // export builds the 4-sheet firm FLA layout with values + firm styling
    var f = mkFiling(F); f.currentYearEnd = 2025;
    f.s2 = { "1.1a.amtCur": 18.8944, "1.1a.amtPrev": 18.8944, "1.1a.shCur": 188944, "1.1a.shPrev": 188944, "eq2.amtCur": 18.8944 };
    f.s3 = { fdiCount: "1", fdiInvestors: [{ name: "X Pte Ltd", country: "Singapore", pctCur: 99.99, pctPrev: 99.99 }], fdiLtInvestors: [] };
    f.s4 = { dieList: [], diAbroadList: [] };
    var sheets = F.exportExcelSheets(f);
    eq("export builds the 4 FLA sheets", sheets.map(function (s) { return s.name; }).join(","), "Section 1,Section 2,Section 3,Section 4");
    function flat(sh) { return (sh.rows || []).map(function (row) { return (row || []).map(function (c) { return c == null || c.v == null ? "" : c.v; }).join("|"); }).join("\n"); }
    var s2 = sheets[1], s2flat = flat(s2);
    ok("Section 2 has Shares + Amount headers", /Shares in Actual/.test(s2flat) && /Amount in INR lakh/.test(s2flat));
    ok("Section 2 End-March prev/cur columns", /End March 2024/.test(s2flat) && /End March 2025/.test(s2flat));
    var s2nums = []; (s2.rows || []).forEach(function (r) { (r || []).forEach(function (c) { if (c && c.t === "n") s2nums.push(c.v); }); });
    ok("Section 2 fills 1.1a shares (188944) and amount (18.8944)", s2nums.indexOf(188944) !== -1 && s2nums.indexOf(18.8944) !== -1);
    ok("Section 2 merges the Shares/Amount headers", (s2.merges || []).some(function (m) { return /^B\d+:C\d+$/.test(m); }) && (s2.merges || []).some(function (m) { return /^D\d+:E\d+$/.test(m); }));
    var hasHdrStyle = false, hasAmtStyle = false;
    (s2.rows || []).forEach(function (r) { (r || []).forEach(function (c) { if (c) { if (c.s === 4) hasHdrStyle = true; if (c.s === 6 || c.s === 8) hasAmtStyle = true; } }); });
    ok("Section 2 cells carry firm styles (bold header s=4, bordered amounts s=6/8)", hasHdrStyle && hasAmtStyle);
    ok("Section 3 lists the FDI investor", /X Pte Ltd/.test(flat(sheets[2])));
    // the styled writer emits a non-empty .xlsx blob (deep OOXML validity checked in preview)
    var blob = F.buildStyledXlsx(sheets);
    ok("styled xlsx writer returns a valid Blob", blob && blob.size > 400 && /spreadsheetml/.test(blob.type));
  }

  /* ---------------- 12. Knowledge base ---------------- */
  function testKbFromPdf(F) {
    group("KB — extract compliances from a circular/FAQ PDF");
    var sample = "Reserve Bank of India Notification No. FLA/2025. " +
      "1. All Indian companies which have received FDI are required to submit the FLA return by 15th July every year. " +
      "2. The return shall be filed through the FLAIR portal. " +
      "3. A late submission attracts a penalty under FEMA. " +
      "This paragraph is only background context with no obligation whatsoever. " +
      "Companies with no outstanding foreign liabilities or assets must file a NIL return. Page 1";
    var pts = F.extractCompliances(sample);
    ok("extracts the 15th-July due-date obligation", pts.some(function (p) { return /15th July/.test(p); }));
    ok("extracts the FLAIR-portal filing obligation", pts.some(function (p) { return /shall be filed/.test(p); }));
    ok("extracts the penalty point", pts.some(function (p) { return /penalty/i.test(p); }));
    ok("extracts the NIL-return obligation", pts.some(function (p) { return /NIL return/i.test(p); }));
    ok("skips the non-obligation background sentence", !pts.some(function (p) { return /background context/.test(p); }));

    // reviewKbPdf → creates a custom KB entry with the ticked points + source PDF name
    var kbSnap = localStorage.getItem("bmp_fla_kb");
    var before = Object.keys(F.KBUser().custom);
    F.reviewKbPdf("RBI_FLA_Circular_2025.pdf", sample, new Uint8Array([0x25, 0x50, 0x44, 0x46]));
    var addBtn = [].slice.call(document.querySelectorAll("#modalBody button, .modal button, button")).filter(function (b) { return /Add to Knowledge Base/i.test(b.textContent); })[0];
    ok("review modal offers 'Add to Knowledge Base'", !!addBtn);
    if (addBtn) addBtn.click();
    var added = Object.keys(F.KBUser().custom).filter(function (k) { return before.indexOf(k) === -1; });
    ok("adds exactly one custom KB entry", added.length === 1);
    var entry = added.length ? F.KBUser().custom[added[0]] : null;
    ok("entry carries the source-PDF name", !!(entry && entry._pdfName === "RBI_FLA_Circular_2025.pdf"));
    ok("entry stores the compliance points as bullets", !!(entry && /•/.test(entry.instruction || "")));
    // cleanup (in-memory + localStorage) so the user's KB isn't polluted
    added.forEach(function (k) { delete F.KBUser().custom[k]; });
    if (kbSnap == null) localStorage.removeItem("bmp_fla_kb"); else localStorage.setItem("bmp_fla_kb", kbSnap);
    var mc = document.getElementById("modalClose"); if (mc) mc.click();
  }

  function testKB(F) {
    group("Knowledge base");
    ok("KB object present", !!window.FLA_KB);
    ok("OFBV topic present", !!(window.FLA_KB && window.FLA_KB["topic:ofbv"]));
    ok("Section 2 · 2.3 entry present", !!(window.FLA_KB && window.FLA_KB["2.3"]));
    ok("net-worth entry present", !!(window.FLA_KB && window.FLA_KB["4.3"]));
    ok("Exports (5.2) entry present", !!(window.FLA_KB && window.FLA_KB["5.2"]));
    ok("Imports (5.5) entry present", !!(window.FLA_KB && window.FLA_KB["5.5"]));
    ok("calc/formula shown for 5.4 purchases", !!(window.FLA_KB && window.FLA_KB["5.4"] && /additions/i.test(window.FLA_KB["5.4"].calc || "")));
    ok("computed fields carry a formula", !!(window.FLA_KB["1.0"] && window.FLA_KB["1.0"].calc));
    ok("has ≥ 30 entries", window.FLA_KB && Object.keys(window.FLA_KB).length >= 30);
    // editable KB: effectiveKB merges built-in with user edits
    ok("effectiveKB returns built-in entries", F.effectiveKB()["topic:ofbv"] != null);
  }

  /* -------- statement-variant recognition (broadened rules + fuzzy) -------- */
  function testVariantRecognition(F) {
    group("Import · statement-variant recognition");
    // Variant wordings the BROADENED FIN_RULES should now auto-match.
    var wb = XLSX.utils.book_new();
    sheet(wb, "BS", [["Balance Sheet"], ["Particulars", "Note", "As at 31 March 2025", "As at 31 March 2024"],
      ["Issued and paid up equity share capital", 3, 500, 500],
      ["Reserves & surplus", 4, 3200, 2800]]);
    sheet(wb, "PL", [["Statement of Profit and Loss"], ["Particulars", "Note", "2025", "2024"],
      ["Turnover", 10, 90000, 85000],
      ["Depreciation, amortisation and impairment expense", null, 700, 650],
      ["Profit before taxation", null, 1200, 1100],
      ["Profit for the period from continuing operations", null, 900, 820]]);
    var sheets = F.classifySheets(wb);
    var c = F.extractCandidates(wb, sheets, "variant.xlsx", null, {});
    approx("'Issued and paid up equity share capital' -> 1.1a", c["1.1a"] && c["1.1a"].cur.v, 500, 0.01);
    approx("'Reserves & surplus' -> 4.1", c["4.1"] && c["4.1"].cur.v, 3200, 0.01);
    approx("'Turnover' -> total revenue", c.totalRevenue && c.totalRevenue.cur.v, 90000, 0.01);
    approx("'Depreciation, amortisation and impairment expense' -> depreciation", c.depreciation && c.depreciation.cur.v, 700, 0.01);
    approx("'Profit before taxation' -> 3.1", c["3.1"] && c["3.1"].cur.v, 1200, 0.01);
    approx("'Profit for the period from continuing operations' -> 3.2", c["3.2"] && c["3.2"].cur.v, 900, 0.01);

    // "before INCOME tax" phrasing (Ind-AS common; real C8/Dukaan wording)
    var wb2 = XLSX.utils.book_new();
    sheet(wb2, "PL", [["Statement of Profit and Loss"], ["Particulars", "Note", "2025", "2024"],
      ["Revenue from operations", 10, 25233, 30000],
      ["Loss before income tax expense", null, -2705, -1900]]);
    var c2 = F.extractCandidates(wb2, F.classifySheets(wb2), "incometax.xlsx", null, {});
    approx("'Loss before income tax expense' -> 3.1 (income-tax phrasing)", c2["3.1"] && c2["3.1"].cur.v, -2705, 0.01);

    // Fuzzy fallback (only when no rule matched): distinctive anchor required.
    function L(label, cur, prev) { return { label: label, nl: F.normLabel(label), cur: cur == null ? null : { v: cur }, prev: prev == null ? null : { v: prev } }; }
    ok("fuzzyGuess maps an 'ordinary shares' variant to 1.1a",
      F.fuzzyGuess("1.1a", [L("Contribution towards ordinary shares of the company", 500, 500), L("Sundry balances", 12, 10)]) === 0);
    ok("fuzzyGuess returns -1 when nothing plausibly matches", F.fuzzyGuess("exports", [L("Sundry balances", 12, 10)]) === -1);
    ok("fuzzyGuess rejects a confuser ('Preference share capital' is not 1.1a)", F.fuzzyGuess("1.1a", [L("Preference share capital", 9, 9)]) === -1);
    ok("fuzzyGuess skips a heading row with no value", F.fuzzyGuess("1.1a", [L("Equity share capital", null, null)]) === -1);
    ok("fuzzyGuess skips an all-zero line (no signal to suggest)", F.fuzzyGuess("1.2", [L("Preference share capital", 0, 0)]) === -1);
    ok("fuzzyGuess rejects a dividend line for 1.2 (not share capital)", F.fuzzyGuess("1.2", [L("Dividend on Preference Shares (Incl. DDT)", 5, 5)]) === -1);
  }

  /* -------- validation issues carry a jump-to-field target; fields are addressable -------- */
  function testValidationNav(F) {
    group("Validation -> jump-to-field targets & anchors");
    var f = mkFiling(F); f.s1 = { name: "" }; // clear S1 -> guaranteed missing mandatory fields
    F.DB().filings.push(f); F.openFiling(f);
    var v = F.validateAll(f);
    var s1Issue = v.filter(function (x) { return x.target && x.target.view === "s1" && x.target.field; })[0];
    ok("a Section-1 issue carries a specific field target", !!s1Issue);
    ok("the target field is a real S1 field id", !!(s1Issue && F.schema.S1_FIELDS.some(function (fl) { return fl.id === s1Issue.target.field; })));
    // Section-1 inputs are addressable by id (s1_<field>)
    F.go("s1");
    ok("Section-1 input is addressable by id", !!(s1Issue && document.getElementById("s1_" + s1Issue.target.field)));
    // Section-2 cells are addressable by data-cell (the flash/scroll anchor)
    F.go("s2");
    ok("Section-2 cell addressable by data-cell", !!document.querySelector('[data-cell="1.1a.amtCur"]'));
    // goToField switches view + resolves the anchor without error
    noThrow("goToField(s1 field) runs without error", function () { F.goToField({ view: "s1", field: s1Issue ? s1Issue.target.field : "name" }); });
    noThrow("goToField(s2 cell) runs without error", function () { F.goToField({ view: "s2", cell: "1.1a.amtCur" }); });
  }

  /* -------- per-field source picker + persistent section highlighting -------- */
  function testFieldPickerAndHighlight(F) {
    group("Per-field picker & section highlighting");
    // gatherLines per-sheet dedup keeps same-named lines from DIFFERENT sheets
    // (e.g. a CIF-import 'Royalty' in a note vs a P&L 'Royalty') for the picker.
    var wb = XLSX.utils.book_new();
    sheet(wb, "PL", [["Statement of Profit and Loss"], ["Particulars", "Note", "2025", "2024"], ["Royalty", 10, 500, 400]]);
    sheet(wb, "Notes additional", [["Notes to financial statements"], ["Particulars", "", "31st March 2025", "31st March 2024"], ["Royalty", null, 120, 140]]);
    var sheets = F.classifySheets(wb);
    var roy1 = F.gatherLines(wb, sheets).filter(function (L) { return /^royalty$/i.test(L.label); }).length;
    var roy2 = F.gatherLines(wb, sheets, true).filter(function (L) { return /^royalty$/i.test(L.label); }).length;
    ok("global dedup keeps one 'Royalty'", roy1 === 1);
    ok("per-sheet dedup (picker) keeps both 'Royalty' lines", roy2 === 2);

    // Section 1: red note for missing required fields; heading stays black
    var f = mkFiling(F); f.s1 = { name: "" };
    f.s2 = { "1.1a.amtCur": 10 }; f.src = { "1.1a.amtCur": { label: "Equity share capital", sheet: "BS", cell: "C5" } };
    f.imports = [{ id: "x", name: "x.xlsx", at: 0, applied: 1, hasFile: true }];
    F.DB().filings.push(f); F.openFiling(f); F.go("s1");
    ok("Section 1 shows the issue banner", !!document.querySelector(".sec-issue-note"));
    ok("missing field shows an inline note", !!document.querySelector(".field-msg"));
    ok("field heading NOT recoloured (no field-missing class)", document.querySelectorAll(".field.field-missing, .field.field-warnrow").length === 0);

    // Section 2: manual-entry note; blue source dots restored on imported cells
    F.go("s2");
    ok("blue source dots restored on imported cells", document.querySelectorAll(".src-dot").length > 0);
    ok("no ⊕ picker buttons in Section 2 (DIE block only)", document.querySelectorAll(".field-src-btn").length === 0);
    ok("Non-Resident Holdings block shows a manual-entry note", !!document.querySelector(".block-note"));

    // Overview: consolidated "imported values & source" panel with the picker
    F.go("overview");
    ok("Overview shows the imported-values source panel", !!document.querySelector(".srcpanel"));
    ok("source panel lists the 1.1a source line", /Equity share capital/.test((document.querySelector(".srcpanel") || {}).textContent || ""));
    ok("picker fn exposed", typeof F.openFieldSourcePicker === "function");

    // Section 4 (ODI): overseas-entity financials card (at the BOTTOM) + auto-fill
    var f4 = mkFiling(F); f4.s4 = { dieList: [], diAbroadList: [], odiCount: "1" };
    F.DB().filings.push(f4); F.openFiling(f4); F.go("s4");
    ok("Section 4 shows the overseas-entity financials upload card", /Overseas entity \(DIE\) financials/.test(document.getElementById("viewContainer").textContent));
    ok("no per-field source buttons in Section 4 (auto-fill only)", document.querySelectorAll(".field-src-btn").length === 0);
    ok("overseas-workbook loader/recorder exposed", typeof F.loadOdiWb === "function" && typeof F.recordOdiImport === "function");

    // ODI AUTO-FILL: overseas workbook → DIE fields (as reported, no scaling)
    var owb = XLSX.utils.book_new();
    sheet(owb, "BS", [["Balance Sheet of DIE"], ["Particulars", "Note", "As at 31 December 2025", "As at 31 December 2024"],
      ["Share capital", 3, 5000000, 5000000], ["Reserves and surplus", 4, 12000000, 9000000]]);
    sheet(owb, "PL", [["Statement of Profit and Loss"], ["Particulars", "Note", "2025", "2024"],
      ["Revenue from operations", 10, 40000000, 35000000], ["Total expenses", null, 30000000, 28000000],
      ["Profit before tax", null, 10000000, 7000000], ["Profit for the year", null, 7500000, 5200000]]);
    F.runOdiImport(f4, owb, "die.xlsx");
    var applyO = [].slice.call(document.querySelectorAll("#modalFoot button, .modal button, button")).filter(function (b) { return /^apply$/i.test(b.textContent.trim()); })[0];
    ok("ODI import shows a review with Apply", !!applyO);
    if (applyO) applyO.click();
    approx("3.2 Total Equity auto-filled from 'Share capital' (as reported)", f4.s4["dieFin.3.2.amtCur"], 5000000, 1);
    approx("3.4 Reserves auto-filled", f4.s4["dieFin.3.4.amtCur"], 12000000, 1);
    approx("3.7 Total Sales auto-filled from revenue", f4.s4["dieFin.3.7.amtCur"], 40000000, 1);
    ok("DIE values NOT scaled to lakh (kept as reported)", f4.s4["dieFin.3.2.amtCur"] === 5000000);
    var mo = document.getElementById("modalClose"); if (mo) mo.click();
  }

  /* -------- mixed-unit scale override + transaction-major RPT (C11) -------- */
  function testMixedUnitAndRPT(F) {
    group("Mixed-unit scale + transaction-major RPT");
    // A "crore" header on a sheet whose figures are actually raw rupees → rupees.
    var wbA = XLSX.utils.book_new();
    sheet(wbA, "BS", [["Balance Sheet (Rs in Crores)"], ["Particulars", "Note", "As at 31 March 2025", "As at 31 March 2024"],
      ["Equity share capital", 3, 100000, 100000], ["Reserves and surplus", 4, 5000000000, 4000000000],
      ["Total equity", null, 5000100000, 4000100000], ["Total assets", null, 60000000000, 50000000000]]);
    var bsScaleA = (F.classifySheets(wbA).filter(function (s) { return s.kind === "bs"; })[0] || {}).scale;
    ok("crore-header sheet with actual-rupee figures → rupees", bsScaleA === "rupees");
    // A genuinely-summarised crore sheet (small numbers) stays crore.
    var wbB = XLSX.utils.book_new();
    sheet(wbB, "BS", [["Balance Sheet (Rs in Crores)"], ["Particulars", "Note", "As at 31 March 2025", "As at 31 March 2024"],
      ["Equity share capital", 3, 5, 5], ["Reserves and surplus", 4, 530, 400]]);
    var bsScaleB = (F.classifySheets(wbB).filter(function (s) { return s.kind === "bs"; })[0] || {}).scale;
    ok("genuinely-summarised crore sheet stays crore", bsScaleB === "crore");

    // CIF-imports header with dots ("C.I.F") is now recognised.
    var wbI = XLSX.utils.book_new();
    sheet(wbI, "BS", [["Balance Sheet"], ["Particulars", "Note", "2025", "2024"], ["Equity share capital", 3, 100, 100]]);
    sheet(wbI, "Notes", [["Notes to financial statements"], ["Particulars", null, "31st March 2025", "31st March 2024"],
      ["(a). Value of imports on C.I.F basis"], ["      - Purchases of stock in trade", null, 1574.11, 1299.67]]);
    var foI = F.extractForeignOutflow ? F.extractForeignOutflow(wbI, F.classifySheets(wbI)) : null;
    ok("‘Value of imports on C.I.F basis’ captured (dots in CIF)", foI && Math.abs(foI.cur - 1574.11) < 0.1);

    // FX earnings section total (offered in the per-field picker's source list)
    var wbE = XLSX.utils.book_new();
    sheet(wbE, "BS", [["Balance Sheet"], ["Particulars", "Note", "2025", "2024"], ["Equity share capital", 3, 100, 100]]);
    sheet(wbE, "Notes", [["Notes to financial statements"], ["Particulars", null, "31st March 2025", "31st March 2024"],
      ["(c). Earnings in foreign currency"], ["      - Export of goods", null, 4.14, 0], ["      - Reimbursement of expense", null, 768.32, 0]]);
    var feE = F.extractForeignEarnings(wbE, F.classifySheets(wbE));
    ok("‘Earnings in foreign currency’ section total captured", feE && Math.abs(feE.cur - 772.46) < 0.1);

    // Transaction-major RPT: balances named by type → 2.1 payables / 2.2 receivables.
    var wbR = XLSX.utils.book_new();
    sheet(wbR, "BS", [["Balance Sheet"], ["Particulars", "Note", "2025", "2024"], ["Equity share capital", 3, 100, 100]]);
    sheet(wbR, "Notes", [["Notes to financial statements"], ["Related party disclosures"], ["(a) List of parties"],
      ["Holdco Ltd", "Immediate Holding company"], ["(b) Transactions with above parties"], ["Nature of transaction"],
      ["- Purchase of goods", null, null, null, null, null, 500, 400],
      ["- Amount payable as on balance sheet date", null, null, null, null, null, 347.05, 239.21],
      ["- Other receivable as on balance sheet date", null, null, null, null, null, 768.32, 0]]);
    var rpt = F.extractRelatedPartyBalances(wbR, F.classifySheets(wbR));
    ok("transaction-major RPT payables → 2.1", rpt && rpt.liab && Math.abs(rpt.liab.cur - 347.05) < 0.01);
    ok("transaction-major RPT receivables → 2.2", rpt && rpt.claims && Math.abs(rpt.claims.cur - 768.32) < 0.01);
  }

  /* -------- ODI / overseas (DIE) financials — IFRS & date-serial headers -------- */
  function testOdiForeignFinancials(F) {
    group("ODI · foreign (IFRS) DIE financials");
    // Excel date serials: 46112 = 31-Mar-2026, 45747 = 31-Mar-2025.
    eq("excel serial 46112 → year 2026", F.excelSerialYM(46112).y, 2026);
    eq("excel serial 46112 → month 3", F.excelSerialYM(46112).m, 3);
    eq("serial in period header parses to year", F.parsePeriodYear(46112), 2026);
    eq("serial header → previous year", F.parsePeriodYear(45747), 2025);
    eq("out-of-range number is NOT a date (money)", F.parsePeriodYear(250000), null);
    eq("small integer is NOT a date", F.parsePeriodYear(12345), null);

    // Build a workbook that mirrors an overseas (UAE, AED) audit file: a Tally
    // trial-balance sheet FIRST (the decoy that used to be misread as the P&L),
    // then the real IFRS Balance Sheet and Income Statement with date serials.
    var wb = XLSX.utils.book_new();
    sheet(wb, "TB 2025", [
      ["Trial Balance"],
      ["Particulars", "Debit", "Credit"],
      ["Sales Accounts", null, 4712219],
      ["Export Sales", null, 1061925],
      ["Profit & Loss A/c", null, 100]]);
    sheet(wb, "BS", [
      ["Clari Test ME Limited"],
      ["Balance Sheet"],
      [null, null, null, null, "FY"],
      ["Particular", "Reference", 46112, 45747, "Variance"],
      [null, null, "AED", "AED", "AED"],
      ["Equity"],
      ["Share Capital", null, 10000, 10000, 0],
      ["Accumulated loss", null, -18168144, -2338606, -15829538],
      ["Contribution from the parent", null, 17231549, 1838263, 15393286],
      ["Total Equity", null, -926595, -490343, -436252]]);
    sheet(wb, "IS", [
      ["Clari Test ME Limited"],
      ["Income Statement"],
      [null, null, null, null, "FY"],
      ["Particular", "Reference", 46112, 45747, "Variance"],
      [null, null, "AED", "AED", "AED"],
      ["Revenue", null, 6325797, 6714225, -388428],
      ["Cost of revenue", null, -281797, -376009, 94212],
      ["Gross Profit", null, 6044000, 6338216, -294216]]);
    var sheets = F.classifySheets(wb);
    function kindOf(n) { for (var i = 0; i < sheets.length; i++) if (sheets[i].name === n) return sheets[i].kind; return null; }
    eq("IFRS 'IS' sheet classified as P&L", kindOf("IS"), "pl");
    eq("'BS' sheet classified as Balance Sheet", kindOf("BS"), "bs");
    ok("Tally 'TB 2025' NOT taken as the P&L", kindOf("TB 2025") !== "pl" && kindOf("TB 2025") !== "bs");

    // Date-serial period columns: current = col C (2026), previous = col D (2025),
    // and the text "Variance" column (E) is excluded.
    var bsRows = XLSX.utils.sheet_to_json(wb.Sheets["BS"], { header: 1, raw: true, blankrows: false });
    var pc = F.findPeriodColumns(bsRows);
    ok("serial-date period columns detected", !!pc);
    eq("current column = C (2026)", pc && pc.curCol, 2);
    eq("previous column = D (2025)", pc && pc.prevCol, 3);
    eq("current year read from serial", pc && pc.curYear, 2026);

    // Equity block read as reported (foreign currency, no scaling).
    var xeq = F.extractDieEquity(wb, sheets);
    ok("DIE equity block read", !!xeq);
    approx("paid-up (share capital) = 10,000", xeq.paidUp && xeq.paidUp.cur, 10000, 1);
    approx("total equity current = -926,595", xeq.totalEquity && xeq.totalEquity.cur, -926595, 1);
    approx("total equity previous = -490,343 (not swapped)", xeq.totalEquity && xeq.totalEquity.prev, -490343, 1);
    approx("accumulated P/L = -18,168,144", xeq.pl && xeq.pl.cur, -18168144, 1);
    // Derived: Reserves & Surplus = Total Equity - Paid-up (fills DIE 3.4).
    approx("reserves & surplus (derived) = -936,595", (xeq.totalEquity.cur - xeq.paidUp.cur), -936595, 1);

    // Revenue comes from the real IS ("Revenue"), NOT the Tally "Sales Accounts".
    var cands = F.extractCandidates(wb, sheets, "odi.xlsx", null) || {};
    ok("total sales from IS Revenue, not trial balance",
      cands.totalRevenue && cands.totalRevenue.cur && cands.totalRevenue.cur.v === 6325797 && cands.totalRevenue.sheet === "IS");
    approx("total sales previous = 6,714,225 (right period)", cands.totalRevenue && cands.totalRevenue.prev && cands.totalRevenue.prev.v, 6714225, 1);
  }

  /* -------- local backups & restore -------- */
  function testBackups(F) {
    group("Local backups & restore");
    var idxRaw = localStorage.getItem("bmp_fla_bkidx");
    var beforeKeys = F.listBackups().map(function (b) { return b.key; });
    F.setBackup(true);                                     // temporarily enable
    F.DB().filings.push({ id: "bktest", createdAt: 0, s1: { name: "BackupTest" }, s2: {}, s3: {}, s4: {} });
    F.backupDB(true);
    var mine = F.listBackups().filter(function (b) { return beforeKeys.indexOf(b.key) === -1; });
    ok("a forced backup snapshot is created", mine.length >= 1);
    F.DB().filings = [];                                    // simulate loss
    var okr = mine.length ? F.restoreBackup(mine[mine.length - 1].key) : false;
    ok("restoreBackup brings the data back", okr && F.DB().filings.some(function (f) { return f.id === "bktest"; }));
    // cleanup: remove test backup keys, restore the index, re-disable backups
    mine.forEach(function (b) { localStorage.removeItem(b.key); });
    if (idxRaw == null) localStorage.removeItem("bmp_fla_bkidx"); else localStorage.setItem("bmp_fla_bkidx", idxRaw);
    F.setBackup(false);
    F.DB().filings = F.DB().filings.filter(function (f) { return f.id !== "bktest"; });
  }

  /* ---------------- 13. UI rendering (every view) ---------------- */
  function testUI(F) {
    group("UI rendering");
    var f = mkFiling(F);
    f.s2["1.1a.amtCur"] = 100; f.s2["eq1.amtCur"] = 40; f.s2["4.1.amtCur"] = 200;
    f.src = { "4.1.amtCur": { file: "x.xlsx", sheet: "BS", cell: "C6", label: "Other equity", raw: 20000000, scale: "rupees" } };
    f.s3.fdiCount = "1"; f.s3.fdiInvestors = [{ name: "P", country: "US", pctCur: "100" }];
    var db = F.DB(); db.filings = db.filings.concat([f]); F.openFiling(f);
    var vc = function () { return document.getElementById("viewContainer"); };
    ["overview", "s1", "s2", "s3", "s4", "validate", "kb"].forEach(function (view) {
      noThrow("renders " + view + " without error", function () { F.go(view); });
      ok(view + " produced DOM", vc() && vc().childNodes.length > 0);
    });
    // specific UI assertions
    F.go("s2");
    ok("Section 2 shows a computed [data-calc] cell", document.querySelector('[data-calc="1.1.amtCur"]') != null);
    ok("imported cell shows a blue source dot", document.querySelector('.src-dot') != null);
    ok("number-of-shares columns always shown (like the FLA form)", document.querySelector('.f-row.wide4') != null && document.querySelector('[data-calc$=".shCur"]') != null);
    F.go("overview");
    ok("Overview source panel shows the imported 4.1 line", /Other equity/.test((document.querySelector('.srcpanel') || {}).textContent || ""));
    F.go("s2");
    // navigation: back button visible while inside a filing
    var backBtn = document.getElementById("backToListBtn");
    ok("back-to-filings button visible inside a filing", backBtn && !backBtn.hidden);
    ok("clickable breadcrumb present", document.querySelector(".crumb-link") != null);
    F.go("overview");
    ok("Overview shows Missing-info wizard card", /Missing Information/.test(vc().textContent));
    F.go("s3");
    ok("Section 3 renders FDI capital block (count>0 enables it)", !!F.findCapBlock("s3", "fdi10cap"));
    var disabled = document.querySelector(".block.disabled");
    ok("gated blocks marked disabled where count is 0", document.querySelectorAll(".block.disabled").length >= 1);
    F.go("kb");
    ok("KB view lists entry cards", vc().querySelectorAll(".stat").length > 10);
    ok("KB has its own Add-entry + search", vc().querySelectorAll('input[type=search]').length >= 1 && /Add entry/i.test(vc().textContent));
    ok("no duplicate 'Knowledge Base' heading in content", vc().querySelectorAll("h2").length === 0);
    // global search finds companies (not fields/sections)
    var gs = document.getElementById("globalSearch");
    ok("global search placeholder scoped to companies", /compan/i.test(gs.getAttribute("placeholder") || ""));
    gs.value = "Test Co"; gs.dispatchEvent(new Event("input", { bubbles: true }));
    ok("global search returns the company filing", /Test Co/.test((document.getElementById("searchResults") || {}).textContent || ""));
    gs.value = ""; gs.dispatchEvent(new Event("input", { bubbles: true }));
    // field-driven import review
    var wb = XLSX.utils.book_new();
    sheet(wb, "Balance Sheet", [["Balance Sheet"], ["(Amount in ₹)"], ["Particulars", "Note", "As at 31 March 2025", "As at 31 March 2024"],
      ["Equity share capital", 13, 500000000, 500000000], ["Other equity", 14, 454207031, 411007400], ["Retained earnings", null, 154207031, 111007400]]);
    sheet(wb, "Profit and Loss", [["Statement of Profit and Loss"], ["(Amount in ₹)"], ["Particulars", "Note", "2025", "2024"],
      ["Revenue from operations", 21, 806821960, 806672600], ["Total expenses", null, 749718800, 757567600], ["Profit before tax", null, 620950229, 573293000], ["Profit for the year", null, 429473358, 408542000]]);
    noThrow("field-driven import review opens", function () { F.runImport(f, wb, "t.xlsx"); });
    ok("review grouped by section", document.querySelectorAll(".imp-group").length >= 3);
    ok("auto-matched field pre-filled", [].slice.call(document.querySelectorAll(".src-combo-input")).some(function (i) { return /Equity share capital/.test(i.value); }));
    ok("calculated rows shown as calculated", [].slice.call(document.querySelectorAll(".imp-calc")).some(function (x) { return /calculated/.test(x.textContent); }));
    ok("override pickers available (searchable combobox)", document.querySelector(".src-combo .src-combo-input") != null);
    ok("no old 'assign to FLA field' unmapped dump", !/Unrecognised line items/i.test((document.getElementById("modalBody") || {}).textContent || ""));
    // full auto-fill on a complete statement: nothing demands a manual choose-line; nil fields default to 0
    ok("no field demands a manual 'choose line'", document.querySelector(".imp-status.req") == null);
    ok("nilable fields auto-default to 0 (e.g. 1.2, dividend)", [].slice.call(document.querySelectorAll(".imp-row")).some(function (r) { return /1\.2 Non-Participating/.test(r.textContent) && /0\.00/.test(r.textContent); }));
    var mc = document.getElementById("modalClose"); if (mc) mc.click();

    // P&L with no explicit 'Total expenses' row → derive it (Total Income − PBT) so 5.4 computes
    var f2 = mkFiling(F); f2.s2 = {}; var db2 = F.DB(); db2.filings = db2.filings.concat([f2]); F.openFiling(f2);
    var wb2 = XLSX.utils.book_new();
    sheet(wb2, "Profit and Loss", [["Statement of Profit and Loss"], ["(Amount in ₹)"], ["Particulars", "Note", "2025", "2024"],
      ["Revenue from operations", 19, 50000000, 48000000], ["Total income", null, 50000000, 48000000],
      ["Employee benefits expense", 21, 34000000, 33000000], ["Depreciation and amortisation expense", 5, 500000, 600000],
      ["Other expenses", null, 10000000, 9000000], ["Profit before tax", null, 5500000, 5400000], ["Profit for the year", null, 4300000, 4200000]]);
    F.runImport(f2, wb2, "noTotalExp.xlsx");
    var txt2 = (document.getElementById("modalBody") || {}).textContent || "";
    ok("derives 'Total expenses' when P&L has no total row", [].slice.call(document.querySelectorAll(".src-combo-input")).some(function (i) { return /Total Income − Profit before tax/i.test(i.value); }));
    ok("5.4 Domestic Purchase computes from derived total expenses", /5\.4 Domestic Purchase/.test(txt2) && [].slice.call(document.querySelectorAll(".imp-row")).some(function (r) { return /5\.4 Domestic Purchase/.test(r.textContent) && /44[0-9]\.|445\./.test((r.querySelector(".imp-v:not(.prev)") || {}).textContent || ""); }));
    var mc2 = document.getElementById("modalClose"); if (mc2) mc2.click();

    // nav badges reflect validation
    F.go("validate");
    ok("Validation view renders items", vc().querySelectorAll(".val-item, .card").length > 0);
    ok("JSON backup feature removed", !/JSON/i.test(vc().textContent));
  }

  /* ---------------- report panel ---------------- */
  function renderReport(results, passed, total) {
    var old = document.getElementById("flaSelfTest"); if (old) old.remove();
    var host = document.createElement("div"); host.id = "flaSelfTest";
    host.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(8,16,28,.6);display:grid;place-items:center;padding:24px;backdrop-filter:blur(2px)";
    var pass = passed === total;
    var groups = {}; results.forEach(function (r) { (groups[r.group] = groups[r.group] || []).push(r); });
    var rows = "";
    Object.keys(groups).forEach(function (g) {
      var arr = groups[g], gp = arr.filter(function (x) { return x.pass; }).length;
      rows += '<tr style="background:#f6f8fb"><td colspan="2" style="padding:8px 12px;font-weight:700">' + esc(g) + ' <span style="color:#6b7689;font-weight:500">(' + gp + "/" + arr.length + ")</span></td></tr>";
      arr.forEach(function (r) {
        rows += '<tr><td style="padding:5px 12px;width:26px">' + (r.pass ? '<span style="color:#1f9d57">&#10004;</span>' : '<span style="color:#d63a3a">&#10008;</span>') + '</td><td style="padding:5px 12px">' + esc(r.name) + (r.pass ? "" : ' <span style="color:#d63a3a;font-size:12px">— ' + esc(r.detail) + "</span>") + "</td></tr>";
      });
    });
    host.innerHTML = '<div style="background:#fff;border-radius:14px;max-width:760px;width:100%;max-height:88vh;display:flex;flex-direction:column;box-shadow:0 20px 60px rgba(0,0,0,.3);font-family:-apple-system,Segoe UI,Roboto,sans-serif">' +
      '<div style="padding:16px 20px;border-bottom:1px solid #e1e6ef;display:flex;align-items:center;gap:12px">' +
      '<div style="width:40px;height:40px;border-radius:10px;display:grid;place-items:center;font-weight:800;color:#fff;background:' + (pass ? "#1f9d57" : "#d63a3a") + '">' + (pass ? "✔" : (total - passed)) + "</div>" +
      '<div><div style="font-weight:800;font-size:17px">FLA self-test — ' + passed + "/" + total + ' passed</div><div style="color:#6b7689;font-size:13px">' + (pass ? "All checks green." : (total - passed) + " failing — see red rows.") + "</div></div>" +
      '<button id="flaSelfTestClose" style="margin-left:auto;border:none;background:#eef1f6;border-radius:8px;padding:8px 14px;font-weight:600;cursor:pointer">Close</button></div>' +
      '<div style="overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:13.5px">' + rows + "</table></div></div>";
    document.body.appendChild(host);
    document.getElementById("flaSelfTestClose").onclick = function () { host.remove(); };
    function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  }
}
window.__flaSelfTest = run;
if (/[?&]selftest=1/.test(location.search)) setTimeout(run, 400);
})();
