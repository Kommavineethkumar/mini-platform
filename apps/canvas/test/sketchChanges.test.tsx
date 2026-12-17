// @vitest-environment happy-dom
// Changes drawn on the sketch come home (Trail, Labs): what people draw on a Builder app's sketch of the screen (a part added,
// renamed, taken off or moved) comes home to Builder as notes beside the comments, in plain words, measured from what Canvas
// drew and what Update last made it. A part Update dimmed is never news; comments come first when the answer is full; ids and
// times hold across reads; Done is kept on this device; an Update that takes the changes up makes their notes go. Nothing about
// who drew it leaves. The plan is pure; the app runs on a faked host.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import type { TrailEntry } from "@mini/kit";
import type { WorkOutline, WorkScreen } from "@mini/sdk";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, params: {} as unknown,
  listeners: new Map<string, Set<(data: unknown) => void>>(), settings: {} as Record<string, unknown>, link: undefined as unknown,
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "local:ws_1" }; },
    get seam() { return undefined; }, get view() { return { params: mocks.params }; }, get settings() { return mocks.settings; }, get link() { return mocks.link; },
    on: (event: string, cb: (data: unknown) => void) => {
      const set = mocks.listeners.get(event) ?? new Set();
      set.add(cb); mocks.listeners.set(event, set);
      return () => { set.delete(cb); };
    },
    handle: () => () => {},
    request: async () => [{ id: "dev.mini.builder", enabled: true }],
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, fitFeedback, WORK_FEEDBACK_LIMITS, type CollabHost, type CollabRoomOptions, type FeedbackNote, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { arrivalRecord, INSTEP_KEY, readInStep, type InStepRecord } from "../src/boardInStep";
import { FEEDBACK_ROOM, newThread, validNote, type Note } from "../src/feedback";
import { boardFeedback, markBoardNote, readBoardFeedback, sharedBoardKey } from "../src/feedbackLink";
import { arrivalOps, type BoardArrival } from "../src/handoff";
import { buildTree, transact, validShape, type BoxShape, type Doc, type DocOp, type Shape, type ShapeId } from "../src/model";
import { sketchInStepPlan } from "../src/screenSketch";
import { fitBoardNotes, keepSketchDone, readSketchDone, SKETCH_CHANGE_LIMITS, SKETCH_DONE_KEY, sketchChanges } from "../src/sketchChanges";
import { TRAIL_BOOK_KEY } from "../src/trail";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const SCOPE: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
const BOARD = sharedBoardKey(SCOPE.key);
const KEY = `${BOARD}#bld12345abc`;
const SENT_AT = 1000;
const ASHA = { id: "u_asha", name: "Asha Rao" };
const SCREEN: WorkScreen = [
  { k: "heading", t: "Launches" }, { k: "field", t: "Launch name" }, { k: "button", t: "Sign up" }, { k: "button", t: "Log in" },
];
const ARRIVAL: BoardArrival = {
  id: "bld12345abc", from: "builder", title: "Launch tracker",
  groups: [{ title: "Headings", items: ["Launches"] }, { title: "Buttons", items: ["Sign up", "Log in"] }, { title: "Fields", items: ["Launch name"] }],
  screen: SCREEN, back: { app: "builder", params: { project: "p1" } },
};
const outlineOf = (screen: WorkScreen): WorkOutline => ({
  title: "Launch tracker",
  groups: (["heading", "button", "field"] as const).map((k) => ({ title: { heading: "Headings", button: "Buttons", field: "Fields" }[k], items: screen.filter((p) => p.k === k).map((p) => p.t) })).filter((g) => g.items.length),
});

/** A board with one sketch from Builder put down the way Canvas puts it down, and what this device kept of it. */
function arrived(screen: WorkScreen = SCREEN) {
  let n = 0;
  const nextId = () => `t:${++n}` as ShapeId;
  const empty: Doc = new Map();
  const placed = arrivalOps({ ...ARRIVAL, screen }, { doc: empty, tree: buildTree(empty), beside: null, anchor: { x: 0, y: 0 }, nextId, source: "From Builder · 17 December 2026" });
  const doc = transact(empty, placed.ops).doc;
  const record = arrivalRecord(KEY, placed.ops, ARRIVAL.title);
  const frame = must(record.sketch).frame as ShapeId;
  const byText = (d: Doc, text: string) => must([...d].find(([, s]) => (s as BoxShape).text === text)?.[0], text);
  const entry: TrailEntry = { key: KEY, ids: placed.top as string[], trail: [{ from: "builder", title: "Launch tracker", at: SENT_AT, back: { project: "p1" } }] };
  return { doc, record, ids: placed.top as string[], nextId, byText, frame, entry };
}
const edit = (doc: Doc, ops: DocOp[]) => transact(doc, ops).doc;
const shapeAt = (doc: Doc, id: ShapeId) => must(doc.get(id) as BoxShape | undefined, id);
const changes = (doc: Doc, record: InStepRecord, o: { editedAt?: (id: string) => number | undefined; done?: ReadonlySet<string> } = {}) =>
  sketchChanges({ doc, record, board: BOARD, at: SENT_AT, ...o });
