// @vitest-environment happy-dom
// Where this app is (Trail, Labs; ui/WhereItIs.tsx): the app's own chip at the end of the Trail path opens one small panel with a
// row per place (the board, the review session, the sketch), each with exactly one action. It opens from the chip, the focus
// moves in and comes back to the chip, Escape and a press outside close it, Update brings up to date only its own place, and
// with the lab off or no place known the chip stays plain words.
import { h, render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyFrameHidden, setOverlayHold, setOverlayReady, Trail } from "@mini/kit";
import { AroundThisApp } from "../src/ui/AroundThisApp";
import { useWhereItIs, type UseWhereItIs } from "../src/ui/WhereItIs";
import { wherePlaces, type NotesFrom, type WherePlace } from "../src/core/whereItIs";
import type { SketchRecord } from "../src/core/arrivedSketch";
import { useTalkHere, type TalkSource } from "../src/ui/talkHome";
import { useReviewLive, type ReviewLiveSource } from "../src/ui/reviewHome";
import type { WorkTalk, WorkTalkKey, WorkTalkLive } from "@mini/sdk";
import type { HomeNote } from "../src/core/feedback";

const PLACES: WherePlace[] = [
  { kind: "board", app: "canvas", name: "Launch board", state: "Sent an older version · 3 notes", action: "update", back: { app: "canvas", params: { go: "f1:3" } }, notes: 3, waiting: 0 },
  { kind: "session", app: "creative", name: "Spring launch review", state: "Sent this version · 1 question waiting", action: "open", back: { app: "creative", params: { session: "s1", title: "Spring launch review", kind: "review" } }, notes: 0, waiting: 1 },
  { kind: "sketch", app: "canvas", name: "Tally sketch", state: "Sketched here", action: "open", back: { app: "canvas", params: { go: "f9:1" } }, notes: 0, waiting: 0 },
];

let root: HTMLElement;
let tick = 0;
// The window's popup manager is shared: a press that closed a panel swallows a click for a moment, so each test gets its own time.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_800_000_000_000 + ++tick * 5000);
  root = document.createElement("div");
  document.body.appendChild(root);
  document.documentElement.setAttribute("data-motion", "full");
});
afterEach(() => {
  vi.useRealTimers();
  act(() => { render(null, root); });
  root.remove();
  document.getElementById("mini-overlay-root")?.remove();
  document.documentElement.removeAttribute("data-motion");
  applyFrameHidden(false);
  setOverlayHold(null);
  setOverlayReady(null);
});

type Over = Partial<UseWhereItIs>;
function Harness(o: UseWhereItIs) {
  const where = useWhereItIs(o);
  return h("div", null,
    h(Trail, { stops: [{ app: "Canvas", title: "Launch board", onOpen: () => {} }], here: { app: "Builder", title: "Tally", ...(where.chip ? { open: where.chip } : {}) } }),
    where.sheet);
}
function draw(o: Over = {}) {
  const p: UseWhereItIs = { on: true, name: "Tally", places: PLACES, onUpdate: vi.fn(), onOpen: vi.fn(), ...o };
  act(() => { render(h(Harness, p), root); });
  return p;
}
const chip = () => root.querySelector<HTMLButtonElement>("li:last-child button.mini-trail-chip");
const panel = () => document.querySelector<HTMLElement>('[role="dialog"]');
const rows = () => [...document.querySelectorAll<HTMLElement>(".mini-trail-where-row")];
const flush = async () => { await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); }); };
const open = async () => { const c = chip(); c?.focus(); await act(async () => { c?.click(); }); await flush(); };
const key = (k: string, target: EventTarget = document.activeElement ?? document.body) =>
  act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

describe("Where this app is: the chip", () => {
  it("with the lab off, the app's chip stays plain words and nothing opens", () => {
    draw({ on: false });
    expect(chip()).toBeNull();
    expect(root.querySelector("li:last-child .mini-trail-chip")?.tagName).toBe("SPAN");
  });

  it("with no place known, the chip stays plain words: no button, no panel", () => {
    draw({ places: [] });
    expect(chip()).toBeNull();
    expect(panel()).toBeNull();
  });

  it("with a place, the chip is a button named for where the app is, and says whether its panel is open", async () => {
    draw();
    expect(chip()?.getAttribute("aria-label")).toBe("Where Tally is");
    expect(chip()?.getAttribute("aria-haspopup")).toBe("dialog");
    expect(chip()?.getAttribute("aria-expanded")).toBe("false");
    expect(chip()?.textContent).toBe("BuilderTally");
    await open();
    expect(chip()?.getAttribute("aria-expanded")).toBe("true");
  });
});

