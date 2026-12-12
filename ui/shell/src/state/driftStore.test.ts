// @vitest-environment happy-dom
// Rooms that drift, the shell's side (state/driftStore.ts): the choice kept on this device, and the facts worked out only
// while the lab is on and Pull is picked.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DRIFT_KEY, __resetDriftForTests, driftFacts, driftSort, driftSortPref, setDriftSort } from "./driftStore";
import { labDrift } from "./labs";
import type { ShellLayout } from "./layout";
import { miseEvents } from "./miseStore";
import { roomFromArrangement } from "./rooms";
import { __resetRoomsForTests, roomsState } from "./roomsStore";
import { pendingRequests } from "./store";

const NOW = Date.now();
const l: ShellLayout = { mode: 2, items: [{ id: "a", appId: "term", viewId: "main", slot: "pane" }, { id: "b", appId: "browser", viewId: "main", slot: "pane" }] };
const ops = { ...roomFromArrangement(l, [], { maxCols: 3, now: NOW }, { id: "rm_opss0000", name: "Standup", origin: "save" }), visitedAt: NOW, visits: [NOW] };

beforeEach(() => {
  localStorage.clear();
  __resetRoomsForTests("");
  __resetDriftForTests();
  roomsState.value = { v: 1, rooms: [ops], seen: {}, dismissed: [] };
  pendingRequests.value = [];
  miseEvents.value = [];
  labDrift.value = false;
});
afterEach(() => { labDrift.value = false; pendingRequests.value = []; miseEvents.value = []; __resetDriftForTests(); __resetRoomsForTests(""); });

describe("the drift store", () => {
  it("keeps the choice on this device, and reads back only a known value", () => {
    setDriftSort("pull");
    expect(JSON.parse(localStorage.getItem(DRIFT_KEY) ?? "null")).toBe("pull");
    expect(driftSortPref.value).toBe("pull");
    localStorage.setItem(DRIFT_KEY, JSON.stringify("weight"));
    window.dispatchEvent(new StorageEvent("storage", { key: DRIFT_KEY }));
    expect(driftSortPref.value).toBe("recent");
  });

  it("follows another window clearing this device's storage (a storage event with no key)", () => {
    setDriftSort("pull");
    localStorage.clear();
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    expect(driftSortPref.value).toBe("recent");
  });

  it("works nothing out with the lab off, or in Recency", () => {
    setDriftSort("pull");
    expect(driftSort.value).toBe("recent");
    expect(driftFacts.value).toBeNull();
    labDrift.value = true;
    setDriftSort("recent");
    expect(driftFacts.value).toBeNull();
  });

  it("in Pull, reads the approvals and the Schedule events the shell already holds", () => {
    labDrift.value = true;
    setDriftSort("pull");
    expect(driftFacts.value?.get(ops.id)).toMatchObject({ approvals: 0, due: null, returns: 1 });
    pendingRequests.value = [{ id: "q1", kind: "action", actor: { kind: "app", appId: "term" }, appId: "term", summary: "x", detail: {}, risk: "low", status: "pending", limits: {}, createdAt: NOW, expiresAt: NOW + 3_600_000, routedTo: "shell" } as never];
    miseEvents.value = [{ id: "e1", title: "Daily standup", start: NOW + 5 * 60_000 }];
    expect(driftFacts.value?.get(ops.id)).toMatchObject({ approvals: 1, due: { title: "Daily standup" } });
  });
});
