// The code of a task (Labs, `labsTask`), the pure half: finding lines again, what a save keeps, what a person adds, and reading back.
import { describe, expect, it } from "vitest";
import { capture, find, marksOf, type Range } from "../src/tasks/anchor";
import { tasksIn, madeTask, dueWords } from "../src/tasks/board";
import * as m from "../src/tasks/model";
import { spansOf } from "../src/tasks/spans";

const TS = `import { round } from "./math";

/** What it costs. */
export function priceOf(item) {
  const net = item.price * item.count;
  const tax = net * 0.2;
  return round(net + tax);
}

export function nameOf(item) {
  const first = item.name;
  return first.trim();
}

export class Cart {
  add(item) {
    this.items.push(item);
  }
  clear() {
    this.items.length = 0;
  }
}
`.split("\n");
const A = { id: "tsk_a", title: "Fix price" }, B = { id: "tsk_b", title: "Tidy names" };
const at = (lines: readonly string[], line: number, to: number) => capture(marksOf(lines), { line, to });
const seek = (was: readonly string[], line: number, to: number, now: readonly string[]): Range | null => { const r = find(marksOf(now), at(was, line, to)); return r && { line: r.line, to: r.to }; };
const put = (lines: readonly string[], after: number, ...more: string[]) => [...lines.slice(0, after), ...more, ...lines.slice(after)];
const swap = (lines: readonly string[], n: number, ...by: string[]) => [...lines.slice(0, n - 1), ...by, ...lines.slice(n)];

describe("finding lines again", () => {
  it("where they were, and after lines above came or went", () => {
    expect(seek(TS, 4, 8, TS)).toEqual({ line: 4, to: 8 });
    expect(seek(TS, 4, 8, put(TS, 1, "import a", "import b"))).toEqual({ line: 6, to: 10 });
    expect(seek(TS, 4, 8, TS.slice(2))).toEqual({ line: 2, to: 6 });
  });
  it("after an edit inside, which makes them longer or shorter", () => {
    expect(seek(TS, 4, 8, put(TS, 5, "  // a note", "  check(net);"))).toEqual({ line: 4, to: 10 });
    expect(seek(TS, 4, 8, swap(TS, 6))).toEqual({ line: 4, to: 7 });
  });
  it("after the first or the last line reads differently, by what is around", () => {
    expect(seek(TS, 4, 8, swap(TS, 4, "export function costOf(item) {"))).toEqual({ line: 4, to: 8 });
    expect(seek(TS, 4, 8, swap(TS, 7, "  return total;"))).toEqual({ line: 4, to: 8 });
  });
  it("after what is around changed", () => {
    expect(seek(TS, 11, 11, swap(swap(TS, 10, "export function titleOf(x) {"), 12, "  return x;"))).toEqual({ line: 11, to: 11 });
  });
  it("a block that was moved, when it says something of its own", () => {
    const moved = [...TS.slice(8), ...TS.slice(0, 8)];
    expect(seek(TS, 4, 8, moved)).toEqual({ line: moved.indexOf(TS[3] ?? "") + 1, to: moved.indexOf(TS[3] ?? "") + 5 });
  });
  it("not when they are gone, nor among lines that look the same", () => {
    expect(seek(TS, 5, 6, [...TS.slice(0, 4), ...TS.slice(6)])).toBeNull();
    const row = ["case one:", "  run(it);", "  break;"], many = [row, row, row, row, row].flat();
    expect(seek(many, 8, 8, many)).toEqual({ line: 8, to: 8 });
    expect(seek(many, 8, 8, ["// new", ...many])).toBeNull();
  });
  it("the right one of two that read alike, by the lines around them", () => {
    const two = ["alpha();", "save(it);", "beta();", "", "gamma();", "save(it);", "delta();"];
    expect(seek(two, 6, 6, put(two, 0, "one();", "two();", "three();"))).toEqual({ line: 9, to: 9 });
    expect(seek(two, 6, 6, two.slice(0, 5))).toBeNull();
  });
  it("lines of nothing but brackets only where nothing moved", () => {
    expect(seek(TS, 8, 8, TS)).toEqual({ line: 8, to: 8 });
    expect(seek(TS, 8, 8, put(TS, 0, "x"))).toBeNull();
  });
  it("whatever the line breaks are", () => {
    expect(seek(TS, 4, 8, put(TS, 0, "new").map((l) => `${l}\r`))).toEqual({ line: 5, to: 9 });
  });
});

