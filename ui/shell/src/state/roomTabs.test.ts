// @vitest-environment happy-dom
// Bringing each pane's tab back when a room is entered (state/roomTabs.ts): who is asked, once, and what is left alone.
import { describe, expect, it } from "vitest";
import type { TabToRestore } from "./rooms";
import { restoreRoomTabs, type RestoreEnv } from "./roomTabs";
import type { SbEntry } from "./sidebarModel";

const tab = (id: string, o: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, ...o });
const want = (id: string, viewId = "b", key: TabToRestore["key"] = "c0"): TabToRestore => ({ key, viewId, ref: { appId: "browser", id } });
function setup(o: Partial<RestoreEnv> = {}) {
  const asked: string[] = [], settled: string[] = [], refocused: string[] = [];
  const env: RestoreEnv = {
    entries: () => [tab("t1"), tab("t2", { state: { active: true } })], onScreen: () => new Set(["b", "b2"]), current: () => true, ready: () => true,
    ask: async (v, id) => { asked.push(`${v}:${id}`); return true; },
    settled: (k) => { settled.push(k); }, refocus: (v) => { refocused.push(v); }, ...o,
  };
  return { env, asked, settled, refocused };
}

describe("bringing a room's tabs back", () => {
  it("asks the pane for the tab it had, once, then gives focus back", async () => {
    const t = setup();
    await restoreRoomTabs([want("t1")], t.env);
    expect(t.asked).toEqual(["b:t1"]);
    expect(t.refocused).toEqual(["b"]);
    expect(t.settled).toEqual(["c0"]);
  });

  it("asks nothing when the pane shows it already, or the tab was closed or turned private since", async () => {
    const t = setup({ entries: () => [tab("t2", { state: { active: true } }), tab("p", { private: true })] });
    await restoreRoomTabs([want("t2"), want("gone"), want("p")], t.env);
    expect(t.asked).toEqual([]);
    expect(t.settled).toHaveLength(3);
  });

  it("waits for an app that is still starting", async () => {
    let looks = 0;
    const t = setup({ entries: () => (++looks < 3 ? [] : [tab("t1")]) });
    await restoreRoomTabs([want("t1")], t.env);
    expect(looks).toBe(3);
    expect(t.asked).toEqual(["b:t1"]);
  });

  it("stops when the person has gone to another room, or the pane left the screen", async () => {
    let here = true;
    const left = setup({ current: () => here, ready: () => { here = false; return false; } });
    await restoreRoomTabs([want("t1")], left.env);
    expect(left.asked).toEqual([]);
    const off = setup({ onScreen: () => new Set() });
    await restoreRoomTabs([want("t1")], off.env);
    expect(off.asked).toEqual([]);
    expect(off.settled).toEqual(["c0"]);
  });

  it("leaves focus alone when the app could not show it, and still settles when asking fails", async () => {
    const no = setup({ ask: async () => false });
    await restoreRoomTabs([want("t1")], no.env);
    expect(no.refocused).toEqual([]);
    const bad = setup({ ask: () => Promise.reject(new Error("x")) });
    await restoreRoomTabs([want("t1")], bad.env);
    expect(bad.settled).toEqual(["c0"]);
  });

  it("never takes a tab from another pane on screen, but does from a view out of sight", async () => {
    const other = setup({ entries: () => [tab("t1", { ownerInstance: "b2" })] });
    await restoreRoomTabs([want("t1")], other.env);
    expect(other.asked).toEqual([]);
    const parked = setup({ entries: () => [tab("t1", { ownerInstance: "parked", state: { active: true } })] });
    await restoreRoomTabs([want("t1")], parked.env);
    expect(parked.asked).toEqual(["b:t1"]);
  });
});
