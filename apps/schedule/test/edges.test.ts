// How the app meets the edges of its pane (docs: the edge rules of 26 December 2026): one line where two parts meet, nothing cut square.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const read = (file: string): string => readFileSync(join(import.meta.dirname, "..", file), "utf8");
/** What the rule with exactly this selector says (the first that also has `with_`). */
const ruleIn = (css: string, selector: string, with_ = /./): string => [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((m) => m[1]!.trim() === selector && with_.test(m[2]!))?.[2] ?? "";

it("the last week ends at the edge of the pane, which has a line of its own", () => {
  const css = read("src/styles.css");
  expect(ruleIn(css, ".schedule-app .month-week:last-child")).toContain("border-bottom: 0");
});

it("events of the outer days keep clear of the edge", () => {
  const css = read("src/styles.css");
  expect(ruleIn(css, ".schedule-app :is(.month-day, .allday-cell):last-child")).toContain("padding-right: var(--sp-1)");
});
