// @vitest-environment happy-dom
// Which palette rows lead with the accent tile, checked by rendering `ItemMark` for every kind rather than reading the source:
// the entry-point kinds do (in a row), the detail preview never does, content, other programs and the bot avatar never do.
import { describe, expect, it } from "vitest";
import { h, render } from "preact";
import { ItemMark, LEAD_KINDS } from "./Palette";
import type { PaletteItem, PaletteKind } from "../state/rank";

// A Record, so a kind added to `PaletteKind` fails the type-check here until it is decided.
const LEADS: Record<PaletteKind, boolean> = {
  app: true, view: true, setting: true, action: true, verb: true, agent: true,
  calc: false, quicklink: false, clipboard: false, tiling: false, sysapp: false, system: false, tab: false, bookmark: false,
  history: false, recent: false, chat: false, note: false, file: false, task: false, recipe: false, bot: false, found: false, web: false,
};
const KINDS = Object.keys(LEADS) as PaletteKind[];

const mark = (kind: PaletteKind, props: { size: number; lead?: boolean }) => {
  const host = document.createElement("div");
  const it: PaletteItem = { id: `t:${kind}`, kind, title: kind, icon: "zap" } as PaletteItem;
  render(h(ItemMark, { it, ...props }), host);
  return host;
};

describe("the accent tile in palette rows", () => {
  it("the table covers every kind and agrees with LEAD_KINDS", () => {
    expect([...LEAD_KINDS].sort()).toEqual(KINDS.filter((k) => LEADS[k]).sort());
  });
  for (const kind of KINDS) {
    it(`${kind}: row ${LEADS[kind] ? "carries" : "does not carry"} the lead tile; the 34px preview never does`, () => {
      expect(mark(kind, { size: 28, lead: true }).querySelector(".lead-tile") !== null).toBe(LEADS[kind]);
      expect(mark(kind, { size: 34 }).querySelector(".lead-tile")).toBeNull();
      expect(mark(kind, { size: 28 }).querySelector(".lead-tile")).toBeNull();
    });
  }
});
