import { expect, it } from "vitest";
import { planRows } from "../src/focusTogether";
import type { FocusRow } from "../src/inFocus";
import { blockOf, cameOf, changeBlock, DAY_MS, endOfKey, foundBlock, lastCame, OWN_MAX, overPromises, parseBlocks, planBlock, promiseLines, promiseProblem, promiseValue, promiseWords, PROMISE_MAX, titleToShare, withBlock, type How, type OwnBlock, type PromiseEntry } from "../src/promises";

const MIN = 60_000, NOW = 29_000_000 * MIN + 20_000, END = 29_000_025, KEY = String(END);
const entry = (by: string, key = KEY, words = "Write", o: { how?: How; name?: string; at?: number; id?: string; pending?: true } = {}): PromiseEntry =>
  ({ id: o.id ?? `${key}:${by}`, by, at: o.at ?? 1, value: promiseValue(words, o.name ?? by, o.how), ...(o.pending ? { pending: true } : {}) });
const row = (until: number, me: boolean, ...others: string[]): FocusRow => ({ key: String(until), until: until * MIN, me, others: others.map((id) => ({ id, name: id })), names: others, join: 25 });
const plan = (tag: string, start: number, minutes: number, me: boolean, ...others: string[]) => ({ tag, start: start * MIN, end: (start + minutes) * MIN, me, others: others.map((id) => ({ id, name: id })) });

it("takes only whole entries: a key, a name, one clean line and an answer it knows", () => {
  expect(promiseProblem(`${KEY}:u1`, { name: "Asha", words: "Write" })).toBeNull();
  expect(promiseProblem(`${KEY}.ab12:u1`, { name: "", words: "Write", how: "partly" })).toBeNull();
  for (const id of ["u1", "x:u1", "0:u1", `${KEY}.AB:u1`, `${KEY}.:u1`, "12345678901:u1"]) expect(promiseProblem(id, { name: "", words: "W" })).toBe("id");
  for (const [v, why] of [[null, "not a promise"], [[], "not a promise"], [{ words: "W" }, "name"], [{ name: "x".repeat(201), words: "W" }, "name"], [{ name: "", words: "" }, "words"], [{ name: "", words: "a\nb" }, "words"], [{ name: "", words: "\u202Eabc" }, "words"], [{ name: "", words: "x".repeat(PROMISE_MAX + 1) }, "words"], [{ name: "", words: "W", how: "great" }, "how"]] as const) expect(promiseProblem(`${KEY}:u1`, v)).toBe(why);
  const long = promiseWords(`  ${"é ".repeat(100)}`);
  expect(long.length).toBeLessThanOrEqual(PROMISE_MAX);
  expect(promiseProblem(`${KEY}:u1`, promiseValue("\u{1F600}".repeat(90), "n".repeat(400)))).toBeNull();
});

it("an entry counts for whoever the Portal says wrote it, and not once its block is a day over or too far off", () => {
  const all = [entry("u2"), entry("u3", KEY, "Not mine", { id: `${KEY}:u2x` }), entry("u4", `${KEY}.ab`)];
  expect(promiseLines(all, KEY, "me", NOW).map((l) => l.id)).toEqual(["u2"]);
  expect(promiseLines([entry("u2")], KEY, "me", endOfKey(KEY) + DAY_MS - 1)).toHaveLength(1);
  expect(promiseLines([entry("u2")], KEY, "me", endOfKey(KEY) + DAY_MS)).toEqual([]);
  expect(promiseLines([entry("u2", String(END + 500))], String(END + 500), "me", NOW)).toEqual([]);
});

it("names the person first and the others by name, in the same order whoever answers", () => {
  const all = [entry("u3", KEY, "C", { name: "Cara\u202E" }), entry("me", KEY, "M", { at: 9 }), entry("u2", KEY, "A", { name: "Asha" })];
  expect(promiseLines(all, KEY, "me", NOW).map((l) => [l.name, l.words, l.me])).toEqual([["me", "M", true], ["Asha", "A", false], ["Cara", "C", false]]);
  const after = all.map((e) => (e.by === "u3" ? { ...e, at: 99, value: { ...e.value, how: "not" as const } } : e));
  expect(promiseLines(after, KEY, "me", NOW).map((l) => l.id)).toEqual(["me", "u2", "u3"]);
});

