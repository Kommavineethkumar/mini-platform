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

test("a missing app's tile is dashed, not paler", () => {
  expect(/\.rc-tile\.missing \{([^}]*)\}/.exec(css("ui/styles.css"))?.[1]).toMatch(/dashed/);
});

test("the chosen days and event show in Windows contrast themes", () => {
  const rules = forced("ui/styles.css");
  for (const part of ['.rc-day[aria-pressed="true"]', '.rc-evt-opt[aria-pressed="true"]']) expect(rules).toContain(part);
});
