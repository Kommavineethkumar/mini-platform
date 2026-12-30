// Saved data (docs/design/builder-saved-data.md): what is changed, taken back and brought in, and what is never written over. The
// app in Mini is the real worker's actions over a pretend storage.
import { describe, expect, it } from "vitest";
import { askedActions } from "./asked-actions";
import { type AppRecord, type Move, recordWorkerConfig, tablesOf } from "../src/core/app/records";
import { applyToKv, groupsOf, type Kv, makeRecord, type PlainValue, readRows, readValues, savedAs, tools, undoMoves, withLeaf } from "../src/core/savedData";
import { layOut, mapped, planImport } from "../src/core/savedImport";
import { MiniData } from "../src/core/savedMini";
import { readSheetText } from "../src/core/sheet";

const html = `<script type="application/json" data-mini-tables>{"clients":{"one":"client","title":"name","fields":{"name":"text!"}},"jobs":{"one":"job","title":"name","fields":{"name":"text!","status":"choice:To do|Done","client":"link:clients","price":"number","due":"date"}}}</script>`;
const tables = tablesOf(html);
const [clients, jobs] = [tables.find((t) => t.name === "clients"), tables.find((t) => t.name === "jobs")] as [(typeof tables)[number], (typeof tables)[number]];
const rowsOf = (kv: Kv) => readRows(tables, kv).rows;
const add = (kv: Kv, t: typeof jobs, given: Record<string, unknown>) => { const to = makeRecord(tables, t, given, null, rowsOf(kv)); return { kv: applyToKv(tables, kv, [{ table: t.name, from: null, to }]).kv, to }; };
const move = (table: string, from: AppRecord | null, to: AppRecord | null): Move => ({ table, from, to });

function trial() {
  const a = add({ "app:settings": '{"goal":5}' }, clients, { name: "Harbor Dental" });
  const b = add(a.kv, jobs, { name: "Paint", client: a.to.id, price: 100 });
  return { kv: b.kv, client: a.to, job: b.to };
}

describe("data from trying it here", () => {
  it("writes only the fields that changed, over what the app wrote meanwhile", () => {
    const { kv, job } = trial();
    const other = { ...kv, [`tb:jobs:${job.id}`]: { ...job, status: "Done" } };
    const { kv: next, done } = applyToKv(tables, other, [move("jobs", job, { ...job, price: 120 })]);
    expect(rowsOf(next).get("jobs")?.[0]).toMatchObject({ price: 120, status: "Done" });
    expect(done.moves).toHaveLength(1);
    expect(next["app:settings"]).toBe('{"goal":5}');
  });

  it("leaves a value that was changed meanwhile, and says so", () => {
    const { kv, job } = trial();
    const other = { ...kv, [`tb:jobs:${job.id}`]: { ...job, price: 300 } };
    const { kv: next, done } = applyToKv(tables, other, [move("jobs", job, { ...job, price: 120 })]);
    expect(rowsOf(next).get("jobs")?.[0]?.price).toBe(300);
    expect(done.left).toHaveLength(1);
  });

  it("takes a change and a delete back, and keeps what was changed since", () => {
    const { kv, job } = trial();
    const act = applyToKv(tables, kv, [move("jobs", job, { ...job, price: 120, status: "Done" })]);
    const now = rowsOf(act.kv).get("jobs")?.[0] as AppRecord;
    const since = applyToKv(tables, act.kv, [move("jobs", now, { ...now, price: 999 })]).kv;
    const back = undoMoves(tables, act.done.moves, rowsOf(since));
    const after = applyToKv(tables, since, back.moves).kv;
    expect(rowsOf(after).get("jobs")?.[0]).toMatchObject({ price: 999, status: "To do" });
    const gone = applyToKv(tables, kv, [move("jobs", job, null)]);
    expect(rowsOf(gone.kv).get("jobs")).toHaveLength(0);
    const again = applyToKv(tables, gone.kv, undoMoves(tables, gone.done.moves, rowsOf(gone.kv)).moves).kv;
    expect(rowsOf(again).get("jobs")?.[0]).toMatchObject({ id: job.id, name: "Paint", price: 100 });
  });

  it("refuses a value that does not fit and does not touch the record", () => {
    const { kv, job } = trial();
    expect(() => makeRecord(tables, jobs, { price: "a lot" }, job, rowsOf(kv))).toThrow(/price/);
  });
});

