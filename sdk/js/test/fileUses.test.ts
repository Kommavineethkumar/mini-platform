// `file.uses` v1: the parsers both sides share, and the two promises they carry. Only Files acting for the person is answered,
// and a call that is sent twice changes nothing the second time.
import { describe, expect, it } from "vitest";
import {
  FILE_USES_LIMITS, fileMoveBatches, findFileUsesProviders, isFilesActor, movedPath, parseFileMoved, parseFileMoves, parseFilePath, parseFileUsedInput, parseFileUses, type FileMove,
} from "../src/fileUses";

const use = (o: Record<string, unknown> = {}) => ({ path: "docs/a.md", id: "n_1", title: "Plan", how: "names", line: "See docs/a.md", open: { view: "main", params: { noteId: "n_1" } }, ...o });
const evil = new Proxy({}, { get() { throw new Error("trap"); }, getPrototypeOf() { throw new Error("trap"); }, ownKeys() { throw new Error("trap"); }, has() { throw new Error("trap"); }, getOwnPropertyDescriptor() { throw new Error("trap"); } });

describe("a path", () => {
  it("is taken as Files writes it, spaces and any language included", () => {
    for (const p of ["a.md", "Pictures/a b.png", "docs/Über/plan (2).md", "x/.env"]) expect(parseFilePath(p)).toBe(p);
  });
  it("is refused when it leaves the workspace, or is no path", () => {
    for (const p of ["", "/etc/passwd", "../a", "a/../b", "./a", "a//b", "a/", "a\\b", "a\nb", "a\u0000", "x".repeat(1025), 4, null, ["a"]]) expect(parseFilePath(p), String(p)).toBeNull();
  });
  it("follows the nearest folder that moved, and never one that only begins like it", () => {
    const moves = [{ from: "docs", to: "papers" }, { from: "docs/old", to: "attic" }];
    expect(movedPath("docs/a.md", moves)).toBe("papers/a.md");
    expect(movedPath("docs/old/a.md", moves)).toBe("attic/a.md");
    expect(movedPath("docs", moves)).toBe("papers");
    expect(movedPath("docs2/a.md", moves)).toBeNull();
  });
});

describe("what a provider reads", () => {
  it("the paths asked about: 1 to 50, all of them good, each once", () => {
    expect(parseFileUsedInput({ paths: ["a.md", "docs", "a.md"], extra: 1 })).toEqual({ paths: ["a.md", "docs"] });
    for (const bad of [undefined, null, [], {}, { paths: [] }, { paths: "a.md" }, { paths: ["a.md", "../b"] }, { paths: Array.from({ length: 51 }, (_, i) => `${i}.md`) }, evil]) expect(parseFileUsedInput(bad)).toBeNull();
  });
  it("the moves: whole or not at all", () => {
    expect(parseFileMoves({ moves: [{ from: "a.md", to: "b.md", extra: 1 }, { from: "c", to: "d/c" }] })).toEqual([{ from: "a.md", to: "b.md" }, { from: "c", to: "d/c" }]);
    for (const bad of [
      undefined, {}, { moves: [] }, { moves: {} }, { moves: [null] }, { moves: [{ from: "a" }] }, { moves: [{ from: "a", to: "a" }] }, { moves: [{ from: "a", to: "../b" }] },
      { moves: [{ from: "a", to: "b" }, { from: "a", to: "c" }] }, { moves: Array.from({ length: 201 }, (_, i) => ({ from: `a${i}`, to: `b${i}` })) }, evil, { moves: [evil] },
    ]) expect(parseFileMoves(bad)).toBeNull();
  });
  it("refuses a call that would change more when it is repeated", () => {
    expect(parseFileMoves({ moves: [{ from: "a", to: "b" }, { from: "b", to: "a" }] })).toBeNull();
    expect(parseFileMoves({ moves: [{ from: "a", to: "b/a" }, { from: "b", to: "c" }] })).toBeNull();
    expect(parseFileMoves({ moves: [{ from: "d/x", to: "y" }, { from: "e", to: "d" }] })).toBeNull();
    expect(parseFileMoves({ moves: [{ from: "a", to: "a/b" }] })).toBeNull();
  });
  it("only Files, with no agent run behind it", () => {
    expect(isFilesActor({ kind: "app", appId: "dev.mini.files" }, undefined)).toBe(true);
    for (const [actor, task] of [[{ kind: "app", appId: "dev.mini.files" }, "run_1"], [{ kind: "app", appId: "dev.mini.reader" }, undefined], [{ kind: "agent", appId: "dev.mini.files" }, undefined], [{ kind: "external" }, undefined], [{ kind: "user" }, undefined], [undefined, undefined]] as const) expect(isFilesActor(actor, task)).toBe(false);
  });
});

