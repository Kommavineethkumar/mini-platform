// @vitest-environment happy-dom
// Passing paper, round thirty, the receiving side (frame/paperPosition.ts `openAtReading`, `watchReading`): the first time this
// window shows a passed pane that carries a reading spot, its new frame is asked `view.position.set` with it, once per pass in
// this window, so a reload or a second frame never moves a pane the holder has scrolled since. Nothing is asked for a pane that
// is no pass's, a pass with no spot, another app's frame, or with the lab off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markReady, registerFrame } from "./bridge";
import { OPENED_KEY, __resetPaperPositionForTests, openAtReading, watchReading } from "./paperPosition";
import { labPaper } from "../state/labs";
import { recordPass, resetPaperForTest } from "../state/passingPaper";

const shown = new Map<string, string>();
vi.mock("../state/paperRoomsStore", () => ({ shownPass: (itemId: string) => shown.get(itemId) }));

const NOTES = "dev.mini.notes";
type Posted = { type: string; name?: string; id?: string; args?: unknown };
const regs: { unregister(): void }[] = [];

/** A frame for view item `itemId` of `appId` that answers `view.position.set` with `placed`. Not ready until `ready()`. */
function frame(itemId: string, appId = NOTES, placed = true) {
  const win = { postMessage: vi.fn() } as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
  win.postMessage.mockImplementation((m: Posted) => {
    if (m.type !== "command") return;
    queueMicrotask(() => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "commandResult", re: m.id, output: { placed } }, source: win as unknown as MessageEventSource, origin: "null" })));
  });
  const r = registerFrame({ itemId, appId, win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  regs.push(r);
  return {
    ctx: r.ctx,
    ready: () => markReady(r.ctx),
    asked: () => win.postMessage.mock.calls.map(([m]) => m as Posted).filter((m) => m.type === "command").map((m) => [m.name, m.args]),
  };
}
const settle = async (ms = 0) => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 10; i++) await Promise.resolve(); };

let paneN = 0;
function lendIntoBirch(reading?: unknown) {
  const r = recordPass({
    pane: { key: `n${++paneN}`, appId: NOTES, viewId: "main", title: "Notes: Plan" }, mode: "lend", holder: { userId: "room:rm_b", name: "Client Birch" },
    place: { roomId: "rm_b", key: "c1", appId: NOTES, viewId: "main" }, ...(reading ? { reading } : {}),
  });
  if (!r.ok) throw new Error(r.message);
  return r.pass.id;
}

beforeEach(() => { resetPaperForTest(); __resetPaperPositionForTests(); shown.clear(); labPaper.value = true; });
afterEach(() => { for (const r of regs.splice(0)) r.unregister(); labPaper.value = false; resetPaperForTest(); __resetPaperPositionForTests(); shown.clear(); });

describe("opening a passed pane where its giver was reading", () => {
  it("asks the new frame once, and never again in this window, even after a reload", async () => {
    const id = lendIntoBirch({ x: 0, y: 0.4 });
    shown.set("v9", id);
    const f = frame("v9");
    f.ready();
    expect(await openAtReading(f.ctx)).toBe(true);
    expect(f.asked()).toEqual([["view.position.set", { x: 0, y: 0.4 }]]);
    expect(JSON.parse(sessionStorage.getItem(OPENED_KEY) ?? "[]")).toEqual([id]);
    expect(await openAtReading(f.ctx)).toBe(false);
    // A reload: memory is gone, the tab's session storage is not.
    __resetPaperPositionForTests(); sessionStorage.setItem(OPENED_KEY, JSON.stringify([id]));
    const again = frame("v10");
    shown.set("v10", id);
    again.ready();
    expect(await openAtReading(again.ctx)).toBe(false);
    expect(again.asked()).toEqual([]);
  });

  it("asks nothing for a pane that is no pass's, a pass with no spot, another app's frame, or with the lab off", async () => {
    const plain = frame("v1"); plain.ready();
    expect(await openAtReading(plain.ctx)).toBe(false);
    shown.set("v2", lendIntoBirch());
    const noSpot = frame("v2"); noSpot.ready();
    expect(await openAtReading(noSpot.ctx)).toBe(false);
    shown.set("v3", lendIntoBirch({ x: 0, y: 0.5 }));
    const other = frame("v3", "dev.mini.other"); other.ready();
    expect(await openAtReading(other.ctx)).toBe(false);
    labPaper.value = false;
    shown.set("v4", lendIntoBirch({ x: 0, y: 0.5 }));
    const off = frame("v4"); off.ready();
    expect(await openAtReading(off.ctx)).toBe(false);
    for (const f of [plain, noSpot, other, off]) expect(f.asked()).toEqual([]);
  });

  it("an app that could not scroll there answers not placed; the pass is still not asked again", async () => {
    const id = lendIntoBirch({ x: 0, y: 0.7 });
    shown.set("v5", id);
    const f = frame("v5", NOTES, false); f.ready();
    expect(await openAtReading(f.ctx)).toBe(false);
    expect(await openAtReading(f.ctx)).toBe(false);
    expect(f.asked()).toHaveLength(1);
  });

  it("the watch finds a pane the record names a moment after its frame got ready, and stops when unmounted", async () => {
    const stop = watchReading();
    const id = lendIntoBirch({ x: 0, y: 0.25 });
    const f = frame("v6");
    f.ready();
    await settle(50);
    expect(f.asked()).toEqual([]); // not a pass's pane yet
    shown.set("v6", id);
    await settle(450);
    expect(f.asked()).toEqual([["view.position.set", { x: 0, y: 0.25 }]]);
    stop();
    shown.set("v7", lendIntoBirch({ x: 0, y: 0.5 }));
    const later = frame("v7"); later.ready();
    await settle(50);
    expect(later.asked()).toEqual([]);
  });
});
