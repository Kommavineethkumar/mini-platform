// Things of other apps as cards (things.ts, thingDraw.ts): one field on an ordinary rectangle, read strictly, with what may not go on
// a shared board taken off, and drawn the same on the canvas and in an exported picture.
import { describe, expect, it, vi } from "vitest";
import { boardWords } from "../src/boardWords";
import { copiedWords, pasteOps, readShapes, takeShapes, wordsOf, writeShapes } from "../src/boardClipboard";
import { BOARD_APP, canBeTask } from "../src/boardTasks";
import { exportSvg } from "../src/exportSvg";
import { outline, type TaskEntry } from "../src/liveboard";
import { target, shapeDetails } from "../src/annotate";
import { transact, validShape, type BoxShape, type Doc, type DocOp, type Shape, type ShapeId } from "../src/model";
import { draw } from "../src/render";
import { reshapable } from "../src/reshape";
import { layerName, shapeName } from "../src/review";
import { inOneLine } from "../src/LayerRename";
import { Layout } from "../src/spatial";
import {
  nextState, oneTitle, openThing, opensIn, readThing, splitThings, THING_CARD, THING_KINDS, thingCards, thingFace, thingKey, thingName, thingOf, THINGS, whereFrom,
  type KnownThing, type Thing, type ThingState,
} from "../src/things";
import { connector, FIXED_MEASURE, FIXED_PALETTE, recorder, rect, sceneOf } from "./fixtures/boards";

vi.stubGlobal("Path2D", class { roundRect() {} arc() {} ellipse() {} });
const TASK: Thing = { kind: "task", id: "tsk_1", title: "Fix login" }, NOTE: Thing = { kind: "note", id: "n_1", title: "Plan" };
const EVENT: Thing = { kind: "event", id: "ev_1", day: "2026-12-28", title: "Standup" }, FILE: Thing = { kind: "file", path: "papers/a.pdf", title: "a.pdf" };
const ALL = [TASK, NOTE, EVENT, FILE];
const card = (thing: unknown, o: Partial<BoxShape> = {}): BoxShape => rect({ w: THING_CARD.w, h: THING_CARD.h, fill: "neutral", stroke: "neutral", text: "Stored", ...o, thing });
const id = (n: number) => `c:${n}` as ShapeId;
const known = (o: Partial<KnownThing> = {}): KnownThing => ({ is: "known", title: "Fix login", line: "Ben · Due today", state: "Doing", ...o });
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

