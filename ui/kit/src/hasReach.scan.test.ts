// A rule like `.bar:has(select) > *` costs far more than it looks. Mini has rules on `:root:has(…)`, so in Chromium every element that
// comes or goes also asks what depends on a `:has()`, and a subject that every row has (`*`, `:first-child`, `span`, `button`) answers
// "all of them": the whole window is styled again. With 500 tabs in the sidebar that was about 35 ms, three times for each tab closed.
// Give the subject a class or an attribute, or set a custom property on the element with `:has()` and read it below.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

const UI = join(import.meta.dirname, "../..");
const sheets = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? (["node_modules", "dist", "mock"].includes(e.name) ? [] : sheets(join(dir, e.name))) : e.name.endsWith(".css") ? [join(dir, e.name)] : []);

/** Split at `seps` outside brackets. */
function split(s: string, seps: string): string[] {
  const out = [""];
  let depth = 0;
  for (const c of s) {
    if ("([".includes(c)) depth++;
    if (")]".includes(c)) depth--;
    if (depth === 0 && seps.includes(c)) out.push(""); else out[out.length - 1] += c;
  }
  return out.map((x) => x.trim()).filter(Boolean);
}

/** Tags that every row of the sidebar is made of. */
const COMMON = /^(?:div|span|button|svg|path|li|b|i|img)$/;

/** The selectors of `css` with a `:has()` above a subject that any element could be. */
export function reachAll(css: string): string[] {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...plain.matchAll(/([^{};]+)\{/g)].flatMap((m) => split(m[1] ?? "", ",")).filter((sel) => {
    if (sel.startsWith("@")) return false;
    // The parts, each with the combinator before it: only what stands below the `:has()` is asked about from the root.
    const parts = split(sel.replace(/\s*([>+~])\s*/g, " $1"), " "), last = parts.pop() ?? "";
    if (/^[+~]/.test(last) || !parts.some((p) => p.includes(":has("))) return false;
    let name = last.replace(/^[>*\s]+/, "");
    for (let was = ""; was !== name;) { was = name; name = name.replace(/::?(?!is\(|where\()[a-z-]+(\([^()]*\))?/g, ""); }
    const any = split(/^:(?:is|where)\((.*)\)$/.exec(name)?.[1] ?? name, ",");
    return !any.length || any.some((n) => n.replace(/\*/g, "") === "" || COMMON.test(n));
  });
}

it("no rule in the window's own sheets styles everything below a :has()", () => {
  expect(reachAll(".a:has(b) > *, .a:has(.b) > :first-child, .a:has(b) > :first-child:not(.c) {} .a:has(b) > .c, .a > *, .a:has(b), .a:has(b) + *, .a:has(b) > :is(.c, .d) {} .a:has(b) span::after, .a:has(b) :is(.c, button), .a:has(b) span.c {}"))
    .toEqual([".a:has(b) > *", ".a:has(.b) > :first-child", ".a:has(b) > :first-child:not(.c)", ".a:has(b) span::after", ".a:has(b) :is(.c, button)"]);
  expect(sheets(UI).flatMap((f) => reachAll(readFileSync(f, "utf8")).map((s) => `${relative(UI, f)}: ${s}`))).toEqual([]);
});
