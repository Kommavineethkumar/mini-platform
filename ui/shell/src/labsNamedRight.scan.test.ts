// @vitest-environment happy-dom
// What Mini says about a Labs switch has to lead to it. A sentence that sends somebody to "Turn on “X” in Settings › Advanced › Labs"
// names the row as it reads there, and "Browser menu: …" in a lab's own text names an item that is in a menu. Both went wrong when a
// lab or an item got a plainer name and the sentence about it kept the old one.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LABS } from "./state/labs";
import { labTold } from "./state/labsTold";

const ROOT = resolve(import.meta.dirname, "../../..");
const SKIP = new Set(["node_modules", "dist", "target", "test", "tests", "changes", "lab"]);
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  SKIP.has(e.name) ? [] : e.isDirectory() ? files(join(dir, e.name)) : /\.(tsx?|rs)$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : []);
const SOURCES = ["apps", "ui", "crates", "sdk"].flatMap((d) => files(join(ROOT, d))).map((f) => ({ file: f.slice(ROOT.length + 1), text: readFileSync(f, "utf8") }));
const plain = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/…/g, "").trim();

/** The labs a line of source sends somebody to, as it names them. */
const named = (line: string): string[] =>
  [...line.matchAll(/“([^”${]{2,60})”[^“”.]{0,20} in (?:[^“”.]{0,30})Labs\b|Labs › ([A-Z][^"`”.<,;:$]{2,60})|[Tt]urn on ([A-Z][^“”"`$]{2,60}?) in Settings › Advanced › Labs/g)].map((m) => (m[1] ?? m[2] ?? m[3] ?? "").trim());

describe("what Mini says about a Labs switch", () => {
  it("calls the switch what Settings › Advanced › Labs calls it", () => {
    const names = LABS.map((l) => plain(l.name));
    // A sentence may go on after the name ("Send a thought from your phone there").
    const known = (x: string) => names.some((n) => plain(x) === n || plain(x).startsWith(`${n} `));
    let seen = 0;
    const wrong = SOURCES.flatMap(({ file, text }) => (text.includes("Labs") ? text.split("\n") : []).flatMap((line, i) =>
      /^\s*(\/\/|\*|\/\*)/.test(line) ? [] : named(line).filter((x) => { seen++; return !known(x); }).map((x) => `${file}:${i + 1} ${x}`)));
    expect(seen).toBeGreaterThan(10);
    expect(wrong).toEqual([]);
  });
  it("says a menu item as the menu does", () => {
    const sources = SOURCES.filter((s) => !/\/(labsTold|labWords)\.ts$/.test(s.file));
    const there = (item: string) => { const x = item.replace(/…$/, "").trim(), curly = x.replace(/'/g, "’"); return sources.some((s) => s.text.includes(x) || s.text.includes(curly)); };
    let seen = 0;
    const wrong = LABS.flatMap((lab) =>
      [...labTold(lab).where.matchAll(/\b[Mm]enu: (?:"([^"]{3,60})"|([A-Z][^;,.("“]{2,60}))/g)].map((m) => (m[1] ?? m[2] ?? "").trim()).filter((x) => { seen++; return !there(x); }).map((x) => `${lab.id}: ${x}`));
    expect(seen).toBeGreaterThan(20);
    expect(wrong).toEqual([]);
  });
});
