#!/usr/bin/env node
// Keeps the lists that many branches add to in the order of the alphabet.
//
//   node tools/sorted-lines.mjs            says which list is out of order (tools/sorted-lines.test.mjs does this)
//   node tools/sorted-lines.mjs --write    puts the lines in order
//
// Two branches that both add at the end of a list clash in every merge, whatever they add. In order, the two lines land in
// different places. A list is what stands between a line with `sorted:begin` and one with `sorted:end`, one entry to a line.
// Mark one only where the order means nothing to the program (docs/dev/MERGING.md).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BEGIN = /^\s*(?:\/\/|#|<!--)\s*sorted:begin\b/, END = /^\s*(?:\/\/|#|<!--)\s*sorted:end\b/;
/** What a line is sorted by: its first word, so that a shorter name stands before a longer one, and then the whole line. */
const keyOf = (line) => [/[\w$.-]+/.exec(line)?.[0] ?? "", line];
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The text with its marked lists in order, each line once. Throws on a mark without its other half. */
export function sorted(text) {
  const out = [];
  let list = null;
  for (const line of text.split("\n")) {
    if (BEGIN.test(line)) {
      if (list) throw new Error("sorted:begin inside another list");
      out.push(line);
      list = [];
    } else if (END.test(line)) {
      if (!list) throw new Error("sorted:end without sorted:begin");
      const inOrder = list.map((l) => [keyOf(l), l]).sort(([a], [b]) => compare(a[0], b[0]) || compare(a[1], b[1])).map(([, l]) => l);
      out.push(...inOrder.filter((l, i) => l !== inOrder[i - 1]), line);
      list = null;
    } else (list ?? out).push(line);
  }
  if (list) throw new Error("sorted:begin without sorted:end");
  return out.join("\n");
}

/** Every file in git with a marked list. */
export function files(root = ROOT) {
  let listed = "";
  try {
    listed = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "*.ts", "*.tsx", "*.mjs", "*.md", "*.rs"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch { return []; }
  const found = [];
  for (const rel of listed.split("\0")) {
    if (!rel) continue;
    let buf;
    try { buf = readFileSync(join(root, rel)); } catch { continue; }
    if (!buf.includes("sorted:begin")) continue;
    if (BEGIN.test(buf.toString("utf8")) || buf.toString("utf8").split("\n").some((l) => BEGIN.test(l))) found.push(rel);
  }
  return found;
}

/** The files whose lists are out of order. With `write`, they are put in order. */
export function outOfOrder({ root = ROOT, write = false } = {}) {
  return files(root).filter((file) => {
    const text = readFileSync(join(root, file), "utf8");
    let next;
    try { next = sorted(text); } catch (e) { throw new Error(`${file}: ${e.message}`); }
    if (next !== text && write) writeFileSync(join(root, file), next);
    return next !== text;
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const write = process.argv.includes("--write"), found = outOfOrder({ write });
  if (found.length) console.log(`${write ? "Put in order" : "Out of order (node tools/sorted-lines.mjs --write)"}: ${found.join(", ")}`);
  if (found.length && !write) process.exit(1);
}