const texts = (notes: readonly FeedbackNote[]) => notes.map((n) => n.text).sort();
/** A shape people drew inside the frame. */
const drawn = (frame: ShapeId, kind: "text" | "rect" | "sticky", text: string, y: number, fill: BoxShape["fill"] = "none"): BoxShape =>
  ({ kind, parent: { id: frame, pos: "z" }, x: 24, y, w: 200, h: 44, rot: 0, fill, stroke: "neutral", text });

describe("what people drew on the sketch, as notes", () => {
  it("nothing when the board is as Canvas drew it", () => {
    const a = arrived();
    expect(changes(a.doc, a.record)).toEqual([]);
  });

  it("a text or box with words that the app did not put there is added, saying what kind of box; empty shapes and stickies are not", () => {
    const a = arrived();
    const doc = edit(a.doc, [
      { op: "create", id: "u:1" as ShapeId, shape: drawn(a.frame, "rect", "Search", 900) },
      { op: "create", id: "u:2" as ShapeId, shape: drawn(a.frame, "rect", "Cancel", 960, "accent") },
      { op: "create", id: "u:3" as ShapeId, shape: drawn(a.frame, "text", "Your launches  \n this week", 1020) },
      { op: "create", id: "u:4" as ShapeId, shape: drawn(a.frame, "rect", "   ", 1080) },
      { op: "create", id: "u:5" as ShapeId, shape: drawn(a.frame, "sticky", "Needs a cancel button", 1140) },
      // Outside the frame: not the screen.
      { op: "create", id: "u:6" as ShapeId, shape: { ...drawn(a.frame, "rect", "Elsewhere", 0), parent: { id: "root", pos: "z" } } },
    ]);
    expect(texts(changes(doc, a.record))).toEqual([
      "Added a button to the screen: “Cancel”", "Added a field to the screen: “Search”", "Added to the screen: “Your launches this week”",
    ]);
  });

  it("a part of the app's whose words people changed is renamed", () => {
    const a = arrived();
    const doc = edit(a.doc, [{ op: "update", id: a.byText(a.doc, "Sign up"), patch: { text: "Join free" } }, { op: "update", id: a.byText(a.doc, "Log in"), patch: { text: "" } }]);
    expect(texts(changes(doc, a.record))).toEqual(["Renamed “Sign up” to “Join free”", "Took the words out of “Log in”"]);
  });

  it("a part deleted or moved out of the frame is taken off; one dimmed by Update is never news, even deleted after", () => {
    const a = arrived();
    const logIn = a.byText(a.doc, "Log in"), signUp = a.byText(a.doc, "Sign up");
    const doc = edit(a.doc, [{ op: "delete", id: logIn }, { op: "update", id: signUp, patch: { parent: { id: "root", pos: "zz" } } }]);
    expect(texts(changes(doc, a.record))).toEqual(["Taken off the screen: “Log in”", "Taken off the screen: “Sign up”"]);
    // Update dims Log in (the app no longer has it): it is not news, alive or deleted.
    const plan = must(sketchInStepPlan({ ...stepInput(a), screen: SCREEN.slice(0, 3) }));
    const dimmed = edit(a.doc, plan.ops);
    expect(shapeAt(dimmed, logIn).notInApp).toBeTruthy();
    expect(changes(dimmed, plan.record)).toEqual([]);
    expect(changes(edit(dimmed, [{ op: "delete", id: logIn }]), plan.record)).toEqual([]);
    expect(changes(edit(dimmed, [{ op: "update", id: logIn, patch: { text: "Sign in" } }]), plan.record)).toEqual([]);
  });

  it("a part moved against the page order is moved, said against its new neighbour; only the fewest moves are told", () => {
    const a = arrived();
    const name = shapeAt(a.doc, a.byText(a.doc, "Launch name"));
    const logIn = a.byText(a.doc, "Log in");
    // Log in dragged up above the field: one move, not three.
    const up = edit(a.doc, [{ op: "update", id: logIn, patch: { y: name.y - 4 } }]);
    expect(texts(changes(up, a.record))).toEqual(["Moved “Log in” above “Launch name”"]);
    // Launches dragged to the bottom: said against the part it now sits under.
    const last = shapeAt(a.doc, logIn);
    const down = edit(a.doc, [{ op: "update", id: a.byText(a.doc, "Launches"), patch: { y: last.y + last.h + 40 } }]);
    expect(texts(changes(down, a.record))).toEqual(["Moved “Launches” below “Log in”"]);
    // Two neighbours swapped: the one edited last is the one that moved.
    const signUp = a.byText(a.doc, "Sign up");
    const su = shapeAt(a.doc, signUp), li = shapeAt(a.doc, logIn);
    const swapped = edit(a.doc, [{ op: "update", id: signUp, patch: { y: li.y } }, { op: "update", id: logIn, patch: { y: su.y } }]);
    const at = (later: string) => (id: string) => (id === later ? 900 : 100);
    expect(texts(changes(swapped, a.record, { editedAt: at(logIn) }))).toEqual(["Moved “Log in” above “Sign up”"]);
    expect(texts(changes(swapped, a.record, { editedAt: at(signUp) }))).toEqual(["Moved “Sign up” below “Log in”"]);
  });

  it("more than a few moves read as one note", () => {
    const screen: WorkScreen = ["A", "B", "C", "D", "E", "F"].map((t) => ({ k: "button", t }));
    const a = arrived(screen);
    const ys = screen.map((p) => shapeAt(a.doc, a.byText(a.doc, p.t)).y);
    const reversed = edit(a.doc, screen.map((p, i) => ({ op: "update" as const, id: a.byText(a.doc, p.t), patch: { y: must(ys[ys.length - 1 - i]) } })));
    const out = changes(reversed, a.record);
    expect(out).toHaveLength(1);
    expect(out[0]?.text).toBe(`Changed the order of the screen: ${SKETCH_CHANGE_LIMITS.moves + 1} parts moved, now “F”, “E”, “D”, “C”, “B”, “A”`);
  });

  it("each note is the words only, with an opaque id and a time that hold across reads", () => {
    const a = arrived();
    const signUp = a.byText(a.doc, "Sign up");
    const doc = edit(a.doc, [{ op: "update", id: signUp, patch: { text: "Join free" } }, { op: "create", id: "u:1" as ShapeId, shape: drawn(a.frame, "rect", "Search", 900) }]);
    const editedAt = (id: string) => (id === signUp ? 5000 : id === "u:1" ? 6000 : undefined);
    const one = changes(doc, a.record, { editedAt });
    expect(changes(doc, readInStep(copy({ v: 1, arrivals: [a.record] }))[0] as InStepRecord, { editedAt })).toEqual(one);
    expect(one.map((n) => [n.text, n.at])).toEqual([["Added a field to the screen: “Search”", 6000], ["Renamed “Sign up” to “Join free”", 5000]]);
    for (const n of one) {
      expect(n.id).toMatch(/^n[0-9a-f]{16}$/);
      expect(Object.keys(n).sort()).toEqual(["at", "id", "text"]);
    }
    // No shape to date it (a part deleted): when the app left Builder, not the time of the read.
    expect(changes(edit(a.doc, [{ op: "delete", id: signUp }]), a.record)[0]?.at).toBe(SENT_AT);
    // Another change of the same part is another note.
    const again = changes(edit(doc, [{ op: "update", id: signUp, patch: { text: "Join now" } }]), a.record, { editedAt });
    expect(again.find((n) => n.text.startsWith("Renamed"))?.id).not.toBe(one.find((n) => n.text.startsWith("Renamed"))?.id);
    const json = JSON.stringify(one);
    for (const leak of ["u:1", signUp, "Asha"]) expect(json).not.toContain(leak);
  });
});

