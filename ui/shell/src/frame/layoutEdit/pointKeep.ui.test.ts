// @vitest-environment happy-dom
// "Change it by pointing": Undo outlives the part's panel (pointKeep.ts). A panel that closes with changes made leaves a notice with
// Undo; one press puts every change back, newest first, but only a value that still holds what the panel set. Nothing runs without
// the press, and a second press does nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { densityPref } from "../../state/appearance";
import { setSidebarTint, sidebarTint, toasts } from "../../state/store";
import { labPoint, resetLabsForTest } from "../../state/labs";
import { PARTS } from "./partRegistry";
import { changePartSetting, closePart, openPart, pointUndo, resetPointForTests, startPointing, stopPointing, undoPointChange, type PointChange } from "./point";
import { POINT_KEEP_MS, keepPointUndo, keptWords, listWords, undoKept, undoneWords } from "./pointKeep";

// Mini's core settings as the host keeps them, so a saved sidebar color reads back as saved.
const core = vi.hoisted(() => ({ saved: {} as Record<string, unknown> }));
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      saveCoreSettings: vi.fn(async (patch: Record<string, unknown>) => { Object.assign(core.saved, patch); return { ...core.saved }; }),
      coreSettings: vi.fn(async () => ({ ...core.saved })),
    },
  };
});

const row = (r: string) => {
  const s = [...(PARTS["shell.sidebar"]?.settings ?? []), ...(PARTS["shell.pane-header"]?.settings ?? [])].find((x) => x.row === r);
  if (!s) throw new Error(`no row ${r}`);
  return s;
};
const flush = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); };
const kept = () => toasts.value.filter((t) => t.text.startsWith("Changed from pointing"));
/** Press the newest kept notice's Undo. */
const pressUndo = async () => {
  const t = kept().at(-1);
  if (!t?.onAction) throw new Error("no Undo");
  t.onAction();
  await flush();
};

let part: HTMLElement;
beforeEach(() => {
  labPoint.value = true;
  toasts.value = [];
  densityPref.value = "comfortable";
  setSidebarTint("clear");
  part = document.createElement("div");
  document.body.appendChild(part);
  expect(startPointing()).toBe(true);
  openPart(part);
});
afterEach(() => {
  resetPointForTests();
  toasts.value = [];
  densityPref.value = "comfortable";
  setSidebarTint("clear");
  resetLabsForTest();
  part.remove();
});

describe("the words", () => {
  it("lists titles once, in order", () => {
    expect(listWords([])).toBe("");
    expect(listWords(["Theme"])).toBe("Theme");
    expect(listWords(["Theme", "Density", "Theme"])).toBe("Theme and Density");
    expect(listWords(["Theme", "Density", "Accent colour"])).toBe("Theme, Density and Accent colour");
    expect(keptWords([{ title: "Density" }, { title: "Sidebar colour" }] as PointChange[])).toBe("Changed from pointing: Density and Sidebar colour.");
    expect(undoneWords({ undone: ["Density"], left: [] })).toBe("Undid Density.");
    expect(undoneWords({ undone: ["Density"], left: ["Sort notes by"] })).toBe("Undid Density. Left Sort notes by as it is now.");
    expect(undoneWords({ undone: [], left: ["A", "B"] })).toBe("Left A and B as they are now.");
  });
});

describe("Undo after the panel closes", () => {
  it("a panel closed with no change leaves no notice", () => {
    closePart();
    stopPointing();
    expect(kept()).toEqual([]);
  });

  it("closing the panel keeps its changes and offers one Undo for all of them, which runs only on the press", async () => {
    changePartSetting(row("density"), "compact");
    changePartSetting(row("sidebar-color"), "green");
    expect(densityPref.value).toBe("compact");
    expect(sidebarTint.value).toBe("green");
    closePart();
    expect(pointUndo.value).toEqual([]);
    const t = kept();
    expect(t).toHaveLength(1);
    expect(t[0]?.text).toBe("Changed from pointing: Density and Sidebar colour.");
    expect(t[0]?.action).toBe("Undo");
    expect(t[0]?.undo).toBe(true);
    expect(t[0]?.ttl).toBe(POINT_KEEP_MS);
    // Nothing is put back until the press.
    await flush();
    expect(densityPref.value).toBe("compact");
    await pressUndo();
    expect(densityPref.value).toBe("comfortable");
    expect(sidebarTint.value).toBe("clear");
    // A second press does nothing, even after a new change.
    densityPref.value = "compact";
    await pressUndo();
    expect(densityPref.value).toBe("compact");
  });

  it("a value changed elsewhere after the panel closed is left, the rest put back, and the notice says which", async () => {
    changePartSetting(row("density"), "compact");
    changePartSetting(row("sidebar-color"), "green");
    stopPointing();
    // Settings (or another device) changes the sidebar color after.
    setSidebarTint("blue");
    await pressUndo();
    expect(densityPref.value).toBe("comfortable");
    expect(sidebarTint.value).toBe("blue");
    expect(toasts.value.at(-1)?.text).toBe("Undid Density. Left Sidebar colour as it is now.");
  });

  it("several changes to one row go back to the value before the first", async () => {
    changePartSetting(row("sidebar-color"), "green");
    changePartSetting(row("sidebar-color"), "orange");
    expect(pointUndo.value).toHaveLength(1);
    closePart();
    await pressUndo();
    expect(sidebarTint.value).toBe("clear");
  });

  it("changes undone in the panel are not offered again", () => {
    changePartSetting(row("density"), "compact");
    expect(undoPointChange()).toBe(true);
    closePart();
    expect(kept()).toEqual([]);
  });

  it("while the panel is open, Undo leaves a row changed somewhere else since", () => {
    changePartSetting(row("sidebar-color"), "green");
    setSidebarTint("blue");
    expect(undoPointChange()).toBe(true);
    expect(sidebarTint.value).toBe("blue");
  });
});

describe("undoKept", () => {
  it("runs newest first, waits on promises, and counts a throw or a false as left", async () => {
    const order: string[] = [];
    const step = (title: string, r: () => boolean | Promise<boolean>): PointChange => ({ key: title, title, was: "", restore: () => { order.push(title); return r(); } });
    const r = await undoKept([step("A", () => true), step("B", async () => false), step("C", () => { throw new Error("no"); }), step("D", async () => true)]);
    expect(order).toEqual(["D", "C", "B", "A"]);
    expect(r).toEqual({ undone: ["A", "D"], left: ["B", "C"] });
  });

  it("a row put back once but left on its earlier step counts as left", async () => {
    const r = await undoKept([
      { key: "x", title: "Theme", was: "", restore: () => false },
      { key: "y", title: "Density", was: "", restore: () => true },
      { key: "x", title: "Theme", was: "", restore: () => true },
    ]);
    expect(r).toEqual({ undone: ["Density"], left: ["Theme"] });
  });

  it("nothing to keep raises nothing", () => {
    expect(keepPointUndo([])).toBeNull();
    expect(kept()).toEqual([]);
  });
});
