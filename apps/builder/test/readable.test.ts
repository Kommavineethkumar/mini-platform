// What a person with low vision, a contrast theme or less motion gets in Builder: readable text, and every chosen thing marked by more than a wash.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

const src = join(__dirname, "..", "src");
const css = (name: string) => readFileSync(join(src, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** The body of the last rule whose selector is exactly this. */
const rule = (sheet: string, selector: string) => { const at = sheet.lastIndexOf(`${selector} {`); return at < 0 ? "" : sheet.slice(at + selector.length + 2, sheet.indexOf("}", at)); };
const forced = (sheet: string) => sheet.split("@media (forced-colors: active)").slice(1).join("\n");

it("draws no text too faint to read", () => {
  expect(unreadable(src)).toEqual([]);
});

it("quietens an undone change, an unavailable choice and small labels with a readable ink, not a fade", () => {
  const styles = css("styles.css"), studio = css("studio.css");
  for (const s of [".bd-turn-undone :is(.bd-turn-ask, .bd-turn-say)", ".sa-opt.off b"]) expect(rule(styles, s), s).toMatch(/color: var\(--muted\)/);
  for (const s of [".intent-start small", ".studio-panes h3", ".canvas-block small"]) { expect(rule(studio, s), s).toMatch(/color: var\(--muted\)/); expect(rule(studio, s), s).not.toMatch(/opacity/); }
  for (const s of [".flk-body", ".flk-count", '.sa-part[data-asked="false"]', ".bd-versions .is-undone button"]) expect(rule(s.startsWith(".flk") ? studio : styles, s), s).not.toMatch(/(^|[^-])opacity/);
});

it("writes a problem count and a version number on a ground made for them", () => {
  expect(rule(css("styles.css"), ".badge-n")).toMatch(/background: var\(--badge-red\); color: var\(--on-badge\)/);
  expect(rule(css("styles.css"), ".bd-versions-n")).toMatch(/background: var\(--pop\); color: var\(--ink\)/);
});

it("fills the star it marks a tile with", () => {
  expect(rule(css("styles.css"), '.fo-top .fo-icon[aria-pressed="true"] svg')).toMatch(/fill: currentColor/);
});

it("keeps the chosen blueprint, way in and layer, and every progress bar, in forced colours", () => {
  const styles = forced(css("styles.css")), studio = forced(css("studio.css"));
  expect(rule(styles, '.bp[aria-checked="true"]')).toMatch(/outline: 2px solid Highlight/);
  expect(rule(styles, ":is(.rd-bar, .tile progress, .budget progress)::-webkit-progress-value")).toMatch(/Highlight/);
  expect(rule(studio, '.intent-start button[aria-pressed="true"], .layer-tree button[aria-pressed="true"]')).toMatch(/outline: 2px solid Highlight/);
});

it("scrolls smoothly only with full motion", () => {
  expect(readFileSync(join(src, "ui/StartScreen.tsx"), "utf8")).not.toMatch(/behavior: "smooth"/);
});
