// @vitest-environment happy-dom
// Review a sketch before it's built (Trail, Labs; docs/design/trail.md). "Start a session about this" on one frame drawn as a
// screen arrives from Canvas as a review with the frame's parts (`screen`). Creative, its lab on, reads them only from Canvas
// and only for a review (`readWorkScreen`: unreadable parts left out, a bad screen is no screen, never a refusal), keeps them in
// the session's room under `sketch` (read strictly), and shows them in the session's header as "Sketched on the board", open
// the first time. Parts start cards about them, and since you last looked works the same. Lab off: nothing read or shown.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = { id: string; value: unknown };
const fx = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(), kv: new Map<string, unknown>(), settings: {} as Record<string, unknown>,
  params: null as null | ((p: unknown) => unknown), openView: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }),
      onScope: () => () => {},
      room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*"),
    },
    onViewParams: (fn: (p: unknown) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    activeInterval: () => () => {},
    get settings() { return fx.settings; }, on: () => () => {},
    request: async () => [{ id: "dev.mini.canvas", enabled: true }],
    kv: { get: async (k: string) => fx.kv.get(k), set: async (k: string, v: unknown) => { fx.kv.set(k, v); } },
    ui: { setTitle: () => {}, openView: (o: unknown) => fx.openView(o) },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
  }),
}));
import { App } from "../src/App";
import { Session } from "../src/Session";
import { PEEK_LABEL, peekChosen, peekView, ScreenPeek, SKETCH_PEEK_LABEL } from "../src/ScreenPeek";
import { arrivalSketch, keepSketch, keptSketch, sketchEntry } from "../src/sketchSession";
import { markLooked } from "../src/peekSince";
import { writeAboutLabel } from "../src/aboutPart";
import { isSketchEntry, itemProblem, SKETCH_ID, validItem, type ScreenWords } from "../src/model";
import { mini } from "@mini/sdk";

const by = { id: "me", name: "Rico" };
const SCREEN: ScreenWords = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add" }];
const sketchRow = (o: Record<string, unknown> = {}): Row => ({ id: SKETCH_ID, value: { t: "sketch", from: "canvas", title: "Tally idea", screen: SCREEN, at: 1, ...o } });
const arrival = (o: Record<string, unknown> = {}) => ({
  handoff: { v: 1, id: "abc12345def", at: Date.now(), from: "canvas", title: "Tally idea", kind: "review", cards: [], screen: SCREEN, back: { go: "f1:2" }, ...o },
});

function fakeRoom(initial: Row[]) {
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

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.rooms.clear(); fx.kv.clear(); fx.openView.mockReset(); fx.settings = { labsTrail: true };
  localStorage.clear();
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu], .mini-dialog, .slide-out")) n.remove();
});
const flush = async () => { await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); }); };
const toggle = () => root.querySelector<HTMLButtonElement>("button.screen-peek-toggle");
const parts = () => [...root.querySelectorAll<HTMLElement>(".screen-peek-part")].map((p) => p.querySelector(".screen-peek-words")?.textContent);

