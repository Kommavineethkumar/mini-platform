#!/usr/bin/env node
// Two finished runs side by side:  node tools/builder-eval/compare.mjs <label or folder> <label or folder>
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { table } from "./score.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
if (args.length !== 2) {
  console.error("usage: node tools/builder-eval/compare.mjs <before> <after>");
  process.exit(2);
}
const [before, after] = args.map((a) => {
  const dir = existsSync(join(resolve(a), "results.json")) ? resolve(a) : join(ROOT, "tmp/builder-eval", a);
  return JSON.parse(readFileSync(join(dir, "results.json"), "utf8"));
});
console.log(table(before, after, args.map((a) => basename(a))));