describe("Where this app is: the panel", () => {
  it("opens from the chip as a dialog named for the app, with the focus on the first row's action", async () => {
    draw();
    await open();
    expect(panel()?.getAttribute("aria-label")).toBe("Where Tally is");
    expect(panel()?.querySelector(".mini-trail-where-head")?.textContent).toBe("Where Tally is");
    expect(panel()?.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Update the board");
  });

  it("lists one row per place in order, each its name, its state and exactly one action", async () => {
    draw();
    await open();
    expect(rows().map((r) => r.getAttribute("data-place"))).toEqual(["board", "session", "sketch"]);
    expect(rows().map((r) => r.querySelector(".mini-trail-where-name")?.textContent)).toEqual(["Launch board", "Spring launch review", "Tally sketch"]);
    expect(rows().map((r) => r.querySelector(".mini-trail-where-state")?.textContent)).toEqual(["Sent an older version · 3 notes", "Sent this version · 1 question waiting", "Sketched here"]);
    for (const r of rows()) expect(r.querySelectorAll("button")).toHaveLength(1);
    expect(rows().map((r) => r.querySelector("button")?.textContent)).toEqual(["Update", "Open", "Open"]);
    expect(rows().map((r) => r.querySelector("button")?.getAttribute("aria-label"))).toEqual([
      "Update the board", "Open Spring launch review in Creative", "Open Tally sketch in Canvas",
    ]);
    // The app marks are pictures: the words say where.
    for (const r of rows()) expect(r.querySelector(".mini-trail-where-mark")?.getAttribute("aria-hidden")).toBe("true");
    // The panel adds no second primary action anywhere.
    expect(panel()?.querySelectorAll(".btn.primary")).toHaveLength(0);
  });

  it("a row with no way back and nothing to update shows no button at all", async () => {
    draw({ places: [{ kind: "board", app: "canvas", name: "The board", state: "Sent this version", action: null, notes: 0, waiting: 0 }] });
    await open();
    expect(rows()[0]?.querySelectorAll("button")).toHaveLength(0);
    // The focus still moves into the panel.
    expect(panel()?.contains(document.activeElement)).toBe(true);
  });

  it("Update brings up to date only that row's place, and the panel stays with the focus on the row", async () => {
    const [board, session0] = PLACES;
    if (!board || !session0) throw new Error("expected the places");
    const p = draw({ places: [board, { ...session0, action: "update" }] });
    await open();
    const session = rows()[1]?.querySelector<HTMLButtonElement>("button");
    session?.focus();
    await act(async () => { session?.click(); });
    expect(p.onUpdate).toHaveBeenCalledTimes(1);
    expect(p.onUpdate).toHaveBeenCalledWith("creative");
    expect(p.onOpen).not.toHaveBeenCalled();
    expect(panel()).not.toBeNull();
    expect(document.activeElement).toBe(session);
  });

  it("while an Update is on its way, the button says so and a second press does nothing", async () => {
    const p = draw({ busy: true });
    await open();
    const update = rows()[0]?.querySelector<HTMLButtonElement>("button");
    expect(update?.getAttribute("aria-disabled")).toBe("true");
    await act(async () => { update?.click(); });
    expect(p.onUpdate).not.toHaveBeenCalled();
  });

  it("Open opens the place by its way back, closes the panel and gives the chip the focus back", async () => {
    const p = draw();
    await open();
    await act(async () => { rows()[2]?.querySelector<HTMLButtonElement>("button")?.click(); });
    await flush();
    expect(p.onOpen).toHaveBeenCalledWith({ app: "canvas", params: { go: "f9:1" } });
    expect(p.onUpdate).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(chip());
    expect(chip()?.getAttribute("aria-expanded")).toBe("false");
  });

  it("Escape closes it and the focus goes back to the chip", async () => {
    draw();
    await open();
    expect(panel()).not.toBeNull();
    key("Escape");
    await flush();
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(chip());
  });

  it("a press outside closes it", async () => {
    draw();
    await open();
    const outside = document.querySelector<HTMLElement>(".mini-menu-backdrop") ?? document.body;
    act(() => { outside.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true })); });
    await flush();
    expect(panel()).toBeNull();
  });

  it("closes by itself when the places go (the lab turned off)", async () => {
    draw();
    await open();
    draw({ on: false });
    await flush();
    expect(panel()).toBeNull();
    expect(chip()).toBeNull();
  });
});