describe("a spreadsheet", () => {
  const job = (text: string) => { const sheet = readSheetText(text); return layOut({ from: "jobs.csv", book: { names: [""], sheet: async () => sheet }, which: 0, sheet, t: jobs }); };
  it("adds, skips what is here, and leaves a bad row out without half of it", async () => {
    const { kv } = trial();
    const { plan } = await planImport(job("Name,Status,Client,Price\nPaint,Done,Harbor Dental,50\nFence,Done,New Client,75\n,Done,,20\n"), tables, rowsOf(kv));
    expect(plan).toMatchObject({ skipped: 1, here: 1 });
    expect(plan.problems.map((p) => p.row)).toEqual([4]);
    const after = rowsOf(applyToKv(tables, kv, plan.moves).kv);
    expect(after.get("jobs")?.map((r) => [r.name, r.price])).toEqual([["Paint", 100], ["Fence", 75]]);
    expect(after.get("clients")?.map((r) => r.name)).toEqual(["Harbor Dental", "New Client"]);
  });
  it("updates only the columns of the file when asked to", async () => {
    const { kv, client } = trial();
    const j = job("Name,Price\nPaint,55\n");
    const { plan } = await planImport({ ...j, found: "update" }, tables, rowsOf(kv));
    expect(rowsOf(applyToKv(tables, kv, plan.moves).kv).get("jobs")?.[0]).toMatchObject({ price: 55, client: client.id });
    expect(mapped(j, 1, null).map[1]).toBeNull();
  });
});

describe("what is kept outside the lists", () => {
  it("changes one part and leaves the rest as it was", () => {
    const kv = { "app:settings": '{"goal":5,"names":["Ana","Ben"],"deep":{"on":true}}', "tb:jobs:x": {} };
    const v = readValues(kv)[0] as PlainValue;
    expect(readValues(kv)).toHaveLength(1);
    expect(groupsOf(v.value).groups.flatMap((g) => g.leaves.map((l) => l.value))).toEqual(expect.arrayContaining([5, true]));
    const next = savedAs(v, withLeaf(v.value, ["names", 1], "Cy"), kv["app:settings"]);
    expect(JSON.parse(next as string)).toEqual({ goal: 5, names: ["Ana", "Cy"], deep: { on: true } });
  });
});

