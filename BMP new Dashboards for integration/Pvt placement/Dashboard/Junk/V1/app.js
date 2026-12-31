/* =====================================================================
   BMP & Co, LLP — Private Placement Compliance Management System
   app.js — vanilla JS SPA. Self-contained, localStorage-backed demo.

   Compliance source: Companies Act, 2013 — Section 42 (Private Placement)
   read with Rule 14 of the Companies (Prospectus and Allotment of
   Securities) Rules, 2014, and allied provisions (Sec 62, 56, 88, 117,
   173, 179, 247) and FEMA (NDI) Rules where foreign investment applies.

   Architecture is modular: DB layer, Auth/RBAC, Audit engine, Router,
   View renderers, Modals, Export, Charts.
   ===================================================================== */
(function () {
  "use strict";

  /* =================================================================
     1. CONSTANTS — Roles, Statuses, Checklist Template (Section 42)
     ================================================================= */

  const ROLES = ["Admin", "Partner", "Manager", "Associate", "Viewer"];

  // Granular role-based access control matrix.
  const PERMS = {
    manageUsers:        ["Admin"],
    configureSystem:    ["Admin"],
    createTransaction:  ["Admin", "Partner", "Manager"],
    editTransaction:    ["Admin", "Partner", "Manager"],
    deleteTransaction:  ["Admin"],
    assignTasks:        ["Admin", "Partner", "Manager"],
    updateChecklist:    ["Admin", "Partner", "Manager", "Associate"],
    uploadDocuments:    ["Admin", "Partner", "Manager", "Associate"],
    deleteDocuments:    ["Admin", "Partner", "Manager"],
    addComment:         ["Admin", "Partner", "Manager", "Associate"],
    submitForReview:    ["Admin", "Partner", "Manager", "Associate"],
    approveItems:       ["Admin", "Partner"],
    viewReports:        ["Admin", "Partner", "Manager", "Associate", "Viewer"],
    exportData:         ["Admin", "Partner", "Manager", "Associate", "Viewer"],
    resetData:          ["Admin"],
  };

  const CL_STATUS = ["Not Started", "In Progress", "Pending Review", "Completed", "Not Applicable"];
  const TXN_STATUS = ["Open", "In Progress", "On Hold", "Completed", "Cancelled"];
  const APPROVAL_STAGES = ["Draft", "Submitted", "Reviewed", "Approved"];

  const SECURITY_TYPES = [
    "Equity Shares", "Preference Shares (CCPS)", "Compulsorily Convertible Debentures (CCD)",
    "Optionally Convertible Debentures (OCD)", "Non-Convertible Debentures (NCD)", "Warrants", "Other"
  ];

  // Logical compliance categories (sections of the checklist), in process order.
  const CATEGORIES = [
    { code: "VAL",   name: "Valuation" },
    { code: "BM1",   name: "Board Meeting — Offer Approval" },
    { code: "EGM",   name: "Shareholders' Approval (EGM)" },
    { code: "FILE",  name: "ROC Filings" },
    { code: "OFFER", name: "Offer & Subscription (PAS-4 / PAS-5)" },
    { code: "ALLOT", name: "Allotment" },
    { code: "POST",  name: "Post-Allotment & Registers" },
  ];

  /* The firm's Private Placement compliance checklist — faithfully digitised
     from BMP & Co's "Checklist of Private Placement with Timelines" workbook
     (sheet: "Issue of Shares"). Step text and the firm's own comments are
     preserved verbatim. `timeline` is the firm's relative-day notation; `offset`
     is the day-offset from the transaction Start Date used to seed the Due Date.
     All fields remain editable in-app. */
  const CHECKLIST_TEMPLATE = [
    { sno: "1", cat: "VAL", timeline: "—", role: "Partner", offset: 0,
      req: "Pass a circular resolution for appointment of Registered Valuer for issuing the Valuation Report",
      law: "Sec 247 · Rule 14",
      desc: "Appoint the Registered Valuer by circular resolution so the valuation report is in hand before the board considers the offer.",
      comment: "" },

    { sno: "", cat: "BM1", timeline: "—", role: "Associate", offset: 1,
      req: "Circulate Notice & Agenda for the Board Meeting at least 7 days prior to the Meeting",
      law: "Sec 173(3)",
      desc: "Circulate notice and agenda for the Board Meeting at least 7 days before it is held (shorter notice permissible with the prescribed safeguards).",
      comment: "" },

    { sno: "2", cat: "BM1", timeline: "—", role: "Partner", offset: 4,
      req: "Convene a Board Meeting (shorter notice) to recommend MOA/AOA alteration, take note of the valuation, approve the offer & draft PAS-4, and convene the EGM",
      law: "Sec 173/179 · SS-1",
      desc: "Convene a Board Meeting on shorter notice:\na) To consider and recommend the alteration of the Articles of Association to authorize the company to undertake the private placement of securities to members.\nb) To consider and recommend the alteration of the Memorandum of Association for increasing the authorized share capital of the company to members.\nc) To take note of the valuation report.\nd) To consider and recommend the offer and issuance of security to the investor through Private Placement to the members.\ne) To approve the draft Letter of Offer [PAS-4] in relation to the issuance of security.\nf) To fix day, date, time and venue for the Extraordinary General Meeting and to approve the notice convening the said meeting.",
      comment: "The valuation report should be dated on or before 4th May, 2026 and the relevant date of valuation should also be fixed but should be before 4th May. Based on the valuation report we will be able to determine the value of securities and the number of securities to be allotted." },

    { sno: "3", cat: "EGM", timeline: "—", role: "Associate", offset: 5,
      req: "Issue notice of EGM for issue of shares and alteration of MOA & AOA, giving 21 clear days' notice",
      law: "Sec 101/102 · SS-2",
      desc: "Issue the EGM notice for the issue of shares and alteration of the MOA & AOA with 21 clear days' notice.",
      comment: "Meeting can be convened at a shorter notice with the consent of a majority of members entitled to vote, representing not less than 95% of the shareholding." },

    { sno: "4", cat: "EGM", timeline: "x-7", role: "Partner", offset: 7,
      req: "Hold the 1st Extraordinary General Meeting and pass the Special Resolution",
      law: "Sec 42(2) · Sec 13/14/62",
      desc: "Hold the 1st Extraordinary General Meeting:\na) To consider and approve the alteration of the Articles of Association to authorize the company to undertake the private placement of securities to members.\nb) To consider and approve the alteration of the Memorandum of Association for increasing the authorized share capital of the company.\nc) Approval for the offer of security on a Private Placement basis by passing a special resolution.",
      comment: "" },

    { sno: "5", cat: "FILE", timeline: "X+3", role: "Associate", offset: 7,
      req: "File Form MGT-14, SH-7 and other e-forms for alteration of MOA & AOA",
      law: "Sec 117 · Sec 64",
      desc: "File Form MGT-14, SH-7 and the other e-forms required for the alteration of the MOA & AOA.",
      comment: "Offer letter will not be issued unless Form MGT-14 has been filed with the ROC. (Target 5th May 2026, or by 6th May 2026 in case of MCA technical difficulties.)" },

    { sno: "6", cat: "OFFER", timeline: "X+4", role: "Associate", offset: 8,
      req: "Issue the offer letter in Form PAS-4 and maintain the record of the private placement offer in Form PAS-5",
      law: "Rule 14(1) & 14(3)",
      desc: "Issue the offer letter in Form PAS-4 and maintain the record of the private placement offer letter in Form PAS-5. To be done immediately after filing of MGT-14.",
      comment: "PAS-4 will not be required if the private placement is being done for one or more existing shareholders only." },

    { sno: "7", cat: "OFFER", timeline: "X+7", role: "Manager", offset: 9,
      req: "Receive acceptance letters and application money from the shareholders",
      law: "Sec 42(4) & 42(6)",
      desc: "Receive the acceptance letters and the application money from the shareholders through banking channels (target 7th May 2026).",
      comment: "" },

    { sno: "8", cat: "ALLOT", timeline: "X+7", role: "Associate", offset: 9,
      req: "Issue notice convening the Board Meeting for allotment of shares",
      law: "Sec 173(3) · SS-1",
      desc: "Issue the notice convening the Board Meeting for allotment of shares.",
      comment: "" },

    { sno: "9", cat: "ALLOT", timeline: "X+8", role: "Partner", offset: 10,
      req: "Convene the Board Meeting for allotment of shares",
      law: "Sec 42(6) · Sec 179(3)",
      desc: "Convene the Board Meeting for allotment of shares (target 7th/8th May 2026).",
      comment: "Instead of a Board Meeting, allotment can also be done by way of a circular resolution." },

    { sno: "10", cat: "FILE", timeline: "X+9", role: "Associate", offset: 11,
      req: "File Form PAS-3 (return of allotment) within fifteen days",
      law: "Sec 42(8) · Rule 14(6)",
      desc: "File Form PAS-3, the return of allotment, within fifteen days of allotment (subject to functioning of the MCA portal).",
      comment: "" },

    { sno: "11", cat: "POST", timeline: "X+15", role: "Associate", offset: 15,
      req: "Issue Share Certificates and pay stamp duty at the rate prevailing in the relevant state",
      law: "Sec 56(4) · Indian Stamp Act",
      desc: "Issue the Share Certificates and pay stamp duty as per the rate prevailing in the relevant state. In Karnataka the stamp duty is 0.1% of the consideration + 0.005% under the Indian Stamp Act.",
      comment: "" },

    { sno: "12", cat: "POST", timeline: "X+15", role: "Associate", offset: 15,
      req: "File the statutory registers in Form MGT-1",
      law: "Sec 88 · Rule 14",
      desc: "File / update the statutory registers in Form MGT-1.",
      comment: "" },
  ];

  /* The firm's "Documents Required" matrix (sheet: "Documents Required").
     Preserved verbatim, including who prepares and who executes each set. */
  const DOCS_REQUIRED = [
    { sno: 1, doc: "For Board Meeting for appointment of Registered Valuer:\nNotice, Agenda, Attendance sheet and Minutes; Shorter notice consents, if applicable", preparedBy: "BMP and Co.", executedBy: "Company" },
    { sno: 2, doc: "MOA, AOA; SSA and SSHA, if any; Registered Valuer Valuation Report", preparedBy: "Company", executedBy: "NA" },
    { sno: 3, doc: "For Board Meeting for issue of shares:\nNotice, Agenda, Attendance sheet and Minutes; Shorter notice consents, if applicable", preparedBy: "BMP and Co.", executedBy: "Company" },
    { sno: 4, doc: "For EGM for issue of shares:\nNotice of EGM, Attendance Sheet, Minutes; Shorter notice consents, if applicable", preparedBy: "BMP and Co.", executedBy: "Company" },
    { sno: 5, doc: "For filing Form MGT-14 for passing special resolution:\n1. CTC of the EGM resolution and explanatory statement\n2. Shorter notice consents of shareholders for convening EGM, if applicable", preparedBy: "BMP and Co.", executedBy: "Company" },
    { sno: 6, doc: "Draft of Offer letter in Form PAS-4, PAS-5 and acceptance letter", preparedBy: "BMP and Co.", executedBy: "Company" },
    { sno: 7, doc: "For Board Meeting for allotment of shares:\nNotice, Agenda, Attendance sheet, Minutes", preparedBy: "BMP and Co.", executedBy: "Company" },
    { sno: 8, doc: "For filing Form PAS-3:\n1. CTC of the Board resolution for allotment of shares and list of allottees\n2. Information of debt structure of the Company on the date of allotment\n3. Form PAS-5\n4. Note: select whether the complete list of allottees is enclosed as an attachment; if not, the details must be uploaded via the MCA 'Upload Details of Security Holders' service. Do not submit details on CD at the RoC office; the eForm will not be approved until details are uploaded on the MCA21 portal.", preparedBy: "BMP and Co.", executedBy: "Company" },
    { sno: 9, doc: "Share Certificates and payment of stamp duty", preparedBy: "BMP and Co.", executedBy: "Company" },
    { sno: 10, doc: "Statutory register in Form MGT-1", preparedBy: "BMP and Co.", executedBy: "Company" },
  ];
  const DOCREQ_STATUS = ["Pending", "Drafted", "Executed", "Filed", "Not Applicable"];

  /* Master Data structure — the foundational company / issue / investor /
     valuer particulars that drive every document and compliance check.
     Modelled on BMP & Co's "Private Placement Master Sheet". */
  function emptyMaster() {
    return {
      regdOffice: "", authCapital: "", paidUpCapital: "",
      proposedIssue: "", numSecurities: "", capType: "Preference",
      pricePerShare: "", faceValue: "", premium: "", totalInvestment: "",
      investorName: "", investorAddress: "", investorEmail: "", investorPAN: "",
      bankAccount: "",
      // Company particulars used across the PAS-4
      email: "", website: "", contact: "", incorporationDate: "", business: "",
      registrar: "", auditors: "", considerationType: "cash", considerationDesc: "",
      serialNo: "", offerValidityDays: 30,
      premiumPre: "", premiumPost: "",
      officer: { name: "", designation: "", address: "", phone: "", email: "" },
      // Directors & KMPs: rows of { name, designation, address, din, occupation }
      directors: [],
      // Shareholding pattern (the "old & new" values): rows per category.
      // { cls:'Equity'|'Preference', category, preShares, prePct, postShares, postPct }
      shareholders: [],
      // Detailed shareholder/member register (Form MGT-1, Sec 88).
      members: [],
      // New allottees in THIS placement (drives List of Allottees / PAS-3).
      // { name, address, email, pan, status, cls, numSecurities, faceValue,
      //   premium, amount, pctPost, distFrom, distTo }
      allottees: [],
      // capital tables: rows of { type, shares, fv }
      capAuthorized: [{ type: "Equity", shares: "", fv: "" }, { type: "Preference", shares: "", fv: "" }],
      capPrior:      [{ type: "Equity", shares: "", fv: "" }, { type: "Preference", shares: "", fv: "" }],
      valuer: {
        name: "", ibbi: "", email: "", mobile: "", memberBody: "", membershipNo: "",
        pan: "", udinIssued: "", udin: "", method: "", reportDate: "", perShare: "", relevantDate: "",
      },
      // Actual event dates — drive the statutory date-window compliance checks.
      dates: {
        boardMeeting: "", specialResolution: "", mgt14Filed: "", offerLetter: "",
        moneyReceipt: "", allotment: "", pas3Filed: "", shareCerts: "", fcGpr: "",
      },
    };
  }

  // The Sprinto master data (dummy values, digitised from the master sheet).
  function sprintoMaster() {
    return {
      regdOffice: "4th floor, 91 SpringBoard, 175 & 176 Bannerghatta Main Road, Dollars Colony, Bangalore, Karnataka, India, 560076",
      authCapital: 2000000, paidUpCapital: 1455840,
      proposedIssue: "115 Series B CCPS", numSecurities: 115, capType: "Preference",
      pricePerShare: 366177.88, faceValue: 100, premium: 366077.88, totalInvestment: 42110456.20,
      investorName: "Catalyst Trusteeship Limited - Trustee - Blume Ventures Fund 1Y (a scheme under Blume Ventures (Opportunities) Fund IIB)",
      investorAddress: "Unit 4, Jetha Compound, Dr. Babasaheb Ambedkar Road, Opp. Nirmal Park, Byculla (E), Mumbai, 400027, Maharashtra, India",
      investorEmail: "ashish@blume.vc / karthik@blume.vc", investorPAN: "AAETB7359R",
      bankAccount: "Separate bank account with a scheduled bank to receive the private placement application money (to be provided).",
      email: "secretarial@sprinto.com", website: "https://www.sprinto.com/", contact: "+91-80-XXXXXXXX",
      incorporationDate: "2020-02-14", business: "The Company is engaged in the business of providing security and compliance automation software (SaaS), enabling organisations to obtain and maintain information-security certifications.",
      registrar: "NA (securities held in physical / as per records)", auditors: "M/s B S R & Co. LLP, Chartered Accountants",
      considerationType: "cash", considerationDesc: "",
      serialNo: "01/2024-25", offerValidityDays: 30, premiumPre: "", premiumPost: "",
      officer: { name: "Varsha Bharadwaj", designation: "Company Secretary", address: "Bangalore, Karnataka, India", phone: "+91-80-XXXXXXXX", email: "secretarial@sprinto.com" },
      directors: [
        { name: "Girish Redekar", designation: "Director", address: "Bangalore, Karnataka, India", din: "08123456", occupation: "Business" },
        { name: "Raghuveer Kancherla", designation: "Director", address: "Bangalore, Karnataka, India", din: "08234567", occupation: "Business" },
      ],
      shareholders: [
        { cls: "Equity", category: "Promoters (Individual)", preShares: 6500, prePct: 64.78, postShares: 6500, postPct: 64.78 },
        { cls: "Equity", category: "Bodies Corporate / Investors", preShares: 3534, prePct: 35.22, postShares: 3534, postPct: 35.22 },
        { cls: "Preference", category: "Existing Preference holders", preShares: 13555, prePct: 100, postShares: 13555, postPct: 99.16 },
        { cls: "Preference", category: "Catalyst Trusteeship Ltd (Blume) — new allottee", preShares: 0, prePct: 0, postShares: 115, postPct: 0.84 },
      ],
      members: [
        { folio: "EQ-001", name: "Girish Redekar", jointHolders: "", address: "Bangalore, Karnataka, India", email: "girish@sprinto.com", cinReg: "", uin: "", fatherSpouse: "", status: "Individual / Promoter", occupation: "Business", pan: "AAAAA1111A", nationality: "Indian", dateBecomingMember: "2020-02-14", cls: "Equity", sharesHeld: 6500, nominalValue: 10, certificateNo: "EQ/01", distFrom: 1, distTo: 6500, amountPaid: 65000, beneficialOwner: "", nominee: "", dateCessation: "", remarks: "" },
        { folio: "EQ-002", name: "Existing Investors (Bodies Corporate)", jointHolders: "", address: "—", email: "", cinReg: "", uin: "", fatherSpouse: "", status: "Body Corporate", occupation: "—", pan: "AAACS0000C", nationality: "Indian", dateBecomingMember: "2021-06-01", cls: "Equity", sharesHeld: 3534, nominalValue: 10, certificateNo: "EQ/02", distFrom: 6501, distTo: 10034, amountPaid: 35340, beneficialOwner: "", nominee: "", dateCessation: "", remarks: "" },
        { folio: "PF-001", name: "Existing Preference holders", jointHolders: "", address: "—", email: "", cinReg: "", uin: "", fatherSpouse: "", status: "Body Corporate", occupation: "—", pan: "AAACP0000P", nationality: "Indian", dateBecomingMember: "2022-03-15", cls: "Preference", sharesHeld: 13555, nominalValue: 100, certificateNo: "PF/01", distFrom: 1, distTo: 13555, amountPaid: 1355500, beneficialOwner: "", nominee: "", dateCessation: "", remarks: "" },
        { folio: "PF-002", name: "Catalyst Trusteeship Limited - Blume Ventures Fund 1Y", jointHolders: "", address: "Unit 4, Jetha Compound, Byculla (E), Mumbai, 400027, Maharashtra, India", email: "ashish@blume.vc", cinReg: "", uin: "", fatherSpouse: "", status: "Body Corporate (FVCI)", occupation: "—", pan: "AAETB7359R", nationality: "Indian", dateBecomingMember: "2024-04-15", cls: "Preference", sharesHeld: 115, nominalValue: 100, certificateNo: "PF/02", distFrom: 13556, distTo: 13670, amountPaid: 11500, beneficialOwner: "", nominee: "", dateCessation: "", remarks: "New allottee — Series B CCPS (this private placement)" },
      ],
      allottees: [
        { name: "Catalyst Trusteeship Limited - Trustee - Blume Ventures Fund 1Y (a scheme under Blume Ventures (Opportunities) Fund IIB)", address: "Unit 4, Jetha Compound, Dr. Babasaheb Ambedkar Road, Opp. Nirmal Park, Byculla (E), Mumbai, 400027, Maharashtra, India", email: "ashish@blume.vc / karthik@blume.vc", pan: "AAETB7359R", status: "Body Corporate", cls: "Preference", numSecurities: 115, faceValue: 100, premium: 366077.88, amount: 42110456.20, pctPost: 0.84, distFrom: 13556, distTo: 13670 },
      ],
      capAuthorized: [{ type: "Equity", shares: 15000, fv: 10 }, { type: "Preference", shares: 18500, fv: 100 }],
      capPrior:      [{ type: "Equity", shares: 10034, fv: 10 }, { type: "Preference", shares: 13555, fv: 100 }],
      valuer: {
        name: "Sundae Capital Advisors Private Limited", ibbi: "IBBI/RV-E/03/2021/136",
        email: "", mobile: "", memberBody: "No", membershipNo: "NA", pan: "AAXCS5517J",
        udinIssued: "No", udin: "NA", method: "Discounted Cash Flow Method",
        reportDate: "2024-03-27", perShare: 329559.30, relevantDate: "2024-01-31",
      },
      // Actual event dates for this closed matter — all within statutory limits.
      dates: {
        boardMeeting: "2024-03-28", specialResolution: "2024-04-02", mgt14Filed: "2024-04-05",
        offerLetter: "2024-04-06", moneyReceipt: "2024-04-10", allotment: "2024-04-15",
        pas3Filed: "2024-04-20", shareCerts: "2024-05-10", fcGpr: "",
      },
    };
  }

  /* =================================================================
     2. UTILITIES
     ================================================================= */

  const $  = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  let SEQ = Date.parse("2026-01-01"); // deterministic-ish id seed (no Date.now in some envs ok here)
  const uid = (p) => `${p}_${(SEQ++).toString(36)}${Math.floor(performance.now() % 1000)}`;
  const nowISO = () => new Date().toISOString();

  function fmtDate(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (isNaN(d)) return "—";
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  }
  function fmtDateTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (isNaN(d)) return "—";
    return d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  function addDays(iso, days) {
    const d = new Date(iso); d.setDate(d.getDate() + days); return d.toISOString().slice(0, 10);
  }
  function daysUntil(iso) {
    if (!iso) return null;
    const d = new Date(iso); d.setHours(0,0,0,0);
    const t = new Date(); t.setHours(0,0,0,0);
    return Math.round((d - t) / 86400000);
  }
  function fmtMoney(n) {
    if (n == null || n === "") return "—";
    const v = Number(n);
    if (isNaN(v)) return esc(n);
    return "₹ " + v.toLocaleString("en-IN");
  }
  function initials(name) {
    return String(name || "?").split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase();
  }
  function toast(msg, type = "info") {
    const host = $("#toastHost");
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    host.appendChild(el);
    setTimeout(() => { el.style.opacity = "0"; el.style.transform = "translateY(8px)"; }, 2600);
    setTimeout(() => el.remove(), 3000);
  }

  /* =================================================================
     3. DB LAYER — localStorage persistence
     ================================================================= */

  const KEY = "bmp_ppcms_v7";
  let DB = null;

  function load() {
    try { DB = JSON.parse(localStorage.getItem(KEY)); } catch (e) { DB = null; }
    if (!DB) { DB = seed(); save(); }
  }
  function save() { localStorage.setItem(KEY, JSON.stringify(DB)); }

  function seed() {
    const users = [
      { id: "u_admin", name: "Varsha Bharadwaj", email: "varsha@bmpandco.com", role: "Admin", password: "admin123", active: true },
      { id: "u_partner", name: "CA Rohan Mehta", email: "partner@bmpandco.com", role: "Partner", password: "partner123", active: true },
      { id: "u_manager", name: "Priya Nair", email: "manager@bmpandco.com", role: "Manager", password: "manager123", active: true },
      { id: "u_assoc", name: "Aditya Rao", email: "associate@bmpandco.com", role: "Associate", password: "assoc123", active: true },
      { id: "u_view", name: "Guest Reviewer", email: "viewer@bmpandco.com", role: "Viewer", password: "viewer123", active: true },
    ];

    const db = {
      users,
      transactions: [],
      checklist: [],   // checklist item instances
      docreqs: [],     // per-transaction "Documents Required" register
      documents: [],
      comments: [],
      approvals: [],
      audit: [],
      notifications: [],
      session: null,
      seededAt: nowISO(),
    };

    // Showcase matter — Sprinto, fully populated from the master data sheet.
    const tS = makeTxn(db, {
      client: "Sprinto Technology Private Limited", company: "Sprinto Technology Private Limited",
      cin: "U72900KA2020PTC135500", securityType: "Preference Shares (CCPS)",
      investors: 1, amount: 42110456, partnerId: "u_partner", memberId: "u_manager",
      start: "2024-03-28", status: "Completed",
      master: sprintoMaster(),
    }, "u_partner");
    // Sprinto is a closed matter — mark every step complete and documents filed.
    db.checklist.filter(c => c.txnId === tS.id).forEach((it, i) => {
      it.status = "Completed";
      it.approvalStage = "Approved";
      it.due = addDays(tS.start, CHECKLIST_TEMPLATE[i].offset);
    });
    db.docreqs.filter(d => d.txnId === tS.id).forEach(d => { d.status = (String(d.sno) === "2") ? "Executed" : "Filed"; });

    // Two further sample transactions with realistic progress relative to today.
    // t1 is a well-advanced matter; t2 has just kicked off.
    const t1 = makeTxn(db, {
      client: "Lightrock India Advisors", company: "Lightrock Capital Services Pvt Ltd",
      cin: "U67190KA2019PTC123456", securityType: "Compulsorily Convertible Debentures (CCD)",
      investors: 3, amount: 250000000, partnerId: "u_partner", memberId: "u_assoc",
      start: "2026-05-08", status: "In Progress",
    }, "u_partner");

    const t2 = makeTxn(db, {
      client: "Oneplus Technology Group", company: "Oneplus Technology (India) Pvt Ltd",
      cin: "U72900KA2018PTC654321", securityType: "Equity Shares",
      investors: 8, amount: 120000000, partnerId: "u_partner", memberId: "u_manager",
      start: "2026-06-12", status: "Open",
    }, "u_manager");

    // Advance t1: valuation, board meeting, EGM and MGT-14 done; offer stage live.
    const t1items = db.checklist.filter(c => c.txnId === t1.id);
    t1items.forEach((it, i) => {
      if (i < 6) it.status = "Completed";       // valuer → board meeting → EGM notice → EGM → MGT-14
      else if (i === 6) it.status = "Pending Review"; // PAS-4 issued, under review
      else if (i === 7) it.status = "In Progress";    // acceptance & money
    });
    t1items.slice(0, 5).forEach(it => it.approvalStage = "Approved");
    if (t1items[6]) t1items[6].approvalStage = "Submitted";
    if (t1items[7]) t1items[7].risk = "Subscription money from one investor still awaited; monitor allotment timeline.";
    // Mark the corresponding documents-required rows as progressed for t1.
    const t1dr = db.docreqs.filter(d => d.txnId === t1.id);
    ["1","2","3","4","5"].forEach(s => { const d = t1dr.find(x => String(x.sno) === s); if (d) d.status = "Filed"; });
    const d6 = t1dr.find(x => String(x.sno) === "6"); if (d6) d6.status = "Executed";

    // t2: kick-off — valuation done, board meeting in progress.
    const t2items = db.checklist.filter(c => c.txnId === t2.id);
    if (t2items[0]) t2items[0].status = "Completed";
    if (t2items[1]) t2items[1].status = "In Progress";
    const t2dr = db.docreqs.find(d => d.txnId === t2.id && String(d.sno) === "1");
    if (t2dr) t2dr.status = "Drafted";

    return db;
  }

  // Create a transaction + instantiate its checklist (used by seed and the UI).
  function makeTxn(db, p, actorId) {
    const seqNo = db.transactions.length + 1;
    const txn = {
      id: uid("txn"),
      txnRef: "PP-2026-" + String(seqNo).padStart(3, "0"),
      client: p.client, company: p.company, cin: p.cin || "",
      securityType: p.securityType, investors: p.investors || 0, amount: p.amount || 0,
      partnerId: p.partnerId || "", memberId: p.memberId || "",
      start: p.start, due: p.due || addDays(p.start, 80),
      status: p.status || "Open",
      master: p.master || emptyMaster(),
      createdAt: nowISO(), createdBy: actorId || (db.session && db.session.userId) || "u_admin",
    };
    db.transactions.push(txn);
    CHECKLIST_TEMPLATE.forEach((tpl, idx) => {
      db.checklist.push({
        id: uid("cl"),
        txnId: txn.id,
        clId: `${txn.txnRef}-${String(idx + 1).padStart(2, "0")}`,
        sno: tpl.sno, cat: tpl.cat, req: tpl.req, desc: tpl.desc,
        comment: tpl.comment || "", timeline: tpl.timeline || "—", law: tpl.law,
        responsibleId: roleToUser(db, tpl.role),
        due: addDays(txn.start, tpl.offset),
        status: "Not Started",
        remarks: "", notes: "", risk: "",
        approvalStage: "Draft",
        updatedAt: nowISO(),
      });
    });
    // Instantiate the firm's "Documents Required" register for this matter.
    DOCS_REQUIRED.forEach(dr => {
      db.docreqs.push({
        id: uid("dr"), txnId: txn.id, sno: dr.sno, doc: dr.doc,
        preparedBy: dr.preparedBy, executedBy: dr.executedBy,
        status: "Pending", updatedAt: nowISO(),
      });
    });
    return txn;
  }
  function roleToUser(db, role) {
    const u = db.users.find(u => u.role === role && u.active);
    return u ? u.id : (db.users[0] && db.users[0].id) || "";
  }

  /* =================================================================
     4. AUTH + RBAC
     ================================================================= */

  function currentUser() {
    if (!DB.session) return null;
    return DB.users.find(u => u.id === DB.session.userId) || null;
  }
  function can(action) {
    const u = currentUser();
    if (!u) return false;
    const allowed = PERMS[action];
    return !!allowed && allowed.includes(u.role);
  }
  function login(email, password) {
    const u = DB.users.find(u => u.email.toLowerCase() === String(email).toLowerCase().trim());
    if (!u || u.password !== password) return { ok: false, msg: "Invalid email or password." };
    if (!u.active) return { ok: false, msg: "This account is disabled. Contact an administrator." };
    DB.session = { userId: u.id, sid: uid("sess"), loginAt: nowISO() };
    save();
    audit("User signed in", { ref: "—", entity: "Session" });
    return { ok: true };
  }
  function logout() {
    audit("User signed out", { entity: "Session" });
    DB.session = null; save();
  }
  function userName(id) { const u = DB.users.find(u => u.id === id); return u ? u.name : "—"; }
  function userRole(id) { const u = DB.users.find(u => u.id === id); return u ? u.role : "—"; }

  /* =================================================================
     5. AUDIT ENGINE  (critical, immutable-style append log)
     ================================================================= */

  function audit(action, opts = {}) {
    const u = currentUser();
    DB.audit.push({
      id: uid("aud"),
      ts: nowISO(),
      userId: u ? u.id : null,
      userName: u ? u.name : "System",
      userRole: u ? u.role : "System",
      action,
      entity: opts.entity || "",
      ref: opts.ref || "",            // transaction reference
      oldValue: opts.oldValue != null ? String(opts.oldValue) : "",
      newValue: opts.newValue != null ? String(opts.newValue) : "",
      sid: DB.session ? DB.session.sid : "—",  // session identifier (stands in for IP/session)
    });
    // keep audit append-only; never mutate existing rows
    save();
  }

  function notify(text, level, ref) {
    DB.notifications.unshift({ id: uid("ntf"), ts: nowISO(), text, level: level || "info", ref: ref || "", read: false });
  }

  /* =================================================================
     6. DERIVED DATA & NOTIFICATIONS
     ================================================================= */

  function txnChecklist(txnId) { return DB.checklist.filter(c => c.txnId === txnId); }

  function txnProgress(txnId) {
    const items = txnChecklist(txnId).filter(c => c.status !== "Not Applicable");
    if (!items.length) return 0;
    const done = items.filter(c => c.status === "Completed").length;
    return Math.round((done / items.length) * 100);
  }
  function isOverdue(item) {
    if (item.status === "Completed" || item.status === "Not Applicable") return false;
    const d = daysUntil(item.due);
    return d != null && d < 0;
  }
  function countdownEvents() {
    // Returns checklist items grouped by urgency for the notification center.
    const buckets = { overdue: [], today: [], d3: [], d7: [] };
    DB.checklist.forEach(it => {
      if (it.status === "Completed" || it.status === "Not Applicable") return;
      const d = daysUntil(it.due);
      if (d == null) return;
      if (d < 0) buckets.overdue.push(it);
      else if (d === 0) buckets.today.push(it);
      else if (d <= 3) buckets.d3.push(it);
      else if (d <= 7) buckets.d7.push(it);
    });
    return buckets;
  }

  /* =================================================================
     6b. MASTER DATA — derivations, token dictionary, document drafting
     ================================================================= */

  function num(v) { const n = Number(v); return isNaN(n) ? 0 : n; }

  // Derived capital position (post private placement = prior + proposed issue).
  function capitalPosition(m) {
    const rows = (m.capPrior || []).map(r => ({ type: r.type, shares: num(r.shares), fv: num(r.fv) }));
    const target = rows.find(r => r.type.toLowerCase().startsWith((m.capType || "Preference").toLowerCase().slice(0, 4)));
    const add = num(m.numSecurities);
    const post = rows.map(r => ({ ...r, shares: r === target ? r.shares + add : r.shares }));
    const sum = (arr) => arr.reduce((s, r) => s + r.shares * r.fv, 0);
    const sumShares = (arr) => arr.reduce((s, r) => s + r.shares, 0);
    return {
      prior: rows, post,
      priorAmt: sum(rows), postAmt: sum(post),
      priorShares: sumShares(rows), postShares: sumShares(post),
      authShares: sumShares((m.capAuthorized || []).map(r => ({ shares: num(r.shares), fv: num(r.fv) }))),
      authAmt: (m.capAuthorized || []).reduce((s, r) => s + num(r.shares) * num(r.fv), 0),
    };
  }

  function stepDue(t, sno) { const it = txnChecklist(t.id).find(c => String(c.sno) === sno); return it ? it.due : ""; }
  // Insert plain text at the caret inside a contenteditable element.
  function insertAtCursor(el, text) {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && el.contains(sel.anchorNode)) {
      const r = sel.getRangeAt(0); r.deleteContents();
      const node = document.createTextNode(text); r.insertNode(node);
      r.setStartAfter(node); r.collapse(true); sel.removeAllRanges(); sel.addRange(r);
    } else { el.innerHTML += " " + esc(text); }
  }

  // Very small integer-to-words helper for amounts (Indian style, approximate).
  function inWords(n) {
    n = Math.round(num(n)); if (!n) return "Zero";
    const a = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
    const b = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
    const two = (x) => x < 20 ? a[x] : b[Math.floor(x / 10)] + (x % 10 ? " " + a[x % 10] : "");
    const three = (x) => (x >= 100 ? a[Math.floor(x / 100)] + " Hundred" + (x % 100 ? " " + two(x % 100) : "") : two(x));
    let out = "", crore = Math.floor(n / 10000000); n %= 10000000;
    let lakh = Math.floor(n / 100000); n %= 100000;
    let thou = Math.floor(n / 1000); n %= 1000;
    if (crore) out += three(crore) + " Crore ";
    if (lakh) out += two(lakh) + " Lakh ";
    if (thou) out += two(thou) + " Thousand ";
    if (n) out += three(n);
    return out.trim();
  }

  // Formatted master values for direct interpolation into documents.
  // Missing values render as a fill-in blank so the draft still reads naturally.
  function masterValues(t) {
    const m = t.master || emptyMaster(); const v = m.valuer || {}; const cap = capitalPosition(m); const D = m.dates || {};
    const B = "__________";
    const txt = (x) => (x != null && String(x).trim() !== "") ? esc(x) : B;
    const money = (x) => (x != null && String(x).trim() !== "") ? fmtMoney(x) : B;
    const date = (x) => x ? fmtDate(x) : B;
    const o = m.officer || {};
    return {
      company: txt(t.company), cin: txt(t.cin), regd: txt(m.regdOffice),
      email: txt(m.email), website: txt(m.website), contact: txt(m.contact),
      incorp: date(m.incorporationDate), business: txt(m.business),
      registrar: txt(m.registrar), auditors: txt(m.auditors),
      serialNo: txt(m.serialNo), validity: m.offerValidityDays || 30,
      consType: m.considerationType || "cash", consDesc: txt(m.considerationDesc),
      premPre: money(m.premiumPre), premPost: money(m.premiumPost),
      officer: { name: txt(o.name), designation: txt(o.designation), address: txt(o.address), phone: txt(o.phone), email: txt(o.email) },
      authCap: money(m.authCapital), paidCap: money(m.paidUpCapital), paidCapPost: fmtMoney(cap.postAmt),
      issue: txt(m.proposedIssue), secType: txt(t.securityType), capClass: txt(m.capType),
      num: txt(m.numSecurities), numWords: m.numSecurities ? inWords(m.numSecurities) : B,
      price: money(m.pricePerShare), fv: money(m.faceValue), prem: money(m.premium),
      total: money(m.totalInvestment), totalWords: m.totalInvestment ? inWords(m.totalInvestment) + " Rupees" : B,
      invName: txt(m.investorName), invAddr: txt(m.investorAddress), invEmail: txt(m.investorEmail), invPAN: txt(m.investorPAN),
      bank: txt(m.bankAccount), partner: txt(userName(t.partnerId)),
      vName: txt(v.name), vIbbi: txt(v.ibbi), vPan: txt(v.pan), vMethod: txt(v.method), vMember: txt(v.membershipNo),
      vPer: money(v.perShare), vReport: date(v.reportDate), vRelevant: txt(v.relevantDate),
      dBoard: date(D.boardMeeting), dEGM: date(D.specialResolution), dAllot: date(D.allotment),
      today: fmtDate(nowISO()), cap, directors: m.directors || [], shareholders: m.shareholders || [], B,
    };
  }

  // ----- Document generators: each returns a complete, finished document. -----
  // Comprehensive statutory PAS-4 (Sec 42 r/w Sec 62 and Rule 14(3)).
  function genPAS4(t) {
    const d = masterValues(t);
    const isCash = (d.consType || "cash") === "cash";
    const consNote = isCash ? "" : ` for consideration other than cash${d.consDesc !== d.B ? " (" + d.consDesc + ")" : ""}`;
    const dirRows = d.directors.length
      ? d.directors.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.name || "")}${x.designation ? " — " + esc(x.designation) : ""}</td><td>${esc(x.address || "")}</td><td>${esc(x.din || "")}</td><td>${esc(x.occupation || "")}</td></tr>`).join("")
      : `<tr><td>1</td><td>__________</td><td>__________</td><td>______</td><td>______</td></tr>`;
    // shareholding pattern grouped by class
    const shByClass = (cls) => {
      const rows = d.shareholders.filter(s => (s.cls || "Equity") === cls);
      if (!rows.length) return `<tr><td>__________</td><td>______</td><td>____%</td><td>______</td><td>____%</td></tr>`;
      const tot = rows.reduce((a, r) => ({ pre: a.pre + num(r.preShares), post: a.post + num(r.postShares) }), { pre: 0, post: 0 });
      return rows.map(r => `<tr><td>${esc(r.category || "")}</td><td>${num(r.preShares).toLocaleString("en-IN")}</td><td>${r.prePct !== "" && r.prePct != null ? esc(r.prePct) + "%" : "—"}</td><td>${num(r.postShares).toLocaleString("en-IN")}</td><td>${r.postPct !== "" && r.postPct != null ? esc(r.postPct) + "%" : "—"}</td></tr>`).join("")
        + `<tr><td><b>Grand Total</b></td><td><b>${tot.pre.toLocaleString("en-IN")}</b></td><td></td><td><b>${tot.post.toLocaleString("en-IN")}</b></td><td></td></tr>`;
    };
    const capStruct = (m => {
      const auth = (m.capAuthorized || []).map(r => `<tr><td>${esc(r.type)} — ${num(r.shares).toLocaleString("en-IN")} shares of ${fmtMoney(r.fv)} each</td><td>${fmtMoney(num(r.shares) * num(r.fv))}</td></tr>`).join("");
      const prior = (m.capPrior || []).map(r => `<tr><td>${esc(r.type)} — ${num(r.shares).toLocaleString("en-IN")} shares of ${fmtMoney(r.fv)} each</td><td>${fmtMoney(num(r.shares) * num(r.fv))}</td></tr>`).join("");
      return { auth, prior };
    })(t.master || emptyMaster());

    return `<p style="text-align:center"><b>${d.company}</b><br>CIN: ${d.cin}<br>Registered Office: ${d.regd}</p>
