#!/usr/bin/env node
// Ratchet: hardcoded first-party app ids (dev.mini.*) may only go down.
// Usage: node scripts/check-app-ids.mjs [--update]
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const baselinePath = join(root, "scripts", "app-ids-baseline.json");
const update = process.argv.includes("--update");
const RE = /dev\.mini\.[a-z][a-z0-9-]*/g;

const files = execFileSync("git", ["ls-files", "ui/shell/src", "crates", "sdk"], {
  cwd: root, encoding: "utf8", maxBuffer: 1 << 28,
}).split("\n").filter(Boolean);

const isTest = (p) =>
  p.includes("/test/") || p.includes("/tests/") || p.includes(".test.") ||
  p.includes(".spec.") || p.includes("__snapshots__") || p.split("/").pop() === "tests.rs";

const current = {};
for (const f of files) {
  if (!/\.(ts|tsx|rs|js)$/.test(f) || isTest(f)) continue;
  const abs = join(root, f);
  if (!existsSync(abs)) continue;
  const n = (readFileSync(abs, "utf8").match(RE) || []).length;
  if (n > 0) current[f] = n;
}

const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));

if (update) {
  writeFileSync(baselinePath, JSON.stringify(sorted(current), null, 2) + "\n");
  const total = Object.values(current).reduce((a, b) => a + b, 0);
  console.log(`Baseline updated: ${total} ids in ${Object.keys(current).length} files.`);
  process.exit(0);
}

const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, "utf8")) : {};
const errors = [];
const drops = [];
for (const [f, n] of Object.entries(current)) {
  const b = baseline[f];
  if (b === undefined) errors.push(`new file with hardcoded app ids: ${f} (${n})`);
  else if (n > b) errors.push(`more hardcoded app ids: ${f} (${b} -> ${n})`);
  else if (n < b) drops.push(`${f} (${b} -> ${n})`);
}
for (const f of Object.keys(baseline)) if (!(f in current)) drops.push(`${f} (${baseline[f]} -> 0)`);

if (errors.length) {
  console.error("check-app-ids FAILED. Do not hardcode first-party app ids (dev.mini.*); resolve them from the manifest/registry instead.");
  for (const e of errors) console.error("  - " + e);
  process.exit(1);
}
if (drops.length) {
  console.log(`Nice: ${drops.length} file(s) now have fewer hardcoded app ids. Lock it in with: node scripts/check-app-ids.mjs --update`);
  for (const d of drops) console.log("  - " + d);
}
console.log("check-app-ids OK");
