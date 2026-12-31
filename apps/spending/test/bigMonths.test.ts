// A month with more words than one stored value holds (1 MB) is kept in several, and nothing about it changes for the person.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import type { Entry } from "../src/book";
import { bytesOf, PART_BYTES, readParts, spread } from "../src/parts";
import type { Actions } from "../src/worker";
import worker from "../src/worker";

const NOTE = "Bought for the office and to be paid back at the end of the quarter with the receipt kept in the blue folder. ".repeat(5).slice(0, 480);
const HINDI = "किराना दुकान से खरीदारी मुंबई शाखा संदर्भ संख्या और भुगतान का विवरण यहाँ लिखा है";
let host: TestHost, restore: () => void;
const start = (kv: Record<string, unknown> = {}): void => { host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: { book: { v: 1, currency: "INR", scale: 2 }, ...kv } }); restore = host.clock.install(); };
const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> => host.run(worker, action, input) as Promise<Awaited<Actions[K]["output"]>>;
const file = (month: string, n: number, what: string, note = ""): string => ["Date,Description,Category,Amount spent,Currency,Note", ...Array.from({ length: n }, (_x, i) => `${month}-${String((i % 28) + 1).padStart(2, "0")},${what} ${i},Food,${i + 1}.50,INR,${note}`)].join("\r\n");
const kept = (month: string): string[] => [...host.kv.keys()].filter((k) => k.startsWith(`month:${month}`)).sort();
const inMonth = async (month: string) => (await run("spending.month.v1", { month, limit: 2500 })).entries;
beforeEach(() => start());
afterEach(() => restore());

describe("a very large month", () => {
  it("is imported whole, comes in once, and is taken back whole", async () => {
    const text = file("2026-11", 2400, "Shop", NOTE), done = await run("spending.import.v1", { text, name: "a.csv" });
    expect(done).toMatchObject({ added: 2400, months: ["2026-11"] });
    expect(kept("2026-11")).toEqual(["month:2026-11", "month:2026-11:2", "month:2026-11:3"]);
    const entries = await inMonth("2026-11");
    expect(entries).toHaveLength(2400);
    expect(entries.map((e) => e.date)).toEqual(entries.map((e) => e.date).sort().reverse());
    expect((await run("spending.setup.v1", {})).months).toEqual(["2026-11"]);
    expect(await run("spending.import.v1", { text, name: "a.csv" })).toMatchObject({ added: 0, alreadyHere: 2400 });
    expect(await run("spending.import.undo.v1", { id: done.id })).toMatchObject({ removed: 2400 });
    expect(kept("2026-11")).toEqual([]);
  });

  it("takes changes, a move to another large month, a delete and its Undo", async () => {
    await run("spending.import.v1", { files: ["2026-10", "2026-11"].map((m) => ({ text: file(m, 2400, "Shop", NOTE), name: m })) });
    const [first] = await inMonth("2026-11"), last = (await inMonth("2026-11")).at(-1);
    if (!first || !last) throw new Error("nothing there");
    await run("spending.update.v1", { id: last.id, date: "2026-10-31", what: "Moved" });
    expect((await inMonth("2026-10"))[0]).toMatchObject({ id: last.id, what: "Moved" });
    expect(await inMonth("2026-11")).toHaveLength(2399);
    const { undo } = await run("spending.delete.v1", { id: first.id });
    expect((await inMonth("2026-11")).some((e) => e.id === first.id)).toBe(false);
    await run("spending.restore.v1", undo.input as { id: string });
    expect((await inMonth("2026-11"))[0]).toEqual(first);
    const all = (await inMonth("2026-11")).map((e) => ({ id: e.id, category: "Fun" }));
    expect(await run("spending.categories.set.v1", { entries: all })).toMatchObject({ changed: 2399 });
    expect(new Set((await inMonth("2026-11")).map((e) => e.category))).toEqual(new Set(["Fun"]));
  });

  it("that an earlier version kept as one value opens as it was, and grows past it", async () => {
    restore();
    const entries = Array.from({ length: 1700 }, (_x, i) => ({ id: `e${i}`, date: "2026-12-01", amount: 100 + i, what: `Shop ${i}`, cat: "food", at: i, note: NOTE }));
    start({ "month:2026-12": { v: 1, scale: 2, entries } });
    expect(bytesOf(host.kv.get("month:2026-12"))).toBeGreaterThan(960_000);
    expect(await inMonth("2026-12")).toHaveLength(1700);
    for (let i = 0; i < 200; i += 50) await run("spending.import.v1", { text: file("2026-12", 50, `More ${i}`, NOTE), name: "b.csv" });
    await run("spending.add.v1", { text: "12 tea" });
    const now = await inMonth("2026-12");
    expect(now).toHaveLength(1901);
    expect(now.filter((e) => e.id.startsWith("e") && /^Shop /.test(e.what))).toHaveLength(1700);
    expect(kept("2026-12").length).toBeGreaterThan(1);
  });

  it("puts what cannot be read in one of its values aside, never over it", async () => {
    await run("spending.import.v1", { text: file("2026-11", 2400, "Shop", NOTE), name: "a.csv" });
    const second = host.kv.get("month:2026-11:2") as { entries: Entry[] }, [e] = second.entries;
    const damaged = { ...second, entries: [...second.entries, { id: "x", date: "?" }] };
    host.kv.set("month:2026-11:2", damaged);
    await run("spending.delete.v1", { id: e?.id ?? "" });
    const { copies } = await run("spending.copy.list.v1", {});
    expect(copies).toMatchObject([{ what: "Entries in November 2026", back: 1 }]);
    expect(host.kv.get(`aside:${copies[0]?.id}`)).toEqual(damaged);
  });
});

