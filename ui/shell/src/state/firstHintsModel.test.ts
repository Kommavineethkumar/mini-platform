// First-run hints (flow ONB-22), the pure half: memory, when a hint may show, its line from the shortcuts model, and placement.
import { describe, expect, it } from "vitest";
import {
  EMPTY_MEMORY, HINTS, HINT_IDS, hintForCommand, hintLine, markSeen, parseMemory, placeHint, serializeMemory, setOff, verdict,
  type Rect,
} from "./firstHintsModel";
import { DEFAULT_KEYS } from "./shortcutsModel";

describe("the hints", () => {
  it("each teaches a command the shortcuts model has a default key for, so the key shown is the key that works", () => {
    for (const id of HINT_IDS) expect(DEFAULT_KEYS[HINTS[id].cmd], id).toBeTruthy();
  });
  it("a command run by its key retires its hint; other commands retire none", () => {
    expect(hintForCommand("toggleSidebar")).toBe("sidebar");
    expect(hintForCommand("peekSidebar")).toBe("sidebar");
    expect(hintForCommand("layoutColumns.2")).toBe("split");
    expect(hintForCommand("layoutColumns.3")).toBe("split");
    expect(hintForCommand("togglePalette")).toBe("palette");
    expect(hintForCommand("layoutColumns.1")).toBeNull();
    expect(hintForCommand("openSettings")).toBeNull();
  });
});

describe("memory", () => {
  it("round-trips and drops what it does not know", () => {
    const m = markSeen(markSeen(EMPTY_MEMORY, "palette"), "sidebar");
    expect(m.seen).toEqual(["sidebar", "palette"]);
    expect(parseMemory(serializeMemory(setOff(m, true)))).toEqual({ seen: ["sidebar", "palette"], off: true });
    expect(parseMemory('{"seen":["split","nope",3,"split"],"off":"yes"}')).toEqual({ seen: ["split"], off: false });
  });
  it("reads nothing, junk and the wrong shape as the empty memory", () => {
    for (const raw of [null, undefined, "", "{", "42", "null", '"x"']) expect(parseMemory(raw)).toEqual(EMPTY_MEMORY);
  });
  it("marking twice and setting the same switch keep the same object", () => {
    const m = markSeen(EMPTY_MEMORY, "split");
    expect(markSeen(m, "split")).toBe(m);
    expect(setOff(m, false)).toBe(m);
  });
});

describe("when a hint may show", () => {
  const ok = { locked: false, presenting: false, chord: "Mod+K" };
  it("shows once, on a first slow use, with a key to teach", () => {
    expect(verdict(EMPTY_MEMORY, "palette", ok)).toBe("show");
    expect(verdict(markSeen(EMPTY_MEMORY, "palette"), "palette", ok)).toBe("seen");
    expect(verdict(markSeen(EMPTY_MEMORY, "split"), "palette", ok)).toBe("show");
  });
  it("Show tips off, the lock, presenting (Glance-safe included) and a command with no key each stop it", () => {
    expect(verdict(setOff(EMPTY_MEMORY, true), "palette", ok)).toBe("off");
    expect(verdict(EMPTY_MEMORY, "palette", { ...ok, locked: true })).toBe("locked");
    expect(verdict(EMPTY_MEMORY, "palette", { ...ok, presenting: true })).toBe("presenting");
    expect(verdict(EMPTY_MEMORY, "palette", { ...ok, chord: null })).toBe("no-key");
  });
});

describe("the line", () => {
  it("writes the key the way each platform does, and says it for a screen reader", () => {
    const mac = hintLine("sidebar", "Mod+\\", "mac");
    expect(mac.text).toBe("Show or hide the sidebar with ⌘\\");
    expect(mac.keys).toEqual(["⌘", "\\"]);
    expect(mac.spokenKeys).toBe("Command Backslash");
    expect(mac.spoken).toBe("Tip: show or hide the sidebar with Command Backslash.");
    const win = hintLine("palette", "Mod+K", "windows");
    expect(win.text).toBe("Open search from anywhere with Ctrl+K");
    expect(win.keys).toEqual(["Ctrl", "K"]);
    expect(win.spoken).toBe("Tip: open search from anywhere with Control K.");
  });
  it("shows a moved key or a Hyper shortcut as it is", () => {
    expect(hintLine("split", "Mod+Shift+2", "mac").text).toBe("Split into two panes with ⇧⌘2");
    expect(hintLine("palette", "Hyper+Space", "linux").keys).toEqual(["Hyper", "Space"]);
  });
  it("stays one short line", () => {
    for (const id of HINT_IDS) expect(hintLine(id, "Ctrl+Alt+Shift+K", "windows").text.length).toBeLessThanOrEqual(60);
  });
});

describe("where it sits", () => {
  const view = { width: 1200, height: 800 };
  const size = { width: 240, height: 30 };
  const inside = (p: { left: number; top: number }) => p.left >= 8 && p.top >= 8 && p.left + size.width <= view.width - 8 && p.top + size.height <= view.height - 8;
  const overlaps = (p: { left: number; top: number }, r: Rect) => p.left < r.left + r.width && r.left < p.left + size.width && p.top < r.top + r.height && r.top < p.top + size.height;

  it("goes below its control when nothing is read there", () => {
    const p = placeHint({ left: 100, top: 10, width: 28, height: 28 }, size, view, []);
    expect(p.side).toBe("below");
    expect(p.top).toBe(46);
    expect(inside(p)).toBe(true);
  });
  it("moves to the side rather than cover a pane body", () => {
    const body = { left: 0, top: 44, width: 1200, height: 756 };
    // The sidebar's search button, with the pane body to its right: under it, inside the sidebar.
    const sidebarBody = { left: 260, top: 44, width: 940, height: 756 };
    const p = placeHint({ left: 10, top: 50, width: 240, height: 28 }, size, view, [sidebarBody]);
    expect(p.side).toBe("below");
    expect(overlaps(p, sidebarBody)).toBe(false);
    // A top-bar control with the panes under it: beside it in the bar, not over the page.
    const q = placeHint({ left: 500, top: 8, width: 28, height: 28 }, size, view, [body]);
    expect(q.side).toBe("right");
    expect(overlaps(q, body)).toBe(false);
  });
  it("takes the side that covers least when every side covers something, and stays inside the window", () => {
    const page = { left: 0, top: 0, width: 1200, height: 800 };
    const below = { left: 0, top: 430, width: 1200, height: 370 };
    const p = placeHint({ left: 600, top: 400, width: 28, height: 28 }, size, view, [page, below]);
    expect(p.side).toBe("right");
    expect(inside(p)).toBe(true);
  });
  it("lands somewhere inside the window even when its control is too big for any side", () => {
    const p = placeHint({ left: 0, top: 0, width: 1200, height: 800 }, size, view, []);
    expect(inside(p)).toBe(true);
  });
  it("slides along to stay on screen near an edge", () => {
    const p = placeHint({ left: 1180, top: 10, width: 16, height: 16 }, size, view, []);
    expect(p.side).toBe("below");
    expect(p.left + size.width).toBeLessThanOrEqual(view.width - 8);
  });
});
