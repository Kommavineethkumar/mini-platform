// What the sheets must hold that no test in a made-up page can see.
// What a rule costs while a long note is written in. A selector that looks inside something with `:has()` and ends in a bare tag has
// the browser read the style of every such tag in the whole app again at each change in it: with "Text that looks like what it
// means" on, `span` at the end of one rule cost 40 ms at each key in a note of 50,000 letters. A class at the end costs nothing.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const src = join(import.meta.dirname, "../src");
const sheets = (readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith(".css"));
/** The selectors of a sheet, one by one: commas inside brackets part nothing. */
const selectors = (css: string): string[] => [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(?:^|[{};])\s*([^{};@]+)\{/g)].flatMap((m) => {
  const out = [""]; let deep = 0;
  for (const c of m[1] ?? "") { if (c === "(") deep++; if (c === ")") deep--; if (c === "," && !deep) out.push(""); else out[out.length - 1] += c; }
  return out.map((s) => s.trim()).filter(Boolean);
});

it("no rule that looks inside with :has() ends in a bare tag", () => {
  expect(sheets.length).toBeGreaterThan(20);
  const costly = sheets.flatMap((f) => selectors(readFileSync(join(src, f), "utf8")).filter((s) => /:has\(/.test(s) && /[\s>+~](?:span|div|i|b|a|p)$/.test(s)).map((s) => `${f}: ${s}`));
  expect(costly).toEqual([]);
});

it("the drawn lines of a note take their side from their own letters, as the box does", () => {
  const read = (f: string) => readFileSync(join(src, f), "utf8");
  expect(read("styles.css")).toMatch(/textarea\.body \{[^}]*unicode-bidi: plaintext/);
  expect(read("livemarks/livemarks.css")).toMatch(/\.live-sheet > div, \.notes \.live-twin > div \{[^}]*unicode-bidi: plaintext/);
});
