// @vitest-environment happy-dom
// Where this session is (Trail, Labs; src/SessionWhereChip.tsx): in a session this device knows connects somewhere, the session's
// own chip at the end of its Trail path opens one small panel with a row per place (the board, the Builder app, the frame a talk
// is about), each with Open. The focus moves in and comes back to the chip; Escape closes it. With nothing known, or the lab off,
// the chip stays plain words.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setOverlayHold, setOverlayReady } from "@mini/kit";
import type { LinkStatus } from "@mini/sdk";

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
/** Leave as one motion: a row's way back also says where it came from, Creative and the session's title, in words. */
const FROM = { app: "creative", place: "Spring launch" };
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
const key = (k: string, target: EventTarget = document.activeElement ?? document.body) =>
  act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

/** Open the session `s-kept` with this path kept on this device and these entries in its room. */
async function openSession(o: { trail?: unknown[]; entries?: { id: string; value: unknown }[]; kv?: Record<string, unknown>; listed?: Record<string, unknown>; times?: { starts: number; ends: number } } = {}) {
  if (o.trail) fx.kv.set(TRAIL_BOOK_KEY, [{ key: SESSION, trail: o.trail }]);
  for (const [k, v] of Object.entries(o.kv ?? {})) fx.kv.set(k, v);
  fx.rooms.set("sessions", fakeRoom(o.listed ? [{ id: SESSION, value: { title: "Spring launch", kind: "review", by, at: 1, ...o.listed } }] : []));
  fx.rooms.set("*", fakeRoom(o.entries ?? []));
  await act(async () => { render(<App />, root); });
  await flush();
  await act(async () => { await fx.params?.({ session: SESSION, title: "Spring launch", kind: "review", ...o.times }); });
  await flush();
}
const header = () => root.querySelector("header.bar");
const chip = () => header()?.querySelector<HTMLButtonElement>("nav.mini-trail li:last-child button.mini-trail-chip") ?? null;
const panel = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Where Spring launch is"]');
const rows = () => [...document.querySelectorAll<HTMLElement>(".mini-trail-where-row")].map((r) => [r.dataset.place, r.querySelector(".mini-trail-where-name")?.textContent, r.querySelector(".mini-trail-where-state")?.textContent, r.querySelector("button")?.textContent ?? null]);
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
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.builder", view: "main", params: { project: "p1", from: FROM } });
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
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.canvas", view: "main", params: { go: "f1:2", from: FROM } });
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

/** A link whose Canvas answers `boards` with `answer` (or is older and does not list `boards`). Every other link is down. */
function fakeCanvas(canvas: "older" | ((args: unknown) => unknown)) {
  const calls: [string, unknown][] = [];
  fx.link = {
    consume: (id: string) => {
      const there = id === "work.feedback.canvas";
      let status: LinkStatus = { link: id, state: "down", reason: "no_provider" };
      const subs = new Set<(s: LinkStatus) => void>();
      setTimeout(() => {
        if (there) status = { link: id, state: "up", peer: { appId: "dev.mini.canvas", version: canvas === "older" ? "1.5.0" : "1.7.0", features: canvas === "older" ? ["made"] : ["made", "boards"] } };
        for (const f of subs) f(status);
      }, 0);
      return {
        get status() { return status; },
        on: (ev: string, fn: (s: LinkStatus) => void) => { if (ev === "status") subs.add(fn); return () => { subs.delete(fn); }; },
        call: async (name: string, args: unknown) => { calls.push([name, args]); return typeof canvas === "function" ? canvas(args) : null; },
        close: () => {},
      };
    },
    provide: () => ({ publish() {}, signal() {}, close() {} }),
  };
  return calls;
}
const settle = async () => { for (let i = 0; i < 4; i++) { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); await flush(); } };