describe("what is stored", () => {
  it("reads each kind, and nothing else as a thing", () => {
    for (const t of ALL) expect(thingOf(card(t), false)).toEqual(t);
    expect(readThing({ ...TASK, later: 3 })).toEqual(TASK);
    expect(readThing({ ...TASK, place: { workspace: "ws_1", project: "p", name: "x" } })).toEqual({ ...TASK, place: { workspace: "ws_1", project: "p" } });
    for (const bad of [null, "x", [], {}, { kind: "task" }, { ...TASK, kind: "poster" }, { ...TASK, kind: "constructor" }, { ...TASK, id: "" }, { ...TASK, id: "a\nb" }, { ...TASK, id: "x".repeat(201) }, { ...TASK, title: "" }, { ...TASK, title: "a\nb" }, { ...TASK, title: "x".repeat(201) },
      { ...EVENT, day: "28 Dec" }, { ...EVENT, day: "2026-13-40" }, { ...FILE, path: "../a" }, { ...FILE, path: "a/../b" }, { ...FILE, path: " a" }, { ...FILE, path: "x".repeat(1025) }, { ...TASK, place: "here" }, { ...TASK, place: {} }])
      expect(readThing(bad), JSON.stringify(bad)?.slice(0, 60)).toBeNull();
  });
  it("is only ever on a rectangle; a malformed one leaves the shape standing, and a connector takes none", () => {
    expect(thingOf(card(TASK, { kind: "sticky" }), false)).toBeNull();
    expect(validShape("c:1", card(TASK))).toBeNull();
    expect(validShape("c:1", card({ kind: "poster" }))).toBeNull();
    expect(validShape("c:1", { ...connector(), thing: TASK })).toMatch(/no thing/);
  });
  it("makes a neutral box with the title for each, in rows, that a copy and a paste keep whole", () => {
    const made = thingCards([TASK, NOTE, EVENT, FILE, TASK]);
    expect([...made.doc.values()].map((s) => (s as BoxShape).text)).toEqual(["Fix login", "Plan", "Standup", "a.pdf", "Fix login"]);
    expect(made.doc.get(id(5))).toMatchObject({ kind: "rect", x: 0, y: THING_CARD.h + THING_CARD.apart, fill: "neutral" });
    for (const [k, s] of made.doc) expect(validShape(k, s)).toBeNull();
    const back = must(readShapes(writeShapes(must(takeShapes(made.doc, [id(2)])))));
    expect(copiedWords(back)).toBe("Copied 1 shape.");
    let n = 0;
    const { ops } = pasteOps(new Layout(), back, { x: 0, y: 0 }, () => `z:${++n}` as ShapeId);
    const [op] = ops, doc: Doc = transact(new Map(), ops).doc;
    expect(op?.op === "create" && thingOf(op.shape, false)).toEqual(NOTE);
    const gone = transact(doc, [{ op: "delete", id: must(op).id }]);
    expect(thingOf(transact(gone.doc, gone.inverse).doc.get(must(op).id), false)).toEqual(NOTE);
  });
  it("keeps a title to one line of two hundred", () => {
    expect(oneTitle("  a\n b\t c ")).toBe("a b c");
    expect(oneTitle("")).toBe("Untitled");
    expect(readThing({ ...TASK, title: oneTitle("😀".repeat(200)) })).not.toBeNull();
  });
});

describe("on a board other people can open", () => {
  const here = { workspace: "ws_1", project: "p1" };
  const create = (thing: unknown): DocOp => ({ op: "create", id: id(1), shape: card(thing) as Shape });
  it("keeps a task of its own Board, and leaves a plain box of anything else", () => {
    for (const t of [TASK, { ...TASK, place: here }]) { const ops = [create(t)]; expect(splitThings(ops, here)).toBe(ops); }
    for (const t of [NOTE, EVENT, FILE, { ...TASK, place: { workspace: "ws_1" } }, { ...TASK, place: { workspace: "ws_2", project: "p1" } }]) {
      const [op] = splitThings([create(t)], here), shape = op?.op === "create" ? op.shape : null;
      expect(shape).toMatchObject({ kind: "rect", text: "Stored" });
      expect(shape).not.toHaveProperty("thing");
    }
  });
  it("takes it off an update too, and drops one that said nothing more; taking a thing off is left alone", () => {
    expect(splitThings([{ op: "update", id: id(1), patch: { thing: NOTE, x: 4 } }], here)).toEqual([{ op: "update", id: id(1), patch: { x: 4 } }]);
    expect(splitThings([{ op: "update", id: id(1), patch: { thing: NOTE } }], here)).toEqual([]);
    const off: DocOp[] = [{ op: "update", id: id(1), patch: { thing: undefined } }, { op: "delete", id: id(2) }];
    expect(splitThings(off, here)).toBe(off);
  });
  it("keeps every kind on the person's own board, and still nothing that does not read", () => {
    const ops = ALL.map(create);
    expect(splitThings(ops, null)).toBe(ops);
    expect(splitThings([create({ kind: "poster" })], null)[0]).not.toHaveProperty("shape.thing");
  });
  it("reads by the same rule, so what another build wrote there is a plain box", () => {
    expect(ALL.map((t) => !!thingOf(card(t), true))).toEqual([true, false, false, false]);
  });
});

