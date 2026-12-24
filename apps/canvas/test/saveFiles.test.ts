// Save to Files without a screen: what counts as a change of the board, how a kept file stands to it, and the words for that.
import { describe, expect, it } from "vitest";
import { copyOf, keepCopy, readCopies } from "../src/copies";
import type { ExportScope } from "../src/exportScope";
import type { Doc, Shape, ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { drawnOf, drawnWith, fileCopy, fileName, fileScope, filesProblem, firstKind, isClear, readKept, readLook, savedWords, slidesWord, standingOf, standingWords, startName, type FileKind } from "../src/saveFiles";

const id = (n: number) => `s:${n}` as ShapeId;
const box = (o: object): Shape => ({ kind: "rect", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 100, h: 50, rot: 0, fill: "neutral", stroke: "neutral", ...o }) as Shape;
const line = (o: object): Shape => ({ kind: "connector", parent: { id: "root", pos: "z" }, from: { shape: id(3), side: "auto" }, to: { shape: id(4), side: "auto" }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral", ...o }) as Shape;
/** Frame "Plan" (2) with a text (3), a note (4) and a line between them (5); outside it a rect (1) and a frame "Next" (6). */
const base = (): Map<ShapeId, Shape> => new Map<ShapeId, Shape>([
  [id(1), box({ parent: { id: "root", pos: "a" }, x: 900 })],
  [id(2), box({ kind: "frame", x: 200, y: 100, w: 400, h: 300, text: "Plan", parent: { id: "root", pos: "b" } })],
  [id(3), box({ kind: "text", x: 10, y: 10, text: "Hello", parent: { id: id(2), pos: "a" } })],
  [id(4), box({ kind: "sticky", x: 200, y: 150, parent: { id: id(2), pos: "b" } })],
  [id(5), line({ parent: { id: id(2), pos: "c" } })],
  [id(6), box({ kind: "frame", x: 200, y: 900, w: 400, h: 300, text: "Next", parent: { id: "root", pos: "c" } })],
]);
const FRAME: ExportScope = { kind: "frame", id: id(2) }, BOARD: ExportScope = { kind: "board" };
const drawn = (doc: Doc, scope: ExportScope = FRAME, kind: FileKind = "picture") => drawnOf(new Layout(doc), scope, kind);
/** The board with these shapes changed; null takes one away. */
const but = (changes: Record<number, object | null>, doc = base()): Doc => {
  for (const [n, c] of Object.entries(changes)) { const at = id(Number(n)), was = doc.get(at); if (c === null) doc.delete(at); else doc.set(at, { ...(was ?? box({})), ...c } as Shape); }
  return doc;
};

describe("what the board showed", () => {
  it("is the same for the same board, whatever order its shapes and their fields were read in", () => {
    const turned = new Map([...base()].reverse().map(([k, s]) => [k, Object.fromEntries(Object.entries(s).reverse()) as unknown as Shape]));
    for (const scope of [FRAME, BOARD]) expect(drawn(turned, scope)).toBe(drawn(base(), scope));
    expect(drawn(base())).toMatch(/^1:4:[0-9a-f]{16}$/);
  });
  it.each<[string, Record<number, object | null>]>([
    ["moves", { 3: { x: 11 } }], ["is resized", { 3: { w: 101 } }], ["is turned", { 4: { rot: 0.1 } }], ["is edited", { 3: { text: "Hello there" } }],
    ["is recoloured", { 4: { fill: "ok" } }], ["is deleted", { 4: null }], ["is added", { 7: { parent: { id: id(2), pos: "d" } } }],
    ["is brought to the front", { 3: { parent: { id: id(2), pos: "bb" } } }], ["is another kind", { 4: { kind: "ellipse" } }],
    ["is a line drawn another way", { 5: { line: "dashed" } }], ["is a line to somewhere else", { 5: { to: { x: 5, y: 5 } } }],
    ["is the frame, renamed", { 2: { text: "Plan B" } }], ["is the frame, wider", { 2: { w: 500 } }], ["is the frame, clipping", { 2: { clip: true } }],
  ])("changes when a shape in it %s", (_what, change) => {
    expect(drawn(but(change))).not.toBe(drawn(base()));
    expect(drawn(but(change), BOARD)).not.toBe(drawn(base(), BOARD));
  });
  it("does not change for anything outside the frame, or for what a picture does not show", () => {
    const was = drawn(base());
    for (const change of [{ 1: { x: 5 } }, { 1: null }, { 6: { text: "Later" } }, { 9: { x: 77 } }, { 2: { x: 999, y: -40 } }, { 2: { notes: "Say hello", skip: true } }, { 3: { source: { kind: "page", url: "https://a.co" } } }] as Record<number, object | null>[]) {
      expect(drawn(but(change))).toBe(was);
    }
    // An absent field and an empty one are drawn alike.
    expect(drawn(but({ 4: { text: "", clip: false } }))).toBe(was);
  });
  it("leaves out a line to a shape that is not in the picture", () => {
    const out = but({ 5: { to: { shape: id(1), side: "auto" } } });
    expect(drawn(out)).toBe(drawn(but({ 5: null })));
    // A slide shows the part of that line over the frame, so there the other end counts.
    expect(drawn(but({ 1: { x: 950 } }, new Map(out)), FRAME, "slides")).not.toBe(drawn(out, FRAME, "slides"));
  });
  it("of slides is about the frames shown: their order, their notes and nothing between them", () => {
    const was = drawn(base(), BOARD, "slides");
    expect(drawn(but({ 1: { x: 5, text: "aside" } }), BOARD, "slides")).toBe(was);
    expect(drawn(but({ 2: { notes: "Say hello" } }), BOARD, "slides")).not.toBe(was);
    expect(drawn(but({ 6: { skip: true } }), BOARD, "slides")).not.toBe(was);
    expect(drawn(but({ 6: { parent: { id: "root", pos: "aa" } } }), BOARD, "slides")).not.toBe(was);
  });
  it("is nothing when there is nothing to draw", () => {
    expect(drawn(new Map())).toBeNull();
    expect(drawn(but({ 2: null }))).toBeNull();
    expect(drawn(but({ 2: null, 6: null }), BOARD, "slides")).toBeNull();
  });
  it("is quick for 2,000 shapes", () => {
    const doc = new Map<ShapeId, Shape>();
    for (let n = 0; n < 2000; n++) doc.set(id(n), box({ kind: "sticky", x: (n % 50) * 120, y: Math.floor(n / 50) * 120, text: `Note ${n} with a few words on it`, parent: { id: "root", pos: `a${String(n).padStart(4, "0")}5` } }));
    const layout = new Layout(doc), from = performance.now();
    expect(drawnOf(layout, BOARD, "picture")).toMatch(/^1:2000:/);
    // Around 10 ms on a laptop; the room is for a busy machine.
    expect(performance.now() - from).toBeLessThan(250);
  });
  it("keeps a see-through ground beside it", () => {
    expect(isClear(drawnWith("1:2:ab", true))).toBe(true);
    expect(isClear(drawnWith("1:2:ab", false))).toBe(false);
    expect(isClear(undefined)).toBe(false);
  });
});

const kept = { path: "Pictures/Plan.png", name: "Plan.png", revision: "10-aaaaaaaaaaaaaaaa" };
const record = (scope: ExportScope = FRAME, kind: FileKind = "picture", at = 1000) => fileCopy({ id: `${kind}${at}`, board: "b", workspace: "w", scope, kind, kept, drawn: "1:4:x", at });

describe("how a kept file stands", () => {
  const copy = record() ?? undefined;
  it("is one of five", () => {
    expect(standingOf(undefined, "x", null).is).toBe("new");
    expect(standingOf(copy, "1:4:x", { exists: true, revision: kept.revision }).is).toBe("same");
    expect(standingOf(copy, "1:4:y", { exists: true, revision: kept.revision }).is).toBe("changed");
    expect(standingOf(copy, "1:4:x", { exists: true, revision: "11-aaaaaaaaaaaaaaaa" }).is).toBe("theirs");
    expect(standingOf(copy, "1:4:x", { exists: false }).is).toBe("gone");
    // Never taken for its own when Files did not say which file it is.
    expect(standingOf(copy, "1:4:x", { exists: true }).is).toBe("theirs");
    expect(standingOf(copy, "1:4:x", null).is).toBe("gone");
  });
  it("is said in plain words", () => {
    const at = (is: "same" | "changed" | "theirs" | "gone", said: string, of: "board" | "frame" = "board") => standingWords({ is, copy: copy as never }, of, () => said);
    expect(at("changed", "2 h ago")).toBe("Saved 2 hours ago. The board has changed since.");
    expect(at("changed", "1 h ago", "frame")).toBe("Saved 1 hour ago. The frame has changed since.");
    expect(at("same", "Just now")).toBe("This is up to date. Saved just now.");
    expect(at("same", "5 min ago")).toBe("This is up to date. Saved 5 min ago.");
    expect(at("same", "Dec 24")).toBe("This is up to date. Saved on Dec 24.");
    expect(at("theirs", "x")).toContain("changed after it was saved here");
    expect(at("gone", "x")).toContain("moved, renamed or deleted");
    expect([slidesWord(1), slidesWord(4)]).toEqual(["1 slide", "4 slides"]);
    expect(savedWords("Plan.png", false)).toBe("Saved to Files as Plan.png");
  });
});

describe("the record", () => {
  it("is of a frame or the board, survives the book, and holds no words of the board", () => {
    const one = record(), all = record(BOARD, "slides");
    if (!one || !all) throw new Error("no record");
    const back = readCopies(JSON.parse(JSON.stringify(keepCopy(keepCopy([], one).copies, all))));
    expect(back).toEqual([one, all]);
    expect(copyOf(back, id(2), "picture")?.ref).toBe("Pictures/Plan.png");
    expect(copyOf(back, null, "slides")?.stamp).toBe(kept.revision);
    expect(one.lines).toEqual([]);
    expect(record({ kind: "selection", ids: [id(1)] })).toBeNull();
  });
  it("opens on the kind that was kept last, and on a picture where there are no slides", () => {
    const both = [record(FRAME, "picture", 5), record(FRAME, "slides", 9)].flatMap((c) => c ?? []);
    expect(firstKind(both, FRAME, 1)).toBe("slides");
    expect(firstKind(both, FRAME, 0)).toBe("picture");
    expect(firstKind(both, BOARD, 2)).toBe("picture");
    expect(firstKind([record(FRAME, "picture", 10), ...both].flatMap((c) => c ?? []), FRAME, 1)).toBe("picture");
  });
  it("takes one frame picked by hand as that frame", () => {
    expect(fileScope(base(), { kind: "selection", ids: [id(2)] })).toEqual(FRAME);
    expect(fileScope(base(), { kind: "selection", ids: [id(1)] })).toEqual({ kind: "selection", ids: [id(1)] });
    expect(fileScope(base(), { kind: "selection", ids: [id(2), id(6)] })).toEqual({ kind: "selection", ids: [id(2), id(6)] });
  });
});

describe("what Files answers", () => {
  it("is read strictly", () => {
    expect(readKept({ ...kept, more: 1 })).toEqual(kept);
    for (const bad of [null, "x", {}, { ...kept, path: "" }, { ...kept, revision: 4 }, { ...kept, path: "x".repeat(2000) }]) expect(readKept(bad)).toBeNull();
    expect(readLook({ exists: true, revision: "1-a", path: "x" })).toEqual({ exists: true, revision: "1-a" });
    expect(readLook({ exists: true, revision: 4 })).toEqual({ exists: true });
    for (const bad of [null, {}, { exists: "yes" }]) expect(readLook(bad)).toBeNull();
  });
  it("is said plainly when it is a refusal", () => {
    expect(filesProblem({ code: "not_found", message: "No installed app provides files.made.keep.v1 here." }).why).toContain("Update it in the Library");
    // A file may be called anything.
    expect(filesProblem({ code: "not_found", message: "“Call to action.png” is no longer there." })).toEqual({ why: "“Call to action.png” is no longer there.", changed: true });
    expect(filesProblem({ code: "conflict", message: "It was changed." }).changed).toBe(true);
    for (const detail of [{ reason: "no_workspace_folder" }, { detail: { reason: "no_workspace_folder" } }]) expect(filesProblem({ code: "invalid_input", detail }).why).toContain("no folder on this computer");
    expect(filesProblem({ code: "worker_error", message: "Error: No space left on device" }).why).toBe("No space left on device");
    expect(filesProblem(undefined).why).toBe("Could not save to Files. Try again.");
  });
});

it("names a file in one line, with its ending once", () => {
  expect(startName("Launch\n plan\u0000 ")).toBe("Launch plan");
  expect(startName("x".repeat(300))).toHaveLength(100);
  expect(fileName("Launch plan.PNG ", "picture")).toBe("Launch plan.png");
  expect(fileName("v1.2", "slides")).toBe("v1.2.pptx");
});
