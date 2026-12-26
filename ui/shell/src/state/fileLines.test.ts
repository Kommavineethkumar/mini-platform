// Lines of files and notes: what typed words ask for them, what is asked of Files and Notes, and what is said to be left out.
import { describe, expect, it } from "vitest";
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";
import { shownLine, FIRST, MORE, canLook, findLines, holdsPhrase, leftOutWords, linesIn, listed, readLines, type LineGroup, type LinesAsk, type LinesDeps, type LinesFound } from "./fileLines";

const read = (t: string, place?: string) => { const a = readLines(t, place); return a && `${a.phrase}|${a.folder}|${a.files ? "f" : ""}${a.notes ? "n" : ""}${a.quoted ? "q" : ""}${a.sure ? "s" : ""}`; };

describe("what asks for lines", () => {
  it.each([
    ['"terrace"', "terrace||fnqs"], ["“the terrace”", "the terrace||fnqs"], ['"terr', "terr||fnqs"], ['"terrace" i', "terrace||fnqs"], ['"terrace" in ', "terrace||fnqs"],
    ['"terrace" in files', "terrace||fqs"], ['"terrace" in notes', "terrace||nqs"], ['"terrace" in plans', "terrace|plans|fqs"], ['"terrace" in my plans/2027/', "terrace|my plans/2027|fqs"],
    ["lines with terrace", "terrace||fns"], ['lines containing "a terrace"', "a terrace||fns"], ["lines with terrace in plans/", "terrace|plans|fs"],
    ["text terrace in plans/", "terrace|plans|fs"], ["TODO in src/", "TODO|src|f"], ["TODO in ./src/frame", "TODO|src/frame|f"],
  ])("%s", (typed, want) => { expect(read(typed)).toBe(want); });
  it("in one place, the words are enough", () => {
    expect(read("terrace", "files")).toBe("terrace||fs");
    expect(read("terrace in plans/", "files")).toBe("terrace|plans|fs");
    expect(read('"terrace"', "notes")).toBe("terrace||nqs");
    expect(read("terrace", "notes")).toBeNull();
    expect(read('"terrace"', "chats")).toBeNull();
  });
  it.each(["terrace", "in the garden", "lunch in 12/25", "text Sam", "text terrace", "lines with", '"a"', '"terrace" is nice', "keys in .ssh/", "x in ../other/", "a in https://example.com/", "text tools"])("%s stays an ordinary search", (typed) => { expect(readLines(typed)).toBeNull(); });
});

describe("matching", () => {
  it("finds each line in any case, by its number, with every match marked", () => {
    const { lines, more } = linesIn("one\r\n  The Terrace and the terrace\nthree", "terrace", 5);
    expect(more).toBe(false);
    expect(lines.map((l) => [l.n, l.text, l.marks.map(([s, e]) => l.text.slice(s, e))])).toEqual([[2, "The Terrace and the terrace", ["Terrace", "terrace"]]]);
  });
  it("takes the words as they are, never as a pattern", () => { expect(linesIn("a.b\naxb", "a.b", 5).lines.map((l) => l.n)).toEqual([1]); });
  it("brings a match far along a line into sight and keeps the whole line to copy", () => {
    const long = `${"word ".repeat(40)}terrace end`, l = linesIn(long, "terrace", 1).lines[0];
    expect(l?.text.startsWith("…")).toBe(true);
    expect(l?.marks.map(([s, e]) => l.text.slice(s, e))).toEqual(["terrace"]);
    expect(l?.marks[0]?.[0]).toBeLessThan(30);
    expect(l?.whole).toBe(long);
  });
  it("holds a phrase only when it stands there exactly", () => {
    expect(holdsPhrase({ title: "Plan", hay: "ask for the\n room" }, "The Room")).toBe(true);
    expect(holdsPhrase({ title: "room for the" }, "the room")).toBe(false);
  });
});

