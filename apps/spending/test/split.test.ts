// One entry over several categories: what it becomes, what still knows it by the bank's row or the app that wrote it, and the way back.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { type Entry, readMonth } from "../src/book";
import { asWholes, fits, intact, partsOf, wholeOf } from "../src/split";
import { join } from "../src/together";
import worker, { type Actions } from "../src/worker";
import { mismatch } from "./schema";

const CASH = { code: "INR", scale: 2 };
const entry = (more: Partial<Entry> = {}): Entry => ({ id: "e_1", date: "2026-12-05", amount: 240000, what: "Big Bazaar", cat: "food", at: 5, ...more });
const split = (e: Entry): Entry[] => { let n = 0; return partsOf(e, [{ amount: 150000, cat: "food" }, { amount: 50000, cat: "gifts", what: "Card" }, { amount: 40000, cat: "home" }], "s_1", () => `p_${++n}`, CASH); };

describe("the parts", () => {
  it("know that they belong together, and make the same entry again", () => {
    const e = entry({ note: "with Sam", ref: "r9", from: "i_1", by: { app: "dev.mini.bills", key: "k", mark: "m" } }), parts = split(e);
    expect(parts.map((p) => [p.id, p.amount, p.what, p.note, p.from])).toEqual([["e_1", 150000, "Big Bazaar", "with Sam", undefined], ["p_1", 50000, "Card", undefined, undefined], ["p_2", 40000, "Big Bazaar", undefined, undefined]]);
    expect(parts.every((p) => p.src && p.src === parts[0]?.src && p.ref === "r9" && p.by?.key === "k")).toBe(true);
    expect(wholeOf(parts)).toEqual(e);
    expect([...intact(parts)]).toEqual(["s_1"]);
    expect(asWholes(parts)).toMatchObject([{ id: "e_1", amount: 240000, what: "Big Bazaar", cat: "food" }]);
  });
  it("fit only while all are there, on one day, and add up", () => {
    const parts = split(entry());
    const but = (i: number, more: Partial<Entry>): Entry[] => parts.map((p, n) => (n === i ? { ...p, ...more } : p));
    expect([fits(parts), fits(parts.slice(1)), fits(but(1, { date: "2026-12-06" })), fits(but(1, { back: true })), fits(but(1, { amount: 1 })), fits([])]).toEqual(["yes", "missing", "apart", "apart", "sum", "missing"]);
  });
  it("are read back from storage in a currency that has more decimals since, and what is damaged is only no part", () => {
    const parts = split(entry()), stored = { v: 1, scale: 0, entries: parts };
    expect(readMonth(stored, "2026-12", { code: "INR", scale: 2 })[0]?.part).toMatchObject({ id: "s_1", of: 24000000, n: 3, at: 0, whole: { what: "Big Bazaar", cat: "food" } });
    for (const part of [null, 3, {}, { id: "s", at: 3, n: 3, of: 5 }, { id: "s", at: 0, n: 2, of: -1 }]) expect(readMonth({ v: 1, scale: 2, entries: [{ ...entry(), part }] }, "2026-12", CASH)).toEqual([entry()]);
  });
  it("are one payment beside a bill and a shared cost", () => {
    const given = { month: "2026-12", today: "2026-12-20", bills: [{ id: "b", name: "Big Bazaar card", date: "2026-12-05", day: "2026-12-05", amount: 240000, estimated: false, state: "paid" as const }], shared: [] };
    const j = join({ ...given, entries: split(entry()) });
    expect([j.spent, j.written, j.count, j.bills]).toEqual([240000, 240000, 3, []]);
  });
});

