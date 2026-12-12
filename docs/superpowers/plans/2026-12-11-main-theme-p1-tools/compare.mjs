// Compare two visual-gate runs cell by cell, using the state records on disk (the same --out folders report.mjs reads).
// Usage: node compare.mjs <baseline-out> <new-out>
//   Both arguments are the gate's --out folder (the one that holds default-grid/chromium/<cell>/*.json).
// Prints per-cell S2/S3 counts (info excluded) for both runs, then every regression:
//   - NEW SIGNATURE: a (cell, rule, signature) with severity S1-S3 in the new run and not in the baseline for that cell
//   - COUNT UP: the S2 or S3 count of a cell is higher than the baseline's for the same cell
//   - UNREACHED: a state reached in the baseline and not reached (or missing) now
// Exit code 1 when there is any regression, 0 when none. Cells that exist in only one run are listed and not compared.
// Raw record counts: report.mjs adds recorded-data checks (leakage, scheme stuck) and demotes findings under opened panels,
// so its totals can differ slightly from these.
import fs from "node:fs";
import path from "node:path";

const [baseDir, newDir] = process.argv.slice(2);
if (!baseDir || !newDir) {
  console.error("usage: node compare.mjs <baseline-out> <new-out>");
  process.exit(2);
}

function load(out) {
  const cells = new Map(); // "pass/engine/cell" -> { states: Map(surface -> record) }
  for (const pass of fs.existsSync(out) ? fs.readdirSync(out) : []) {
    const pd = path.join(out, pass);
    if (!fs.statSync(pd).isDirectory() || pass === "crops") continue;
    for (const engine of fs.readdirSync(pd)) {
      const ed = path.join(pd, engine);
      if (!fs.statSync(ed).isDirectory()) continue;
      for (const cell of fs.readdirSync(ed)) {
        const cd = path.join(ed, cell);
        if (!fs.statSync(cd).isDirectory()) continue;
        const states = new Map();
        for (const f of fs.readdirSync(cd)) {
          if (!f.endsWith(".json") || f === "_cell.json" || f === "live.json") continue;
          try {
            const r = JSON.parse(fs.readFileSync(path.join(cd, f), "utf8"));
            states.set(r.surface ?? f, r);
          } catch {}
        }
        cells.set(`${pass}/${engine}/${cell}`, { states });
      }
    }
  }
  return cells;
}
const reached = (r) => !!r && r.reached && !(r.mismatch?.length);
const counted = (r) => (r?.violations || []).filter((v) => v.sev !== "info");
const sigs = (c) => {
  const s = new Set();
  for (const r of c.states.values()) for (const v of counted(r)) s.add(`${v.rule} | ${v.sig}`);
  return s;
};
const count = (c, sev) => [...c.states.values()].reduce((n, r) => n + counted(r).filter((v) => v.sev === sev).length, 0);

const A = load(baseDir), B = load(newDir);
let bad = 0;
for (const id of [...new Set([...A.keys(), ...B.keys()])].sort()) {
  const a = A.get(id), b = B.get(id);
  if (!a || !b) { console.log(`${id}: only in ${a ? "baseline" : "new run"}, not compared`); continue; }
  const [a2, a3, b2, b3] = [count(a, "S2"), count(a, "S3"), count(b, "S2"), count(b, "S3")];
  console.log(`${id}: S2 ${a2} -> ${b2}, S3 ${a3} -> ${b3}, states ${a.states.size} -> ${b.states.size}`);
  if (b2 > a2) { bad++; console.log(`  COUNT UP: S2 ${a2} -> ${b2}`); }
  if (b3 > a3) { bad++; console.log(`  COUNT UP: S3 ${a3} -> ${b3}`); }
  const known = sigs(a);
  for (const s of sigs(b)) if (!known.has(s)) { bad++; console.log(`  NEW SIGNATURE: ${s.slice(0, 200)}`); }
  for (const [surface, r] of a.states) if (reached(r) && !reached(b.states.get(surface))) { bad++; console.log(`  UNREACHED: ${surface}`); }
}
console.log(bad ? `${bad} regression(s): fix each one or explain it in the task's notes section` : "no regressions");
process.exit(bad ? 1 : 0);
