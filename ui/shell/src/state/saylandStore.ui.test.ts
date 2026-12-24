// @vitest-environment happy-dom
// Say it, land it, the Mac's side (state/saylandStore.ts): with the lab on the shell publishes its Rooms digest; a capture from
// the phone lands in the Room open now as a line in Notes (or a draft in the Agent, never sent) through `cable.in`, highlighted,
// once even if sent twice; one for another Room waits until that Room is open; Undo takes it back with `cable.undo`. With the
// lab off nothing is published and nothing lands.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const bridge = vi.hoisted(() => ({
  calls: [] as { item: string; name: string; args: unknown }[],
  answer: (_item: string, _name: string): unknown => ({ output: { ok: true } }),
}));
vi.mock("../frame/bridge", async (importOriginal) => {
  const real = await importOriginal<typeof import("../frame/bridge")>();
  return {
    ...real,
    frameById: (itemId: string) => ({ itemId, appId: "x", ready: true, readyWaiters: [] }),
    waitReady: async () => true,
    callFrame: async (ctx: { itemId: string }, name: string, args: unknown) => { bridge.calls.push({ item: ctx.itemId, name, args }); return bridge.answer(ctx.itemId, name); },
  };
});

import { SAYLAND_STATUS, type CaptureWire } from "../../../../apps/remote/src/sayland";
import { AGENT_APP, NOTES_APP } from "./cables";
import { labSayLand, resetLabsForTest } from "./labs";
import { buildRemoteState } from "./remoteSyncModel";
import type { Room } from "./rooms";
import { currentRoomId, roomsState } from "./roomsStore";
import { GLOW_MS, SAY_KEY, __resetSayLandForTests, sayDigest, sayGlow, sayState, takeFromPhone, undoCapture, wireSayLand } from "./saylandStore";
import { apps, layout, toasts } from "./store";

const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", slots: ["pane"] }], actions: [], entry: { ui: "index.html" } } }) as never;
const room = (id: string, name: string, titles: string[] = []): Room => ({
  id, name, layout: { id: `l_${id}`, name, kind: "bundle", mode: 1, items: [] } as never, tabs: { c0: { active: titles[0] ? { appId: NOTES_APP, id: "n", title: titles[0] } : null, recent: titles.slice(1).map((t, i) => ({ appId: NOTES_APP, id: `r${i}`, title: t })) } },
  members: [], focus: "c0", zoom: null, origin: "save", pinned: false, visitedAt: 0, visits: [], createdAt: 0, updatedAt: 0,
});
const capture = (patch: Partial<CaptureWire> = {}): CaptureWire => ({ sayland: 1, kind: "capture", id: "sl_one", line: "Review the Dusk contrast", room: "rm_plan0001", roomName: "Weekly plan", to: "notes", at: 1, ...patch });
const flush = async () => { for (let i = 0; i < 8; i++) await vi.advanceTimersByTimeAsync(0); };
const lastToast = () => toasts.value.at(-1);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  bridge.calls = [];
  bridge.answer = () => ({ output: { ok: true } });
  resetLabsForTest();
  __resetSayLandForTests();
  toasts.value = [];
  apps.value = [app(NOTES_APP, "Notes"), app(AGENT_APP, "Agent")];
  layout.value = { mode: 2, items: [{ id: "n1", appId: NOTES_APP, viewId: "main", slot: "pane" }, { id: "a1", appId: AGENT_APP, viewId: "main", slot: "pane" }] } as never;
  roomsState.value = { v: 1, rooms: [room("rm_plan0001", "Weekly plan", ["Rail contrast fix", "Harbour venue"]), room("rm_ferry001", "Ferry research", ["Ferry timetables"])], seen: {}, dismissed: [] };
  currentRoomId.value = "rm_plan0001";
  labSayLand.value = true;
  wireSayLand();
});
afterEach(() => { __resetSayLandForTests(); resetLabsForTest(); apps.value = []; toasts.value = []; currentRoomId.value = null; vi.useRealTimers(); });

