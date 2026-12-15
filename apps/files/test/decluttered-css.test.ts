// The rest state is calmer, but nothing may become unreachable: checkpoint Restore buttons fade in, they are never removed.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

it("shows a checkpoint's Restore on hover, focus, selection and touch screens, without display:none", () => {
  const rules = css.split("\n").filter(line => line.includes(".checkpoint-restore"));
  expect(rules.join("\n")).toContain(".checkpoint-card .checkpoint-restore { opacity: 0;");
  expect(rules.join("\n")).toMatch(/\.checkpoint-card:hover \.checkpoint-restore, \.checkpoint-card:focus-within \.checkpoint-restore, \.checkpoint-card\.inspected \.checkpoint-restore \{ opacity: 1; \}/);
  expect(rules.join("\n")).toMatch(/@media \(hover: none\) \{ \.checkpoint-card \.checkpoint-restore \{ opacity: 1; \} \}/);
  for (const rule of rules) {
    expect(rule).not.toContain("display: none");
    expect(rule).not.toContain("visibility: hidden");
  }
});

it("drops the styles of the removed workspace picker and preview footer", () => {
  expect(css).not.toContain(".root-switch");
  expect(css).not.toContain(".preview-footer");
});
