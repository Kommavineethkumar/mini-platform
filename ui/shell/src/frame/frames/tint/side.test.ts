import { describe, expect, it } from "vitest";
import { HOVER_DELAY, LEAVE_DELAY, peekStep, reduceSide, sideDocked, SIDE_NARROW } from "./side";

describe("tint sidebar card", () => {
  it("opens and closes with the button", () => {
    expect(reduceSide(false, { type: "toggle" })).toBe(true);
    expect(reduceSide(true, { type: "toggle" })).toBe(false);
  });

  it("opens when the hover timer runs out and closes when the leave timer does", () => {
    expect(reduceSide(false, { type: "peek" })).toBe(true);
    expect(reduceSide(true, { type: "unpeek" })).toBe(false);
  });

  it("closes on a released outside press, a chosen row, and docking; stays closed when closed", () => {
    for (const type of ["stage", "pick", "dock"] as const) {
      expect(reduceSide(true, { type })).toBe(false);
      expect(reduceSide(false, { type })).toBe(false);
    }
  });

  it("keeps the card on an Escape something nearer took, and closes on any other", () => {
    expect(reduceSide(true, { type: "escape", handled: true })).toBe(true);
    expect(reduceSide(true, { type: "escape", handled: false })).toBe(false);
    expect(reduceSide(false, { type: "escape", handled: true })).toBe(false);
  });

  it("closes when focus leaves for somewhere that is not the card, its button or a layer opened from it", () => {
    expect(reduceSide(true, { type: "focusout", inside: false })).toBe(false);
    expect(reduceSide(true, { type: "focusout", inside: true })).toBe(true);
  });

  it("is a docked column only on a wide window the person has not hidden it on", () => {
    expect(sideDocked(false, false)).toBe(true);
    expect(sideDocked(true, false)).toBe(false);
    expect(sideDocked(false, true)).toBe(false);
    expect(SIDE_NARROW).toBe(720);
  });

  it("waits before opening and a little longer before closing", () => {
    expect(HOVER_DELAY).toBeGreaterThan(0);
    expect(LEAVE_DELAY).toBeGreaterThan(HOVER_DELAY);
  });
});

describe("tint hover timers", () => {
  it("arms the open timer for a mouse entering the edge, and clears it for a mouse leaving", () => {
    expect(peekStep("edge-enter", "mouse", false)).toBe("arm-open");
    expect(peekStep("edge-leave", "mouse", false)).toBe("clear");
  });

  it("does not hover for a finger, a pen or an unknown pointer", () => {
    for (const type of ["touch", "pen", ""]) {
      for (const e of ["edge-enter", "edge-leave", "card-enter", "card-leave"] as const) expect(peekStep(e, type, true)).toBe("none");
    }
  });

  it("keeps an open card open while the mouse is on the edge or the card, and arms the close timer when it leaves the card", () => {
    expect(peekStep("edge-enter", "mouse", true)).toBe("clear");
    expect(peekStep("card-enter", "mouse", true)).toBe("clear");
    expect(peekStep("card-leave", "mouse", true)).toBe("arm-close");
    expect(peekStep("card-leave", "mouse", false)).toBe("none");
  });

  it("never opens or closes on a cancelled pointer, whatever it was: it only clears a pending timer", () => {
    for (const type of ["mouse", "touch", "pen", ""]) {
      for (const open of [false, true]) expect(peekStep("cancel", type, open)).toBe("clear");
    }
  });
});
