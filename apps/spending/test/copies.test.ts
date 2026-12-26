// The kept copies of what could not be read: which there are, and bringing back what can be read in them.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { mismatch } from "./schema";

const BOOK = { v: 1, currency: "INR", scale: 2 }, AT = new Date(2026, 11, 18, 9).getTime(), ID = `month:2026-12:${AT}`;
const entry = (id: string, day: number, amount: number, what: string, more: object = {}) => ({ id, date: `2026-12-${String(day).padStart(2, "0")}`, amount, what, cat: "food", at: day, ...more });
const month = (...entries: unknown[]) => ({ v: 1, scale: 2, entries });
let host: TestHost, restore: () => void;
const start = (kv: Record<string, unknown> = {}): void => { host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: { book: BOOK, ...structuredClone(kv) } }); restore = host.clock.install(); };
beforeEach(() => start());
afterEach(() => restore());
const again = (kv: Record<string, unknown>): void => { restore(); start(kv); };

async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
const refused = async (action: keyof Actions, input: unknown): Promise<string> => {
  const before = JSON.stringify([...host.kv]), message = await host.run(worker, action, input as never).then(() => "it went through", (e: Error) => e.message);
  expect(JSON.stringify([...host.kv])).toBe(before);
  return message;
};
const list = async () => (await run("spending.copy.list.v1", {})).copies;
const shown = async (): Promise<string[]> => (await run("spending.month.v1", {})).entries.map((e) => `${e.what} ${e.amount}`);

it("has none until something could not be read", async () => {
  expect(await list()).toEqual([]);
  await run("spending.add.v1", { text: "40 bus" });
  expect(await list()).toEqual([]);
});

it("says in words what each copy is, the newest first, and how much of it can come back", async () => {
  again({
    [`aside:${ID}`]: month(entry("a", 1, 4000, "bus"), entry("b", 2, 9000, "lunch"), { id: "c" }), "month:2026-12": month(entry("a", 1, 4000, "bus")),
    [`aside:book:${AT + 1}`]: { ...BOOK, categories: [{ id: "c_pets", name: "Pets", limit: 50000 }, { id: "c_boat" }] }, [`aside:month:2026-11:${AT + 2}`]: { v: 2, days: {} },
  });
  expect(await list()).toEqual([
    { id: `month:2026-11:${AT + 2}`, what: "Entries in November 2026", at: AT + 2, back: 0, says: "This version of Mini cannot read it. A later one may." },
    { id: `book:${AT + 1}`, what: "Your categories and budgets", at: AT + 1, back: 2, says: "1 category and 1 budget can come back. 1 more cannot be read." },
    { id: ID, what: "Entries in December 2026", at: AT, back: 1, says: "1 entry can come back. 1 more cannot be read." },
  ]);
});

it("adds what is not here, leaves newer work as it is, and adds nothing the second time", async () => {
  const copy = month(entry("a", 1, 4000, "bus"), entry("b", 2, 9000, "lunch"), { id: "c" });
  // Since then: “a” was corrected, and a new one was written down.
  again({ [`aside:${ID}`]: copy, "month:2026-12": month(entry("a", 1, 4500, "bus and tram"), entry("n", 19, 1000, "tea")) });
  expect(await run("spending.copy.restore.v1", { id: ID })).toEqual({ added: 1, message: "Brought back 1 entry. 1 more cannot be read." });
  expect(await shown()).toEqual(["tea 10", "lunch 90", "bus and tram 45"]);
  const after = JSON.stringify([...host.kv]);
  expect(await run("spending.copy.restore.v1", { id: ID })).toEqual({ added: 0, message: "What can be read in it is here already. 1 more cannot be read." });
  expect(JSON.stringify([...host.kv])).toBe(after);
  expect(host.kv.get(`aside:${ID}`)).toEqual(copy);
});

it("knows what is here under another month or another id: moved, written again by its app, or from the same bank file", async () => {
  const by = { app: "dev.mini.bills", key: "rent", mark: "m" };
  again({
    [`aside:${ID}`]: month(entry("moved", 1, 4000, "bus"), entry("bill", 2, 90000, "rent", { by }), entry("row", 3, 500, "POS 42", { from: "i_1" }), entry("own", 3, 500, "tea")),
    "month:2026-11": { v: 1, scale: 2, entries: [{ ...entry("moved", 1, 4000, "bus"), date: "2026-11-30" }] },
    "month:2026-12": month(entry("bill2", 2, 90000, "rent", { by }), entry("row2", 3, 500, "pos 42", { from: "i_2" }), entry("own2", 3, 500, "tea")),
  });
  // Two teas the person typed are two teas.
  expect((await run("spending.copy.restore.v1", { id: ID })).message).toBe("Brought back 1 entry.");
  expect((await shown()).sort()).toEqual(["POS 42 5", "rent 900", "tea 5", "tea 5"].map((x) => x.replace("POS", "pos")).sort());
});

it("does not double an entry that was deleted since when that delete is undone too", async () => {
  again({ [`aside:${ID}`]: month(entry("a", 1, 4000, "bus")), "month:2026-12": month(entry("a", 1, 4000, "bus")) });
  await run("spending.delete.v1", { id: "a" });
  expect((await run("spending.copy.restore.v1", { id: ID })).added).toBe(1);
  expect(await refused("spending.restore.v1", { id: "a" })).toBe("That entry can no longer be brought back.");
  expect(await shown()).toEqual(["bus 40"]);
});