function stepInput(a: ReturnType<typeof arrived>, doc: Doc = a.doc, record: InStepRecord = a.record, screen: WorkScreen = SCREEN) {
  return {
    doc, tree: buildTree(doc), bounds: (id: ShapeId) => { const s = doc.get(id) as BoxShape | undefined; return s && s.parent.id === "root" ? { x: s.x, y: s.y, w: s.w, h: s.h } : undefined; },
    ids: a.ids, key: KEY, record, outline: outlineOf(screen), nextId: a.nextId, now: 500,
  };
}

describe("an Update that takes the changes up makes their notes go", () => {
  it("renamed, added, taken off and moved: once the app has them, Update changes nothing on the board and nothing is news", () => {
    const a = arrived();
    const signUp = a.byText(a.doc, "Sign up"), logIn = a.byText(a.doc, "Log in");
    const name = shapeAt(a.doc, a.byText(a.doc, "Launch name"));
    const doc = edit(a.doc, [
      { op: "update", id: signUp, patch: { text: "Join free", y: name.y - 4 } },
      { op: "delete", id: logIn },
      { op: "create", id: "u:1" as ShapeId, shape: drawn(a.frame, "rect", "Search", 900) },
    ]);
    // The room dates each write: the button people renamed and moved was edited last.
    const editedAt = (id: string) => (id === signUp ? 900 : 100);
    expect(texts(changes(doc, a.record, { editedAt }))).toEqual([
      "Added a field to the screen: “Search”", "Moved “Join free” above “Launch name”", "Renamed “Sign up” to “Join free”", "Taken off the screen: “Log in”",
    ]);
    // The app took all of it up.
    const now: WorkScreen = [{ k: "heading", t: "Launches" }, { k: "button", t: "Join free" }, { k: "field", t: "Launch name" }, { k: "field", t: "Search" }];
    const plan = must(sketchInStepPlan({ ...stepInput(a, doc, a.record, now), screen: now }));
    expect(plan.added).toEqual([]);
    expect(plan.gone).toEqual([]);
    const after = edit(doc, plan.ops);
    // People's work is as they left it: the renamed button keeps its words, the drawn field is the app's now.
    expect(shapeAt(after, signUp).text).toBe("Join free");
    expect(shapeAt(after, "u:1" as ShapeId)).toMatchObject({ text: "Search", fill: "none" });
    expect(plan.record.sketch?.parts.map(([id, k, w]) => [id, k, w])).toEqual([
      [a.byText(a.doc, "Launches"), "heading", "Launches"], [signUp, "button", "Join free"], [a.byText(a.doc, "Launch name"), "field", "Launch name"], ["u:1", "field", "Search"],
    ]);
    expect(changes(after, plan.record, { editedAt })).toEqual([]);
  });

  it("an Update for something else keeps the changes the app has not taken up as news", () => {
    const a = arrived();
    const signUp = a.byText(a.doc, "Sign up");
    const doc = edit(a.doc, [{ op: "update", id: signUp, patch: { text: "Join free" } }]);
    const now: WorkScreen = [...SCREEN, { k: "button", t: "Export" }];
    const plan = must(sketchInStepPlan({ ...stepInput(a, doc, a.record, now), screen: now }));
    // The renamed button is still the app's Sign up: not dimmed, not added again.
    expect(plan.gone).toEqual([]);
    expect(plan.added).toHaveLength(1);
    expect(texts(changes(edit(doc, plan.ops), plan.record))).toEqual(["Renamed “Sign up” to “Join free”"]);
  });

  it("a reorder the app made is drawn in place, so it reads in the app's order and is not news", () => {
    const a = arrived();
    const now: WorkScreen = [{ k: "heading", t: "Launches" }, { k: "button", t: "Log in" }, { k: "field", t: "Launch name" }, { k: "button", t: "Sign up" }];
    const plan = must(sketchInStepPlan({ ...stepInput(a, a.doc, a.record, now), screen: now }));
    const after = edit(a.doc, plan.ops);
    const order = [...after].filter(([, s]) => (s as BoxShape).parent.id === a.frame).sort(([, x], [, y]) => (x as BoxShape).y - (y as BoxShape).y).map(([, s]) => (s as BoxShape).text);
    expect(order).toEqual(now.map((p) => p.t));
    expect(changes(after, plan.record)).toEqual([]);
    const t = transact(a.doc, plan.ops);
    expect(transact(t.doc, t.inverse).doc).toEqual(a.doc);
  });
});

