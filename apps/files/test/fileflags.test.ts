// Files to come back to (Labs): days in plain words, how marks are kept and grouped, how they follow a file through the real worker, and
// how one that went elsewhere is found again.
import { describe, expect, it } from "vitest";
import { daysTo, dueWords, isNear, readDay, type Clock } from "../src/flags/day";
import { addLately, countInside, groupMarks, MARK_PREFIX, markKey, markWords, readMark, readNames, type Mark } from "../src/flags/model";
import { lookAt, seek, type Seen } from "../src/flags/seek";
import { changeMark, changeMarks, loadMarks } from "../src/flags/store";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

// Thursday 24 December 2026, just after lunch.
const NOW = new Date(2026, 11, 24, 13, 5).getTime(), clock: Clock = { now: NOW, firstDay: 1, locale: "en-GB" };
const day = (text: string, over: Partial<Clock> = {}) => readDay(text, { ...clock, ...over });

describe("a day in plain words", () => {
  it.each([
    ["today", "2026-12-24"], ["Tonight", "2026-12-24"], ["tomorrow", "2026-12-25"], ["day after tomorrow", "2026-12-26"], ["friday", "2026-12-25"], ["by Fri.", "2026-12-25"], ["thursday", "2026-12-24"], ["Wednesday", "2026-12-30"],
    ["next friday", "2027-01-01"], ["next week", "2026-12-28"], ["end of the month", "2026-12-31"], ["next month", "2027-01-01"], ["weekend", "2026-12-26"], ["in 3 days", "2026-12-27"], ["two weeks", "2027-01-07"], ["in a month", "2027-01-24"],
    ["12 jan", "2027-01-12"], ["Jan 12th", "2027-01-12"], ["12th of January 2028", "2028-01-12"], ["Tue 12 Jan", "2027-01-12"], ["2027-02-03", "2027-02-03"], ["3/2", "2027-02-03"], ["2/13", "2027-02-13"], ["3.2.27", "2027-02-03"], ["the 5th", "2027-01-05"], ["31st", "2026-12-31"],
    ["29 feb", "2028-02-29"], ["1月12日", "2027-01-12"], ["١٢ jan", "2027-01-12"], ["  FRIDAY  ", "2026-12-25"],
  ])("%s", (text, wanted) => { expect(day(text)).toBe(wanted); });
  it.each(["", "  ", "soon", "32 jan", "31 april", "13/13", "when Omar is back", "friday or so", "2027-13-01", "in days", "12", "constructor"])("“%s” is no day", (text) => { expect(day(text)).toBeUndefined(); });
  it("reads the person's own language and the way they write dates", () => {
    expect(day("Freitag", { locale: "de-DE" })).toBe("2026-12-25"); expect(day("12. Januar", { locale: "de-DE" })).toBe("2027-01-12"); expect(day("morgen", { locale: "de-DE" })).toBe("2026-12-25");
    expect(day("12 de enero de 2027", { locale: "es-ES" })).toBe("2027-01-12"); expect(day("friday", { locale: "ja-JP" })).toBe("2026-12-25"); expect(day("3/2", { locale: "en-US" })).toBe("2027-03-02");
  });
  it("next week is its Monday, also where weeks begin on a Sunday", () => {
    expect(day("next week", { firstDay: 7 })).toBe("2026-12-28"); expect(day("next week", { firstDay: 7, now: new Date(2026, 11, 27).getTime() })).toBe("2027-01-04"); expect(day("next week", { firstDay: 6 })).toBe("2026-12-28");
  });
  it("a month from the last of January is the last of February", () => { expect(day("in a month", { now: new Date(2027, 0, 31).getTime() })).toBe("2027-02-28"); });
  it("says how near it is, neutrally", () => {
    const say = (d: string) => dueWords(d, clock);
    expect([say("2026-12-24"), say("2026-12-25"), say("2026-12-28"), say("2026-12-23"), say("2026-12-20"), say("2027-01-12"), say("2028-01-12")]).toEqual(["today", "tomorrow", "Monday", "1 day late", "4 days late", "12 Jan 2027", "12 Jan 2028"]);
    expect([isNear("2026-12-26", NOW), isNear("2026-12-27", NOW), isNear("2026-11-01", NOW)]).toEqual([true, false, true]);
    // Over the night the clocks change, a day is still one day.
    expect(daysTo("2026-03-30", new Date(2026, 2, 28, 23, 59).getTime())).toBe(2);
  });
});

