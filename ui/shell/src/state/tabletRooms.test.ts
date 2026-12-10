// Rooms on a tablet (labs.tabletrooms): the pure part, state/tabletRooms.ts.
import { describe, expect, it } from "vitest";
import { EDGE, SWIPE_MIN, TABLET_MAX, TABLET_MIN, classifySwipe, paneCountWords, roomCardLabel, stepCard, tabletModeFor, tabletSplit, type Track } from "./tabletRooms";

const t = (x0: number, y0: number, x1: number, y1: number): Track => ({ x0, y0, x1, y1 });

describe("when the tablet mode is on", () => {
  it("never with the lab off, at any width or pointer", () => {
    for (const width of [320, 640, 800, 1024, 1280, 1920]) for (const coarse of [false, true]) expect(tabletModeFor({ on: false, width, coarse })).toBe(false);
  });
  it("from 640 to 1024 px with a mouse, and not around them", () => {
    expect(tabletModeFor({ on: true, width: TABLET_MIN - 1, coarse: false })).toBe(false);
    expect(tabletModeFor({ on: true, width: TABLET_MIN, coarse: false })).toBe(true);
    expect(tabletModeFor({ on: true, width: 800, coarse: false })).toBe(true);
    expect(tabletModeFor({ on: true, width: TABLET_MAX, coarse: false })).toBe(true);
    expect(tabletModeFor({ on: true, width: TABLET_MAX + 1, coarse: false })).toBe(false);
    expect(tabletModeFor({ on: true, width: 1440, coarse: false })).toBe(false);
  });
  it("by touch at any width from 640 px, but not on a phone-width window", () => {
    expect(tabletModeFor({ on: true, width: 1366, coarse: true })).toBe(true);
    expect(tabletModeFor({ on: true, width: 2048, coarse: true })).toBe(true);
    expect(tabletModeFor({ on: true, width: 430, coarse: true })).toBe(false);
    expect(tabletModeFor({ on: true, width: Number.NaN, coarse: true })).toBe(false);
  });
});

describe("how a split shows", () => {
  it("off the mode, every column stands in the grid", () => {
    for (const n of [1, 2, 3]) expect(tabletSplit(n, false)).toEqual({ shown: n, slide: null });
  });
  it("in the mode, two stand side by side and the third waits as the slide-over", () => {
    expect(tabletSplit(1, true)).toEqual({ shown: 1, slide: null });
    expect(tabletSplit(2, true)).toEqual({ shown: 2, slide: null });
    expect(tabletSplit(3, true)).toEqual({ shown: 2, slide: 2 });
  });
});

describe("words", () => {
  it("count panes as before off the mode, and say a three-pane room folds in it", () => {
    expect(paneCountWords(1, false)).toBe("1 pane");
    expect(paneCountWords(3, false, "Notes")).toBe("3 panes");
    expect(paneCountWords(2, true)).toBe("2 panes");
    expect(paneCountWords(3, true, "Notes")).toBe("2 panes side by side and Notes in the slide-over");
    expect(paneCountWords(3, true)).toBe("2 panes side by side and 1 more in the slide-over");
  });
  it("name a card by its room, what it makes and whether you are in it", () => {
    expect(roomCardLabel({ name: "Weekly plan", panes: ["Notes", "Agent"], current: true, tablet: true })).toBe("Weekly plan: Notes beside Agent, you are here");
    expect(roomCardLabel({ name: "Ferry", panes: ["Browser", "Notes", "Terminal"], current: false, tablet: true })).toBe("Ferry: Browser beside Notes, Terminal in the slide-over");
    expect(roomCardLabel({ name: "Ferry", panes: ["Browser", "Notes", "Terminal"], current: false, tablet: false })).toBe("Ferry: Browser beside Notes beside Terminal");
    expect(roomCardLabel({ name: "Blank", panes: [], current: false, tablet: true })).toBe("Blank: empty");
  });
});

describe("moving between cards with the keys", () => {
  it("steps along a row, by rows, and to either end, and stays inside", () => {
    expect(stepCard(0, 7, 3, "ArrowRight")).toBe(1);
    expect(stepCard(6, 7, 3, "ArrowRight")).toBe(6);
    expect(stepCard(0, 7, 3, "ArrowLeft")).toBe(0);
    expect(stepCard(1, 7, 3, "ArrowDown")).toBe(4);
    expect(stepCard(5, 7, 3, "ArrowDown")).toBe(6);
    expect(stepCard(4, 7, 3, "ArrowUp")).toBe(1);
    expect(stepCard(1, 7, 3, "ArrowUp")).toBe(0);
    expect(stepCard(3, 7, 3, "Home")).toBe(0);
    expect(stepCard(3, 7, 3, "End")).toBe(6);
    expect(stepCard(3, 7, 0, "ArrowDown")).toBe(4);
  });
  it("ignores other keys and an empty sheet", () => {
    expect(stepCard(0, 7, 3, "a")).toBeNull();
    expect(stepCard(0, 0, 3, "ArrowRight")).toBeNull();
  });
});

describe("what a touch was", () => {
  const H = 800;
  it("two fingers travelling level the same way move a room: left is next, right is previous", () => {
    expect(classifySwipe([t(500, 300, 380, 310), t(560, 360, 430, 350)], H)).toBe("next");
    expect(classifySwipe([t(300, 300, 420, 290), t(340, 360, 470, 365)], H)).toBe("prev");
  });
  it("two fingers that are too short, diagonal, or going apart are nothing", () => {
    expect(classifySwipe([t(500, 300, 500 - SWIPE_MIN + 1, 300), t(560, 360, 460, 360)], H)).toBeNull();
    expect(classifySwipe([t(500, 300, 380, 400), t(560, 360, 430, 460)], H)).toBeNull();
    expect(classifySwipe([t(500, 300, 380, 300), t(560, 360, 690, 360)], H)).toBeNull();
  });
  it("one finger moves a room only along the bottom edge", () => {
    expect(classifySwipe([t(600, H - 6, 400, H - 10)], H)).toBe("next");
    expect(classifySwipe([t(300, H - EDGE, 500, H - 20)], H)).toBe("prev");
    expect(classifySwipe([t(600, H - EDGE - 1, 400, H - 30)], H)).toBeNull();
    expect(classifySwipe([t(600, 300, 400, 300)], H)).toBeNull();
    expect(classifySwipe([t(600, H - 4, 560, H - 4)], H)).toBeNull();
  });
  it("three fingers, or none, are nothing", () => {
    expect(classifySwipe([], H)).toBeNull();
    expect(classifySwipe([t(500, 300, 380, 300), t(560, 360, 430, 360), t(600, 400, 470, 400)], H)).toBeNull();
  });
});
