// Deletes and changes of many entries against a simple model, with storage that takes far less than the real one: so every kind of
// step, a write that is too much after all, a month that is full and a stop half way come up in a few hundred entries.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import type { Entry } from "../src/book";
import type { Actions, Undo } from "../src/worker";

/** An eightieth of the real ones, and of what storage takes: 1 MB for a value and 4 MB for a write. */
const PART = 8000, VALUE = 13_100, BATCH = 52_400, MONTH = 120;
vi.mock("../src/limits", async (real) => ({ ...(await real<object>()), MONTH_MAX: 120, PART_BYTES: 8000, STEP_BYTES: 16_250, IMPORT_STEP: 30_000, BIN_BYTES: 11_250, TRASH_BYTES: 8000 }));
const { default: worker } = await import("../src/worker");

const size = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).byteLength;
/** What grows with the entries: the rest is small beside the real limits. */
const large = (key: string): boolean => /^(month:|bin:|trash$)/.test(key);
let store: TestHost, host: TestHost, restore: () => void, writes = 0, stopAt = Number.POSITIVE_INFINITY, meanwhile: (() => Promise<void>) | undefined;
beforeEach(() => {
  writes = 0; stopAt = Number.POSITIVE_INFINITY; meanwhile = undefined;
  const now = new Date(2026, 11, 20, 10);
  store = createTestHost({ manifest, now, kv: { book: { v: 1, currency: "INR", scale: 2 } } });
  host = createTestHost({ manifest, now, caps: { "storage.kv": async (op, args) => {
    if (op === "compareExchangeMany") {
      if (++writes >= stopAt) throw Object.assign(new Error("The disk is full."), { code: "internal" });
      const { checks, entries = {} } = args as { checks: Record<string, { value?: unknown }>; entries?: Record<string, unknown> };
      const sent = [...Object.entries(checks).map(([k, c]) => [k, c.value] as const), ...Object.entries(entries)].filter(([k, v]) => large(k) && v !== undefined).map(([, v]) => size(v));
      if (Math.max(0, ...sent) > VALUE || sent.reduce((a, b) => a + b, 0) > BATCH) throw Object.assign(new Error("a conditional batch may be at most 4 MiB"), { code: "invalid_input" });
      const then = meanwhile; meanwhile = undefined; await then?.();
    }
    return store.ctx.cap("storage.kv", op, args);
  } } });
  restore = host.clock.install();
});
afterEach(() => restore());

const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> => host.run(worker, action, input) as Promise<Awaited<Actions[K]["output"]>>;
const undo = (u: Undo | undefined) => run((u?.action ?? "") as "spending.restore.v1", u?.input as never);
/** Everything there is, by its id, as it is stored. */
function live(): Map<string, string> {
  const all = new Map<string, string>();
  for (const [key, value] of store.kv) if (key.startsWith("month:")) for (const e of (value as { entries: Entry[] }).entries) { expect(all.has(e.id), `${e.id} is there twice`).toBe(false); all.set(e.id, JSON.stringify(Object.fromEntries(Object.entries(e).sort(([a], [b]) => (a < b ? -1 : 1))))); }
  return all;
}
const months = ["2026-01", "2026-02", "2026-03", "2026-04"];
/** Every stored value of the months, whatever the order of an entry's own fields. */
const kvOf = (): Record<string, unknown> => JSON.parse(JSON.stringify(Object.fromEntries([...store.kv].filter(([k]) => k.startsWith("month:")))));
const file = (month: string, n: number, tag: string, words = 160): string => ["Date,Description,Category,Amount spent,Currency,Note", ...Array.from({ length: n }, (_x, i) => `${month}-${String((i % 28) + 1).padStart(2, "0")},${tag} ${i},Food,${i + 1}.50,INR,${"note ".repeat(words / 5).slice(0, (i * 37) % words)}`)].join("\r\n");
const fill = async (n = MONTH): Promise<void> => { for (const m of months) await run("spending.import.v1", { text: file(m, n, `Shop ${m}`), name: m }); };
const every = (n: number): string[] => [...live().keys()].filter((_id, i) => i % n === 0);

