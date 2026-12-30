// The covers and the cards are drawn in the page's own colour, which comes from one file of the kit. Without it a cover is black.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const read = (...p: string[]) => readFileSync(join(import.meta.dirname, "..", ...p), "utf8");
it("loads the look that its page asks for", () => {
  expect(read("index.html")).toContain('class="mini-home" data-tone="violet"'); expect(read("src", "styles.css")).toContain("var(--home-tone)");
  expect(read("src", "main.tsx")).toContain('import "@mini/kit/src/parts/homeApp.css";');
});
