// @vitest-environment happy-dom
// Speaker notes (Labs, speakerNotes.ts, NotesPanel.tsx, PresenterNotes.tsx): the switch, the field on a frame and how a
// build checks it, writing notes as one change, how long notes take to say, the deck and the script, which slide the
// panel writes for, the panel keeping what was typed, and presenting: the strip for the presenter alone, its pace, and N.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { commands } from "../src/commands";
import { applyOp, type BoxShape, type Doc, type Shape, type ShapeId, validShape } from "../src/model";
import { NotesPanel } from "../src/NotesPanel";
import { PresenterNotes } from "../src/PresenterNotes";
import { PresentMode } from "../src/PresentMode";
import { Layout } from "../src/spatial";
import { useSpeakerNotes } from "../src/useSpeakerNotes";
import {
  aboutWords, cleanNotes, clock, deckNotes, deckWords, NOTES_MAX, NOTES_SHOWN_KEY, notesFrame, notesOf, notesScript, paceOf,
  sayingSeconds, setNotesOps, speakerNotesLab, wordCount,
} from "../src/speakerNotes";
import { loadEvery } from "../src/late";
import { leave } from "./leave";

// What is fetched when it is first used is here already; its coming has a test of its own (late.ui.test.tsx).
beforeAll(loadEvery, 60_000);

const id = (s: string) => s as ShapeId;
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const F1 = id("a:1"), F2 = id("a:2"), F3 = id("a:3"), INNER = id("a:4"), NOTE = id("a:5"), LOOSE = id("a:6");
const box = (kind: BoxShape["kind"], parent: ShapeId | "root", pos: string, extra: Partial<BoxShape> = {}): BoxShape =>
  ({ kind, parent: { id: parent, pos }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "neutral", stroke: "neutral", ...extra } as BoxShape);
const applyOps = (doc: Doc, ops: readonly import("../src/model").DocOp[]): Doc => ops.reduce(applyOp, doc);
const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
const board = (): Doc => new Map<ShapeId, Shape>([
  [F1, box("frame", "root", "a", { text: "Why now", notes: words(130) })],
  [F2, box("frame", "root", "b", { text: "The plan" })],
  [F3, box("frame", "root", "c", { notes: "Thank everyone.\nTake questions." })],
  [INNER, box("frame", F1, "a")],
  [NOTE, box("sticky", INNER, "a")],
  [LOOSE, box("sticky", "root", "d")],
]);

describe("Speaker notes: the board", () => {
  it("is on only for an explicit true", () => {
    expect(speakerNotesLab({ labsSpeakerNotes: true })).toBe(true);
    expect(speakerNotesLab({ labsSpeakerNotes: "yes" })).toBe(false);
    expect(speakerNotesLab(undefined)).toBe(false);
  });

  it("keeps notes on a frame only, as text no longer than any other", () => {
    const frame = box("frame", "root", "a");
    expect(validShape("a:1", { ...frame, notes: "Say hello" })).toBeNull();
    expect(validShape("a:1", { ...frame, notes: 3 })).toBe("the speaker notes are text, on a frame");
    expect(validShape("a:1", { ...frame, notes: "x".repeat(NOTES_MAX + 1) })).toBe("the speaker notes are text, on a frame");
    expect(validShape("a:2", { ...box("sticky", "root", "a"), notes: "no" })).toBe("the speaker notes are text, on a frame");
    const wire = { kind: "connector", parent: { id: "root", pos: "a" }, from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, route: "straight", fromHead: "none", toHead: "none", stroke: "neutral" };
    expect(validShape("a:3", { ...wire, notes: "no" })).toBe("a connector has no notes");
  });

  it("writes notes as one change, and takes the field off when they are emptied", () => {
    const doc = board();
    const ops = setNotesOps(doc, F2, "\nStart with the numbers.  \r\n\n");
    expect(ops).toEqual([{ op: "update", id: F2, patch: { notes: "Start with the numbers." } }]);
    const after = applyOps(doc, ops);
    expect(notesOf(after, F2)).toBe("Start with the numbers.");
    expect(setNotesOps(after, F2, "Start with the numbers.")).toEqual([]);
    const cleared = setNotesOps(after, F2, "  \n ");
    expect(cleared).toEqual([{ op: "update", id: F2, patch: { notes: undefined } }]);
    expect("notes" in must(applyOps(after, cleared).get(F2))).toBe(false);
    expect(setNotesOps(doc, NOTE, "a sticky has none")).toEqual([]);
    expect(setNotesOps(doc, id("z:9"), "gone")).toEqual([]);
  });

  it("cleans notes: plain line ends, no trailing spaces, nothing blank at either end, and no longer than the limit", () => {
    expect(cleanNotes("\n\n  One  \r\nTwo\t\n\n")).toBe("  One\nTwo");
    expect(cleanNotes("x".repeat(NOTES_MAX + 10))).toHaveLength(NOTES_MAX);
  });

  it("writes for the slide the selection is on", () => {
    const doc = board();
    expect(notesFrame(doc, [F2])).toBe(F2);
    expect(notesFrame(doc, [INNER])).toBe(F1);
    expect(notesFrame(doc, [NOTE])).toBe(F1);
    expect(notesFrame(doc, [LOOSE])).toBeNull();
    expect(notesFrame(doc, [F1, F2])).toBeNull();
    expect(notesFrame(doc, [])).toBeNull();
  });
});