it("brings back categories and limits, never over ones there are now, and tells two of one name apart", async () => {
  const categories = [{ id: "food", name: "Food", limit: 100000 }, { id: "fun", name: "Fun", limit: 20000 }, { id: "c_pets", name: "Pets" }, { id: "c_cat", name: "Cat food" }, { id: "other", name: "Other" }];
  again({ book: { ...BOOK, categories: [{ id: "food", name: "Meals", limit: 70000 }, { id: "c_cat2", name: "Cat food" }] }, [`aside:book:${AT}`]: { ...BOOK, limit: 900000, categories: [...categories, 5] } });
  expect((await run("spending.copy.restore.v1", { id: `book:${AT}` })).message).toBe("Brought back 2 categories and 2 budgets. 1 more cannot be read.");
  const s = await run("spending.setup.v1", {});
  expect(s.limit).toBe(9000);
  expect(s.categories.filter((c) => c.limit || /cat|pets/i.test(c.name)).map((c) => `${c.name} ${c.limit}`)).toEqual(["Meals 700", "Cat food null", "Fun 200", "Pets null", "Cat food (earlier) null"]);
  expect(s.categories.at(-1)?.name).toBe("Other");
  expect((await run("spending.copy.restore.v1", { id: `book:${AT}` })).added).toBe(0);
});

it("leaves the currency alone, and limits in another one", async () => {
  again({ book: { v: 1, currency: "EUR", scale: 2 }, [`aside:book:${AT}`]: { ...BOOK, limit: 900000, categories: [{ id: "c_pets", name: "Pets", limit: 5000 }, 5] } });
  expect((await run("spending.copy.restore.v1", { id: `book:${AT}` })).message).toBe("Brought back 1 category. 1 more cannot be read.");
  expect(await run("spending.setup.v1", {})).toMatchObject({ currency: { code: "EUR" }, limit: null });
});

it("keeps every amount as it was when the copy has other decimals", async () => {
  again({ [`aside:${ID}`]: { v: 1, scale: 0, entries: [entry("a", 1, 40, "bus")] } });
  await run("spending.copy.restore.v1", { id: ID });
  expect(await shown()).toEqual(["bus 40"]);
  // Yen have none: 40.00 is 40 yen, and 40.50 cannot be written down, so it stays in the copy.
  again({ book: { v: 1, currency: "JPY", scale: 0 }, [`aside:${ID}`]: month(entry("a", 1, 4000, "bus"), entry("b", 2, 4050, "tram")) });
  expect((await run("spending.copy.restore.v1", { id: ID })).message).toBe("Brought back 1 entry. 1 more cannot be read.");
  expect(await shown()).toEqual(["bus 40"]);
});

it("changes nothing when a copy cannot be read, and gives it as a file as it was", async () => {
  const value = { v: 2, days: { "2026-12-01": "40 rope" } };
  again({ [`aside:${ID}`]: value, "month:2026-12": month(entry("n", 19, 1000, "tea")) });
  expect(await run("spending.copy.restore.v1", { id: ID })).toEqual({ added: 0, message: "This version of Mini cannot read it. A later one may." });
  expect(await shown()).toEqual(["tea 10"]);
  const file = await run("spending.copy.file.v1", { id: ID });
  expect([file.name, JSON.parse(file.text)]).toEqual(["spending-copy-2026-12.json", value]);
});

it("changes nothing at all when there is no room to save, or the month is full", async () => {
  again({ [`aside:${ID}`]: month(entry("a", 1, 4000, "bus")), "month:2026-12": month(entry("n", 19, 1000, "tea")) });
  const { ctx } = host, before = JSON.stringify([...host.kv]);
  const full = { ...ctx, cap: (c: string, op: string, args: unknown) => (/^(set|compareExchange)/.test(op) ? Promise.reject(Object.assign(new Error("database or disk is full"), { code: "internal" })) : ctx.cap(c, op, args)) } as typeof ctx;
  await expect(worker["spending.copy.restore.v1"]({ id: ID }, full)).rejects.toThrow("Mini could not save it, so nothing was brought back. The copy is still here.");
  expect(JSON.stringify([...host.kv])).toBe(before);
  again({ [`aside:${ID}`]: month(entry("a", 1, 4000, "bus"), entry("b", 1, 4000, "tram")), "month:2026-12": month(...Array.from({ length: 2499 }, (_, i) => entry(`n${i}`, 19, 1000, "tea"))) });
  expect(await refused("spending.copy.restore.v1", { id: ID })).toContain("December 2026 is full");
});

it("deletes a copy and only a copy", async () => {
  again({ [`aside:${ID}`]: { v: 2 }, "month:2026-12": month(entry("n", 19, 1000, "tea")) });
  for (const id of ["", "month:2026-12", "book", undefined]) expect(await refused("spending.copy.delete.v1", { id })).toBe("That copy is not here any more.");
  expect((await run("spending.copy.delete.v1", { id: ID })).message).toBe("Deleted the copy: Entries in December 2026.");
  expect([await list(), await shown()]).toEqual([[], ["tea 10"]]);
});

it("brings back a copy that a save made, and what is damaged now is put aside before it is written over", async () => {
  again({ "month:2026-12": month(entry("a", 1, 4000, "bus"), entry("b", 2, 9000, "lunch"), { id: "c" }) });
  await run("spending.add.v1", { text: "10 tea" });
  const [copy] = await list();
  // Damaged once more, by something else.
  host.kv.set("month:2026-12", month(entry("n", 19, 1000, "tea"), "?"));
  expect((await run("spending.copy.restore.v1", { id: copy?.id ?? "" })).message).toBe("Brought back 2 entries. 1 more cannot be read.");
  expect(await shown()).toEqual(["tea 10", "lunch 90", "bus 40"]);
  expect((await list()).map((c) => c.back)).toEqual([0, 0]);
});
