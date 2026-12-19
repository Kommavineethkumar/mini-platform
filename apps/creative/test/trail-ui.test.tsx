// @vitest-environment happy-dom
// Trail (Labs): a session started from what Canvas or Builder sent shows the whole path the work took, on the start sheet and
// under its title, keeps it with the session on this device, and carries it on. Off, nothing of it is read, kept or sent.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({
  onSettings: new Set<(s: Record<string, unknown>) => void>(), request: vi.fn(),
  rooms: new Map<string, unknown>(), openView: vi.fn(), apps: [] as unknown, kv: new Map<string, unknown>(),
  params: null as null | ((p: unknown) => unknown), settings: {} as Record<string, unknown>, link: undefined as unknown,
}));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*") },
    onViewParams: (fn: (p: unknown) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    activeInterval: () => () => {},
    get settings() { return fx.settings; }, get link() { return fx.link; },
    on: (name: string, fn: (s: Record<string, unknown>) => void) => {
      if (name === "settings") fx.onSettings.add(fn);
      return () => fx.onSettings.delete(fn);
    },
    request: fx.request,
    kv: { get: async (k: string) => fx.kv.get(k), set: async (k: string, v: unknown) => { fx.kv.set(k, v); } },
    ui: { setTitle: () => {}, openView: (o: unknown) => fx.openView(o) },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
  }),
}));
import { App } from "../src/App";
import { TRAIL_BOOK_KEY } from "../src/trail";

