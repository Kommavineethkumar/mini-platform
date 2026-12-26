// How the app meets the edges of its pane (docs: the edge rules of 26 December 2026): one line where two parts meet, nothing cut square.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const read = (file: string): string => readFileSync(join(import.meta.dirname, "..", file), "utf8");

it("the cards fade under the bar of buttons", () => {
  const css = read("src/ui/Deck.tsx");
  expect(css).toContain('class="deck mini-scroll-fade" ref={deck}'); expect(css).toContain("useScrollEdges(deck");
});