it("a delete over several full months goes in steps, and one Undo brings every byte back", async () => {
  await fill();
  const before = kvOf(), ids = every(2), all = live();
  const r = await run("spending.delete.many.v1", { ids });
  expect(r).toMatchObject({ deleted: ids.length, message: expect.stringMatching(/^Deleted 240 entries, ₹[\d,.]+ in all\.$/) });
  expect(r.stopped).toBeUndefined();
  expect([...live().keys()]).toEqual([...all.keys()].filter((id) => !ids.includes(id)));
  expect([...store.kv.keys()].filter((k) => k.startsWith("bin:")).length).toBeGreaterThan(1);
  expect(await undo(r.undo)).toMatchObject({ restored: ids.length, message: "Brought back 240 entries." });
  expect(kvOf()).toEqual(before);
  expect([...store.kv.keys()].filter((k) => k.startsWith("bin"))).toEqual([]);
  await expect(undo(r.undo)).rejects.toThrow("can no longer be brought back");
});

it("leaves the smaller deletes before it their own Undo", async () => {
  await fill();
  const small: Undo[] = [], before = live();
  for (const id of every(60)) small.push((await run("spending.delete.v1", { id })).undo);
  const r = await run("spending.delete.many.v1", { ids: every(2) });
  for (const u of small) await undo(u);
  await undo(r.undo);
  expect(live()).toEqual(before);
});

it("what an earlier version kept in the trash comes back as ever, also once a large delete was made", async () => {
  await fill();
  const at = Date.now(), entry = (id: string, date: string, what: string) => ({ id, date, amount: 1250, what, cat: "food", at: 5, note: "kept" });
  store.kv.set("trash", { v: 1, items: [
    { at, scale: 2, entry: entry("old1", "2026-07-05", "Tea") },
    { at, scale: 2, entry: entry("old2", "2026-07-06", "Bus"), set: "d_old" }, { at, scale: 2, entry: entry("old3", "2026-08-06", "Tram"), set: "d_old" },
  ] });
  const r = await run("spending.delete.many.v1", { ids: every(2) });
  expect(await run("spending.restore.v1", { together: "d_old" })).toMatchObject({ restored: 2, entry: { id: "old2", what: "Bus", amount: 12.5 }, message: "Brought back 2 entries." });
  expect(await run("spending.restore.v1", { id: "old1" })).toMatchObject({ entry: { what: "Tea", note: "kept" } });
  expect((store.kv.get("trash") as { items: unknown[] }).items).toEqual([]);
  expect(await undo(r.undo)).toMatchObject({ restored: 240 });
});

it("one that stops half way says how many went and why, and Undo brings those back, also when that stops too", async () => {
  await fill();
  const before = kvOf();
  stopAt = writes + 3;
  const ids = every(2), r = await run("spending.delete.many.v1", { ids });
  expect(r.stopped).toBe("The disk is full.");
  expect(r.message).toMatch(new RegExp(`^Deleted ${r.deleted} of 240 entries, ₹[\\d,.]+ in all, then it stopped\\. The disk is full\\.$`));
  expect(r.deleted).toBeGreaterThan(0); expect(live().size).toBe(480 - r.deleted);
  stopAt = writes + 2;
  await expect(undo(r.undo)).rejects.toMatchObject({ code: "conflict", message: expect.stringMatching(/^Brought back \d+ of \d+ entries, then it stopped\. The disk is full\. Undo again brings back the rest\.$/) });
  stopAt = Number.POSITIVE_INFINITY;
  await undo(r.undo);
  expect(kvOf()).toEqual(before);
  // Nothing went: a refusal as ever, and nothing is kept for it.
  stopAt = writes + 1;
  await expect(run("spending.delete.many.v1", { ids })).rejects.toThrow("The disk is full.");
  expect(kvOf()).toEqual(before);
  expect(store.kv.has("bins")).toBe(false);
});

it("a month that got full meanwhile keeps its own waiting, and the others come back", async () => {
  await fill();
  const before = live(), ids = every(2), r = await run("spending.delete.many.v1", { ids });
  const more = await run("spending.import.v1", { text: file("2026-02", 55, "Later"), name: "later" });
  await expect(undo(r.undo)).rejects.toMatchObject({ code: "conflict", message: "Brought back 185 entries. February 2026 is full: a month holds up to 120 entries. 55 more have no room yet. Delete some there, then undo again." });
  await expect(undo(r.undo)).rejects.toThrow(/^February 2026 is full: .* 55 more have no room yet/);
  await run("spending.import.undo.v1", { id: more.id });
  expect(await undo(r.undo)).toMatchObject({ restored: 55 });
  expect(live()).toEqual(before);
});

