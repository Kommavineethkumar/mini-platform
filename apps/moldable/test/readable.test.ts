// What a person with low vision, large text or a contrast theme gets in Moldable: a search field made of Mini's own colours, line numbers that keep to their lines, and marked rows.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

const src = join(__dirname, "..", "src");
const css = (name: string) => readFileSync(join(src, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const forced = (sheet: string) => sheet.split("@media (forced-colors: active)").slice(1).join("\n");

it("draws no text too faint to read", () => {
  expect(unreadable(src)).toEqual([]);
});

it("takes every colour and size from Mini: no hex, no rgba, no name the theme does not have", () => {
  const all = css("styles.css") + css("ui/surfaces.css");
  expect(all).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  expect(all).not.toMatch(/var\(--(border|surface-2|text|text-muted)[,)]/);
});

it("edges the Examples search at 3:1 and gives its clear button a 24 px target", () => {
  expect(css("ui/surfaces.css")).toMatch(/\.sf-search \{[^}]*border: 1px solid var\(--faint\)/);
  expect(css("ui/surfaces.css")).toMatch(/\.sf-search-clear \{[^}]*width: 24px; height: 24px/);
});

it("grows a line number's row with the script's lines", () => {
  expect(css("styles.css")).toMatch(/\.mo-editor-gutter div \{[^}]*height: calc\(20px \* var\(--text-scale\)\)/);
});

it("marks the open tab and the chosen row in forced colours", () => {
  expect(forced(css("styles.css"))).toMatch(/\.mo-tabs \[role="tab"\]\[aria-selected="true"\][^{]*\{ outline: 2px solid Highlight/);
  expect(forced(css("ui/surfaces.css"))).toMatch(/\.sf-examples tr\[aria-current="true"\] \{ outline: 2px solid Highlight/);
});