const mark = (path: string, over: Partial<Mark> = {}): Mark => ({ path, kind: "file", mark: "rose", at: 1, ...over });
describe("marks as they are kept", () => {
  it("one record for each path, long ones and other scripts too", () => {
    const long = `${"a folder with a long name/".repeat(30)}scan.pdf`, arabic = "عقود/عقد الشقة.pdf";
    for (const path of ["a.txt", "A.txt", long, arabic]) { const key = markKey(path); expect(new TextEncoder().encode(key).length).toBeLessThanOrEqual(512); expect(readMark(key, mark(path))?.path).toBe(path); }
    expect(new Set([markKey("a.txt"), markKey("A.txt"), markKey(long), markKey(`${long}x`)]).size).toBe(4);
  });
  it("leaves out what cannot be used, and keeps what can", () => {
    const key = markKey("a.txt");
    for (const bad of [null, 3, "x", {}, { path: "b.txt", mark: "rose" }, { path: "a.txt", mark: "constructor" }]) expect(readMark(key, bad)).toBeUndefined();
    expect(readMark(key, { path: "a.txt", mark: "blue", words: "  two\n lines ", day: "2026-02-31", size: -1, at: "x" })).toEqual({ path: "a.txt", kind: "file", mark: "blue", words: "two lines", at: 0 });
    expect(readNames({ names: { rose: " Sign here ", blue: "", grey: "Keep", other: "x" } })).toEqual({ rose: "Sign here" });
  });
  it("says a mark whole, and offers the last three used without their days", () => {
    expect(markWords({ mark: "rose", words: "Omar’s signature", day: "2026-12-22" }, {}, clock)).toBe("To sign: Omar’s signature, Tuesday 22 December, 2 days late");
    expect(markWords({ mark: "rose" }, { rose: "Sign" }, clock)).toBe("Sign");
    let all = addLately([], { mark: "rose", words: "Omar", day: "2026-12-25" });
    for (const words of ["a", "b", "omar", "c"]) all = addLately(all, { mark: "rose", words });
    expect(all).toEqual([{ mark: "rose", words: "c" }, { mark: "rose", words: "omar" }, { mark: "rose", words: "b" }]);
  });
  it("groups by day and by mark, and counts what folders hold", () => {
    const marks = [mark("b/late.pdf", { day: "2026-12-01" }), mark("b/c/today.pdf", { day: "2026-12-24", mark: "blue" }), mark("soon 10.pdf", { day: "2026-12-31" }), mark("soon 2.pdf", { day: "2026-12-31" }), mark("later.pdf", { day: "2027-01-01" }), mark("old", { at: 1 }), mark("new", { at: 2 }), mark(".mini-trash/t_1/x.pdf")];
    expect(groupMarks(marks.slice(0, 7), "day", {}, NOW).map((g) => [g.title, g.items.map((m) => m.path)])).toEqual([["Late", ["b/late.pdf"]], ["Today", ["b/c/today.pdf"]], ["Next 7 days", ["soon 2.pdf", "soon 10.pdf"]], ["Later", ["later.pdf"]], ["No day", ["new", "old"]]]);
    expect(groupMarks(marks.slice(0, 2), "mark", { blue: "Compare these" }, NOW).map((g) => g.title)).toEqual(["To sign", "Compare these"]);
    expect([...countInside(marks)]).toEqual([["b", 2], ["b/c", 1]]);
  });
});

