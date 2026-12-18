// @vitest-environment happy-dom
// Where this session is (Trail, Labs; src/SessionWhereChip.tsx): in a session this device knows connects somewhere, the session's
// own chip at the end of its Trail path opens one small panel with a row per place (the board, the Builder app, the frame a talk
// is about), each with Open. The focus moves in and comes back to the chip; Escape closes it. With nothing known, or the lab off,
// the chip stays plain words.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setOverlayHold, setOverlayReady } from "@mini/kit";

const fx = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(), openView: vi.fn(), apps: [] as unknown, kv: new Map<string, unknown>(),
  params: null as null | ((p: unknown) => unknown), settings: {} as Record<string, unknown>,
}));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*") },
    onViewParams: (fn: (p: unknown) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    activeInterval: () => () => {},
    get settings() { return fx.settings; }, link: undefined, on: () => () => {},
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
import { TALKS_KEY } from "../src/talkAgain";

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
const BOARD = { from: "canvas", title: "Launch board", at: 5, back: { go: "f1:2" } };
const APP = { from: "builder", title: "Launch tracker", at: 4, back: { project: "p1" } };
const OUTLINE = { id: "o:builder", value: { t: "outline", app: "builder", outline: { title: "Tally", groups: [{ title: "Buttons", items: ["Save"] }] }, at: 3 } };
const CHANGED = { id: "c1", value: { t: "card", text: "Call it Save draft", lane: "change", by, at: 2, changed: { at: 6, app: "Tally" } } };

let root: HTMLDivElement;
let tick = 0;
beforeEach(() => {
  // The window's popup manager is shared: a press that closed a panel swallows a click for a moment, so each test gets its own time.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_800_000_000_000 + ++tick * 5000);
  root = document.body.appendChild(document.createElement("div"));
  fx.rooms.clear(); fx.openView.mockReset(); fx.kv.clear(); fx.settings = { labsTrail: true };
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
const key = (k: string, target: EventTarget = document.activeElement ?? document.body) =>
  act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

/** Open the session `s-kept` with this path kept on this device and these entries in its room. */
async function openSession(o: { trail?: unknown[]; entries?: { id: string; value: unknown }[]; kv?: Record<string, unknown> } = {}) {
  if (o.trail) fx.kv.set(TRAIL_BOOK_KEY, [{ key: SESSION, trail: o.trail }]);
  for (const [k, v] of Object.entries(o.kv ?? {})) fx.kv.set(k, v);
  fx.rooms.set("sessions", fakeRoom([]));
  fx.rooms.set("*", fakeRoom(o.entries ?? []));
  await act(async () => { render(<App />, root); });
  await flush();
  await act(async () => { await fx.params?.({ session: SESSION, title: "Spring launch", kind: "review" }); });
  await flush();
}
const header = () => root.querySelector("header.bar");
const chip = () => header()?.querySelector<HTMLButtonElement>("nav.mini-trail li:last-child button.mini-trail-chip") ?? null;
const panel = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Where Spring launch is"]');
const rows = () => [...document.querySelectorAll<HTMLElement>(".session-where-row")].map((r) => [r.dataset.place, r.querySelector(".session-where-name")?.textContent, r.querySelector(".session-where-state")?.textContent, r.querySelector("button")?.textContent ?? null]);
const press = async (el: HTMLElement | null | undefined) => { await act(async () => { el?.click(); }); await flush(); };

describe("Where this session is", () => {
  it("makes the session's own chip a button that opens a panel of the places it connects to, focus on the first Open", async () => {
    await openSession({ trail: [BOARD, APP], entries: [OUTLINE, CHANGED] });
    const c = chip();
    expect(c?.getAttribute("aria-label")).toBe("Where Spring launch is");
    expect(c?.getAttribute("aria-haspopup")).toBe("dialog");
    expect(c?.getAttribute("aria-expanded")).toBe("false");
    await press(c);
    expect(panel()).not.toBeNull();
    expect(chip()?.getAttribute("aria-expanded")).toBe("true");
    expect(rows()).toEqual([
      ["board", "Launch board", "The work was here before", "Open"],
      ["app", "Tally", "Reviewing this app · 1 card changed in Builder", "Open"],
    ]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Open Launch board in Canvas");
    // Words only: nobody's name.
    expect(panel()?.textContent).not.toContain("Rico");
  });

  it("Open opens the place there, closes the panel and gives the chip the focus back", async () => {
    await openSession({ trail: [BOARD, APP], entries: [OUTLINE] });
    await press(chip());
    const open = [...document.querySelectorAll<HTMLButtonElement>(".session-where-act")].find((b) => b.getAttribute("aria-label") === "Open Tally in Builder");
    await press(open);
    await frame();
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.builder", view: "main", params: { project: "p1" } });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(chip());
    expect(chip()?.getAttribute("aria-expanded")).toBe("false");
  });

  it("Escape closes it and the focus goes back to the chip", async () => {
    await openSession({ trail: [BOARD] });
    await press(chip());
    expect(rows()).toEqual([["board", "Launch board", "This session started here", "Open"]]);
    key("Escape");
    await frame();
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(chip());
  });

  it("lists the app a sketch's review followed into and the frame a talk is about, from this device's records", async () => {
    await openSession({
      trail: [BOARD],
      entries: [{ id: "c2", value: { t: "card", text: "Not in this frame now", lane: "change", by, at: 2, about: { k: "button", t: "Save" } } }],
      kv: {
        [SKETCH_REVIEWS_KEY]: { v: 1, reviews: [{ sketchKey: "abcdefgh12345678", session: SESSION, at: 1, made: { project: "p9", name: "Signup", at: 1 } }] },
        [TALKS_KEY]: { v: 1, talks: [{ key: "ABCDEFGH12345678", session: SESSION, at: 1 }] },
      },
    });
    await press(chip());
    expect(rows()).toEqual([
      ["app", "Signup", "Made from the reviewed sketch", "Open"],
      ["talk", "Launch board", "The frame this talk is about · 0 of 1 card done", "Open"],
    ]);
    await press([...document.querySelectorAll<HTMLButtonElement>(".session-where-act")].at(-1));
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.canvas", view: "main", params: { go: "f1:2" } });
  });

  it("with no path but a place, shows the session's own chip on its own", async () => {
    await openSession({ kv: { [SKETCH_REVIEWS_KEY]: { v: 1, reviews: [{ sketchKey: "abcdefgh12345678", session: SESSION, at: 1, made: { project: "p9", name: "Signup", at: 1 } }] } } });
    const items = [...(header()?.querySelectorAll("nav.mini-trail li") ?? [])];
    expect(items.map((li) => li.textContent)).toEqual(["CreativeSpring launch"]);
    expect(chip()?.getAttribute("aria-label")).toBe("Where Spring launch is");
  });

  it("with nothing known, nothing changes: no path, no button", async () => {
    await openSession({ entries: [OUTLINE, CHANGED] });
    expect(header()?.querySelector("nav.mini-trail")).toBeNull();
    expect(document.querySelector(".session-where")).toBeNull();
  });

  it("with the lab off, the chip is not a button and nothing is read", async () => {
    fx.settings = {};
    await openSession({ trail: [BOARD, APP], entries: [OUTLINE], kv: { [TALKS_KEY]: { v: 1, talks: [{ key: "ABCDEFGH12345678", session: SESSION, at: 1 }] } } });
    expect(header()?.querySelector("nav.mini-trail")).toBeNull();
    expect(chip()).toBeNull();
  });
});