it("what came of it names those who said something, and nobody else", () => {
  const lines = promiseLines([entry("me", KEY, "M", { how: "done" }), entry("u2", KEY, "A", { how: "done", name: "Asha" }), entry("u3", KEY, "R", { how: "partly", name: "Rico" }), entry("u4", KEY, "D", { name: "Dov" })], KEY, "me", NOW);
  expect(cameOf(lines)).toEqual([{ how: "done", me: true, names: ["Asha"] }, { how: "partly", me: false, names: ["Rico"] }]);
  expect(cameOf(lines.filter((l) => !l.how))).toEqual([]);
});

it("each date of a plan, and a plan that was moved, is a block of its own", () => {
  const a = plan("p1", 29_000_000, 25, true), next = plan("p1", 29_000_000 + 1440, 25, true), moved = plan("p1", 29_000_030, 25, true), longer = plan("p1", 29_000_000, 60, true);
  expect(new Set([a, next, moved, longer].map(planBlock)).size).toBe(4);
  expect(endOfKey(planBlock(a))).toBe(a.end);
  // Those who went along with a move are in the new one together, and who stayed is not.
  const value = (start: number, name: string) => ({ start: start * MIN, minutes: 25, words: "", name });
  const rows = planRows([{ id: "p1:u1", by: "u1", at: 1, value: value(29_000_005, "Asha") }, { id: "p1:u2", by: "u2", at: 2, value: value(29_000_005, "Ben") }, { id: "p1:u3", by: "u3", at: 3, value: value(29_000_000, "Cara") }], "u2", NOW);
  expect(rows.map((r) => [planBlock(r), r.others.map((o) => o.id)])).toEqual([["29000025.p1", ["u3"]], ["29000030.p1", ["u1"]]]);
});

it("joining takes the block those people have already, then that of their plan, then the minute they end", () => {
  const at = { entries: [], plans: [], now: NOW };
  expect(blockOf(row(END, false, "u2"), at)).toBe(KEY);
  const theirs = plan("p1", 29_000_000, 25, false, "u2");
  expect(blockOf(row(END, false, "u2"), { ...at, plans: [theirs] })).toBe(`${KEY}.p1`);
  // A plan of other people that happens to end then, or theirs that is to come, is not it.
  expect(blockOf(row(END, false, "u2"), { ...at, plans: [plan("p2", 29_000_000, 25, true, "u9"), plan("p3", 29_000_010, 15, false, "u2")] })).toBe(KEY);
  // Asha gave her block more time after she shared: whoever joins her now is still in that block.
  expect(blockOf(row(END + 15, false, "u2"), { ...at, entries: [entry("u2", `${KEY}.p1`)] })).toBe(`${KEY}.p1`);
  // What she said of a block that is over is another one.
  expect(blockOf(row(END + 15, false, "u2"), { ...at, entries: [entry("u2", KEY, "W", { how: "done" }), entry("u2", String(END - 60)), entry("u8", String(END + 1))] })).toBe(String(END + 15));
});

it("finds the block of a plan they are in, and of whoever joined them, and none for somebody who focuses alone", () => {
  const o = { entries: [], plans: [], rows: [], now: NOW, began: NOW - 10_000, end: endOfKey(KEY) + 30_000, showing: true, me: "me" };
  expect(foundBlock(o)).toBeNull();
  const mine = plan("p1", 29_000_000, 25, true, "u2");
  expect(foundBlock({ ...o, plans: [mine], showing: false })).toBe(`${KEY}.p1`);
  expect(foundBlock({ ...o, plans: [mine], end: o.end + 10 * MIN })).toBeNull();
  // One that began well before the plan did is not it.
  expect(foundBlock({ ...o, plans: [mine], began: NOW - 10 * MIN })).toBeNull();
  expect(foundBlock({ ...o, rows: [row(END, true, "u2")] })).toBe(KEY);
  expect(foundBlock({ ...o, rows: [row(END, false, "u2")] })).toBeNull();
  expect(foundBlock({ ...o, entries: [entry("u2")] })).toBe(KEY);
  // Not somebody who does not show when they focus: nobody can have joined them.
  expect(foundBlock({ ...o, entries: [entry("u2")], rows: [row(END, true, "u2")], showing: false })).toBeNull();
  // Nor a plan of others that ends then.
  expect(foundBlock({ ...o, entries: [entry("u2", `${KEY}.p9`)] })).toBeNull();
});

