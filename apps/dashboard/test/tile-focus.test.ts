// Systematic pass (Pearl light): a click on the Greeting tile's blank space focused the tile (tabindex -1), and the
// next key press turned on :focus-visible, ringing the whole tile. Outside edit mode a tile is not focusable by click;
// the controller makes it focusable only when it moves focus there itself (after a widget is added or moved).
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

it("gives a tile a tabindex only in edit mode", () => {
  expect(src("../src/ui/Grid.tsx")).toContain("tabIndex={editing ? 0 : undefined}");
});

it("makes a tile focusable before focusing it programmatically", () => {
  expect(src("../src/ui/gridctl.ts")).toMatch(/if \(el && !el\.hasAttribute\("tabindex"\)\) el\.tabIndex = -1; el\?\.focus\(/);
});