const orderIn = (doc: Doc, frame: ShapeId) =>
  [...doc].filter(([, s]) => (s as BoxShape).parent.id === frame).sort(([, x], [, y]) => (x as BoxShape).y - (y as BoxShape).y).map(([, s]) => (s as BoxShape).text);

describe("Update never undoes a move people made", () => {
  it("a person's move survives an Update that does not take it up, and its note stays, through Update after Update", () => {
    const a = arrived();
    const logIn = a.byText(a.doc, "Log in");
    const doc = edit(a.doc, [{ op: "update", id: logIn, patch: { y: shapeAt(a.doc, a.byText(a.doc, "Launch name")).y - 4 } }]);
    const now: WorkScreen = [...SCREEN, { k: "button", t: "Export" }];
    const plan = must(sketchInStepPlan({ ...stepInput(a, doc, a.record, now), screen: now }));
    const after = edit(doc, plan.ops);
    expect(shapeAt(after, logIn).y).toBe(shapeAt(doc, logIn).y);
    // Nothing of the sketch moved; the new part goes at the bottom.
    expect(orderIn(after, a.frame)).toEqual(["Launches", "Log in", "Launch name", "Sign up", "Export"]);
    expect(texts(changes(after, plan.record))).toEqual(["Moved “Log in” above “Launch name”"]);
    // Kept on this device and read back, and kept again by the next Update.
    const kept = readInStep(copy({ v: 1, arrivals: [plan.record] }))[0] as InStepRecord;
    expect(kept).toEqual(plan.record);
    const again = must(sketchInStepPlan({ ...stepInput(a, after, kept, now), screen: now }));
    expect(again.ops).toEqual([]);
    expect(texts(changes(after, again.record))).toEqual(["Moved “Log in” above “Launch name”"]);
  });

  it("an Update whose page order takes the move up makes its note go, and a later reorder of the app's is not people's news", () => {
    const a = arrived();
    const signUp = a.byText(a.doc, "Sign up"), logIn = a.byText(a.doc, "Log in");
    // Log in and Sign up swapped, still a clean column.
    const doc = edit(a.doc, [{ op: "update", id: logIn, patch: { y: shapeAt(a.doc, signUp).y } }, { op: "update", id: signUp, patch: { y: shapeAt(a.doc, logIn).y } }]);
    const editedAt = (id: string) => (id === logIn ? 900 : 100);
    expect(texts(changes(doc, a.record, { editedAt }))).toEqual(["Moved “Log in” above “Sign up”"]);
    const now: WorkScreen = [{ k: "heading", t: "Launches" }, { k: "field", t: "Launch name" }, { k: "button", t: "Log in" }, { k: "button", t: "Sign up" }];
    const plan = must(sketchInStepPlan({ ...stepInput(a, doc, a.record, now), screen: now }));
    const after = edit(doc, plan.ops);
    expect(changes(after, plan.record)).toEqual([]);
    expect(plan.record.sketch?.moved).toBeUndefined();
    // The app moves Log in back down on its own: the board's column follows it (nobody moved anything since), and no note.
    const back = must(sketchInStepPlan({ ...stepInput(a, after, plan.record, SCREEN), screen: SCREEN }));
    const later = edit(after, back.ops);
    expect(orderIn(later, a.frame)).toEqual(SCREEN.map((p) => p.t));
    expect(changes(later, back.record)).toEqual([]);
  });

  it("when the app reorders while people's shapes are in the frame, nothing moves and no move is news", () => {
    const a = arrived();
    const doc = edit(a.doc, [{ op: "create", id: "u:1" as ShapeId, shape: drawn(a.frame, "rect", "Search", 900) }]);
    const now: WorkScreen = [{ k: "heading", t: "Launches" }, { k: "button", t: "Log in" }, { k: "field", t: "Launch name" }, { k: "button", t: "Sign up" }];
    const plan = must(sketchInStepPlan({ ...stepInput(a, doc, a.record, now), screen: now }));
    const after = edit(doc, plan.ops);
    expect(orderIn(after, a.frame)).toEqual(["Launches", "Launch name", "Sign up", "Log in", "Search"]);
    expect(texts(changes(after, plan.record))).toEqual(["Added a field to the screen: “Search”"]);
    // A move people make after it is news, measured from where Update left the board.
    const signUp = a.byText(a.doc, "Sign up");
    const moved = edit(after, [{ op: "update", id: signUp, patch: { y: shapeAt(after, a.byText(a.doc, "Launches")).y - 4 } }]);
    expect(texts(changes(moved, plan.record))).toEqual(["Added a field to the screen: “Search”", "Moved “Sign up” above “Launches”"]);
  });

  it("when the app reorders with the column clean, the column follows the app and nothing is news", () => {
    const a = arrived();
    const now: WorkScreen = [{ k: "button", t: "Sign up" }, { k: "heading", t: "Launches" }, { k: "field", t: "Launch name" }, { k: "button", t: "Log in" }];
    const plan = must(sketchInStepPlan({ ...stepInput(a, a.doc, a.record, now), screen: now }));
    const after = edit(a.doc, plan.ops);
    expect(orderIn(after, a.frame)).toEqual(now.map((p) => p.t));
    expect(plan.record.sketch).not.toHaveProperty("board");
    expect(plan.record.sketch).not.toHaveProperty("moved");
    expect(changes(after, plan.record)).toEqual([]);
  });

  it("a move people made and a reorder of the app's the board did not follow: only the person's move is news", () => {
    const a = arrived();
    const logIn = shapeAt(a.doc, a.byText(a.doc, "Log in"));
    const doc = edit(a.doc, [{ op: "update", id: a.byText(a.doc, "Launches"), patch: { y: logIn.y + logIn.h + 40 } }]);
    const now: WorkScreen = [{ k: "heading", t: "Launches" }, { k: "field", t: "Launch name" }, { k: "button", t: "Log in" }, { k: "button", t: "Sign up" }];
    const plan = must(sketchInStepPlan({ ...stepInput(a, doc, a.record, now), screen: now }));
    const after = edit(doc, plan.ops);
    expect(orderIn(after, a.frame)).toEqual(["Launch name", "Sign up", "Log in", "Launches"]);
    expect(texts(changes(after, plan.record))).toEqual(["Moved “Launches” below “Log in”"]);
  });

  it("reads the board's order and people's moves strictly: every part once, known ids only; an older record still reads", () => {
    const a = arrived();
    const ids = must(a.record.sketch).parts.map(([id]) => id);
    const read = (sketch: Record<string, unknown>) => readInStep(copy({ v: 1, arrivals: [{ ...a.record, sketch: { ...a.record.sketch, ...sketch } }] }))[0]?.sketch;
    const flipped = [...ids].reverse();
    expect(read({ board: flipped, moved: [ids[0], "x:9", ids[0], 7] })).toMatchObject({ board: flipped, moved: [ids[0]] });
    expect(read({ board: [...flipped.slice(1), flipped[1]] })).not.toHaveProperty("board");
    expect(read({ board: flipped.slice(1) })).not.toHaveProperty("board");
    expect(read({ board: ids })).not.toHaveProperty("board");
    expect(read({ board: "no", moved: {} })).toEqual(a.record.sketch);
  });
});