it("keeps a few of the person's own blocks, each in its place, and reads anything", () => {
  const b = (began: string, key = KEY, place = "w"): OwnBlock => ({ began, place, key });
  expect(parseBlocks("x")).toEqual([]);
  expect(parseBlocks([null, { began: 1 }, { ...b("a"), key: "x" }, { ...b("a"), words: " Write  it ", skipped: true, off: 1, more: 2 }])).toEqual([{ ...b("a"), words: "Write it", skipped: true }]);
  const one = withBlock([], b("a"), NOW);
  expect(withBlock(one, b("a", "5", "other"), NOW)).toBe(one);
  expect(withBlock(one, b("b"), endOfKey(KEY) + DAY_MS).map((x) => x.began)).toEqual(["b"]);
  let many: readonly OwnBlock[] = [];
  for (let i = 0; i < 40; i++) many = withBlock(many, b(`b${i}`), NOW);
  expect(many).toHaveLength(12);
  expect(many.at(-1)?.began).toBe("b39");
  expect(changeBlock(one, b("a"), { off: false })).toBe(one);
  expect(changeBlock(one, b("z"), { off: true })).toBe(one);
  expect(changeBlock(changeBlock(one, b("a"), { words: "W", off: true }), b("a"), { off: false })).toEqual([{ ...b("a"), words: "W" }]);
});

it("one line for the latest block here that somebody said something of, for a day", () => {
  const blocks: OwnBlock[] = [{ began: "a", place: "w", key: String(END - 60) }, { began: "b", place: "w", key: KEY }, { began: "c", place: "w", key: String(END + 1), off: true }, { began: "d", place: "other", key: String(END + 2) }];
  const entries = [entry("u2", String(END - 60), "W", { how: "done", name: "Asha" }), entry("u2", KEY), entry("u3", String(END + 1), "W", { how: "not" }), entry("u3", String(END + 2), "W", { how: "not" })];
  const o = { place: "w", me: "me", now: endOfKey(KEY) };
  expect(lastCame(blocks, entries, o)).toEqual({ end: endOfKey(String(END - 60)), parts: [{ how: "done", me: false, names: ["Asha"] }] });
  expect(lastCame(blocks, [...entries, entry("u4", KEY, "W", { how: "partly", name: "Rico" })], o)?.parts).toEqual([{ how: "partly", me: false, names: ["Rico"] }]);
  expect(lastCame(blocks, entries, { ...o, now: endOfKey(String(END - 60)) + DAY_MS })).toBeUndefined();
});

it("takes away only the person's own old entries, and any past a dozen", () => {
  const later = endOfKey(KEY) + DAY_MS;
  expect(overPromises([entry("me"), entry("u2"), entry("me", String(END + 5)), entry("me", String(END - 1), "W", { pending: true })], "me", later)).toEqual([`${KEY}:me`]);
  const many = Array.from({ length: OWN_MAX + 3 }, (_, i) => entry("me", String(END + i)));
  expect(overPromises(many, "me", NOW)).toEqual([`${END + 2}:me`, `${END + 1}:me`, `${END}:me`]);
});

it("offers a title the person wrote, and never a name that Focus gave the block", () => {
  expect(titleToShare("  Write the  spec ", ["Deep block", ""])).toBe("Write the spec");
  for (const t of ["", "Focus together", "Focus block", "Focus with Asha and Ben", "Deep block", "Writing hour"]) expect(titleToShare(t, ["Deep block", "Writing hour"])).toBe("");
});