describe("Where this app is: motion", () => {
  it("the rows arrive a beat apart", async () => {
    draw();
    await open();
    expect(document.querySelector(".bd-where")?.hasAttribute("data-still")).toBe(false);
    expect(rows().map((r) => r.style.getPropertyValue("--trail-where-i"))).toEqual(["0", "1", "2"]);
  });

  it("with reduced motion, nothing moves", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    draw();
    await open();
    expect(document.querySelector(".bd-where")?.hasAttribute("data-still")).toBe(true);
  });

  it("in a hidden frame, nothing moves", async () => {
    applyFrameHidden(true);
    draw();
    await open();
    expect(document.querySelector(".bd-where")?.hasAttribute("data-still")).toBe(true);
  });
});

describe("Where this app is: one place updated while another is still behind", () => {
  it("the strip still says what the update did", () => {
    act(() => {
      render(h(AroundThisApp, {
        notes: [], onChange: vi.fn(), onDone: vi.fn(), onLater: vi.fn(),
        inStep: { behind: true, to: ["creative"], said: { text: "Board updated: 1 new.", ok: true, at: 1 }, busy: false, onUpdate: vi.fn() },
      }), root);
    });
    expect(root.querySelector(".bd-around-said")?.textContent).toBe("Board updated: 1 new.");
    // The other place still offers its Update.
    expect(root.querySelector(".bd-around-act")?.getAttribute("aria-label")).toBe("Update the review session");
  });
});

describe("Notes from one place: the row's count", () => {
  it("is a quiet link named for the place, not a second action; the focus still opens on the row's action", async () => {
    draw({ onNotes: vi.fn() });
    await open();
    const count = rows()[0]?.querySelector<HTMLButtonElement>("button.bd-where-notes");
    expect(count?.textContent).toBe("3 notes");
    expect(count?.getAttribute("aria-label")).toBe("3 notes from Launch board");
    expect(count?.className).toContain("mini-linkbtn-muted");
    expect(count?.classList.contains("bd-where-act")).toBe(false);
    expect(rows()[0]?.querySelector(".mini-trail-where-state")?.textContent).toBe("Sent an older version · 3 notes");
    // Still exactly one action per row.
    for (const r of rows()) expect(r.querySelectorAll(".bd-where-act")).toHaveLength(1);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Update the board");
    // A row with no notes has no count to press.
    expect(rows()[1]?.querySelector(".bd-where-notes")).toBeNull();
  });

  it("pressed, it asks for that place's notes and closes the panel", async () => {
    const p = draw({ onNotes: vi.fn() });
    await open();
    await act(async () => { rows()[0]?.querySelector<HTMLButtonElement>(".bd-where-notes")?.click(); });
    await flush();
    expect(p.onNotes).toHaveBeenCalledWith("board", "Launch board");
    expect(p.onUpdate).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
  });

  it("without a way to read them, the count stays plain words", async () => {
    draw();
    await open();
    expect(rows()[0]?.querySelector(".bd-where-notes")).toBeNull();
  });
});

