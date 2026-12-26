// How the app meets the edges of its pane (docs: the edge rules of 26 December 2026): one line where two parts meet, nothing cut square.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const read = (file: string): string => readFileSync(join(import.meta.dirname, "..", file), "utf8");

it("rows fade where the list is cut", () => {
  const css = read("src/App.tsx");
  expect(css).toMatch(/ref=\{rowsRef\} class="scroll mini-scroll-fade"/); expect(css).toContain("useScrollEdges(rowsRef");
});