it("another window deletes some of the same ones meanwhile: each Undo brings back its own", async () => {
  await fill();
  const before = live(), ids = every(2);
  let other: Actions["spending.delete.many.v1"]["output"] | undefined;
  meanwhile = async () => { other = await store.run<typeof other>(worker, "spending.delete.many.v1", { ids: [...ids.slice(0, 10), ...ids.slice(-20)] }); };
  const mine = await run("spending.delete.many.v1", { ids });
  expect([mine.deleted, other?.deleted]).toEqual([ids.length - 30, 30]);
  expect(live().size).toBe(240);
  await undo(mine.undo);
  expect(live().size).toBe(480 - (other?.deleted ?? 0));
  await undo(other?.undo);
  expect(live()).toEqual(before);
});

it("one of many comes back by its id, and is not doubled by the Undo of all", async () => {
  await fill();
  const before = live(), ids = every(2), r = await run("spending.delete.many.v1", { ids }), one = ids[100] ?? "";
  const back = await run("spending.restore.v1", { id: one });
  expect(back).toMatchObject({ entry: { id: one }, message: expect.stringMatching(/^Brought back Shop /) });
  expect(live().get(one)).toBe(before.get(one));
  expect(await undo(r.undo)).toMatchObject({ restored: 239 });
  expect(live()).toEqual(before);
});

it("an import that is taken back leaves the categories that a large delete still needs", async () => {
  const brought = await run("spending.import.v1", { text: `${file("2026-01", 120, "a").replaceAll(",Food,", ",Bonsai,")}\r\n${file("2026-02", 120, "b").split("\r\n").slice(1).join("\r\n").replaceAll(",Food,", ",Bonsai,")}`, name: "a" });
  const r = await run("spending.delete.many.v1", { ids: every(2) });
  expect(store.kv.has("bins")).toBe(true);
  await run("spending.import.undo.v1", { id: brought.id });
  await undo(r.undo);
  expect((await run("spending.search.v1", { query: "note" })).entries[0]?.category).toBe("Bonsai");
});

it("other changes of many that stop half way say so, and what they did can be taken back or gone on with", async () => {
  await fill();
  const ids = every(2), entries = ids.map((id) => ({ id, category: "Fun" })), before = await run("spending.search.v1", { category: "Food", limit: 1 });
  stopAt = writes + 3;
  const moved = await run("spending.categories.set.v1", { entries });
  expect(moved).toMatchObject({ stopped: "The disk is full.", message: `Moved ${moved.changed} entries to Fun, then it stopped. The disk is full.` });
  stopAt = Number.POSITIVE_INFINITY;
  await undo(moved.undo);
  expect((await run("spending.search.v1", { category: "Food", limit: 1 })).count).toBe(before.count);

  stopAt = writes + 4;
  const texts = { files: ["2026-05", "2026-06", "2026-07"].map((m) => ({ text: file(m, 120, `New ${m}`), name: m })) }, half = await run("spending.import.v1", texts);
  expect(half.message).toBe(`Added ${half.added} of 360 entries from 3 files, then it stopped. The disk is full. Import it again for the rest.`);
  stopAt = Number.POSITIVE_INFINITY;
  const rest = await run("spending.import.v1", texts);
  expect(half.added + rest.added).toBe(360);
  stopAt = writes + 2;
  await expect(run("spending.import.undo.v1", { id: rest.id })).rejects.toThrow(/^Took back \d+ of \d+ entries from 3 files, then it stopped\. The disk is full\. Take it back again for the rest\.$/);
  stopAt = Number.POSITIVE_INFINITY;
  expect((await run("spending.import.undo.v1", { id: rest.id })).message).toMatch(/^Took back \d+ entries from 3 files\.$/);
  expect(live().size).toBe(480 + half.added);
});