describe("Notes from one place: the list", () => {
  const NOTES: HomeNote[] = [
    { key: "canvas:n1", from: "canvas", text: "Make it say Join free", at: 30, place: { title: "Launch board" } },
    { key: "creative:n9", from: "creative", text: "Sort the list by date", at: 20, place: { title: "Spring launch review" } },
    { key: "canvas:n2", from: "canvas", text: "Too many headings", at: 10, place: { title: "Launch board" } },
  ];
  // As App wires it: the row's count closes the panel and asks the strip for that place's notes.
  function Both() {
    const [from, setFrom] = useState<(NotesFrom & { at: number }) | null>(null);
    const where = useWhereItIs({ on: true, name: "Tally", places: PLACES, onUpdate: vi.fn(), onOpen: vi.fn(),
      onNotes: (kind, name) => setFrom((f) => ({ kind, name, at: (f?.at ?? 0) + 1 })) });
    return h("div", null,
      h(AroundThisApp, {
        path: h(Trail, { stops: [], here: { app: "Builder", title: "Tally", ...(where.chip ? { open: where.chip } : {}) } }),
        notes: NOTES, onChange: vi.fn(), onDone: vi.fn(), onLater: vi.fn(), notesFrom: from,
        inStep: { behind: false, to: [], said: null, busy: false, onUpdate: vi.fn() },
      }),
      where.sheet);
  }
  const items = () => [...root.querySelectorAll<HTMLElement>(".bd-feedback-item")].map((li) => li.getAttribute("data-note"));
  const line = () => root.querySelector<HTMLElement>(".bd-feedback-only");
  const read = () => root.querySelector<HTMLButtonElement>(".bd-around-act");
  const fromBoard = async () => {
    await open();
    await act(async () => { rows()[0]?.querySelector<HTMLButtonElement>(".bd-where-notes")?.click(); });
    await flush();
    await flush();
  };

  it("opened from a row's count, it shows only that place's notes under a line naming it, the focus on that line", async () => {
    act(() => { render(h(Both, null), root); });
    await fromBoard();
    expect(panel()).toBeNull();
    expect(items()).toEqual(["canvas:n1", "canvas:n2"]);
    expect(line()?.textContent).toBe("Notes from Launch board");
    expect(root.querySelector(".bd-feedback-list")?.getAttribute("aria-label")).toBe("Notes from Launch board");
    expect(document.activeElement).toBe(line());
    // The strip's own count still says all of them.
    expect(root.querySelector(".bd-around-count")?.textContent).toContain("3 notes");
  });

  it("Show all notes clears it: every note, no line", async () => {
    act(() => { render(h(Both, null), root); });
    await fromBoard();
    const all = root.querySelector<HTMLButtonElement>(".bd-feedback-all");
    expect(all?.textContent).toBe("Show all notes");
    expect(all?.className).toContain("mini-linkbtn-muted");
    await act(async () => { all?.click(); });
    await flush();
    expect(items()).toEqual(["canvas:n1", "creative:n9", "canvas:n2"]);
    expect(line()).toBeNull();
    expect(root.querySelector(".bd-feedback-all")).toBeNull();
    expect(root.querySelector(".bd-feedback-list")?.getAttribute("aria-label")).toBe("Notes that came back");
  });

  it("the strip's own Read opens all the notes, and pressed while one place's show, shows them all", async () => {
    act(() => { render(h(Both, null), root); });
    await act(async () => { read()?.click(); });
    expect(items()).toEqual(["canvas:n1", "creative:n9", "canvas:n2"]);
    expect(line()).toBeNull();
    await act(async () => { read()?.click(); });
    expect(items()).toEqual([]);
    await fromBoard();
    expect(items()).toEqual(["canvas:n1", "canvas:n2"]);
    await act(async () => { read()?.click(); });
    expect(read()?.getAttribute("aria-expanded")).toBe("true");
    expect(items()).toEqual(["canvas:n1", "creative:n9", "canvas:n2"]);
    expect(line()).toBeNull();
  });

  it("is view state only: closed and opened again with Read, the list shows everything", async () => {
    act(() => { render(h(Both, null), root); });
    await fromBoard();
    key("Escape", line() ?? document.body);
    expect(items()).toEqual([]);
    await act(async () => { read()?.click(); });
    expect(items()).toEqual(["canvas:n1", "creative:n9", "canvas:n2"]);
  });
});

