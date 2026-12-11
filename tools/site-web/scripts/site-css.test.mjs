import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const css = readFileSync(fileURLToPath(new URL("../public/site.css", import.meta.url)), "utf8");

test("[hidden] hides an element even when a class gives it display: inline-flex", () => {
  // .btn sets display and would otherwise beat the browser's [hidden] rule, showing the Surprise buttons from first paint.
  assert.match(css, /^\.btn\s*\{[^}]*display:\s*inline-flex/m);
  assert.match(css, /^\[hidden\]\s*\{\s*display:\s*none\s*!important/m);
});

test("the button hover follows the palette instead of a fixed grey", () => {
  assert.match(css, /^\.btn:hover\s*\{[^}]*var\(--raised\)/m);
});