describe("The board knows the session", () => {
  const OLDER = { name: "Design team", older: true, back: { go: "f:3" } };
  const COPY = { name: "Copy of the board", older: false, back: { go: "f:7", board: "canvas.copy.abc" } };

  it("a board Canvas says shows the session makes the chip a button on its own; its row opens it, an older one offers Update", async () => {
    const calls = fakeCanvas(() => ({ ok: true, boards: [OLDER, COPY] }));
    await openSession();
    await settle();
    expect(calls).toEqual([["boards", { session: SESSION }]]);
    expect(chip()?.getAttribute("aria-label")).toBe("Where Spring launch is");
    await press(chip());
    await settle();
    expect(rows()).toEqual([
      ["board", "Design team", "Older version on the board", "Update"],
      ["board", "Copy of the board", "Shows this session", "Open"],
    ]);
    // Update is the first thing the keyboard reaches, named in words, its title saying what it does.
    const update = document.activeElement as HTMLButtonElement;
    expect(update.getAttribute("aria-label")).toBe("Update Design team in Canvas");
    expect(update.title).toBe("Opens Design team in Canvas, ready to bring in the session's new cards");
    // Asked again when the panel opened, so what it says is current.
    expect(calls).toHaveLength(2);
    await press(document.querySelector<HTMLButtonElement>('[aria-label="Open copy of the board in Canvas"]'));
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.canvas", view: "main", params: { go: "f:7", board: "canvas.copy.abc", from: FROM } });
  });

  it("Update opens the board as Open does, with Canvas's hint and nothing else, and closes the panel", async () => {
    fakeCanvas(() => ({ ok: true, boards: [OLDER, COPY] }));
    await openSession();
    await settle();
    await press(chip());
    await settle();
    await press(document.querySelector<HTMLButtonElement>('[aria-label="Update Design team in Canvas"]'));
    await frame();
    expect(fx.openView).toHaveBeenCalledTimes(1);
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.canvas", view: "main", params: { go: "f:3", inStep: { v: 1, session: SESSION }, from: FROM } });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(chip());
  });

  it("the board the session came from is one row, its state saying both", async () => {
    fakeCanvas(() => ({ ok: true, boards: [OLDER] }));
    await openSession({ trail: [BOARD, APP], entries: [OUTLINE] });
    await settle();
    await press(chip());
    await settle();
    expect(rows()).toEqual([
      ["board", "Launch board", "The work was here before · Older version on the board", "Update"],
      ["app", "Tally", "Reviewing this app", "Open"],
    ]);
  });

  it("a way back Creative would not open is left out, and an answer for an earlier ask is dropped", async () => {
    let n = 0;
    let release: (v: unknown) => void = () => {};
    fakeCanvas(() => (++n === 1 ? new Promise((r) => { release = r; }) : { ok: true, boards: [COPY, { name: "Elsewhere", back: { go: "../x" } }] }));
    await openSession({ trail: [BOARD] });
    await settle();
    await press(chip());
    await settle();
    // The first answer arrives late: it is dropped.
    release({ ok: true, boards: [OLDER] });
    await settle();
    expect(rows()).toEqual([
      ["board", "Launch board", "This session started here", "Open"],
      ["board", "Copy of the board", "Shows this session", "Open"],
    ]);
  });

  it("no answer the next time: a board Canvas named before keeps its row and Open, and says it is not confirmed", async () => {
    let answer: unknown = { ok: true, boards: [OLDER, COPY] };
    fakeCanvas(() => answer);
    await openSession({ trail: [BOARD] });
    await settle();
    await press(chip());
    await settle();
    // The shared board is the board the session came from: one row, saying both.
    expect(rows()).toEqual([
      ["board", "Launch board", "This session started here · Older version on the board", "Update"],
      ["board", "Copy of the board", "Shows this session", "Open"],
    ]);
    await press(chip());
    // Canvas can no longer tell (its lab off, the board gone from here): no answer.
    answer = { ok: false };
    await press(chip());
    await settle();
    expect(rows()).toEqual([
      ["board", "Launch board", "This session started here · Canvas board not confirmed", "Open"],
      ["board", "Copy of the board", "Canvas board not confirmed", "Open"],
    ]);
    await press(document.querySelector<HTMLButtonElement>('[aria-label="Open Launch board in Canvas"]'));
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.canvas", view: "main", params: { go: "f1:2", from: FROM } });
    // Canvas answers again: its words are back.
    answer = { ok: true, boards: [COPY] };
    await press(chip());
    await settle();
    expect(rows()).toEqual([
      ["board", "Launch board", "This session started here", "Open"],
      ["board", "Copy of the board", "Shows this session", "Open"],
    ]);
  });

  it("an older Canvas: today's panel, and nothing is called", async () => {
    const calls = fakeCanvas("older");
    await openSession();
    await settle();
    expect(header()?.querySelector("nav.mini-trail")).toBeNull();
    expect(calls).toEqual([]);
    await act(async () => render(null, root));
    await openSession({ trail: [BOARD] });
    await settle();
    await press(chip());
    expect(rows()).toEqual([["board", "Launch board", "This session started here", "Open"]]);
    expect(calls).toEqual([]);
  });

  it("with the lab off, Canvas is not asked", async () => {
    fx.settings = {};
    const calls = fakeCanvas(() => ({ ok: true, boards: [OLDER] }));
    await openSession();
    await settle();
    expect(calls).toEqual([]);
    expect(chip()).toBeNull();
  });
});