describe("moves made one after another", () => {
  const apply = (path: string, calls: FileMove[][], times = 1) => calls.reduce((p, moves) => { for (let i = 0; i < times; i++) p = movedPath(p, moves) ?? p; return p; }, path);
  it("share calls while they do not touch, and leave out what is no move", () => {
    expect(fileMoveBatches([{ from: "a", to: "x/a" }, { from: "b", to: "x/b" }, { from: "c", to: "c" }, { from: "", to: "d" }])).toEqual([[{ from: "a", to: "x/a" }, { from: "b", to: "x/b" }]]);
    expect(fileMoveBatches(Array.from({ length: 450 }, (_, i) => ({ from: `a${i}`, to: `b${i}` }))).map((b) => b.length)).toEqual([200, 200, 50]);
  });
  it("come out right when two files trade names, even if every call is sent twice", () => {
    const calls = fileMoveBatches([{ from: "a", to: "t" }, { from: "b", to: "a" }, { from: "t", to: "b" }]);
    for (const times of [1, 2]) { expect(apply("a", calls, times)).toBe("b"); expect(apply("b", calls, times)).toBe("a"); }
    for (const moves of calls) expect(parseFileMoves({ moves })).toEqual(moves);
  });
});

describe("what Files reads", () => {
  it("keeps every field the spec names, and nothing else", () => {
    expect(parseFileUses({ uses: [use({ extra: 1 })], total: 3, noun: { one: "note", many: "notes" }, more: 1 }, ["docs"])).toEqual({ uses: [use()], total: 3, noun: { one: "note", many: "notes" } });
    expect(parseFileMoved({ changed: 2, noun: { one: "routine", many: "routines" } })).toEqual({ changed: 2, noun: { one: "routine", many: "routines" } });
  });
  it("drops rows it cannot use: another file's, one that opens nowhere, a second one for the same thing and file", () => {
    const bad = [use({ path: "secret/b.md" }), use({ path: "../a" }), use({ id: "" }), use({ title: "" }), use({ how: "eats" }), use({ open: { view: "a b" } }), use({ open: "main" }), null, evil];
    expect(parseFileUses({ uses: [...bad, use(), use({ title: "Again" })], total: 0 }, ["docs/a.md"])).toEqual({ uses: [use()], total: 1 });
    // A count with no row behind it is not believed.
    expect(parseFileUses({ uses: bad, total: 9 }, ["docs/a.md"])).toEqual({ uses: [], total: 0 });
  });
  it("cuts words, and never trusts how things are called", () => {
    const got = parseFileUses({ uses: [use({ title: `A\n${"x".repeat(400)}`, line: 5 })], total: 1, noun: { one: "<b>", many: "Notes!" } }, ["docs"]);
    expect(got?.uses[0]?.title).toHaveLength(FILE_USES_LIMITS.title);
    expect(got?.uses[0]).not.toHaveProperty("line");
    expect(got).not.toHaveProperty("noun");
  });
  it("holds at most 100 rows of a flood", () => {
    expect(parseFileUses({ uses: Array.from({ length: 5000 }, (_, i) => use({ id: `n${i}` })), total: 5000 }, ["docs"])).toMatchObject({ uses: { length: 100 }, total: 5000 });
  });
  it.each([undefined, null, "x", 4, [], {}, { uses: {} }, evil])("nonsense is null, never a throw (%#)", (raw) => {
    expect(parseFileUses(raw, ["a"])).toBeNull();
    expect(parseFileMoved(raw)).toBeNull();
  });
  it("a count that is no count", () => { for (const changed of [-1, 1.5, "2", Number.NaN]) expect(parseFileMoved({ changed })).toBeNull(); });
});

describe("who answers", () => {
  const a = (id: string, o: Record<string, unknown> = {}) => ({ id, appId: `dev.mini.${id.split(".")[0]}`, appName: "Notes", sideEffect: id.includes("used") ? "none" : "local", handler: "worker", ...o });
  it("is read from the catalogue, with the action that follows a move beside it", () => {
    expect(findFileUsesProviders({ actions: [a("notes.file.used.v1"), a("notes.file.moved.v1"), a("canvas.file.used.v1", { appName: "Canvas" }), a("notes.list.v1")] })).toEqual([
      { appId: "dev.mini.canvas", appName: "Canvas", used: "canvas.file.used.v1" },
      { appId: "dev.mini.notes", appName: "Notes", used: "notes.file.used.v1", moved: "notes.file.moved.v1" },
    ]);
  });
  it("leaves out Files itself, actions that need a window, and ones that say they do more", () => {
    expect(findFileUsesProviders([a("files.file.used.v1"), a("x.file.used.v1", { handler: "ui" }), a("y.file.used.v1", { sideEffect: "local" }), a("z.file.moved.v1"), null, 4])).toEqual([]);
    expect(findFileUsesProviders([a("w.file.used.v1"), a("w.file.moved.v1", { sideEffect: "destructive" })])[0]).not.toHaveProperty("moved");
    expect(findFileUsesProviders(evil)).toEqual([]);
  });
});
