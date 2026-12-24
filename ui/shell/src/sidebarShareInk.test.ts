import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// The mark on a shared tab is a small drawing on the side bar's grey: the raw accent measured 3.6:1 there, the readable one 4.5:1 or more.
it("draws the shared-tab mark in the readable accent", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "sidebar.css"), "utf8");
  expect(/^\.sb-fw > \.sb-share \{[^}]*\}/m.exec(css)?.[0]).toContain("color: var(--accent-text)");
});
