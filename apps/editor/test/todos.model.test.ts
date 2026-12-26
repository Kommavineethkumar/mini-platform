// To-dos in your code (Labs, `labsCodeTodos`): which comment has which task, found again after edits; what a save says is gone; the list
// and its limits.
import { describe, expect, it } from "vitest";
import { countWords, edit, type Held, hold, type Links, match, afterSave, readLinks, renamed, rowsOf, sorted } from "../src/todos/model";
import { MAX_TODOS, type Scanned, scan, type ScanHost, todosOf } from "../src/todos/scan";
import { MAX_FILES } from "../src/todos/scan";
import { wordsOf } from "../src/todos/find";

const held = (id: string, line: number, words: string, path = "a.ts", more: Partial<Held> = {}): Held => ({ task: { id, title: words }, path, line, words, at: 1, ...more });
const read = (text: string) => todosOf("a.ts", text);
const at = async (list: Held[], text: string) => { const todos = await read(text); return Object.fromEntries([...match(list, todos)].map(([id, i]) => [id, todos[i]?.line])); };
const save = async (list: Held[], before: string, after: string) => { const r = afterSave({ held: list, before: await read(before), after: await read(after), text: after }); return { now: Object.fromEntries(r.now), gone: r.gone.map((h) => h.task.id) }; };

describe("finding a comment again", () => {
  const boats = held("t1", 2, "long boats need two berths");
  it("by its words, wherever it went", async () => { expect(await at([boats], "a();\nb();\nc();\n  // FIXME: Long boats need two berths.\n")).toEqual({ t1: 4 }); });
  it("reworded a little, it keeps its task; as another one it does not", async () => {
    expect(await at([boats], "// TODO: long boats may need two berths, or three\n")).toEqual({ t1: 1 });
    expect(await at([boats], "// TODO: ask Tom about tides\n")).toEqual({});
  });
  it("the same words twice are two, the nearest first, and each is one task's", async () => {
    expect(await at([held("t1", 1, "check"), held("t2", 5, "check")], "// TODO check\na();\n\n\n\n\n// TODO check\n")).toEqual({ t1: 1, t2: 7 });
    expect(await at([held("t1", 1, "check"), held("t2", 1, "check")], "// TODO check\n")).toEqual({ t1: 1 });
  });
  it("where it was a moment ago says so for one that is being rewritten", async () => {
    const todos = await read("// TODO: ask Tom\n// \n// TODO: b\n");
    expect([...match([boats], todos, new Map([["t1", 0]]))]).toEqual([["t1", 0]]);
  });
});

describe("a save", () => {
  const list = [held("t1", 1, "long boats"), held("t2", 2, "short boats")], both = "// TODO: long boats\n\n// TODO: short boats\nf();\n";
  it("says which are gone, two at once too", async () => {
    expect(await save(list, both, "// TODO: long boats\nf();\n")).toEqual({ now: { t1: { line: 1, words: "long boats" } }, gone: ["t2"] });
    expect((await save(list, both, "f();\n")).gone).toEqual(["t1", "t2"]);
  });
  it("follows one that moved or was reworded, and nothing is gone", async () => {
    expect(await save(list, both, "g();\n// TODO: very long boats\nf();\n// TODO: short boats\n")).toEqual({ now: { t1: { line: 2, words: "very long boats" }, t2: { line: 4, words: "short boats" } }, gone: [] });
  });
  it("words that are still there without the mark are not gone", async () => { expect((await save(list, both, "// long boats\n\n// TODO: short boats\n")).gone).toEqual([]); });
  it("says nothing of one that was not there before the save (a branch, another app), was said already, or went with many", async () => {
    expect((await save(list, "f();\n", "f();\ng();\n")).gone).toEqual([]);
    expect((await save([held("t1", 1, "long boats", "a.ts", { told: true })], both, "f();\n")).gone).toEqual([]);
    const many = ["ada", "bob", "cid", "dan"].map((w, i) => held(w, i + 1, w)), text = many.map((h) => `f(); // TODO: ${h.words}\n`).join("");
    expect((await save(many, text, "f();\n")).gone).toEqual([]);
  });
});