describe("the digest the phone matches against", () => {
  it("is published only with the lab on, with Room names and words of their recent items", () => {
    expect(sayDigest.value).toEqual({ v: 1, current: "rm_plan0001", results: [], rooms: [
      { id: "rm_plan0001", name: "Weekly plan", words: ["rail", "contrast", "fix", "harbour", "venue"] },
      { id: "rm_ferry001", name: "Ferry research", words: ["timetable"] },
    ] });
    const state = buildRemoteState({ items: [], focused: null, focusedItemId: null, titles: {}, activities: [], statusItems: [], nameOf: (x) => x, locked: true, widgetsWhenLocked: "redact", presenting: false, sayland: sayDigest.value }, null);
    expect(state.statusItems).toEqual([{ appId: SAYLAND_STATUS, appName: "Thoughts from your phone", icon: "mic", sayland: sayDigest.value }]);
    labSayLand.value = false;
    expect(sayDigest.value).toBeNull();
    expect(buildRemoteState({ items: [], focused: null, focusedItemId: null, titles: {}, activities: [], statusItems: [], nameOf: (x) => x, locked: false, widgetsWhenLocked: "redact", presenting: false, sayland: sayDigest.value }, null).statusItems).toEqual([]);
  });
});

describe("a capture from the phone", () => {
  it("lands in the open Room's Notes as a line, highlighted, once even if sent twice, and the phone hears it landed", async () => {
    takeFromPhone(capture());
    await flush();
    expect(bridge.calls).toEqual([{ item: "n1", name: "cable.in", args: { text: "Review the Dusk contrast", from: "your phone" } }]);
    expect(sayGlow.value).toBe("n1");
    expect(lastToast()?.text).toBe("From your phone, in Notes in Weekly plan: “Review the Dusk contrast”");
    expect(sayDigest.value?.results).toEqual([{ id: "sl_one", state: "landed", roomName: "Weekly plan", to: "notes" }]);
    takeFromPhone(capture());
    await flush();
    expect(bridge.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(GLOW_MS);
    expect(sayGlow.value).toBeNull();
    expect(JSON.parse(localStorage.getItem(SAY_KEY) ?? "{}").seen).toEqual(["sl_one"]);
  });

  it("to the Agent is only a draft in its message box (cable.in), and Undo takes it back out", async () => {
    takeFromPhone(capture({ id: "sl_ask", to: "agent", line: "Compare the two ferry fares", room: null, roomName: "" }));
    await flush();
    expect(bridge.calls).toEqual([{ item: "a1", name: "cable.in", args: { text: "Compare the two ferry fares", from: "your phone" } }]);
    expect(lastToast()?.text).toBe("From your phone: a draft in the Agent's message box. Nothing was sent.");
    expect(bridge.calls.some((c) => c.name !== "cable.in")).toBe(false);
    lastToast()?.onAction?.();
    await flush();
    expect(bridge.calls.at(-1)).toEqual({ item: "a1", name: "cable.undo", args: { text: "Compare the two ferry fares", from: "your phone" } });
    expect(sayState.value.results.at(-1)?.state).toBe("undone");
  });

  it("for another Room waits, says so, and lands when that Room is opened; the phone can take it back while it waits", async () => {
    takeFromPhone(capture({ id: "sl_ferry", room: "rm_ferry001", roomName: "Ferry research", line: "Note fares" }));
    takeFromPhone(capture({ id: "sl_two", room: "rm_ferry001", roomName: "Ferry research", line: "Second" }));
    await flush();
    expect(bridge.calls).toEqual([]);
    expect(lastToast()?.text).toBe("From your phone, for Ferry research: “Second”. It lands when Ferry research is open on your computer.");
    expect(lastToast()?.action).toBe("Go to Ferry research");
    expect(sayDigest.value?.results.map((r) => r.state)).toEqual(["waiting", "waiting"]);
    takeFromPhone({ sayland: 1, kind: "undo", id: "sl_two" });
    await flush();
    expect(sayState.value.inbox.map((c) => c.id)).toEqual(["sl_ferry"]);
    currentRoomId.value = "rm_ferry001";
    await flush();
    expect(bridge.calls).toEqual([{ item: "n1", name: "cable.in", args: { text: "Note fares", from: "your phone" } }]);
    expect(sayState.value.inbox).toEqual([]);
    expect(sayState.value.results.map((r) => [r.id, r.state])).toEqual([["sl_two", "undone"], ["sl_ferry", "landed"]]);
    // Undo from another Room does not go looking in whatever Notes is open there: it says where to go.
    currentRoomId.value = "rm_plan0001";
    await flush();
    const before = bridge.calls.length;
    expect(await undoCapture("sl_ferry")).toBe(false);
    expect(bridge.calls.length).toBe(before);
    expect(sayState.value.results.find((r) => r.id === "sl_ferry")).toMatchObject({ state: "landed", reason: "Could not take it back: open Ferry research on your computer first." });
    currentRoomId.value = "rm_ferry001";
    await flush();
    expect(await undoCapture("sl_ferry")).toBe(true);
    expect(bridge.calls.at(-1)).toEqual({ item: "n1", name: "cable.undo", args: { text: "Note fares", from: "your phone" } });
  });

  it("that Notes refuses is held with Notes' own reason, for the phone to show", async () => {
    bridge.answer = () => ({ output: { ok: false, reason: "This note is view only." } });
    takeFromPhone(capture());
    await flush();
    expect(sayState.value.results).toEqual([{ id: "sl_one", state: "held", roomName: "Weekly plan", to: "notes", reason: "This note is view only." }]);
    expect(lastToast()?.text).toBe("A line from your phone did not land: This note is view only.");
    expect(await undoCapture("sl_one")).toBe(false);
  });

  it("is ignored with the lab off, and anything that is not a capture or an undo is ignored", async () => {
    labSayLand.value = false;
    takeFromPhone(capture());
    labSayLand.value = true;
    takeFromPhone({ sayland: 1, kind: "run", id: "sl_x" });
    takeFromPhone({ sayland: 1, kind: "capture", id: "sl_y", line: "x", to: "terminal", room: null });
    takeFromPhone("nope");
    await flush();
    expect(bridge.calls).toEqual([]);
    expect(sayState.value).toMatchObject({ inbox: [], results: [], seen: [] });
  });

  it("with Notes not installed says so instead of opening anything", async () => {
    apps.value = [app(AGENT_APP, "Agent")];
    takeFromPhone(capture());
    await flush();
    expect(bridge.calls).toEqual([]);
    expect(sayState.value.results[0]).toMatchObject({ state: "held", reason: "Notes is not installed in this workspace on your computer." });
  });
});

describe("a link the person chose to open on their computer", () => {
  const LINK = "https://ferry.example/times?day=fri";
  const BROWSER = "dev.mini.browser";
  const open = (patch: Partial<CaptureWire> = {}) => capture({ id: "sl_link", to: "browser", line: LINK, room: null, roomName: "", ...patch });

  it("is offered only where the Browser is, and opens there as a tab, once", async () => {
    expect(sayDigest.value?.can).toBeUndefined();
    apps.value = [...apps.value, app(BROWSER, "Browser")];
    expect(sayDigest.value?.can).toEqual(["open"]);
    takeFromPhone(open());
    takeFromPhone(open());
    await flush();
    const tabs = layout.value.items.filter((i) => i.appId === BROWSER);
    expect(tabs.map((i) => i.params)).toEqual([{ url: LINK }]);
    expect(bridge.calls).toEqual([]);
    expect(lastToast()?.text).toBe("From your phone: opened ferry.example.");
    expect(sayDigest.value?.results).toEqual([expect.objectContaining({ id: "sl_link", state: "landed", to: "browser" })]);
  });
  it("opens nothing else, nothing with the lab off, and says when there is no Browser", async () => {
    takeFromPhone(open());
    await flush();
    expect(sayDigest.value?.results).toEqual([expect.objectContaining({ id: "sl_link", state: "held", reason: "the Browser is not installed in this workspace on your computer." })]);
    apps.value = [...apps.value, app(BROWSER, "Browser")];
    for (const line of ["javascript:alert(1)", "file:///etc/passwd", "mini://open?app=dev.mini.agent", "https://bank.example@elsewhere.test"]) takeFromPhone(open({ id: "sl_bad", line }));
    labSayLand.value = false;
    takeFromPhone(open({ id: "sl_off" }));
    await flush();
    expect(layout.value.items.some((i) => i.appId === BROWSER)).toBe(false);
  });
});
