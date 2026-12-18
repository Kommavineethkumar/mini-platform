// @vitest-environment happy-dom
// The story so far in Where this session is (Trail, Labs; src/SessionWhereChip.tsx, sessionWhere.ts `sessionStory`): under the rows,
// "How it got here" tells how the session got here: the stops of its path with when the work left each, the app its sketch's review
// followed into. Collapsed by default; each step opens its place as the rows do, with the same way back and the same `from`.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepTrailStoryOpen, setOverlayHold, setOverlayReady } from "@mini/kit";

const fx = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(), openView: vi.fn(), apps: [] as unknown, kv: new Map<string, unknown>(),
  params: null as null | ((p: unknown) => unknown), settings: {} as Record<string, unknown>, link: undefined as unknown,
}));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*") },
    onViewParams: (fn: (p: unknown) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    activeInterval: () => () => {},
    get settings() { return fx.settings; }, get link() { return fx.link; }, on: () => () => {},
    request: async () => fx.apps,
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
import { SKETCH_REVIEWS_KEY } from "../src/reviewFollows";

const by = { id: "me", name: "Rico" };
function fakeRoom(initial: { id: string; value: unknown }[]) {
  let entries = [...initial];
  const listeners = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true, canWrite: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (type: string, fn: () => void) => { if (type === "change") listeners.add(fn); return () => listeners.delete(fn); },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => { entries = [...entries.filter((e) => e.id !== id), { id, value }]; for (const fn of listeners) fn(); }),
  };
}

const SESSION = "s-kept";
/** Leave as one motion: a row's way back also says where it came from, Creative and the session's title, in words. */
const FROM = { app: "creative", place: "Spring launch" };
const BOARD = { from: "canvas", title: "Launch board", at: 5, back: { go: "f1:2" } };
const APP = { from: "builder", title: "Launch tracker", at: 4, back: { project: "p1" } };
const OUTLINE = { id: "o:builder", value: { t: "outline", app: "builder", outline: { title: "Tally", groups: [{ title: "Buttons", items: ["Save"] }] }, at: 3 } };

let root: HTMLDivElement;
let tick = 0;
beforeEach(() => {
  // The window's popup manager is shared: a press that closed a panel swallows a click for a moment, so each test gets its own time.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_800_000_000_000 + ++tick * 5000);
  root = document.body.appendChild(document.createElement("div"));
  keepTrailStoryOpen("session", false); document.documentElement.lang = "en";
  fx.rooms.clear(); fx.openView.mockReset(); fx.kv.clear(); fx.settings = { labsTrail: true }; fx.link = undefined;
  fx.apps = [{ id: "dev.mini.canvas", enabled: true }, { id: "dev.mini.builder", enabled: true }];
});
afterEach(async () => {
  vi.useRealTimers();
  await act(() => render(null, root));
  root.remove();
  document.getElementById("mini-overlay-root")?.remove();
  setOverlayHold(null);
  setOverlayReady(null);
});
const flush = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };
const frame = async () => { await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); }); };

/** Open the session `s-kept` with this path kept on this device and these entries in its room. */
async function openSession(o: { trail?: unknown[]; entries?: { id: string; value: unknown }[]; kv?: Record<string, unknown>; listed?: Record<string, unknown> } = {}) {
  if (o.trail) fx.kv.set(TRAIL_BOOK_KEY, [{ key: SESSION, trail: o.trail }]);
  for (const [k, v] of Object.entries(o.kv ?? {})) fx.kv.set(k, v);
  fx.rooms.set("sessions", fakeRoom(o.listed ? [{ id: SESSION, value: { title: "Spring launch", kind: "review", by, at: 1, ...o.listed } }] : []));
  fx.rooms.set("*", fakeRoom(o.entries ?? []));
  await act(async () => { render(<App />, root); });
  await flush();
  await act(async () => { await fx.params?.({ session: SESSION, title: "Spring launch", kind: "review" }); });
  await flush();
}
const header = () => root.querySelector("header.bar");
const chip = () => header()?.querySelector<HTMLButtonElement>("nav.mini-trail li:last-child button.mini-trail-chip") ?? null;
const panel = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Where Spring launch is"]');
const press = async (el: HTMLElement | null | undefined) => { await act(async () => { el?.click(); }); await flush(); };


describe("The story so far", () => {
  it("is collapsed under the rows, and opens to the path's hand-offs newest first, with their times", async () => {
    vi.setSystemTime(10 * 60_000);
    await openSession({ trail: [{ ...BOARD, at: 60_000 }, { ...APP, at: 7 * 60_000 }], entries: [OUTLINE] });
    await press(chip());
    const toggle = document.querySelector<HTMLButtonElement>(".session-where .mini-trail-story-toggle");
    expect(toggle?.textContent).toBe("How it got here");
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    await press(toggle);
    const steps = [...document.querySelectorAll<HTMLElement>(".mini-trail-story-step")];
    expect(steps.map((s) => [s.dataset.app, s.querySelector(".mini-trail-story-text")?.textContent, s.querySelector("time")?.textContent])).toEqual([
      ["builder", "Sent from Launch tracker to Creative", "3 minutes ago"],
      ["canvas", "Sent from Launch board to Builder", "9 minutes ago"],
    ]);
    expect(steps[0]?.dataset.line).toBe("canvas");
    expect(steps[0]?.hasAttribute("data-handoff")).toBe(true);
    expect(panel()?.textContent).not.toContain("Rico");
  });

  it("a step's Open goes through the same way back as the rows, closes the panel and says where it came from", async () => {
    await openSession({ trail: [BOARD, APP], entries: [OUTLINE] });
    await press(chip());
    await press(document.querySelector<HTMLButtonElement>(".mini-trail-story-toggle"));
    const open = [...document.querySelectorAll<HTMLButtonElement>(".mini-trail-story-act")].find((b) => b.getAttribute("aria-label") === "Open Launch board in Canvas");
    await press(open);
    await frame();
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.canvas", view: "main", params: { go: "f1:2", from: FROM } });
    expect(panel()).toBeNull();
  });

  it("adds the app a sketch's review followed into, dated by this device's record of it", async () => {
    vi.setSystemTime(2 * 3_600_000);
    await openSession({
      trail: [BOARD],
      kv: { [SKETCH_REVIEWS_KEY]: { v: 1, reviews: [{ sketchKey: "abcdefgh12345678", session: SESSION, at: 1, made: { project: "p9", name: "Signup", at: 3_600_000 } }] } },
    });
    await press(chip());
    await press(document.querySelector<HTMLButtonElement>(".mini-trail-story-toggle"));
    const first = document.querySelector<HTMLElement>(".mini-trail-story-step");
    expect(first?.querySelector(".mini-trail-story-text")?.textContent).toBe("App made in Builder from the reviewed sketch · Signup");
    expect(first?.querySelector("time")?.textContent).toBe("1 hour ago");
    expect(first?.getAttribute("aria-current")).toBe("step");
  });

  it("a session with one place and one step has no story: the row already says it", async () => {
    await openSession({ trail: [BOARD] });
    await press(chip());
    expect(document.querySelector(".mini-trail-story-toggle")).toBeNull();
  });
});
