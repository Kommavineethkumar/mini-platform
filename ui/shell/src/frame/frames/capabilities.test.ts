// @vitest-environment happy-dom
// (The registry imports each frame's component, and through it the shell's store, which reads the page's location.)
import { describe, expect, it } from "vitest";
import { PACK_FRAMES } from "../../state/frameOptions";
import { FRAMES } from "./registry";
import { FRAME_SIDEBAR_OPTIONS, frameHasTopBar, frameOptionNote, frameSupports, NO_TOP_BAR_NOTE, type SidebarOption } from "./capabilities";
import { must } from "../../testSupport";

const OPTIONS: SidebarOption[] = ["layout", "collapse", "hoverReveal", "colour", "transparency", "width"];

describe("frame sidebar capabilities", () => {
  it("has an entry for classic and every registered frame", () => {
    expect(Object.keys(FRAME_SIDEBAR_OPTIONS).sort()).toEqual([...PACK_FRAMES].sort());
    for (const id of Object.keys(FRAMES)) expect(FRAME_SIDEBAR_OPTIONS[id as keyof typeof FRAME_SIDEBAR_OPTIONS], id).toBeDefined();
  });
  it("classic supports every option and needs no note", () => {
    for (const o of OPTIONS) expect(frameSupports("classic", o)).toBe(true);
    expect(frameOptionNote("classic")).toBeUndefined();
  });
  it("a frame that ignores some option says so in one short sentence", () => {
    for (const f of PACK_FRAMES) {
      if (OPTIONS.every((o) => frameSupports(f, o))) continue;
      const note = frameOptionNote(f);
      expect(note, f).toBeTruthy();
      expect(must(note).length, f).toBeLessThan(140);
    }
  });
  it("only classic has the top bar the island sits in, and the note for the others is one short sentence", () => {
    for (const f of PACK_FRAMES) expect(frameHasTopBar(f), f).toBe(f === "classic");
    expect(NO_TOP_BAR_NOTE.length).toBeLessThan(140);
  });
});
