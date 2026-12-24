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

test("fields keep an edge, and the open item and chosen filter show, in Windows contrast themes", () => {
  const rules = forced("styles.css");
  for (const part of [".secret-box", ".field > input", ".segments button.active", ".checks input:checked + span", ".item-row.selected"]) expect(rules).toContain(part);
});

test("a character set that is on has an ink edge, not only a tint", () => {
  expect(/\.checks input:checked \+ span \{([^}]*)\}/.exec(css("styles.css"))?.[1]).toContain("inset 0 0 0 var(--bw-md) var(--ink2)");
});
