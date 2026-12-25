#!/usr/bin/env node
// Ratchet: hardcoded first-party app ids (dev.mini.*) may only go down.
// Usage: node scripts/check-app-ids.mjs [--update]
//
// Code that has to name one of Mini's own apps takes the id from the one list for its language (LISTS below). The lists are held
// to the manifests in apps/: an id no manifest has fails. What is counted is code: a comment, a test and a file that a tool
// writes from the apps are not places where an id is fixed. `--update` only ever lowers a file's number.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const baselinePath = join(root, "scripts", "app-ids-baseline.json");
const update = process.argv.includes("--update");
const RE = /dev\.mini\.[a-z][a-z0-9-]*/g;

/** Where the ids are written, once. The one for TypeScript has every app; Rust names the few its code needs. */
const LISTS = [{ path: "sdk/types/appIds.ts", every: true }, { path: "crates/mini-contract/src/app_ids.rs", every: false }];

const files = execFileSync("git", ["ls-files", "ui/shell/src", "crates", "sdk"], {
  cwd: root, encoding: "utf8", maxBuffer: 1 << 28,
}).split("\n").filter(Boolean);

const isTest = (p) =>
  p.includes("/test/") || p.includes("/tests/") || p.includes(".test.") ||
  p.includes(".spec.") || p.includes("__snapshots__") || p.split("/").pop() === "tests.rs" || /_tests?\.rs$/.test(p);

/** The code of a file: without whole-line comments and, in Rust, without its `#[cfg(test)] mod … { … }` blocks. */
export function codeOf(path, text) {
  const out = [];
  let closes = null, block = false;
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], t = line.trim();
    if (closes !== null) { if (line === closes) closes = null; continue; }
    if (block) { if (t.includes("*/")) block = false; continue; }
    if (t.startsWith("//")) continue;
    if (t.startsWith("/*")) { block = !t.includes("*/"); if (block || t.endsWith("*/")) continue; }
    if (path.endsWith(".rs") && t === "#[cfg(test)]") {
      let j = i + 1;
      while (j < lines.length && /^\s*#\[/.test(lines[j])) j++;
      const mod = /^(\s*)(?:pub(?:\([^)]*\))? )?mod \w+ \{$/.exec(lines[j] ?? "");
      if (mod) { closes = `${mod[1]}}`; i = j; continue; }
    }
    out.push(line);
  }
  return out.join("\n");
}

/** Written by a tool from the apps themselves, and checked by that tool. */
export const isGenerated = (text) => /^\/\/ Written by `node [^`]+`/.test(text);

if (process.argv[1] !== fileURLToPath(import.meta.url)) { /* imported by its test */ } else main();

function main() {

  const current = {};
  for (const f of files) {
    if (!/\.(ts|tsx|rs|js)$/.test(f) || isTest(f)) continue;
    const abs = join(root, f);
    if (!existsSync(abs)) continue;
    if (LISTS.some((l) => l.path === f)) continue;
    const text = readFileSync(abs, "utf8");
    if (isGenerated(text)) continue;
    const n = (codeOf(f, text).match(RE) || []).length;
    if (n > 0) current[f] = n;
  }

  const manifests = new Set(execFileSync("git", ["ls-files", "apps/*/manifest.json"], { cwd: root, encoding: "utf8" })
    .split("\n").filter(Boolean).map((p) => JSON.parse(readFileSync(join(root, p), "utf8")).id));
  const listErrors = [];
  for (const { path, every } of LISTS) {
    const ids = codeOf(path, readFileSync(join(root, path), "utf8")).match(/dev\.mini\.[a-z0-9][a-z0-9.-]*/g) ?? [];
    for (const id of new Set(ids)) {
      if (!manifests.has(id)) listErrors.push(`${path} lists ${id}, which no manifest in apps/ has`);
      if (ids.filter((x) => x === id).length > 1) listErrors.push(`${path} lists ${id} twice`);
    }
    if (every) for (const id of manifests) if (id.startsWith("dev.mini.") && !ids.includes(id)) listErrors.push(`${path} misses ${id}: add its line`);
  }

  const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));

  const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, "utf8")) : {};
  if (update) {
    const up = Object.entries(current).filter(([f, n]) => n > (baseline[f] ?? 0));
    if (up.length) {
      console.error("The baseline only goes down. These files spell out more ids than before:");
      for (const [f, n] of up) console.error(`  - ${f} (${baseline[f] ?? 0} -> ${n})`);
      process.exit(1);
    }
    writeFileSync(baselinePath, JSON.stringify(sorted(current), null, 2) + "\n");
    const total = Object.values(current).reduce((a, b) => a + b, 0);
    console.log(`Baseline updated: ${total} ids in ${Object.keys(current).length} files.`);
    process.exit(0);
  }

  const errors = [...listErrors];
  const drops = [];
  for (const [f, n] of Object.entries(current)) {
    const b = baseline[f];
    if (b === undefined) errors.push(`new file with hardcoded app ids: ${f} (${n})`);
    else if (n > b) errors.push(`more hardcoded app ids: ${f} (${b} -> ${n})`);
    else if (n < b) drops.push(`${f} (${b} -> ${n})`);
  }
  for (const f of Object.keys(baseline)) if (!(f in current)) drops.push(`${f} (${baseline[f]} -> 0)`);

  if (errors.length) {
    console.error("check-app-ids FAILED. Do not hardcode first-party app ids (dev.mini.*): resolve them from the manifest/registry, or take one from the list (`import * as MINI from \"@mini/types/appIds\"`; `mini_contract::app_ids` in Rust).");
    for (const e of errors) console.error("  - " + e);
    process.exit(1);
  }
  if (drops.length) {
    console.log(`Nice: ${drops.length} file(s) now have fewer hardcoded app ids. Lock it in with: node scripts/check-app-ids.mjs --update`);
    for (const d of drops) console.log("  - " + d);
  }
  console.log("check-app-ids OK");
}