describe("beside the comments", () => {
  const notesOf = (n: number, at: number, prefix: string) => Array.from({ length: n }, (_, i): FeedbackNote => ({ id: `n${(prefix + i.toString(16)).padStart(16, "0")}`, text: `${prefix} ${i}`, at: at + i }));
  const place = { title: "Launch tracker", back: { go: "t:1" } };

  it("comments come first; sketch changes take what room is left, newest first, within 50 notes and the answer's size", () => {
    const comments = notesOf(48, 10, "c"), sketch = notesOf(5, 1000, "d");
    const out = fitBoardNotes(comments, sketch, place);
    expect(out.notes).toHaveLength(WORK_FEEDBACK_LIMITS.notes);
    expect(out.notes.filter((n) => n.text.startsWith("c"))).toHaveLength(48);
    expect(out.notes.filter((n) => n.text.startsWith("d")).map((n) => n.text)).toEqual(["d 4", "d 3"]);
    expect(fitBoardNotes(notesOf(60, 10, "c"), sketch, place).notes.every((n) => n.text.startsWith("c"))).toBe(true);
    // Long comments that fill the answer keep every place they would have alone, however new the changes; changes take the rest.
    const long = Array.from({ length: 20 }, (_, i): FeedbackNote => ({ id: `n${i.toString(16).padStart(16, "0")}`, text: "x".repeat(490), at: i }));
    const full = fitBoardNotes(long, sketch, place);
    expect(full.notes.filter((n) => n.text.startsWith("x"))).toEqual(fitFeedback(long, place).notes);
    expect(full.notes.length).toBeGreaterThan(fitFeedback(long, place).notes.length);
    expect(JSON.stringify(full).length).toBeLessThanOrEqual(WORK_FEEDBACK_LIMITS.answerChars);
  });

  it("boardFeedback brings them home with the board open here and a record of the sketch; without either, only the comments", () => {
    const a = arrived();
    const doc = edit(a.doc, [{ op: "update", id: a.byText(a.doc, "Sign up"), patch: { text: "Join free" } }]);
    const entries = [{ id: "t:aaaaaaaa", value: newThread(a.frame, ASHA, "Feels long", 10) as Note }];
    const input = { book: [a.entry], board: BOARD, entries, doc, records: [a.record] };
    expect(must(boardFeedback("p1", input)).notes.map((n) => n.text)).toEqual(["Renamed “Sign up” to “Join free”", "Feels long"]);
    expect(must(boardFeedback("p1", { ...input, records: [] })).notes.map((n) => n.text)).toEqual(["Feels long"]);
    expect(must(boardFeedback("p1", { ...input, doc: null })).notes.map((n) => n.text)).toEqual(["Feels long"]);
    expect(JSON.stringify(boardFeedback("p1", input))).not.toMatch(/Asha|u_asha/);
  });
});

