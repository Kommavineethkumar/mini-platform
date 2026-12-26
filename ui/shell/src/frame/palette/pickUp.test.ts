import { describe, expect, it } from "vitest";
import type { PaletteItem } from "../../state/rank";
import { OWN_GROUP_KEY, type PaletteGroup } from "./bar";
import { placePickUp } from "./pickUp";

const row = (id: string): PaletteItem => ({ id, kind: "action", title: id });
const group = (key: string | undefined, n: number): PaletteGroup => ({ kind: "action", ...(key ? { key } : {}), title: key ? "In Notes" : "Apps", items: Array.from({ length: n }, (_, i) => row(`${key ?? "x"}${i}`)) });

describe("where Pick up again stands", () => {
  it("follows the first three of a pane's many commands, so it is in sight, and the rest of them follow it", () => {
    const out = placePickUp([group(OWN_GROUP_KEY, 9), group(undefined, 2)], [row("again")]);
    expect(out.map((g) => [g.title, g.items.length])).toEqual([["In Notes", 3], ["Pick up again", 1], ["More in Notes", 6], ["Apps", 2]]);
  });
  it("leaves a short list of them whole, and leads when there are none", () => {
    expect(placePickUp([group(OWN_GROUP_KEY, 4), group(undefined, 2)], [row("again")]).map((g) => g.title)).toEqual(["In Notes", "Pick up again", "Apps"]);
    expect(placePickUp([group(undefined, 2)], [row("again")]).map((g) => g.title)).toEqual(["Pick up again", "Apps"]);
  });
});