describe("the kinds", () => {
  it("open where each app reads its params", () => {
    expect(THINGS.task.app).toBe(BOARD_APP);
    expect(ALL.map((t) => openThing(t, null))).toEqual([
      { app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" } }, { app: "dev.mini.notes", view: "main", params: { noteId: "n_1" } },
      { app: "dev.mini.schedule", view: "main", params: { eventId: "ev_1", day: "2026-12-28" } }, { app: "dev.mini.files", view: "main", params: { path: "papers/a.pdf" } },
    ]);
  });
  it("open a file in Tables or Reader only where that is installed", () => {
    const has = new Set(["tables.open.v1", "reader.open.v1"]), sheet: Thing = { kind: "file", path: "costs.XLSX", title: "costs.XLSX" };
    expect([openThing(FILE, has).app, opensIn(FILE, has), opensIn(FILE, new Set()), openThing(sheet, has).app, opensIn(sheet, null)]).toEqual(["dev.mini.reader", "Reader", "Files", "dev.mini.tables", "Files"]);
    expect(openThing({ kind: "file", path: "a.txt", title: "a.txt" }, has).app).toBe("dev.mini.files");
  });
  it("tells the same thing from another day, workspace or project", () => {
    const keys = [...ALL, { ...EVENT, day: "2026-12-29" }, { ...TASK, place: { workspace: "w" } }, { ...TASK, place: { workspace: "w", project: "p" } }].map((t) => thingKey(t as Thing));
    expect(new Set(keys).size).toBe(keys.length);
    expect(thingKey({ ...TASK, title: "Another" } as Thing)).toBe(thingKey(TASK));
    const at = { workspace: "w", project: "p" };
    expect([whereFrom(TASK, at), whereFrom({ ...TASK, place: { workspace: "w" } }, at), whereFrom({ ...TASK, place: { workspace: "v", project: "p" } }, at)]).toEqual(["here", "project", "workspace"]);
  });
});

describe("in words", () => {
  it("says how each is now, and nothing when it is not known", () => {
    expect(thingName(TASK)).toBe("Task: Fix login, in Board");
    expect(thingName(TASK, known({ title: "Fix the login" }))).toBe("Task: Fix the login, Doing, in Board");
    expect(thingName(NOTE, { is: "gone" })).toBe("Note: Plan, no longer in Notes");
    expect(thingName(NOTE, { is: "unread", why: "Notes can't be read now" })).toBe("Note: Plan, Notes can't be read now");
    expect(THING_KINDS.map((k) => THINGS[k].gone)).toEqual(["No longer in Board", "No longer in Notes", "Not in Schedule around this day", "No longer in Files"]);
  });
  it("keeps the last title under why it cannot be read, without a state that may be old", () => {
    const now = nextState(known({ title: "New name" }), { is: "unread", why: "Board can't be read now" });
    expect(thingFace(TASK, now)).toEqual({ kind: "task", title: "New name", line: "Board can't be read now", gone: false });
    expect(nextState(now, { is: "unread", why: "Board is not installed" })).toMatchObject({ was: { title: "New name" } });
    expect(nextState(now, { is: "gone" })).toEqual({ is: "gone" });
  });
  it("names the shape by what is stored alone, wherever the Agent or a copy reads it", () => {
    expect(layerName(card(TASK))).toBe("Task: Fix login, in Board");
    expect(shapeName(card(TASK))).toBe("Task: Fix login, in Board");
    expect(wordsOf({ doc: new Map([[id(1), card(TASK)]]), top: [id(1)] })).toBe("Stored");
    expect(shapeDetails(target(id(1), card(TASK), { x: 0, y: 0, w: 1, h: 1 }))).toContain("Text: Stored");
    const layout = new Layout(new Map([[id(1), card(TASK) as Shape]]));
    expect(JSON.stringify(boardWords({ doc: layout.doc, tree: layout.tree, bounds: (i) => layout.bounds(i), sourceOf: () => null, frameName: () => "" }, [id(1)], {} as never))).not.toMatch(/Doing|Ben/);
    const frame = id(9), doc: Doc = new Map<ShapeId, Shape>([[frame, rect({ kind: "frame", w: 900, h: 900 })], [id(1), card(TASK, { parent: { id: frame, pos: "V" } })]]);
    expect(outline({ frame: [frame], steps: {} } as unknown as TaskEntry, doc, () => "Asha")).toBe("- Stored (Asha)");
  });
  it("is no shape to change, name in a list or make a task from", () => {
    expect([reshapable(card(TASK)), inOneLine(card(TASK)), canBeTask(card(TASK)), canBeTask(card(NOTE))]).toEqual([false, false, false, false]);
    expect([reshapable(card(undefined)), inOneLine(card(undefined)), canBeTask(card(undefined))]).toEqual([true, true, true]);
  });
});

describe("how it is drawn", () => {
  const board = (thing: unknown = TASK, o: Partial<BoxShape> = {}): Doc => new Map([[id(1), card(thing, o) as Shape]]);
  const now = (state: ThingState, t: Thing = TASK, shared = false) => ({ shared, states: new Map([[thingKey(t), state]]) });
  const calls = (doc: Doc, over = {}, zoom = 1) => { const r = recorder(); draw(r.g, sceneOf(new Layout(doc), over), { x: 0, y: 0, zoom }, { w: 900, h: 700, dpr: 1 }, FIXED_PALETTE); return r.calls; };
  const said = (doc: Doc, over = {}, zoom = 1) => calls(doc, over, zoom).filter((c) => c.op === "fillText").map((c) => String(c.args[0]));
  const svg = (doc: Doc, things: ReturnType<typeof now> | null = null) => exportSvg(doc, { kind: "board" }, { palette: FIXED_PALETTE, text: FIXED_MEASURE, things }) ?? "";

  it("shows the stored title and the app alone until it is known, then the line and the state", () => {
    expect(said(board())).toEqual(["Fix login", "Board"]);
    expect(said(board(), { things: now(known()) })).toEqual(["Fix login", "Ben · Due today", "Doing", "Board"]);
    expect(svg(board())).not.toContain("Doing");
    expect(svg(board(), now(known()))).toContain(">Doing</text>");
  });
  it("says that it is gone in words, with a dashed edge", () => {
    expect(said(board(), { things: now({ is: "gone" }) })).toEqual(["Fix login", "No longer in Board", "Board"]);
    expect(calls(board(), { things: now({ is: "gone" }) }).filter((c) => c.op === "setLineDash").some((c) => (c.args[0] as number[]).length === 2)).toBe(true);
    expect(svg(board(), now({ is: "gone" }))).toContain("stroke-dasharray");
    expect(svg(board())).not.toContain("stroke-dasharray");
  });
  it("cuts a long title to two lines and a long line to one, each ending in an ellipsis", () => {
    const words = said(board({ ...TASK, title: "Fix the login that sends everyone back to the start again on Safari and on phones" }), { things: now(known({ title: "", line: "Benjamin of the platform team · Was due Mon, 1 Dec" }), TASK) });
    expect(words).toHaveLength(5);
    expect(words[1]).toMatch(/…$/);
    expect(words[2]).toMatch(/…$/);
  });
  it("lays its words out again for another size, and leaves out what has no room", () => {
    expect(said(board(TASK, { h: 60 }), { things: now(known()) })).toEqual(["Fix login", "Ben · Due today"]);
    expect(said(board(TASK, { w: 110 }), { things: now(known()) })).not.toContain("Board");
    expect(said(board(TASK, { w: 40 }), { things: now(known()) })).toEqual(["Stored"]);
  });
  it("draws no words when they are too small to read", () => expect(said(board(), { things: now(known()) }, 0.25)).toEqual([]));
  it("draws a plain box with the words where a browser cannot paint cards, and for a note on a shared board", () => {
    expect(said(board(NOTE), { things: now(known(), NOTE, true) })).toEqual(["Stored"]);
    vi.stubGlobal("Path2D", undefined);
    try { expect(said(board())).toEqual(["Stored"]); } finally { vi.stubGlobal("Path2D", class { roundRect() {} arc() {} ellipse() {} }); }
  });
  it("writes nothing a person wrote as markup", () => {
    const out = svg(board({ ...TASK, title: `<script>"x"&'y'</script>` }), now(known({ title: "", line: "<b>hi</b>" })));
    expect(out).not.toMatch(/<script|<b>/);
    expect(out).toContain("&lt;b&gt;hi");
  });
});