// ------------------------------------------------------------------ reading and Done, over a faked host

function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}
function fakeCollab() {
  const kv = fakeKv();
  const opened: string[] = [];
  const opts: CollabRoomOptions<unknown>[] = [];
  const closed: string[] = [];
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => SCOPE, onScope: () => () => {}, workspace: () => SCOPE.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = {
    scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(),
    room: (async (name: string, o: CollabRoomOptions<unknown> = {}) => {
      opened.push(name); opts.push(o);
      const r = await createCollabRoom(host, name, o);
      const close = r.close.bind(r);
      r.close = () => { closed.push(name); close(); };
      return r;
    }) as MiniCollab["room"],
  };
  return { collab, kv, opened, opts, closed };
}
/** Put `doc` in the shared board's room, frame-relative as Canvas writes it, the way another person's Canvas left it. */
async function seedBoard(collab: MiniCollab, doc: Doc) {
  const r = await collab.room<Shape, { relativeAfter: number }>("canvas", { validate: validShape });
  await r.batch([{ op: "arr", key: "coords", value: { relativeAfter: 0 } }, ...[...doc].map(([id, shape]) => ({ op: "set" as const, id, value: shape }))]);
  r.close();
}

describe("Done on a change drawn on the sketch", () => {
  async function seeded() {
    const a = arrived();
    const doc = edit(a.doc, [{ op: "update", id: a.byText(a.doc, "Sign up"), patch: { text: "Join free" } }]);
    const f = fakeCollab();
    const kv = fakeKv();
    await kv.set(TRAIL_BOOK_KEY, [a.entry]);
    await kv.set(INSTEP_KEY, { v: 1, arrivals: [a.record] });
    const pane = { collab: f.collab, kv: kv as never, feedbackRoom: null, doc };
    const read = async () => must(await readBoardFeedback("p1", pane), "feedback");
    return { a, f, kv, pane, read };
  }

  it("is kept on this device and comes back as answered; the board does not change, so the answer says not marked; Undo takes it back", async () => {
    const { f, kv, pane, read } = await seeded();
    const [n] = (await read()).notes;
    const id = must(n, "note").id;
    expect(n?.answered).toBeUndefined();
    f.opened.length = 0;
    expect(await markBoardNote({ project: "p1", id, done: true }, pane)).toBe(false);
    // No room was opened to mark it: there is no thread.
    expect(f.opened).toEqual([]);
    expect(readSketchDone(kv.store.get(SKETCH_DONE_KEY))).toEqual([id]);
    expect((await read()).notes).toEqual([{ id, text: "Renamed “Sign up” to “Join free”", at: SENT_AT, answered: true }]);
    expect(await markBoardNote({ project: "p1", id, done: false }, pane)).toBe(false);
    expect(readSketchDone(kv.store.get(SKETCH_DONE_KEY))).toEqual([]);
    expect((await read()).notes[0]?.answered).toBeUndefined();
  });

  it("an id that is not a change on the sketch now is not kept, and another project reaches nothing", async () => {
    const { kv, pane, read } = await seeded();
    const id = must((await read()).notes[0]).id;
    expect(await markBoardNote({ project: "p1", id: "n0000000000000000", done: true }, pane)).toBe(false);
    expect(await markBoardNote({ project: "p2", id, done: true }, pane)).toBe(false);
    expect(kv.store.has(SKETCH_DONE_KEY)).toBe(false);
    // Without the board open here and with nothing of it in its room (its frame is gone), nothing is on the sketch to keep.
    expect(await markBoardNote({ project: "p1", id, done: true }, { ...pane, doc: null })).toBe(false);
    expect(kv.store.has(SKETCH_DONE_KEY)).toBe(false);
  });

  it("the store keeps well-formed ids only, each once, the newest", () => {
    let list: string[] = [];
    for (let i = 0; i < SKETCH_CHANGE_LIMITS.done + 5; i++) list = keepSketchDone(list, `n${i.toString(16).padStart(16, "0")}`, true).ids;
    expect(list).toHaveLength(SKETCH_CHANGE_LIMITS.done);
    expect(readSketchDone({ v: 1, ids: ["n0000000000000001", "bad", 4, "n0000000000000001"] })).toEqual(["n0000000000000001"]);
    expect(readSketchDone({ ids: ["n0000000000000001"] })).toEqual([]);
    expect(keepSketchDone(["n0000000000000001"], "n0000000000000001", false)).toEqual({ v: 1, ids: [] });
  });
});