describe("what is kept", () => {
  it("is read back with care, one comment for a task", () => {
    const good = held("t1", 1, "a");
    expect(readLinks({ held: [good, { ...good, words: "b" }, { ...good, task: { id: "t2" } }, held("t3", 0, "a"), held("t4", 1, "a", ".env"), 7] }).held).toEqual([good]);
    expect(readLinks("x").held).toEqual([]);
  });
  it("changes only when something is new, and follows a renamed folder", () => {
    const k: Links = hold({ v: 1, held: [] }, held("t1", 1, "a", "src/a.ts"));
    expect(edit(k, new Map([["t1", { line: 1 }]]))).toBe(k);
    expect(renamed(k, "src", "lib").held[0]?.path).toBe("lib/a.ts");
    expect(renamed(k, "other", "lib")).toBe(k);
  });
});

describe("the list", () => {
  const folder = (files: Record<string, string>, sizes: Record<string, number> = {}): ScanHost & { asked: string[] } => {
    const asked: string[] = [];
    return { asked, walk: async () => ({ files: Object.keys(files).map((path) => ({ path, size: sizes[path] ?? 10 })), truncated: false }), read: async (p) => { asked.push(p); const t = files[p]; if (t === undefined || t === "!") throw new Error("no"); return t; }, open: () => undefined };
  };
  const run = async (h: ScanHost) => (await scan(h, () => {}, () => true)) as Scanned;
  it("reads what may be read, in order, and says what could not be", async () => {
    const h = folder({ "b.ts": "// TODO: b\n", "a.py": "# TODO: a\r\n", ".env.ts": "// TODO: x\n", "keys/.ssh/a.ts": "// TODO: x", "big.ts": "// TODO: x\n", "pic.png": "TODO", "bad.ts": "!", "none.ts": "a();\n" }, { "big.ts": 2_000_000 });
    const s = await run(h);
    expect(s.files.map((f) => [f.path, f.todos.length])).toEqual([["a.py", 1], ["b.ts", 1]]);
    expect(h.asked.sort()).toEqual(["a.py", "b.ts", "bad.ts", "none.ts"]);
    expect(s.note).toBe("One file could not be read.");
  });
  it("stops at its limits and says so, and stops when the list closed", async () => {
    const line = "// TODO: a\n\n", many = await run(folder({ "a.ts": line.repeat(700), "b.ts": line.repeat(700), "c.ts": line }));
    expect(many.files.reduce((n, f) => n + f.todos.length, 0)).toBe(MAX_TODOS);
    expect(many.note).toBe("Only the first 1,000 are listed.");
    const h = folder(Object.fromEntries(Array.from({ length: MAX_FILES + 5 }, (_, i) => [`f${String(i).padStart(5, "0")}.ts`, ""])));
    h.open = () => undefined;
    expect((await run(h)).note).toBe("Only the first 2,000 files were read.");
    expect(h.asked).toHaveLength(MAX_FILES);
    expect(await scan(folder({ "a.ts": line }), () => {}, () => false)).toBeNull();
  }, 40_000);
  it("counts, finds and orders", async () => {
    const files = [{ path: "a.ts", todos: await read("// TODO: long boats\n\n// TODO: tides\n") }, { path: "b.ts", todos: await read("// TODO: port\n") }];
    const rows = rowsOf(files, { v: 1, held: [held("t1", 9, "tides")] });
    expect(countWords(rows)).toBe("3 to-dos in 2 files, 1 on your board");
    expect(countWords(rows.slice(0, 1))).toBe("1 to-do in 1 file");
    const said = (q: string, order: "file" | "old", ages = new Map<string, number | null>()) => sorted(rows, q, order, ages).map((r) => r.words);
    expect(said("BOATS a.ts", "file")).toEqual(["long boats"]);
    const [boats, tides, port] = rows.map((r) => r.id) as [string, string, string];
    expect(said("", "old", new Map([[boats, null], [tides, 5]]))).toEqual(["tides", "port", "long boats"]);
    expect(said("", "old", new Map([[boats, 9], [tides, 5], [port, 1]]))).toEqual(["port", "tides", "long boats"]);
    expect(rows.map((r) => wordsOf(r.todo))).toEqual(["long boats", "tides", "port"]);
  });
});
