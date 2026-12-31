/* Records the letters the client's own dashboard writes, for tests/fla/test_fla_letters.py. The client's files are only read.

   node tests/fla/tools/client_letters.js "<path to the client's app.js>" > tests/fla/fixtures/client_letters.json */
const src = require("fs").readFileSync(process.argv[2], "utf8").replace(/\r\n/g, "\n");
const cut = (a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)));
const C = new Function(cut("function ensureFlair(", "function flairFileName(") + "\nreturn { flairLetterText };")();
const f = { currentYearEnd: 2026, s1: { name: "Example Private Limited", cin: "U00000MH2000PTC000000", pan: "AAAAA0000A", contact: "A Person", designation: "Manager" },
  flair: { regAddress: "1 Example Road, Mumbai 400001", signPan: "BBBBB1111B", date: "1 July 2026", changes: [{ field: "E-mail", from: "old@example.com", to: "new@example.com" }] } };
process.stdout.write(JSON.stringify(Object.fromEntries(["authority", "verification", "change"].map((k) => [k, C.flairLetterText(f, k)])), null, 1) + "\n");
