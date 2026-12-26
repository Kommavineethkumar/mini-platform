// How the app meets the edges of its pane (docs: the edge rules of 26 December 2026): one line where two parts meet, nothing cut square.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const read = (file: string): string => readFileSync(join(import.meta.dirname, "..", file), "utf8");
/** What the rule with exactly this selector says (the first that also has `with_`). */
const ruleIn = (css: string, selector: string, with_ = /./): string => [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((m) => m[1]!.trim() === selector && with_.test(m[2]!))?.[2] ?? "";

it("the heading of a table that stays draws its own line", () => {
  const css = read("src/styles.css");
  expect(ruleIn(css, ".csv-wrap th", /position: sticky/)).toMatch(/box-shadow: inset 0 calc\(-1 \* var\(--bw\)\) 0/);
});

it("so does the heading of a compared table", () => {
  const css = read("src/compare/compare.css");
  expect(ruleIn(css, ".cmp-table thead th")).toMatch(/box-shadow: inset 0 calc\(-1 \* var\(--bw\)\) 0/);
});