const by = { id: "me", name: "Rico" };
function fakeRoom(initial: { id: string; value: unknown }[]) {
  let entries = [...initial];
  const listeners = new Set<() => void>();
  const changed = () => { for (const fn of listeners) fn(); };
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true, canWrite: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (type: string, fn: () => void) => { if (type === "change") listeners.add(fn); return () => listeners.delete(fn); },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => { entries = [...entries.filter((e) => e.id !== id), { id, value }]; changed(); }),
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.rooms.clear(); fx.openView.mockReset(); fx.kv.clear(); fx.settings = { labsTrail: true }; fx.link = undefined;
  fx.request.mockReset().mockImplementation(async () => fx.apps);
  fx.apps = [{ id: "dev.mini.canvas", enabled: true }, { id: "dev.mini.builder", enabled: true }];
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu], .mini-dialog, .slide-out")) n.remove();
});
const flush = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };
const sent = () => fx.openView.mock.calls.at(-1)?.[0] as { app: string; view: string; params: { handoff: Record<string, unknown> } } | undefined;
const EARLIER = { from: "builder", title: "Launch tracker", at: Date.now() - 60_000, back: { project: "p1" } };
const arrival = (o: Record<string, unknown> = {}) => ({
  handoff: { v: 1, id: "abc12345def", at: Date.now(), from: "canvas", title: "Trip planner", kind: "brainstorm", cards: ["Pick dates"], back: { go: "f1:2" }, trail: [EARLIER], ...o },
});
const mount = async () => {
  const sessions = fakeRoom([]);
  fx.rooms.set("sessions", sessions);
  fx.rooms.set("*", fakeRoom([]));
  await act(async () => { render(<App />, root); });
  await flush();
  return { sessions };
};
const send = async (p: unknown) => { await act(async () => { await fx.params?.(p); }); await flush(); };
const dialog = () => document.body.querySelector<HTMLElement>(".creative-offer");
const button = (name: string, within: ParentNode | null = document.body) => [...(within?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
const chips = (within: ParentNode | null) => [...(within?.querySelectorAll("nav.mini-trail li") ?? [])].map((li) => li.textContent);
const handOff = async (action = "Put on a board") => {
  const more = [...root.querySelectorAll<HTMLElement>("header.bar button")].find((b) => b.getAttribute("aria-label") === "More");
  await act(() => { more?.click(); });
  await act(async () => { [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim() === action)?.click(); });
  await flush();
  return sent();
};

describe("Trail in Creative (Labs)", () => {
  it("shows the path on the start sheet and under the session's title, keeps it with the session and carries it on", async () => {
    await mount();
    await send(arrival());
    expect(chips(dialog())).toEqual(["BuilderLaunch tracker", "CanvasTrip planner", "Creative"]);
    expect(dialog()?.textContent).not.toContain("From Canvas: Trip planner");
    await act(async () => { button("Start session", dialog())?.click(); });
    await flush();
    const header = root.querySelector("header.bar");
    expect(chips(header)).toEqual(["BuilderLaunch tracker", "CanvasTrip planner", "Creative"]);
    expect(header?.textContent).not.toContain("From Canvas");
    const book = fx.kv.get(TRAIL_BOOK_KEY) as { key: string; trail: { from: string }[] }[];
    expect(book).toHaveLength(1);
    expect(book[0]?.key).toMatch(/^c/);
    expect(book[0]?.trail.map((s) => s.from)).toEqual(["builder", "canvas"]);
    // Each earlier stop opens the work there again.
    await act(async () => { button("Open in Builder: Launch tracker", header)?.click(); });
    await flush();
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.builder", view: "main", params: { project: "p1" } });
    const o = await handOff();
    expect(o?.app).toBe("dev.mini.canvas");
    // With the lab on, the ids of the cards it shows come too (New cards from the session); the trail stays last.
    expect(Object.keys(o?.params.handoff ?? {})).toEqual(["v", "id", "at", "from", "title", "about", "groups", "back", "cards", "trail"]);
    expect(o?.params.handoff.trail).toEqual([EARLIER, { from: "canvas", title: "Trip planner", at: expect.any(Number), back: { go: "f1:2" } }]);
  });

  it.each([
    ["Put on a board", "dev.mini.canvas"],
    ["Make an app from this", "dev.mini.builder"],
  ])("keeps the ordinary %s hand-off but drops the trail if switched off during the app lookup", async (action, app) => {
    await mount();
    await send(arrival());
    await act(async () => { button("Start session", dialog())?.click(); });
    await flush();
    const header = root.querySelector("header.bar");
    expect(chips(header)).toHaveLength(3);
    const installed = fx.apps;
    let finish!: () => void;
    fx.apps = new Promise((resolve) => { finish = () => resolve(installed); });
    fx.request.mockClear();
    expect(await handOff(action)).toBeUndefined();
    expect(fx.request).toHaveBeenCalledWith("GET", "/api/v1/apps?context=current");
    await act(() => {
      fx.settings = { labsTrail: false };
      for (const fn of fx.onSettings) fn(fx.settings);
    });
    expect(chips(header)).toEqual([]);
    finish();
    await flush();
    expect(fx.openView).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({ app, view: "main", params: { handoff: {
      from: "creative", title: "Trip planner", back: { session: expect.any(String) },
    } } });
    const handoff = sent()?.params.handoff;
    if (app === "dev.mini.canvas") expect(handoff?.groups).toContainEqual(expect.objectContaining({ items: ["Pick dates"] }));
    else expect(handoff?.prefill).toContain("Pick dates");
    expect(handoff).not.toHaveProperty("trail");
  });

  it("shows a kept path when the session is opened again later", async () => {
    fx.kv.set(TRAIL_BOOK_KEY, [{ key: "s-kept", trail: [EARLIER, { from: "canvas", title: "Board", at: 5 }] }]);
    await mount();
    await send({ session: "s-kept", title: "Kept session", kind: "review" });
    expect(chips(root.querySelector("header.bar"))).toEqual(["BuilderLaunch tracker", "CanvasBoard", "CreativeKept session"]);
    // A stop with no way back is named but is not a button.
    expect(button("Open in Canvas: Board", root)).toBeUndefined();
  });

  it("with the lab off, reads no trail, keeps none and sends none", async () => {
    fx.settings = {};
    await mount();
    await send(arrival());
    expect(dialog()?.querySelector("nav.mini-trail")).toBeNull();
    expect(dialog()?.textContent).toContain("From Canvas: Trip planner");
    await act(async () => { button("Start session", dialog())?.click(); });
    await flush();
    expect(root.querySelector("header.bar nav.mini-trail")).toBeNull();
    expect(root.querySelector("header.bar")?.textContent).toContain("From Canvas: Trip planner");
    expect(fx.kv.has(TRAIL_BOOK_KEY)).toBe(false);
    const o = await handOff();
    expect(Object.keys(o?.params.handoff ?? {})).toEqual(["v", "id", "at", "from", "title", "about", "groups", "back"]);
  });

  // Who is there now (work.here): Creative answers for the sessions it has open, and its trails ask about their earlier stops.
  function fakeLink(answers: Record<string, unknown> = {}) {
    const served = new Map<string, { onCall?: (name: string, args: unknown, from: { appId: string }) => unknown }>();
    const asked: [string, unknown][] = [];
    const link = {
      provide: (id: string, opts: { onCall?: (name: string, args: unknown, from: { appId: string }) => unknown }) => { served.set(id, opts); return { publish() {}, signal() {}, close: () => { served.delete(id); } }; },
      consume: (id: string) => {
        const status = id in answers ? { link: id, state: "up" } : { link: id, state: "down", reason: "no_provider" };
        return {
          status, on: (ev: string, fn: (st: unknown) => void) => { if (ev === "status") setTimeout(() => fn(status), 0); return () => {}; },
          call: async (_n: string, args: unknown) => { asked.push([id, args]); return answers[id]; }, close: () => {},
        };
      },
    };
    return { link, served, asked };
  }
  const wait = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const peer = (id: string, hue: number, session = `${id}-1`) => ({ id, name: id, role: "member", hue, session, at: Date.now() });

  it("answers who else is in a session it has open, never the person asking, and nothing for a session not open here", async () => {
    const f = fakeLink();
    fx.link = f.link;
    await mount();
    const busy = fakeRoom([]);
    Object.assign(busy, { presence: () => [peer("u1", 2), peer("u1", 2, "u1-2"), peer("me", 4)] });
    fx.rooms.set("*", busy);
    await send({ session: "s-open", title: "Open session", kind: "review" });
    const creative = f.served.get("work.here.creative");
    expect(creative).toBeTruthy();
    const ask = (back: unknown) => creative?.onCall?.("here", { back }, { appId: "dev.mini.builder" });
    expect(ask({ session: "s-open", title: "Open session", kind: "review" })).toEqual({ count: 1, hues: [2], at: expect.any(Number) });
    expect(ask({ session: "s-other", title: "Other", kind: "review" })).toBeNull();
    expect(ask({ session: "../x", title: "Bad", kind: "review" })).toBeNull();
    expect(ask({ session: "s-open", title: "Open session", kind: "party" })).toBeNull();
  });

  it("with the lab off, answers nothing and asks nothing", async () => {
    fx.settings = {};
    const f = fakeLink({ "work.here.canvas": { count: 1, hues: [1] } });
    fx.link = f.link;
    await mount();
    await send(arrival());
    await wait();
    expect(f.served.size).toBe(0);
    expect(f.asked).toEqual([]);
  });

  it("shows who is on the board the work came from now, on the start sheet and under the session's title", async () => {
    const f = fakeLink({ "work.here.canvas": { count: 4, hues: [0, 1, 2], at: 1 } });
    fx.link = f.link;
    await mount();
    await send(arrival());
    await wait();
    const name = "Join them in Canvas: Trip planner. 4 people are on this board now";
    const onSheet = button(name, dialog());
    expect(onSheet?.querySelector(".mini-trail-more")?.textContent).toBe("+1");
    await act(async () => { button("Start session", dialog())?.click(); });
    await flush();
    await wait();
    const header = root.querySelector("header.bar");
    expect(button(name, header)).toBeTruthy();
    expect(f.asked.every(([id, args]) => id === "work.here.canvas" && JSON.stringify(args) === JSON.stringify({ back: { go: "f1:2" } }))).toBe(true);
    // Builder keeps no room: its stop reads as before.
    expect(button("Open in Builder: Launch tracker", header)).toBeTruthy();
  });
});
