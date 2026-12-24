// A colour or size that no stylesheet defines draws nothing, and no build step says so: Reader's "Excerpt" chip was text on text for
// want of `--bg`, and four fields lost their focus ring to `box-shadow: var(--focus-ring)` (the token is a colour, not a shadow).
// Every `var(--name)` without a fallback in the shell, the kit and the apps must be set somewhere, and a focus ring must be drawn.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    if (/^(?:node_modules|dist|test|e2e|testing)$/.test(n)) return [];
    const p = join(dir, n);
    return statSync(p).isDirectory() ? sources(p) : /\.(?:css|tsx?)$/.test(n) && !/\.test\./.test(n) ? [p] : [];
  });
}
/** The boot script in index.html sets a few names before the first paint. */
const boot = { f: "ui/shell/index.html", text: readFileSync(join(root, "ui/shell/index.html"), "utf8") };
const dirs = ["ui/kit/src", "ui/shell/src", "sdk/js/src", ...readdirSync(join(root, "apps")).map((a) => `apps/${a}/src`)].map((d) => join(root, d));
const files = dirs.flatMap((d) => { try { return sources(d); } catch { return []; } })
  .map((f) => ({ f: relative(root, f).split(sep).join("/"), text: readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")) }));

/** Names set in CSS (`--x:`), in a style object (`"--x"`), by setProperty or by @property, and prefixes built in code (`--uf-${k}`). */
const set = new Set<string>(), prefixes: string[] = [];
for (const { text } of [...files, boot]) {
  for (const m of text.matchAll(/(--[\w-]+)["'`\]]*\s*:/g)) set.add(m[1]!);
  for (const m of text.matchAll(/["'`](--[\w-]+)["'`]/g)) set.add(m[1]!);
  for (const m of text.matchAll(/(--[\w-]*)(?:\$\{|["'`]\s*\+)/g)) prefixes.push(m[1]!);
  for (const m of text.matchAll(/@property (--[\w-]+)/g)) set.add(m[1]!);
}
/** Set by a theme pack's file or by script in a way this scan cannot read, each with where. */
const ELSEWHERE: Record<string, string> = {
  "--find": "a theme pack (themes/*/theme.json)",
  "--fs-md": "menubar.css: nothing sets it, so the text keeps its parent's size; the menu bar task has this",
  "--z-sheet": "pour.css: nothing sets it, so the pour stays in page order; its layer is for the kit to choose",
};
/** A pack's own colours (--x-…) and the look hooks (--c-…) come from the pack's file. */
const fromPack = (name: string) => /^--[xc]-/.test(name);
const line = (text: string, at: number) => text.slice(0, at).split("\n").length;

describe("tokens that exist", () => {
  it("reads a real number of files and names", () => {
    expect(files.length).toBeGreaterThan(500);
    expect(set.size).toBeGreaterThan(300);
  });
  it("uses no name that nothing sets, unless it gives a fallback", () => {
    const lost = files.flatMap(({ f, text }) => [...text.matchAll(/var\((--[\w-]+)\)/g)]
      .filter((m) => !set.has(m[1]!) && !fromPack(m[1]!) && !(m[1]! in ELSEWHERE) && !prefixes.some((p) => p.length > 2 && m[1]!.startsWith(p)))
      .map((m) => `${f}:${line(text, m.index)} ${m[1]}`));
    expect(lost).toEqual([]);
  });
  it("draws a focus ring as an outline: the token is a colour, so alone it is not a shadow or an outline", () => {
    const bad = files.flatMap(({ f, text }) => [...text.matchAll(/(?:box-shadow|outline)\s*:\s*var\(--focus-ring\)\s*[;}"!]/g)].map((m) => `${f}:${line(text, m.index)} ${m[0]}`));
    expect(bad).toEqual([]);
  });
});
