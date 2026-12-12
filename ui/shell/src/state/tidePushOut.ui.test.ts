// @vitest-environment happy-dom
// Tide (labs.tide): when a new notice comes and the toast stack is full, the one that leaves is the oldest whose action
// is no longer good, so a live Undo stays up; with Missed notices on (labs.tideline), a notice pushed out before it was
// seen collects in the tide line. With Tide off the oldest goes, as before, and nothing collects.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { labTide, labTideLine } from "./labSignals";
import { TIDE_SEEN_MS, clearTide, runTideAction, tide, toast, toasts } from "./store";
import { pushedOut } from "./tidePushOut";

let focused = true;
const away = () => { focused = false; window.dispatchEvent(new Event("blur")); };
const texts = () => toasts.value.map((t) => t.text);
const missed = () => tide.value.map((t) => t.text);

beforeEach(() => {
  vi.useFakeTimers();
  focused = true;
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  toasts.value = [];
  labTide.value = true;
  labTideLine.value = false;
  clearTide();
  window.dispatchEvent(new Event("focus"));
});

afterEach(() => {
  labTide.value = false;
  labTideLine.value = false;
  toasts.value = [];
  clearTide();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("pushedOut", () => {
  const live = (t: string) => t.startsWith("u");
  it("takes nothing while there is room", () => {
    expect(pushedOut(["a", "b", "c"], 3, live, true)).toEqual([]);
    expect(pushedOut([], 3, live, true)).toEqual([]);
  });
  it("without Tide takes the oldest, live or not", () => {
    expect(pushedOut(["u1", "b", "c", "d"], 3, live, false)).toEqual(["u1"]);
  });
  it("with Tide takes the oldest that is not live", () => {
    expect(pushedOut(["u1", "b", "c", "d"], 3, live, true)).toEqual(["b"]);
    expect(pushedOut(["u1", "u2", "c", "d"], 2, live, true)).toEqual(["c", "d"]);
  });
  it("with Tide takes the oldest when every one is live", () => {
    expect(pushedOut(["u1", "u2", "u3", "u4"], 3, live, true)).toEqual(["u1"]);
    expect(pushedOut(["u1", "b", "u3", "u4"], 1, live, true)).toEqual(["u1", "b", "u3"]);
  });
});

describe("the toast stack under Tide", () => {
  it("with Tide off the oldest goes, even with a live Undo", () => {
    labTide.value = false;
    toast("Deleted note", { action: "Undo", onAction: () => {} });
    for (const t of ["Saved", "Copied", "Synced", "Renamed"]) toast(t);
    expect(texts()).toEqual(["Saved", "Copied", "Synced", "Renamed"]);
  });

  it("keeps a toast whose Undo is still good and lets the oldest plain one go", () => {
    toast("Deleted note", { action: "Undo", onAction: () => {} });
    for (const t of ["Saved", "Copied", "Synced", "Renamed"]) toast(t);
    expect(texts()).toEqual(["Deleted note", "Copied", "Synced", "Renamed"]);
  });

  it("lets the oldest go when every toast has a live action", () => {
    for (const t of ["One", "Two", "Three", "Four", "Five"]) toast(`Deleted ${t}`, { action: "Undo", onAction: () => {} });
    expect(texts()).toEqual(["Deleted Two", "Deleted Three", "Deleted Four", "Deleted Five"]);
  });

  it("no longer holds a toast once its action's window has passed", () => {
    toast("Moved file", { action: "Undo", onAction: () => {}, actionFor: 2000 });
    toast("Saved");
    vi.advanceTimersByTime(2500);
    for (const t of ["Copied", "Synced", "Renamed"]) toast(t);
    expect(texts()).toEqual(["Saved", "Copied", "Synced", "Renamed"]);
  });

  it("a notice that only says something has no hold", () => {
    toast("Open the file to see it", { action: "Open" });
    for (const t of ["Saved", "Copied", "Synced", "Renamed"]) toast(t);
    expect(texts()).toEqual(["Saved", "Copied", "Synced", "Renamed"]);
  });
});

describe("pushed out while away, with Missed notices", () => {
  it("collects in the tide line when the person was elsewhere", () => {
    labTideLine.value = true;
    away();
    for (const t of ["Build passed", "Saved", "Copied", "Synced", "Renamed"]) toast(t);
    expect(texts()).toEqual(["Saved", "Copied", "Synced", "Renamed"]);
    expect(missed()).toEqual(["Build passed"]);
  });

  it("does not collect a notice the person had in view long enough", () => {
    labTideLine.value = true;
    toast("Build passed");
    vi.advanceTimersByTime(TIDE_SEEN_MS + 100);
    for (const t of ["Saved", "Copied", "Synced", "Renamed"]) toast(t);
    expect(texts()).not.toContain("Build passed");
    expect(missed()).toEqual([]);
  });

  it("collects nothing with Missed notices off", () => {
    away();
    for (const t of ["Build passed", "Saved", "Copied", "Synced", "Renamed"]) toast(t);
    expect(missed()).toEqual([]);
  });

  it("collects nothing with Tide off", () => {
    labTide.value = false;
    labTideLine.value = true;
    away();
    for (const t of ["Build passed", "Saved", "Copied", "Synced", "Renamed"]) toast(t);
    expect(missed()).toEqual([]);
  });

  it("an Undo pushed out while away keeps the rest of its window in the tray, and runs only on a press", () => {
    labTideLine.value = true;
    away();
    const undo = vi.fn();
    toast("Deleted Alpha", { action: "Undo", onAction: undo });
    for (const t of ["Beta", "Gamma", "Delta", "Eps"]) toast(`Deleted ${t}`, { action: "Undo", onAction: () => {} });
    expect(missed()).toEqual(["Deleted Alpha"]);
    expect(undo).not.toHaveBeenCalled();
    const id = tide.value[0]?.id ?? -1;
    expect(runTideAction(id)).toBe(true);
    expect(undo).toHaveBeenCalledTimes(1);
    expect(missed()).toEqual([]);
  });
});