describe("the actions", () => {
  let host: TestHost, restore: () => void;
  beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: { book: { v: 1, currency: "INR", scale: 2 } } }); restore = host.clock.install(); });
  afterEach(() => restore());
  type Id = keyof Actions & string;
  async function run<K extends Id>(action: K, input: Actions[K]["input"], as?: { app: string }): Promise<Awaited<Actions[K]["output"]>> {
    const actor = as ? { actor: { kind: "app" as const, appId: as.app } } : {};
    const out = await host.run(worker, action, input, actor as never) as Awaited<Actions[K]["output"]>;
    host.clock.advance(1000);
    expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
    return out;
  }
  const undo = (u: { action: string; input: Record<string, unknown> } | null | undefined): Promise<unknown> => run(u?.action as Id, u?.input as never);
  const refused = async (action: Id, input: unknown): Promise<string> => {
    const before = JSON.stringify([...host.kv]), said = await host.run(worker, action, input as never).then(() => "it went through", (e: Error) => e.message);
    expect(JSON.stringify([...host.kv])).toBe(before);
    return said;
  };
  const stored = (month = "2026-12"): Entry[] => (host.kv.get(`month:${month}`) as { entries: Entry[] } | undefined)?.entries ?? [];
  const PARTS = [{ amount: 1500, category: "Food" }, { amount: 900, category: "Gifts", what: "Present" }];
  const add = async (text = "2400 Big Bazaar"): Promise<string> => (await run("spending.add.v1", { text })).entry.id;

  it("splits, says so in the lists, and goes back exactly", async () => {
    const id = await add(), before = JSON.stringify(stored());
    const r = await run("spending.split.v1", { id, parts: PARTS });
    expect(r.message).toBe("Split ₹2,400 for Big Bazaar: ₹1,500 in Food, ₹900 in Gifts.");
    expect(r.entries).toMatchObject([{ id, amount: 1500, category: "Food", partOf: 2400, allParts: true }, { amount: 900, what: "Present", category: "Gifts", partOf: 2400, allParts: true }]);
    expect(await run("spending.month.v1", {})).toMatchObject({ total: 2400, count: 2, entries: [{ id, partOf: 2400, allParts: true }, { allParts: true }] });
    expect((await run("spending.search.v1", { query: "present" })).entries).toMatchObject([{ partOf: 2400, allParts: true }]);
    await undo(r.undo);
    expect(JSON.stringify(stored())).toBe(before);
  });
  it("puts it back together later from any part, and splits it again with its undo", async () => {
    const id = await add(), r = await run("spending.split.v1", { id, parts: PARTS }), other = r.entries[1]?.id ?? "";
    await run("spending.update.v1", { id: other, note: "for Mia" });
    // Its first undo would lose that note.
    expect(await refused("spending.split.undo.v1", r.undo.input)).toContain("changed again since");
    const back = await run("spending.split.undo.v1", { id: other });
    expect(back.message).toMatch(/^Put back together: ₹2,400 for Big Bazaar in /);
    expect(stored()).toHaveLength(1);
    await undo(back.undo);
    expect((await run("spending.month.v1", {})).entries.map((e) => [e.amount, e.category, e.what, e.note, e.allParts])).toEqual([[1500, "Food", "Big Bazaar", undefined, true], [900, "Gifts", "Present", "for Mia", true]]);
  });
  it("refuses what does not add up, a part of a part, and parts that are not all there", async () => {
    const id = await add();
    expect(await refused("spending.split.v1", { id, parts: [PARTS[0], { amount: 800, category: "Gifts" }] })).toContain("₹100 is left");
    expect(await refused("spending.split.v1", { id, parts: [PARTS[0], { amount: 1000, category: "Gifts" }] })).toContain("₹100 too much");
    expect(await refused("spending.split.v1", { id, parts: [{ amount: 2400, category: "Food" }] })).toContain("at least two");
    expect(await refused("spending.split.v1", { id, parts: [{ amount: 2400, category: "Food" }, { amount: 0, category: "Gifts" }] })).toContain("above 0");
    expect(await refused("spending.split.v1", { id, parts: [PARTS[0], { amount: 900, category: "Sweets" }] })).toContain("There is no category “Sweets”.");
    expect(await refused("spending.split.v1", { id: "gone", parts: PARTS })).toContain("not here any more");
    expect(await refused("spending.split.undo.v1", { id })).toContain("not a part");
    const { entries } = await run("spending.split.v1", { id, parts: PARTS }), other = entries[1]?.id ?? "";
    expect(await refused("spending.split.v1", { id, parts: PARTS })).toContain("part of a split entry already");
    const edit = await run("spending.update.v1", { id: other, amount: 901 });
    expect(await refused("spending.split.undo.v1", { id })).toContain("no longer add up to ₹2,400");
    await undo(edit.undo);
    const gone = await run("spending.delete.v1", { id: other });
    expect(await refused("spending.split.undo.v1", { id })).toContain("deleted or moved");
    expect((await run("spending.month.v1", {})).entries[0]).toMatchObject({ partOf: 2400 });
    expect((await run("spending.month.v1", {})).entries[0]).not.toHaveProperty("allParts");
    await undo(gone.undo);
    expect((await run("spending.split.undo.v1", { id })).entry.amount).toBe(2400);
  });
  it("splits money back too, in halves of the smallest part, on a leap day", async () => {
    const { entry: e } = await run("spending.add.v1", { amount: 0.03, what: "Fee", date: "2024-02-29", moneyBack: true });
    await run("spending.split.v1", { id: e.id, parts: [{ amount: 0.01, category: "Food" }, { amount: 0.02, category: "Food" }] });
    expect(await run("spending.month.v1", { month: "2024-02" })).toMatchObject({ total: -0.03, count: 2 });
  });

  const BANK = { text: "Date,Description,Amount\n2026-12-05,BIG BAZAAR,-2400.00\n2026-12-06,CAFE,-90.00\n", name: "bank.csv" };
  const OFX = (name: string) => ({ name: "bank.ofx", text: `OFXHEADER:100\n<OFX><CURDEF>INR<BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261205<TRNAMT>-2400.00<FITID>A77<NAME>${name}</STMTTRN></BANKTRANLIST></OFX>` });
  it("does not bring the same bank file in again, whichever part is left", async () => {
    await run("spending.import.v1", BANK);
    const { entries: [found] } = await run("spending.search.v1", { query: "bazaar" });
    const { entries: [one, two] } = await run("spending.split.v1", { id: found?.id ?? "", parts: PARTS });
    expect(await run("spending.import.v1", BANK)).toMatchObject({ added: 0, alreadyHere: 2 });
    await run("spending.update.v1", { id: two?.id ?? "", what: "Vase", amount: 700 });
    await run("spending.delete.v1", { id: one?.id ?? "" });
    expect(await run("spending.import.v1", BANK)).toMatchObject({ added: 0, alreadyHere: 2 });
  });
  it("still brings in a real payment of a part's amount, and a second one of the whole", async () => {
    await run("spending.import.v1", BANK);
    const { entries: [found] } = await run("spending.search.v1", { query: "bazaar" });
    await run("spending.split.v1", { id: found?.id ?? "", parts: [{ amount: 1500, category: "Food" }, { amount: 900, category: "Gifts" }] });
    const more = { ...BANK, text: `${BANK.text}2026-12-05,BIG BAZAAR,-900.00\n2026-12-05,BIG BAZAAR,-2400.00\n` };
    expect(await run("spending.import.v1", more)).toMatchObject({ added: 2, alreadyHere: 2 });
  });
  it("knows the bank's own id for it, though the bank writes it differently now", async () => {
    await run("spending.import.v1", OFX("BIG BAZAAR"));
    const [e] = stored();
    expect(e?.ref).toBeTruthy();
    await run("spending.split.v1", { id: e?.id ?? "", parts: PARTS });
    expect(await run("spending.import.v1", OFX("BIG BAZAAR PUNE 0042"))).toMatchObject({ added: 0, alreadyHere: 1 });
  });
  it("knows its own exported file, from before the split and from after it", async () => {
    const id = await add(), before = (await run("spending.export.v1", {})).csv;
    await run("spending.split.v1", { id, parts: PARTS });
    const after = (await run("spending.export.v1", {})).csv;
    expect(await run("spending.import.v1", { text: before, name: "spending.csv" })).toMatchObject({ added: 0, alreadyHere: 1 });
    expect(await run("spending.import.v1", { text: after, name: "spending.csv" })).toMatchObject({ added: 0, alreadyHere: 2 });
  });
  it("stays, as the person's own, when its import is taken back", async () => {
    const r = await run("spending.import.v1", BANK), { entries: [found] } = await run("spending.search.v1", { query: "bazaar" }), id = found?.id ?? "";
    await run("spending.split.v1", { id, parts: PARTS });
    await run("spending.split.undo.v1", { id });
    await run("spending.split.v1", { id, parts: PARTS });
    expect((await run("spending.import.undo.v1", { id: r.id })).removed).toBe(1);
    expect((await run("spending.month.v1", {})).count).toBe(2);
  });
  it("is one entry of the app that wrote it, and the person's own", async () => {
    const as = { app: "dev.mini.bills" }, key = "bill-1:2026-12-05";
    const { entry: e } = await run("spending.add.v1", { amount: 2400, what: "Card", date: "2026-12-05", key }, as);
    const { entries: [one] } = await run("spending.split.v1", { id: e.id, parts: PARTS });
    expect((await run("spending.add.v1", { amount: 2400, what: "Card", date: "2026-12-05", key }, as)).already).toBe(true);
    expect((await run("spending.linked.v1", { prefix: "bill-1" }, as)).entries).toEqual([{ key, id: e.id, date: "2026-12-05", amount: 2400, what: "Card", changed: true }]);
    expect((await run("spending.linked.update.v1", { key, amount: 2500 }, as)).result).toBe("kept");
    // With the first part gone the others still stand for the payment, and that part can come back beside them.
    const gone = await run("spending.delete.v1", { id: one?.id ?? "" });
    expect((await run("spending.add.v1", { amount: 2400, what: "Card", date: "2026-12-05", key }, as)).already).toBe(true);
    await undo(gone.undo);
    expect((await run("spending.month.v1", {})).total).toBe(2400);
  });

  describe("several at once", () => {
    it("deletes entries of several months in one step and brings all of them back", async () => {
      const ids: string[] = [];
      for (const date of ["2026-12-02", "2026-11-30", "2026-10-31"]) for (const amount of [10, 20]) ids.push((await run("spending.add.v1", { amount, what: "Tea", date })).entry.id);
      const stay = ids.pop(), before = JSON.stringify([...host.kv].filter(([k]) => k.startsWith("month:")).sort());
      const r = await run("spending.delete.many.v1", { ids: [...ids, "gone", ids[0] ?? ""] });
      expect(r).toMatchObject({ deleted: 5, total: 70, message: "Deleted 5 entries, ₹70 in all." });
      expect([...host.kv.keys()].filter((k) => k.startsWith("month:"))).toEqual(["month:2026-10"]);
      expect(stored("2026-10").map((e) => e.id)).toEqual([stay]);
      const back = await run("spending.restore.v1", r.undo.input as { together: string });
      expect(back).toMatchObject({ restored: 5, message: "Brought back 5 entries." });
      expect(JSON.stringify([...host.kv].filter(([k]) => k.startsWith("month:")).sort())).toBe(before);
      expect(await refused("spending.restore.v1", r.undo.input)).toContain("no longer be brought back");
      await undo(back.undo);
      expect((await run("spending.search.v1", { query: "tea" })).count).toBe(1);
      expect(await refused("spending.delete.many.v1", { ids: ["gone"] })).toContain("not here any more");
      expect(await refused("spending.delete.many.v1", { ids: [] })).toContain("must be a list");
    });
    it("keeps hundreds for an undo that fits a card, also after more is deleted, and moves them in one write", async () => {
      const months = Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, "0")}`);
      for (const m of months) host.kv.set(`month:${m}`, { v: 1, scale: 2, entries: Array.from({ length: 50 }, (_, i) => ({ id: `${m}-${i}`, date: `${m}-01`, amount: 100, what: "Tea", cat: "food", at: i })) });
      const ids = months.flatMap((m) => Array.from({ length: 50 }, (_, i) => `${m}-${i}`)), one = await add("5 bus");
      let writes = 0;
      const set = host.kv.set.bind(host.kv);
      host.kv.set = (k, v) => { if (k === "month:2025-01") writes++; return set(k, v); };
      const moved = await run("spending.categories.set.v1", { entries: ids.map((id) => ({ id, category: "Fun" })) });
      expect([moved.changed, writes]).toEqual([600, 1]);
      await run("spending.update.v1", { id: ids[0] ?? "", category: "Gifts" });
      await undo(moved.undo);
      expect((await run("spending.search.v1", { category: "Food", query: "tea" })).count).toBe(599);
      const r = await run("spending.delete.many.v1", { ids });
      expect(JSON.stringify(r.undo).length).toBeLessThan(200);
      await run("spending.delete.v1", { id: one });
      expect(await run("spending.restore.v1", r.undo.input as { together: string })).toMatchObject({ restored: 600 });
      expect((await run("spending.restore.v1", { id: one })).entry.what).toBe("bus");
    });
    it("brings back only what is not here again by now", async () => {
      const as = { app: "dev.mini.bills" }, bill = { amount: 50, what: "Net", date: "2026-12-05", key: "n:1" };
      const { entry: e } = await run("spending.add.v1", bill, as), tea = await add("10 tea"), r = await run("spending.delete.many.v1", { ids: [e.id, tea] });
      await run("spending.add.v1", bill, as);
      expect(await run("spending.restore.v1", r.undo.input as { together: string })).toMatchObject({ restored: 1, message: "Brought back 1 entry. 1 was in Spending already." });
      expect((await run("spending.month.v1", {})).total).toBe(60);
    });
    it("does not bring back an entry that its app wrote again and the person split since", async () => {
      const as = { app: "dev.mini.bills" }, bill = { amount: 2400, what: "Card", date: "2026-12-05", key: "n:1" };
      const { entry: e } = await run("spending.add.v1", bill, as), tea = await add("10 tea"), r = await run("spending.delete.many.v1", { ids: [e.id, tea] });
      const { entry: again } = await run("spending.add.v1", bill, as);
      await run("spending.split.v1", { id: again.id, parts: PARTS });
      expect(await run("spending.restore.v1", r.undo.input as { together: string })).toMatchObject({ restored: 1, message: "Brought back 1 entry. 1 was in Spending already." });
      expect((await run("spending.month.v1", {})).total).toBe(2410);
    });
    it("exports only the ones asked for", async () => {
      const ids = [await add("10 tea"), await add("20 bus")];
      const f = await run("spending.export.v1", { ids: [ids[1] ?? ""] });
      expect([f.name, f.rows, f.csv.includes("bus"), f.csv.includes("tea")]).toEqual(["spending-selected.csv", 1, true, false]);
      expect(await refused("spending.export.v1", { ids: ["gone"] })).toContain("not here any more");
    });
  });
});