/** A link whose Canvas lists `features` and answers each call by its name. Every other link is down. */
function fakeCanvasCalls(answer: (name: string, args: unknown) => unknown, features = ["made", "boards", "talk-key", "talk-board"]) {
  const calls: [string, unknown][] = [];
  fx.link = {
    consume: (id: string) => {
      const there = id === "work.feedback.canvas";
      let status: LinkStatus = { link: id, state: "down", reason: "no_provider" };
      const subs = new Set<(s: LinkStatus) => void>();
      setTimeout(() => {
        if (there) status = { link: id, state: "up", peer: { appId: "dev.mini.canvas", version: features.includes("talk-board") ? "1.9.0" : "1.8.0", features } };
        for (const f of subs) f(status);
      }, 0);
      return {
        get status() { return status; },
        on: (ev: string, fn: (s: LinkStatus) => void) => { if (ev === "status") subs.add(fn); return () => { subs.delete(fn); }; },
        call: async (name: string, args: unknown) => { calls.push([name, args]); return answer(name, args); },
        close: () => {},
      };
    },
    provide: () => ({ publish() {}, signal() {}, close() {} }),
  };
  return calls;
}

describe("The talk finds its board everywhere", () => {
  const KEY = "ABCDEFGH12345678";
  const DESIGN = { name: "Design team", back: { go: "f:9" } };
  const noBoards = (name: string) => (name === "boards" ? { ok: true, boards: [] } : undefined);

  it("another device: the listing's key asks Canvas which board holds the frame, and the talk row opens it there", async () => {
    const calls = fakeCanvasCalls((name) => noBoards(name) ?? (name === "talk-board" ? { ok: true, board: DESIGN } : null));
    // No path and no talk record on this device: only the list of sessions knows it is a talk.
    await openSession({ listed: { talk: KEY } });
    await settle();
    expect(calls).toContainEqual(["talk-board", { key: KEY }]);
    expect(chip()?.getAttribute("aria-label")).toBe("Where Spring launch is");
    await press(chip());
    await settle();
    expect(rows()).toEqual([["talk", "Design team", "The frame this talk is about", "Open"]]);
    // Asked once when the session opened and once when the panel opened; never otherwise.
    expect(calls.filter(([n]) => n === "talk-board")).toHaveLength(2);
    const open = document.activeElement as HTMLButtonElement;
    expect(open.getAttribute("aria-label")).toBe("Open the frame this talk is about, on Design team in Canvas");
    await press(open);
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.canvas", view: "main", params: { go: "f:9", from: FROM } });
    // Words only: the key alone went to Canvas, and nobody's name shows.
    expect(calls.filter(([n]) => n === "talk-board").every(([, a]) => JSON.stringify(a) === JSON.stringify({ key: KEY }))).toBe(true);
  });

  it("no answer the next time: the board Canvas named keeps its row and Open, and says Canvas did not confirm it", async () => {
    let board: unknown = { ok: true, board: DESIGN };
    fakeCanvasCalls((name) => noBoards(name) ?? (name === "talk-board" ? board : null));
    await openSession({ listed: { talk: KEY } });
    await settle();
    board = { ok: false };
    await press(chip());
    await settle();
    expect(rows()).toEqual([["talk", "Design team", "Canvas board not confirmed", "Open"]]);
    await press(document.querySelector<HTMLButtonElement>(".session-where-act"));
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.canvas", view: "main", params: { go: "f:9", from: FROM } });
  });

  it("Canvas never answered, or says no board here holds it: no row, and the chip stays plain words", async () => {
    fakeCanvasCalls((name) => noBoards(name) ?? (name === "talk-board" ? { ok: false } : null));
    await openSession({ listed: { talk: KEY } });
    await settle();
    expect(chip()).toBeNull();
    await act(async () => render(null, root));
    fakeCanvasCalls((name) => noBoards(name) ?? (name === "talk-board" ? { ok: true } : null));
    await openSession({ listed: { talk: KEY } });
    await settle();
    expect(chip()).toBeNull();
  });

  it("a way back Creative would not open is no answer, and an answer for an earlier ask is dropped", async () => {
    let n = 0;
    let release: (v: unknown) => void = () => {};
    fakeCanvasCalls((name) => noBoards(name) ?? (name !== "talk-board" ? null : ++n === 1 ? { ok: true, board: DESIGN } : n === 2 ? new Promise((r) => { release = r; }) : { ok: true, board: { name: "Elsewhere", back: { go: "../x" } } }));
    await openSession({ listed: { talk: KEY } });
    await settle();
    // The second ask (the panel opening) is slow; a third (opening it again) answers with a way back Creative would not open.
    await press(chip());
    await press(chip());
    await press(chip());
    await settle();
    release({ ok: true, board: { name: "Late board", back: { go: "f:1" } } });
    await settle();
    expect(rows()).toEqual([["talk", "Design team", "Canvas board not confirmed", "Open"]]);
  });

  it("where this device's path knows the board, Canvas is not asked: the path's board is the talk row", async () => {
    const calls = fakeCanvasCalls((name) => noBoards(name) ?? (name === "talk-board" ? { ok: true, board: DESIGN } : null));
    await openSession({ trail: [BOARD], listed: { talk: KEY } });
    await settle();
    await press(chip());
    await settle();
    expect(calls.some(([n]) => n === "talk-board")).toBe(false);
    expect(rows()).toEqual([["talk", "Launch board", "The frame this talk is about", "Open"]]);
  });

  it("a session that is not a talk, an older Canvas, or the lab off: nothing is asked", async () => {
    const plain = fakeCanvasCalls((name) => noBoards(name) ?? { ok: true, board: DESIGN });
    await openSession();
    await settle();
    expect(plain.some(([n]) => n === "talk-board")).toBe(false);
    await act(async () => render(null, root));
    const older = fakeCanvasCalls((name) => noBoards(name) ?? { ok: true, board: DESIGN }, ["made", "boards", "talk-key"]);
    await openSession({ listed: { talk: KEY } });
    await settle();
    expect(older.some(([n]) => n === "talk-board")).toBe(false);
    expect(chip()).toBeNull();
    await act(async () => render(null, root));
    fx.settings = {};
    const off = fakeCanvasCalls(() => ({ ok: true, board: DESIGN }));
    await openSession({ listed: { talk: KEY } });
    await settle();
    expect(off).toEqual([]);
    expect(chip()).toBeNull();
  });
});

