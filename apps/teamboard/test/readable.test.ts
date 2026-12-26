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

test("a choice that is not picked keeps full-strength words", () => {
  expect(css("styles.css")).not.toMatch(/\nbutton\.opt \{[^}]*opacity/);
});

test("the open task, the chosen option and progress stay visible in Windows contrast themes", () => {
  const rules = forced("styles.css");
  for (const part of [".tv tr.sel td", ".tl-pill.sel", ".ty.on", "button.opt.on", ".ms-bar i", ".col.over"]) expect(rules).toContain(part);
});
