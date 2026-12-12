#!/usr/bin/env node
// Fails when two source files would collide on a case-insensitive filesystem (macOS, Windows), for
// example `Accounts.tsx` and `accounts.ts`: an import of "./Accounts" resolves to either one there.
//
//   node tools/check-case.mjs
import { readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP = new Set(["node_modules", "target", "dist", ".git", "packages", "scratchpad", "tmp"]);
const MODULE_EXT = /\.(tsx?|jsx?|mjs|cjs|mts|cts|json)$/;

/** Verify no two source paths collide on case-insensitive filesystems. Throws on collision. */
export function checkCase(root = DEFAULT_ROOT, { quiet = false } = {}) {
  const seen = new Map();
  const clashes = [];

  function walk(dir) {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const p = join(dir, e.name);
      const rel = relative(root, p);
      const keys = [rel.toLowerCase()];
      if (e.isFile() && MODULE_EXT.test(e.name)) keys.push(`${rel.replace(MODULE_EXT, "").toLowerCase()} (import)`);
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
    const lines = ["These files collide on a case-insensitive filesystem (macOS/Windows). Rename one of each pair:"];
    for (const [a, b] of clashes) lines.push(`  ${a}  <->  ${b}`);
    throw new Error(lines.join("\n"));
  }
  if (!quiet) console.log("check-case: no case collisions");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    checkCase(DEFAULT_ROOT);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