describe("Where this app is: a row's Update says what it did", () => {
  const said = (i: number) => rows()[i]?.querySelector<HTMLElement>(".mini-trail-where-said");
  const pending = () => {
    let done: (r: { state: "updated"; added: number; gone: number } | { state: "absent" }) => void = () => {};
    const promise = new Promise<{ state: "updated"; added: number; gone: number } | { state: "absent" }>((r) => { done = r; });
    return { promise, done: (r: Parameters<typeof done>[0]) => done(r) };
  };

  it("while it is on its way, the action says so and is disabled; a second press does nothing", async () => {
    const [board, session0] = PLACES;
    if (!board || !session0) throw new Error("expected the places");
    const wait = pending();
    const p = draw({ places: [board, { ...session0, action: "update" }], onUpdate: vi.fn(() => wait.promise) });
    await open();
    const update = rows()[0]?.querySelector<HTMLButtonElement>(".bd-where-act");
    await act(async () => { update?.click(); });
    expect(update?.textContent).toBe("Updating…");
    expect(update?.getAttribute("aria-label")).toBe("Updating the board");
    expect(update?.getAttribute("aria-disabled")).toBe("true");
    expect(update?.hasAttribute("data-busy")).toBe(true);
    // The other place's Update waits too, without saying it is updating.
    const other = rows()[1]?.querySelector<HTMLButtonElement>(".bd-where-act");
    expect(other?.getAttribute("aria-disabled")).toBe("true");
    expect(other?.textContent).toBe("Update");
    await act(async () => { update?.click(); other?.click(); });
    expect(p.onUpdate).toHaveBeenCalledTimes(1);
    await act(async () => { wait.done({ state: "updated", added: 1, gone: 0 }); await wait.promise; });
    expect(update?.textContent).toBe("Update");
    expect(update?.hasAttribute("aria-disabled")).toBe(false);
  });

  it("when it is done, the row says Updated in a polite live region and its state reads this version", async () => {
    const [board] = PLACES;
    if (!board) throw new Error("expected the board");
    const wait = pending();
    const o = draw({ places: [board], onUpdate: vi.fn(() => wait.promise) });
    await open();
    expect(said(0)?.getAttribute("role")).toBe("status");
    expect(said(0)?.textContent).toBe("");
    await act(async () => { rows()[0]?.querySelector<HTMLButtonElement>(".bd-where-act")?.click(); });
    await act(async () => { wait.done({ state: "updated", added: 2, gone: 0 }); await wait.promise; });
    expect(said(0)?.textContent).toBe("Updated");
    expect(said(0)?.getAttribute("data-ok")).toBe("true");
    // Builder's books now say the board shows this version: the row reads so, its action is Open, the words stay.
    draw({ ...o, places: [{ ...board, state: "Sent this version · 3 notes", action: "open" }] });
    await flush();
    expect(rows()[0]?.querySelector(".mini-trail-where-state")?.textContent).toBe("Sent this version · 3 notes");
    expect(rows()[0]?.querySelector(".bd-where-act")?.textContent).toBe("Open");
    expect(said(0)?.textContent).toBe("Updated");
    expect(panel()?.contains(document.activeElement)).toBe(true);
  });

  it("when the place gave no answer, the row says it is not confirmed and keeps its Update", async () => {
    const [board] = PLACES;
    if (!board) throw new Error("expected the board");
    draw({ places: [board], onUpdate: vi.fn(async () => ({ state: "absent" as const })) });
    await open();
    await act(async () => { rows()[0]?.querySelector<HTMLButtonElement>(".bd-where-act")?.click(); });
    await flush();
    expect(said(0)?.textContent).toBe("Canvas board not confirmed");
    expect(said(0)?.getAttribute("data-ok")).toBe("false");
    expect(rows()[0]?.querySelector(".bd-where-act")?.textContent).toBe("Update");
    expect(rows()[0]?.querySelector(".mini-trail-where-state")?.textContent).toBe("Sent an older version · 3 notes");
  });

  it("with reduced motion, the words simply appear", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    const [board] = PLACES;
    if (!board) throw new Error("expected the board");
    draw({ places: [board], onUpdate: vi.fn(async () => ({ state: "updated" as const, added: 0, gone: 0 })) });
    await open();
    await act(async () => { rows()[0]?.querySelector<HTMLButtonElement>(".bd-where-act")?.click(); });
    await flush();
    expect(said(0)?.textContent).toBe("Updated");
    expect(document.querySelector(".bd-where")?.hasAttribute("data-still")).toBe(true);
  });
});