/** The app's storage as the page sees it, over the same store the worker writes. */
const kvOf = (fake: ReturnType<typeof fakeCtx>) => ({
  get: async (key: string) => fake.store.get(key) as never, set: async (key: string, value: unknown) => { fake.store.set(key, value); }, delete: async (key: string) => { fake.store.delete(key); },
  list: async (prefix = "") => [...fake.store.keys()].filter((k) => k.startsWith(prefix)),
  compareExchange: async (key: string, was: unknown, next: unknown) => { if (JSON.stringify(fake.store.get(key)) !== JSON.stringify(was)) return false; if (next === undefined) fake.store.delete(key); else fake.store.set(key, next); return true; },
});
const setUp = (files: string[], marked: Mark[], on = true) => {
  const fake = fakeCtx(Object.fromEntries(files.map((f) => [f, f])));
  (fake.ctx as { settings: Record<string, unknown> }).settings = on ? { labsFlags: true } : {};
  for (const m of marked) fake.store.set(markKey(m.path), m);
  return { ...fake, where: async () => [...(await loadMarks(kvOf(fake), "w")).keys()].sort() };
};

describe("marks follow what Files does", () => {
  it("a rename, one of capital letters only, and a move of a folder with marks inside", async () => {
    const t = setUp(["Plan.md", "Clients/Ines/contract.pdf", "Clients/Ines/draft/a.doc", "Clients/Inesita.pdf", "Signed/x.txt"], [mark("Plan.md", { words: "Omar" }), mark("Clients/Ines/contract.pdf"), mark("Clients/Ines/draft/a.doc"), mark("Clients/Ines", { kind: "dir" }), mark("Clients/Inesita.pdf")]);
    t.flags.caseInsensitive = true;
    await worker["files.rename.v1"]({ path: "Plan.md", name: "plan.md" }, t.ctx);
    await worker["files.move.v1"]({ path: "Clients/Ines", to: "Signed" }, t.ctx);
    expect(await t.where()).toEqual(["Clients/Inesita.pdf", "Signed/Ines", "Signed/Ines/contract.pdf", "Signed/Ines/draft/a.doc", "plan.md"]);
    expect(readMark(markKey("plan.md"), t.store.get(markKey("plan.md")))?.words).toBe("Omar");
  });
  it("to Trash and back, also where its old name is taken, and away when Trash is emptied", async () => {
    const t = setUp(["a.pdf", "b.pdf", "dir/c.pdf"], [mark("a.pdf"), mark("b.pdf"), mark("dir/c.pdf")]);
    const { item } = await worker["files.trash.v1"]({ path: "a.pdf" }, t.ctx);
    expect(await t.where()).toEqual([`.mini-trash/${item.id}/a.pdf`, "b.pdf", "dir/c.pdf"]);
    t.files.set("a.pdf", { content: "another", kind: "file", mtime: 1 });
    expect(await worker["files.trash.restore.v1"]({ id: item.id }, t.ctx)).toMatchObject({ path: "a 2.pdf" });
    expect(await t.where()).toEqual(["a 2.pdf", "b.pdf", "dir/c.pdf"]);
    await worker["files.trash.v1"]({ path: "dir" }, t.ctx);
    await worker["files.trash.empty.v1"](undefined, t.ctx);
    expect(await t.where()).toEqual(["a 2.pdf", "b.pdf"]);
  });
  it("a tidy and its undo; a copy takes no mark", async () => {
    const t = setUp(["In/one.pdf", "In/two.jpg"], [mark("In/one.pdf"), mark("In/two.jpg")]);
    const done = await worker["files.tidy.apply.v1"]({ path: "In", by: "kind" }, t.ctx);
    expect(await t.where()).toEqual(["In/Documents/one.pdf", "In/Pictures/two.jpg"]);
    await worker["files.tidy.undo.v1"](done.undo?.input as { id: string }, t.ctx);
    expect(await t.where()).toEqual(["In/one.pdf", "In/two.jpg"]);
    await worker["files.copy.v1"]({ path: "In/one.pdf" }, t.ctx);
    await worker["files.copy.v1"]({ path: "In" }, t.ctx);
    expect(await t.where()).toEqual(["In/one.pdf", "In/two.jpg"]);
  });
  it("with the switch off no mark is read or moved", async () => {
    const t = setUp(["a.pdf"], [mark("a.pdf")], false);
    await worker["files.rename.v1"]({ path: "a.pdf", name: "b.pdf" }, t.ctx);
    expect(t.calls.some((c) => c.capability === "storage.kv" && JSON.stringify(c.args).includes(MARK_PREFIX))).toBe(false);
    expect(await t.where()).toEqual(["a.pdf"]);
  });
  it("in one step where the host can, and again when a mark changed in between", async () => {
    const t = setUp(["d/a.pdf", "e/x"], [mark("d/a.pdf"), mark("d/b.pdf")]), batches: unknown[] = [];
    let turn = 0;
    const ctx = { ...t.ctx, cap: (async (id: string, op: string, args: { checks: Record<string, { value: unknown }>; entries: Record<string, unknown>; deleteKeys: string[] }) => {
      if (op !== "compareExchangeMany") return t.ctx.cap(id, op, args);
      batches.push(args);
      if (++turn === 1) t.store.set(markKey("d/a.pdf"), mark("d/a.pdf", { words: "new words" }));
      if (Object.entries(args.checks).some(([key, { value }]) => JSON.stringify(t.store.get(key)) !== JSON.stringify(value))) return { swapped: false };
      for (const key of args.deleteKeys) t.store.delete(key);
      for (const [key, value] of Object.entries(args.entries)) t.store.set(key, value);
      return { swapped: true };
    }) as typeof t.ctx.cap };
    await worker["files.move.v1"]({ path: "d", to: "e" }, ctx);
    expect(batches).toHaveLength(2);
    expect(await t.where()).toEqual(["e/d/a.pdf", "e/d/b.pdf"]);
    expect(t.store.get(markKey("e/d/a.pdf"))).toMatchObject({ words: "new words" });
  });
});