describe("from any board: the shared board's room read without joining it", () => {
  async function seeded() {
    const a = arrived();
    const doc = edit(a.doc, [{ op: "update", id: a.byText(a.doc, "Sign up"), patch: { text: "Join free" } }]);
    const f = fakeCollab();
    await seedBoard(f.collab, doc);
    const kv = fakeKv();
    await kv.set(TRAIL_BOOK_KEY, [a.entry]);
    await kv.set(INSTEP_KEY, { v: 1, arrivals: [a.record] });
    f.opened.length = 0; f.opts.length = 0; f.closed.length = 0;
    return { a, doc, f, kv, pane: { collab: f.collab, kv: kv as never, feedbackRoom: null, doc: null } };
  }

  it("with no board open here, opens the shared board's room with presence off, brings the changes home and closes it", async () => {
    const { f, pane } = await seeded();
    const out = must(await readBoardFeedback("p1", pane));
    expect(out.notes.map((n) => n.text)).toEqual(["Renamed “Sign up” to “Join free”"]);
    // Dated by the shape's last write as its room keeps it, not when it was sent.
    expect(must(out.notes[0]).at).toBeGreaterThan(SENT_AT);
    expect(f.opened).toEqual(["canvas", FEEDBACK_ROOM]);
    expect(f.opts.every((o) => o.presenceMs === 0)).toBe(true);
    expect(f.closed.sort()).toEqual(["canvas", FEEDBACK_ROOM].sort());
  });

  it("with the board open here, uses it and opens no second board room", async () => {
    const { doc, f, pane } = await seeded();
    const out = must(await readBoardFeedback("p1", { ...pane, doc }));
    expect(out.notes.map((n) => n.text)).toEqual(["Renamed “Sign up” to “Join free”"]);
    expect(f.opened).not.toContain("canvas");
  });

  it("a board room that never settles, or of another scope, gives the comments only, without an error", async () => {
    const { a, f, kv } = await seeded();
    const seed = await f.collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0 });
    await seed.batch([{ op: "set", id: "t:aaaaaaaa", value: newThread(a.frame, ASHA, "Feels long", 10) as Note }]);
    seed.close();
    const stuck = { scope: SCOPE, status: "loading", entries: () => [], arrangement: () => ({}), subscribe: () => () => {}, close: vi.fn() };
    const collab: MiniCollab = { ...f.collab, room: ((name: string, o: CollabRoomOptions<unknown>) => (name === "canvas" ? Promise.resolve(stuck) : f.collab.room(name, o))) as MiniCollab["room"] };
    const out = must(await readBoardFeedback("p1", { collab, kv: kv as never, feedbackRoom: null, doc: null }));
    expect(out.notes.map((n) => n.text)).toEqual(["Feels long"]);
    expect(stuck.close).toHaveBeenCalled();
    const elsewhere = { ...stuck, scope: { ...SCOPE, key: "other" }, status: "live" };
    const other: MiniCollab = { ...f.collab, room: ((name: string, o: CollabRoomOptions<unknown>) => (name === "canvas" ? Promise.resolve(elsewhere) : f.collab.room(name, o))) as MiniCollab["room"] };
    expect(must(await readBoardFeedback("p1", { collab: other, kv: kv as never, feedbackRoom: null, doc: null })).notes.map((n) => n.text)).toEqual(["Feels long"]);
  }, 5000);

  it("Done on a change drawn on the sketch works with no board open here, and writes nothing to the board's room", async () => {
    const { f, kv, pane } = await seeded();
    const id = must((await readBoardFeedback("p1", pane))?.notes[0]).id;
    const before = JSON.stringify([...kv.store]);
    const board = JSON.stringify([...f.kv.store]);
    expect(await markBoardNote({ project: "p1", id, done: true }, pane)).toBe(false);
    expect(readSketchDone(kv.store.get(SKETCH_DONE_KEY))).toEqual([id]);
    expect(JSON.stringify([...kv.store])).not.toEqual(before);
    expect(JSON.stringify([...f.kv.store])).toEqual(board);
    expect(must(await readBoardFeedback("p1", pane)).notes[0]?.answered).toBe(true);
  });
});

