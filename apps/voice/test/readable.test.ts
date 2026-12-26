// What a person with low vision or a contrast theme gets in Voice: a mic they can see on the lit orb, an edged menu, and a countdown that stays drawn.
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

it("rims the white mic on the lit orb and edges the menu at 3:1", () => {
  expect(rule(css("styles.css"), ".voice .orb:is(.on, .ink) > svg")).toMatch(/drop-shadow\(0 0 1px #2a1f6e\)/);
  expect(css("styles.css")).toMatch(/\.voice \.vbody > label select \{[^}]*border: 1px solid var\(--faint\)/);
});

it("says a new answer with weight as well as a dot", () => {
  expect(rule(css("ui/history.css"), ".voice .messages :is(.msg-who, .msg-state):has(> .msg-dot)")).toMatch(/font-weight: var\(--fw-semibold\)/);
});

it("keeps the closing countdown and the listening orb in forced colours", () => {
  const f = forced(css("styles.css"));
  expect(rule(f, ".voice .closing-bar > i")).toMatch(/Highlight/);
  expect(rule(f, ".voice .orb.on")).toMatch(/Highlight/);
});
