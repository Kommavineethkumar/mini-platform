// What a person with low vision, large text, a contrast theme or less motion gets on the island.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

const src = join(__dirname, "..", "src");
const css = (name: string) => readFileSync(join(src, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** The body of the last rule whose selector is exactly this. */
const rule = (sheet: string, selector: string) => { const at = sheet.lastIndexOf(`${selector} {`); return at < 0 ? "" : sheet.slice(at + selector.length + 2, sheet.indexOf("}", at)); };
const forced = (sheet: string) => sheet.split("@media (forced-colors: active)").slice(1).join("\n");

it("draws no text too faint to read (the voice surface is always dark: its light inks are measured on black)", () => {
  expect(unreadable(src, { ".vi-bar": "light ink on the dark bar", ".vi-text": "light ink on the dark bar", '.vi[data-face="error"] .vi-text': "light ink on the dark bar", '.vi[data-face="error"] .vi-st-words': "light ink on the dark stage" })).toEqual([]);
});

it("sizes every word with the person's text size", () => {
  expect(css("styles.css").replace(/calc\([^)]*var\(--text-scale\)\)/g, "")).not.toMatch(/font(-size)?:[^;}]*\d(px)/);
});

it("says out of date without fading the row", () => {
  expect(css("styles.css")).not.toMatch(/\[data-stale\][^{]*\{[^}]*opacity/);
  expect(readFileSync(join(src, "ui/Dock.tsx"), "utf8")).not.toMatch(/opacity: 0\.6/);
});

it("follows Mini's own Reduce motion setting, not only the system's", () => {
  expect(css("styles.css")).toMatch(/:root\[data-motion="reduced"\] \.w \{ animation: vi-fade/);
  expect(css("styles.css")).toMatch(/:root:not\(\[data-motion="full"\]\) \.w \{ animation: vi-fade/);
  expect(readFileSync(join(src, "ui/Voice.tsx"), "utf8")).toMatch(/setStill\(reducedMotion\(\)\)/);
});

it("keeps recording, progress and mute visible in forced colours", () => {
  const f = forced(css("styles.css"));
  expect(rule(f, ".d-rec, .d-line i, .row-bar i")).toMatch(/Highlight/);
  expect(rule(f, '.vi-btn[aria-pressed="true"]')).toMatch(/Highlight/);
});
