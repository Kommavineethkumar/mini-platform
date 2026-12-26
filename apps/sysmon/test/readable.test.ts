import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";
import { seriesDash } from "../src/ui/LineChart";

const src = fileURLToPath(new URL("../src", import.meta.url));
const css = (file: string) => readFileSync(`${src}/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** The rules of every forced-colours block (Windows contrast themes) of a stylesheet. */
const forced = (file: string) => [...css(file).matchAll(/@media \(forced-colors: active\) \{([\s\S]*?\})\s*\}/g)].map((m) => m[1]).join("\n");

test("every rule's text reads on the page, light and dark", () => {
  expect(unreadable(src)).toEqual([]);
});

test("each line of a chart has its own dash, so hue is not the only difference", () => {
  const dashes = [-1, 0, 1, 2, 3, 4].map((slot) => seriesDash(slot) ?? "solid");
  expect(new Set(dashes).size).toBe(dashes.length);
});

test("the bars stay drawn in Windows contrast themes", () => {
  const rules = forced("styles.css");
  for (const part of [".bar-fill"]) expect(rules).toContain(part);
});

test("words kept together still break where the line is too short for them, as with larger text", () => {
  expect(css("styles.css")).toMatch(/\.sm \.whole \{ display: inline-block; max-width: 100%; \}/);
  expect(css("styles.css")).not.toMatch(/\.whole \{[^}]*nowrap/);
});