const A = (id: string, appId: string, sideEffect = "none") => ({ id, appId, title: id, sideEffect }) as unknown as ActionInfo;
const FILES = ["files.list.v1", "files.search.v1", "files.read.v1"].map((id) => A(id, "dev.mini.files"));
const ACTIONS = [...FILES, A("notes.search.v1", "dev.mini.notes")];
const dir = (path: string, over: object = {}) => ({ path, name: path.split("/").at(-1), kind: "dir", size: 0, ...over });
const file = (path: string, over: object = {}) => ({ path, name: path.split("/").at(-1), kind: "file", size: 10, ...over });
const ASK: LinesAsk = { phrase: "terrace", folder: "", files: true, notes: true, quoted: true, sure: true };

function setup(o: { lists?: Record<string, object[]>; found?: Record<string, object>; texts?: Record<string, string>; notes?: object[]; wait?: (r: InvokeRequest) => Promise<unknown> | undefined } = {}) {
  const calls: string[] = [], told: LinesFound[] = [];
  const invoke = async (r: InvokeRequest): Promise<InvokeResponse> => {
    const i = (r.input ?? {}) as { path?: string };
    calls.push(`${r.action.split(".").slice(0, 2).join(".")} ${i.path ?? ""}`.trim());
    await o.wait?.(r);
    const out = r.action === "files.list.v1" ? { entries: o.lists?.[i.path ?? ""] ?? [] }
      : r.action === "files.search.v1" ? o.found?.[i.path ?? ""]
      : r.action === "files.read.v1" ? { preview: { kind: "text", content: o.texts?.[i.path ?? ""] } } : { notes: o.notes ?? [] };
    if (!out) throw new Error("no");
    return { status: "ok", invocation: "i", output: out } as InvokeResponse;
  };
  const deps: LinesDeps = { actions: ACTIONS, invoke, limits: FIRST, live: () => true, onFound: (f) => { told.push(structuredClone(f)); } };
  return { calls, told, deps };
}
const names = (f: LinesFound | undefined) => f?.groups.map((g) => `${g.of} ${g.ref}: ${g.lines.map((l) => l.n).join(",")}`);

describe("looking", () => {
  it("asks for each folder by itself, and leaves out hidden, blocked and made ones", async () => {
    const s = setup({
      lists: { "": [file("a.md"), file(".hidden"), file("id.key", { blocked: true }), dir("plans"), dir("node_modules"), dir(".git"), dir("keys", { blocked: true })] },
      found: { plans: { results: [file("plans/garden.md"), file("plans/node_modules/x.js"), dir("plans/terrace")] } },
      texts: { "a.md": "terrace", "plans/garden.md": "x\nthe terrace" },
      notes: [{ id: "n1", text: "# Garden\nA terrace" }, { id: "n2", text: "the terr ace" }, { id: "n3", private: true, text: "terrace" }],
    });
    await findLines(ASK, s.deps);
    expect(names(s.told.at(-1))).toEqual(["file a.md: 1", "file plans/garden.md: 2", "note n1: 2"]);
    expect(s.told.at(-1)).toMatchObject({ done: true, more: false, left: { late: [], failed: [], some: [] } });
    expect(s.calls.sort()).toEqual(["files.list", "files.read a.md", "files.read plans/garden.md", "files.search plans", "notes.search"]);
    expect(s.told.length).toBeGreaterThan(1); // as they come
  });
  it("walks to the typed folder by name, whatever its case, and says when it is not there", async () => {
    const lists = { "": [dir("Plans"), dir("secret", { blocked: true })], Plans: [file("Plans/a.md")] }, texts = { "Plans/a.md": "terrace" };
    const there = setup({ lists, texts });
    await findLines({ ...ASK, folder: "plans", notes: false }, there.deps);
    expect(names(there.told.at(-1))).toEqual(["file Plans/a.md: 1"]);
    for (const folder of ["nowhere", "secret"]) {
      const s = setup({ lists, texts });
      await findLines({ ...ASK, folder, notes: false }, s.deps);
      expect(s.told.at(-1)).toMatchObject({ groups: [], left: { missing: folder } });
      expect(s.calls).toEqual(["files.list"]);
    }
  });
  it("a workspace with no folder has no files, which is no failure", async () => {
    const s = setup({ notes: [{ id: "n", text: "terrace" }] });
    const invoke: LinesDeps["invoke"] = async (r) => { if (r.action === "files.list.v1") throw Object.assign(new Error("no"), { detail: { detail: { reason: "no_workspace_folder" } } }); return s.deps.invoke(r); };
    await findLines(ASK, { ...s.deps, invoke });
    expect(s.told.at(-1)).toMatchObject({ groups: [{ of: "note" }], left: { noFolder: true, failed: [], late: [] } });
  });
  it("asks nothing more once the person has typed on", async () => {
    let live = true;
    const s = setup({ lists: { "": [dir("a"), dir("b"), dir("c"), dir("d")] }, found: { a: { results: [file("a/x.md")] }, b: { results: [] }, c: { results: [] }, d: { results: [] } }, wait: async (r) => { if (r.action === "files.search.v1") live = false; } });
    await findLines({ ...ASK, notes: false }, { ...s.deps, live: () => live });
    expect(s.calls).toEqual(["files.list", "files.search a"]);
    expect(s.told).toEqual([]);
  });
  it("stops when the time is up and names the folders it did not get through", async () => {
    const s = setup({ lists: { "": [dir("a"), dir("b"), dir("c")] }, found: { a: { results: [] } }, wait: (r) => ((r.input as { path?: string }).path === "b" ? new Promise(() => {}) : undefined) });
    await findLines({ ...ASK, notes: false }, { ...s.deps, ms: 60 });
    const last = s.told.at(-1);
    expect(last?.left.late).toEqual(["b"]);
    expect(last && leftOutWords(last, 8000)).toBe("Mini stopped looking after 8 seconds. Not all looked through: b.");
  });
  it("asks for no more files than it takes to fill the list", async () => {
    const many = Array.from({ length: 60 }, (_, i) => file(`a/${i}.md`));
    const s = setup({ lists: { "": [dir("a")] }, found: { a: { results: many } }, texts: Object.fromEntries(many.map((f) => [f.path, "terrace\nterrace"])) });
    await findLines({ ...ASK, notes: false }, s.deps);
    expect(s.calls.filter((c) => c.startsWith("files.read")).length).toBeLessThan(30);
    expect(s.told.at(-1)?.more).toBe(true);
    expect(s.told.at(-1)?.groups.reduce((n, g) => n + g.lines.length, 0)).toBe(40);
  });
  it("only ever uses actions that read", () => {
    expect(canLook(ASK, ACTIONS)).toBe(true);
    expect(canLook({ ...ASK, notes: false }, [A("files.list.v1", "dev.mini.files"), A("files.search.v1", "dev.mini.files", "local"), A("files.read.v1", "dev.mini.files")])).toBe(false);
  });
});