describe("Speaker notes: time and words", () => {
  it("counts words and the time they take to say, at a calm pace", () => {
    expect(wordCount("  one two\nthree ")).toBe(3);
    expect(wordCount(" \n")).toBe(0);
    expect(sayingSeconds("")).toBe(0);
    expect(sayingSeconds("Hi")).toBe(5);
    expect(sayingSeconds(words(130))).toBe(60);
    expect(sayingSeconds(words(65))).toBe(30);
  });

  it("says a length of time the way a person would", () => {
    expect(aboutWords(0)).toBe("no time");
    expect(aboutWords(2)).toBe("about 5 seconds");
    expect(aboutWords(42)).toBe("about 40 seconds");
    expect(aboutWords(60)).toBe("about 1 minute");
    expect(aboutWords(95)).toBe("about 1 and a half minutes");
    expect(aboutWords(240)).toBe("about 4 minutes");
    expect(clock(7)).toBe("0:07");
    expect(clock(725)).toBe("12:05");
  });

  it("keeps the pace of a slide against its notes", () => {
    expect(paceOf(32, 60)).toMatchObject({ over: false, words: "0:32 of about 1:00" });
    expect(paceOf(72, 60)).toMatchObject({ over: true, words: "Over by 0:12" });
    expect(paceOf(72, 60).part).toBeCloseTo(1.2);
    expect(paceOf(9, 0)).toEqual({ spent: 9, planned: 0, part: 0, over: false, words: "0:09" });
  });

  it("adds up the deck in a sentence", () => {
    const doc = board();
    const d = deckNotes(doc, [F1, F2, F3]);
    expect(d).toEqual({ slides: 3, withNotes: 2, seconds: 65 });
    expect(deckWords(d)).toBe("2 of 3 slides have notes, about 1 minute to say.");
    expect(deckWords({ slides: 3, withNotes: 1, seconds: 60 })).toBe("1 of 3 slides has notes, about 1 minute to say.");
    expect(deckWords({ slides: 2, withNotes: 2, seconds: 150 })).toBe("All 2 slides have notes, about 2 and a half minutes to say.");
    expect(deckWords({ slides: 4, withNotes: 0, seconds: 0 })).toBe("None of the 4 slides has notes yet.");
    expect(deckWords({ slides: 0, withNotes: 0, seconds: 0 })).toBe("This board has no slides yet.");
  });

  it("copies the talk in slide order, naming slides without notes", () => {
    const doc = applyOps(board(), setNotesOps(board(), F1, "Open strong."));
    const name = (s: ShapeId) => (s === F3 ? "Frame 3" : must(doc.get(s) as BoxShape).text ?? "");
    expect(notesScript(doc, [F1, F2, F3], name)).toBe("1. Why now\nOpen strong.\n\n2. The plan\n\n3. Frame 3\nThank everyone.\nTake questions.");
    expect(notesScript(doc, [F2], name)).toBeNull();
  });
});