<h2 style="text-align:center;margin-bottom:0">FORM PAS-4</h2>
<p style="text-align:center;margin-top:2px"><b>PRIVATE PLACEMENT OFFER CUM APPLICATION LETTER</b><br>
Dated ${d.today} &nbsp;·&nbsp; <i>Private &amp; Confidential</i> &nbsp;·&nbsp; Serial No. ${d.serialNo}</p>
<p>To,<br><b>${d.invName}</b><br>${d.invAddr}</p>
<p>Dear Sir/Madam,</p>
<p>We are happy to inform you that the Board of Directors and the Members of <b>${d.company}</b> (the “Company”), at the Board
Meeting and the Extraordinary General Meeting held on ${d.dBoard} and ${d.dEGM} respectively, have approved (in the case of the
Members, by way of a special resolution) the offer to you, on a private placement basis, of <b>${d.num} (${d.numWords}) ${d.secType}</b>
having a face value of ${d.fv} each at an issue price of ${d.price} per security (including a premium of ${d.prem})${consNote},
aggregating to ${d.total} (${d.totalWords} only).</p>

<h3>PART A — GENERAL INFORMATION</h3>
<table>
<tr><td>Name of the Company</td><td>${d.company}</td></tr>
<tr><td>Registered Office</td><td>${d.regd}</td></tr>
<tr><td>Email / Website</td><td>${d.email} / ${d.website}</td></tr>
<tr><td>CIN</td><td>${d.cin}</td></tr>
<tr><td>Contact No.</td><td>${d.contact}</td></tr>
<tr><td>Date of incorporation</td><td>${d.incorp}</td></tr>
<tr><td>Business carried on by the Company</td><td>${d.business}</td></tr>
<tr><td>Registrar of the Issue</td><td>${d.registrar}</td></tr>
<tr><td>Statutory Auditors</td><td>${d.auditors}</td></tr>
<tr><td>Default in annual filing</td><td>No</td></tr>
</table>
<p><b>Directors and Key Managerial Personnel</b></p>
<table><tr><th>Sl.</th><th>Name</th><th>Address</th><th>DIN</th><th>Occupation</th></tr>${dirRows}</table>
<p><b>Compliance / Nodal Officer:</b> ${d.officer.name}, ${d.officer.designation}, ${d.officer.address}; Phone ${d.officer.phone}; Email ${d.officer.email}.</p>

<h3>PARTICULARS OF THE OFFER</h3>
<table>
<tr><td>Date of passing of Board resolution</td><td>${d.dBoard}</td></tr>
<tr><td>Date of passing of special resolution authorising the offer</td><td>${d.dEGM}</td></tr>
<tr><td>Kind / class of security and total number</td><td>${d.secType} (${d.capClass}); ${d.num} (${d.numWords})</td></tr>
<tr><td>Price (incl. premium) and justification</td><td>${d.price} per security (premium ${d.prem}). Determined per the valuation report of ${d.vName} (IBBI Reg. ${d.vIbbi}) dated ${d.vReport} by the ${d.vMethod}.</td></tr>
<tr><td>Name &amp; address of valuer / basis</td><td>${d.vName}; Membership/Reg. No. ${d.vIbbi}; value per security ${d.vPer}</td></tr>
<tr><td>Relevant date for pricing</td><td>${d.vRelevant}</td></tr>
<tr><td>Class of persons to whom allotment is proposed</td><td>${d.invName}</td></tr>
<tr><td>Intention of promoters/directors/KMP to subscribe</td><td>None of the promoters, directors or key managerial personnel intend to subscribe to the Offer.</td></tr>
<tr><td>Time within which allotment shall be completed</td><td>60 (sixty) days from the date of receipt of the application money${d.dAllot !== d.B ? " (tentatively " + d.dAllot + ")" : ""}.</td></tr>
<tr><td>Proposed allottee and % of post-placement capital</td><td>${d.invName} — ${d.num} ${d.secType}</td></tr>
<tr><td>Change in control, if any</td><td>N.A.</td></tr>
<tr><td>Allotments already made during the year</td><td>No allotment has been made on a private placement basis during the financial year.</td></tr>
<tr><td>Amount the Company intends to raise</td><td>${isCash ? d.total : "Not applicable — the issue is for consideration other than cash."}</td></tr>
<tr><td>Time schedule for which the Offer Letter is valid</td><td>${d.validity} (thirty) days from the date of issuance, or as decided by the management.</td></tr>
<tr><td>Purpose / objects of the Offer</td><td>To raise capital for the business operations of the Company.</td></tr>
<tr><td>Bank account for application money</td><td>${d.bank}</td></tr>
</table>

<h3>DISCLOSURES — INTEREST OF DIRECTORS, LITIGATION ETC.</h3>
<table>
<tr><td>Material interest of directors/promoters/KMP in the Offer</td><td>None.</td></tr>
<tr><td>Litigation against any promoter in the last 3 years</td><td>None.</td></tr>
<tr><td>Auditor reservations/qualifications in the last 5 years</td><td>Nil.</td></tr>
<tr><td>Inquiries / inspections / investigations in the last 3 years</td><td>Nil.</td></tr>
<tr><td>Material frauds against the Company in the last 3 years</td><td>Nil.</td></tr>
</table>

<h3>FINANCIAL POSITION — CAPITAL STRUCTURE</h3>
<table><tr><th colspan="2">Authorised share capital</th></tr>${capStruct.auth}
<tr><td><b>Total authorised</b></td><td><b>${fmtMoney(d.cap.authAmt)}</b></td></tr></table>
<table><tr><th colspan="2">Issued, subscribed &amp; paid-up capital (before the Offer)</th></tr>${capStruct.prior}
<tr><td><b>Total (pre-Offer)</b></td><td><b>${fmtMoney(d.cap.priorAmt)}</b></td></tr></table>
<table><tr><th>Size of the present Offer</th><th>Amount</th></tr>
<tr><td>${d.num} ${d.secType} of face value ${d.fv} each</td><td>${fmtMoney(d.cap.postAmt - d.cap.priorAmt)}</td></tr>
<tr><td><b>Paid-up capital after the Offer</b></td><td><b>${d.paidCapPost}</b></td></tr>
<tr><td>Securities Premium Account — before / after the Offer</td><td>${d.premPre} / ${d.premPost}</td></tr></table>

<h3>ANNEXURE I — PRE-ISSUE &amp; POST-ISSUE SHAREHOLDING PATTERN</h3>
<p><b>Equity Shares</b></p>
<table><tr><th>Category</th><th>Pre-Issue (No.)</th><th>Pre %</th><th>Post-Issue (No.)</th><th>Post %</th></tr>${shByClass("Equity")}</table>
<p><b>Preference Shares</b></p>
<table><tr><th>Category</th><th>Pre-Issue (No.)</th><th>Pre %</th><th>Post-Issue (No.)</th><th>Post %</th></tr>${shByClass("Preference")}</table>

<h3>PART B — APPLICANT DETAILS</h3>
<table>
<tr><td>Name of applicant</td><td>${d.invName}</td></tr>
<tr><td>Complete address</td><td>${d.invAddr}</td></tr>
<tr><td>Email ID</td><td>${d.invEmail}</td></tr>
<tr><td>PAN</td><td>${d.invPAN}</td></tr>
<tr><td>No. of securities applied for</td><td>${d.num}</td></tr>
<tr><td>FEMA (Non-Debt Instruments) Rules, 2019</td><td>Tick whichever applicable — prior government approval □ not required &nbsp; □ required and obtained.</td></tr>
</table>

<h3>DECLARATION</h3>
<p>The Directors of the Company hereby declare that (a) the Company has complied with the provisions of the Act and the rules
made thereunder; (b) compliance with the Act and the rules does not imply that repayment is guaranteed by the Central
Government; and (c) the monies received under the offer shall be used only for the purposes and objects indicated in this
Offer Letter. I, the undersigned, am authorised by the Board of Directors vide resolution dated ${d.dBoard} to sign this form
and declare that all the requirements of the Companies Act, 2013 and the rules made thereunder have been complied with, and
that whatever is stated herein is true, correct and complete.</p>
<p>For and on behalf of <b>${d.company}</b><br><br>____________________<br>${d.directors[0] ? esc(d.directors[0].name) + " — " + esc(d.directors[0].designation || "Director") + " (DIN: " + esc(d.directors[0].din || "______") + ")" : "Director (DIN: ______)"}</p>
<p style="font-size:11px;color:#555"><b>Attachments:</b> Annexure I — Shareholding pattern; Annexure II — Related party transactions; Copy of Board resolution; Copy of shareholders' resolution; Copy of valuation report.<br>
Prepared with secretarial assistance of ${d.partner}, BMP &amp; Co, LLP.</p>`;
  }

  function genBoardOffer(t) {
    const d = masterValues(t);
    return `<h3 style="text-align:center">${d.company}</h3>
<p style="text-align:center">CIN: ${d.cin} · Registered Office: ${d.regd}</p>
<p style="text-align:center"><b>EXTRACT OF THE RESOLUTION PASSED AT THE MEETING OF THE BOARD OF DIRECTORS HELD ON ${d.dBoard}</b></p>
<p><b>OFFER OF SECURITIES ON A PRIVATE PLACEMENT BASIS</b></p>
<p>"<b>RESOLVED THAT</b> pursuant to the provisions of Section 42 and Section 62(1)(c) of the Companies Act, 2013 read with
Rule 14 of the Companies (Prospectus and Allotment of Securities) Rules, 2014, and subject to the approval of the members,
the consent of the Board be and is hereby accorded to offer, issue and allot <b>${d.num} (${d.numWords}) ${d.issue}</b> of face
value ${d.fv} each at a price of ${d.price} per security (including a premium of ${d.prem}), aggregating to ${d.total}, on a
private placement basis to the identified investor <b>${d.invName}</b>.</p>
<p>"<b>RESOLVED FURTHER THAT</b> the valuation report issued by ${d.vName} (IBBI Reg. ${d.vIbbi}) dated ${d.vReport} determining
the value per security at ${d.vPer} by the ${d.vMethod} be and is hereby taken on record, and that the draft Private Placement
Offer cum Application Letter in Form PAS-4 be and is hereby approved.</p>
<p>"<b>RESOLVED FURTHER THAT</b> a separate bank account be opened with a scheduled bank for the receipt of the application
money, and that an Extraordinary General Meeting of the members be convened to seek approval by way of a special resolution."</p>
<p>Certified to be true.<br><br>For ${d.company}<br><br>____________________<br>Director (DIN: ______)</p>`;
  }

  function genEGMNotice(t) {
    const d = masterValues(t);
    return `<h3 style="text-align:center">${d.company}</h3>
<p style="text-align:center">CIN: ${d.cin} · Registered Office: ${d.regd}</p>
<p style="text-align:center"><b>NOTICE OF EXTRAORDINARY GENERAL MEETING</b></p>
<p>Notice is hereby given that an Extraordinary General Meeting of the members of ${d.company} will be held on ${d.dEGM} to
transact the following business:</p>
<p><b>SPECIAL BUSINESS</b></p>
<p><b>Item 1 — Offer of securities on a private placement basis (Special Resolution):</b></p>
<p>"<b>RESOLVED THAT</b> pursuant to Section 42 and 62(1)(c) of the Companies Act, 2013 read with Rule 14 of the Companies
(Prospectus and Allotment of Securities) Rules, 2014, the consent of the members be and is hereby accorded to the Board to
offer, issue and allot <b>${d.num} ${d.issue}</b> of face value ${d.fv} each at ${d.price} per security (premium ${d.prem}),
aggregating to ${d.total}, on a private placement basis to ${d.invName}."</p>
<h4>EXPLANATORY STATEMENT (Pursuant to Section 102 of the Companies Act, 2013)</h4>
<table><tr><th>Particulars</th><th>Details</th></tr>
<tr><td>Particulars of the offer / date of board approval</td><td>${d.num} ${d.issue}; approved by the Board on ${d.dBoard}</td></tr>
<tr><td>Kind of security / price</td><td>${d.secType}; ${d.price} per security (face value ${d.fv}, premium ${d.prem})</td></tr>
<tr><td>Basis / justification of price</td><td>Valuation report of ${d.vName} (IBBI Reg. ${d.vIbbi}) dated ${d.vReport}; ${d.vPer} per security by the ${d.vMethod} (relevant date ${d.vRelevant})</td></tr>
<tr><td>Amount to be raised</td><td>${d.total} (${d.totalWords})</td></tr>
<tr><td>Name of the proposed allottee</td><td>${d.invName} (PAN ${d.invPAN})</td></tr>
<tr><td>Change in control, if any</td><td>There will be no change in control pursuant to this offer.</td></tr>
</table>
<p>By order of the Board, for ${d.company}<br><br>____________________<br>Director (DIN: ______)</p>`;
  }

  function genBoardAllotment(t) {
    const d = masterValues(t);
    return `<h3 style="text-align:center">${d.company}</h3>
<p style="text-align:center"><b>EXTRACT OF THE RESOLUTION PASSED AT THE MEETING OF THE BOARD OF DIRECTORS HELD ON ${d.dAllot}</b></p>
<p><b>ALLOTMENT OF SECURITIES ON A PRIVATE PLACEMENT BASIS</b></p>
<p>"<b>RESOLVED THAT</b> pursuant to Section 42 of the Companies Act, 2013 read with Rule 14, and the special resolution of the
members passed on ${d.dEGM}, and the application money having been received in the separate bank account, the Board hereby
allots <b>${d.num} (${d.numWords}) ${d.issue}</b> of face value ${d.fv} each at ${d.price} per security (premium ${d.prem}),
aggregating to ${d.total}, to <b>${d.invName}</b> (PAN ${d.invPAN}).</p>
<p>"<b>RESOLVED FURTHER THAT</b> the return of allotment in Form PAS-3 be filed with the Registrar of Companies within fifteen
days of this allotment, and that the share certificates be issued within two months of allotment, and the Register of Members
(Form MGT-1) be updated accordingly."</p>
<p>Certified to be true.<br><br>For ${d.company}<br><br>____________________<br>Director (DIN: ______)</p>`;
  }

  function genPAS5(t) {
    const d = masterValues(t);
    return `<h2 style="text-align:center;margin-bottom:2px">FORM PAS-5</h2>
<p style="text-align:center;margin-top:0"><i>[Record of a private placement offer kept under Rule 14(3)]</i></p>
<p><b>${d.company}</b> — CIN: ${d.cin}</p>
<table><tr><th>Particulars</th><th>Details</th></tr>
<tr><td>Date of the offer</td><td>${d.dBoard}</td></tr>
<tr><td>Securities offered</td><td>${d.num} ${d.issue} (${d.secType})</td></tr>
<tr><td>Price per security / total</td><td>${d.price} / ${d.total}</td></tr>
<tr><td>Name of person to whom offer is made</td><td>${d.invName}</td></tr>
<tr><td>Address</td><td>${d.invAddr}</td></tr>
<tr><td>PAN / E-mail</td><td>${d.invPAN} / ${d.invEmail}</td></tr>
<tr><td>Bank account for application money</td><td>${d.bank}</td></tr>
</table>
<p>This record is maintained at the registered office of the Company.</p>`;
  }

  function genListAllottees(t) {
    const d = masterValues(t);
    const m = t.master || emptyMaster();
    // Prefer the dedicated allottees list; fall back to the single investor.
    const list = (m.allottees && m.allottees.length) ? m.allottees
      : [{ name: m.investorName, address: m.investorAddress, pan: m.investorPAN, cls: m.capType, numSecurities: m.numSecurities, faceValue: m.faceValue, premium: m.premium, amount: m.totalInvestment, distFrom: "", distTo: "" }];
    const totSec = list.reduce((s, x) => s + num(x.numSecurities), 0);
    const totAmt = list.reduce((s, x) => s + num(x.amount), 0);
    const cell = (v) => (v != null && String(v).trim() !== "") ? esc(v) : "—";
    const rows = list.map((x, i) => `<tr><td>${i + 1}</td><td>${cell(x.name)}</td><td>${cell(x.address)}</td><td>${cell(x.pan)}</td>
      <td>${cell(x.cls)}</td><td>${num(x.numSecurities).toLocaleString("en-IN")}</td><td>${fmtMoney(x.faceValue)}</td><td>${fmtMoney(x.premium)}</td>
      <td>${x.distFrom || x.distTo ? esc(x.distFrom) + "–" + esc(x.distTo) : "—"}</td><td>${fmtMoney(x.amount)}</td></tr>`).join("");
    return `<h3 style="text-align:center">${d.company} — LIST OF ALLOTTEES</h3>
<p style="text-align:center">(Enclosure to Form PAS-3 · allotment dated ${d.dAllot})</p>
<table><tr><th>S.No.</th><th>Name of allottee</th><th>Address</th><th>PAN</th><th>Class</th><th>No. of securities</th><th>Face value</th><th>Premium</th><th>Distinctive Nos.</th><th>Total amount</th></tr>
${rows}
<tr><td colspan="5" style="text-align:right"><b>Total</b></td><td><b>${totSec.toLocaleString("en-IN")}</b></td><td></td><td></td><td></td><td><b>${fmtMoney(totAmt)}</b></td></tr>
</table>
<p>Certified that the above list is in accordance with the records of the Company.<br><br>For ${d.company}<br>____________________<br>Director (DIN: ______)</p>`;
  }

  function genShareholding(t) {
    const d = masterValues(t); const cap = d.cap;
    const rows = (arr) => arr.map(r => `<tr><td>${esc(r.type)}</td><td>${num(r.shares).toLocaleString("en-IN")}</td><td>${fmtMoney(r.fv)}</td><td>${fmtMoney(num(r.shares) * num(r.fv))}</td></tr>`).join("");
    return `<h3 style="text-align:center">${d.company} — SHARE CAPITAL STATEMENT</h3>