describe("what Creative reads of a sketch from Canvas", () => {
  it("only from Canvas, only for a review, unreadable parts left out; a bad screen is no screen", () => {
    expect(arrivalSketch(arrival())).toEqual(SCREEN);
    expect(arrivalSketch(arrival({ from: "builder" }))).toBeNull();
    expect(arrivalSketch(arrival({ kind: "brainstorm" }))).toBeNull();
    expect(arrivalSketch(arrival({ screen: undefined }))).toBeNull();
    expect(arrivalSketch(arrival({ screen: "Tally" }))).toBeNull();
    expect(arrivalSketch(arrival({ screen: [{ k: "button", t: "Go", by: "Asha" }, { k: "image", t: "Logo" }] }))).toBeNull();
    expect(arrivalSketch(arrival({ screen: [{ k: "button", t: "Go", by: "Asha" }, { k: "field", t: " Name\nhere " }] }))).toEqual([{ k: "field", t: "Name here" }]);
    expect(arrivalSketch({ go: "f1:2" })).toBeNull();
  });

  it("keeps it strictly under its own id: exactly its keys, from Canvas, words on one line, never a person", () => {
    const ok = sketchRow().value;
    expect(isSketchEntry(ok)).toBe(true);
    expect(validItem(SKETCH_ID, ok)).toBeNull();
    expect(validItem("c1", ok)).not.toBeNull();
    expect(validItem(SKETCH_ID, { t: "card", text: "Hi", lane: "good", by, at: 1 })).not.toBeNull();
    for (const bad of [{ by }, { from: "builder" }, { title: "Two\nlines" }, { title: "" }, { screen: [] }, { screen: [{ k: "button", t: "Go", by: "Asha" }] }, { at: -1 }]) {
      expect(itemProblem(sketchRow(bad).value)).toBe("The sketch from the board cannot be read.");
    }
    const { at: _at, ...noTime } = ok as Record<string, unknown>;
    expect(isSketchEntry(noTime)).toBe(false);
    // Entries from before read as they did.
    expect(validItem("c1", { t: "card", text: "Hi", lane: "good", by, at: 1 })).toBeNull();
    expect(keptSketch([{ id: "c1", value: { t: "card", text: "Hi", lane: "good", by, at: 1 } }])).toBeNull();
    expect(sketchEntry("  Tally\nidea ", SCREEN, 5)).toEqual({ t: "sketch", from: "canvas", title: "Tally idea", screen: SCREEN, at: 5 });
  });

  it("is stored in the session's room and read back the same; writing it again replaces it", async () => {
    const room = fakeRoom([]);
    fx.rooms.set("s.c1abc", room);
    expect(await keepSketch(mini.collab, "c1abc", "Tally idea", SCREEN, 7)).toBe(true);
    expect(room.update).toHaveBeenCalledWith(SKETCH_ID, { t: "sketch", from: "canvas", title: "Tally idea", screen: SCREEN, at: 7 });
    expect(room.close).toHaveBeenCalled();
    expect(keptSketch(room.entries())?.screen).toEqual(SCREEN);
    const later: ScreenWords = [{ k: "heading", t: "Tally" }, { k: "button", t: "Save" }];
    await keepSketch(mini.collab, "c1abc", "Tally idea", later, 8);
    expect(room.entries().filter((e) => e.id === SKETCH_ID)).toHaveLength(1);
    expect(keptSketch(room.entries())?.screen).toEqual(later);
    // A view-only session simply starts without one.
    const viewOnly = { ...fakeRoom([]), readOnly: true };
    fx.rooms.set("s.c2abc", viewOnly);
    expect(await keepSketch(mini.collab, "c2abc", "Tally idea", SCREEN)).toBe(false);
    expect(viewOnly.update).not.toHaveBeenCalled();
  });

  it("the app's screen comes first in a review that has both", () => {
    const app = { id: "o:builder", value: { t: "outline", app: "builder", outline: { title: "Tally app", groups: [] }, at: 1, screen: [{ k: "button", t: "Go" }] } };
    // The review follows the sketch into the app (reviewFollows.test.tsx): the sketch stays one press away.
    expect(peekView([sketchRow(), app], "review")).toEqual({ from: "builder", name: "Tally app", screen: [{ k: "button", t: "Go" }], sketch: { name: "Tally idea", screen: SCREEN } });
    expect(peekView([sketchRow()], "review")).toEqual({ from: "canvas", name: "Tally idea", screen: SCREEN });
    expect(peekView([sketchRow()], "brainstorm")?.from).toBe("canvas");
    expect(peekView([app], "brainstorm")).toBeNull();
  });
});