describe("data in your Mini", () => {
  function mini(of = tables) {
    const kv = new Map<string, unknown>();
    const ctx = { cap: async (_c: string, op: string, a: Record<string, unknown> = {}) => {
      if (op === "get") return { value: kv.get(String(a.key)) ?? null };
      if (op === "set") kv.set(String(a.key), a.value);
      if (op === "setMany") for (const [k, v] of Object.entries(a.entries as object)) kv.set(k, v);
      if (op === "delete") kv.delete(String(a.key));
      if (op === "deleteMany") for (const k of a.keys as string[]) kv.delete(k);
      if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(String(a.prefix))) };
      if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(String(a.prefix))).map(([key, value]) => ({ key, value })) };
      if (op === "getMany") return { values: Object.fromEntries((a.keys as string[]).map((k) => [k, kv.get(k)])) };
      return {};
    } };
    const id = "local.jobs", actions = askedActions(recordWorkerConfig(id, of, "Jobs"));
    const called: string[] = [];
    const call = async (action: string, input: unknown) => { called.push(action); const h = actions[action]; if (!h) throw new Error(`no ${action}`); return h(input as never, ctx as never); };
    return { data: new MiniData(call, id, of), kv, called };
  }
  const read = async (d: MiniData) => new Map(await Promise.all(tables.map(async (t) => [t.name, await d.load(t)] as const)));

  it("adds with links, changes, empties and removes through the app's own actions, and takes it back", async () => {
    const { data, called } = mini();
    const client = makeRecord(tables, clients, { name: "Harbor Dental" }, null, new Map());
    const job = makeRecord(tables, jobs, { name: "Paint", client: client.id, price: 100 }, null, new Map([["clients", [client]]]));
    const added = await data.apply([move("jobs", null, job), move("clients", null, client)]);
    expect(added.left).toEqual([]);
    const rows = await read(data), saved = rows.get("jobs")?.[0] as AppRecord;
    expect(saved).toMatchObject({ name: "Paint", price: 100, client: rows.get("clients")?.[0]?.id });
    const changed = await data.apply([move("jobs", saved, { ...saved, price: null, status: "Done" })]);
    expect((await read(data)).get("jobs")?.[0]).toMatchObject({ price: null, status: "Done" });
    await data.apply(undoMoves(tables, changed.moves, await read(data)).moves);
    expect((await read(data)).get("jobs")?.[0]).toMatchObject({ price: 100, status: "To do" });
    const undone = undoMoves(tables, added.moves, await read(data));
    await data.apply(undone.moves);
    expect([...(await read(data)).values()].flat()).toEqual([]);
    expect(called.every((a) => a.startsWith("local.jobs."))).toBe(true);
  });

  it("shows archived records and numbers, and a record that is put back has its own again", async () => {
    const of = tablesOf(`<script type="application/json" data-mini-tables>{"bills":{"one":"bill","title":"client","fields":{"number":"numbered: B-01","client":"text!","amount":"number"}}}</script>`);
    const [t] = of as [(typeof of)[number]];
    const { data, kv } = mini(of);
    const bill = (id: string, n: number, more = {}) => kv.set(`tb:bills:${id}`, { id, client: id, amount: n, createdAt: n, updatedAt: n, "~:no": `B-0${n}`, ...more });
    bill("oak", 1, { "~:old": { at: 5, by: "" } });
    bill("elm", 2);
    const rows = await data.load(t);
    // An archived record is no reason to say that they are shared, which would lock the whole list.
    expect(data.shared).toBe("");
    expect(rows.map((r) => [t.fields.map((f) => tools.work(t, r)[f.name]), !!tools.old(r)])).toEqual([[["B-01", "oak", 1], true], [["B-02", "elm", 2], false]]);
    const gone = await data.apply(rows.map((r) => move("bills", r, null)));
    expect(await data.load(t)).toEqual([]);
    const back = await data.apply(undoMoves(of, gone.moves, new Map([["bills", []]])).moves);
    expect(back.left).toEqual([]);
    expect((await data.load(t)).map((r) => [tools.numberOf(t, r), r.client, !!tools.old(r)])).toEqual([["B-01", "oak", true], ["B-02", "elm", false]]);
    // The next new one goes on after the highest.
    await data.apply([move("bills", null, makeRecord(of, t, { client: "Ash" }, null, new Map()))]);
    expect((await data.load(t)).map((r) => tools.numberOf(t, r))).toEqual(["B-01", "B-02", "B-03"]);
  });
  it("reads a long list in few calls, and page by page from an app that was made before", async () => {
    const { data, kv, called } = mini();
    const words = "x".repeat(500);
    for (let i = 0; i < 5000; i++) kv.set(`tb:clients:${i}`, { id: String(i), name: `${words}${i}`, createdAt: i, updatedAt: i });
    const rows = await data.load(clients);
    expect([rows.length, rows[4999]?.name, called.length]).toEqual([5000, `${words}4999`, 2]);
    // The Agent still gets a page at most.
    const asked: unknown[] = [];
    const older = new MiniData(async (_action, input) => { const { skip } = input as { skip: number }; asked.push(skip); return { items: rows.slice(skip, skip + 200), total: rows.length }; }, "local.jobs", tables);
    expect([(await older.load(clients)).length, asked.length]).toEqual([5000, 25]);
  });
  it("changes many in one call, empties too, and says which one the app did not take", async () => {
    const { data, kv, called } = mini();
    for (let i = 0; i < 40; i++) kv.set(`tb:jobs:j${i}`, { id: `j${i}`, name: `Job ${i}`, status: "To do", client: null, price: i, notes: "", createdAt: i + 1, updatedAt: i + 1 });
    const rows = await data.load(jobs);
    const done = await data.apply(rows.map((r, i) => move("jobs", r, { ...r, status: "Done", ...(i === 3 ? { price: null } : i === 4 ? { status: "To do", price: "a lot" } : {}) })));
    expect(called.filter((a) => !a.includes(".list."))).toEqual(["local.jobs.jobs.import.v1"]);
    expect([done.moves.length, done.left]).toEqual([39, [{ name: "Job 4", message: "The price must be a number." }]]);
    const now = await data.load(jobs);
    expect(now.map((r) => r.status)).toEqual(rows.map((_, i) => (i === 4 ? "To do" : "Done")));
    expect([now[3]?.price, now[5]?.price]).toEqual([null, 5]);
    await data.apply(undoMoves(tables, done.moves, await read(data)).moves);
    expect((await data.load(jobs)).map((r) => [r.status, r.price])).toEqual(rows.map((_, i) => ["To do", i]));
  });
  it("a record goes into an app that was made before it took a number along", async () => {
    const { kv } = mini();
    const calls: unknown[] = [];
    const old = new MiniData(async (action, input) => {
      if (!action.includes(".import.")) return { items: [], total: 0 };
      const { records } = input as { records: Record<string, unknown>[] };
      calls.push(records);
      return { problems: records.flatMap((r, i) => ("~:pin" in r ? [{ row: i + 1, message: 'There is no "~:pin" on the clients. A field you can set is one of name.' }] : [])) };
    }, "local.jobs", tables);
    const to = { ...makeRecord(tables, clients, { name: "Harbor Dental" }, null, new Map()), "~:pin": true };
    const done = await old.apply([move("clients", null, to)]);
    expect([done.left, done.moves.length, calls]).toEqual([[], 1, [[{ name: "Harbor Dental", "~:pin": true }], [{ name: "Harbor Dental" }]]]);
    expect(kv.size).toBe(0);
  });
});
