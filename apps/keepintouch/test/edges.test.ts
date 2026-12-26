// The edges inside this app: what stands beside what, and how far apart. Read from the style sheet itself, so a later edit
// that brings a fault back is caught without a browser.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
test("the list's scrollbar keeps clear of the card beside it", () => {
  const rule = css.split("\n").find((l) => l.startsWith(".kt-beside {"));
  expect(rule).toMatch(/padding-left: var\(--sp-2\)|padding(-inline)?: [^;]*var\(--sp-2\)/);
});