it("cuts a long line beside a picture letter, never through it", () => {
  const line = `${"\u{1f389}".repeat(30)} terrace ${"\u{1f389}".repeat(200)}`, { text, marks } = shownLine(line, [[61, 68]]);
  expect(text).not.toMatch(/\p{Cs}/u);
  expect(marks.map(([a, b]) => text.slice(a, b))).toEqual(["terrace"]);
});

describe("what is listed and said", () => {
  const group = (of: "file" | "note", ref: string, n: number): LineGroup => ({ of, ref, name: ref, more: false, lines: Array.from({ length: n }, (_, i) => ({ n: i + 1, text: "x", marks: [], whole: "x" })) });
  it("five lines of a file and forty in all, with room kept for notes", () => {
    const l = listed([...Array.from({ length: 12 }, (_, i) => group("file", `f${i}`, 9)), group("note", "n", 3)], FIRST);
    expect(l.more).toBe(true);
    expect(Math.max(...l.groups.map((g) => g.lines.length))).toBe(5);
    expect(l.groups.reduce((n, g) => n + g.lines.length, 0)).toBe(40);
    expect(l.groups.at(-1)?.of).toBe("note");
    expect(listed([group("file", "f", 9)], MORE)).toMatchObject({ more: false });
  });
  it("says in one line what was passed over, and nothing when all was looked through", () => {
    const left = { late: [], failed: [], some: [] };
    expect(leftOutWords({ done: true, left })).toBeNull();
    expect(leftOutWords({ done: true, left: { ...left, some: ["src", "docs"] } })).toBe("Not everything in docs and src was looked through: big files and files that are not text are left out.");
    expect(leftOutWords({ done: true, left: { ...left, failed: ["Notes"] } })).toBe("Mini couldn't look through Notes.");
  });
});