it("takes back an import of many months in a script that needs more room", async () => {
  const months = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"];
  const { added, id } = await run("spending.import.v1", { files: months.map((m) => ({ text: file(m, 2300, HINDI), name: m })) });
  expect(added).toBe(13_800);
  expect((await run("spending.import.undo.v1", { id })).removed).toBe(13_800);
});

it("reads many very full months a few at a time, as a script has only so much room", async () => {
  const months = Array.from({ length: 30 }, (_x, i) => `${2024 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
  const fill = (n: number): void => { for (const m of months) host.kv.set(`month:${m}`, { v: 1, scale: 2, entries: Array.from({ length: n }, (_x, i) => ({ id: `${m}-${i}`, date: `${m}-01`, amount: 100 + i, what: i ? "Shop" : "First", cat: "food", at: i })) }); };
  /** How many months each reading of storage brings, for a search and for all as a file. */
  const reads = async (): Promise<number[]> => {
    const before = host.calls.length;
    expect((await run("spending.search.v1", { query: "first" })).count).toBe(30);
    expect((await run("spending.export.v1", {})).csv.match(/First/g)).toHaveLength(30);
    return host.calls.slice(before).flatMap((c) => (c.op === "getMany" ? [(c.args as { keys: string[] }).keys.filter((k) => k.startsWith("month:")).length] : []));
  };
  fill(1600);
  expect(Math.max(...await reads())).toBe(3);
  fill(10);
  expect(Math.max(...await reads())).toBe(8);
  // How full the next ones are is known only once they are read: after many light months no more than a script has room for, however full.
  fill(1);
  expect(Math.max(...await reads())).toBe(8);
});

it("imports thirty years at once, a few payments a month", async () => {
  const days = Array.from({ length: 360 }, (_x, i) => `${1996 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-15`);
  const done = await run("spending.import.v1", { text: ["Date,Description,Amount", ...days.map((d) => `${d},Rent,500`)].join("\n"), name: "rent.csv" });
  expect(done.added).toBe(360);
  expect((await run("spending.import.undo.v1", { id: done.id })).removed).toBe(360);
});

describe("the values of a month", () => {
  const entry = (id: string, size: number): Entry => ({ id, date: "2026-12-01", amount: 1, what: "", cat: "food", at: 1, note: "x".repeat(size) });
  it("are one as long as it fits, and one again once it does", () => {
    const big = [entry("a", 400_000), entry("b", 400_000)];
    expect(spread(big, new Map()).map((p) => p.map((e) => e.id))).toEqual([["a"], ["b"]]);
    expect(spread(big.slice(1), new Map([["b", 1]]))).toHaveLength(1);
  });
  it("keep an entry where it was", () => {
    const at = new Map([["a", 0], ["b", 1], ["c", 1]]);
    expect(spread([entry("new", 200_000), entry("c", 100_000), entry("b", 400_000), entry("a", 400_000)], at).map((p) => p.map((e) => e.id))).toEqual([["a", "new"], ["c", "b"]]);
    expect(PART_BYTES).toBeLessThan(1_000_000);
  });
  it("count an entry once that two of them have, as when another window writes between two reads", () => {
    const e = entry("a", 1), cash = { code: "INR", scale: 2 } as const;
    expect(readParts({ "month:2026-12": { v: 1, scale: 2, more: 2, entries: [e] }, "month:2026-12:2": { v: 1, scale: 2, entries: [e] } }, "2026-12", cash).entries).toEqual([e]);
  });
});