it("lets the oldest of many large deletes go, with what was kept for it", async () => {
  await fill();
  const undos: Undo[] = [];
  for (let i = 0; i < 12; i++) {
    const r = await run("spending.delete.many.v1", { ids: every(2) });
    undos.push(r.undo);
    await run("spending.import.v1", { files: months.map((m) => ({ text: file(m, 60, `Round ${i}`), name: m })) });
  }
  const { sets } = store.kv.get("bins") as { sets: { set: string; steps: { n: number }[] }[] };
  expect(sets).toHaveLength(10);
  expect([...store.kv.keys()].filter((k) => k.startsWith("bin:")).sort()).toEqual(sets.flatMap((b) => b.steps.map((s) => `bin:${b.set}:${s.n}`)).sort());
  await expect(undo(undos[0])).rejects.toThrow("can no longer be brought back");
  host.clock.set(new Date(2026, 11, 29, 10));
  for (let i = 0; i < 2; i++) await run("spending.delete.v1", { id: every(1)[0] ?? "" });
  expect([...store.kv.keys()].filter((k) => k.startsWith("bin"))).toEqual([]);
});

it.each([1, 2, 3, 4, 5, 6])("any order of changes, deletes and undos agrees with a simple list (%i)", async (seed) => {
  let s = seed * 7919;
  const rnd = (n: number): number => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return Math.floor((s / 0x7fffffff) * n) % n; };
  let model = live();
  const deleted = new Map<string, Map<string, string>>(), undos = new Map<string, Undo>();
  const some = (): string[] => { const ids = [...model.keys()], each = 1 + rnd(6), from = rnd(each); return ids.filter((_id, i) => i % each === from); };
  /** What may stop it: a disk that is full here, a month that is, and nothing else. */
  const stopped = (e: Error): null => { if (stopAt === Number.POSITIVE_INFINITY || !e.message.includes("The disk is full.")) expect(e.message).toMatch(/ is full: a month holds|would have more than|can no longer be brought back/); return null; };
  for (let turn = 0; turn < 60; turn++) {
    stopAt = rnd(4) ? Number.POSITIVE_INFINITY : writes + 1 + rnd(5);
    const what = rnd(10), before = live();
    expect(before).toEqual(model);
    if (what < 3) {
      await run("spending.import.v1", { files: months.slice(0, 1 + rnd(4)).map((m) => ({ text: file(m, 1 + rnd(110), `T${turn}`), name: m })) }).catch(stopped);
      model = live();
      for (const [id, e] of before) expect(model.get(id)).toBe(e);
    } else if (what < 6 && model.size) {
      const ids = some(), r = await run("spending.delete.many.v1", { ids }).catch(stopped), now = live(), gone = new Map([...before].filter(([id]) => !now.has(id)));
      expect(gone.size).toBe(r?.deleted ?? 0);
      for (const id of gone.keys()) expect(ids).toContain(id);
      if (r) { if (r.stopped) expect(r.stopped).toBe("The disk is full."); const key = String(r.undo.input.together); deleted.set(key, gone); undos.set(key, r.undo); if (!r.stopped) expect(gone.size).toBe(ids.length); }
      model = now;
    } else if (what < 9 && undos.size) {
      const [key, u] = [...undos][rnd(undos.size)] ?? ["", undefined], was = deleted.get(key) ?? new Map<string, string>();
      const err = await undo(u).then(() => null, (e: Error & { code?: string }) => { stopped(e); return e; }), now = live(), back = [...now.keys()].filter((id) => !before.has(id));
      for (const [id, e] of before) expect(now.get(id)).toBe(e);
      for (const id of back) { expect(now.get(id)).toBe(was.get(id)); was.delete(id); }
      if (err?.code === "not_found") { expect(back).toHaveLength(0); expect(store.kv.get("trash") && JSON.stringify(store.kv.get("trash")).includes(key)).toBeFalsy(); undos.delete(key); }
      else if (!err) { expect(was.size).toBe(0); undos.delete(key); }
      model = now;
    } else if (model.size) {
      const ids = some();
      await run("spending.categories.set.v1", { entries: ids.map((id) => ({ id, category: ["Fun", "Gifts", "Food"][rnd(3)] ?? "" })) }).then((r) => { if (r.stopped) expect(r.stopped).toBe("The disk is full."); }, stopped);
      model = live();
      expect([...model.keys()].sort()).toEqual([...before.keys()].sort());
    }
    for (const m of months) expect([...model.values()].filter((e) => e.includes(`"date":"${m}`)).length).toBeLessThanOrEqual(MONTH);
    for (const [k, v] of store.kv) if (large(k)) expect(size(v)).toBeLessThan(VALUE);
  }
  stopAt = Number.POSITIVE_INFINITY;
  // Whatever is still kept can still come back whole, once there is room.
  for (const [key, u] of undos) {
    const was = deleted.get(key) ?? new Map<string, string>();
    if (live().size) await run("spending.delete.many.v1", { ids: [...live().keys()] });
    const err = await undo(u).then(() => null, (e: { code?: string }) => e.code);
    if (err) { expect(err).toBe("not_found"); continue; }
    expect(live()).toEqual(was);
  }
});
it("has limits like the real ones", () => { expect(PART / VALUE).toBeCloseTo(640_000 / 1_048_576, 2); expect(BATCH).toBeLessThanOrEqual(4 * VALUE); });

