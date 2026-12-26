// @vitest-environment happy-dom
// "Change it by pointing": ⌘Z after the panel closed (pointKeep.ts `pointKeepUndoKey`). While the newest "Changed from pointing" notice
// is on screen, ⌘Z (Ctrl+Z) in Mini's own window does what its Undo button does, once, and takes the notice down. It leaves the key
// alone in a field, in an app's frame, while a part's panel is open, with the lab off, after the notice went, and for any other chord.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accentPref, densityPref } from "../../state/appearance";
import { setSidebarTint, sidebarTint, toasts } from "../../state/store";
import { labPoint, resetLabsForTest } from "../../state/labs";
import { PARTS } from "./partRegistry";
import { changePartSetting, closePart, openPart, resetPointForTests, startPointing, stopPointing } from "./point";
import { forgetPointKeepKeyForTests, pointKeepUndoKey } from "./pointKeep";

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
/** Press a key on whatever has the focus (or the body), bubbling to the window, as a person would. */
const press = (init: KeyboardEventInit, on: Element = document.activeElement ?? document.body): KeyboardEvent => {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  on.dispatchEvent(e);
  return e;
};
// Both modifiers, so the chord is ⌘Z on a Mac and Ctrl+Z elsewhere whatever platform the test runs on.
const cmdZ = { key: "z", code: "KeyZ", metaKey: true, ctrlKey: true };

let part: HTMLElement;
const accentAtStart = accentPref.value;
/** Open a part's panel, change Density and Sidebar colour in place, and close it: the notice is up. */
const changeAndClose = () => {
  expect(startPointing()).toBe(true);
  openPart(part);
  changePartSetting(row("density"), "compact");
  changePartSetting(row("sidebar-color"), "green");
  closePart();
  stopPointing();
  expect(kept()).toHaveLength(1);
};

beforeEach(() => {
  labPoint.value = true;
  toasts.value = [];
  densityPref.value = "comfortable";
  setSidebarTint("clear");
  part = document.createElement("div");
  document.body.appendChild(part);
});
afterEach(() => {
  resetPointForTests();
  forgetPointKeepKeyForTests();
  toasts.value = [];
  densityPref.value = "comfortable";
  setSidebarTint("clear");
  accentPref.value = accentAtStart;
  resetLabsForTest();
  part.remove();
  document.body.innerHTML = "";
});

describe("⌘Z after the panel closed", () => {
  it("undoes every change of the closed panel once and takes the notice down", async () => {
    changeAndClose();
    const e = press(cmdZ);
    expect(e.defaultPrevented).toBe(true);
    await flush();
    expect(densityPref.value).toBe("comfortable");
    expect(sidebarTint.value).toBe("clear");
    expect(kept()).toEqual([]);
    // A second ⌘Z has nothing to answer.
    densityPref.value = "compact";
    expect(press(cmdZ).defaultPrevented).toBe(false);
    await flush();
    expect(densityPref.value).toBe("compact");
  });

  it("does nothing until pressed, and nothing for another chord", async () => {
    changeAndClose();
    for (const other of [{ key: "z", code: "KeyZ" }, { ...cmdZ, shiftKey: true }, { ...cmdZ, altKey: true }, { key: "y", code: "KeyY", metaKey: true, ctrlKey: true }]) {
      expect(press(other).defaultPrevented).toBe(false);
    }
    await flush();
    expect(densityPref.value).toBe("compact");
    expect(kept()).toHaveLength(1);
  });

  it("leaves ⌘Z to a text field, an editable area and an app's frame", async () => {
    changeAndClose();
    const input = document.createElement("input");
    const area = document.createElement("div");
    area.contentEditable = "true";
    const frame = document.createElement("iframe");
    document.body.append(input, area, frame);
    for (const el of [input, area]) {
      el.focus();
      expect(press(cmdZ, el).defaultPrevented).toBe(false);
    }
    expect(pointKeepUndoKey(new KeyboardEvent("keydown", cmdZ), true, frame)).toBe(false);
    await flush();
    expect(densityPref.value).toBe("compact");
    expect(kept()).toHaveLength(1);
  });

  it("leaves ⌘Z to an open panel, which undoes only its own changes", async () => {
    changeAndClose();
    expect(startPointing()).toBe(true);
    openPart(part);
    expect(press(cmdZ).defaultPrevented).toBe(false);
    await flush();
    expect(densityPref.value).toBe("compact");
    expect(kept()).toHaveLength(1);
  });

  it("does nothing once the notice has gone or the lab is off", async () => {
    changeAndClose();
    labPoint.value = false;
    expect(press(cmdZ).defaultPrevented).toBe(false);
    labPoint.value = true;
    toasts.value = [];
    expect(press(cmdZ).defaultPrevented).toBe(false);
    await flush();
    expect(densityPref.value).toBe("compact");
    expect(sidebarTint.value).toBe("green");
  });

  it("answers only the newest notice; the button of an older one still works", async () => {
    changeAndClose();
    const older = kept()[0];
    expect(startPointing()).toBe(true);
    openPart(part);
    const accentWas = accentPref.value;
    const accentNew = accentWas === "violet" ? "pink" : "violet";
    changePartSetting(row("accent"), accentNew);
    expect(accentPref.value).toBe(accentNew);
    closePart();
    stopPointing();
    expect(kept()).toHaveLength(2);
    expect(press(cmdZ).defaultPrevented).toBe(true);
    await flush();
    // The newest notice's change went back; the older one's stay until its own press.
    expect(accentPref.value).toBe(accentWas);
    expect(densityPref.value).toBe("compact");
    expect(kept().map((t) => t.id)).toEqual([older?.id]);
    expect(press(cmdZ).defaultPrevented).toBe(false);
    older?.onAction?.();
    await flush();
    expect(densityPref.value).toBe("comfortable");
    expect(sidebarTint.value).toBe("clear");
  });

  it("after the button was pressed, ⌘Z has nothing left to undo", async () => {
    changeAndClose();
    kept()[0]?.onAction?.();
    await flush();
    densityPref.value = "compact";
    // The notice may still be drawn for a moment; its Undo is spent either way.
    expect(press(cmdZ).defaultPrevented).toBe(false);
    await flush();
    expect(densityPref.value).toBe("compact");
  });
});
