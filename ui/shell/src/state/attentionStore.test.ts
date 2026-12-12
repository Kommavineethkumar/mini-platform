// @vitest-environment happy-dom
// What needs you, first, the shell's side (state/attentionStore.ts): nothing while the lab is off, the latch that outlives
// the app's own unread mark, what counts as the person being there, the hold while they are at the list, and one ledger
// for every window and workspace.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDLE_ATTENTION, NO_ATTENTION, PRESENT_MS } from "./attention";
import {
  ATTENTION_KEY, SCAN_THROTTLE_MS, SCAN_TICK_MS, __resetAttentionForTests, attendedEntries, attentionLedger, attentionLookup, attentionMap, attentionShown,
  scan, setListEngaged, wireAttention,
} from "./attentionStore";
import { presenting } from "./audience";
import { labAttention } from "./labSignals";
import type { ViewItem } from "./layout";
import { protection } from "./lock";
import { DEFAULT_ROW_SHOW } from "./rowFacts";
import { entries, rowShow, sidebarAppScope, sidebarEntries, sidebarLoaded } from "./sidebar";
import { keyOf, type SbEntry } from "./sidebarModel";
import { apps, focusedId, layout, pendingRequests } from "./store";

const AGENT = "agent", BROWSER = "browser";
const NOW = new Date(2026, 11, 10, 14, 0).getTime();
const v = (id: string, appId = id, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const chat = (id: string, state: SbEntry["state"] = {}): SbEntry => ({ appId: AGENT, id, kind: "chat", title: `Chat ${id}`, state });
const tab = (id: string, state: SbEntry["state"] = {}): SbEntry => ({ appId: BROWSER, id, kind: "tab", title: `Tab ${id}`, state });
const K = (appId: string, id: string) => keyOf({ appId, id });
const stored = () => JSON.parse(localStorage.getItem(ATTENTION_KEY) ?? "null") as { v: number; working: Record<string, number>; unseen: Record<string, number>; read: Record<string, number> } | null;
const cls = (appId: string, id: string) => attentionMap.value.get(K(appId, id))?.cls;
const row = (appId: string, id: string) => attendedEntries.value.find((e) => e.appId === appId && e.id === id);

/** Is Mini's window in front (visible and focused). Every scan asks exactly once, so the calls count the scans. */
let inFront = false;
const hasFocus = vi.fn(() => inFront);
const scans = () => hasFocus.mock.calls.length;
/** A chat that worked and stopped with the window behind another: latched. */
function finishBehind(id = "c1") {
  sidebarEntries.value = [chat(id, { loading: true }), tab("t1")];
  vi.advanceTimersByTime(1000);
  sidebarEntries.value = [chat(id), tab("t1")];
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.spyOn(document, "hasFocus").mockImplementation(hasFocus);
  hasFocus.mockClear();
  inFront = false;
  localStorage.clear();
  __resetAttentionForTests();
  apps.value = [app(AGENT, "Agent"), app(BROWSER, "Browser")];
  sidebarEntries.value = [];
  sidebarAppScope.value = null;
  sidebarLoaded.value = true;
  layout.value = { mode: 1, items: [v("a", AGENT)] };
  focusedId.value = "a";
  pendingRequests.value = [];
  presenting.value = false;
  protection.value = null;
  labAttention.value = false;
  rowShow.value = DEFAULT_ROW_SHOW;
  wireAttention();
});
afterEach(() => {
  labAttention.value = false;
  rowShow.value = DEFAULT_ROW_SHOW;
  presenting.value = false;
  protection.value = null;
  sidebarEntries.value = [];
  sidebarAppScope.value = null;
  sidebarLoaded.value = false;
  pendingRequests.value = [];
  __resetAttentionForTests();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("with the lab off", () => {
  it("hands back the sidebar's own rows, ranks nothing, and neither listens nor stores", () => {
    finishBehind();
    window.dispatchEvent(new Event("pointerdown"));
    scan();
    vi.advanceTimersByTime(SCAN_TICK_MS * 2);
    expect(attendedEntries.value).toBe(entries.value);
    expect(attentionLookup.value).toBe(NO_ATTENTION);
    expect(entries.value.map((e) => attentionLookup.value(e))).toEqual([IDLE_ATTENTION, IDLE_ATTENTION]);
    expect(attentionShown.value).toBe(false);
    expect(localStorage.getItem(ATTENTION_KEY)).toBeNull();
    expect(scans()).toBe(0);
  });
  it("leaves the stored ledger alone, and resumes it when the lab is turned on", () => {
    localStorage.setItem(ATTENTION_KEY, JSON.stringify({ v: 1, working: {}, unseen: { [K(AGENT, "c1")]: NOW - 5000 } }));
    sidebarEntries.value = [chat("c1")];
    scan();
    expect(row(AGENT, "c1")?.state?.unread).toBeUndefined();
    labAttention.value = true;
    expect(row(AGENT, "c1")?.state?.unread).toBe(true);
    expect(cls(AGENT, "c1")).toBe("unseen");
    labAttention.value = false;
    expect(stored()?.unseen).toEqual({ [K(AGENT, "c1")]: NOW - 5000 });
    expect(attendedEntries.value).toBe(entries.value);
  });
  it("stops listening when the lab is turned off again", () => {
    labAttention.value = true;
    finishBehind();
    labAttention.value = false;
    const before = scans();
    inFront = true;
    window.dispatchEvent(new Event("pointerdown"));
    sidebarEntries.value = [chat("c1", { active: true }), tab("t1")];
    vi.advanceTimersByTime(SCAN_TICK_MS * 2);
    expect(scans()).toBe(before);
    expect(stored()?.unseen).toEqual({ [K(AGENT, "c1")]: NOW + 1000 });
  });
});

describe("with the lab on", () => {
  beforeEach(() => { labAttention.value = true; });

  it("does nothing before the sidebar's rows have loaded", () => {
    sidebarLoaded.value = false;
    sidebarEntries.value = [chat("c1", { unread: true })];
    scan();
    expect(attentionLedger.value.unseen).toEqual({});
    expect(localStorage.getItem(ATTENTION_KEY)).toBeNull();
    sidebarLoaded.value = true;
    expect(attentionLedger.value.unseen).toEqual({ [K(AGENT, "c1")]: NOW });
  });

  it("latches a chat that stops working with the window behind, and keeps the mark when its row becomes active", () => {
    finishBehind();
    expect(cls(AGENT, "c1")).toBe("unseen");
    expect(attentionLookup.value(chat("c1"))).toEqual({ cls: "unseen", rank: 1, at: NOW + 1000 });
    expect(row(AGENT, "c1")?.state?.unread).toBe(true);
    expect(row(BROWSER, "t1")).toBe(entries.value[1]);
    expect(stored()).toEqual({ v: 1, working: {}, unseen: { [K(AGENT, "c1")]: NOW + 1000 }, read: {} });
    // The app shows the chat (its row is active and on screen) and publishes no unread: the person still has not seen it.
    sidebarEntries.value = [chat("c1", { active: true, unread: false }), tab("t1")];
    vi.advanceTimersByTime(SCAN_TICK_MS);
    expect(cls(AGENT, "c1")).toBe("unseen");
    expect(row(AGENT, "c1")?.state?.unread).toBe(true);
  });

  it("lifts nothing for the latch while the Unread dot is turned off, and keeps the latch for when it is back", () => {
    finishBehind();
    expect(cls(AGENT, "c1")).toBe("unseen");
    rowShow.value = { ...DEFAULT_ROW_SHOW, unread: false };
    expect(cls(AGENT, "c1")).toBe("idle");
    expect(attentionLookup.value(chat("c1"))).toEqual(IDLE_ATTENTION);
    expect(stored()?.unseen).toEqual({ [K(AGENT, "c1")]: NOW + 1000 });
    // A latched row that is at work again ranks as working, not as unseen.
    sidebarEntries.value = [chat("c1", { loading: true }), tab("t1")];
    expect(cls(AGENT, "c1")).toBe("working");
    sidebarEntries.value = [chat("c1"), tab("t1")];
    rowShow.value = DEFAULT_ROW_SHOW;
    expect(cls(AGENT, "c1")).toBe("unseen");
  });

  it("clears the mark once the row is on screen, the window is in front and the person presses, and stores that", () => {
    finishBehind();
    sidebarEntries.value = [chat("c1", { active: true }), tab("t1")];
    inFront = true;
    window.dispatchEvent(new Event("pointerdown"));
    vi.advanceTimersByTime(SCAN_THROTTLE_MS);
    expect(cls(AGENT, "c1")).toBe("idle");
    expect(row(AGENT, "c1")?.state?.unread).toBeFalsy();
    expect(attendedEntries.value).toBe(entries.value);
    expect(stored()?.unseen).toEqual({});
  });

  it("does not clear a latched row that is not on screen", () => {
    finishBehind();
    inFront = true;
    window.dispatchEvent(new Event("keydown"));
    vi.advanceTimersByTime(SCAN_THROTTLE_MS);
    expect(cls(AGENT, "c1")).toBe("unseen");
    // Active, but in a view that is not on screen.
    sidebarEntries.value = [{ ...chat("c1", { active: true }), ownerInstance: "hidden" }, tab("t1")];
    expect(cls(AGENT, "c1")).toBe("unseen");
  });

  it("ranks a run a pending approval names, until the approval expires", () => {
    const going: SbEntry = { appId: AGENT, id: "run:r1", kind: "run", title: "Working…", parentId: "c1", state: { agent: true, loading: true } };
    sidebarEntries.value = [chat("c1", { agent: true }), going];
    expect(cls(AGENT, "run:r1")).toBe("working");
    pendingRequests.value = [{ id: "q1", kind: "action", actor: { kind: "agent", appId: AGENT, runId: "r1" }, summary: "Run a command", detail: {}, risk: "low", status: "pending", limits: {}, createdAt: NOW, expiresAt: NOW + 20_000, routedTo: "shell" }];
    expect(cls(AGENT, "run:r1")).toBe("needs");
    expect(cls(AGENT, "c1")).toBe("needs");
    vi.advanceTimersByTime(SCAN_TICK_MS * 2);
    expect(cls(AGENT, "run:r1")).toBe("working");
    expect(cls(AGENT, "c1")).toBe("working");
  });

  it("shows nothing while Mini is locked or presenting", () => {
    finishBehind();
    expect(attentionShown.value).toBe(true);
    presenting.value = true;
    expect(attentionShown.value).toBe(false);
    expect(attentionLookup.value).toBe(NO_ATTENTION);
    expect(attendedEntries.value).toBe(entries.value);
    presenting.value = false;
    protection.value = { state: "locked" } as never;
    expect(attentionLookup.value).toBe(NO_ATTENTION);
    expect(attendedEntries.value).toBe(entries.value);
    // Neither wipes the latch: the rows are hidden or redacted, not closed.
    protection.value = null;
    expect(cls(AGENT, "c1")).toBe("unseen");
  });

  it("holds each row's class while the person is at the list, and follows again after", () => {
    sidebarEntries.value = [chat("c1"), chat("c2", { loading: true })];
    expect([cls(AGENT, "c1"), cls(AGENT, "c2")]).toEqual(["idle", "working"]);
    setListEngaged(true);
    const held = attentionMap.value;
    sidebarEntries.value = [chat("c1", { loading: true }), chat("c2"), chat("c3", { loading: true })];
    expect([cls(AGENT, "c1"), cls(AGENT, "c2")]).toEqual(["idle", "working"]);
    expect(attentionMap.value.get(K(AGENT, "c1"))).toBe(held.get(K(AGENT, "c1")));
    // A row new to the list takes its class at once, and the unread mark is not held back.
    expect(cls(AGENT, "c3")).toBe("working");
    expect(row(AGENT, "c2")?.state?.unread).toBe(true);
    setListEngaged(false);
    expect([cls(AGENT, "c1"), cls(AGENT, "c2"), cls(AGENT, "c3")]).toEqual(["working", "unseen", "working"]);
  });

  it("starts a hold from the classes as they are now, not from a draw made before nothing was drawing them", () => {
    sidebarEntries.value = [chat("c1", { loading: true }), chat("c2")];
    expect([cls(AGENT, "c1"), cls(AGENT, "c2")]).toEqual(["working", "idle"]);
    // Nothing reads the classes for a while (the Day lens, another layout, Mini locked): c2 starts working unseen by any draw.
    sidebarEntries.value = [chat("c1", { loading: true }), chat("c2", { loading: true })];
    setListEngaged(true);
    expect([cls(AGENT, "c1"), cls(AGENT, "c2")]).toEqual(["working", "working"]);
    // And from there it holds.
    sidebarEntries.value = [chat("c1", { loading: true }), chat("c2", { loading: true }), chat("c3", { loading: true })];
    sidebarEntries.value = [chat("c1", { loading: true }), chat("c2"), chat("c3")];
    expect(cls(AGENT, "c2")).toBe("working");
  });

  it("keeps the latch of a row this window no longer lists: a detached window's scope, another workspace", () => {
    finishBehind();
    inFront = true;
    sidebarAppScope.value = [BROWSER];
    expect(entries.value.map((e) => e.id)).toEqual(["t1"]);
    window.dispatchEvent(new Event("pointerdown"));
    vi.advanceTimersByTime(SCAN_TICK_MS);
    expect(stored()?.unseen).toEqual({ [K(AGENT, "c1")]: NOW + 1000 });
    sidebarAppScope.value = null;
    // Another workspace's rows replace this one's.
    sidebarEntries.value = [tab("other", { active: true })];
    window.dispatchEvent(new Event("pointerdown"));
    vi.advanceTimersByTime(SCAN_TICK_MS);
    expect(stored()?.unseen).toEqual({ [K(AGENT, "c1")]: NOW + 1000 });
    sidebarEntries.value = [chat("c1"), tab("t1")];
    expect(cls(AGENT, "c1")).toBe("unseen");
  });

  it("adds to the ledger another window wrote instead of writing over it", () => {
    finishBehind();
    const theirs = { v: 1, working: {}, unseen: { [K(AGENT, "c1")]: NOW + 1000, [K(BROWSER, "far")]: NOW - 9000 }, read: {} };
    localStorage.setItem(ATTENTION_KEY, JSON.stringify(theirs));
    window.dispatchEvent(new StorageEvent("storage", { key: ATTENTION_KEY }));
    expect(attentionLedger.value.unseen).toEqual(theirs.unseen);
    // Without the event too: the next step starts from what is stored.
    localStorage.setItem(ATTENTION_KEY, JSON.stringify({ ...theirs, unseen: { ...theirs.unseen, [K(BROWSER, "farther")]: NOW - 8000 } }));
    sidebarEntries.value = [chat("c1"), tab("t1", { unread: true })];
    expect(stored()?.unseen).toEqual({ [K(AGENT, "c1")]: NOW + 1000, [K(BROWSER, "far")]: NOW - 9000, [K(BROWSER, "farther")]: NOW - 8000, [K(BROWSER, "t1")]: NOW + 1000 });
    // Storage cleared elsewhere (an event with no key): the marks are gone here too.
    localStorage.clear();
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    expect(attentionLedger.value.unseen).toEqual({});
  });
});

describe("the person being there", () => {
  beforeEach(() => {
    labAttention.value = true;
    finishBehind();
    sidebarEntries.value = [chat("c1", { active: true }), tab("t1")];
    inFront = true;
  });

  it("is not proved by the window coming to the front", () => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(SCAN_TICK_MS * 2);
    expect(cls(AGENT, "c1")).toBe("unseen");
  });
  it("is proved by a press, a key, a scroll or a touch in Mini's window", () => {
    for (const type of ["pointerdown", "keydown", "wheel", "touchstart"]) {
      window.dispatchEvent(new Event(type));
      vi.advanceTimersByTime(SCAN_THROTTLE_MS);
      expect(cls(AGENT, "c1"), type).toBe("idle");
      // Latch it again for the next kind of input, with the person gone.
      inFront = false;
      vi.advanceTimersByTime(PRESENT_MS + 1);
      sidebarEntries.value = [chat("c1", { loading: true, active: true }), tab("t1")];
      sidebarEntries.value = [chat("c1", { active: true }), tab("t1")];
      expect(cls(AGENT, "c1"), type).toBe("unseen");
      inFront = true;
    }
  });
  it("is proved by focus moving into an app's frame (a blur with the document still focused), not by the window losing focus", () => {
    inFront = false;
    window.dispatchEvent(new Event("blur"));
    vi.advanceTimersByTime(SCAN_THROTTLE_MS);
    inFront = true;
    vi.advanceTimersByTime(SCAN_TICK_MS);
    expect(cls(AGENT, "c1")).toBe("unseen");
    window.dispatchEvent(new Event("blur"));
    vi.advanceTimersByTime(SCAN_THROTTLE_MS);
    expect(cls(AGENT, "c1")).toBe("idle");
  });
  it("lapses: input older than the presence window no longer clears a mark", () => {
    inFront = false;
    window.dispatchEvent(new Event("pointerdown"));
    vi.advanceTimersByTime(PRESENT_MS + 1);
    inFront = true;
    vi.advanceTimersByTime(SCAN_TICK_MS);
    expect(cls(AGENT, "c1")).toBe("unseen");
  });
  it("runs one scan for a burst of wheel events, and none once nothing is latched", () => {
    // A second latched row that is not on screen keeps the ledger worth scanning.
    sidebarEntries.value = [chat("c1", { active: true }), tab("t1", { unread: true })];
    vi.advanceTimersByTime(SCAN_THROTTLE_MS);
    const before = scans();
    for (let i = 0; i < 40; i++) { window.dispatchEvent(new Event("wheel")); vi.advanceTimersByTime(10); }
    vi.advanceTimersByTime(SCAN_THROTTLE_MS - 500);
    expect(scans() - before).toBe(1);
    // The rest of the burst is served by one more scan, a full period after the first.
    vi.advanceTimersByTime(500);
    expect(scans() - before).toBe(2);
    expect(cls(AGENT, "c1")).toBe("idle");
    expect(cls(BROWSER, "t1")).toBe("unseen");
    // The tab comes on screen and is seen: with no latch left, input asks for no scan.
    layout.value = { mode: 2, items: [v("a", AGENT), v("b", BROWSER)] };
    sidebarEntries.value = [chat("c1", { active: true }), tab("t1", { unread: true, active: true })];
    expect(cls(BROWSER, "t1")).toBe("idle");
    const quiet = scans();
    for (let i = 0; i < 10; i++) window.dispatchEvent(new Event("wheel"));
    vi.advanceTimersByTime(SCAN_THROTTLE_MS * 2);
    expect(scans() - quiet).toBe(0);
  });
});