describe("The talk in Where this app is", () => {
  const KEY = "a1b2c3d4e5f6g7h8";
  const TALK_BACK = { session: "c1abc", title: "Talk: Tally", kind: "review" };
  const SKETCH: SketchRecord = { project: "p1", at: 5, title: "Tally sketch", screen: [{ k: "button", t: "Add" }], back: { go: "f9:1" }, told: true };
  /** A feedback link whose answers the test sets, counting what it was asked and when it rested. */
  function link(k: WorkTalkKey = { state: "known", key: KEY }, t: WorkTalk = { state: "started", cards: 4, done: 1, back: TALK_BACK }) {
    const now = { k, t, asked: [] as unknown[], rested: 0, hold: null as null | Promise<void>, live: null as WorkTalkLive | null };
    const source = (): TalkSource => ({
      talkKey: async (p) => { now.asked.push(["talkKey", p]); if (now.hold) await now.hold; return now.k; },
      talk: async (key, o) => { now.asked.push(["talk", key, o]); return now.t; },
      // Live across apps: only a Creative that says `talk-live` has it (`now.live` set).
      ...(now.live ? { talkLive: async (key: string) => { now.asked.push(["talkLive", key]); return now.live ?? { state: "absent" as const }; } } : {}),
      rest: () => { now.rested++; },
    });
    return { now, source };
  }
  type TalkHarness = { on?: boolean; project?: string; sketch?: SketchRecord | null; source: () => TalkSource | null; onOpen?: UseWhereItIs["onOpen"] };
  function TalkApp(o: TalkHarness) {
    const project = o.project ?? "p1";
    const talk = useTalkHere(o.on ?? true, project, o.sketch === undefined ? SKETCH : o.sketch, o.source);
    const places = wherePlaces({ board: { sent: false, behind: false, answer: null }, session: { sent: false, behind: false, answer: null }, talk: talk.talk, sketch: o.sketch === undefined ? SKETCH : o.sketch, notes: [], questions: [] });
    const where = useWhereItIs({ on: o.on ?? true, name: "Tally", places, onUpdate: vi.fn(), onOpen: o.onOpen ?? vi.fn(), onShow: talk.ask, ...(talk.live ? { live: talk.live } : {}) });
    return h("div", null, h(Trail, { stops: [], here: { app: "Builder", title: "Tally", ...(where.chip ? { open: where.chip } : {}) } }), where.sheet);
  }
  const drawTalk = async (o: TalkHarness) => { await act(async () => { render(h(TalkApp, o), root); }); await flush(); };

  it("asks once when the app opens, then shows the talk between the review session and the sketch, with one Open", async () => {
    const l = link();
    const onOpen = vi.fn();
    await drawTalk({ source: l.source, onOpen });
    expect(l.now.asked).toEqual([["talkKey", "p1"], ["talk", KEY, { back: true }]]);
    expect(l.now.rested).toBe(1);
    await open();
    expect(rows().map((r) => r.getAttribute("data-place"))).toEqual(["talk", "sketch"]);
    const talk = rows()[0];
    expect(talk?.querySelector(".mini-trail-where-name")?.textContent).toBe("Talk about the differences");
    expect(talk?.querySelector(".mini-trail-where-state")?.textContent).toBe("1 of 4 cards done");
    expect(talk?.querySelectorAll("button")).toHaveLength(1);
    const button = talk?.querySelector<HTMLButtonElement>("button");
    expect(button?.textContent).toBe("Open");
    expect(button?.getAttribute("aria-label")).toBe("Open the talk about the differences in Creative");
    // Creative's mark beside it; the words say where.
    expect(talk?.querySelector(".mini-trail-where-mark")?.getAttribute("aria-hidden")).toBe("true");
    // Opening the panel asks again, so what it says is current.
    expect(l.now.asked).toHaveLength(4);
    await act(async () => { button?.click(); });
    await flush();
    expect(onOpen).toHaveBeenCalledWith({ app: "creative", params: TALK_BACK });
    expect(panel()).toBeNull();
  });

  it("an answer that comes after the panel opened adds the row in its place, and the focus stays in the panel", async () => {
    const l = link({ state: "none" });
    await drawTalk({ source: l.source });
    await open();
    expect(rows().map((r) => r.getAttribute("data-place"))).toEqual(["sketch"]);
    const focused = document.activeElement;
    l.now.k = { state: "known", key: KEY };
    l.now.t = { state: "started", cards: 3, done: 3, back: TALK_BACK };
    await act(async () => { chip()?.click(); });
    await open();
    expect(rows().map((r) => r.getAttribute("data-place"))).toEqual(["talk", "sketch"]);
    expect(rows()[0]?.querySelector(".mini-trail-where-state")?.textContent).toBe("All 3 cards done");
    expect(panel()?.contains(document.activeElement)).toBe(true);
    expect(focused).not.toBeNull();
  });

  it("no talk, or a talk never started in Creative: no row; no answer keeps the row, not confirmed, with its Open", async () => {
    const none = link({ state: "none" });
    await drawTalk({ source: none.source });
    await open();
    expect(rows().map((r) => r.getAttribute("data-place"))).toEqual(["sketch"]);
    act(() => { render(null, root); });
    const never = link({ state: "known", key: KEY }, { state: "none" });
    await drawTalk({ source: never.source });
    await open();
    expect(rows().map((r) => r.getAttribute("data-place"))).toEqual(["sketch"]);
    act(() => { render(null, root); });
    const l = link();
    await drawTalk({ source: l.source });
    // Canvas goes away: the next ask has no answer, and the row Builder knew stays, saying it is not confirmed rather than the
    // counts it had, with its Open still there.
    l.now.k = { state: "absent" };
    await open();
    expect(rows().map((r) => r.getAttribute("data-place"))).toEqual(["talk", "sketch"]);
    expect(rows()[0]?.querySelector(".mini-trail-where-state")?.textContent).toBe("Creative review not confirmed");
    expect(rows()[0]?.querySelector("button")?.textContent).toBe("Open");
    // Creative answers again: its words come back.
    l.now.k = { state: "known", key: KEY };
    l.now.t = { state: "started", cards: 4, done: 2, back: TALK_BACK };
    await act(async () => { chip()?.click(); });
    await open();
    expect(rows()[0]?.querySelector(".mini-trail-where-state")?.textContent).toBe("2 of 4 cards done");
  });

  it("a talk with no way back (an older Creative) is a row of words with no action", async () => {
    const l = link({ state: "known", key: KEY }, { state: "started" });
    await drawTalk({ source: l.source });
    await open();
    const talk = rows()[0];
    expect(talk?.getAttribute("data-place")).toBe("talk");
    expect(talk?.querySelector(".mini-trail-where-state")?.textContent).toBe("Review started in Creative");
    expect(talk?.querySelectorAll("button")).toHaveLength(0);
  });

  it("asks nothing with the lab off, for an app not made from a sketch, or one Canvas was never told about", async () => {
    for (const o of [{ on: false }, { sketch: null }, { sketch: { ...SKETCH, told: undefined } as unknown as SketchRecord }, { sketch: { ...SKETCH, project: "p2" } }]) {
      const l = link();
      await drawTalk({ ...o, source: l.source });
      expect(l.now.asked).toEqual([]);
      act(() => { render(null, root); });
    }
  });

  it("live across apps: while the panel is open, the talk's row says how many are in it now, as a count only", async () => {
    const l = link();
    l.now.live = { state: "known", here: 3 };
    await drawTalk({ source: l.source });
    // Nothing is asked about who is there until the panel opens.
    expect(l.now.asked.filter((a) => (a as unknown[])[0] === "talkLive")).toEqual([]);
    await open();
    await flush();
    expect(l.now.asked.filter((a) => (a as unknown[])[0] === "talkLive")).toEqual([["talkLive", KEY]]);
    const talk = rows()[0];
    const line = talk?.querySelector<HTMLElement>(".mini-trail-live");
    expect(line?.textContent).toBe("Live in Creative · 3 here");
    expect(line?.dataset.app).toBe("creative");
    expect(line?.querySelector(".mini-trail-live-dot")?.getAttribute("aria-hidden")).toBe("true");
    // The state stays as it was; the line sits under it, and no live region reads each answer out.
    expect(talk?.querySelector(".mini-trail-where-state")?.textContent).toBe("1 of 4 cards done");
    expect(line?.closest("[aria-live], [role=status]")).toBeNull();
    // Only the talk's row carries it.
    expect(document.querySelectorAll(".mini-trail-live")).toHaveLength(1);
    // Every ask rests the link after.
    expect(l.now.rested).toBeGreaterThanOrEqual(3);
    // Closed, the panel asks no more.
    await act(async () => { chip()?.click(); });
    await flush();
    expect(panel()).toBeNull();
    const asked = l.now.asked.length;
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await flush();
    expect(l.now.asked.length).toBe(asked);
  });

  it("live across apps: no one there, nothing seen, an older Creative or a talk not confirmed now says nothing more", async () => {
    for (const live of [{ state: "known", here: 0 }, { state: "unseen" }, { state: "absent" }, null] as (WorkTalkLive | null)[]) {
      const l = link();
      l.now.live = live;
      await drawTalk({ source: l.source });
      await open();
      await flush();
      expect(rows()[0]?.getAttribute("data-place")).toBe("talk");
      expect(document.querySelector(".mini-trail-live")).toBeNull();
      expect(panel()?.textContent).not.toMatch(/no one|nobody|0 here/i);
      act(() => { render(null, root); });
    }
    // Canvas went away: the talk is kept, not confirmed now, so Creative is not asked who is in it.
    const l = link();
    l.now.live = { state: "known", here: 2 };
    await drawTalk({ source: l.source });
    l.now.k = { state: "absent" };
    await open();
    await flush();
    expect(rows()[0]?.querySelector(".mini-trail-where-state")?.textContent).toBe("Creative review not confirmed");
    expect(document.querySelector(".mini-trail-live")).toBeNull();
  });

  it("an answer to an earlier ask, or for another app, is dropped", async () => {
    // p1's talk answers late, after p2's: p2's row must not take p1's words.
    let release = () => {};
    const late = new Promise<void>((r) => { release = r; });
    const source = (): TalkSource => ({
      talkKey: async (p) => { if (p === "p1") await late; return { state: "known", key: p === "p1" ? KEY : "Zz9Yy8Xx7Ww6Vv5U" }; },
      talk: async (key) => (key === KEY ? { state: "started", cards: 9, done: 9, back: TALK_BACK } : { state: "started", cards: 2, done: 0, back: TALK_BACK }),
      rest: () => {},
    });
    await drawTalk({ source });
    // Another app opens before the first answer comes, and its own answer comes first.
    await drawTalk({ source, project: "p2", sketch: { ...SKETCH, project: "p2" } });
    await act(async () => { release(); await late; });
    await flush();
    await act(async () => { chip()?.click(); });
    await flush();
    expect(rows().map((r) => [r.getAttribute("data-place"), r.querySelector(".mini-trail-where-state")?.textContent])).toEqual([["talk", "0 of 2 cards done"], ["sketch", "Sketched here"]]);
  });
});

