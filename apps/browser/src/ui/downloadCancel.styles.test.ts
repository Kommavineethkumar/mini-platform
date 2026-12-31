// @vitest-environment happy-dom
// More and Remove arrive over the end of a row in Downloads when the pointer is on it. Over a running download that end is Cancel.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("does not lay a running download's More and Remove over its Cancel", () => {
  const css = readFileSync(resolve(__dirname, "styles.css"), "utf8");
  const over = [...css.matchAll(/^ *(\.dl-row[^{}]*\.row-acts) \{[^}]*position: absolute/gm)].map((m) => m[1]!);
  expect(over).toHaveLength(1);
  const acts = (row: string) => { document.body.innerHTML = `<div class="dl-row">${row}<span class="row-acts"></span></div>`; return document.querySelector(".row-acts")!; };
  expect(acts("").matches(over[0]!)).toBe(true);
  expect(acts(`<button class="btn dl-cancel">Cancel</button>`).matches(over[0]!)).toBe(false);
});
