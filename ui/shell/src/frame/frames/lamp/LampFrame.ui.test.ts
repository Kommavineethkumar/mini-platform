// @vitest-environment happy-dom
// Lamp (frames/lamp/LampFrame.tsx): its registration, and which titles its strip lists and marks. The drawn geometry is
// checked in a real browser (frames.browser.mjs, CASES.lamp).
import { describe, expect, it } from "vitest";
import type { SbEntry } from "../../../state/sidebarModel";
import { FRAME_FIELD } from "../../../state/frameOptions";
import type { ChromeList } from "../model";
import { frameDef } from "../registry";
import { stripEntries, stripState } from "./LampFrame";

const row = (appId: string, id: string, kind: SbEntry["kind"], state?: SbEntry["state"]): SbEntry => ({ appId, id, kind, title: id, state });
const list = (kind: SbEntry["kind"], entries: SbEntry[]): ChromeList => ({ kind, title: kind, entries });

describe("lamp frame", () => {
  it("is registered, and reads its field where FRAME_FIELD says", () => {
    const def = frameDef("lamp");
    expect(def?.id).toBe("lamp");
    expect(def?.field).toBe(FRAME_FIELD.lamp);
    expect(def?.PaneHead).toBeTypeOf("function");
  });

});

describe("the strip's titles", () => {
  const lists = [
    list("tab", [row("browser", "t1", "tab"), row("other", "t2", "tab")]),
    list("chat", [row("agent", "c1", "chat")]),
    list("item", [row("notes", "n1", "item")]),
  ];

  it("lists the focused app's own titles only, from its first list that has any", () => {
    expect(stripEntries(lists, "browser").map((e) => e.id)).toEqual(["t1"]);
    expect(stripEntries(lists, "agent").map((e) => e.id)).toEqual(["c1"]);
    expect(stripEntries(lists, "notes").map((e) => e.id)).toEqual(["n1"]);
  });

  it("is empty with no focused app, or one that lists nothing", () => {
    expect(stripEntries(lists, null)).toEqual([]);
    expect(stripEntries(lists, "terminal")).toEqual([]);
  });

  it("marks a title that works, then one with something unread", () => {
    expect(stripState(row("a", "1", "tab", { loading: true, unread: true }))).toBe("working");
    expect(stripState(row("a", "1", "chat", { agent: true }))).toBe("working");
    expect(stripState(row("a", "1", "tab", { unread: true }))).toBe("new");
    expect(stripState(row("a", "1", "tab"))).toBeUndefined();
  });
});
