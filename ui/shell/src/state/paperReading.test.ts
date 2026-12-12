// @vitest-environment happy-dom
// Passing paper, round thirty, in the real store: a pass to another room carries where the pane was being read
// (`RoomPassInput.reading`), and once a window shows that room, `shownPass` names the pass behind the pane on screen, so
// frame/paperPosition.ts can open it there. A give handed back is not a pass shown there, and a pass to a window carries it too.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ViewItem } from "./layout";
import { SAVE_DELAY, __resetRoomsForTests, enterRoom, leaveRoom, saveAsRoom } from "./roomsStore";
import { apps, layout, toasts, winW } from "./store";
import { paper, resetPaperForTest } from "./passingPaper";
import { __resetPaperRoomsForTests, passToRoom, reconcilePaper, shownPass } from "./paperRoomsStore";
import { labPaper } from "./labSignals";

const v = (id: string, appId = id, extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...extra });
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
function must<T>(x: T | null | undefined): T { if (x === null || x === undefined) throw new Error("missing"); return x; }
const notesItem = () => must(layout.value.items.find((i) => i.appId === "notes"));
const settle = () => vi.advanceTimersByTime(SAVE_DELAY + 100);

let research = "", birch = "";
beforeEach(() => {
  vi.useFakeTimers();
  labPaper.value = true;
  localStorage.clear(); sessionStorage.clear();
  toasts.value = [];
  winW.value = 1400;
  apps.value = [app("agent", "Agent"), app("notes", "Notes"), app("term", "Terminal")];
  layout.value = { mode: 1, items: [] };
  __resetRoomsForTests("");
  resetPaperForTest();
  __resetPaperRoomsForTests();
  layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes", { params: { note: "venues" } })] };
  research = must(saveAsRoom({ name: "Research" })).id;
  leaveRoom();
  layout.value = { mode: 1, items: [v("t", "term")] };
  birch = must(saveAsRoom({ name: "Client Birch" })).id;
  settle();
  enterRoom(research);
  settle();
});
afterEach(() => {
  __resetPaperRoomsForTests();
  resetPaperForTest();
  __resetRoomsForTests("");
  apps.value = [];
  labPaper.value = false;
  vi.useRealTimers();
});

describe("where the pane was being read, through a pass to a room", () => {
  it("is kept with the pass, and the pane the room shows names that pass", () => {
    const r = passToRoom({ itemId: notesItem().id, title: "Notes: Venues", mode: "lend", roomId: birch, reading: { x: 0, y: 0.6 } });
    if (!r.ok) throw new Error(r.message);
    expect(r.pass.reading).toEqual({ x: 0, y: 0.6 });
    expect(shownPass(notesItem().id)).toBeUndefined(); // the owner's own pane is no pass's
    enterRoom(birch);
    settle();
    reconcilePaper();
    expect(shownPass(notesItem().id)).toBe(r.pass.id);
    expect(shownPass("t")).toBeUndefined();
  });

  it("a give carries it too, and a pass without one keeps none", () => {
    const g = passToRoom({ itemId: notesItem().id, title: "Notes: Venues", mode: "give", roomId: birch, reading: { y: 0.25 } });
    if (!g.ok) throw new Error(g.message);
    expect(g.pass.reading).toEqual({ x: 0, y: 0.25 });
    enterRoom(birch);
    settle();
    reconcilePaper();
    expect(shownPass(notesItem().id)).toBe(g.pass.id);
    const term = must(layout.value.items.find((i) => i.appId === "term"));
    const c = passToRoom({ itemId: term.id, title: "Terminal", mode: "copy", roomId: research });
    if (!c.ok) throw new Error(c.message);
    expect(must(paper.value.passes.find((p) => p.id === c.pass.id)).reading).toBeUndefined();
  });
});
