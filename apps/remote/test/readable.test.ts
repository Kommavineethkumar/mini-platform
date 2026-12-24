import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

const src = fileURLToPath(new URL("../src", import.meta.url));
const css = (file: string) => readFileSync(`${src}/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** The rules of every forced-colours block (Windows contrast themes) of a stylesheet. */
const forced = (file: string) => [...css(file).matchAll(/@media \(forced-colors: active\) \{([\s\S]*?\})\s*\}/g)].map((m) => m[1]).join("\n");

test("every rule's text reads on the page, light and dark", () => {
  expect(unreadable(src)).toEqual([]);
});

test("white words on red keep one red in both themes: --danger is a pale coral on dark (2.70:1)", () => {
  expect(css("styles.css")).not.toMatch(/background: var\(--danger\)/);
});

test("the open tab has a bar as well as a colour, and an activity that went stale is not paler", () => {
  expect(/\.m-tabs button\.on \{([^}]*)\}/.exec(css("styles.css"))?.[1]).toMatch(/box-shadow: inset 0 2px 0/);
  expect(css("styles.css")).not.toMatch(/\.(?:actv\.stale|rh-pad\.off|sl-item\.st-undone) \{[^}]*opacity/);
});

test("Mini's own Reduce motion stops the slides and the gliding bars", () => {
  for (const part of [".pocket-stop", ".rc-bar > i", ".notice"]) expect(css("styles.css")).toMatch(new RegExp(`\\[data-motion="reduced"\\][^{]*${part.replace(/[.]/g, "\\.")}`));
});

test("what is on, open or running stays visible in Windows contrast themes", () => {
  const rules = forced("styles.css");
  for (const part of [".tb-btn.on", ".chip.follow.on", ".seg button.on", ".m-tabs button.on", ".rc-bar > i", ".live-dot"]) expect(rules).toContain(part);
});