let n = 0;
const save = async (k: m.Kept, before: readonly string[], after: readonly string[], over: Partial<m.Saved> = {}) =>
  m.afterSave(k, { path: "src/price.ts", before, after, spans: await spansOf(over.path ?? "src/price.ts", after.join("\n")), at: ++n * 1000, seed: `s${n}x`, ...over });
const places = (k: m.Kept, id = A.id) => (m.taskOf(k, id)?.places ?? []).map((p) => `${p.name ?? "-"} ${p.line}-${p.to}`).sort();
const working = (t: m.TaskRef = A): m.Kept => m.inHand(m.NOTHING, t);

describe("what a save keeps", () => {
  it("nothing without a task in hand, and nothing for a save that changed nothing", async () => {
    expect((await save(m.NOTHING, TS, put(TS, 5, "  x();"))).kept.tasks).toEqual([]);
    expect((await save(working(), TS, TS)).kept.tasks).toEqual([]);
  });
  it("changes in one function are one place, from the first to the last, with its name", async () => {
    const r = await save(working(), TS, swap(swap(TS, 5, "  const net = 1 * item.count;"), 7, "  return net;"));
    expect(places(r.kept)).toEqual(["priceOf 5-7"]);
    expect(r.fresh).toHaveLength(1);
  });
  it("changes in two functions are two, and methods of a class are their own", async () => {
    const next = swap(swap(swap(TS, 5, "  const net = 5;"), 11, "  const first = item.title;"), 17, "    this.items.push(copy(item));");
    expect(places((await save(working(), TS, swap(next, 20, "    this.items = [];"))).kept)).toEqual(["add 17-17", "clear 20-20", "nameOf 11-11", "priceOf 5-5"]);
  });
  it("new functions in a row are one place each, with the words above them", async () => {
    const more = ["/** One. */", "export function one() {", "  return first();", "}", "", "/** Two. */", "export function two() {", "  return second();", "}", ""];
    expect(places((await save(working(), TS, put(TS, 13, ...more))).kept)).toEqual(["one 14-17", "two 19-22"]);
  });
  it("lines that were only taken out keep no place, nor do empty ones", async () => {
    expect((await save(working(), TS, swap(TS, 6))).kept.tasks).toEqual([]);
    expect((await save(working(), TS, put(TS, 9, "", "  "))).kept.tasks).toEqual([]);
  });
  it("a file that was empty is one place, and stays one as it grows", async () => {
    const r = await save(working(), [""], TS);
    expect(m.taskOf(r.kept, A.id)?.places).toMatchObject([{ whole: true, line: 1, to: 22 }]);
    const later = await save(r.kept, TS, put(TS, 13, "export const later = 1;"));
    expect(m.taskOf(later.kept, A.id)?.places).toMatchObject([{ whole: true, line: 1, to: 23 }]);
    expect(later.fresh).toEqual([]);
  });
  it("a second save joins the place it has there", async () => {
    const one = swap(TS, 5, "  const net = 5;"), r = await save(working(), TS, one), two = await save(r.kept, one, swap(one, 7, "  return net;"));
    expect(places(two.kept)).toEqual(["priceOf 5-7"]);
    expect(two.fresh).toEqual([]);
    expect(two.kept.tasks[0]?.places[0]?.id).toBe(r.kept.tasks[0]?.places[0]?.id);
  });
  it("lines no person typed here are left out", async () => {
    const next = swap(swap(TS, 5, "  const net = 5;"), 11, "  const first = item.title;");
    expect(places((await save(working(), TS, next, { others: [{ line: 11, to: 11 }] })).kept)).toEqual(["priceOf 5-5"]);
  });
  it("never for a draft or a file that may hold secrets", async () => {
    for (const path of [".env", "keys/server.pem", "draft:1"]) expect((await save(working(), TS, put(TS, 0, "x = 1;"), { path })).kept.tasks).toEqual([]);
  });
  it("another task's places go along with their lines, and a part both changed is in both", async () => {
    const one = swap(TS, 11, "  const first = item.title;"), a = (await save(working(), TS, one)).kept;
    const two = put(put(one, 1, "import { log } from './log';"), 12, "  log(first);"), b = (await save(m.inHand(a, B), one, two)).kept;
    expect(places(b)).toEqual(["nameOf 12-12"]);
    expect(places(b, B.id)).toEqual(["- 2-2", "nameOf 13-13"]);
  });
  it("own lines taken out again are no place; another task's are looked for later", async () => {
    const one = put(TS, 9, "const spare = make(1);", ""), a = (await save(working(), TS, one)).kept;
    expect(places(a)).toEqual(["- 10-10"]);
    expect((await save(a, one, TS)).kept.tasks).toEqual([]);
    expect(places((await save(m.inHand(a, B), one, TS)).kept)).toEqual(["- 10-10"]);
  });
  it("a block cut and put elsewhere in the same save keeps its place", async () => {
    const a = (await save(working(), TS, swap(TS, 5, "  const net = 5;"))).kept, one = swap(TS, 5, "  const net = 5;");
    const moved = [...one.slice(8), ...one.slice(0, 8)], r = (await save(m.inHand(a, null), one, moved)).kept;
    expect(places(r)).toEqual([`priceOf ${moved.indexOf("  const net = 5;") + 1}-${moved.indexOf("  const net = 5;") + 1}`]);
  });
  it("is the same when worked out twice on the same", async () => {
    const s: m.Saved = { path: "a.txt", before: ["one one", "two two"], after: ["one one", "new new", "two two"], spans: [], at: 5, seed: "abc" };
    expect(m.afterSave(working(), s)).toEqual(m.afterSave(working(), s));
  });
  it("names sections of a page and functions told by their indentation", async () => {
    const md = ["# Top", "", "hello there", "", "## Install it", "", "run this", "", "then that"];
    expect(places((await save(working(), md, swap(swap(md, 7, "run it"), 9, "then this"), { path: "a.md" })).kept)).toEqual(["Install it 7-9"]);
    const py = ["def total(rows):", "    n = 0", "    for r in rows:", "        n += r", "    return n", "", "print(total([1]))"];
    expect(places((await save(working(), py, swap(swap(py, 2, "    n = 1"), 4, "        n += r.count"), { path: "a.py" })).kept)).toEqual(["total 2-4"]);
    expect(places((await save(working(), py, swap(py, 7, "print(total([2]))"), { path: "a.py" })).kept)).toEqual(["- 7-7"]);
  });
  it("holds a long file with a change on every other line", async () => {
    const long = Array.from({ length: 6000 }, (_, i) => `line number ${i}`), t = performance.now();
    const r = await save(working(), long, long.map((l, i) => (i % 2 ? `${l} changed` : l)), { path: "a.txt" });
    expect(m.taskOf(r.kept, A.id)?.places).toHaveLength(m.MAX_PLACES);
    expect(performance.now() - t).toBeLessThan(8_000);
  });
});