describe("in Canvas (Labs, Trail)", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  type OnCall = (name: string, args: unknown, from: { appId: string }) => unknown;
  let served: Map<string, { onCall?: OnCall }>;
  let f: ReturnType<typeof fakeCollab>;
  const mount = async () => { await act(async () => { render(<App />, root); }); await tick(60); };
  const sent = () => ({ handoff: { v: 1, id: "bld12345abc", at: Date.now(), from: "builder", title: "Launch tracker", groups: ARRIVAL.groups, screen: SCREEN, back: { project: "p1" } } });

  beforeEach(() => {
    mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true };
    f = fakeCollab();
    mocks.collab = f.collab; mocks.kv = fakeKv();
    served = new Map();
    mocks.link = {
      provide: (id: string, opts: { onCall?: OnCall }) => { served.set(id, opts); return { publish() {}, signal() {}, close: () => { served.delete(id); } }; },
      consume: (id: string) => ({ status: { link: id, state: "down", reason: "no_provider" }, on: () => () => {}, call: async () => null, close: () => {} }),
    };
  });
  afterEach(() => { render(null, root); });

  it("a button someone renamed on the board comes home as a note, dated by its edit and with nothing about who", async () => {
    await mount();
    await act(async () => { for (const cb of mocks.listeners.get("command") ?? []) cb({ name: "view.params", args: sent() }); });
    await tick(80);
    const canvas = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    const signUp = must(canvas.entries().find((e) => (e.value as BoxShape).text === "Sign up"), "Sign up");
    await canvas.patch(signUp.id, { text: "Join free" } as Partial<Shape>, signUp.value);
    const edited = must(canvas.get(signUp.id)).at;
    canvas.close();
    // Open Canvas again, so its own board holds what was written.
    render(null, root);
    await mount();
    let out: { notes: FeedbackNote[] } | undefined;
    await act(async () => { out = (await served.get("work.feedback.canvas")?.onCall?.("notes", { project: "p1" }, { appId: "dev.mini.builder" })) as typeof out; });
    expect(out?.notes.map((n) => [n.text, n.at])).toEqual([["Renamed “Sign up” to “Join free”", edited]]);
    expect(JSON.stringify(out)).not.toContain(signUp.id);
  });

  it("with the lab off, serves nothing", async () => {
    mocks.settings = {};
    await mount();
    expect(served.has("work.feedback.canvas")).toBe(false);
  });
});
