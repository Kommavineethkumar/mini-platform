// What makes WebKit work out the style of every sidebar row again. With 400 tabs listed that took a quarter of a second each time a
// tab or an app came to the front (measured in WebKitGTK, 24 December 2026), and three things in our own sheets asked for it.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL(".", import.meta.url));
const sheets = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".css"));
const read = (f: string) => readFileSync(join(SRC, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The arguments of every `name(` in `text`, brackets matched. */
function argsOf(text: string, name: string): string[] {
  const out: string[] = [];
  for (let at = text.indexOf(`${name}(`); at >= 0; at = text.indexOf(`${name}(`, at + 1)) {
    let depth = 1, i = at + name.length + 1;
    const from = i;
    for (; i < text.length && depth; i++) depth += text[i] === "(" ? 1 : text[i] === ")" ? -1 : 0;
    out.push(text.slice(from, i - 1));
  }
  return out;
}

describe("a change in one row leaves the others alone", () => {
  it("a :has() inside :not() names a class, not an attribute alone, which made WebKit look at the whole window again whenever any element got it", () => {
    expect(sheets.length).toBeGreaterThan(20);
    const bare = sheets.flatMap((f) => argsOf(read(f), ":not").flatMap((a) => argsOf(a, ":has")).filter((a) => /^\s*\[/.test(a)).map((a) => `${f}: :not(:has(${a}))`));
    expect(bare).toEqual([]);
  });

  it("what the shell says as apps and pages change stops at the sidebar, which reads none of it", () => {
    const sidebar = read("sidebar.css");
    const own = sidebar.slice(sidebar.indexOf(".sidebar {"), sidebar.indexOf("}"));
    for (const v of ["--tb-right-w", "--card-strip", "--card-ink", "--card-ink-muted", "--card-right"]) {
      expect(own).toContain(`${v}: initial;`);
      for (const f of sheets.filter((s) => s === "sidebar.css" || s.startsWith("frame/sidebar/"))) expect(read(f), f).not.toContain(`var(${v}`);
    }
    // WebKit takes a font with a letter-spacing of its own for a new one at each look, and passes it on to every row.
    expect(own).not.toMatch(/letter-spacing/);
  });

  it("it is written on the shell, not on the root: the body's font counts as new at each look too, so a value on the root reaches everything", () => {
    for (const f of ["frame/TopBand.tsx", "frame/agentPlane.ts", "state/cardInk.ts"]) {
      expect(readFileSync(join(SRC, f), "utf8"), f).not.toMatch(/(?:\broot|documentElement)\.style\.setProperty/);
    }
  });

  it("an hour's rows do not stand in a grid cell, which WebKit lays out and draws whole when one row in it changes", () => {
    expect(read("sidebar.css")).toMatch(/\.sb-slot \{ display: flex;/);
    expect(read("frame/sidebar/thread.css")).not.toMatch(/\.sb-slot[^{,]*\{[^}]*display: grid/);
  });
});
