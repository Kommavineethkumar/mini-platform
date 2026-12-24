import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

const src = fileURLToPath(new URL("../src", import.meta.url));
const css = (file: string) => readFileSync(`${src}/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

test("every rule's text reads on the page, light and dark", () => {
  expect(unreadable(src)).toEqual([]);
});

test("a paused timer's arc is a readable grey, not a faded one, and the controls grow for a finger", () => {
  expect(/\.dial\.paused \.arc \{([^}]*)\}/.exec(css("styles.css"))?.[1]).toBe(" stroke: var(--muted); ");
  for (const name of [".duration", ".btn.cta", ".sec-btn"]) expect(css("styles.css").split(`\n${name} {`)[1]?.split("}")[0]).toMatch(/min-height: max\(\d+px, var\(--hit/);
});
