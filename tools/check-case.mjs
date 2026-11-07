#!/usr/bin/env node
// Fails when two source files would collide on a case-insensitive filesystem (macOS, Windows), for
// example `Accounts.tsx` and `accounts.ts`: an import of "./Accounts" resolves to either one there.
//
//   node tools/check-case.mjs
import { readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP = new Set(["node_modules", "target", "dist", ".git", "packages"]);
const MODULE_EXT = /\.(tsx?|jsx?|mjs|cjs|mts|cts|json)$/;
const seen = new Map();
const clashes = [];

function walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = join(dir, e.name);
    const rel = relative(root, p);
    // Same path ignoring case, and same import specifier ignoring case and extension.
    const keys = [rel.toLowerCase()];
    if (e.isFile() && MODULE_EXT.test(e.name)) keys.push(rel.replace(MODULE_EXT, "").toLowerCase() + " (import)");
    for (const k of keys) {
      const prev = seen.get(k);
      if (prev && prev !== rel) clashes.push([prev, rel]);
      else seen.set(k, rel);
    }
    if (e.isDirectory()) walk(p);
  }
}
walk(root);

if (clashes.length) {
  console.error("These files collide on a case-insensitive filesystem (macOS/Windows). Rename one of each pair:");
  for (const [a, b] of clashes) console.error(`  ${a}  <->  ${b}`);
  process.exit(1);
}
console.log("check-case: no case collisions");