describe("by hand", () => {
  const add = (k: m.Kept, line: number, to: number, lines = TS) => m.addByHand(k, A, { path: "a.ts", lines, spans: [], at: ++n * 1000, seed: `h${n}x` }, { line, to });
  it("keeps the lines as picked, without empty ones at the ends, and joins what touches", () => {
    const one = add(m.NOTHING, 3, 9);
    expect(places(one.kept)).toEqual(["- 3-8"]);
    expect(places(add(one.kept, 11, 12).kept)).toEqual(["- 11-12", "- 3-8"]);
    expect(places(add(one.kept, 8, 11).kept)).toEqual(["- 3-11"]);
    expect(one.kept.now).toBeUndefined();
  });
  it("says when the task has them already, or when there is nothing in them", () => {
    const one = add(m.NOTHING, 4, 8).kept;
    expect(add(one, 5, 6)).toMatchObject({ already: true, kept: one });
    expect(add(one, 9, 9)).toMatchObject({ already: false, kept: one });
  });
});

describe("what is kept", () => {
  const place = (id: string, over: Partial<m.Place> = {}): m.Place => ({ id, path: "a.ts", line: 1, to: 2, at: 1, above: [], below: [], ...over });
  it("never the words of a line", async () => {
    const all = JSON.stringify((await save(working(), [""], TS)).kept) + JSON.stringify((await save(working(), TS, swap(TS, 5, "  const secretWord = 5;"))).kept);
    for (const word of ["secretWord", "round", "import", "return"]) expect(all).not.toContain(word);
  });
  it("is read back with care", () => {
    expect(m.readKept(undefined)).toEqual(m.NOTHING);
    expect(m.readKept({ v: 1, now: { id: "", title: "x" }, tasks: "no" })).toEqual(m.NOTHING);
    const good = place("p1", { first: "abc", last: "def", firstAt: 1, name: "f" });
    expect(m.readKept({ now: { ...A, more: 1 }, tasks: [null, 4, { ...A, at: 5, places: [good, null, { ...good }, place("p2", { to: 0 }), place("p3", { path: ".env" }), place("p4", { line: 1.5 }), { ...place("p5"), first: "Not a hash!", above: ["ok1", 7, "NO"] }] }, { ...A, at: 9, places: [good] }, { ...B, places: [good] }] })).toEqual({
      v: 1, now: A, tasks: [{ ...A, at: 5, places: [good, place("p5", { above: ["ok1"] })] }],
    });
  });
  it("has limits: the longest untouched task goes first, and the oldest places", () => {
    const tasks = Array.from({ length: 130 }, (_, i): m.KeptTask => ({ id: `t${i}`, title: `T${i}`, at: i + 1, places: [place(`p${i}`)] }));
    const k = m.readKept({ tasks });
    expect(k.tasks).toHaveLength(m.MAX_TASKS);
    expect(k.tasks[0]?.id).toBe("t129");
    expect(m.taskOf(k, "t29")).toBeUndefined();
    const many = m.readKept({ tasks: [{ ...A, at: 1, places: Array.from({ length: 100 }, (_, i) => place(`q${i}`, { at: i + 1 })) }] });
    expect(many.tasks[0]?.places.map((p) => p.at).sort((a, b) => a - b)[0]).toBe(21);
  });
  it("stays under what the host keeps under one key", () => {
    const path = `${"folder/".repeat(20)}a.ts`, h = ["abcdefg", "abcdefg", "abcdefg"];
    const k = m.readKept({ tasks: Array.from({ length: 100 }, (_, t) => ({ id: `t${t}`, title: "T", at: t + 1, places: Array.from({ length: 80 }, (_, i) => place(`x${t}y${i}`, { path, at: 1_766_000_000_000, line: 12_345, to: 12_399, name: "aFunctionOfSomeLength", first: "abcdefg", last: "abcdefg", firstAt: 1, lastAt: 1, alone: true, above: h, below: h })) })) });
    expect(JSON.stringify(k).length).toBeLessThan(1_000_000);
    expect(k.tasks.length).toBeGreaterThan(10);
    expect(k.tasks[0]?.id).toBe("t99");
  });
  it("follows a rename, of a folder too, and lets go of what gets a secret's name", () => {
    const k = m.readKept({ tasks: [{ ...A, at: 1, places: [place("p1", { path: "src/a.ts" }), place("p2", { path: "lib/b.ts" })] }] });
    expect(m.renamed(k, "src", "code").tasks[0]?.places.map((p) => p.path)).toEqual(["code/a.ts", "lib/b.ts"]);
    expect(m.renamed(k, "src/a.ts", ".env").tasks[0]?.places.map((p) => p.path)).toEqual(["lib/b.ts"]);
    expect(m.renamed(k, "other", "x")).toBe(k);
  });
  it("takes a place off and puts it back, with its task", () => {
    const k = m.readKept({ now: B, tasks: [{ ...A, at: 1, places: [place("p1")] }] }), task = m.taskOf(k, A.id) as m.KeptTask, off = m.takeOff(k, A.id, new Set(["p1"]));
    expect(off.tasks).toEqual([]);
    expect(m.putBack(off, task, task.places)).toEqual(k);
    expect(m.putBack(k, task, task.places)).toEqual(k);
  });
  it("hears new titles and what is done from the Board", () => {
    const k = m.readKept({ now: A, tasks: [{ ...A, at: 1, places: [place("p1")] }] });
    expect(m.heard(k, new Map([[A.id, { title: A.title, done: false }]]))).toBe(k);
    const done = m.heard(k, new Map([[A.id, { title: "Price", done: true }]]));
    expect(done).toMatchObject({ now: { title: "Price" }, tasks: [{ title: "Price", done: true }] });
    expect(m.heard(done, new Map([[A.id, { title: "Price", done: false }]])).tasks[0]?.done).toBeUndefined();
  });
  it("has one key for each board", () => {
    const keys = [{ workspace: "w" }, { workspace: "w", project: "p" }, { workspace: "w", account: "a" }, { workspace: "w", org: "a" }, { workspace: "w/p" }].map((c) => m.tasksKey(c));
    expect(new Set(keys).size).toBe(5);
    expect(keys[0]).toBe(m.tasksKey({ account: undefined as never, workspace: "w" }));
  });
});