describe("the sketch in the session's header", () => {
  const show = async (entries: Row[], o: { kind?: "review" | "brainstorm"; session?: string } = {}) => {
    await act(() => { render(<ScreenPeek session={o.session ?? "s1"} kind={o.kind ?? "review"} entries={entries} />, root); });
  };

  it("says where it came from in plain words and is open the first time; closing it is remembered", async () => {
    await show([sketchRow()]);
    expect(toggle()?.textContent).toBe(SKETCH_PEEK_LABEL);
    expect(SKETCH_PEEK_LABEL).toBe("Sketched on the board");
    expect(toggle()?.getAttribute("title")).toBe("A sketch of Tally idea as drawn on the board");
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelector(".screen-peek-card")?.getAttribute("aria-label")).toBe("Sketch of Tally idea");
    expect(root.querySelector(".screen-peek-app")?.textContent).toBe("Tally idea");
    expect(parts()).toEqual(["Tally", "Name", "Add"]);
    await act(() => { toggle()?.click(); });
    expect(root.querySelector(".screen-peek-card")).toBeNull();
    expect(peekChosen("s1")).toBe(false);
    await act(() => render(null, root));
    await show([sketchRow()]);
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
  });

  it("shows in whatever kind the person chose to start; the app's screen still waits to be opened", async () => {
    await show([sketchRow()], { kind: "brainstorm" });
    expect(toggle()?.textContent).toBe(SKETCH_PEEK_LABEL);
    const app = { id: "o:builder", value: { t: "outline", app: "builder", outline: { title: "Tally", groups: [] }, at: 1, screen: SCREEN } };
    await show([app], { session: "s2" });
    expect(toggle()?.textContent).toBe(PEEK_LABEL);
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
  });

  it("marks what changed since this person last looked, the same way", async () => {
    markLooked("s1", SCREEN);
    await show([sketchRow({ screen: [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Save" }, { k: "field", t: "Date" }] })]);
    expect(parts()).toEqual(["Tally", "Name", "Save", "Date"]);
    expect(root.querySelectorAll(".screen-peek-new")).toHaveLength(1);
    expect(root.querySelector(".screen-peek-was")?.textContent).toBe("Add");
    await act(() => { toggle()?.click(); });
    expect(toggle()?.textContent).toContain("2 changes since you looked");
  });

  it("nothing with the lab off, and nothing for a session without a sketch", async () => {
    fx.settings = {};
    await show([sketchRow()]);
    expect(root.innerHTML).toBe("");
    fx.settings = { labsTrail: true };
    await show([{ id: "c1", value: { t: "card", text: "Hi", lane: "good", by, at: 1 } }]);
    expect(root.innerHTML).toBe("");
    await show([sketchRow({ title: "Two\nlines" })]);
    expect(root.innerHTML).toBe("");
  });
});

describe("a session started from a sketch", () => {
  const mount = async () => {
    const sessions = fakeRoom([]);
    const session = fakeRoom([]);
    fx.rooms.set("sessions", sessions);
    fx.rooms.set("*", session);
    await act(async () => { render(<App />, root); });
    await flush();
    return { sessions, session };
  };
  const send = async (p: unknown) => { await act(async () => { await fx.params?.(p); }); await flush(); };
  const dialog = () => document.body.querySelector<HTMLElement>(".creative-offer");
  const start = async () => {
    const b = [...(dialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((x) => x.textContent?.trim() === "Start session");
    await act(async () => { b?.click(); });
    await flush();
  };

  it("offers a review with no cards, keeps the sketch, and shows it open in the session", async () => {
    const { sessions, session } = await mount();
    await send(arrival());
    expect(dialog()?.querySelector('[aria-selected="true"]')?.textContent).toBe("Review");
    expect(dialog()?.querySelector(".offer-count")?.textContent).toBe("The session starts with no cards. Creative tries to add the sketch from Canvas separately.");
    expect(session.update).not.toHaveBeenCalled();
    await start();
    expect(sessions.update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ kind: "review" }));
    const kept = session.update.mock.calls.find((c) => c[0] === SKETCH_ID)?.[1];
    expect(kept).toEqual({ t: "sketch", from: "canvas", title: "Tally idea", screen: SCREEN, at: expect.any(Number) });
    // No cards were added: the sketch already shows the parts.
    expect(session.update.mock.calls.filter((c) => (c[1] as { t?: string }).t === "card")).toHaveLength(0);
    await flush();
    expect(toggle()?.textContent).toBe(SKETCH_PEEK_LABEL);
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
    expect(parts()).toEqual(["Tally", "Name", "Add"]);
    // Only the board's words: nothing about who drew it.
    expect(JSON.stringify(kept)).not.toContain("Rico");
  });

  it("keeps the key the sketch came with, and notes on this device which session it started (reviewFollows.test.tsx)", async () => {
    const { session } = await mount();
    await send(arrival({ sketchKey: "a1b2c3d4e5f6g7h8" }));
    await start();
    const kept = session.update.mock.calls.find((c) => c[0] === SKETCH_ID)?.[1];
    expect(kept).toMatchObject({ t: "sketch", sketchKey: "a1b2c3d4e5f6g7h8" });
    expect(fx.kv.get("mini.creative.sketchreviews.v1")).toEqual({ v: 1, reviews: [{ sketchKey: "a1b2c3d4e5f6g7h8", session: expect.any(String), at: expect.any(Number) }] });
  });

  it("with the lab off, the sketch is neither read nor kept", async () => {
    fx.settings = {};
    const { session } = await mount();
    await send(arrival({ sketchKey: "a1b2c3d4e5f6g7h8" }));
    expect(dialog()?.textContent).toContain("The session starts with no cards.");
    await start();
    expect(session.update.mock.calls.some((c) => c[0] === SKETCH_ID)).toBe(false);
    expect(toggle()).toBeNull();
    expect(fx.kv.has("mini.creative.sketchreviews.v1")).toBe(false);
  });

  it("a bad screen is no screen: the session is still offered and starts without a sketch", async () => {
    const { session } = await mount();
    await send(arrival({ screen: [{ k: "button", t: "Go", by: "Asha" }] }));
    expect(dialog()).not.toBeNull();
    expect(dialog()?.textContent).toContain("The session starts with no cards.");
    await start();
    expect(session.update.mock.calls.some((c) => c[0] === SKETCH_ID)).toBe(false);
    expect(toggle()).toBeNull();
  });
});

describe("a card about a part of the sketch", () => {
  it("press a part: the card starts in To change with the part, and keeps it when posted", async () => {
    const room = fakeRoom([sketchRow()]);
    fx.rooms.set("*", room);
    await act(async () => { render(<Session opening={{ session: "x1", title: "Tally idea", kind: "review" }} onBack={() => {}} />, root); });
    await flush();
    const add = root.querySelector<HTMLButtonElement>(`.screen-peek button[aria-label="${writeAboutLabel({ k: "button", t: "Add" })}"]`);
    expect(add).not.toBeNull();
    await act(() => { add?.click(); });
    const lane = root.querySelector<HTMLElement>('section.lane[aria-label="To change"]');
    expect(lane?.querySelector(".about-chip.draft")?.textContent).toBe("About: Button “Add”");
    const input = lane?.querySelector<HTMLTextAreaElement>(".lane-add textarea");
    if (!input) throw new Error("no field");
    expect(document.activeElement).toBe(input);
    await act(() => { input.value = "Call it Add item"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    const card = room.update.mock.calls.find((c) => (c[1] as { t?: string }).t === "card")?.[1];
    expect(card).toMatchObject({ t: "card", text: "Call it Add item", lane: "change", about: { k: "button", t: "Add" } });
  });
});