it("a mark that changed meanwhile is not written over", async () => {
  const t = setUp([], [mark("a.pdf", { words: "theirs" })]), kv = kvOf(t);
  expect(await changeMark(kv, "w", { path: "a.pdf", was: undefined, next: mark("a.pdf") })).toBe("changed");
  expect(await changeMark(kv, "w", { path: "a.pdf", was: mark("a.pdf"), next: undefined })).toBe("changed");
  expect(await changeMark(kv, "w", { path: "a.pdf", was: mark("a.pdf", { words: "theirs" }), next: undefined })).toBe("done");
  expect(await t.where()).toEqual([]);
});

describe("a file that is no longer there", () => {
  const list = (fake: ReturnType<typeof fakeCtx>) => async (folder: string) => worker["files.list.v1"]({ path: folder, includeHidden: true }, fake.ctx);
  const look = async (fake: ReturnType<typeof fakeCtx>, marks: Mark[], over = list(fake)) => { const out = new Map<string, Seen>(); await lookAt(marks, { list: over, stopped: () => false, found: (part) => { for (const [k, v] of part) out.set(k, v); } }); return out; };
  it("is told from one that is, one whose capitals changed, and a folder that cannot be read", async () => {
    const t = setUp(["a/here.pdf", "a/Plan.md", "b/x"], []);
    const seen = await look(t, [mark("a/here.pdf"), mark("a/plan.md"), mark("a/away.pdf"), mark("nowhere/z.pdf"), mark("a", { kind: "dir" }), mark("b", { kind: "file" })]);
    expect(Object.fromEntries([...seen].map(([path, s]) => [path, s.at]))).toEqual({ "a/here.pdf": "here", "a/plan.md": "renamed", "a/away.pdf": "gone", "nowhere/z.pdf": "gone", a: "here", b: "gone" });
    const shut = await look(t, [mark("a/here.pdf"), mark("top.pdf")], async () => { throw Object.assign(new Error("no"), { code: "forbidden" }); });
    expect([...shut.values()].map((s) => s.at)).toEqual(["unknown", "unknown"]);
    // A workspace that does not answer says nothing about what is in it.
    expect([...(await look(t, [mark("top.pdf")], async () => { throw Object.assign(new Error("no"), { code: "not_found" }); })).values()]).toEqual([{ at: "unknown" }]);
  });
  it("is found by its name and size, and only offered when that is not certain", async () => {
    const t = fakeCtx({ "Signed/contract.pdf": "12345", "Old/contract.pdf": "1", "New/invoice final.pdf": "1234567", "Twice/a/logo.png": "123", "Twice/b/logo.png": "123", "Else/Ines/x": "x" });
    const gone = [mark("Clients/contract.pdf", { size: 5 }), mark("invoice.pdf", { size: 7 }), mark("logo.png", { size: 3 }), mark("Clients/Ines", { kind: "dir" }), mark("lost.txt", { size: 999 })];
    const { trails, all } = await seek(gone, new Set(gone.map((m) => m.path)), { list: list(t), stopped: () => false });
    expect(all).toBe(true);
    expect(trails.get("Clients/contract.pdf")).toMatchObject({ sure: true, leads: [{ path: "Signed/contract.pdf" }] });
    expect(trails.get("invoice.pdf")).toMatchObject({ sure: false, leads: [{ path: "New/invoice final.pdf", why: "same size, another name" }] });
    expect(trails.get("logo.png")).toMatchObject({ sure: false, leads: [{}, {}] });
    expect(trails.get("Clients/Ines")).toMatchObject({ sure: false, leads: [{ path: "Else/Ines" }] });
    expect(trails.get("lost.txt")).toEqual({ sure: false, leads: [] });
  });
});