<h4>Prior to the private placement</h4>
<table><tr><th>Class</th><th>No. of shares</th><th>Face value</th><th>Amount</th></tr>${rows(cap.prior)}
<tr><td><b>Total</b></td><td><b>${cap.priorShares.toLocaleString("en-IN")}</b></td><td></td><td><b>${fmtMoney(cap.priorAmt)}</b></td></tr></table>
<h4>Post the private placement</h4>
<table><tr><th>Class</th><th>No. of shares</th><th>Face value</th><th>Amount</th></tr>${rows(cap.post)}
<tr><td><b>Total</b></td><td><b>${cap.postShares.toLocaleString("en-IN")}</b></td><td></td><td><b>${fmtMoney(cap.postAmt)}</b></td></tr></table>
<p>Authorized capital: ${d.authCap}. Increase pursuant to this issue: ${(cap.postShares - cap.priorShares).toLocaleString("en-IN")} securities (${fmtMoney(cap.postAmt - cap.priorAmt)}).</p>`;
  }

  // Form MGT-1 — Register of Members (Sec 88), maintained per class of shares.
  function genMGT1(t) {
    const d = masterValues(t);
    const members = (t.master || emptyMaster()).members || [];
    const classes = Array.from(new Set(members.map(x => x.cls || "Equity")));
    if (!classes.length) classes.push("Equity");
    const perClass = classes.map(cls => {
      const list = members.filter(x => (x.cls || "Equity") === cls);
      const nv = list[0] ? list[0].nominalValue : "";
      const tot = list.reduce((s, x) => s + num(x.sharesHeld), 0);
      const body = list.length ? list.map(x => `<tr>
        <td>${esc(x.folio || "")}</td><td>${esc(x.name || "")}${x.jointHolders ? "<br>+ " + esc(x.jointHolders) : ""}<br><small>${esc(x.address || "")}</small></td>
        <td>${esc(x.status || "")}${x.occupation ? "<br>" + esc(x.occupation) : ""}</td><td>${esc(x.pan || "")}${x.cinReg ? "<br>" + esc(x.cinReg) : ""}</td>
        <td>${fmtDate(x.dateBecomingMember)}</td><td>${num(x.sharesHeld).toLocaleString("en-IN")}</td>
        <td>${x.distFrom || x.distTo ? esc(x.distFrom) + "–" + esc(x.distTo) : ""}</td><td>${esc(x.certificateNo || "")}</td>
        <td>${fmtMoney(x.amountPaid)}</td><td>${esc(x.beneficialOwner || "")}</td><td>${esc(x.nominee || "")}</td><td>${esc(x.remarks || "")}</td></tr>`).join("")
        : `<tr><td colspan="12">__________</td></tr>`;
      return `<h3>Class of shares: ${esc(cls)}</h3>
      <p>Nominal value per share: ${fmtMoney(nv)} &nbsp;·&nbsp; Total shares held (this class): <b>${tot.toLocaleString("en-IN")}</b></p>
      <table><tr><th>Folio</th><th>Name &amp; address of member</th><th>Status / Occupation</th><th>PAN / CIN</th><th>Member since</th><th>Shares</th><th>Distinctive Nos.</th><th>Cert. No.</th><th>Amount paid</th><th>Beneficial owner</th><th>Nominee</th><th>Remarks</th></tr>${body}</table>`;
    }).join("");
    return `<h2 style="text-align:center;margin-bottom:0">FORM NO. MGT-1</h2>
