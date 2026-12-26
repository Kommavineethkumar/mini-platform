// How the app meets the edges of its pane (docs: the edge rules of 26 December 2026): one line where two parts meet, nothing cut square.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const read = (file: string): string => readFileSync(join(import.meta.dirname, "..", file), "utf8");
/** What the rule with exactly this selector says (the first that also has `with_`). */
const ruleIn = (css: string, selector: string, with_ = /./): string => [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((m) => m[1]!.trim() === selector && with_.test(m[2]!))?.[2] ?? "";

it("the steps pass under a line, as they do in the form", () => {
  const css = read("src/styles.css");
  expect(ruleIn(css, ".cook-nav", /position: sticky/)).toContain("border-top: var(--bw) solid var(--hair)");
});
