// What a person with low vision or a contrast theme reads on the board: text in readable inks and fills, and no state that is only a wash.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

const src = join(__dirname, "..", "src");
const css = readFileSync(join(src, "styles.css"), "utf8"), nav = readFileSync(join(src, "navigation.css"), "utf8");
const rule = (sheet: string, selector: string) => sheet.split("\n").filter((l) => l.trim().startsWith(selector)).join("\n");

it("draws no text too faint to read", () => {
  expect(unreadable(src)).toEqual([]);
});

it("writes light ink on the fill made for it, in the peek name and the finished timer", () => {
  for (const s of [".canvas-app .peek-name {", ".canvas-app .timer-pill[data-up] {"]) expect(rule(css, s)).toMatch(/background: var\(--accent-fill\); color: var\(--on-accent\)/);
  expect(rule(css, ".canvas-app .timer-pill[data-up] :is(.timer-time, .timer-who)")).toMatch(/color: inherit/);
});

it("shows the board through the peek box instead of covering it", () => {
  expect(rule(css, ".canvas-app .peek-box {")).toMatch(/border: 2px solid var\(--accent\);.*background: var\(--a-drop\)/);
});

it("draws the cursor chat field's focus as an outline (the ring token is a colour, not a shadow)", () => {
  expect(css).not.toMatch(/box-shadow:[^;}]*var\(--focus-ring\)/);
  expect(rule(css, ".canvas-app input.say-input:focus-visible")).toMatch(/outline: 2px solid var\(--focus-ring\)/);
});

it("keeps every chosen row marked in forced colours", () => {
  const forced = css.slice(css.lastIndexOf("@media (forced-colors: active)"));
  expect(rule(forced, '.canvas-app .fb-tag[aria-current="true"]')).toMatch(/background: Highlight; color: HighlightText/);
  expect(rule(forced, ".canvas-app .wk-item[data-chosen]")).toMatch(/Highlight/);
  expect(rule(forced, ".canvas-app .review-swatch")).toMatch(/forced-color-adjust: none/);
  expect(nav.slice(nav.indexOf("@media (forced-colors: active) {\n"))).toMatch(/canvas-cmd-row\[aria-selected="true"\].*data-current\] \{ outline: 2px solid Highlight/);
});