<p style="text-align:center;margin-top:2px"><b>REGISTER OF MEMBERS</b><br>
<i>[Pursuant to section 88(1)(a) of the Companies Act, 2013 and rule 3(1) of the Companies (Management and Administration) Rules, 2014]</i></p>
<p><b>Name of the company:</b> ${d.company}<br><b>Registered office address:</b> ${d.regd}</p>
<p style="font-size:11px"><i>(To be maintained separately for each class of shares.)</i></p>
${perClass}
<p style="margin-top:14px">Authenticated for and on behalf of <b>${d.company}</b><br><br>____________________<br>${d.officer.name !== d.B ? esc(d.officer.name) + ", " + esc(d.officer.designation) : "Authorised Signatory"}</p>`;
  }

  const DOC_TYPES = [
    { key: "pas4",   name: "Form PAS-4 — Offer cum Application Letter", gen: genPAS4 },
    { key: "boardO", name: "Board Resolution — Approve Offer",          gen: genBoardOffer },
    { key: "egm",    name: "EGM Notice + Explanatory Statement",        gen: genEGMNotice },
    { key: "boardA", name: "Board Resolution — Allotment",              gen: genBoardAllotment },
    { key: "pas5",   name: "Form PAS-5 — Record of Offer",              gen: genPAS5 },
    { key: "list",   name: "List of Allottees (PAS-3 enclosure)",       gen: genListAllottees },
    { key: "mgt1",   name: "Form MGT-1 — Register of Members",          gen: genMGT1 },
    { key: "cap",    name: "Share Capital Statement (pre / post)",      gen: genShareholding },
  ];
  function genDoc(key, t) { const d = DOC_TYPES.find(x => x.key === key) || DOC_TYPES[0]; return d.gen(t); }

  /* ----- Reference-document re-pointing -----
     Build an editable find→replace map from a SOURCE matter's values to the
     TARGET matter's values, so a previous document can be re-pointed in full. */
  function buildRefPairs(src, tgt) {
    const a = src.master || emptyMaster(), b = tgt.master || emptyMaster();
    const av = a.valuer || {}, bv = b.valuer || {}, ad = a.dates || {}, bd = b.dates || {};
    const pairs = [];
    const P = (o, n) => { if (o != null && String(o).trim() !== "" && n != null && String(n).trim() !== "" && String(o) !== String(n)) pairs.push({ old: String(o), neu: String(n) }); };
    const amt = (o, n) => {
      if (o == null || o === "" || n == null || n === "") return;
      P(num(o).toLocaleString("en-IN"), num(n).toLocaleString("en-IN")); // Indian grouped
      P(String(o), String(n));                                            // plain
    };
    const dt = (o, n) => { if (o && n) { P(fmtDate(o), fmtDate(n)); P(o, n); } };
    P(src.company, tgt.company); P(src.cin, tgt.cin); P(a.regdOffice, b.regdOffice);
    P(a.investorName, b.investorName); P(a.investorAddress, b.investorAddress);
    P(a.investorPAN, b.investorPAN); P(a.investorEmail, b.investorEmail);
    P(a.proposedIssue, b.proposedIssue);
    P(av.name, bv.name); P(av.ibbi, bv.ibbi); P(av.pan, bv.pan); P(av.method, bv.method);
    P(av.relevantDate, bv.relevantDate);
    amt(a.pricePerShare, b.pricePerShare); amt(a.premium, b.premium); amt(a.totalInvestment, b.totalInvestment);
    amt(a.faceValue, b.faceValue); amt(a.numSecurities, b.numSecurities);
    amt(a.authCapital, b.authCapital); amt(a.paidUpCapital, b.paidUpCapital);
    dt(ad.boardMeeting, bd.boardMeeting); dt(ad.specialResolution, bd.specialResolution);
    dt(ad.allotment, bd.allotment); dt(av.reportDate, bv.reportDate);
    // de-dup by old string, keep first
    const seen = new Set();
    return pairs.filter(p => (seen.has(p.old) ? false : (seen.add(p.old), true)));
  }
  function applyRefReplace(text, pairs) {
    let out = text, count = 0;
    // replace longer "old" strings first so they aren't partially clobbered
    pairs.slice().sort((x, y) => y.old.length - x.old.length).forEach(p => {
      if (!p.old) return;
      const parts = out.split(p.old);
      if (parts.length > 1) { count += parts.length - 1; out = parts.join(p.neu); }
    });
    return { out, count };
  }
  function refTextToHtml(text) {
    // If it already looks like HTML, keep it; otherwise preserve line breaks.
    if (/<\w+[^>]*>/.test(text)) return text;
    return "<div style='white-space:pre-wrap'>" + esc(text) + "</div>";
  }

  /* =================================================================
     6d. OFFLINE EXTRACTION — read xlsx / docx / pdf / text in-browser
         (no AI, no library) and auto-populate fields. Uses the native
         DecompressionStream API to unzip Office files and inflate PDF
         streams. Extraction is heuristic + reviewed before applying.
     ================================================================= */

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === "undefined") throw new Error("nostream");
    const ds = new DecompressionStream("deflate-raw");
    const ab = await new Response(new Response(bytes).body.pipeThrough(ds)).arrayBuffer();
    return new Uint8Array(ab);
  }
  function parseZip(arrayBuffer) {
    const dv = new DataView(arrayBuffer), u8 = new Uint8Array(arrayBuffer);
    let eocd = -1;
    for (let i = u8.length - 22; i >= 0; i--) { if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
    if (eocd < 0) throw new Error("notzip");
    const cdOff = dv.getUint32(eocd + 16, true), cdCount = dv.getUint16(eocd + 10, true);
    const entries = []; let p = cdOff;
    for (let i = 0; i < cdCount; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true), compSize = dv.getUint32(p + 20, true);
      const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
      const localOff = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nameLen));
      entries.push({ name, method, compSize, localOff });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return { dv, u8, entries };
  }
  async function zipRead(zip, name) {
    const e = zip.entries.find(x => x.name === name); if (!e) return null;
    const lo = e.localOff;
    const nameLen = zip.dv.getUint16(lo + 26, true), extraLen = zip.dv.getUint16(lo + 28, true);
    const start = lo + 30 + nameLen + extraLen;
    const data = zip.u8.subarray(start, start + e.compSize);
    if (e.method === 0) return data.slice();
    if (e.method === 8) return await inflateRaw(data);
    throw new Error("zipmethod");
  }
  function xmlText(s) {
    return s.replace(/<\/w:p>/g, "\n").replace(/<\/w:tr>/g, "\n").replace(/<\/w:tc>/g, "\t")
      .replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#\d+;/g, " ");
  }

  // Returns { cells:[strings], text:string } from any supported file.
  async function extractFromFile(file) {
    const name = (file.name || "").toLowerCase();
    if (/\.csv$/.test(name)) {
      const text = await file.text(); const cells = [];
      text.split(/\r?\n/).forEach(line => line.split(",").forEach(c => { const v = c.replace(/^"|"$/g, "").trim(); if (v) cells.push(v); }));
      return { cells, text };
    }
    if (/\.(txt|md|html?|json)$/.test(name)) {
      const text = await file.text();
      return { cells: text.split(/[\r\n\t|]+/).map(s => s.trim()).filter(Boolean), text };
    }
    const buf = await file.arrayBuffer();
    if (/\.docx$/.test(name)) {
      // Prefer mammoth (robust); fall back to the built-in unzip reader.
      if (window.mammoth) {
        try {
          const res = await window.mammoth.extractRawText({ arrayBuffer: buf });
          const text = res.value || "";
          if (text.trim()) return { cells: text.split(/[\r\n\t]+/).map(s => s.trim()).filter(Boolean), text };
        } catch (e) { /* fall through */ }
      }
      const zip = parseZip(buf); const xml = new TextDecoder().decode(await zipRead(zip, "word/document.xml") || new Uint8Array());
      const text = xmlText(xml);
      return { cells: text.split(/[\r\n\t]+/).map(s => s.trim()).filter(Boolean), text };
    }
    if (/\.xlsx$/.test(name) || /\.xls$/.test(name)) {
      // Prefer SheetJS (all sheets, all layouts); fall back to built-in unzip reader.
      if (window.XLSX) {
        try {
          const wb = window.XLSX.read(buf, { type: "array" });
          const cells = []; const parts = [];
          wb.SheetNames.forEach(sn => {
            const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, blankrows: false, defval: "" });
            rows.forEach(r => r.forEach(c => { const v = (c == null ? "" : String(c)).trim(); if (v) cells.push(v); }));
            parts.push(rows.map(r => r.join(" | ")).join("\n"));
          });
          if (cells.length) return { cells, text: parts.join("\n") };
        } catch (e) { /* fall through */ }
      }
      const zip = parseZip(buf);
      const ssXml = new TextDecoder().decode(await zipRead(zip, "xl/sharedStrings.xml") || new Uint8Array());
      const shared = [];
      ssXml.replace(/<si>([\s\S]*?)<\/si>/g, (full, inner) => { shared.push(xmlText(inner).replace(/\s+/g, " ").trim()); return ""; });
      // first worksheet
      const wsEntry = zip.entries.find(e => /xl\/worksheets\/sheet1\.xml$/.test(e.name)) || zip.entries.find(e => /xl\/worksheets\/.*\.xml$/.test(e.name));
      const sheetXml = wsEntry ? new TextDecoder().decode(await zipRead(zip, wsEntry.name)) : "";
      const cells = [];
      sheetXml.replace(/<c\b([^>]*)>([\s\S]*?)<\/c>/g, (full, attrs, inner) => {
        const t = (attrs.match(/\bt="([^"]*)"/) || [])[1];
        const vm = inner.match(/<v>([\s\S]*?)<\/v>/); const im = inner.match(/<is>([\s\S]*?)<\/is>/);
        let val = "";
        if (t === "s" && vm) val = shared[+vm[1]] || "";
        else if (im) val = xmlText(im[1]);
        else if (vm) val = vm[1];
        if (String(val).trim() !== "") cells.push(String(val).trim());
        return "";
      });
      return { cells, text: cells.join("\n") };
    }
    if (/\.pdf$/.test(name)) {
      if (window.pdfjsLib) { try { const r = await extractPdfLib(buf); if (r.text.trim()) return r; } catch (e) { /* fall through */ } }
      return await extractPdf(buf);
    }
    // fallback: try as text
    const text = await file.text();
    return { cells: text.split(/[\r\n\t|]+/).map(s => s.trim()).filter(Boolean), text };
  }

  // PDF text via the vendored pdf.js (reliable for digital PDFs).
  async function extractPdfLib(buf) {
    const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
    let text = "";
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      text += tc.items.map(it => it.str).join(" ") + "\n";
    }
    text = text.replace(/[ \t]+/g, " ").trim();
    return { cells: text.split(/[\r\n]+|\s{2,}/).map(s => s.trim()).filter(Boolean), text };
  }

  // Best-effort PDF text extraction (digital PDFs only; scanned PDFs need OCR).
  async function extractPdf(buf) {
    const u8 = new Uint8Array(buf);
    let latin = ""; for (let i = 0; i < u8.length; i++) latin += String.fromCharCode(u8[i]);
    let out = "";
    const streamRe = /stream\r?\n/g; let mm;
    while ((mm = streamRe.exec(latin))) {
      const start = mm.index + mm[0].length;
      const end = latin.indexOf("endstream", start);
      if (end < 0) continue;
      const dictStart = latin.lastIndexOf("<<", mm.index);
      const dict = dictStart >= 0 ? latin.slice(dictStart, mm.index) : "";
      let bytes = u8.subarray(start, end);
      if (/FlateDecode/.test(dict)) {
        try { bytes = await inflateRaw(bytes.subarray(2)); }  // skip 2-byte zlib header
        catch (e) { try { bytes = await inflateRaw(bytes); } catch (e2) { continue; } }
      }
      let chunk = ""; for (let i = 0; i < bytes.length; i++) chunk += String.fromCharCode(bytes[i]);
      // pull text from ( ) Tj and [ ... ] TJ operators
      chunk.replace(/\((?:[^()\\]|\\.)*\)/g, (s) => { out += s.slice(1, -1).replace(/\\([()\\])/g, "$1") + " "; return s; });
    }
    out = out.replace(/\s+/g, " ").trim();
    return { cells: out.split(/(?<=[:.])\s|\s{2,}/).map(s => s.trim()).filter(Boolean), text: out };
  }

  // ---- Field label dictionary + heuristic extraction ----
  const RE_CIN = /\b[LUu]\d{5}[A-Za-z]{2}\d{4}[A-Za-z]{3}\d{6}\b/;
  const RE_PAN = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/;
  const RE_EMAIL = /[\w.+-]+@[\w.-]+\.\w{2,}/;
  const RE_URL = /https?:\/\/\S+/;
  const IMPORT_FIELDS = [
    { key: "company", section: "Company", label: "Company name", re: /^name of the company|^name\s*:?\s*$/i },
    { key: "cin", section: "Company", label: "CIN", re: /\bCIN\b/i, val: RE_CIN, global: true },
    { key: "regdOffice", section: "Company", label: "Registered office", re: /registered office( address)?/i },
    { key: "email", section: "Company", label: "Email", re: /e-?mail/i, val: RE_EMAIL, global: true },
    { key: "website", section: "Company", label: "Website", re: /website/i, val: RE_URL, global: true },
    { key: "incorporationDate", section: "Company", label: "Date of incorporation", re: /date of incorporation/i, date: true },
    { key: "authCapital", section: "Company", label: "Authorized capital", re: /authori[sz]ed (share )?capital/i, num: true },
    { key: "paidUpCapital", section: "Company", label: "Paid-up capital", re: /paid.?up (share )?capital/i, num: true },
    { key: "proposedIssue", section: "Issue", label: "Proposed issue", re: /proposed issue|size of the (present )?offer/i },
    { key: "numSecurities", section: "Issue", label: "No. of securities", re: /number of securities|total number|no\.? of (securities|shares)/i, num: true },
    { key: "pricePerShare", section: "Issue", label: "Price per security", re: /price per (share|security)|issue price/i, num: true },
    { key: "faceValue", section: "Issue", label: "Face value", re: /face value/i, num: true },
    { key: "premium", section: "Issue", label: "Premium", re: /premium per|premium \(|^premium/i, num: true },
    { key: "totalInvestment", section: "Issue", label: "Total amount", re: /total investment|amount.*intends to raise|total amount/i, num: true },
    { key: "investorName", section: "Investor", label: "Investor name", re: /name of (the )?(proposed )?investor|name of the allottee/i },
    { key: "investorAddress", section: "Investor", label: "Investor address", re: /address of (the )?investor/i },
    { key: "investorEmail", section: "Investor", label: "Investor email", re: /e-?mail.*investor|investor.*e-?mail/i, val: RE_EMAIL },
    { key: "investorPAN", section: "Investor", label: "Investor PAN", re: /pan/i, val: RE_PAN, global: true },
    { key: "v_name", section: "Valuer", label: "Valuer name", re: /name of (firm|individual).*valuation report|name of (firm|individual).*valuation|name of the valuer|valuation agency/i },
    { key: "v_ibbi", section: "Valuer", label: "IBBI registration", re: /registration number issued by ibbi|registration number issued|\bIBBI\b/i },
    { key: "v_method", section: "Valuer", label: "Valuation method", re: /method of valuation/i },
    { key: "v_perShare", section: "Valuer", label: "Value per share", re: /valuation (amount|value) per share/i, num: true },
    { key: "v_reportDate", section: "Valuer", label: "Report date", re: /date of (issue of )?(the )?report/i, date: true },
    { key: "v_relevantDate", section: "Valuer", label: "Relevant date", re: /relevant date/i, date: true },
    { key: "d_board", section: "Key Dates", label: "Board meeting date", re: /date of passing of board|board resolution|board meeting/i, date: true },
    { key: "d_egm", section: "Key Dates", label: "EGM / special resolution", re: /general meeting|special resolution|extraordinary general/i, date: true },
    { key: "d_allot", section: "Key Dates", label: "Allotment date", re: /date of allotment/i, date: true },
  ];

  function parseNumLoose(s) { const c = String(s).replace(/[^0-9.]/g, ""); if (!/\d/.test(c)) return ""; const n = Number(c); return isNaN(n) ? "" : n; }
  function parseDateLoose(s) {
    s = String(s).trim();
    // Excel serial date (e.g. 45378) → ISO
    if (/^\d{5}$/.test(s)) { const d = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000); return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,"0")}-${String(d.getUTCDate()).padStart(2,"0")}`; }
    let m = s.match(/(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = s.match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/); if (m) return `${m[3]}-${String(m[2]).padStart(2,"0")}-${String(m[1]).padStart(2,"0")}`;
    m = s.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)[,\s]+(\d{4})/);
    if (m) { const mon = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"].indexOf(m[2].slice(0,3).toLowerCase()); if (mon >= 0) return `${m[3]}-${String(mon+1).padStart(2,"0")}-${String(m[1]).padStart(2,"0")}`; }
    return "";
  }
  function runExtraction({ cells, text }) {
    const found = [];
    IMPORT_FIELDS.forEach(f => {
      let value = "";
      // global value patterns (CIN/PAN/email/url) can be picked from anywhere
      if (f.global && f.val) { const g = text.match(f.val); if (g) value = g[0]; }
      if (!value) {
        const i = cells.findIndex(c => f.re.test(c));
        if (i >= 0) {
          const next = (cells[i + 1] || "").trim();
          // value may be inline after the label, or in the following cell
          let raw = cells[i].replace(f.re, "").replace(/^[\s:.\-|,"]+/, "").replace(/"\s*$/, "").trim();
          if (f.val) { const mm = (cells[i] + " " + next + " " + (cells[i + 2] || "")).match(f.val); raw = mm ? mm[0] : raw; }
          else if (f.num) { if (!/\d/.test(raw)) raw = next; }
          else if (f.date) { if (!parseDateLoose(raw)) raw = next; }
          else { if (!raw || /^[:\-|.,]+$/.test(raw)) raw = (next && !/^[:\-|.,]+$/.test(next)) ? next : (cells[i + 2] || "").trim(); }
          value = raw;
        }
      }
      if (value === "" || value == null) return;
      // fields keyed to a strict pattern (CIN/PAN/email/URL) must actually match it
      if (f.val && !f.val.test(String(value))) return;
      if (f.num) { const n = parseNumLoose(value); if (n === "") return; value = n; }
      else if (f.date) { const d = parseDateLoose(value); if (d) value = d; }
      if (String(value).trim() === "" || /^[:\-|.,]+$/.test(String(value).trim())) return;
      found.push({ key: f.key, section: f.section, label: f.label, value: String(value).slice(0, 200), apply: true });
    });
    return found;
  }
  function applyExtracted(t, rows) {
    const m = t.master || (t.master = emptyMaster()); m.valuer = m.valuer || {}; m.dates = m.dates || {};
    const setM = (k) => (v) => { m[k] = v; };
    const map = {
      company: (v) => t.company = v, cin: (v) => t.cin = v,
      regdOffice: setM("regdOffice"), email: setM("email"), website: setM("website"),
      incorporationDate: setM("incorporationDate"), authCapital: setM("authCapital"), paidUpCapital: setM("paidUpCapital"),
      proposedIssue: setM("proposedIssue"), numSecurities: setM("numSecurities"), pricePerShare: setM("pricePerShare"),
      faceValue: setM("faceValue"), premium: setM("premium"), totalInvestment: setM("totalInvestment"),
      investorName: setM("investorName"), investorAddress: setM("investorAddress"),
      investorEmail: setM("investorEmail"), investorPAN: setM("investorPAN"),
      v_name: (v) => m.valuer.name = v, v_ibbi: (v) => m.valuer.ibbi = v, v_method: (v) => m.valuer.method = v,
      v_perShare: (v) => m.valuer.perShare = v, v_reportDate: (v) => m.valuer.reportDate = v, v_relevantDate: (v) => m.valuer.relevantDate = v,
      d_board: (v) => m.dates.boardMeeting = v, d_egm: (v) => m.dates.specialResolution = v, d_allot: (v) => m.dates.allotment = v,
    };
    let n = 0;
    rows.forEach(r => { if (r.apply && map[r.key]) { map[r.key](r.value); n++; } });
    return n;
  }
  /* Auto-detect structured identifiers in the reference text (no source matter
     needed) and pre-map them to this matter's values. CIN/PAN/company → mapped;
     ₹-amounts are surfaced with a blank target for the user to map. */
  function detectIdentifiers(text, tgt) {
    const m = tgt.master || emptyMaster();
    const found = [], seen = new Set();
    const push = (o, n) => { o = (o || "").trim(); if (o && !seen.has(o)) { seen.add(o); found.push({ old: o, neu: n || "" }); } };
    (text.match(/\b[LUu]\d{5}[A-Za-z]{2}\d{4}[A-Za-z]{3}\d{6}\b/g) || []).forEach(c => push(c, tgt.cin));            // CIN
    (text.match(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/g) || []).forEach(p => push(p, m.investorPAN));                          // PAN
    // company names: a run of Capitalised words ending in a corporate suffix
    // (each word must start uppercase, so leading connectors like "by" are excluded)
    (text.match(/(?:[A-Z][A-Za-z0-9&.'’\-]*\s+){1,6}(?:Private\s+Limited|PRIVATE\s+LIMITED|Pvt\.?\s+Ltd\.?|PVT\.?\s+LTD\.?|Limited|LIMITED|LLP|Ltd\.?|LTD\.?)\b/g) || [])
      .forEach(nm => push(nm, tgt.company));
    (text.match(/(?:₹|Rs\.?|INR)\s*[\d,]+(?:\.\d+)?/gi) || []).forEach(a => push(a, ""));                           // ₹ amounts
    return found;
  }

  /* =================================================================
     6c. COMPLIANCE CHECKER — rules engine over master data + checklist
     ================================================================= */

  function runCompliance(t) {
    const m = t.master || emptyMaster();
    const v = m.valuer || {};
    const cap = capitalPosition(m);
    const out = [];
    const add = (level, title, detail, ref) => out.push({ level, title, detail, ref });
    const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
    const has = (x) => x != null && String(x).trim() !== "" && String(x).trim().toUpperCase() !== "NA";

    // 1. Issue price vs valuation floor
    if (has(m.pricePerShare) && has(v.perShare)) {
      const ok = num(m.pricePerShare) >= num(v.perShare);
      add(ok ? "pass" : "fail", "Issue price vs. registered-valuer value",
        `Issue price ${fmtMoney(m.pricePerShare)} ${ok ? "is at or above" : "is BELOW"} the valuation of ${fmtMoney(v.perShare)} per security.`,
        "Sec 62(1)(c) · Sec 247 · Rule 14");
    } else add("warn", "Issue price vs. valuation", "Issue price or valuation per share missing — cannot verify the pricing floor.", "Sec 247 · Rule 14");

    // 2. Premium reconciliation
    if (has(m.pricePerShare) && has(m.faceValue) && has(m.premium)) {
      const ok = Math.abs((num(m.pricePerShare) - num(m.faceValue)) - num(m.premium)) < 1;
      add(ok ? "pass" : "fail", "Premium reconciliation",
        `Price ${fmtMoney(m.pricePerShare)} − Face value ${fmtMoney(m.faceValue)} ${ok ? "=" : "≠"} stated premium ${fmtMoney(m.premium)}.`, "Sec 52 / 42");
    }
    // 3. Total investment reconciliation
    if (has(m.pricePerShare) && has(m.numSecurities) && has(m.totalInvestment)) {
      const ok = Math.abs(num(m.pricePerShare) * num(m.numSecurities) - num(m.totalInvestment)) < 2;
      add(ok ? "pass" : "fail", "Total consideration reconciliation",
        `Price × ${m.numSecurities} securities = ${fmtMoney(num(m.pricePerShare) * num(m.numSecurities))} ${ok ? "matches" : "does NOT match"} the stated total of ${fmtMoney(m.totalInvestment)}.`, "Sec 42");
    }
    // 4. Allottee cap
    if (has(t.investors)) {
      const ok = num(t.investors) <= 200;
      add(ok ? "pass" : "fail", "Allottee cap (≤ 200 in a financial year)",
        `${t.investors} identified allottee(s) in this offer — ${ok ? "within" : "EXCEEDS"} the 200-person limit per financial year (excluding QIBs & ESOP).`, "Sec 42(2) · Rule 14(2)(b)");
    }
    // 5. Authorized capital sufficiency
    if (cap.authAmt) {
      const ok = cap.postAmt <= cap.authAmt;
      add(ok ? "pass" : "fail", "Authorized capital sufficiency",
        `Paid-up capital post allotment ${fmtMoney(cap.postAmt)} ${ok ? "is within" : "EXCEEDS"} the authorized capital ${fmtMoney(cap.authAmt)}.${ok ? "" : " Increase authorized capital (Sec 61) before allotment."}`,
        "Sec 61 · Sec 13/14");
    }
    // 6. Proposed-issue ↔ capital increase consistency
    if (cap.priorShares && cap.postShares) {
      const ok = (cap.postShares - cap.priorShares) === num(m.numSecurities);
      add(ok ? "pass" : "warn", "Capital increase matches proposed issue",
        `Post-issue shares increase by ${cap.postShares - cap.priorShares} vs. proposed ${m.numSecurities || 0} securities.`, "Sec 42 · Rule 14");
    }
    // 7. Valuation recency (90 days)
    if (has(v.relevantDate)) {
      const base = t.start || nowISO();
      const days = Math.abs(Math.round((new Date(base) - new Date(v.relevantDate)) / 86400000));
      const ok = days <= 90;
      add(ok ? "pass" : "warn", "Valuation recency",
        `Relevant date of valuation (${v.relevantDate}) is ${days} day(s) from the offer/start date — ${ok ? "within" : "beyond"} the 90-day window generally relied upon. ${ok ? "" : "Consider a fresh valuation."}`,
        "Rule 14 · FEMA pricing norms");
    }
    // 8. PAN format checks
    add(PAN.test(String(m.investorPAN || "").toUpperCase()) ? "pass" : "warn", "Investor PAN format",
      has(m.investorPAN) ? `Investor PAN ${m.investorPAN} ${PAN.test(String(m.investorPAN).toUpperCase()) ? "is valid" : "looks INVALID"}.` : "Investor PAN not captured.", "KYC · Rule 14(6) (PAS-3)");
    add(PAN.test(String(v.pan || "").toUpperCase()) ? "pass" : "warn", "Valuer PAN format",
      has(v.pan) ? `Valuer PAN ${v.pan} ${PAN.test(String(v.pan).toUpperCase()) ? "is valid" : "looks INVALID"}.` : "Valuer PAN not captured.", "Sec 247");
    // 9. Separate bank account
    add(has(m.bankAccount) && !/to be provided/i.test(m.bankAccount) ? "pass" : "warn", "Separate bank account",
      has(m.bankAccount) && !/to be provided/i.test(m.bankAccount) ? "A separate bank account for application money is recorded." : "Separate bank account details are still to be provided — money must be received only in a separate scheduled-bank account.", "Sec 42(6)");

    // ---- Statutory date-window checks (driven by the actual dates entered) ----
    const D = m.dates || {};
    // effective event date: prefer the actual date entered; else the planned checklist date.
    const ev = (key, sno) => ({ actual: D[key] || "", planned: stepDue(t, sno) });

    /* interval(): for a "do X within N days of Y" rule.
       - anchor done + action done  → Fulfilled / Breached (definitive)
       - anchor done + action pending → Pending (days left) / Overdue (vs today)
       - only planned dates         → Scheduled (on-track / will exceed)            */
    function interval(title, anchor, action, limit, ref) {
      const aDate = anchor.actual || anchor.planned;
      if (!aDate) { add("warn", title, `Enter the anchor date to verify the ${limit}-day requirement.`, ref); return; }
      const anchorActual = !!anchor.actual;
      const deadline = addDays(aDate, limit);
      const gapTo = (d) => Math.round((new Date(d) - new Date(aDate)) / 86400000);
      if (action.actual) {
        const gap = gapTo(action.actual);
        const ok = gap >= 0 && gap <= limit;
        add(ok ? "pass" : "fail", title, ok
          ? `Fulfilled — done on ${fmtDate(action.actual)}, ${gap} day(s) after ${fmtDate(aDate)}${anchorActual ? "" : " (planned)"}; within the ${limit}-day limit (was due by ${fmtDate(deadline)}).`
          : `Breached — done on ${fmtDate(action.actual)}, ${gap} day(s) after ${fmtDate(aDate)} — exceeds the ${limit}-day limit by ${gap - limit} day(s) (was due by ${fmtDate(deadline)}).`, ref);
      } else if (anchorActual) {
        const left = daysUntil(deadline);
        add(left >= 0 ? "warn" : "fail", title, left >= 0
          ? `Pending — not yet recorded as done. Must be completed by ${fmtDate(deadline)} (${left} day(s) remaining from today).`
          : `Overdue — the ${limit}-day deadline of ${fmtDate(deadline)} passed ${Math.abs(left)} day(s) ago and the action is not recorded as done.`, ref);
      } else if (action.planned) {
        const gap = gapTo(action.planned);
        const ok = gap >= 0 && gap <= limit;
        add(ok ? "pass" : "fail", title, `Scheduled — planned for ${fmtDate(action.planned)}, ${gap} day(s) after the planned anchor; ${ok ? "within" : "EXCEEDS"} the ${limit}-day limit. Enter actual dates to confirm.`, ref);
      } else {
        add("warn", title, `Enter the completion date to verify the ${limit}-day limit (due by ${fmtDate(deadline)}).`, ref);
      }
    }

    interval("MGT-14 within 30 days of the special resolution", ev("specialResolution", "4"), ev("mgt14Filed", "5"), 30, "Sec 117(3)(a)");
    interval("Offer letter (PAS-4) within 30 days of recording names / board approval", ev("boardMeeting", "2"), ev("offerLetter", "6"), 30, "Rule 14(1)/(3)");
    interval("Allotment within 60 days of receipt of application money", ev("moneyReceipt", "7"), ev("allotment", "9"), 60, "Sec 42(6)");
    interval("PAS-3 within 15 days of allotment", ev("allotment", "9"), ev("pas3Filed", "10"), 15, "Sec 42(8) · Rule 14(6)");
    interval("Share certificates within 2 months (60 days) of allotment", ev("allotment", "9"), ev("shareCerts", "11"), 60, "Sec 56(4)(b)");

    // PAS-4 must follow the MGT-14 filing (offer letter not issued before MGT-14).
    const mgt14d = D.mgt14Filed || stepDue(t, "5"), pas4d = D.offerLetter || stepDue(t, "6");
    if (mgt14d && pas4d) {
      const ok = new Date(pas4d) >= new Date(mgt14d);
      add(ok ? "pass" : "fail", "Offer letter (PAS-4) issued only after MGT-14 filing",
        `PAS-4 dispatch (${fmtDate(pas4d)}) ${ok ? "follows" : "PRECEDES"} the MGT-14 filing (${fmtDate(mgt14d)}).`, "Rule 14 · Sec 117");
    }
    // Valuation report should pre-date the board meeting that noted it.
    const bmd = D.boardMeeting || stepDue(t, "2");
    if (has(v.reportDate) && bmd) {
      const ok = new Date(v.reportDate) <= new Date(bmd);
      add(ok ? "pass" : "fail", "Valuation report precedes the board meeting",
        ok ? `Valuation report (${fmtDate(v.reportDate)}) is dated on/before the board meeting (${fmtDate(bmd)}) that considered it.`
           : `Valuation report (${fmtDate(v.reportDate)}) is dated AFTER the board meeting (${fmtDate(bmd)}) — the board could not have considered a report not yet issued.`, "Rule 14 · Sec 247");
    }
    // FC-GPR within 30 days of allotment — applicable only if a non-resident allottee.
    const allotd = D.allotment || stepDue(t, "9");
    if (D.fcGpr) {
      interval("FC-GPR within 30 days of allotment (foreign investment)", ev("allotment", "9"), { actual: D.fcGpr, planned: "" }, 30, "FEMA NDI Rules");
    } else if (allotd) {
      add("warn", "FC-GPR reporting (foreign investment)",
        `If any allottee is a non-resident, file Form FC-GPR within 30 days of allotment — i.e. by ${fmtDate(addDays(allotd, 30))}. Not applicable to a purely resident issue (enter the FC-GPR date once filed).`, "FEMA NDI Rules");
    }
    return out;
  }

  /* =================================================================
     7. EXPORT (CSV / Excel / PDF)
     ================================================================= */

  function downloadBlob(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  function toCSV(rows) {
    return rows.map(r => r.map(c => {
      const s = String(c == null ? "" : c);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(",")).join("\r\n");
  }
  function exportCSV(name, rows) { downloadBlob(name + ".csv", "﻿" + toCSV(rows), "text/csv;charset=utf-8"); audit("Exported CSV", { entity: name }); }
  function exportExcel(name, rows) {
    // SpreadsheetML-lite: an HTML table that Excel opens natively as .xls
    const body = rows.map((r, i) => "<tr>" + r.map(c =>
      `<${i === 0 ? "th" : "td"}>${esc(c)}</${i === 0 ? "th" : "td"}>`).join("") + "</tr>").join("");
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
      <head><meta charset="utf-8"><style>th{background:#0f2747;color:#fff;text-align:left}td,th{border:1px solid #ccc;padding:4px 8px}</style></head>
      <body><table>${body}</table></body></html>`;
    downloadBlob(name + ".xls", html, "application/vnd.ms-excel");
    audit("Exported Excel", { entity: name });
  }
  function exportPDF(title, innerHTML) {
    const w = window.open("", "_blank");
    if (!w) { toast("Pop-up blocked — allow pop-ups to export PDF", "error"); return; }
    w.document.write(`<html><head><title>${esc(title)}</title>
      <style>
        body{font-family:Inter,Arial,sans-serif;color:#16202f;padding:28px;}
        h1{font-size:18px;margin:0 0 2px} .meta{color:#6b7689;font-size:12px;margin-bottom:18px}
        table{width:100%;border-collapse:collapse;font-size:11.5px} th{background:#0f2747;color:#fff;text-align:left}
        td,th{border:1px solid #d4dae6;padding:6px 8px} h2{font-size:14px;margin:18px 0 8px}
        .brand{display:flex;align-items:center;gap:10px;border-bottom:2px solid #0f2747;padding-bottom:10px;margin-bottom:14px}
        .mark{background:#0f2747;color:#fff;font-weight:800;padding:8px 10px;border-radius:8px}
      </style></head><body>
      <div class="brand"><span class="mark">BMP</span><div><h1>BMP &amp; Co, LLP</h1>
      <div class="meta">Private Placement Compliance Management System · ${esc(title)} · Generated ${esc(fmtDateTime(nowISO()))}</div></div></div>
      ${innerHTML}</body></html>`);
    w.document.close();
    setTimeout(() => { w.focus(); w.print(); }, 350);
    audit("Exported PDF", { entity: title });
  }
  function tableToHTML(rows) {
    return "<table>" + rows.map((r, i) => "<tr>" + r.map(c =>
      `<${i === 0 ? "th" : "td"}>${esc(c)}</${i === 0 ? "th" : "td"}>`).join("") + "</tr>").join("") + "</table>";
  }

  /* =================================================================
     8. CHART HELPERS (SVG donut + bars, no dependencies)
     ================================================================= */

  function donut(segments, centerTop, centerBottom) {
    // segments: [{label,value,color}]
    const total = segments.reduce((s, x) => s + x.value, 0) || 1;
    const R = 70, C = 80, SW = 22, circ = 2 * Math.PI * R;
    let offset = 0;
    const arcs = segments.filter(s => s.value > 0).map(s => {
      const len = (s.value / total) * circ;
      const seg = `<circle cx="${C}" cy="${C}" r="${R}" fill="none" stroke="${s.color}" stroke-width="${SW}"
        stroke-dasharray="${len} ${circ - len}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${C} ${C})" />`;
      offset += len; return seg;
    }).join("");
    return `<div class="donut"><svg viewBox="0 0 160 160" width="160" height="160">
      <circle cx="${C}" cy="${C}" r="${R}" fill="none" stroke="var(--grey-100)" stroke-width="${SW}" />
      ${arcs}</svg>
      <div class="center"><b>${centerTop}</b><small>${esc(centerBottom)}</small></div></div>`;
  }
  function legend(segments) {
    return `<div class="legend">${segments.map(s =>
      `<div class="row"><span class="dot" style="background:${s.color}"></span>${esc(s.label)}<span class="val">${s.value}</span></div>`).join("")}</div>`;
  }
  function barChart(rows, color) {
    const max = Math.max(1, ...rows.map(r => r.value));
    return `<div class="bars">${rows.map(r => `
      <div class="bar-row"><span class="muted">${esc(r.label)}</span>
      <span class="bar-track"><span class="bar-fill" style="width:${(r.value / max) * 100}%;background:${r.color || color || "var(--accent)"}"></span></span>
      <span class="right">${r.value}</span></div>`).join("")}</div>`;
  }

  function statusBadge(status) {
    const map = {
      "Completed": "green", "In Progress": "blue", "Pending Review": "amber",
      "Not Started": "grey", "Not Applicable": "grey",
      "Open": "blue", "On Hold": "amber", "Cancelled": "red",
      "Draft": "grey", "Submitted": "blue", "Reviewed": "amber", "Approved": "green",
    };
    return `<span class="badge ${map[status] || "grey"}">${esc(status)}</span>`;
  }

  /* =================================================================
     9. APP STATE & ROUTER
     ================================================================= */

  const VIEW_TITLES = {
    dashboard: "Dashboard", transactions: "Transactions", calendar: "Compliance Calendar",
    approvals: "Approvals", audit: "Audit Trail", reports: "Reports", users: "Users & Roles",
  };

  const state = {
    view: "dashboard",
    txnId: null,          // active transaction (detail)
    txnTab: "overview",
    search: "",
    calMonth: null,       // {y,m}
    sort: {},             // per-table sort
  };

  function go(view, opts = {}) {
    state.view = view;
    if (opts.txnId !== undefined && opts.txnId !== state.txnId) {
      // reset per-matter drafting/reference scratch state when switching matters
      state.txnId = opts.txnId;
      state._docType = null; state._draftMode = null;
      state._refText = null; state._refResult = null; state._refPairs = null; state._refSource = null;
      state._clCat = null; state._clStatus = null;
    } else if (opts.txnId !== undefined) state.txnId = opts.txnId;
    if (opts.txnTab) state.txnTab = opts.txnTab;
    $$("#mainNav .nav-item").forEach(b => b.classList.toggle("active", b.dataset.view === view));
    $("#viewTitle").textContent = state.txnId && view === "transactions"
      ? "Transaction Detail" : (VIEW_TITLES[view] || "Dashboard");
    $("#sidebar").classList.remove("open");
    render();
    $("#viewContainer").scrollTop = 0;
  }

  function render() {
    const c = $("#viewContainer");
    refreshNotifBadge();
    switch (state.view) {
      case "dashboard":    c.innerHTML = viewDashboard(); bindDashboard(); break;
      case "transactions": if (state.txnId) { c.innerHTML = viewTxnDetail(); bindTxnDetail(); }
                           else { c.innerHTML = viewTransactions(); bindTransactions(); } break;
      case "calendar":     c.innerHTML = viewCalendar(); bindCalendar(); break;
      case "approvals":    c.innerHTML = viewApprovals(); bindApprovals(); break;
      case "audit":        c.innerHTML = viewAudit(); bindAudit(); break;
      case "reports":      c.innerHTML = viewReports(); bindReports(); break;
      case "users":        c.innerHTML = viewUsers(); bindUsers(); break;
      default:             c.innerHTML = viewDashboard(); bindDashboard();
    }
  }

  /* =================================================================
     10. VIEW: DASHBOARD
     ================================================================= */

  function viewDashboard() {
    const txns = DB.transactions;
    const open = txns.filter(t => t.status !== "Completed" && t.status !== "Cancelled").length;
    const done = txns.filter(t => t.status === "Completed").length;
    const allItems = DB.checklist.filter(c => c.status !== "Not Applicable");
    const pending = allItems.filter(c => c.status !== "Completed").length;
    const overdue = DB.checklist.filter(isOverdue).length;
    const completedItems = allItems.filter(c => c.status === "Completed").length;
    const pct = allItems.length ? Math.round((completedItems / allItems.length) * 100) : 0;

    // Status distribution across all checklist items
    const dist = CL_STATUS.map(s => ({ s, n: DB.checklist.filter(c => c.status === s).length }));
    const segs = [
      { label: "Completed", value: byStatus("Completed"), color: "var(--green)" },
      { label: "In Progress", value: byStatus("In Progress"), color: "var(--blue)" },
      { label: "Pending Review", value: byStatus("Pending Review"), color: "var(--amber)" },
      { label: "Not Started", value: byStatus("Not Started"), color: "var(--grey-400)" },
      { label: "Not Applicable", value: byStatus("Not Applicable"), color: "var(--grey-300)" },
    ];
    function byStatus(s) { return DB.checklist.filter(c => c.status === s).length; }

    // Per-transaction progress bars
    const progRows = txns.map(t => ({ label: t.txnRef, value: txnProgress(t.id),
      color: txnProgress(t.id) >= 100 ? "var(--green)" : "var(--accent)" }));

    // Category completion
    const catRows = CATEGORIES.map(cat => {
      const items = DB.checklist.filter(c => c.cat === cat.code && c.status !== "Not Applicable");
      const d = items.filter(c => c.status === "Completed").length;
      return { label: cat.code, value: items.length ? Math.round((d / items.length) * 100) : 0 };
    });

    const recent = DB.audit.slice(-8).reverse();

    return `
    <div class="page-head">
      <div><h2>Compliance Overview</h2><div class="sub">Firm-wide private placement compliance posture · ${fmtDate(nowISO())}</div></div>
      <div class="toolbar">
        ${can("createTransaction") ? `<button class="btn btn-primary" id="dashNewTxn">+ New Transaction</button>` : ""}
        <button class="btn btn-ghost" id="dashExport">⤓ Export Snapshot</button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi navy"><span class="kpi-stripe"></span><div class="kpi-label">Total Transactions</div><div class="kpi-value">${txns.length}</div><div class="kpi-foot">private placement matters</div></div>
      <div class="kpi blue"><span class="kpi-stripe"></span><div class="kpi-label">Open Transactions</div><div class="kpi-value">${open}</div><div class="kpi-foot">in progress / pending</div></div>
      <div class="kpi green"><span class="kpi-stripe"></span><div class="kpi-label">Completed</div><div class="kpi-value">${done}</div><div class="kpi-foot">fully compliant & closed</div></div>
      <div class="kpi amber"><span class="kpi-stripe"></span><div class="kpi-label">Pending Actions</div><div class="kpi-value">${pending}</div><div class="kpi-foot">checklist items open</div></div>
      <div class="kpi red"><span class="kpi-stripe"></span><div class="kpi-label">Overdue Actions</div><div class="kpi-value">${overdue}</div><div class="kpi-foot">past due date</div></div>
      <div class="kpi green"><span class="kpi-stripe"></span><div class="kpi-label">Compliance Complete</div><div class="kpi-value">${pct}%</div><div class="kpi-foot">${completedItems}/${allItems.length} items done</div></div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-head"><h3>Checklist Status Distribution</h3><span class="sub">all matters</span></div>
        <div class="donut-wrap">
          ${donut(segs, pct + "%", "complete")}
          ${legend(segs)}
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h3>Progress by Transaction</h3></div>
        ${progRows.length ? barChart(progRows) : `<div class="empty">No transactions yet.</div>`}
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-head"><h3>Completion by Compliance Area</h3><span class="sub">% complete</span></div>
        ${barChart(catRows, "var(--navy-600)")}
      </div>
      <div class="card">
        <div class="card-head"><h3>Recent Activity</h3><button class="btn btn-ghost btn-sm" id="dashAllActivity">View all</button></div>
        ${recent.length ? `<div class="timeline">${recent.map(a => `
          <div class="tl-item"><div class="tl-time">${fmtDateTime(a.ts)}</div>
          <div class="tl-text"><b>${esc(a.userName)}</b> — ${esc(a.action)} ${a.ref ? `<span class="pill">${esc(a.ref)}</span>` : ""}</div></div>`).join("")}</div>`
          : `<div class="empty">No activity recorded.</div>`}
      </div>
    </div>`;
  }

  function bindDashboard() {
    const n = $("#dashNewTxn"); if (n) n.onclick = openTxnModal;
    $("#dashAllActivity") && ($("#dashAllActivity").onclick = () => go("audit"));
    $("#dashExport") && ($("#dashExport").onclick = exportDashboardSnapshot);
  }
  function exportDashboardSnapshot() {
    const rows = [["Transaction", "Client", "Company", "Status", "Progress %", "Open Items", "Overdue"]];
    DB.transactions.forEach(t => {
      const items = txnChecklist(t.id);
      rows.push([t.txnRef, t.client, t.company, t.status, txnProgress(t.id),
        items.filter(c => c.status !== "Completed" && c.status !== "Not Applicable").length,
        items.filter(isOverdue).length]);
    });
    exportCSV("BMP_Compliance_Snapshot", rows);
    toast("Snapshot exported", "success");
  }

  /* =================================================================
     11. VIEW: TRANSACTIONS (list)
     ================================================================= */

  function viewTransactions() {
    const rows = applyTxnFilters(DB.transactions);
    return `
    <div class="page-head">
      <div><h2>Transactions</h2><div class="sub">${DB.transactions.length} private placement matters</div></div>
      <div class="toolbar">
        ${can("createTransaction") ? `<button class="btn btn-primary" id="newTxnBtn">+ New Transaction</button>` : ""}
        <button class="btn btn-ghost" id="txnExportCsv">⤓ CSV</button>
        <button class="btn btn-ghost" id="txnExportPdf">⤓ PDF</button>
      </div>
    </div>
    <div class="filters">
      <input type="search" id="fTxnSearch" placeholder="Search client / company / CIN…" value="${esc(state.search)}" />
      <select id="fTxnStatus"><option value="">All statuses</option>${TXN_STATUS.map(s => `<option>${s}</option>`).join("")}</select>
      <select id="fTxnPartner"><option value="">All partners</option>${DB.users.filter(u => u.role === "Partner" || u.role === "Admin").map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join("")}</select>
    </div>
    <div class="table-wrap">
      <table class="data" id="txnTable">
        <thead><tr>
          <th data-sort="txnRef">Txn ID</th><th data-sort="client">Client</th><th data-sort="company">Company</th>
          <th data-sort="securityType">Security</th><th class="right" data-sort="amount">Amount</th>
          <th data-sort="status">Status</th><th>Progress</th><th data-sort="due">Due</th><th></th>
        </tr></thead>
        <tbody>
        ${rows.length ? rows.map(t => {
          const p = txnProgress(t.id);
          const od = txnChecklist(t.id).filter(isOverdue).length;
          return `<tr class="row-link" data-txn="${t.id}">
            <td><strong>${esc(t.txnRef)}</strong></td>
            <td>${esc(t.client)}</td>
            <td>${esc(t.company)}<br><small class="muted">${esc(t.cin || "")}</small></td>
            <td>${esc(t.securityType)}</td>
            <td class="right nowrap">${fmtMoney(t.amount)}</td>
            <td>${statusBadge(t.status)}${od ? ` <span class="badge red">${od} overdue</span>` : ""}</td>
            <td><div class="flex"><div class="progress"><span style="width:${p}%"></span></div><span class="muted">${p}%</span></div></td>
            <td class="nowrap">${fmtDate(t.due)}</td>
            <td class="right"><button class="btn btn-ghost btn-sm" data-open="${t.id}">Open →</button></td>
          </tr>`;
        }).join("") : `<tr><td colspan="9"><div class="empty">No transactions match your filters.</div></td></tr>`}
        </tbody>
      </table>
    </div>`;
  }
  function applyTxnFilters(list) {
    let rows = list.slice();
    const q = (state.search || "").toLowerCase();
    if (q) rows = rows.filter(t => [t.txnRef, t.client, t.company, t.cin, t.securityType].join(" ").toLowerCase().includes(q));
    if (state._fStatus) rows = rows.filter(t => t.status === state._fStatus);
    if (state._fPartner) rows = rows.filter(t => t.partnerId === state._fPartner);
    const s = state.sort.txn;
    if (s) rows.sort((a, b) => {
      let x = a[s.key], y = b[s.key];
      if (s.key === "amount") { x = +x; y = +y; }
      return (x > y ? 1 : x < y ? -1 : 0) * (s.dir === "desc" ? -1 : 1);
    });
    return rows;
  }
  function bindTransactions() {
    $("#newTxnBtn") && ($("#newTxnBtn").onclick = openTxnModal);
    $("#txnExportCsv") && ($("#txnExportCsv").onclick = () => {
      const rows = [["Txn ID","Client","Company","CIN","Security","Investors","Amount","Partner","Team Member","Start","Due","Status","Progress %"]];
      applyTxnFilters(DB.transactions).forEach(t => rows.push([t.txnRef,t.client,t.company,t.cin,t.securityType,t.investors,t.amount,userName(t.partnerId),userName(t.memberId),t.start,t.due,t.status,txnProgress(t.id)]));
      exportCSV("BMP_Transactions", rows); toast("Transactions exported", "success");
    });
    $("#txnExportPdf") && ($("#txnExportPdf").onclick = () => {
      const rows = [["Txn ID","Client","Company","Security","Amount","Status","Progress %","Due"]];
      applyTxnFilters(DB.transactions).forEach(t => rows.push([t.txnRef,t.client,t.company,t.securityType,fmtMoney(t.amount),t.status,txnProgress(t.id)+"%",fmtDate(t.due)]));
      exportPDF("Transaction Report", "<h2>Transactions</h2>" + tableToHTML(rows));
    });
    const s = $("#fTxnSearch"); if (s) s.oninput = debounce(e => { state.search = e.target.value; render(); }, 220);
    $("#fTxnStatus") && ($("#fTxnStatus").onchange = e => { state._fStatus = e.target.value; render(); });
    $("#fTxnPartner") && ($("#fTxnPartner").onchange = e => { state._fPartner = e.target.value; render(); });
    $$("#txnTable [data-open]").forEach(b => b.onclick = (e) => { e.stopPropagation(); go("transactions", { txnId: b.dataset.open, txnTab: "overview" }); });
    $$("#txnTable tr[data-txn]").forEach(r => r.onclick = () => go("transactions", { txnId: r.dataset.txn, txnTab: "overview" }));
    $$("#txnTable thead th[data-sort]").forEach(th => th.onclick = () => {
      const key = th.dataset.sort; const cur = state.sort.txn;
      state.sort.txn = { key, dir: cur && cur.key === key && cur.dir === "asc" ? "desc" : "asc" }; render();
    });
  }

  /* =================================================================
     12. VIEW: TRANSACTION DETAIL (tabs)
     ================================================================= */

  function viewTxnDetail() {
    const t = DB.transactions.find(x => x.id === state.txnId);
    if (!t) return `<div class="empty">Transaction not found.</div>`;
    const tabs = ["overview", "master", "allottees", "shareholders", "checklist", "drafting", "compliance", "documents", "approvals", "timeline"];
    const labels = { overview: "Overview", master: "Master Data", allottees: "Allottees", shareholders: "Shareholders", checklist: "Compliance Checklist", drafting: "Drafting", compliance: "Compliance Check", documents: "Documents", approvals: "Approvals", timeline: "Activity Timeline" };
    const p = txnProgress(t.id);
    let body = "";
    if (state.txnTab === "overview") body = txnOverview(t);
    else if (state.txnTab === "master") body = txnMasterView(t);
    else if (state.txnTab === "allottees") body = txnAllotteesView(t);
    else if (state.txnTab === "shareholders") body = txnShareholdersView(t);
    else if (state.txnTab === "checklist") body = txnChecklistView(t);
    else if (state.txnTab === "drafting") body = txnDraftingView(t);
    else if (state.txnTab === "compliance") body = txnComplianceView(t);
    else if (state.txnTab === "documents") body = txnDocsView(t);
    else if (state.txnTab === "approvals") body = txnApprovalsView(t);
    else if (state.txnTab === "timeline") body = txnTimelineView(t);

    return `
    <div class="page-head">
      <div>
        <div class="flex"><button class="btn btn-ghost btn-sm" id="backTxns">← Transactions</button>
        <h2 style="margin-left:6px">${esc(t.txnRef)} — ${esc(t.company)}</h2></div>
        <div class="sub">${esc(t.client)} · ${esc(t.securityType)} · ${fmtMoney(t.amount)} · ${statusBadge(t.status)}</div>
      </div>
      <div class="toolbar">
        ${can("editTransaction") ? `<button class="btn btn-ghost" id="editTxnBtn">✎ Edit</button>` : ""}
        ${can("deleteTransaction") ? `<button class="btn btn-danger" id="delTxnBtn">🗑 Delete</button>` : ""}
      </div>
    </div>
    <div class="card" style="padding:14px 18px">
      <div class="spread"><strong>Overall Compliance</strong><span class="muted">${p}% complete</span></div>
      <div class="progress" style="margin-top:8px"><span style="width:${p}%"></span></div>
    </div>
    <div class="section-tabs">${tabs.map(tb => `<button class="${state.txnTab === tb ? "active" : ""}" data-tab="${tb}">${labels[tb]}</button>`).join("")}</div>
    ${body}`;
  }

  function txnOverview(t) {
    const items = txnChecklist(t.id);
    const stat = CL_STATUS.map(s => ({ s, n: items.filter(c => c.status === s).length }));
    return `
    <div class="grid-2">
      <div class="card">
        <div class="card-head"><h3>Transaction Details</h3></div>
        <div class="form-grid">
          ${detail("Client Name", t.client)}
          ${detail("Company Name", t.company)}
          ${detail("CIN", t.cin || "—")}
          ${detail("Transaction ID", t.txnRef)}
          ${detail("Type of Security", t.securityType)}
          ${detail("No. of Investors", t.investors)}
          ${detail("Amount Proposed", fmtMoney(t.amount))}
          ${detail("Current Status", t.status)}
          ${detail("Responsible Partner", userName(t.partnerId))}
          ${detail("Responsible Team Member", userName(t.memberId))}
          ${detail("Start Date", fmtDate(t.start))}
          ${detail("Due Date", fmtDate(t.due))}
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h3>Checklist Summary</h3></div>
        <div class="bars">${stat.map(x => `<div class="bar-row"><span class="muted">${x.s}</span>
          <span class="bar-track"><span class="bar-fill" style="width:${items.length ? (x.n/items.length)*100 : 0}%;background:${{ "Completed":"var(--green)","In Progress":"var(--blue)","Pending Review":"var(--amber)","Not Started":"var(--grey-400)","Not Applicable":"var(--grey-300)" }[x.s]}"></span></span>
          <span class="right">${x.n}</span></div>`).join("")}</div>
        <div class="divider"></div>
        <div class="spread"><span class="muted">Created</span><span>${fmtDateTime(t.createdAt)} by ${esc(userName(t.createdBy))}</span></div>
      </div>
    </div>`;
  }
  function detail(label, val) {
    return `<div class="field"><label>${esc(label)}</label><div style="padding:8px 0;font-weight:600">${esc(val)}</div></div>`;
  }

  /* ---- Master Data tab ---- */
  function txnMasterView(t) {
    const m = t.master || emptyMaster();
    const v = m.valuer || {};
    const cap = capitalPosition(m);
    const capRow = (label, rows, amt, shares, highlight) => `
      <tr ${highlight ? 'style="background:var(--green-bg)"' : ""}><td><b>${esc(label)}</b></td>
      <td>${rows.map(r => `${esc(r.type)}: ${num(r.shares).toLocaleString("en-IN")}×${fmtMoney(r.fv)}`).join("<br>")}</td>
      <td class="right nowrap">${shares.toLocaleString("en-IN")} shares</td><td class="right nowrap">${fmtMoney(amt)}</td></tr>`;
    return `
    <div class="page-head"><div><h3>Master Data</h3><div class="sub">Foundational particulars that drive every document &amp; compliance check</div></div>
      <div class="toolbar">${can("editTransaction") ? `<button class="btn btn-accent" id="importDocBtn">⤒ Import from document</button>` : ""}
      ${can("editTransaction") ? `<button class="btn btn-primary" id="editMasterBtn">✎ Edit Master Data</button>` : ""}
      <button class="btn btn-ghost" id="masterExport">⤓ CSV</button></div></div>

    <div class="grid-2">
      <div class="card">
        <div class="card-head"><h3>Company &amp; Issue</h3></div>
        <div class="form-grid">
          ${detail("Name of the Company", t.company)}
          ${detail("CIN", t.cin || "—")}
          ${detail("Registered Office", m.regdOffice || "—")}
          ${detail("Authorized Capital", fmtMoney(m.authCapital))}
          ${detail("Paid-up Capital (as on date)", fmtMoney(m.paidUpCapital))}
          ${detail("Proposed Issue", m.proposedIssue || "—")}
          ${detail("Security Type / Class", t.securityType + " (" + (m.capType || "—") + ")")}
          ${detail("No. of Securities", m.numSecurities || "—")}
          ${detail("Price per Security", fmtMoney(m.pricePerShare))}
          ${detail("Face Value", fmtMoney(m.faceValue))}
          ${detail("Premium", fmtMoney(m.premium))}
          ${detail("Total Investment", fmtMoney(m.totalInvestment))}
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h3>Investor &amp; Bank</h3></div>
        <div class="form-grid">
          ${detail("Proposed Investor", m.investorName || "—")}
          ${detail("Investor Address", m.investorAddress || "—")}
          ${detail("Investor Email", m.investorEmail || "—")}
          ${detail("Investor PAN", m.investorPAN || "—")}
          <div class="field full"><label>Bank Account (separate, scheduled bank)</label><div style="padding:8px 0;font-weight:600">${esc(m.bankAccount || "—")}</div></div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h3>Company Particulars (for PAS-4)</h3></div>
      <div class="form-grid">
        ${detail("Email", m.email || "—")}
        ${detail("Website", m.website || "—")}
        ${detail("Contact No.", m.contact || "—")}
        ${detail("Date of Incorporation", fmtDate(m.incorporationDate))}
        ${detail("Registrar of the Issue", m.registrar || "—")}
        ${detail("Statutory Auditors", m.auditors || "—")}
        ${detail("Consideration", (m.considerationType === "other") ? "Other than cash" : "Cash")}
        ${detail("Offer Serial No.", m.serialNo || "—")}
        <div class="field full"><label>Business of the Company</label><div style="padding:8px 0;font-weight:600">${esc(m.business || "—")}</div></div>
        <div class="field full"><label>Compliance / Nodal Officer</label><div style="padding:8px 0;font-weight:600">${esc((m.officer||{}).name || "—")}${(m.officer||{}).designation ? ", " + esc(m.officer.designation) : ""}</div></div>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><div><h3>Directors &amp; Key Managerial Personnel</h3><span class="sub">used in the PAS-4 management section</span></div>
        ${can("editTransaction") ? `<button class="btn btn-ghost btn-sm" id="editDirsBtn">✎ Edit Directors</button>` : ""}</div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>#</th><th>Name</th><th>Designation</th><th>Address</th><th>DIN</th><th>Occupation</th></tr></thead>
        <tbody>${(m.directors||[]).length ? m.directors.map((x,i)=>`<tr><td>${i+1}</td><td>${esc(x.name||"")}</td><td>${esc(x.designation||"")}</td><td>${esc(x.address||"")}</td><td>${esc(x.din||"")}</td><td>${esc(x.occupation||"")}</td></tr>`).join("")
          : `<tr><td colspan="6"><div class="empty">No directors captured. Click “Edit Directors” to add.</div></td></tr>`}</tbody>
      </table></div>
    </div>

    <div class="card">
      <div class="card-head"><div><h3>Shareholding Pattern — Pre &amp; Post Issue</h3><span class="sub">the “old &amp; new” shareholder values used in PAS-4 Annexure I</span></div>
        ${can("editTransaction") ? `<button class="btn btn-ghost btn-sm" id="editShBtn">✎ Edit Shareholders</button>` : ""}</div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>Class</th><th>Category</th><th class="right">Pre-Issue (No.)</th><th class="right">Pre %</th><th class="right">Post-Issue (No.)</th><th class="right">Post %</th></tr></thead>
        <tbody>${(m.shareholders||[]).length ? m.shareholders.map(s=>`<tr><td><span class="pill">${esc(s.cls||"Equity")}</span></td><td>${esc(s.category||"")}</td>
          <td class="right">${num(s.preShares).toLocaleString("en-IN")}</td><td class="right">${s.prePct!==""&&s.prePct!=null?esc(s.prePct)+"%":"—"}</td>
          <td class="right">${num(s.postShares).toLocaleString("en-IN")}</td><td class="right">${s.postPct!==""&&s.postPct!=null?esc(s.postPct)+"%":"—"}</td></tr>`).join("")
          : `<tr><td colspan="6"><div class="empty">No shareholding pattern captured. Click “Edit Shareholders” to add pre/post rows.</div></td></tr>`}</tbody>
      </table></div>
    </div>

    <div class="card">
      <div class="card-head"><h3>Share Capital Position</h3><span class="sub">post-placement figures auto-derived from prior capital + proposed issue</span></div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>Position</th><th>Composition</th><th class="right">Total Shares</th><th class="right">Amount (₹)</th></tr></thead>
        <tbody>
          ${capRow("Authorized", (m.capAuthorized || []).map(r => ({ ...r, shares: num(r.shares) })), cap.authAmt, cap.authShares, false)}
          ${capRow("Issued / Paid-up (prior to PP)", cap.prior, cap.priorAmt, cap.priorShares, false)}
          ${capRow("Issued / Paid-up (post PP)", cap.post, cap.postAmt, cap.postShares, true)}
        </tbody>
      </table></div>
      <p class="hint">Highlighted row = position after this private placement (the “new” figures): +${num(m.numSecurities).toLocaleString("en-IN")} ${esc(m.capType)} securities, capital ${fmtMoney(cap.priorAmt)} → ${fmtMoney(cap.postAmt)}.</p>
    </div>

    <div class="card">
      <div class="card-head"><h3>Valuation Report &amp; Valuer</h3></div>
      <div class="form-grid">
        ${detail("Valuer (firm / individual)", v.name || "—")}
        ${detail("IBBI Registration No.", v.ibbi || "—")}
        ${detail("Valuer PAN", v.pan || "—")}
        ${detail("Method of Valuation", v.method || "—")}
        ${detail("Value per Security", fmtMoney(v.perShare))}
        ${detail("Date of Report", fmtDate(v.reportDate))}
        ${detail("Relevant Date of Valuation", v.relevantDate || "—")}
        ${detail("Member of ICAI/ICSI/ICWAI", v.memberBody || "—")}
        ${detail("ICAI UDIN", v.udin || "—")}
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h3>Key Dates / Actual Events</h3><span class="sub">these drive the statutory date-window checks on the Compliance Check tab</span></div>
      <div class="form-grid">
        ${detail("Board Meeting (offer)", fmtDate((m.dates||{}).boardMeeting))}
        ${detail("Special Resolution / EGM", fmtDate((m.dates||{}).specialResolution))}
        ${detail("MGT-14 filed", fmtDate((m.dates||{}).mgt14Filed))}
        ${detail("Offer letter (PAS-4)", fmtDate((m.dates||{}).offerLetter))}
        ${detail("Application money received", fmtDate((m.dates||{}).moneyReceipt))}
        ${detail("Allotment", fmtDate((m.dates||{}).allotment))}
        ${detail("PAS-3 filed", fmtDate((m.dates||{}).pas3Filed))}
        ${detail("Share certificates issued", fmtDate((m.dates||{}).shareCerts))}
        ${detail("FC-GPR filed", fmtDate((m.dates||{}).fcGpr))}
      </div>
    </div>`;
  }

  /* ---- Allottees tab — new allottees in THIS placement ---- */
  function txnAllotteesView(t) {
    const m = t.master || emptyMaster();
    const list = m.allottees || [];
    const totSec = list.reduce((s, x) => s + num(x.numSecurities), 0);
    const totAmt = list.reduce((s, x) => s + num(x.amount), 0);
    return `
    <div class="page-head"><div><h3>New Allottees — This Placement</h3><div class="sub">Persons to whom securities are being allotted · feeds the List of Allottees (PAS-3) &amp; PAS-4</div></div>
      <div class="toolbar">
        ${can("editTransaction") ? `<button class="btn btn-primary" id="addAllotteeBtn">+ Add Allottee</button>` : ""}
        <button class="btn btn-ghost" id="allotteeExport">⤓ CSV</button>
      </div></div>
    <div class="kpi-grid">
      <div class="kpi navy"><span class="kpi-stripe"></span><div class="kpi-label">Allottees</div><div class="kpi-value">${list.length}</div></div>
      <div class="kpi blue"><span class="kpi-stripe"></span><div class="kpi-label">Securities Allotted</div><div class="kpi-value">${totSec.toLocaleString("en-IN")}</div></div>
      <div class="kpi green"><span class="kpi-stripe"></span><div class="kpi-label">Total Consideration</div><div class="kpi-value" style="font-size:20px">${fmtMoney(totAmt)}</div></div>
    </div>
    ${list.length ? `<div class="table-wrap"><table class="data">
      <thead><tr><th>#</th><th>Name of allottee</th><th>Status</th><th>PAN</th><th>Class</th><th class="right">Securities</th><th class="right">Amount</th><th class="right">% post-PP</th><th>Distinctive Nos.</th><th></th></tr></thead>
      <tbody>${list.map((x, i) => `<tr>
        <td>${i + 1}</td><td>${esc(x.name || "")}<br><small class="muted">${esc(x.address || "")}</small></td>
        <td>${esc(x.status || "")}</td><td>${esc(x.pan || "")}</td><td>${esc(x.cls || "")}</td>
        <td class="right">${num(x.numSecurities).toLocaleString("en-IN")}</td><td class="right nowrap">${fmtMoney(x.amount)}</td>
        <td class="right">${x.pctPost !== "" && x.pctPost != null ? esc(x.pctPost) + "%" : "—"}</td>
        <td class="nowrap">${x.distFrom || x.distTo ? esc(x.distFrom) + "–" + esc(x.distTo) : "—"}</td>
        <td class="right">${can("editTransaction") ? `<button class="btn btn-ghost btn-sm" data-allottee-edit="${i}">Edit</button><button class="btn btn-ghost btn-sm" data-allottee-del="${i}">✕</button>` : ""}</td></tr>`).join("")}
        <tr><td colspan="5" class="right"><b>Total</b></td><td class="right"><b>${totSec.toLocaleString("en-IN")}</b></td><td class="right nowrap"><b>${fmtMoney(totAmt)}</b></td><td colspan="3"></td></tr>
      </tbody></table></div>`
      : `<div class="empty">No allottees captured yet. Click “Add Allottee” to record the persons receiving securities in this placement.</div>`}`;
  }

  function openAllotteeModal(t, idx) {
    const m = t.master || (t.master = emptyMaster());
    const x = (idx != null && m.allottees[idx]) ? m.allottees[idx] : { cls: m.capType || "Preference", faceValue: m.faceValue, premium: m.premium };
    const f = (id, label, val, type) => `<div class="field"><label>${esc(label)}</label><input id="${id}" ${type ? `type="${type}"` : ""} value="${esc(val == null ? "" : val)}"></div>`;
    modal(idx != null ? "Edit Allottee" : "Add Allottee", `
      <div class="form-grid">
        <div class="field full"><label>Name of allottee</label><input id="al_name" value="${esc(x.name || "")}"></div>
        <div class="field full"><label>Address</label><input id="al_addr" value="${esc(x.address || "")}"></div>
        ${f("al_email", "Email", x.email)}
        ${f("al_pan", "PAN", x.pan)}
        <div class="field"><label>Status</label><select id="al_status">${["Body Corporate","Individual","Body Corporate (FVCI)","Non-Resident","Other"].map(o=>`<option ${x.status===o?"selected":""}>${o}</option>`).join("")}</select></div>
        <div class="field"><label>Class of security</label><select id="al_cls"><option ${x.cls!=="Preference"?"selected":""}>Equity</option><option ${x.cls==="Preference"?"selected":""}>Preference</option></select></div>
        ${f("al_num", "No. of securities", x.numSecurities, "number")}
        ${f("al_fv", "Face value (₹)", x.faceValue, "number")}
        ${f("al_prem", "Premium (₹)", x.premium, "number")}
        ${f("al_amt", "Total amount (₹)", x.amount, "number")}
        ${f("al_pct", "% of post-placement capital", x.pctPost, "number")}
        ${f("al_from", "Distinctive No. — From", x.distFrom, "number")}
        ${f("al_to", "Distinctive No. — To", x.distTo, "number")}
      </div>
      <p class="hint">Tip: total amount = (face value + premium) × number of securities. Leave % blank if not yet computed.</p>
    `, [
      { label: "Cancel", cls: "btn-ghost", act: closeModal },
      { label: idx != null ? "Save" : "Add", cls: "btn-primary", act: () => {
        const g = id => $("#" + id).value;
        const rec = {
          name: g("al_name"), address: g("al_addr"), email: g("al_email"), pan: g("al_pan"),
          status: $("#al_status").value, cls: $("#al_cls").value, numSecurities: g("al_num"),
          faceValue: g("al_fv"), premium: g("al_prem"), amount: g("al_amt"), pctPost: g("al_pct"),
          distFrom: g("al_from"), distTo: g("al_to"),
        };
        if (!rec.name) { toast("Allottee name is required", "error"); return; }
        if (!m.allottees) m.allottees = [];
        if (idx != null) m.allottees[idx] = rec; else m.allottees.push(rec);
        audit(idx != null ? "Allottee updated" : "Allottee added", { entity: "Allottees", ref: t.txnRef, newValue: rec.name });
        save(); closeModal(); render(); toast("Allottee saved", "success");
      } },
    ], true);
  }

  /* ---- Import & Extract modal (offline) ---- */
  function openImportModal(t) {
    const SECTIONS = ["Overall", "Company", "Issue", "Investor", "Valuer", "Key Dates"];
    const draw = () => {
      const sec = state._impSection || "Overall";
      const all = state._impRows || null;
      const rows = all ? (sec === "Overall" ? all : all.filter(r => r.section === sec)) : null;
      const body = `
        <p class="hint">Upload a PDF, Word (.docx), Excel (.xlsx), or text/CSV/HTML file. The data is extracted <b>entirely in your browser</b> — no AI, no upload to any server. Review the values, then apply.</p>
        <div class="filters">
          <label class="muted">Populate section:</label>
          <select id="impSection">${SECTIONS.map(s => `<option ${sec === s ? "selected" : ""}>${s}</option>`).join("")}</select>
          <button class="btn btn-ghost btn-sm" id="impPick">⤒ Choose file…</button>
          <input type="file" id="impFile" accept=".pdf,.docx,.xlsx,.txt,.csv,.md,.html,.htm,.json" hidden>
          <span class="muted" id="impStatus">${state._impStatus || ""}</span>
        </div>
        ${rows ? (rows.length ? `<div class="table-wrap" style="max-height:340px;overflow:auto"><table class="data">
          <thead><tr><th>Apply</th><th>Section</th><th>Field</th><th>Extracted value (editable)</th></tr></thead>
          <tbody>${rows.map(r => {
            const gi = all.indexOf(r);
            return `<tr><td><input type="checkbox" data-imp-chk="${gi}" ${r.apply ? "checked" : ""}></td>
              <td><span class="pill">${esc(r.section)}</span></td><td>${esc(r.label)}</td>
              <td><input data-imp-val="${gi}" value="${esc(r.value)}" style="width:100%;padding:5px 7px;border:1px solid var(--border);border-radius:6px;background:var(--surface-2);color:var(--text);font-size:12px"></td></tr>`;
          }).join("")}</tbody></table></div>`
          : `<div class="empty">No recognizable fields found in this document${sec !== "Overall" ? " for the “" + esc(sec) + "” section" : ""}. Try a different file or section, or enter the details manually.</div>`)
          : `<div class="empty">Choose a file to extract details from.</div>`}
      `;
      const buttons = [{ label: "Close", cls: "btn-ghost", act: () => { state._impRows = null; state._impStatus = ""; closeModal(); } }];
      if (all && rows && rows.length) buttons.push({ label: "Apply to Master Data", cls: "btn-primary", act: () => {
        // sync edits from inputs
        $$("[data-imp-val]").forEach(inp => { state._impRows[+inp.dataset.impVal].value = inp.value; });
        $$("[data-imp-chk]").forEach(c => { state._impRows[+c.dataset.impChk].apply = c.checked; });
        const toApply = (sec === "Overall") ? state._impRows : state._impRows.filter(r => r.section === sec);
        const n = applyExtracted(t, toApply);
        audit("Data imported from document", { entity: "Master Data", ref: t.txnRef, newValue: `${n} field(s) from ${state._impName || "file"}` });
        state._impRows = null; state._impStatus = "";
        save(); closeModal(); render(); toast(`Applied ${n} field(s) from the document`, "success");
      } });
      modal("Import &amp; Extract from Document", body, buttons, true);

      $("#impSection").onchange = (e) => { state._impSection = e.target.value; draw(); };
      $("#impPick").onclick = () => $("#impFile").click();
      $$("[data-imp-chk]").forEach(c => c.onchange = () => { state._impRows[+c.dataset.impChk].apply = c.checked; });
      $$("[data-imp-val]").forEach(inp => inp.onchange = () => { state._impRows[+inp.dataset.impVal].value = inp.value; });
      $("#impFile").onchange = async (e) => {
        const file = e.target.files[0]; if (!file) return;
        state._impName = file.name; state._impStatus = `Reading ${file.name}…`; draw();
        try {
          const data = await extractFromFile(file);
          state._impRows = runExtraction(data);
          state._impStatus = `${state._impRows.length} field(s) found in ${file.name}` + (data.text.length < 30 ? " (little text — if this is a scanned PDF, it can't be read offline)" : "");
        } catch (err) {
          state._impRows = [];
          state._impStatus = err.message === "nostream" ? "This browser can't unzip Office files (needs DecompressionStream). Use a Chromium-based browser."
            : err.message === "notzip" ? "Could not read this file as a document." : "Extraction failed for this file.";
        }
        draw();
      };
    };
    state._impRows = null; state._impSection = "Overall"; state._impStatus = ""; state._impName = "";
    draw();
  }

  /* ---- Shareholders tab — detailed member register (Form MGT-1) ---- */
  function txnShareholdersView(t) {
    const m = t.master || emptyMaster();
    const members = m.members || [];
    const byClass = {};
    members.forEach(x => { (byClass[x.cls || "Equity"] = byClass[x.cls || "Equity"] || []).push(x); });
    const totalShares = members.reduce((s, x) => s + num(x.sharesHeld), 0);
    const sections = Object.keys(byClass).map(cls => {
      const list = byClass[cls];
      const tot = list.reduce((s, x) => s + num(x.sharesHeld), 0);
      return `<div class="card">
        <div class="card-head"><div><h3>${esc(cls)} Shareholders</h3><span class="sub">${list.length} member(s) · ${tot.toLocaleString("en-IN")} shares</span></div></div>
        <div class="table-wrap"><table class="data">
          <thead><tr><th>Folio</th><th>Name of member</th><th>Status</th><th>PAN</th><th class="right">Shares held</th><th>Distinctive Nos.</th><th>Member since</th><th></th></tr></thead>
          <tbody>${list.map(x => {
            const i = members.indexOf(x);
            return `<tr><td>${esc(x.folio || "")}</td><td>${esc(x.name || "")}${x.jointHolders ? "<br><small class='muted'>+ " + esc(x.jointHolders) + "</small>" : ""}</td>
              <td>${esc(x.status || "")}</td><td>${esc(x.pan || "")}</td><td class="right">${num(x.sharesHeld).toLocaleString("en-IN")}</td>
              <td class="nowrap">${x.distFrom || x.distTo ? esc(x.distFrom) + "–" + esc(x.distTo) : "—"}</td><td class="nowrap">${fmtDate(x.dateBecomingMember)}</td>
              <td class="right">${can("editTransaction") ? `<button class="btn btn-ghost btn-sm" data-member-edit="${i}">Edit</button><button class="btn btn-ghost btn-sm" data-member-del="${i}">✕</button>` : ""}</td></tr>`;
          }).join("")}</tbody>
        </table></div></div>`;
    }).join("");
    return `
    <div class="page-head"><div><h3>Shareholder Details — Register of Members</h3><div class="sub">Form MGT-1 (Sec 88) · ${members.length} member(s) · ${totalShares.toLocaleString("en-IN")} total shares</div></div>
      <div class="toolbar">
        ${can("editTransaction") ? `<button class="btn btn-primary" id="addMemberBtn">+ Add Shareholder</button>` : ""}
        <button class="btn btn-ghost" id="memberExport">⤓ CSV</button>
      </div></div>
    ${members.length ? sections : `<div class="empty">No shareholders captured yet. Click “Add Shareholder” to build the register, or generate Form MGT-1 from the Drafting tab.</div>`}`;
  }

  function openMemberModal(t, idx) {
    const m = t.master || (t.master = emptyMaster());
    const x = (idx != null && m.members[idx]) ? m.members[idx] : {};
    const f = (id, label, val, type) => `<div class="field"><label>${esc(label)}</label><input id="${id}" ${type ? `type="${type}"` : ""} value="${esc(val == null ? "" : val)}"></div>`;
    modal(idx != null ? "Edit Shareholder" : "Add Shareholder", `
      <h4 style="margin-bottom:8px">Personal details</h4>
      <div class="form-grid">
        ${f("mb_folio", "Folio No.", x.folio)}
        <div class="field"><label>Class of shares</label><select id="mb_cls"><option ${x.cls!=="Preference"?"selected":""}>Equity</option><option ${x.cls==="Preference"?"selected":""}>Preference</option></select></div>
        ${f("mb_name", "Name of member", x.name)}
        ${f("mb_joint", "Joint holders, if any", x.jointHolders)}
        <div class="field full">${`<label>Address / Registered address</label><input id="mb_addr" value="${esc(x.address||"")}">`}</div>
        ${f("mb_email", "E-mail Id", x.email)}
        ${f("mb_cin", "CIN / Registration No. (body corporate)", x.cinReg)}
        ${f("mb_fs", "Father's / Mother's / Spouse's name", x.fatherSpouse)}
        ${f("mb_status", "Status", x.status)}
        ${f("mb_occ", "Occupation", x.occupation)}
        ${f("mb_pan", "PAN No.", x.pan)}
        ${f("mb_nat", "Nationality", x.nationality)}
        ${f("mb_dom", "Date of becoming member", x.dateBecomingMember, "date")}
      </div>
      <h4 style="margin:14px 0 8px">Shareholding</h4>
      <div class="form-grid">
        ${f("mb_shares", "No. of shares held", x.sharesHeld, "number")}
        ${f("mb_nv", "Nominal value per share (₹)", x.nominalValue, "number")}
        ${f("mb_cert", "Share certificate No.", x.certificateNo)}
        ${f("mb_from", "Distinctive No. — From", x.distFrom, "number")}
        ${f("mb_to", "Distinctive No. — To", x.distTo, "number")}
        ${f("mb_amt", "Amount paid (₹)", x.amountPaid, "number")}
        ${f("mb_ben", "Beneficial owner (if any)", x.beneficialOwner)}
        ${f("mb_nom", "Nominee (if any)", x.nominee)}
        ${f("mb_cess", "Date of cessation of membership", x.dateCessation, "date")}
        <div class="field full">${`<label>Remarks</label><input id="mb_rem" value="${esc(x.remarks||"")}">`}</div>
      </div>
    `, [
      { label: "Cancel", cls: "btn-ghost", act: closeModal },
      { label: idx != null ? "Save" : "Add", cls: "btn-primary", act: () => {
        const g = id => $("#" + id).value;
        const rec = {
          folio: g("mb_folio"), cls: $("#mb_cls").value, name: g("mb_name"), jointHolders: g("mb_joint"),
          address: g("mb_addr"), email: g("mb_email"), cinReg: g("mb_cin"), fatherSpouse: g("mb_fs"),
          status: g("mb_status"), occupation: g("mb_occ"), pan: g("mb_pan"), nationality: g("mb_nat"),
          dateBecomingMember: g("mb_dom"), sharesHeld: g("mb_shares"), nominalValue: g("mb_nv"),
          certificateNo: g("mb_cert"), distFrom: g("mb_from"), distTo: g("mb_to"), amountPaid: g("mb_amt"),
          beneficialOwner: g("mb_ben"), nominee: g("mb_nom"), dateCessation: g("mb_cess"), remarks: g("mb_rem"),
        };
        if (!rec.name) { toast("Member name is required", "error"); return; }
        if (!m.members) m.members = [];
        if (idx != null) m.members[idx] = rec; else m.members.push(rec);
        audit(idx != null ? "Shareholder updated" : "Shareholder added", { entity: "Register of Members", ref: t.txnRef, newValue: rec.name });
        save(); closeModal(); render(); toast("Shareholder saved", "success");
      } },
    ], true);
  }

  /* ---- Drafting tab (document generator) ---- */
  function txnDraftingView(t) {
    const mode = state._draftMode || "library";
    return `
    <div class="page-head"><div><h3>Document Generation</h3><div class="sub">Generate documents in full from master data, or re-point a reference document.</div></div>
      <div class="toolbar">
        <button class="btn ${mode === "library" ? "btn-primary" : "btn-ghost"}" data-draftmode="library">Built-in documents</button>
        <button class="btn ${mode === "reference" ? "btn-primary" : "btn-ghost"}" data-draftmode="reference">From a reference document</button>
      </div></div>
    ${mode === "reference" ? draftReferencePane(t) : draftLibraryPane(t)}`;
  }

  function draftLibraryPane(t) {
    const cur = state._docType || "pas4";
    const html = genDoc(cur, t);
    const fields = [
      ["Company", t.company], ["CIN", t.cin], ["Investor", (t.master||{}).investorName],
      ["No. of securities", (t.master||{}).numSecurities], ["Price/security", fmtMoney((t.master||{}).pricePerShare)],
      ["Total amount", fmtMoney((t.master||{}).totalInvestment)], ["Total in words", (t.master||{}).totalInvestment ? inWords((t.master||{}).totalInvestment) + " Rupees" : ""],
      ["Valuer", ((t.master||{}).valuer||{}).name], ["Value/security", fmtMoney(((t.master||{}).valuer||{}).perShare)],
      ["Board date", fmtDate(((t.master||{}).dates||{}).boardMeeting)], ["EGM date", fmtDate(((t.master||{}).dates||{}).specialResolution)],
      ["Allotment date", fmtDate(((t.master||{}).dates||{}).allotment)], ["Today", fmtDate(nowISO())],
    ].filter(f => f[1] && String(f[1]) !== "—" && String(f[1]) !== "₹ NaN");
    return `
    <div class="grid-2">
      <div class="card" style="max-width:300px">
        <div class="card-head"><h3>Documents</h3></div>
        <div style="display:flex;flex-direction:column;gap:6px">
          ${DOC_TYPES.map(d => `<button class="btn ${d.key === cur ? "btn-primary" : "btn-ghost"}" data-doctype="${d.key}" style="text-align:left">${esc(d.name)}</button>`).join("")}
        </div>
        <div class="divider"></div>
        <div class="card-head"><h3 style="font-size:13px">Insert a detail</h3></div>
        <p class="hint">Click to drop the actual value into the document at your cursor.</p>
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          ${fields.map(f => `<button class="btn btn-ghost btn-sm" data-insert="${esc(f[1])}" title="${esc(f[1])}">${esc(f[0])}</button>`).join("")}
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h3>Generated Document</h3>
          <div class="toolbar">
            <button class="btn btn-ghost btn-sm" id="docRegen">↻ Regenerate</button>
            <button class="btn btn-ghost btn-sm" id="docCopy">⧉ Copy</button>
            <button class="btn btn-ghost btn-sm" id="docPdf">⤓ PDF</button>
            <button class="btn btn-accent btn-sm" id="docWord">⤓ Word</button>
          </div></div>
        <div id="docEditor" contenteditable="true" spellcheck="false"
          style="border:1px solid var(--border);border-radius:8px;padding:22px;background:#fff;color:#16202f;min-height:420px;max-height:560px;overflow:auto;outline:none;line-height:1.55">${html}</div>
        <p class="hint">This document is fully editable — click inside and type. Blanks shown as “__________” are details not yet in the master data; fill them in Master Data or type directly here.</p>
      </div>
    </div>`;
  }

  function refRow(p, i) {
    return `<div class="flex" style="gap:6px;margin-bottom:5px" data-refrow="${i}">
      <input class="ref-old" value="${esc(p.old || "")}" placeholder="old value in the document" style="flex:1;padding:6px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface-2);color:var(--text);font-size:12px">
      <span class="muted">→</span>
      <input class="ref-new" value="${esc(p.neu || "")}" placeholder="this matter's value" style="flex:1;padding:6px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface-2);color:var(--text);font-size:12px">
      <button class="icon-btn" data-refdel="${i}" title="Remove" style="width:30px;height:30px;font-size:14px">✕</button>
    </div>`;
  }

  function draftReferencePane(t) {
    const candidates = DB.transactions.filter(x => x.id !== t.id);
    const srcId = state._refSource || (candidates[0] && candidates[0].id) || "";
    const src = DB.transactions.find(x => x.id === srcId);
    const pairs = state._refPairs || (src ? buildRefPairs(src, t) : []);
    return `
    <div class="grid-2">
      <div class="card">
        <div class="card-head"><h3>Reference document</h3></div>
        <p class="hint">Paste a previous document (e.g. a past PAS-4) or upload a .txt / .html / .md file. The app finds the old details and swaps in <b>${esc(t.company)}</b>'s values.</p>
        <textarea id="refText" placeholder="Paste the reference document text here…" style="width:100%;min-height:200px;font-family:monospace;font-size:12px;border:1px solid var(--border);border-radius:8px;padding:10px;background:var(--surface-2);color:var(--text)">${esc(state._refText || "")}</textarea>
        <div class="flex" style="margin-top:8px;flex-wrap:wrap">
          <button class="btn btn-ghost btn-sm" id="refUpload">⤒ Upload file</button>
          <input type="file" id="refFile" accept=".txt,.html,.htm,.md,.docx,.pdf,.xlsx" hidden>
          <label class="muted">Old values are from:</label>
          <select id="refSource" style="padding:6px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text);font-size:12px">
            ${candidates.length ? candidates.map(x => `<option value="${x.id}" ${x.id === srcId ? "selected" : ""}>${esc(x.txnRef)} — ${esc(x.company)}</option>`).join("") : `<option value="">(no other matter)</option>`}
          </select>
        </div>
        <div class="divider"></div>
        <div class="spread"><h3 style="font-size:13px">Find → Replace <span class="hint">(auto-built from the source matter; edit freely)</span></h3>
          <div class="flex"><button class="btn btn-ghost btn-sm" id="refDetect">🔍 Detect IDs</button><button class="btn btn-ghost btn-sm" id="refAddRow">+ Row</button></div></div>
        <div id="refPairs" style="margin-top:8px;max-height:240px;overflow:auto">${pairs.length ? pairs.map((p, i) => refRow(p, i)).join("") : `<p class="muted">Select a source matter to auto-build the replacements, or add rows manually.</p>`}</div>
        <button class="btn btn-accent btn-block" id="refApply" style="margin-top:12px">⚙ Apply &amp; Generate</button>
      </div>
      <div class="card">
        <div class="card-head"><h3>Result</h3>
          <div class="toolbar">
            <button class="btn btn-ghost btn-sm" id="docCopy">⧉ Copy</button>
            <button class="btn btn-ghost btn-sm" id="docPdf">⤓ PDF</button>
            <button class="btn btn-accent btn-sm" id="docWord">⤓ Word</button>
          </div></div>
        <div id="docEditor" contenteditable="true" spellcheck="false"
          style="border:1px solid var(--border);border-radius:8px;padding:22px;background:#fff;color:#16202f;min-height:420px;max-height:560px;overflow:auto;outline:none;line-height:1.55">${state._refResult || `<p class="muted">Paste a reference document and click <b>Apply &amp; Generate</b> — the re-pointed document appears here, fully editable.</p>`}</div>
        <p class="hint">After applying, the document is fully editable. Review every replaced value before use.</p>
      </div>
    </div>`;
  }

  /* ---- Compliance Check tab ---- */
  function txnComplianceView(t) {
    const checks = runCompliance(t);
    const c = { pass: checks.filter(x => x.level === "pass").length, warn: checks.filter(x => x.level === "warn").length, fail: checks.filter(x => x.level === "fail").length };
    const icon = { pass: "✓", warn: "!", fail: "✕" };
    const cls = { pass: "green", warn: "amber", fail: "red" };
    return `
    <div class="page-head"><div><h3>Compliance Check</h3><div class="sub">Automated cross-checks of master data, dates &amp; applicability against the Act &amp; Rules</div></div>
      <div class="toolbar"><button class="btn btn-ghost" id="compRerun">↻ Re-run</button><button class="btn btn-ghost" id="compPdf">⤓ PDF</button></div></div>
    <div class="kpi-grid">
      <div class="kpi green"><span class="kpi-stripe"></span><div class="kpi-label">Passed</div><div class="kpi-value">${c.pass}</div></div>
      <div class="kpi amber"><span class="kpi-stripe"></span><div class="kpi-label">Warnings</div><div class="kpi-value">${c.warn}</div></div>
      <div class="kpi red"><span class="kpi-stripe"></span><div class="kpi-label">Failures</div><div class="kpi-value">${c.fail}</div></div>
    </div>
    <div class="table-wrap"><table class="data">
      <thead><tr><th>Result</th><th>Check</th><th>Finding</th><th>Reference</th></tr></thead>
      <tbody>${checks.map(x => `<tr>
        <td><span class="badge ${cls[x.level]}">${icon[x.level]} ${x.level.toUpperCase()}</span></td>
        <td><b>${esc(x.title)}</b></td><td>${esc(x.detail)}</td><td><span class="tag-law">${esc(x.ref)}</span></td></tr>`).join("")}</tbody>
    </table></div>
    <p class="hint">Automated checks are an aid, not a substitute for professional review. Verify every item against the bare Act, Rules and notifications as amended.</p>`;
  }

  function txnChecklistView(t) {
    let items = txnChecklist(t.id);
    // filter row
    const cat = state._clCat || "";
    const st = state._clStatus || "";
    if (cat) items = items.filter(i => i.cat === cat);
    if (st) items = items.filter(i => i.status === st);

    // Rendered in the firm's step order (array order), as a sequential timeline.
    const list = items.map(it => clItemHTML(it)).join("");

    return `
    <div class="filters">
      <select id="clCat"><option value="">All areas</option>${CATEGORIES.map(c => `<option value="${c.code}" ${cat===c.code?"selected":""}>${c.code} — ${esc(c.name)}</option>`).join("")}</select>
      <select id="clStatus"><option value="">All statuses</option>${CL_STATUS.map(s => `<option ${st===s?"selected":""}>${s}</option>`).join("")}</select>
      <span class="muted">${items.length} steps</span>
      <span style="margin-left:auto"></span>
      <button class="btn btn-ghost btn-sm" id="clExportCsv">⤓ CSV</button>
      <button class="btn btn-ghost btn-sm" id="clExportPdf">⤓ PDF</button>
    </div>
    ${list || `<div class="empty">No checklist items match the filter.</div>`}`;
  }

  function clItemHTML(it) {
    const od = isOverdue(it);
    const cls = it.status === "Completed" ? "completed" : od ? "overdue" : (it.status === "Pending Review" ? "pending" : "");
    const d = daysUntil(it.due);
    const due = it.status === "Completed" ? `<span class="muted">Done</span>`
      : od ? `<span class="badge red">Overdue ${Math.abs(d)}d</span>`
      : d != null && d <= 7 ? `<span class="badge amber">Due in ${d}d</span>`
      : `<span class="muted">${fmtDate(it.due)}</span>`;
    const docs = DB.documents.filter(dd => dd.itemId === it.id);
    const cmts = DB.comments.filter(cc => cc.itemId === it.id).length;
    const stepLabel = it.sno ? `Step ${esc(it.sno)}` : "Notice";
    const multiline = it.desc && it.desc.indexOf("\n") >= 0;
    return `<div class="cl-item ${cls}" data-item="${it.id}">
      <div class="cl-item-top">
        <input type="checkbox" class="cl-check" data-toggle="${it.id}" ${it.status === "Completed" ? "checked" : ""} ${can("updateChecklist") ? "" : "disabled"} title="Mark completed" />
        <div style="flex:1;min-width:0">
          <div class="spread"><div class="cl-req"><span class="pill">${stepLabel}</span> ${esc(it.req)}</div>${statusBadge(it.status)}</div>
          <div class="cl-meta">
            <span class="badge navy">${esc(catName(it.cat))}</span>
            <span class="tag-law">${esc(it.law)}</span>
            ${it.timeline && it.timeline !== "—" ? `<span class="pill">Timeline ${esc(it.timeline)}</span>` : ""}
            <span>ID: ${esc(it.clId)}</span>
            <span>👤 ${esc(userName(it.responsibleId))}</span>
            <span>📅 ${due}</span>
            ${docs.length ? `<span>📎 ${docs.length}</span>` : ""}
            ${cmts ? `<span>💬 ${cmts}</span>` : ""}
            ${it.risk ? `<span class="badge red">⚠ Risk</span>` : ""}
          </div>
          <div class="cl-desc" style="${multiline ? "white-space:pre-line" : ""}">${esc(it.desc)}</div>
          ${it.comment ? `<div class="cl-desc" style="margin-top:6px"><b>Note:</b> ${esc(it.comment)}</div>` : ""}
          <div class="cl-actions">
            ${can("updateChecklist") ? `<button class="btn btn-ghost btn-sm" data-edit="${it.id}">✎ Update</button>` : ""}
            ${can("uploadDocuments") ? `<button class="btn btn-ghost btn-sm" data-doc="${it.id}">📎 Documents (${docs.length})</button>` : ""}
            ${can("addComment") ? `<button class="btn btn-ghost btn-sm" data-cmt="${it.id}">💬 Notes (${cmts})</button>` : ""}
            ${can("submitForReview") ? `<button class="btn btn-ghost btn-sm" data-flow="${it.id}">⇪ ${esc(it.approvalStage)}</button>` : ""}
          </div>
        </div>
      </div>
    </div>`;
  }

  function txnDocsView(t) {
    const items = txnChecklist(t.id);
    const docs = DB.documents.filter(d => items.some(i => i.id === d.itemId));
    const dreqs = DB.docreqs.filter(d => d.txnId === t.id).sort((a, b) => a.sno - b.sno);
    const drDone = dreqs.filter(d => d.status === "Filed" || d.status === "Executed" || d.status === "Not Applicable").length;
    const canEditDr = can("uploadDocuments");
    const drStatusBadge = (s) => {
      const m = { "Filed": "green", "Executed": "blue", "Drafted": "amber", "Pending": "grey", "Not Applicable": "grey" };
      return `<span class="badge ${m[s] || "grey"}">${esc(s)}</span>`;
    };
    return `
    <div class="card">
      <div class="card-head"><div><h3>Documents Required</h3><div class="sub">Firm checklist of documents to be prepared / executed · ${drDone}/${dreqs.length} progressed</div></div>
        <button class="btn btn-ghost btn-sm" id="drExport">⤓ CSV</button></div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>#</th><th>Document Set</th><th>Prepared / Given by</th><th>Executed by</th><th>Status</th></tr></thead>
        <tbody>${dreqs.map(d => `<tr>
          <td>${d.sno}</td>
          <td style="white-space:pre-line;max-width:420px">${esc(d.doc)}</td>
          <td><span class="pill">${esc(d.preparedBy)}</span></td>
          <td><span class="pill">${esc(d.executedBy)}</span></td>
          <td>${canEditDr ? `<select data-dr="${d.id}" class="dr-status">${DOCREQ_STATUS.map(s => `<option ${d.status===s?"selected":""}>${s}</option>`).join("")}</select>` : drStatusBadge(d.status)}</td>
        </tr>`).join("")}</tbody>
      </table></div>
    </div>

    <div class="page-head"><div><h3>Uploaded Files</h3><div class="sub">${docs.length} files attached to checklist steps</div></div></div>
    ${docs.length ? `<div class="table-wrap"><table class="data">
      <thead><tr><th>File</th><th>Checklist Item</th><th>Version</th><th>Uploaded By</th><th>Date</th><th></th></tr></thead>
      <tbody>${docs.sort((a,b)=>b.uploadedAt.localeCompare(a.uploadedAt)).map(d => {
        const it = items.find(i => i.id === d.itemId);
        return `<tr><td>📄 ${esc(d.name)}<br><small class="muted">${(d.size/1024).toFixed(0)} KB</small></td>
        <td>${esc(it ? it.clId : "")}<br><small class="muted">${esc(it ? it.req.slice(0,46) : "")}…</small></td>
        <td><span class="pill">v${d.version}</span></td><td>${esc(userName(d.uploadedBy))}</td><td class="nowrap">${fmtDateTime(d.uploadedAt)}</td>
        <td class="right nowrap"><button class="btn btn-ghost btn-sm" data-view-doc="${d.id}">View</button>
        ${can("deleteDocuments") ? `<button class="btn btn-ghost btn-sm" data-del-doc="${d.id}">Delete</button>` : ""}</td></tr>`;
      }).join("")}</tbody></table></div>` : `<div class="empty">No documents uploaded yet. Open a checklist item to attach files.</div>`}`;
  }

  function txnApprovalsView(t) {
    const items = txnChecklist(t.id);
    const flows = items.filter(i => i.approvalStage && i.approvalStage !== "Draft");
    const appr = DB.approvals.filter(a => items.some(i => i.id === a.itemId));
    return `
    <div class="page-head"><div><h3>Approval Workflow</h3><div class="sub">Draft → Submitted → Reviewed → Approved</div></div></div>
    ${flows.length ? `<div class="table-wrap"><table class="data">
      <thead><tr><th>Item</th><th>Requirement</th><th>Stage</th><th>Approver</th><th>Decision Date</th><th>Remarks</th><th></th></tr></thead>
      <tbody>${flows.map(it => {
        const last = appr.filter(a => a.itemId === it.id).slice(-1)[0];
        return `<tr><td>${esc(it.clId)}</td><td>${esc(it.req.slice(0,60))}…</td><td>${statusBadge(it.approvalStage)}</td>
        <td>${last ? esc(userName(last.actorId)) : "—"}</td><td class="nowrap">${last ? fmtDateTime(last.ts) : "—"}</td>
        <td>${last ? esc(last.remarks || "—") : "—"}</td>
        <td class="right">${can("approveItems") && it.approvalStage !== "Approved" ? `<button class="btn btn-ghost btn-sm" data-flow="${it.id}">Action</button>` : ""}</td></tr>`;
      }).join("")}</tbody></table></div>` : `<div class="empty">No items are in the approval workflow yet. Submit a checklist item for review from its <b>Update</b> panel.</div>`}`;
  }

  function txnTimelineView(t) {
    const evs = DB.audit.filter(a => a.ref === t.txnRef).slice().reverse();
    return `<div class="card">
      <div class="card-head"><h3>Activity Timeline — ${esc(t.txnRef)}</h3><button class="btn btn-ghost btn-sm" id="tlExport">⤓ PDF</button></div>
      ${evs.length ? `<div class="timeline">${evs.map(a => `<div class="tl-item">
        <div class="tl-time">${fmtDateTime(a.ts)} · ${esc(a.userName)} (${esc(a.userRole)})</div>
        <div class="tl-text"><b>${esc(a.action)}</b>${a.oldValue || a.newValue ? ` — <span class="muted">${esc(a.oldValue)||"∅"} → ${esc(a.newValue)||"∅"}</span>` : ""}</div>
      </div>`).join("")}</div>` : `<div class="empty">No activity recorded for this transaction.</div>`}
    </div>`;
  }

  function bindTxnDetail() {
    const t = DB.transactions.find(x => x.id === state.txnId);
    $("#backTxns") && ($("#backTxns").onclick = () => go("transactions", { txnId: null }));
    $("#editTxnBtn") && ($("#editTxnBtn").onclick = () => openTxnModal(t));
    $("#delTxnBtn") && ($("#delTxnBtn").onclick = () => deleteTxn(t));
    $$(".section-tabs [data-tab]").forEach(b => b.onclick = () => { state.txnTab = b.dataset.tab; render(); });

    // checklist interactions
    $("#clCat") && ($("#clCat").onchange = e => { state._clCat = e.target.value; render(); });
    $("#clStatus") && ($("#clStatus").onchange = e => { state._clStatus = e.target.value; render(); });
    $$("[data-toggle]").forEach(cb => cb.onchange = () => toggleComplete(cb.dataset.toggle, cb.checked));
    $$("[data-edit]").forEach(b => b.onclick = () => openChecklistModal(b.dataset.edit));
    $$("[data-doc]").forEach(b => b.onclick = () => openDocModal(b.dataset.doc));
    $$("[data-cmt]").forEach(b => b.onclick = () => openCommentModal(b.dataset.cmt));
    $$("[data-flow]").forEach(b => b.onclick = () => openFlowModal(b.dataset.flow));
    $("#clExportCsv") && ($("#clExportCsv").onclick = () => exportChecklistCSV(t));
    $("#clExportPdf") && ($("#clExportPdf").onclick = () => exportChecklistPDF(t));

    // docs
    $$("[data-view-doc]").forEach(b => b.onclick = () => viewDoc(b.dataset.viewDoc));
    $$("[data-del-doc]").forEach(b => b.onclick = () => deleteDoc(b.dataset.delDoc));
    $$("select.dr-status").forEach(sel => sel.onchange = () => setDocReqStatus(sel.dataset.dr, sel.value));

    // master data
    $("#importDocBtn") && ($("#importDocBtn").onclick = () => openImportModal(t));
    $("#editMasterBtn") && ($("#editMasterBtn").onclick = () => openMasterModal(t));
    $("#editDirsBtn") && ($("#editDirsBtn").onclick = () => openDirectorsModal(t));
    $("#editShBtn") && ($("#editShBtn").onclick = () => openShareholdersModal(t));
    $("#masterExport") && ($("#masterExport").onclick = () => exportMasterCSV(t));

    // allottees
    $("#addAllotteeBtn") && ($("#addAllotteeBtn").onclick = () => openAllotteeModal(t, null));
    $$("[data-allottee-edit]").forEach(b => b.onclick = () => openAllotteeModal(t, +b.dataset.allotteeEdit));
    $$("[data-allottee-del]").forEach(b => b.onclick = () => {
      const i = +b.dataset.allotteeDel; const a = (t.master.allottees || [])[i];
      confirmModal("Remove allottee?", `Remove ${esc(a ? a.name : "this allottee")} from this placement?`, () => {
        t.master.allottees.splice(i, 1); audit("Allottee removed", { entity: "Allottees", ref: t.txnRef, oldValue: a ? a.name : "" });
        save(); closeModal(); render(); toast("Allottee removed", "info");
      });
    });
    $("#allotteeExport") && ($("#allotteeExport").onclick = () => exportAllotteesCSV(t));

    // shareholders register
    $("#addMemberBtn") && ($("#addMemberBtn").onclick = () => openMemberModal(t, null));
    $$("[data-member-edit]").forEach(b => b.onclick = () => openMemberModal(t, +b.dataset.memberEdit));
    $$("[data-member-del]").forEach(b => b.onclick = () => {
      const i = +b.dataset.memberDel; const mem = (t.master.members || [])[i];
      confirmModal("Remove shareholder?", `Remove ${esc(mem ? mem.name : "this member")} from the register?`, () => {
        t.master.members.splice(i, 1); audit("Shareholder removed", { entity: "Register of Members", ref: t.txnRef, oldValue: mem ? mem.name : "" });
        save(); closeModal(); render(); toast("Shareholder removed", "info");
      });
    });
    $("#memberExport") && ($("#memberExport").onclick = () => exportMembersCSV(t));

    // drafting — mode toggle
    $$("[data-draftmode]").forEach(b => b.onclick = () => { state._draftMode = b.dataset.draftmode; render(); });

    if ($("#docEditor")) {
      const ed = $("#docEditor");
      const docName = (DOC_TYPES.find(d => d.key === (state._docType || "pas4")) || {}).name || "Document";
      // library-mode controls (absent in reference mode)
      $$("[data-doctype]").forEach(b => b.onclick = () => { state._docType = b.dataset.doctype; render(); });
      $("#docRegen") && ($("#docRegen").onclick = () => { render(); toast("Document regenerated from master data", "success"); });
      $$("[data-insert]").forEach(b => b.onclick = () => { ed.focus(); insertAtCursor(ed, b.dataset.insert); });
      // common export controls
      $("#docCopy") && ($("#docCopy").onclick = () => {
        const sel = window.getSelection(); const r = document.createRange();
        r.selectNodeContents(ed); sel.removeAllRanges(); sel.addRange(r);
        try { document.execCommand("copy"); toast("Document copied to clipboard", "success"); } catch (e) { toast("Copy failed — select and copy manually", "error"); }
        sel.removeAllRanges();
      });
      $("#docPdf") && ($("#docPdf").onclick = () => exportPDF(t.txnRef + " — " + docName, ed.innerHTML));
      $("#docWord") && ($("#docWord").onclick = () => exportWord(t.txnRef + "_" + (state._docType || "doc"), ed.innerHTML));
    }

    // drafting — reference-document mode
    if ($("#refText")) {
      const readPairs = () => $$("#refPairs [data-refrow]").map(row => ({
        old: $(".ref-old", row).value, neu: $(".ref-new", row).value,
      })).filter(p => p.old || p.neu);
      $("#refText").oninput = debounce(e => { state._refText = e.target.value; }, 200);
      $("#refUpload").onclick = () => $("#refFile").click();
      $("#refFile").onchange = async (e) => { const f = e.target.files[0]; if (!f) return;
        toast(`Reading ${f.name}…`, "info");
        try { const data = await extractFromFile(f); state._refText = data.text || ""; render(); toast(`Loaded ${f.name}`, "success"); }
        catch (err) { toast("Couldn't read that file — try .txt/.html or paste the text", "error"); }
      };
      $("#refSource").onchange = (e) => {
        state._refSource = e.target.value; state._refText = $("#refText").value;
        const src = DB.transactions.find(x => x.id === e.target.value);
        state._refPairs = src ? buildRefPairs(src, t) : []; render();
      };
      $("#refAddRow").onclick = () => { state._refText = $("#refText").value; state._refPairs = readPairs().concat([{ old: "", neu: "" }]); render(); };
      $("#refDetect").onclick = () => {
        state._refText = $("#refText").value;
        if (!state._refText.trim()) { toast("Paste or upload a reference document first", "error"); return; }
        const existing = readPairs(); const have = new Set(existing.map(p => p.old));
        const det = detectIdentifiers(state._refText, t).filter(p => !have.has(p.old));
        state._refPairs = existing.concat(det); render();
        toast(det.length ? `Detected ${det.length} identifier(s) — review the new rows` : "No new identifiers found", det.length ? "success" : "info");
      };
      $$("[data-refdel]").forEach(b => b.onclick = () => { state._refText = $("#refText").value; const p = readPairs(); p.splice(+b.dataset.refdel, 1); state._refPairs = p; render(); });
      $("#refApply").onclick = () => {
        const text = $("#refText").value.trim();
        if (!text) { toast("Paste or upload a reference document first", "error"); return; }
        const pairs = readPairs();
        const { out, count } = applyRefReplace(text, pairs);
        state._refText = text; state._refPairs = pairs; state._refResult = refTextToHtml(out);
        audit("Reference document re-pointed", { entity: "Drafting", ref: t.txnRef, newValue: `${count} replacement(s)` });
        render();
        toast(`Applied ${count} replacement(s) — review the result`, count ? "success" : "info");
      };
    }

    // compliance
    $("#compRerun") && ($("#compRerun").onclick = () => { render(); toast("Compliance re-checked", "info"); });
    $("#compPdf") && ($("#compPdf").onclick = () => {
      const checks = runCompliance(t);
      const rows = [["Result", "Check", "Finding", "Reference"]];
      checks.forEach(x => rows.push([x.level.toUpperCase(), x.title, x.detail, x.ref]));
      exportPDF("Compliance Check " + t.txnRef, `<h2>${esc(t.company)} — Compliance Check</h2>` + tableToHTML(rows));
    });
    $("#drExport") && ($("#drExport").onclick = () => {
      const rows = [["#", "Document Set", "Prepared/Given by", "Executed by", "Status"]];
      DB.docreqs.filter(d => d.txnId === t.id).sort((a,b)=>a.sno-b.sno).forEach(d => rows.push([d.sno, d.doc, d.preparedBy, d.executedBy, d.status]));
      exportCSV("Documents_Required_" + t.txnRef, rows); toast("Documents list exported", "success");
    });
    $("#tlExport") && ($("#tlExport").onclick = () => {
      const evs = DB.audit.filter(a => a.ref === t.txnRef).slice().reverse();
      const rows = [["Timestamp","User","Role","Action","Old","New"]];
      evs.forEach(a => rows.push([fmtDateTime(a.ts), a.userName, a.userRole, a.action, a.oldValue, a.newValue]));
      exportPDF("Activity Timeline " + t.txnRef, "<h2>"+esc(t.txnRef)+" — Activity Timeline</h2>" + tableToHTML(rows));
    });
  }

  function exportChecklistCSV(t) {
    const rows = [["Step","Checklist ID","Area","Requirement","Timeline","Law/Reference","Responsible","Due","Status","Approval","Remarks","Risk"]];
    txnChecklist(t.id).forEach(i => rows.push([i.sno || "Notice", i.clId, catName(i.cat), i.req, i.timeline, i.law, userName(i.responsibleId), i.due, i.status, i.approvalStage, i.remarks, i.risk]));
    exportCSV("Checklist_" + t.txnRef, rows); toast("Checklist exported", "success");
  }
  function exportChecklistPDF(t) {
    const rows = [["Step","Requirement","Timeline","Law","Responsible","Due","Status"]];
    txnChecklist(t.id).forEach(i => rows.push([i.sno || "Notice", i.req, i.timeline, i.law, userName(i.responsibleId), fmtDate(i.due), i.status]));
    exportPDF("Compliance Checklist " + t.txnRef,
      `<h2>${esc(t.company)} — ${esc(t.txnRef)}</h2><div class="meta">${esc(t.client)} · ${esc(t.securityType)} · ${fmtMoney(t.amount)} · ${txnProgress(t.id)}% complete</div>` + tableToHTML(rows));
  }
  function catName(code) { const c = CATEGORIES.find(x => x.code === code); return c ? c.name : code; }

  /* ---- Master data: modal, export, template loading ---- */
  function exportMasterCSV(t) {
    const m = t.master || emptyMaster(); const v = m.valuer || {}; const cap = capitalPosition(m);
    const rows = [["Particulars", "Details"],
      ["Name of the Company", t.company], ["CIN", t.cin], ["Registered Office", m.regdOffice],
      ["Authorized Capital", m.authCapital], ["Paid-up Capital (prior)", m.paidUpCapital],
      ["Paid-up Capital (post PP)", cap.postAmt],
      ["Proposed Issue", m.proposedIssue], ["Security Type", t.securityType], ["No. of Securities", m.numSecurities],
      ["Price per Security", m.pricePerShare], ["Face Value", m.faceValue], ["Premium", m.premium],
      ["Total Investment", m.totalInvestment],
      ["Investor Name", m.investorName], ["Investor Address", m.investorAddress],
      ["Investor Email", m.investorEmail], ["Investor PAN", m.investorPAN], ["Bank Account", m.bankAccount],
      ["Valuer", v.name], ["IBBI Reg.", v.ibbi], ["Valuer PAN", v.pan], ["Valuation Method", v.method],
      ["Value per Security", v.perShare], ["Report Date", v.reportDate], ["Relevant Date", v.relevantDate]];
    exportCSV("MasterData_" + t.txnRef, rows); toast("Master data exported", "success");
  }
  function exportAllotteesCSV(t) {
    const rows = [["Name", "Address", "Email", "PAN", "Status", "Class", "No. of securities", "Face value", "Premium", "Amount", "% post-PP", "Distinctive From", "Distinctive To"]];
    ((t.master || {}).allottees || []).forEach(x => rows.push([x.name, x.address, x.email, x.pan, x.status, x.cls, x.numSecurities, x.faceValue, x.premium, x.amount, x.pctPost, x.distFrom, x.distTo]));
    exportCSV("Allottees_" + t.txnRef, rows); toast("Allottees exported", "success");
  }
  function exportMembersCSV(t) {
    const rows = [["Folio", "Class", "Name", "Joint Holders", "Address", "Email", "CIN/Reg", "Father/Spouse", "Status", "Occupation", "PAN", "Nationality", "Date of becoming member", "Shares held", "Nominal value", "Certificate No", "Distinctive From", "Distinctive To", "Amount paid", "Beneficial owner", "Nominee", "Date of cessation", "Remarks"]];
    ((t.master || {}).members || []).forEach(x => rows.push([x.folio, x.cls, x.name, x.jointHolders, x.address, x.email, x.cinReg, x.fatherSpouse, x.status, x.occupation, x.pan, x.nationality, x.dateBecomingMember, x.sharesHeld, x.nominalValue, x.certificateNo, x.distFrom, x.distTo, x.amountPaid, x.beneficialOwner, x.nominee, x.dateCessation, x.remarks]));
    exportCSV("RegisterOfMembers_" + t.txnRef, rows); toast("Register exported", "success");
  }
  function exportWord(name, innerHTML) {
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8">
      <style>body{font-family:'Times New Roman',serif;font-size:12pt} table{border-collapse:collapse;width:100%} td,th{border:1px solid #000;padding:5px} h2,h3{font-family:Arial}</style></head>
      <body>${innerHTML}</body></html>`;
    downloadBlob(name + ".doc", html, "application/msword");
    audit("Document drafted (Word)", { entity: "Drafting", newValue: name });
  }
  function openMasterModal(t) {
    const m = t.master || emptyMaster(); const v = m.valuer || {}; const d = m.dates || {};
    const f = (id, label, val, type) => `<div class="field"><label>${esc(label)}</label><input id="${id}" ${type ? `type="${type}"` : ""} value="${esc(val == null ? "" : val)}"></div>`;
    const ta = (id, label, val) => `<div class="field full"><label>${esc(label)}</label><textarea id="${id}">${esc(val || "")}</textarea></div>`;
    modal("Edit Master Data", `
      <h4 style="margin-bottom:8px">Company &amp; Issue</h4>
      <div class="form-grid">
        ${ta("md_regd", "Registered Office", m.regdOffice)}
        ${f("md_auth", "Authorized Capital (₹)", m.authCapital, "number")}
        ${f("md_paid", "Paid-up Capital prior (₹)", m.paidUpCapital, "number")}
        ${f("md_issue", "Proposed Issue", m.proposedIssue)}
        <div class="field"><label>Capital Class</label><select id="md_class">${["Equity","Preference"].map(o=>`<option ${m.capType===o?"selected":""}>${o}</option>`).join("")}</select></div>
        ${f("md_num", "No. of Securities", m.numSecurities, "number")}
        ${f("md_price", "Price per Security (₹)", m.pricePerShare, "number")}
        ${f("md_fv", "Face Value (₹)", m.faceValue, "number")}
        ${f("md_prem", "Premium (₹)", m.premium, "number")}
        ${f("md_total", "Total Investment (₹)", m.totalInvestment, "number")}
      </div>
      <h4 style="margin:14px 0 8px">Investor &amp; Bank</h4>
      <div class="form-grid">
        ${ta("md_invname", "Investor Name", m.investorName)}
        ${ta("md_invaddr", "Investor Address", m.investorAddress)}
        ${f("md_invemail", "Investor Email", m.investorEmail)}
        ${f("md_invpan", "Investor PAN", m.investorPAN)}
        ${ta("md_bank", "Bank Account (separate, scheduled bank)", m.bankAccount)}
      </div>
      <h4 style="margin:14px 0 8px">Company Particulars (for PAS-4)</h4>
      <div class="form-grid">
        ${f("md_email", "Company Email", m.email)}
        ${f("md_web", "Website", m.website)}
        ${f("md_contact", "Contact No.", m.contact)}
        ${f("md_incorp", "Date of Incorporation", m.incorporationDate, "date")}
        ${f("md_reg", "Registrar of the Issue", m.registrar)}
        ${f("md_aud", "Statutory Auditors", m.auditors)}
        <div class="field"><label>Consideration</label><select id="md_cons"><option value="cash" ${m.considerationType!=="other"?"selected":""}>Cash</option><option value="other" ${m.considerationType==="other"?"selected":""}>Other than cash</option></select></div>
        ${f("md_serial", "Offer Serial No.", m.serialNo)}
        ${f("md_prempre", "Securities Premium — before Offer (₹)", m.premiumPre, "number")}
        ${f("md_prempost", "Securities Premium — after Offer (₹)", m.premiumPost, "number")}
        ${ta("md_business", "Business of the Company", m.business)}
        ${ta("md_consdesc", "Consideration description (if other than cash)", m.considerationDesc)}
      </div>
      <h4 style="margin:14px 0 8px">Compliance / Nodal Officer</h4>
      <div class="form-grid">
        ${f("md_off_name", "Name", (m.officer||{}).name)}
        ${f("md_off_desig", "Designation", (m.officer||{}).designation)}
        ${f("md_off_phone", "Phone", (m.officer||{}).phone)}
        ${f("md_off_email", "Email", (m.officer||{}).email)}
        ${ta("md_off_addr", "Address", (m.officer||{}).address)}
      </div>
      <h4 style="margin:14px 0 8px">Prior Capital (Equity / Preference shares — for post-PP derivation)</h4>
      <div class="form-grid">
        ${f("md_eq_sh", "Equity — No. of Shares", (m.capPrior[0]||{}).shares, "number")}
        ${f("md_eq_fv", "Equity — Face Value", (m.capPrior[0]||{}).fv, "number")}
        ${f("md_pf_sh", "Preference — No. of Shares", (m.capPrior[1]||{}).shares, "number")}
        ${f("md_pf_fv", "Preference — Face Value", (m.capPrior[1]||{}).fv, "number")}
        ${f("md_auth_eq", "Authorized Equity — Shares", (m.capAuthorized[0]||{}).shares, "number")}
        ${f("md_auth_eqfv", "Authorized Equity — FV", (m.capAuthorized[0]||{}).fv, "number")}
        ${f("md_auth_pf", "Authorized Preference — Shares", (m.capAuthorized[1]||{}).shares, "number")}
        ${f("md_auth_pffv", "Authorized Preference — FV", (m.capAuthorized[1]||{}).fv, "number")}
      </div>
      <h4 style="margin:14px 0 8px">Valuation &amp; Valuer</h4>
      <div class="form-grid">
        ${f("md_vname", "Valuer Name", v.name)}
        ${f("md_vibbi", "IBBI Registration No.", v.ibbi)}
        ${f("md_vpan", "Valuer PAN", v.pan)}
        ${f("md_vmethod", "Method of Valuation", v.method)}
        ${f("md_vps", "Value per Security (₹)", v.perShare, "number")}
        ${f("md_vdate", "Date of Report", v.reportDate, "date")}
        ${f("md_vrel", "Relevant Date of Valuation", v.relevantDate)}
        ${f("md_vmember", "Member of ICAI/ICSI/ICWAI", v.memberBody)}
        ${f("md_vudin", "ICAI UDIN", v.udin)}
      </div>
      <h4 style="margin:14px 0 8px">Key Dates / Actual Events <span class="hint">— drive the statutory date-window compliance checks</span></h4>
      <div class="form-grid">
        ${f("md_d_board", "Board Meeting (offer approval)", d.boardMeeting, "date")}
        ${f("md_d_sr", "Special Resolution / EGM", d.specialResolution, "date")}
        ${f("md_d_mgt14", "MGT-14 filed", d.mgt14Filed, "date")}
        ${f("md_d_offer", "Offer letter (PAS-4) issued", d.offerLetter, "date")}
        ${f("md_d_money", "Application money received", d.moneyReceipt, "date")}
        ${f("md_d_allot", "Allotment", d.allotment, "date")}
        ${f("md_d_pas3", "PAS-3 filed", d.pas3Filed, "date")}
        ${f("md_d_certs", "Share certificates issued", d.shareCerts, "date")}
        ${f("md_d_fcgpr", "FC-GPR filed (if non-resident)", d.fcGpr, "date")}
      </div>
    `, [
      { label: "Cancel", cls: "btn-ghost", act: closeModal },
      { label: "Save Master Data", cls: "btn-primary", act: () => {
        const g = id => $("#" + id).value;
        const nm = {
          regdOffice: g("md_regd"), authCapital: g("md_auth"), paidUpCapital: g("md_paid"),
          proposedIssue: g("md_issue"), capType: $("#md_class").value, numSecurities: g("md_num"),
          pricePerShare: g("md_price"), faceValue: g("md_fv"), premium: g("md_prem"), totalInvestment: g("md_total"),
          investorName: g("md_invname"), investorAddress: g("md_invaddr"), investorEmail: g("md_invemail"),
          investorPAN: g("md_invpan"), bankAccount: g("md_bank"),
          capAuthorized: [{ type: "Equity", shares: g("md_auth_eq"), fv: g("md_auth_eqfv") }, { type: "Preference", shares: g("md_auth_pf"), fv: g("md_auth_pffv") }],
          capPrior: [{ type: "Equity", shares: g("md_eq_sh"), fv: g("md_eq_fv") }, { type: "Preference", shares: g("md_pf_sh"), fv: g("md_pf_fv") }],
          valuer: { name: g("md_vname"), ibbi: g("md_vibbi"), pan: g("md_vpan"), method: g("md_vmethod"),
            perShare: g("md_vps"), reportDate: g("md_vdate"), relevantDate: g("md_vrel"),
            memberBody: g("md_vmember"), udin: g("md_vudin"), email: v.email || "", mobile: v.mobile || "",
            membershipNo: v.membershipNo || "", udinIssued: v.udinIssued || "" },
          dates: { boardMeeting: g("md_d_board"), specialResolution: g("md_d_sr"), mgt14Filed: g("md_d_mgt14"),
            offerLetter: g("md_d_offer"), moneyReceipt: g("md_d_money"), allotment: g("md_d_allot"),
            pas3Filed: g("md_d_pas3"), shareCerts: g("md_d_certs"), fcGpr: g("md_d_fcgpr") },
          email: g("md_email"), website: g("md_web"), contact: g("md_contact"), incorporationDate: g("md_incorp"),
          registrar: g("md_reg"), auditors: g("md_aud"), considerationType: $("#md_cons").value,
          considerationDesc: g("md_consdesc"), serialNo: g("md_serial"), business: g("md_business"),
          premiumPre: g("md_prempre"), premiumPost: g("md_prempost"),
          offerValidityDays: m.offerValidityDays || 30,
          officer: { name: g("md_off_name"), designation: g("md_off_desig"), phone: g("md_off_phone"), email: g("md_off_email"), address: g("md_off_addr") },
          // preserve the repeatable tables (edited via their own dialogs)
          directors: m.directors || [], shareholders: m.shareholders || [],
        };
        t.master = nm;
        audit("Master data updated", { entity: "Master Data", ref: t.txnRef, newValue: t.company });
        save(); closeModal(); render(); toast("Master data saved", "success");
      } },
    ], true);
  }

  // ---- Directors & KMPs editor (repeatable rows) ----
  function openDirectorsModal(t) {
    const m = t.master || (t.master = emptyMaster());
    const dirRow = (x, i) => `<div class="form-grid" data-dirow="${i}" style="border:1px solid var(--border);border-radius:8px;padding:10px;margin-bottom:8px">
      <div class="field"><label>Name</label><input class="dr-name" value="${esc(x.name || "")}"></div>
      <div class="field"><label>Designation</label><input class="dr-desig" value="${esc(x.designation || "")}"></div>
      <div class="field full"><label>Address</label><input class="dr-addr" value="${esc(x.address || "")}"></div>
      <div class="field"><label>DIN</label><input class="dr-din" value="${esc(x.din || "")}"></div>
      <div class="field"><label>Occupation</label><input class="dr-occ" value="${esc(x.occupation || "")}"></div>
      <div class="field"><label>&nbsp;</label><button class="btn btn-ghost btn-sm" data-dirdel="${i}">✕ Remove</button></div>
    </div>`;
    const draw = () => {
      const rows = (state._dirsEdit || []);
      modal("Directors & Key Managerial Personnel", `
        <div id="dirRows">${rows.length ? rows.map(dirRow).join("") : `<p class="muted">No directors yet — add one below.</p>`}</div>
        <button class="btn btn-ghost btn-sm" id="dirAdd">+ Add director</button>`, [
        { label: "Cancel", cls: "btn-ghost", act: () => { state._dirsEdit = null; closeModal(); } },
        { label: "Save", cls: "btn-primary", act: () => {
          m.directors = readDirRows(); state._dirsEdit = null;
          audit("Directors updated", { entity: "Master Data", ref: t.txnRef, newValue: m.directors.length + " director(s)" });
          save(); closeModal(); render(); toast("Directors saved", "success");
        } },
      ], true);
      $("#dirAdd").onclick = () => { state._dirsEdit = readDirRows().concat([{ name: "", designation: "", address: "", din: "", occupation: "" }]); draw(); };
      $$("[data-dirdel]").forEach(b => b.onclick = () => { const r = readDirRows(); r.splice(+b.dataset.dirdel, 1); state._dirsEdit = r; draw(); });
    };
    function readDirRows() {
      return $$("#dirRows [data-dirow]").map(row => ({
        name: $(".dr-name", row).value, designation: $(".dr-desig", row).value,
        address: $(".dr-addr", row).value, din: $(".dr-din", row).value, occupation: $(".dr-occ", row).value,
      })).filter(x => x.name || x.din);
    }
    state._dirsEdit = (m.directors || []).map(x => ({ ...x }));
    draw();
  }

  // ---- Shareholding pattern editor (pre / post) ----
  function openShareholdersModal(t) {
    const m = t.master || (t.master = emptyMaster());
    const shRow = (x, i) => `<div class="form-grid" data-shrow="${i}" style="border:1px solid var(--border);border-radius:8px;padding:10px;margin-bottom:8px">
      <div class="field"><label>Class</label><select class="sh-cls"><option ${x.cls!=="Preference"?"selected":""}>Equity</option><option ${x.cls==="Preference"?"selected":""}>Preference</option></select></div>
      <div class="field"><label>Category</label><input class="sh-cat" value="${esc(x.category || "")}"></div>
      <div class="field"><label>Pre-Issue shares</label><input class="sh-pre" type="number" value="${esc(x.preShares == null ? "" : x.preShares)}"></div>
      <div class="field"><label>Pre %</label><input class="sh-prep" type="number" step="0.01" value="${esc(x.prePct == null ? "" : x.prePct)}"></div>
      <div class="field"><label>Post-Issue shares</label><input class="sh-post" type="number" value="${esc(x.postShares == null ? "" : x.postShares)}"></div>
      <div class="field"><label>Post %</label><input class="sh-postp" type="number" step="0.01" value="${esc(x.postPct == null ? "" : x.postPct)}"></div>
      <div class="field full right"><button class="btn btn-ghost btn-sm" data-shdel="${i}">✕ Remove</button></div>
    </div>`;
    const draw = () => {
      const rows = (state._shEdit || []);
      modal("Shareholding Pattern — Pre &amp; Post Issue", `
        <p class="hint">Capture each category's holding before (“old”) and after (“new”) the placement. Used in PAS-4 Annexure I.</p>
        <div id="shRows">${rows.length ? rows.map(shRow).join("") : `<p class="muted">No rows yet — add one below.</p>`}</div>
        <button class="btn btn-ghost btn-sm" id="shAdd">+ Add row</button>`, [
        { label: "Cancel", cls: "btn-ghost", act: () => { state._shEdit = null; closeModal(); } },
        { label: "Save", cls: "btn-primary", act: () => {
          m.shareholders = readShRows(); state._shEdit = null;
          audit("Shareholding pattern updated", { entity: "Master Data", ref: t.txnRef, newValue: m.shareholders.length + " row(s)" });
          save(); closeModal(); render(); toast("Shareholding pattern saved", "success");
        } },
      ], true);
      $("#shAdd").onclick = () => { state._shEdit = readShRows().concat([{ cls: "Equity", category: "", preShares: "", prePct: "", postShares: "", postPct: "" }]); draw(); };
      $$("[data-shdel]").forEach(b => b.onclick = () => { const r = readShRows(); r.splice(+b.dataset.shdel, 1); state._shEdit = r; draw(); });
    };
    function readShRows() {
      return $$("#shRows [data-shrow]").map(row => ({
        cls: $(".sh-cls", row).value, category: $(".sh-cat", row).value,
        preShares: $(".sh-pre", row).value, prePct: $(".sh-prep", row).value,
        postShares: $(".sh-post", row).value, postPct: $(".sh-postp", row).value,
      })).filter(x => x.category || x.preShares || x.postShares);
    }
    state._shEdit = (m.shareholders || []).map(x => ({ ...x }));
    draw();
  }

  /* =================================================================
     13. MUTATIONS — checklist, docs, comments, approvals
     ================================================================= */

  function toggleComplete(itemId, checked) {
    const it = DB.checklist.find(c => c.id === itemId); if (!it) return;
    const old = it.status;
    it.status = checked ? "Completed" : "In Progress";
    it.updatedAt = nowISO();
    const t = DB.transactions.find(x => x.id === it.txnId);
    audit("Checklist status changed", { entity: "Checklist", ref: t.txnRef, oldValue: old, newValue: it.status });
    maybeCompleteTxn(t);
    save(); render();
    toast(`Marked “${it.req.slice(0, 32)}…” ${it.status}`, checked ? "success" : "info");
  }
  function setDocReqStatus(id, status) {
    const dr = DB.docreqs.find(d => d.id === id); if (!dr) return;
    const t = DB.transactions.find(x => x.id === dr.txnId);
    const old = dr.status; dr.status = status; dr.updatedAt = nowISO();
    audit("Document requirement updated", { entity: "Documents Required", ref: t ? t.txnRef : "", oldValue: `#${dr.sno}: ${old}`, newValue: status });
    save(); render(); toast(`Document #${dr.sno} → ${status}`, "info");
  }
  function maybeCompleteTxn(t) {
    if (!t) return;
    if (txnProgress(t.id) >= 100 && t.status !== "Completed") {
      // do not auto-flip; just notify
      notify(`${t.txnRef}: all compliance items complete — ready to close`, "success", t.txnRef);
    }
  }

  /* ---- Transaction modal ---- */
  function openTxnModal(txn) {
    const editing = txn && txn.id;
    const partners = DB.users.filter(u => ["Partner", "Admin", "Manager"].includes(u.role));
    const members = DB.users.filter(u => u.active);
    modal(editing ? "Edit Transaction" : "New Private Placement Transaction", `
      <div class="form-grid">
        <div class="field"><label class="req">Client Name</label><input id="m_client" value="${esc(txn?.client||"")}"></div>
        <div class="field"><label class="req">Company Name</label><input id="m_company" value="${esc(txn?.company||"")}"></div>
        <div class="field"><label>CIN</label><input id="m_cin" placeholder="U67190KA2019PTC123456" value="${esc(txn?.cin||"")}"></div>
        <div class="field"><label class="req">Type of Security</label><select id="m_sec">${SECURITY_TYPES.map(s => `<option ${txn?.securityType===s?"selected":""}>${s}</option>`).join("")}</select></div>
        <div class="field"><label>No. of Investors</label><input id="m_inv" type="number" min="0" value="${esc(txn?.investors||0)}"></div>
        <div class="field"><label>Amount Proposed (₹)</label><input id="m_amt" type="number" min="0" value="${esc(txn?.amount||0)}"></div>
        <div class="field"><label class="req">Responsible Partner</label><select id="m_partner">${partners.map(u => `<option value="${u.id}" ${txn?.partnerId===u.id?"selected":""}>${esc(u.name)} (${u.role})</option>`).join("")}</select></div>
        <div class="field"><label>Responsible Team Member</label><select id="m_member">${members.map(u => `<option value="${u.id}" ${txn?.memberId===u.id?"selected":""}>${esc(u.name)} (${u.role})</option>`).join("")}</select></div>
        <div class="field"><label class="req">Start Date</label><input id="m_start" type="date" value="${esc(txn?.start||nowISO().slice(0,10))}"></div>
        <div class="field"><label>Due Date</label><input id="m_due" type="date" value="${esc(txn?.due||"")}"></div>
        <div class="field"><label>Status</label><select id="m_status">${TXN_STATUS.map(s => `<option ${txn?.status===s?"selected":""}>${s}</option>`).join("")}</select></div>
      </div>
      ${editing ? "" : `<p class="hint" style="margin-top:12px">A full ${CHECKLIST_TEMPLATE.length}-point Section 42 / Rule 14 compliance checklist will be generated automatically, with due dates derived from the start date.</p>`}
    `, [
      { label: "Cancel", cls: "btn-ghost", act: closeModal },
      { label: editing ? "Save Changes" : "Create Transaction", cls: "btn-primary", act: () => saveTxn(txn) },
    ]);
  }
  function saveTxn(existing) {
    const v = id => $("#" + id).value.trim();
    const client = v("m_client"), company = v("m_company"), start = $("#m_start").value;
    if (!client || !company || !start) { toast("Client, Company and Start Date are required", "error"); return; }
    const data = {
      client, company, cin: v("m_cin"), securityType: $("#m_sec").value,
      investors: +$("#m_inv").value || 0, amount: +$("#m_amt").value || 0,
      partnerId: $("#m_partner").value, memberId: $("#m_member").value,
      start, due: $("#m_due").value || addDays(start, 80), status: $("#m_status").value,
    };
    if (existing && existing.id) {
      const before = `${existing.status}`;
      Object.assign(existing, data);
      audit("Transaction updated", { entity: "Transaction", ref: existing.txnRef, oldValue: before, newValue: existing.status });
      save(); closeModal(); render(); toast("Transaction updated", "success");
    } else {
      const t = makeTxn(DB, data, currentUser().id);
      audit("Transaction created", { entity: "Transaction", ref: t.txnRef, newValue: t.company });
      notify(`New transaction ${t.txnRef} created for ${t.company}`, "info", t.txnRef);
      save(); closeModal(); go("transactions", { txnId: t.id, txnTab: "checklist" }); toast("Transaction created with checklist", "success");
    }
  }
  function deleteTxn(t) {
    confirmModal(`Delete ${t.txnRef}?`, `This will permanently remove the transaction, its ${txnChecklist(t.id).length} checklist items, documents and comments. The audit trail entry is retained. This cannot be undone.`, () => {
      const ids = txnChecklist(t.id).map(i => i.id);
      DB.checklist = DB.checklist.filter(c => c.txnId !== t.id);
      DB.docreqs = DB.docreqs.filter(d => d.txnId !== t.id);
      DB.documents = DB.documents.filter(d => !ids.includes(d.itemId));
      DB.comments = DB.comments.filter(c => !ids.includes(c.itemId));
      DB.approvals = DB.approvals.filter(a => !ids.includes(a.itemId));
      DB.transactions = DB.transactions.filter(x => x.id !== t.id);
      audit("Transaction deleted", { entity: "Transaction", ref: t.txnRef, oldValue: t.company });
      save(); closeModal(); go("transactions", { txnId: null }); toast("Transaction deleted", "info");
    });
  }

  /* ---- Checklist item modal ---- */
  function openChecklistModal(itemId) {
    const it = DB.checklist.find(c => c.id === itemId); if (!it) return;
    const t = DB.transactions.find(x => x.id === it.txnId);
    modal(`Update — ${esc(it.clId)}`, `
      <p style="font-weight:600;margin-bottom:4px">${esc(it.req)}</p>
      <p class="muted" style="margin-top:0">${esc(it.desc)} <span class="tag-law">${esc(it.law)}</span></p>
      <div class="divider"></div>
      <div class="form-grid">
        <div class="field"><label>Status</label><select id="ci_status">${CL_STATUS.map(s => `<option ${it.status===s?"selected":""}>${s}</option>`).join("")}</select></div>
        <div class="field"><label>Responsible Person</label><select id="ci_resp">${DB.users.map(u => `<option value="${u.id}" ${it.responsibleId===u.id?"selected":""}>${esc(u.name)} (${u.role})</option>`).join("")}</select></div>
        <div class="field"><label>Due Date</label><input id="ci_due" type="date" value="${esc(it.due)}"></div>
        <div class="field"><label>Approval Stage</label><select id="ci_stage">${APPROVAL_STAGES.map(s => `<option ${it.approvalStage===s?"selected":""}>${s}</option>`).join("")}</select></div>
        <div class="field full"><label>Remarks</label><textarea id="ci_remarks">${esc(it.remarks)}</textarea></div>
        <div class="field full"><label>Internal Notes</label><textarea id="ci_notes">${esc(it.notes)}</textarea></div>
        <div class="field full"><label>Risk Observations</label><textarea id="ci_risk" placeholder="Note any compliance risk, exception or deviation…">${esc(it.risk)}</textarea></div>
      </div>
    `, [
      { label: "Cancel", cls: "btn-ghost", act: closeModal },
      { label: "Save", cls: "btn-primary", act: () => {
        const old = it.status;
        it.status = $("#ci_status").value; it.responsibleId = $("#ci_resp").value;
        it.due = $("#ci_due").value; it.approvalStage = $("#ci_stage").value;
        it.remarks = $("#ci_remarks").value; it.notes = $("#ci_notes").value; it.risk = $("#ci_risk").value;
        it.updatedAt = nowISO();
        audit("Checklist item updated", { entity: "Checklist", ref: t.txnRef, oldValue: old, newValue: it.status });
        maybeCompleteTxn(t);
        save(); closeModal(); render(); toast("Checklist item updated", "success");
      } },
    ]);
  }

  /* ---- Documents modal ---- */
  function openDocModal(itemId) {
    const it = DB.checklist.find(c => c.id === itemId); if (!it) return;
    renderDocModal(it);
  }
  function renderDocModal(it) {
    const docs = DB.documents.filter(d => d.itemId === it.id).sort((a,b)=>b.uploadedAt.localeCompare(a.uploadedAt));
    modal(`Documents — ${esc(it.clId)}`, `
      <p class="muted">${esc(it.req)}</p>
      ${can("uploadDocuments") ? `<div class="field"><label>Attach file (stored locally for demo · max 2 MB)</label>
        <input type="file" id="docFile" multiple></div>` : ""}
      <div class="divider"></div>
      <div id="docList">${docs.length ? docs.map(d => `
        <div class="doc-row"><span class="doc-ico">📄</span>
          <div class="doc-meta"><strong>${esc(d.name)}</strong>
            <small>v${d.version} · ${(d.size/1024).toFixed(0)} KB · ${esc(userName(d.uploadedBy))} · ${fmtDateTime(d.uploadedAt)}</small>
            ${d.comment ? `<small>💬 ${esc(d.comment)}</small>` : ""}</div>
          <button class="btn btn-ghost btn-sm" data-vd="${d.id}">View</button>
          ${can("deleteDocuments") ? `<button class="btn btn-ghost btn-sm" data-dd="${d.id}">Delete</button>` : ""}
        </div>`).join("") : `<div class="empty">No documents yet.</div>`}</div>
    `, [{ label: "Close", cls: "btn-ghost", act: closeModal }]);

    const fileInput = $("#docFile");
    if (fileInput) fileInput.onchange = () => handleUpload(it, fileInput.files);
    $$("[data-vd]").forEach(b => b.onclick = () => viewDoc(b.dataset.vd));
    $$("[data-dd]").forEach(b => b.onclick = () => { deleteDoc(b.dataset.dd, () => renderDocModal(it)); });
  }
  function handleUpload(it, files) {
    const t = DB.transactions.find(x => x.id === it.txnId);
    Array.from(files).forEach(file => {
      if (file.size > 2 * 1024 * 1024) { toast(`${file.name} exceeds 2 MB demo limit`, "error"); return; }
      const reader = new FileReader();
      reader.onload = () => {
        const prev = DB.documents.filter(d => d.itemId === it.id && d.name === file.name);
        const version = prev.length ? Math.max(...prev.map(p => p.version)) + 1 : 1;
        DB.documents.push({
          id: uid("doc"), itemId: it.id, name: file.name, size: file.size, type: file.type,
          data: reader.result, version, comment: "", uploadedBy: currentUser().id, uploadedAt: nowISO(),
        });
        audit("Document uploaded", { entity: "Document", ref: t.txnRef, newValue: `${file.name} v${version}` });
        notify(`${file.name} uploaded to ${t.txnRef}`, "info", t.txnRef);
        save(); renderDocModal(it);
        toast(`Uploaded ${file.name} (v${version})`, "success");
      };
      reader.readAsDataURL(file);
    });
  }
  function viewDoc(id) {
    const d = DB.documents.find(x => x.id === id); if (!d) return;
    const w = window.open();
    if (!w) { toast("Allow pop-ups to view documents", "error"); return; }
    if (d.type && d.type.startsWith("image/")) w.document.write(`<img src="${d.data}" style="max-width:100%">`);
    else if (d.type === "application/pdf") w.document.write(`<iframe src="${d.data}" style="border:0;width:100%;height:100vh"></iframe>`);
    else { const a = w.document.createElement("a"); a.href = d.data; a.download = d.name; w.document.body.appendChild(a); a.click(); }
    audit("Document viewed", { entity: "Document", newValue: d.name });
  }
  function deleteDoc(id, after) {
    const d = DB.documents.find(x => x.id === id); if (!d) return;
    const it = DB.checklist.find(c => c.id === d.itemId);
    const t = it && DB.transactions.find(x => x.id === it.txnId);
    confirmModal("Delete document?", `Remove “${esc(d.name)}” (v${d.version})? This is logged in the audit trail.`, () => {
      DB.documents = DB.documents.filter(x => x.id !== id);
      audit("Document deleted", { entity: "Document", ref: t ? t.txnRef : "", oldValue: d.name });
      save(); closeModal(); if (after) after(); else render(); toast("Document deleted", "info");
    });
  }

  /* ---- Comments / notes modal ---- */
  function openCommentModal(itemId) {
    const it = DB.checklist.find(c => c.id === itemId); if (!it) return;
    renderCommentModal(it);
  }
  function renderCommentModal(it) {
    const cmts = DB.comments.filter(c => c.itemId === it.id).sort((a,b)=>a.ts.localeCompare(b.ts));
    modal(`Notes — ${esc(it.clId)}`, `
      <p class="muted">${esc(it.req)}</p>
      <div class="divider"></div>
      <div id="cmtList" style="max-height:320px;overflow:auto;margin-bottom:12px">
        ${cmts.length ? cmts.map(c => `<div class="doc-row" style="align-items:flex-start">
          <span class="avatar">${initials(userName(c.userId))}</span>
          <div class="doc-meta"><strong>${esc(userName(c.userId))}</strong> <small>${fmtDateTime(c.ts)}</small>
          <div>${esc(c.text)}</div></div></div>`).join("") : `<div class="empty">No notes yet.</div>`}
      </div>
      ${can("addComment") ? `<div class="field"><label>Add a note / comment</label><textarea id="cmtText" placeholder="Type a comment…"></textarea></div>` : ""}
    `, can("addComment") ? [
      { label: "Close", cls: "btn-ghost", act: closeModal },
      { label: "Post Comment", cls: "btn-primary", act: () => {
        const text = $("#cmtText").value.trim(); if (!text) return;
        const t = DB.transactions.find(x => x.id === it.txnId);
        DB.comments.push({ id: uid("cmt"), itemId: it.id, userId: currentUser().id, text, ts: nowISO() });
        audit("Comment added", { entity: "Comment", ref: t.txnRef, newValue: text.slice(0, 50) });
        save(); renderCommentModal(it); render(); toast("Comment posted", "success");
      } },
    ] : [{ label: "Close", cls: "btn-ghost", act: closeModal }]);
  }

  /* ---- Approval workflow modal ---- */
  function openFlowModal(itemId) {
    const it = DB.checklist.find(c => c.id === itemId); if (!it) return;
    const t = DB.transactions.find(x => x.id === it.txnId);
    const idx = APPROVAL_STAGES.indexOf(it.approvalStage);
    const next = APPROVAL_STAGES[idx + 1];
    const canAdvanceToApprove = next === "Approved" ? can("approveItems") : can("submitForReview");
    modal(`Approval Workflow — ${esc(it.clId)}`, `
      <p style="font-weight:600">${esc(it.req)}</p>
      <div class="flex" style="margin:14px 0">${APPROVAL_STAGES.map((s, i) => `
        <span class="badge ${i < idx ? "green" : i === idx ? "blue" : "grey"}">${s}</span>${i < APPROVAL_STAGES.length-1 ? '<span class="muted">→</span>' : ''}`).join("")}</div>
      ${next ? `<p class="muted">Advance this item from <b>${it.approvalStage}</b> to <b>${next}</b>.
        ${next === "Approved" ? "Only Partners/Admin may grant final approval." : ""}</p>
        <div class="field full"><label>Remarks</label><textarea id="flowRemarks" placeholder="Approval / review remarks…"></textarea></div>`
        : `<p class="badge green">This item is fully approved.</p>`}
    `, next && canAdvanceToApprove ? [
      { label: "Cancel", cls: "btn-ghost", act: closeModal },
      { label: `Move to ${next}`, cls: "btn-success", act: () => {
        const remarks = ($("#flowRemarks") && $("#flowRemarks").value.trim()) || "";
        const old = it.approvalStage; it.approvalStage = next;
        if (next === "Approved") it.status = "Completed";
        else if (next === "Submitted" && it.status === "Not Started") it.status = "Pending Review";
        it.updatedAt = nowISO();
        DB.approvals.push({ id: uid("apr"), itemId: it.id, stage: next, actorId: currentUser().id, remarks, ts: nowISO() });
        audit(next === "Approved" ? "Approval granted" : "Workflow advanced", { entity: "Approval", ref: t.txnRef, oldValue: old, newValue: next });
        notify(`${t.txnRef}: ${it.clId} moved to ${next}`, next === "Approved" ? "success" : "info", t.txnRef);
        save(); closeModal(); render(); toast(`Moved to ${next}`, "success");
      } },
    ] : [{ label: "Close", cls: "btn-ghost", act: closeModal }]);
    if (next && !canAdvanceToApprove) toast("You don't have permission to advance this stage", "error");
  }

  /* =================================================================
     14. VIEW: CALENDAR
     ================================================================= */

  function viewCalendar() {
    if (!state.calMonth) { const d = new Date(); state.calMonth = { y: d.getFullYear(), m: d.getMonth() }; }
    const { y, m } = state.calMonth;
    const first = new Date(y, m, 1);
    const startDay = first.getDay();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const prevDays = new Date(y, m, 0).getDate();
    const monthName = first.toLocaleString("en-IN", { month: "long", year: "numeric" });

    // events: checklist due dates + transaction due dates
    const events = {};
    DB.checklist.forEach(it => {
      const key = it.due;
      const t = DB.transactions.find(x => x.id === it.txnId);
      const lvl = it.status === "Completed" ? "green" : isOverdue(it) ? "red" : (daysUntil(it.due) <= 3 ? "amber" : "blue");
      (events[key] = events[key] || []).push({ text: `${t ? t.txnRef : ""}: ${it.req.slice(0, 26)}`, lvl, itemId: it.id });
    });

    const cells = [];
    for (let i = 0; i < startDay; i++) cells.push({ out: true, day: prevDays - startDay + i + 1 });
    for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d, date: `${y}-${String(m+1).padStart(2,"0")}-${String(d).padStart(2,"0")}` });
    while (cells.length % 7 !== 0) cells.push({ out: true, day: cells.length - daysInMonth - startDay + 1 });

    const today = new Date().toISOString().slice(0, 10);
    return `
    <div class="page-head">
      <div><h2>Compliance Calendar</h2><div class="sub">Filing deadlines, board & shareholder approvals, statutory due dates</div></div>
      <div class="toolbar">
        <button class="btn btn-ghost" id="calPrev">←</button>
        <strong style="min-width:160px;text-align:center">${monthName}</strong>
        <button class="btn btn-ghost" id="calNext">→</button>
        <button class="btn btn-ghost" id="calToday">Today</button>
      </div>
    </div>
    <div class="card">
      <div class="cal-grid">${["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map(d => `<div class="cal-head">${d}</div>`).join("")}</div>
      <div class="cal-grid" style="margin-top:6px">
        ${cells.map(c => {
          if (c.out) return `<div class="cal-cell out"><div class="date">${c.day}</div></div>`;
          const evs = events[c.date] || [];
          return `<div class="cal-cell ${c.date === today ? "today" : ""}"><div class="date">${c.day}</div>
            ${evs.slice(0,4).map(e => `<div class="cal-ev ${e.lvl}" data-cal-item="${e.itemId}" title="${esc(e.text)}">${esc(e.text)}</div>`).join("")}
            ${evs.length > 4 ? `<div class="muted" style="font-size:10px">+${evs.length-4} more</div>` : ""}</div>`;
        }).join("")}
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h3>Upcoming (next 14 days)</h3></div>
      ${upcomingList()}
    </div>`;
  }
  function upcomingList() {
    const up = DB.checklist.filter(it => {
      if (it.status === "Completed" || it.status === "Not Applicable") return false;
      const d = daysUntil(it.due); return d != null && d >= 0 && d <= 14;
    }).sort((a, b) => a.due.localeCompare(b.due));
    if (!up.length) return `<div class="empty">Nothing due in the next 14 days.</div>`;
    return `<div class="table-wrap"><table class="data"><thead><tr><th>Due</th><th>Transaction</th><th>Requirement</th><th>Law</th><th>Responsible</th></tr></thead>
      <tbody>${up.map(it => { const t = DB.transactions.find(x => x.id === it.txnId); const d = daysUntil(it.due);
        return `<tr class="row-link" data-goto-item="${it.id}"><td class="nowrap">${fmtDate(it.due)} ${d===0?'<span class="badge amber">Today</span>':`<span class="muted">(${d}d)</span>`}</td>
        <td>${esc(t?t.txnRef:"")}</td><td>${esc(it.req)}</td><td><span class="tag-law">${esc(it.law)}</span></td><td>${esc(userName(it.responsibleId))}</td></tr>`;
      }).join("")}</tbody></table></div>`;
  }
  function bindCalendar() {
    $("#calPrev").onclick = () => { let { y, m } = state.calMonth; m--; if (m < 0) { m = 11; y--; } state.calMonth = { y, m }; render(); };
    $("#calNext").onclick = () => { let { y, m } = state.calMonth; m++; if (m > 11) { m = 0; y++; } state.calMonth = { y, m }; render(); };
    $("#calToday").onclick = () => { const d = new Date(); state.calMonth = { y: d.getFullYear(), m: d.getMonth() }; render(); };
    $$("[data-cal-item],[data-goto-item]").forEach(el => el.onclick = () => {
      const id = el.dataset.calItem || el.dataset.gotoItem;
      const it = DB.checklist.find(c => c.id === id); if (it) go("transactions", { txnId: it.txnId, txnTab: "checklist" });
    });
  }

  /* =================================================================
     15. VIEW: APPROVALS (firm-wide)
     ================================================================= */

  function viewApprovals() {
    const items = DB.checklist.filter(i => i.approvalStage && i.approvalStage !== "Draft");
    const pending = items.filter(i => i.approvalStage !== "Approved");
    return `
    <div class="page-head"><div><h2>Approvals</h2><div class="sub">${pending.length} items awaiting action across all matters</div></div></div>
    <div class="kpi-grid">
      ${APPROVAL_STAGES.map(s => { const n = DB.checklist.filter(i => i.approvalStage === s).length;
        const cls = s==="Approved"?"green":s==="Reviewed"?"amber":s==="Submitted"?"blue":"navy";
        return `<div class="kpi ${cls}"><span class="kpi-stripe"></span><div class="kpi-label">${s}</div><div class="kpi-value">${n}</div></div>`; }).join("")}
    </div>
    <div class="table-wrap"><table class="data"><thead><tr><th>Item</th><th>Transaction</th><th>Requirement</th><th>Stage</th><th>Responsible</th><th></th></tr></thead>
    <tbody>${items.length ? items.map(it => { const t = DB.transactions.find(x => x.id === it.txnId);
      return `<tr><td>${esc(it.clId)}</td><td>${esc(t?t.txnRef:"")}</td><td>${esc(it.req.slice(0,56))}…</td><td>${statusBadge(it.approvalStage)}</td>
      <td>${esc(userName(it.responsibleId))}</td><td class="right">${it.approvalStage !== "Approved" && (can("approveItems")||can("submitForReview")) ? `<button class="btn btn-ghost btn-sm" data-flow="${it.id}">Action</button>` : '<span class="muted">—</span>'}</td></tr>`;
    }).join("") : `<tr><td colspan="6"><div class="empty">No items in the approval workflow yet.</div></td></tr>`}</tbody></table></div>`;
  }
  function bindApprovals() { $$("[data-flow]").forEach(b => b.onclick = () => openFlowModal(b.dataset.flow)); }

  /* =================================================================
     16. VIEW: AUDIT TRAIL
     ================================================================= */

  function viewAudit() {
    const rows = applyAuditFilters(DB.audit.slice().reverse());
    return `
    <div class="page-head">
      <div><h2>Audit Trail</h2><div class="sub">${DB.audit.length} immutable records · every action is logged</div></div>
      <div class="toolbar">
        <button class="btn btn-ghost" id="audCsv">⤓ CSV</button>
        <button class="btn btn-ghost" id="audXls">⤓ Excel</button>
        <button class="btn btn-ghost" id="audPdf">⤓ PDF</button>
      </div>
    </div>
    <div class="filters">
      <input type="search" id="audSearch" placeholder="Search action / user / value…" value="${esc(state._audQ||"")}">
      <select id="audUser"><option value="">All users</option>${DB.users.map(u => `<option value="${u.id}" ${state._audUser===u.id?"selected":""}>${esc(u.name)}</option>`).join("")}</select>
      <select id="audRef"><option value="">All transactions</option>${DB.transactions.map(t => `<option ${state._audRef===t.txnRef?"selected":""}>${t.txnRef}</option>`).join("")}</select>
    </div>
    <div class="table-wrap"><table class="data"><thead><tr>
      <th>Date &amp; Time</th><th>User</th><th>Role</th><th>Action</th><th>Old → New</th><th>Txn</th><th>Session</th>
    </tr></thead><tbody>${rows.length ? rows.slice(0, 400).map(a => `<tr>
      <td class="nowrap">${fmtDateTime(a.ts)}</td><td>${esc(a.userName)}</td><td><span class="pill">${esc(a.userRole)}</span></td>
      <td>${esc(a.action)}${a.entity?` <span class="muted">(${esc(a.entity)})</span>`:""}</td>
      <td class="muted">${a.oldValue||a.newValue ? `${esc(a.oldValue)||"∅"} → ${esc(a.newValue)||"∅"}` : "—"}</td>
      <td>${a.ref?`<span class="pill">${esc(a.ref)}</span>`:"—"}</td><td class="muted nowrap">${esc((a.sid||"").slice(0,12))}</td>
    </tr>`).join("") : `<tr><td colspan="7"><div class="empty">No audit records match the filter.</div></td></tr>`}</tbody></table></div>
    ${rows.length > 400 ? `<p class="muted" style="margin-top:8px">Showing latest 400 of ${rows.length} matching records. Export for the full log.</p>` : ""}`;
  }
  function applyAuditFilters(list) {
    let rows = list;
    const q = (state._audQ || "").toLowerCase();
    if (q) rows = rows.filter(a => [a.action, a.userName, a.oldValue, a.newValue, a.entity, a.ref].join(" ").toLowerCase().includes(q));
    if (state._audUser) rows = rows.filter(a => a.userId === state._audUser);
    if (state._audRef) rows = rows.filter(a => a.ref === state._audRef);
    return rows;
  }
  function auditRows() {
    const rows = [["Timestamp","User","Role","Action","Entity","Old Value","New Value","Transaction","Session"]];
    applyAuditFilters(DB.audit.slice().reverse()).forEach(a => rows.push([fmtDateTime(a.ts), a.userName, a.userRole, a.action, a.entity, a.oldValue, a.newValue, a.ref, a.sid]));
    return rows;
  }
  function bindAudit() {
    $("#audSearch").oninput = debounce(e => { state._audQ = e.target.value; render(); }, 220);
    $("#audUser").onchange = e => { state._audUser = e.target.value; render(); };
    $("#audRef").onchange = e => { state._audRef = e.target.value; render(); };
    $("#audCsv").onclick = () => { exportCSV("BMP_Audit_Trail", auditRows()); toast("Audit log exported", "success"); };
    $("#audXls").onclick = () => { exportExcel("BMP_Audit_Trail", auditRows()); toast("Audit log exported", "success"); };
    $("#audPdf").onclick = () => exportPDF("Audit Trail Report", "<h2>Audit Trail</h2>" + tableToHTML(auditRows()));
  }

  /* =================================================================
     17. VIEW: REPORTS
     ================================================================= */

  function viewReports() {
    const allItems = DB.checklist.filter(c => c.status !== "Not Applicable");
    const done = allItems.filter(c => c.status === "Completed").length;
    const pct = allItems.length ? Math.round(done / allItems.length * 100) : 0;
    const overdue = DB.checklist.filter(isOverdue).length;

    // user activity
    const userAct = DB.users.map(u => ({ u, n: DB.audit.filter(a => a.userId === u.id).length }))
      .sort((a, b) => b.n - a.n);

    return `
    <div class="page-head"><div><h2>Reports</h2><div class="sub">Compliance, transaction, audit and user-activity reporting</div></div></div>

    <div class="card">
      <div class="card-head"><h3>1 · Compliance Status Report</h3>
        <div class="toolbar"><button class="btn btn-ghost btn-sm" id="rep1csv">⤓ CSV</button><button class="btn btn-ghost btn-sm" id="rep1pdf">⤓ PDF</button></div></div>
      <div class="kpi-grid">
        <div class="kpi green"><span class="kpi-stripe"></span><div class="kpi-label">Overall Completion</div><div class="kpi-value">${pct}%</div></div>
        <div class="kpi amber"><span class="kpi-stripe"></span><div class="kpi-label">Pending Items</div><div class="kpi-value">${allItems.length-done}</div></div>
        <div class="kpi red"><span class="kpi-stripe"></span><div class="kpi-label">Overdue Items</div><div class="kpi-value">${overdue}</div></div>
      </div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Transaction</th><th>Company</th><th>Status</th><th>Progress</th><th>Open</th><th>Overdue</th></tr></thead>
      <tbody>${DB.transactions.map(t => { const items = txnChecklist(t.id);
        return `<tr><td>${esc(t.txnRef)}</td><td>${esc(t.company)}</td><td>${statusBadge(t.status)}</td>
        <td><div class="flex"><div class="progress"><span style="width:${txnProgress(t.id)}%"></span></div>${txnProgress(t.id)}%</div></td>
        <td>${items.filter(c=>c.status!=="Completed"&&c.status!=="Not Applicable").length}</td><td>${items.filter(isOverdue).length}</td></tr>`;
      }).join("")}</tbody></table></div>
    </div>

    <div class="card">
      <div class="card-head"><h3>2 · Transaction Report</h3>
        <div class="toolbar"><button class="btn btn-ghost btn-sm" id="rep2csv">⤓ CSV</button><button class="btn btn-ghost btn-sm" id="rep2pdf">⤓ PDF</button></div></div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Txn</th><th>Client</th><th>Security</th><th class="right">Amount</th><th>Partner</th><th>Progress</th></tr></thead>
      <tbody>${DB.transactions.map(t => `<tr><td>${esc(t.txnRef)}</td><td>${esc(t.client)}</td><td>${esc(t.securityType)}</td>
        <td class="right nowrap">${fmtMoney(t.amount)}</td><td>${esc(userName(t.partnerId))}</td><td>${txnProgress(t.id)}%</td></tr>`).join("")}</tbody></table></div>
    </div>

    <div class="grid-2 even">
      <div class="card">
        <div class="card-head"><h3>3 · Audit Trail Report</h3><button class="btn btn-ghost btn-sm" id="rep3pdf">⤓ PDF</button></div>
        <p class="muted">${DB.audit.length} total audit records. Full activity history is available on the <b>Audit Trail</b> screen with search, filters and CSV/Excel/PDF export.</p>
        <div class="bars">${barChart(actionBreakdown())}</div>
      </div>
      <div class="card">
        <div class="card-head"><h3>4 · User Activity Report</h3><button class="btn btn-ghost btn-sm" id="rep4csv">⤓ CSV</button></div>
        <div class="table-wrap"><table class="data"><thead><tr><th>User</th><th>Role</th><th class="right">Actions</th></tr></thead>
        <tbody>${userAct.map(x => `<tr><td>${esc(x.u.name)}</td><td><span class="pill">${esc(x.u.role)}</span></td><td class="right">${x.n}</td></tr>`).join("")}</tbody></table></div>
      </div>
    </div>`;
  }
  function actionBreakdown() {
    const map = {};
    DB.audit.forEach(a => { map[a.action] = (map[a.action] || 0) + 1; });
    return Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => ({ label: k, value: v, color: "var(--navy-600)" }));
  }
  function bindReports() {
    $("#rep1csv").onclick = () => { const r = [["Transaction","Company","Status","Progress %","Open","Overdue"]];
      DB.transactions.forEach(t => { const i = txnChecklist(t.id); r.push([t.txnRef,t.company,t.status,txnProgress(t.id),i.filter(c=>c.status!=="Completed"&&c.status!=="Not Applicable").length,i.filter(isOverdue).length]); });
      exportCSV("Compliance_Status_Report", r); toast("Report exported","success"); };
    $("#rep1pdf").onclick = () => { const r = [["Transaction","Company","Status","Progress %","Open","Overdue"]];
      DB.transactions.forEach(t => { const i = txnChecklist(t.id); r.push([t.txnRef,t.company,t.status,txnProgress(t.id)+"%",i.filter(c=>c.status!=="Completed"&&c.status!=="Not Applicable").length,i.filter(isOverdue).length]); });
      exportPDF("Compliance Status Report","<h2>Compliance Status Report</h2>"+tableToHTML(r)); };
    $("#rep2csv").onclick = () => { const r = [["Txn","Client","Company","CIN","Security","Investors","Amount","Partner","Member","Start","Due","Status","Progress %"]];
      DB.transactions.forEach(t => r.push([t.txnRef,t.client,t.company,t.cin,t.securityType,t.investors,t.amount,userName(t.partnerId),userName(t.memberId),t.start,t.due,t.status,txnProgress(t.id)]));
      exportCSV("Transaction_Report", r); toast("Report exported","success"); };
    $("#rep2pdf").onclick = () => { const r = [["Txn","Client","Security","Amount","Partner","Status","Progress %"]];
      DB.transactions.forEach(t => r.push([t.txnRef,t.client,t.securityType,fmtMoney(t.amount),userName(t.partnerId),t.status,txnProgress(t.id)+"%"]));
      exportPDF("Transaction Report","<h2>Transaction Report</h2>"+tableToHTML(r)); };
    $("#rep3pdf").onclick = () => exportPDF("Audit Trail Report","<h2>Audit Trail Report</h2>"+tableToHTML(auditRows()));
    $("#rep4csv").onclick = () => { const r = [["User","Email","Role","Actions"]];
      DB.users.forEach(u => r.push([u.name,u.email,u.role,DB.audit.filter(a=>a.userId===u.id).length]));
      exportCSV("User_Activity_Report", r); toast("Report exported","success"); };
  }

  /* =================================================================
     18. VIEW: USERS & ROLES (Admin)
     ================================================================= */

  function viewUsers() {
    if (!can("manageUsers")) return `<div class="empty">You do not have permission to manage users. This area is restricted to Administrators.</div>`;
    return `
    <div class="page-head"><div><h2>Users &amp; Roles</h2><div class="sub">${DB.users.length} users · role-based access control</div></div>
      <div class="toolbar"><button class="btn btn-primary" id="newUserBtn">+ Add User</button></div></div>
    <div class="table-wrap"><table class="data"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Actions Logged</th><th></th></tr></thead>
    <tbody>${DB.users.map(u => `<tr><td><div class="flex"><span class="avatar">${initials(u.name)}</span><strong>${esc(u.name)}</strong></div></td>
      <td>${esc(u.email)}</td><td><span class="pill">${esc(u.role)}</span></td>
      <td>${u.active ? '<span class="badge green">Active</span>' : '<span class="badge red">Disabled</span>'}</td>
      <td>${DB.audit.filter(a => a.userId === u.id).length}</td>
      <td class="right"><button class="btn btn-ghost btn-sm" data-edit-user="${u.id}">Edit</button>
      ${u.id !== currentUser().id ? `<button class="btn btn-ghost btn-sm" data-del-user="${u.id}">Delete</button>` : ""}</td></tr>`).join("")}</tbody></table></div>
    <div class="card" style="margin-top:16px">
      <div class="card-head"><h3>Role Capabilities</h3></div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Capability</th>${ROLES.map(r => `<th>${r}</th>`).join("")}</tr></thead>
      <tbody>${Object.entries(PERMS).map(([cap, roles]) => `<tr><td>${esc(prettyCap(cap))}</td>${ROLES.map(r => `<td>${roles.includes(r) ? '<span class="badge green">✓</span>' : '<span class="muted">—</span>'}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
    </div>`;
  }
  function prettyCap(c) { return c.replace(/([A-Z])/g, " $1").replace(/^./, s => s.toUpperCase()); }
  function bindUsers() {
    if (!can("manageUsers")) return;
    $("#newUserBtn").onclick = () => openUserModal();
    $$("[data-edit-user]").forEach(b => b.onclick = () => openUserModal(DB.users.find(u => u.id === b.dataset.editUser)));
    $$("[data-del-user]").forEach(b => b.onclick = () => {
      const u = DB.users.find(x => x.id === b.dataset.delUser);
      confirmModal("Delete user?", `Remove ${esc(u.name)} (${esc(u.email)})? Their audit history is retained.`, () => {
        DB.users = DB.users.filter(x => x.id !== u.id);
        audit("User deleted", { entity: "User", oldValue: u.email });
        save(); closeModal(); render(); toast("User deleted", "info");
      });
    });
  }
  function openUserModal(u) {
    const editing = u && u.id;
    modal(editing ? "Edit User" : "Add User", `
      <div class="form-grid">
        <div class="field"><label class="req">Full Name</label><input id="u_name" value="${esc(u?.name||"")}"></div>
        <div class="field"><label class="req">Email</label><input id="u_email" type="email" value="${esc(u?.email||"")}"></div>
        <div class="field"><label class="req">Role</label><select id="u_role">${ROLES.map(r => `<option ${u?.role===r?"selected":""}>${r}</option>`).join("")}</select></div>
        <div class="field"><label>Status</label><select id="u_active"><option value="true" ${u?.active!==false?"selected":""}>Active</option><option value="false" ${u?.active===false?"selected":""}>Disabled</option></select></div>
        <div class="field full"><label class="${editing?"":"req"}">Password ${editing?"(leave blank to keep)":""}</label><input id="u_pass" type="text" placeholder="${editing?"••••••••":"set a password"}"></div>
      </div>`, [
      { label: "Cancel", cls: "btn-ghost", act: closeModal },
      { label: editing ? "Save" : "Create User", cls: "btn-primary", act: () => {
        const name = $("#u_name").value.trim(), email = $("#u_email").value.trim(), role = $("#u_role").value;
        const active = $("#u_active").value === "true", pass = $("#u_pass").value;
        if (!name || !email) { toast("Name and email required", "error"); return; }
        if (DB.users.some(x => x.email.toLowerCase() === email.toLowerCase() && (!editing || x.id !== u.id))) { toast("Email already in use", "error"); return; }
        if (editing) {
          const old = u.role; Object.assign(u, { name, email, role, active }); if (pass) u.password = pass;
          audit("User updated", { entity: "User", oldValue: old, newValue: role });
        } else {
          if (!pass) { toast("Password required for new user", "error"); return; }
          DB.users.push({ id: uid("u"), name, email, role, active, password: pass });
          audit("User created", { entity: "User", newValue: `${email} (${role})` });
        }
        save(); closeModal(); render(); toast(editing ? "User updated" : "User created", "success");
      } },
    ]);
  }

  /* =================================================================
     19. MODAL & CONFIRM HELPERS
     ================================================================= */

  function modal(title, bodyHTML, buttons, big) {
    $("#modalTitle").textContent = title;
    $("#modalBody").innerHTML = bodyHTML;
    $("#modal").classList.toggle("lg", !!big);
    const foot = $("#modalFoot"); foot.innerHTML = "";
    (buttons || []).forEach(b => {
      const btn = document.createElement("button");
      btn.className = "btn " + (b.cls || "btn-ghost"); btn.textContent = b.label;
      btn.onclick = b.act; foot.appendChild(btn);
    });
    $("#modalOverlay").hidden = false;
  }
  function closeModal() { $("#modalOverlay").hidden = true; }
  function confirmModal(title, text, onYes) {
    modal(title, `<p>${text}</p>`, [
      { label: "Cancel", cls: "btn-ghost", act: closeModal },
      { label: "Confirm", cls: "btn-danger", act: onYes },
    ]);
  }

  /* =================================================================
     20. NOTIFICATIONS CENTER
     ================================================================= */

  function refreshNotifBadge() {
    const b = countdownEvents();
    const live = b.overdue.length + b.today.length;
    const unread = DB.notifications.filter(n => !n.read).length + live;
    const el = $("#notifCount");
    if (unread > 0) { el.hidden = false; el.textContent = unread > 99 ? "99+" : unread; }
    else el.hidden = true;
  }
  function renderNotifDrawer() {
    const b = countdownEvents();
    const sections = [];
    const grp = (title, arr, lvl) => {
      if (!arr.length) return;
      sections.push(`<div style="padding:10px 12px 4px"><strong>${title} (${arr.length})</strong></div>` +
        arr.slice(0, 12).map(it => { const t = DB.transactions.find(x => x.id === it.txnId);
          return `<div class="notif-item" data-ntf-item="${it.id}"><span class="ni-dot" style="background:var(--${lvl})"></span>
          <div><div>${esc(it.req.slice(0, 50))}</div><small>${esc(t?t.txnRef:"")} · due ${fmtDate(it.due)}</small></div></div>`; }).join(""));
    };
    grp("⚠ Overdue", b.overdue, "red");
    grp("Due today", b.today, "amber");
    grp("Due in ≤ 3 days", b.d3, "amber");
    grp("Due in ≤ 7 days", b.d7, "blue");

    const sys = DB.notifications.slice(0, 15);
    if (sys.length) sections.push(`<div style="padding:14px 12px 4px"><strong>System</strong></div>` +
      sys.map(n => `<div class="notif-item"><span class="ni-dot" style="background:var(--${n.level==="success"?"green":n.level==="error"?"red":"blue"})"></span>
      <div><div>${esc(n.text)}</div><small>${fmtDateTime(n.ts)}</small></div></div>`).join(""));

    $("#notifList").innerHTML = sections.join("") || `<div class="empty">You're all caught up 🎉</div>`;
    $$("#notifList [data-ntf-item]").forEach(el => el.onclick = () => {
      const it = DB.checklist.find(c => c.id === el.dataset.ntfItem);
      $("#notifDrawer").hidden = true;
      if (it) go("transactions", { txnId: it.txnId, txnTab: "checklist" });
    });
  }

  /* =================================================================
     21. GLOBAL SEARCH
     ================================================================= */

  function globalSearch(q) {
    q = q.trim().toLowerCase();
    if (!q) return;
    // transactions match
    const tx = DB.transactions.find(t => [t.txnRef, t.client, t.company, t.cin].join(" ").toLowerCase().includes(q));
    if (tx) { go("transactions", { txnId: tx.id, txnTab: "overview" }); return; }
    // checklist match
    const cl = DB.checklist.find(c => [c.req, c.clId, c.law].join(" ").toLowerCase().includes(q));
    if (cl) { go("transactions", { txnId: cl.txnId, txnTab: "checklist" }); toast("Opened matching checklist", "info"); return; }
    // fallback to audit search
    state._audQ = q; go("audit");
  }

  /* =================================================================
     22. SHELL WIRING / BOOT
     ================================================================= */

  function debounce(fn, ms) { let h; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }; }

  function applyTheme(theme) {
    document.body.dataset.theme = theme;
    localStorage.setItem("bmp_theme", theme);
    $("#themeToggle").textContent = theme === "dark" ? "☀" : "☾";
  }

  function renderLoginChips() {
    const chips = [
      ["Admin", "varsha@bmpandco.com", "admin123"],
      ["Partner", "partner@bmpandco.com", "partner123"],
      ["Manager", "manager@bmpandco.com", "manager123"],
      ["Associate", "associate@bmpandco.com", "assoc123"],
      ["Viewer", "viewer@bmpandco.com", "viewer123"],
    ];
    $("#demoChips").innerHTML = chips.map(c => `<button type="button" class="demo-chip" data-email="${c[1]}" data-pass="${c[2]}">${c[0]}</button>`).join("");
    $$("#demoChips .demo-chip").forEach(b => b.onclick = () => { $("#loginEmail").value = b.dataset.email; $("#loginPassword").value = b.dataset.pass; });
  }

  function showApp() {
    const u = currentUser();
    $("#loginScreen").hidden = true;
    $("#appShell").hidden = false;
    $("#userName").textContent = u.name;
    $("#userRole").textContent = u.role;
    $("#userAvatar").textContent = initials(u.name);
    // hide admin-only nav
    $$("#mainNav .nav-item[data-admin]").forEach(b => b.style.display = can("manageUsers") ? "" : "none");
    go("dashboard");
    // surface overdue notice
    const od = countdownEvents().overdue.length;
    if (od) toast(`${od} compliance item${od>1?"s are":" is"} overdue`, "error");
  }
  function showLogin() {
    $("#appShell").hidden = true;
    $("#loginScreen").hidden = false;
    $("#loginEmail").value = ""; $("#loginPassword").value = "";
  }

  function boot() {
    // point pdf.js at its local worker (kept fully offline)
    if (window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.js";
    }
    load();
    applyTheme(localStorage.getItem("bmp_theme") || "light");
    renderLoginChips();

    $("#loginForm").onsubmit = (e) => {
      e.preventDefault();
      const r = login($("#loginEmail").value, $("#loginPassword").value);
      const err = $("#loginError");
      if (!r.ok) { err.hidden = false; err.textContent = r.msg; return; }
      err.hidden = true; showApp();
    };

    $$("#mainNav .nav-item").forEach(b => b.onclick = () => go(b.dataset.view, { txnId: null }));
    $("#logoutBtn").onclick = () => { logout(); showLogin(); };
    $("#themeToggle").onclick = () => applyTheme(document.body.dataset.theme === "dark" ? "light" : "dark");
    $("#menuToggle").onclick = () => $("#sidebar").classList.toggle("open");
    $("#modalClose").onclick = closeModal;
    $("#modalOverlay").onclick = (e) => { if (e.target.id === "modalOverlay") closeModal(); };
    document.addEventListener("keydown", e => { if (e.key === "Escape") { closeModal(); $("#notifDrawer").hidden = true; } });

    $("#notifBtn").onclick = () => { const d = $("#notifDrawer"); d.hidden = !d.hidden; if (!d.hidden) renderNotifDrawer(); };
    $("#notifClose").onclick = () => $("#notifDrawer").hidden = true;

    $("#globalSearch").onkeydown = (e) => { if (e.key === "Enter") globalSearch(e.target.value); };

    $("#seedResetBtn").onclick = () => {
      if (!can("resetData")) { toast("Only an Admin can reset demo data", "error"); return; }
      confirmModal("Reset demo data?", "This clears all transactions, checklists, documents, comments and audit logs, and restores the original sample data. This cannot be undone.", () => {
        localStorage.removeItem(KEY); DB = seed();
        DB.session = { userId: "u_admin", sid: uid("sess"), loginAt: nowISO() };
        save(); closeModal(); showApp(); toast("Demo data reset", "success");
      });
    };

    // auto-resume session if present, else login
    if (currentUser()) showApp(); else showLogin();
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
