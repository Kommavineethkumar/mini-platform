import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("sheet titles, subtitles, labels and hints wrap long unbroken text", () => {
  const css = readFileSync(new URL("../src/ui/styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.mini-sheet \.dh \.st[^{]*\{[^}]*overflow-wrap:\s*anywhere/);
});

it("the line with the tabs takes a second row when large text fills it, so New never lies over Groups", () => {
  const css = readFileSync(new URL("../src/ui/styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.rc-head \{[^}]*flex-wrap: wrap/);
});