describe("Every device knows where the app came from", () => {
  const REVIEWED = { review: "abcdefgh12345678" };
  const RECORD = { [SKETCH_REVIEWS_KEY]: { v: 1, reviews: [{ sketchKey: "abcdefgh12345678", session: SESSION, at: 1, made: { project: "p8", name: "Old name", at: 1 } }] } };

  it("a third device, with no path and no record: the listing's app makes the chip a button, named by the session's room", async () => {
    await openSession({ listed: { ...REVIEWED, made: { project: "p9" } }, entries: [OUTLINE] });
    expect(chip()?.getAttribute("aria-label")).toBe("Where Spring launch is");
    await press(chip());
    expect(rows()).toEqual([["app", "Tally", "Made from the reviewed sketch", "Open"]]);
    const open = document.activeElement as HTMLButtonElement;
    expect(open.getAttribute("aria-label")).toBe("Open Tally in Builder");
    await press(open);
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.builder", view: "main", params: { project: "p9", from: FROM } });
  });

  it("the listing's app wins over this device's record, so every device shows the same app", async () => {
    await openSession({ listed: { ...REVIEWED, made: { project: "p9" } }, kv: RECORD });
    await press(chip());
    // No name in the room or in a record for this app: the default name, lower-case in the sentence read out.
    expect(rows()).toEqual([["app", "The app", "Made from the reviewed sketch", "Open"]]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Open the app in Builder");
    await press(document.activeElement as HTMLButtonElement);
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.builder", view: "main", params: { project: "p9", from: FROM } });
  });

  it("an older listing, or one whose app cannot be read: this device's record, exactly as before; with none, no button", async () => {
    await openSession({ listed: { ...REVIEWED, made: { project: "p9", name: "Tally" } }, kv: RECORD });
    await press(chip());
    expect(rows()).toEqual([["app", "Old name", "Made from the reviewed sketch", "Open"]]);
    await act(async () => render(null, root));
    fx.kv.clear();
    await openSession({ listed: { ...REVIEWED, made: { project: "p9", by } } });
    expect(chip()).toBeNull();
  });

  it("a listing written again when Schedule opens the session keeps its app, beside its keys", async () => {
    await openSession({ listed: { ...REVIEWED, made: { project: "p9" }, title: "Older title" }, times: { starts: 10, ends: 20 } });
    const list = fx.rooms.get("sessions") as ReturnType<typeof fakeRoom>;
    expect(list.update).toHaveBeenCalledWith(SESSION, expect.objectContaining({ title: "Spring launch", review: "abcdefgh12345678", made: { project: "p9" } }), { base: expect.objectContaining({ title: "Older title" }) });
  });

  it("with the lab off, the listing's app is not read", async () => {
    fx.settings = {};
    await openSession({ listed: { ...REVIEWED, made: { project: "p9" } }, entries: [OUTLINE] });
    expect(chip()).toBeNull();
  });
});
