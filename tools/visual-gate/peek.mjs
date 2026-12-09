#!/usr/bin/env node
// Print a compact view of one or more state records: node peek.mjs <state.json>... [--check 4] [--rule re] [--max 30]
import fs from "node:fs";
const files = [], opt = { max: 30 };
for (let i = 2; i < process.argv.length; i++) { const a = process.argv[i]; if (a.startsWith("--")) { opt[a.slice(2)] = process.argv[++i]; } else files.push(a); }
let n = 0;
for (const f of files) {
  const r = JSON.parse(fs.readFileSync(f, "utf8"));
  const vs = (r.violations || []).filter((v) => (!opt.check || String(v.check) === opt.check) && (!opt.rule || new RegExp(opt.rule).test(v.rule)) && (opt.info || v.sev !== "info"));
  console.log(`== ${f.split("/").slice(-2).join("/")} reached=${r.reached} ${r.ms}ms viol=${vs.length}${r.mismatch?.length ? ` MISMATCH ${r.mismatch.join(";")}` : ""}${r.errors?.length ? ` ERR ${r.errors.join(";").slice(0, 200)}` : ""}`);
  for (const v of vs) { if (n++ >= +opt.max) break; console.log(`${v.check} ${v.sev} ${v.rule} | ${String(v.sig).slice(0, +(opt.w || 70))} | ${String(v.msg).slice(0, +(opt.m || 90))}`); }
}