describe("Live in the review too: the review row in Where this app is", () => {
  const SKETCH_KEY = "sk3tchK3yABCDEFG";
  const SKETCH: SketchRecord = {
    project: "p1", at: 5, title: "Tally sketch", screen: [{ k: "button", t: "Add" }], back: { go: "f9:1" }, review: { sketchKey: SKETCH_KEY }, reviewTold: true,
  };
  const SESSION_BACK = { session: "s1", title: "Review: Tally idea", kind: "review" };
  function link(live: WorkTalkLive | null) {
    const now = { asked: [] as unknown[], rested: 0, live };
    const source = (): ReviewLiveSource => ({
      // Only a Creative that says `review-live` has it.
      ...(now.live ? { reviewLive: async (sketch: string, session?: string) => { now.asked.push([sketch, session]); return now.live ?? { state: "absent" as const }; } } : {}),
      rest: () => { now.rested++; },
    });
    return { now, source };
  }
  type ReviewHarness = { on?: boolean; sketch?: SketchRecord | null; session?: string | null; source: () => ReviewLiveSource | null };
  function ReviewApp(o: ReviewHarness) {
    const sketch = o.sketch === undefined ? SKETCH : o.sketch;
    const reviewLive = useReviewLive(o.on ?? true, "p1", sketch, o.source);
    const answer = o.session === null ? null : { notes: [], place: { title: "Review: Tally idea", back: { ...SESSION_BACK, session: o.session ?? "s1" } } };
    const places = wherePlaces({ board: { sent: false, behind: false, answer: null }, session: { sent: true, behind: false, answer }, sketch, notes: [], questions: [] });
    const where = useWhereItIs({ on: o.on ?? true, name: "Tally", places, onUpdate: vi.fn(), onOpen: vi.fn(), ...(reviewLive ? { reviewLive } : {}) });
    return h("div", null, h(Trail, { stops: [], here: { app: "Builder", title: "Tally", ...(where.chip ? { open: where.chip } : {}) } }), where.sheet);
  }
  const drawReview = async (o: ReviewHarness) => { await act(async () => { render(h(ReviewApp, o), root); }); await flush(); };

  it("while the panel is open, the review row says how many are in the sketch's review now, asked with the row's session", async () => {
    const l = link({ state: "known", here: 2 });
    await drawReview({ source: l.source });
    // Nothing is asked until the panel opens.
    expect(l.now.asked).toEqual([]);
    await open();
    await flush();
    expect(l.now.asked).toEqual([[SKETCH_KEY, "s1"]]);
    const row = rows().find((r) => r.getAttribute("data-place") === "session");
    const line = row?.querySelector<HTMLElement>(".mini-trail-live");
    expect(line?.textContent).toBe("Live in Creative · 2 here");
    expect(line?.closest("[aria-live], [role=status]")).toBeNull();
    expect(row?.querySelector(".mini-trail-where-state")?.textContent).toBe("Sent this version");
    // Only that row; the sketch's key is never shown.
    expect(document.querySelectorAll(".mini-trail-live")).toHaveLength(1);
    expect(document.body.innerHTML).not.toContain(SKETCH_KEY);
    expect(l.now.rested).toBeGreaterThanOrEqual(1);
  });

  it("no one there, a newer session on the row, an older Creative, no row's way back, or no reviewed sketch says nothing more", async () => {
    for (const live of [{ state: "known", here: 0 }, { state: "unseen" }, { state: "absent" }, null] as (WorkTalkLive | null)[]) {
      const l = link(live);
      await drawReview({ source: l.source });
      await open();
      await flush();
      expect(document.querySelector(".mini-trail-live")).toBeNull();
      expect(panel()?.textContent).not.toMatch(/no one|nobody|0 here/i);
      act(() => { render(null, root); });
    }
    // The row names another session (a later Get feedback): Builder asks with that session, so Creative counts only if it is the sketch's.
    const newer = link({ state: "unseen" });
    await drawReview({ source: newer.source, session: "s2" });
    await open();
    await flush();
    expect(newer.now.asked).toEqual([[SKETCH_KEY, "s2"]]);
    act(() => { render(null, root); });
    // No answer from Creative for the row, a sketch never reviewed, not told yet, or the lab off: nothing is asked.
    for (const o of [{ session: null }, { sketch: { ...SKETCH, review: undefined } as SketchRecord }, { sketch: { ...SKETCH, reviewTold: undefined } as SketchRecord }]) {
      const l = link({ state: "known", here: 2 });
      await drawReview({ ...o, source: l.source });
      await open();
      await flush();
      expect(l.now.asked).toEqual([]);
      expect(document.querySelector(".mini-trail-live")).toBeNull();
      act(() => { render(null, root); });
    }
    const off = link({ state: "known", here: 2 });
    await drawReview({ on: false, source: off.source });
    expect(off.now.asked).toEqual([]);
  });
});