it("1,000 marks stay quick to read, group and count", () => {
  const marks = Array.from({ length: 1000 }, (_, i) => mark(`Clients/${i % 40}/2026/file ${i}.pdf`, { day: i % 3 ? `2026-12-${String(1 + (i % 28)).padStart(2, "0")}` : undefined })), rows = marks.map((m) => [markKey(m.path), m] as const);
  const began = performance.now();
  for (const [key, m] of rows) readMark(key, m);
  groupMarks(marks, "day", {}, NOW); groupMarks(marks, "mark", {}, NOW); countInside(marks);
  expect(performance.now() - began).toBeLessThan(400);
});

describe("marks that cannot be read", () => {
  const key = markKey("a.pdf"), newer = { path: "a.pdf", kind: "file", mark: "teal", words: "Marta signs both pages", at: 5 };
  const held = () => {
    const rows = new Map<string, unknown>([[key, newer]]);
    const kv = { get: async (k: string) => rows.get(k), set: async (k: string, v: unknown) => { rows.set(k, v); }, delete: async (k: string) => { rows.delete(k); },
      getMany: async (keys: string[]) => Object.fromEntries(keys.filter((k) => rows.has(k)).map((k) => [k, rows.get(k)])) } as unknown as Parameters<typeof changeMark>[0];
    return { rows, kv };
  };
  it("is never written over by a new mark, alone or among many", async () => {
    const { rows, kv } = held();
    expect(await changeMark(kv, "w", { path: "a.pdf", was: undefined, next: mark("a.pdf") })).toBe("unread");
    expect(rows.get(key)).toEqual(newer);
    const many = ["a.pdf", "b.pdf", "c.pdf", "d.pdf", "e.pdf", "f.pdf"].map((path) => ({ path, was: undefined, next: mark(path) }));
    const batch = async (_checks: Record<string, unknown>, entries: Record<string, unknown>) => { for (const [k, v] of Object.entries(entries)) rows.set(k, v); return true; };
    expect(await changeMarks(kv, "w", many, batch)).toEqual(["unread", "done", "done", "done", "done", "done"]);
    expect(rows.get(key)).toEqual(newer);
  });
});