describe("in words", () => {
  it("counts, and names places", () => {
    expect(m.placesWords([{ path: "a" }, { path: "a" }, { path: "b" }])).toBe("3 places in 2 files");
    expect(m.placesWords([{ path: "a" }])).toBe("1 place in 1 file");
    expect(m.placeWords({ name: "priceOf" }, { line: 12, to: 18 })).toBe("priceOf, lines 12–18");
    expect(m.placeWords({}, { line: 12, to: 12 })).toBe("Line 12");
    expect(m.placeWords({ whole: true }, { line: 1, to: 9 })).toBe("The whole file");
  });
  it("a task always has the same tint, and they spread", () => {
    expect(m.hueOf(A.id)).toBe(m.hueOf(A.id));
    expect(new Set(Array.from({ length: 200 }, (_, i) => m.hueOf(`tsk_mjk2${i.toString(36)}`))).size).toBe(8);
  });
});

describe("the Board's answer", () => {
  const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
  const t = (id: string, columnId: string, due: string | null = null) => ({ id, title: `Task  ${id}`, columnId, column: columnId, due });
  it("those under way first, then by date, then as on the board", () => {
    const got = tasksIn({ board: { columns }, tasks: [t("a", "todo"), t("b", "todo", "2026-12-30"), t("c", "doing"), t("d", "doing", "2026-12-28"), t("e", "done"), t("a", "todo"), { id: "f" }, null] });
    expect(got?.map((x) => x.id)).toEqual(["d", "c", "b", "a", "e"]);
    expect(got?.[0]).toEqual({ id: "d", title: "Task d", column: "Doing", due: "2026-12-28", done: false, under: true });
    expect(got?.find((x) => x.id === "e")?.done).toBe(true);
  });
  it("a board that names its done column, one with a single column, and no answer at all", () => {
    expect(tasksIn({ board: { columns, doneColumn: "doing" }, tasks: [t("a", "doing"), t("b", "done")] })?.map((x) => x.done)).toEqual([false, true]);
    expect(tasksIn({ board: { columns: [columns[0]] }, tasks: [t("a", "todo")] })?.[0]?.done).toBe(false);
    expect(tasksIn({ tasks: "no" })).toBeNull();
    expect(tasksIn(null)).toBeNull();
  });
  it("a made task only when it is one, and dates in words", () => {
    expect(madeTask({ task: { id: "tsk_1", title: "New", column: "To do" } })).toEqual({ id: "tsk_1", title: "New" });
    expect(madeTask({ id: "tsk_1" })).toBeNull();
    const now = new Date(2026, 11, 24, 15).getTime();
    expect([dueWords("2026-12-24", now), dueWords("2026-12-25", now)]).toEqual(["due today", "due tomorrow"]);
    expect(dueWords("2026-12-20", now)).toMatch(/^was due .*20/);
    expect(dueWords("2027-01-08", now)).toMatch(/^due .*2027/);
  });
});

it("other apps hear paths, parts and lines, the newest twenty", () => {
  const k = m.readKept({ tasks: [{ ...A, at: 1, places: Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, path: `f${i % 3}.ts`, line: i + 1, to: i + 2, at: i + 1, above: ["abc"], below: [], first: "abc", ...(i % 2 ? { name: `n${i}` } : {}) })) }] });
  const told = m.toldPlaces(k, A.id);
  expect(told).toMatchObject({ files: 3, total: 30 });
  expect(told.places).toHaveLength(20);
  expect(told.places[0]).toEqual({ path: "f2.ts", name: "n29", line: 30, to: 31 });
  expect(told.places[1]).toEqual({ path: "f1.ts", line: 29, to: 30 });
  expect(m.toldPlaces(k, "nobody")).toEqual({ files: 0, places: [], total: 0 });
  expect(m.toldPlaces(k, { id: 1 })).toEqual({ files: 0, places: [], total: 0 });
});
