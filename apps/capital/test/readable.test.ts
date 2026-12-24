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

test("a pressed chip shows in Windows contrast themes", () => {
  const rules = forced("styles.css");
  for (const part of ['button[aria-pressed="true"]']) expect(rules).toContain(part);
});

test("the week's bars stay drawn in Windows contrast themes", () => {
  const rules = forced("patterns.css");
  for (const part of [".pt-bar > span", ".pt-col > span"]) expect(rules).toContain(part);
});
