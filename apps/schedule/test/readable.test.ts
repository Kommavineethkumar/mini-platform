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

test("the times on the river are not dimmed, and Now is white on a red that carries it", () => {
  expect(css("styles.css")).not.toMatch(/\.river-(?:stone-when|flag\[aria-disabled="true"\]) \{[^}]*opacity/);
  expect(/\.river-now span \{([^}]*)\}/.exec(css("styles.css"))?.[1]).toContain("background: var(--badge-red)");
});

test("today, the live event and the picked task stay visible in Windows contrast themes", () => {
  const rules = forced("styles.css");
  for (const part of [".month-day.today", ".ev.live .ev-body", '.river-task-pick[aria-pressed="true"]']) expect(rules).toContain(part);
});