it("says how much of what came in was added when it stops half way, and takes back just that", async () => {
  const rows = Array.from({ length: 12 }, (_x, m) => `2025-${String(m + 1).padStart(2, "0")}-05,Pay ${m},,${m + 100}`), head = "Date,Description,Debit,Credit";
  const pays = { text: [head, ...rows].join("\n"), name: "bank.csv", moneyIn: true }, both = { ...pays, text: [head, "2025-01-01,Shop,5,", ...rows].join("\n") }, last = async () => (await run("spending.setup.v1", {})).lastImport?.count;
  // Noted, six months written, and then no more.
  stopAt = writes + 3;
  const half = await run("spending.import.v1", pays);
  expect(half).toMatchObject({ added: 0, moneyIn: 6, message: "Added 6 of 12 payments that came in from bank.csv, then it stopped. The disk is full. Import it again for the rest." });
  stopAt = Number.POSITIVE_INFINITY;
  const rest = await run("spending.import.v1", pays);
  expect(rest).toMatchObject({ moneyIn: 6 });
  expect((await run("spending.import.undo.v1", { id: rest.id })).message).toBe("Took back 6 payments that came in from bank.csv.");
  await run("spending.import.undo.v1", { id: half.id });
  // The entries went in, and nothing of what came in.
  stopAt = writes + 3;
  const one = await run("spending.import.v1", both);
  expect(one).toMatchObject({ added: 1, message: "Added 1 of 1 entry and 0 of 12 payments that came in from bank.csv, then it stopped. The disk is full. Import it again for the rest." });
  stopAt = Number.POSITIVE_INFINITY;
  await run("spending.import.undo.v1", { id: one.id });
  // Nothing at all: no import is left to take back.
  stopAt = writes + 1;
  await expect(run("spending.import.v1", pays)).rejects.toThrow("The disk is full.");
  stopAt = Number.POSITIVE_INFINITY;
  expect(await last()).toBeUndefined();
  // Taking back stops half way too, and goes on where it stopped.
  const all = await run("spending.import.v1", both);
  stopAt = writes + 3;
  await expect(run("spending.import.undo.v1", { id: all.id })).rejects.toThrow("Took back 1 entry and 6 of 12 payments that came in from bank.csv, then it stopped. The disk is full. Take it back again for the rest.");
  stopAt = Number.POSITIVE_INFINITY;
  expect((await run("spending.import.undo.v1", { id: all.id })).removed).toBe(6);
});

it("counts only what it added when another window brought in some of the same meanwhile", async () => {
  const text = "Date,Description,Debit,Credit\n2025-01-05,Pay,,100\n2025-02-05,Pay,,200\n";
  meanwhile = async () => { await store.run(worker, "spending.import.v1", { text: text.replace("2025-02-05,Pay,,200\n", ""), name: "other.csv", moneyIn: true }); };
  const r = await run("spending.import.v1", { text, name: "bank.csv", moneyIn: true });
  expect(r).toMatchObject({ moneyIn: 1 });
  expect((await run("spending.import.undo.v1", { id: r.id })).message).toBe("Took back 1 payment that came in from bank.csv.");
});