describe("Speaker notes: the panel", () => {
  let el: HTMLElement;
  beforeEach(() => { el = document.createElement("div"); document.body.append(el); });
  afterEach(() => { act(() => render(null, el)); el.remove(); });

  const panel = (props: Partial<Parameters<typeof NotesPanel>[0]> & { onSave: (f: string, t: string) => void }) =>
    act(() => render(h(NotesPanel, { frame: F1, frameName: "Why now", notes: "", deck: "No notes yet.", copyable: false, readOnly: false, onCopy: () => {}, onClose: () => {}, ask: 0, ...props }), el));
  const field = () => must(el.querySelector<HTMLTextAreaElement>("textarea"));
  const type = (text: string) => act(() => { const f = field(); f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });

  it("keeps what was typed when the field is left, once", () => {
    const onSave = vi.fn();
    panel({ onSave });
    expect(field().getAttribute("aria-label")).toBe("Speaker notes for Why now");
    type(words(130));
    expect(el.textContent).toContain("About 1 minute to say");
    act(() => { leave(field()); });
    expect(onSave).toHaveBeenCalledWith(F1, words(130));
  });

  it("keeps the last slide's notes when the selection moves to another, then shows that one's", () => {
    const onSave = vi.fn();
    panel({ onSave });
    type("For the first");
    panel({ onSave, frame: F2, frameName: "The plan", notes: "Already here" });
    expect(onSave).toHaveBeenCalledWith(F1, "For the first");
    expect(field().value).toBe("Already here");
  });

  it("keeps what was typed when it closes, and closes with Escape", () => {
    const onSave = vi.fn(), onClose = vi.fn();
    panel({ onSave, onClose });
    type("Last words");
    act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(onSave).toHaveBeenCalledWith(F1, "Last words");
    expect(onClose).toHaveBeenCalled();
  });

  it("shows a teammate's change while nothing is typed, and asks for a frame with none selected", () => {
    const onSave = vi.fn();
    panel({ onSave, notes: "Old" });
    panel({ onSave, notes: "New from a teammate" });
    expect(field().value).toBe("New from a teammate");
    panel({ onSave, frame: null, frameName: "", deck: "2 of 3 slides have notes, about 1 minute to say." });
    expect(el.querySelector("textarea")).toBeNull();
    expect(el.textContent).toContain("Select a frame to write what to say over it.");
    expect(el.textContent).toContain("2 of 3 slides have notes");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("offers Copy all only once a slide has something to copy", () => {
    const copy = () => must(el.querySelector<HTMLButtonElement>(".notes-panel-copy"));
    panel({ onSave: vi.fn() });
    expect(copy().disabled).toBe(true);
    type("Hello");
    expect(copy().disabled).toBe(false);
    panel({ onSave: vi.fn(), frame: null, frameName: "", copyable: true });
    expect(copy().disabled).toBe(false);
  });

  it("shows notes but does not change them on a board this person can only view", () => {
    panel({ onSave: vi.fn(), notes: "Read me", readOnly: true });
    expect(field().readOnly).toBe(true);
  });
});

describe("Speaker notes: return to the board", () => {
  let el: HTMLElement;
  beforeEach(() => {
    el = document.createElement("div");
    document.body.append(el);
    vi.useFakeTimers();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
  });
  afterEach(() => { act(() => render(null, el)); el.remove(); vi.restoreAllMocks(); vi.useRealTimers(); });

  const doc = board(), layout = new Layout(doc);
  const setup = (readOnly: boolean) => {
    const commit = vi.fn(() => true);
    const sameBoard = vi.fn(() => true);
    function Board() {
      const notes = useSpeakerNotes({
        on: true, ready: true, readOnly, selection: [F1], layout: () => layout, frameName: () => "Frame",
        canvas: () => el.querySelector("canvas"), commit, copyTarget: () => sameBoard, say: () => {},
      });
      return <><canvas tabIndex={0} /><button type="button">Toolbar</button>{notes.panel}</>;
    }
    act(() => render(<Board />, el));
    act(() => {
      void must(commands.list().find((c) => c.id === "notes.open")).run({ selection: [F1], readOnly, doc, presenting: false });
      vi.runOnlyPendingTimers();
    });
    const field = must(el.querySelector("textarea")), button = must(el.querySelector<HTMLButtonElement>(".notes-panel-close"));
    return { field, button, canvas: must(el.querySelector("canvas")), toolbar: must(el.querySelector("button")), commit, sameBoard };
  };

  it("returns to the editable board after the focused Close button leaves", () => {
    const { field, button, canvas, commit } = setup(false);
    button.focus();
    act(() => button.click());
    expect(field.isConnected).toBe(false);
    expect(document.activeElement).toBe(canvas);
    expect(commit).not.toHaveBeenCalled();
  });

  it("returns to the view-only board on Escape from its saved notes", () => {
    const { field, canvas, commit } = setup(true);
    field.focus();
    act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(field.isConnected).toBe(false);
    expect(document.activeElement).toBe(canvas);
    expect(commit).not.toHaveBeenCalled();
  });

  it("leaves newer toolbar focus in place when closing the panel", () => {
    const { field, button, toolbar, commit } = setup(true);
    toolbar.focus();
    act(() => button.click());
    expect(field.isConnected).toBe(false);
    expect(document.activeElement).toBe(toolbar);
    expect(commit).not.toHaveBeenCalled();
  });

  it("does not move a parked document's local focus onto its board", () => {
    const { field, button, commit } = setup(true);
    button.focus();
    vi.mocked(document.hasFocus).mockReturnValue(false);
    act(() => button.click());
    expect(field.isConnected).toBe(false);
    expect(document.activeElement).toBe(document.body);
    expect(commit).not.toHaveBeenCalled();
  });

  it("does not return to a board that retired while the panel closed", () => {
    const { field, button, commit, sameBoard } = setup(true);
    button.focus();
    sameBoard.mockReturnValueOnce(true).mockReturnValue(false);
    act(() => button.click());
    expect(field.isConnected).toBe(false);
    expect(document.activeElement).toBe(document.body);
    expect(commit).not.toHaveBeenCalled();
  });
});

describe("Speaker notes: presenting", () => {
  let el: HTMLElement;
  let now = 0;
  beforeEach(() => { el = document.createElement("div"); document.body.append(el); now = 0; vi.useFakeTimers(); });
  afterEach(() => { act(() => render(null, el)); el.remove(); vi.useRealTimers(); });

  const doc = board();
  const name = (s: ShapeId) => (doc.get(s) as BoxShape).text ?? "Frame";
  const notes = (s: ShapeId) => notesOf(doc, s);
  const key = (k: string) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
  const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m }; };

  it("shows this slide's notes, the next slide and the pace, which turns once the slide runs over", () => {
    act(() => render(h(PresenterNotes, { slide: F1, after: [F2, F3], notes, name, now: () => now }), el));
    const strip = must(el.querySelector<HTMLElement>(".canvas-notes-strip"));
    expect(strip.textContent).toContain(words(3));
    expect(strip.textContent).toContain("Next: The plan");
    expect(strip.textContent).toContain("0:00 of about 1:00");
    expect(strip.textContent).toContain("About 1 minute left to say");
    now = 72_000;
    act(() => { vi.advanceTimersByTime(1000); });
    expect(strip.textContent).toContain("Over by 0:12");
    expect(strip.hasAttribute("data-over")).toBe(true);
  });

  it("restarts the pace on a new slide, and says when a slide has no notes", () => {
    act(() => render(h(PresenterNotes, { slide: F1, after: [F2], notes, name, now: () => now }), el));
    now = 30_000;
    act(() => { vi.advanceTimersByTime(1000); });
    act(() => render(h(PresenterNotes, { slide: F2, after: [], notes, name, now: () => now }), el));
    expect(el.textContent).toContain("No notes for this slide.");
    expect(el.textContent).toContain("0:00");
    expect(el.textContent).toContain("Last slide");
  });

  it("gives the presenter a Notes button and N, and remembers the choice on this device", () => {
    const store = memory();
    act(() => render(h(PresentMode, { order: [F1, F2, F3], skipped: new Set<ShapeId>(), name, from: F1, onSlide: () => {}, onExit: () => {}, notes, store }), el));
    expect(el.querySelector(".canvas-notes-strip")).not.toBeNull();
    const button = must(el.querySelector<HTMLButtonElement>('button[aria-label="Speaker notes"]'));
    expect(button.getAttribute("aria-pressed")).toBe("true");
    key("n");
    expect(el.querySelector(".canvas-notes-strip")).toBeNull();
    expect(store.m.get(NOTES_SHOWN_KEY)).toBe("0");
    act(() => { button.click(); });
    expect(el.querySelector(".canvas-notes-strip")).not.toBeNull();
    expect(store.m.get(NOTES_SHOWN_KEY)).toBe("1");
    key("ArrowRight");
    expect(el.querySelector(".canvas-notes-strip")?.textContent).toContain("No notes for this slide.");
  });

  it("opens closed when this device was told so, and never shows notes to a follower or without the switch", () => {
    const store = memory();
    store.setItem(NOTES_SHOWN_KEY, "0");
    act(() => render(h(PresentMode, { order: [F1, F2], skipped: new Set<ShapeId>(), name, from: F1, onSlide: () => {}, onExit: () => {}, notes, store }), el));
    expect(el.querySelector(".canvas-notes-strip")).toBeNull();
    act(() => render(null, el));
    act(() => render(h(PresentMode, { order: [F1, F2], skipped: new Set<ShapeId>(), name, onSlide: () => {}, onExit: () => {}, notes, store: memory(),
      follow: { name: "Ada", state: { slide: F1, index: 0 } } }), el));
    expect(el.querySelector(".canvas-notes-strip")).toBeNull();
    expect(el.querySelector('button[aria-label="Speaker notes"]')).toBeNull();
    key("n");
    expect(el.querySelector(".canvas-notes-strip")).toBeNull();
    act(() => render(null, el));
    act(() => render(h(PresentMode, { order: [F1, F2], skipped: new Set<ShapeId>(), name, from: F1, onSlide: () => {}, onExit: () => {} }), el));
    expect(el.querySelector('button[aria-label="Speaker notes"]')).toBeNull();
  });
});
