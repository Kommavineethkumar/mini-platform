// Sweep finding: the selected note's time sat on the --sel fill in --faint, then --muted, and measured 4.2–4.27:1 in
// Dial, Pearl and Shapes light. It reads in --ink2 there (AA in every pack); unselected rows use --muted: --faint measured 4.15-4.43:1 on the plain list in the same packs.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

it("draws the selected note's time, second line and open tasks in --ink2 on the selection fill", () => {
  expect(css).toMatch(/\.notes \.item\[aria-current="true"\] :is\(\.when, \.sub, \.tasks\) \{ color: var\(--ink2\); \}/);
  expect(css).not.toMatch(/\.item\[aria-current="true"\] [^{]*\.when[^{]*\{ color: var\(--(muted|faint)\)/);
});

it("draws every other note's time in --muted, not --faint", () => {
  expect(css).toMatch(/\.notes \.item \.when \{[^}]*color: var\(--muted\)/);
  expect(css).not.toMatch(/\.notes \.item \.when \{[^}]*color: var\(--faint\)/);
});
