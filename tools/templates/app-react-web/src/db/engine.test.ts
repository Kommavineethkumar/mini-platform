// The promises the database makes: nothing is lost, nothing is half stored, two windows do not undo each other. Your own tests go in
// app.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb, Problem, table, type Schema, type Store } from "./engine.ts";

interface Box { id: string; code: string; name: string; place: string; count: number }
const tables = { boxes: table<Box>({ needs: ["name"], unique: ["code"], index: ["place"], search: ["code", "name"] }) };
const schema: Schema<typeof tables> = { version: 1, tables };
const box = (i: number) => ({ code: `B-${i}`, name: `Box ${i}`, place: `Shelf ${i % 7}`, count: i });

/** Storage in memory, as Mini keeps it: values are copies, and `fail` says what goes wrong on the way there or back. */
function memory(data = new Map<string, string>()) {
  const m = {
    data, calls: 0, written: 0,
    fail: (_op: string, _n: number): "before" | "after" | undefined => undefined,
  };
  const on = async <T>(op: string, run: () => T): Promise<T> => {
    const n = ++m.calls;
    await new Promise((r) => setTimeout(r, 0));
    const how = m.fail(op, n);
    if (how === "before") throw new Error("Mini did not answer.");
    const out = run();
    await new Promise((r) => setTimeout(r, 0));
    if (how === "after") throw new Error("The answer was lost.");
    return out;
  };
  const put = (e: Record<string, unknown>) => { for (const [k, v] of Object.entries(e)) { const s = JSON.stringify(v); assert.ok(s.length < 1_000_000, "a value fits in Mini's storage"); m.written += s.length; data.set(k, s); } };
  const store: Store = {
    get: (keys) => on("get", () => Object.fromEntries(keys.filter((k) => data.has(k)).map((k) => [k, JSON.parse(data.get(k)!)]))),
    put: (e) => on("put", () => put(e)),
    swap: (key, expected, e, remove) => on("swap", () => {
      assert.ok(1 + Object.keys(e).length + remove.length <= 500 && JSON.stringify(e).length < 3_500_000, "a swap fits in one request");
      if ((data.get(key) ?? undefined) !== (expected === undefined ? undefined : JSON.stringify(expected))) return false;
      put(e); for (const k of remove) data.delete(k);
      return true;
    }),
    list: (p) => on("list", () => [...data.keys()].filter((k) => k.startsWith(p))),
    remove: (keys) => on("remove", () => { for (const k of keys) data.delete(k); }),
  };
  return Object.assign(m, { store });
}
const codes = (db: { tables: { boxes: { all(): Iterable<Box> } } }) => [...db.tables.boxes.all()].map((b) => b.code).sort();
/** A new window on the same storage, with nothing going wrong. */
const fresh = (m: { data: Map<string, string> }) => openDb(schema, memory(m.data).store);

test("rows are found again after opening: by word, by value, in order, a page at a time", async () => {
  const m = memory(), db = await openDb(schema, m.store);
  db.write("Import", (t) => { for (let i = 0; i < 3000; i++) t.boxes.insert(box(i)); });
  await db.saved();
  const { boxes } = (await fresh(m)).tables;
  assert.equal(boxes.count, 3000);
  assert.equal(boxes.find({ words: "BOX 299" }).total, 13);
  assert.equal(boxes.find({ where: { place: "Shelf 3" }, filter: (b) => b.count > 2990 }).total, 2);
  assert.deepEqual(boxes.find({ sort: "-count", offset: 1, limit: 2 }).rows.map((b) => b.count), [2998, 2997]);
  assert.equal(boxes.find({ where: { code: "B-77" } }).rows[0].name, "Box 77");
});

test("a small change stores a small part", async () => {
  const m = memory(), db = await openDb(schema, m.store);
  db.write("Import", (t) => { for (let i = 0; i < 20_000; i++) t.boxes.insert(box(i)); });
  await db.saved();
  m.written = 0;
  db.write("Count", (t) => t.boxes.update(t.boxes.find({ where: { code: "B-9000" } }).rows[0].id, { count: 1 }));
  await db.saved();
  assert.ok(m.written < 100_000, `${m.written} bytes`);
});

test("a write that throws changes nothing", async () => {
  const db = await openDb(schema, memory().store);
  const one = db.write("Add", (t) => t.boxes.insert(box(1)));
  assert.throws(() => db.write("Bad", (t) => { t.boxes.update(one.id, { count: 99 }); t.boxes.insert(box(2)); t.boxes.insert(box(1)); }), (e) => e instanceof Problem && /already one/.test(e.message));
  assert.throws(() => db.write("Bad", (t) => t.boxes.insert({ ...box(3), name: "" })), /Fill in the name/);
  assert.deepEqual([...db.tables.boxes.all()], [one]);
  assert.equal(db.tables.boxes.find({ where: { code: "B-2" } }).total, 0);
});

test("a save that is refused is said, kept and tried again", async () => {
  const m = memory(), db = await openDb(schema, m.store, { retry: true });
  m.fail = (op) => (op === "swap" ? "before" : undefined);
  db.write("Add", (t) => t.boxes.insert(box(1)));
  while (db.status.state !== "failed") await new Promise((r) => setTimeout(r, 1));
  assert.deepEqual([db.status.waiting, db.status.message, codes(db)], [1, "Mini did not answer.", ["B-1"]]);
  assert.deepEqual(codes(await fresh(m)), []);
  m.fail = () => undefined;
  db.tryNow();
  await db.saved();
  assert.deepEqual([db.status.state, db.status.waiting, codes(await fresh(m))], ["saved", 0, ["B-1"]]);
  db.close();
});

test("without trying again, saved() fails with the reason", async () => {
  const m = memory(), db = await openDb(schema, m.store);
  m.fail = (op) => (op === "swap" ? "before" : undefined);
  db.write("Add", (t) => t.boxes.insert(box(1)));
  await assert.rejects(db.saved(), /did not answer/);
});

test("two windows: both changes stay, and each window shows both", async () => {
  const m = memory(), a = await openDb(schema, m.store, { retry: true }), b = await openDb(schema, m.store, { retry: true });
  const one = a.write("Add", (t) => t.boxes.insert(box(1)));
  await a.saved();
  b.look(); while (!b.tables.boxes.count) await new Promise((r) => setTimeout(r, 1));
  // At the same moment, on the same row and on others.
  const take = (n: number) => (t: any) => t.boxes.update(one.id, { count: t.boxes.get(one.id).count - n });
  a.write("Take 10", take(10)); b.write("Take 5", take(5)); a.write("Add", (t) => t.boxes.insert(box(2))); b.write("Add", (t) => t.boxes.insert(box(3)));
  await Promise.all([a.saved(), b.saved()]);
  a.look(); b.look(); await new Promise((r) => setTimeout(r, 50));
  for (const db of [a, b, await fresh(m)]) { assert.deepEqual(codes(db), ["B-1", "B-2", "B-3"]); assert.equal(db.tables.boxes.get(one.id)!.count, 1 - 15); }
  a.close(); b.close();
});

test("a change runs once, also when its answer was lost or another window changed something else", async () => {
  const m = memory(), a = await openDb(schema, m.store), b = await openDb(schema, m.store);
  const one = a.write("Add", (t) => { const first = t.boxes.insert({ ...box(1), name: "x".repeat(40_000) }); t.boxes.insert(box(2)); return first; });
  await a.saved();
  const add = (t: any) => t.boxes.update(one.id, { count: t.boxes.get(one.id).count + 1 });
  m.fail = (op) => (op === "swap" ? "after" : undefined);
  a.write("Count", add);
  await assert.rejects(a.saved(), /lost/);
  m.fail = () => undefined;
  b.look(); b.write("Add", (t) => t.boxes.insert(box(3))); // on top of what a does not know it stored
  await b.saved();
  a.tryNow(); await a.saved();
  assert.equal(a.tables.boxes.get(one.id)!.count, 2);
  b.write("Add", (t) => t.boxes.insert(box(4))); // another piece than a's next change
  await b.saved();
  a.write("Count", add); await a.saved();
  for (const db of [a, await fresh(m)]) { assert.equal(db.tables.boxes.get(one.id)!.count, 3); assert.deepEqual(codes(db), ["B-1", "B-2", "B-3", "B-4"]); }
});

test("rows that grow and shrink stay whole", async () => {
  const m = memory(), db = await openDb(schema, m.store);
  const ids = db.write("Add", (t) => Array.from({ length: 300 }, (_, i) => t.boxes.insert(box(i)).id));
  await db.saved();
  for (const size of [900, 60_000, 1]) {
    db.write("Change", (t) => { for (const id of ids.slice(0, size > 9000 ? 5 : 300)) t.boxes.update(id, { name: "é".repeat(size) }); });
    await db.saved();
    db.write("Add", (t) => t.boxes.insert(box(1000 + size)));
    await db.saved();
  }
  db.write("Remove", (t) => { for (const id of ids.slice(3)) t.boxes.remove(id); });
  await db.saved();
  const end = await fresh(m);
  assert.deepEqual(codes(end), ["B-0", "B-1", "B-1001", "B-1900", "B-2", "B-61000"]);
  assert.equal(end.tables.boxes.get(ids[0])!.name, "é");
  assert.ok(m.data.size <= 4, `${m.data.size} pieces are left`);
  assert.throws(() => db.write("Add", (t) => t.boxes.insert({ ...box(7), name: "x".repeat(500_000) })), /too long/);
});

test("an action says so when there is more data than it has room for", async () => {
  const m = memory(), db = await openDb(schema, m.store, { retry: true });
  db.write("Import", (t) => { for (let i = 0; i < 130_000; i++) t.boxes.insert(box(i)); });
  await db.saved();
  db.close();
  await assert.rejects(openDb(schema, m.store), /holds 130000 rows/);
  await assert.rejects(openDb({ ...schema, version: 2 }, m.store), /Open this app's window once/);
});

test("a change that no longer fits another window's is named, not dropped in silence", async () => {
  const m = memory(), a = await openDb(schema, m.store, { retry: true }), b = await openDb(schema, m.store, { retry: true });
  a.write("Add", (t) => t.boxes.insert(box(1)));
  await a.saved();
  b.write("Add box B-1", (t) => t.boxes.insert({ ...box(1), name: "Mine" })); // b has not seen a's yet
  await b.saved();
  assert.deepEqual(b.status.left, [{ name: "Add box B-1", message: "There is already one with the code B-1." }]);
  assert.deepEqual(codes(b), ["B-1"]);
  a.close(); b.close();
});

test("a newer version brings the rows along, and an older one keeps its hands off", async () => {
  const m = memory(), old = await openDb(schema, m.store);
  old.write("Add", (t) => { for (let i = 0; i < 5; i++) t.boxes.insert(box(i)); });
  await old.saved();
  const next: Schema<typeof tables> = { version: 2, tables, upgrade: { 2: (t) => { for (const b of [...t.boxes.all()]) t.boxes.update(b.id, { count: b.count * 100 }); } } };
  for (let i = 0; i < 2; i++) assert.deepEqual([...(await openDb(next, m.store)).tables.boxes.all()].map((b) => b.count).sort((x, y) => x - y), [0, 100, 200, 300, 400]);
  await assert.rejects(openDb(schema, m.store), /newer version/);
  old.write("Add", (t) => t.boxes.insert(box(9)));
  await assert.rejects(old.saved(), /newer version/);
});

test("what a stopped save left behind is cleared away, and nothing else", async () => {
  const m = memory(), db = await openDb(schema, m.store);
  db.write("Add", (t) => t.boxes.insert(box(1)));
  await db.saved();
  m.data.set("db." + (Date.now() - 7_200_000).toString(36).padStart(9, "0") + "aaaaaa.0", "{}");
  const young = "db." + Date.now().toString(36).padStart(9, "0") + "bbbbbb.0";
  m.data.set(young, "{}"); m.data.set("mine", "1");
  const next = await openDb(schema, m.store, { retry: true });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual([m.data.size, m.data.has(young), m.data.has("mine"), codes(next)], [4, true, true, ["B-1"]]);
  next.close();
});

// Three windows write at random while calls fail before and after they arrive, and windows stop half way. What a window was told is
// stored must be there, once, and the database must open after every stop.
test("random faults, stops and windows at once lose nothing", async () => {
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let round = 0; round < 8; round++) {
    const m = memory();
    const dbs = await Promise.all([0, 1, 2].map(() => openDb(schema, m.store)));
    const counter = dbs[0].write("Counter", (t) => t.boxes.insert({ ...box(0), count: 0 }));
    await dbs[0].saved();
    m.fail = () => (random() < 0.08 ? "before" : random() < 0.08 ? "after" : undefined);
    const told = new Set<string>(), tried = new Set<string>();
    let sure = 0, asked = 0, n = 1;
    await Promise.all(dbs.map(async (first, i) => {
      let db = first;
      for (let step = 0; step < 12; step++) {
        const mine: string[] = [];
        try {
          db.tryNow(); // sees the counter
          while (!db.tables.boxes.get(counter.id)) { await new Promise((r) => setTimeout(r, 1)); if (db.status.state === "failed") db.tryNow(); }
          for (let k = 0; k < 1 + random() * 3; k++) { const b = { ...box(n++), name: "x".repeat(random() * 30_000) + "y" }; mine.push(b.code); tried.add(b.code); db.write("Add", (t) => t.boxes.insert(b)); }
          db.write("Count", (t) => t.boxes.update(counter.id, { count: t.boxes.get(counter.id)!.count + 1 })); asked++;
          for (;;) { try { await db.saved(); break; } catch (e) { if (!/answer/.test((e as Error).message)) throw e; if (random() < 0.2) throw e; db.tryNow(); await new Promise((r) => setTimeout(r, 2)); } }
          for (const c of mine) told.add(c);
          sure++;
        } catch (e) { // this window stops here; a new one opens
          if (!/answer/.test((e as Error).message)) throw e;
          db.close();
          db = dbs[i] = await fresh(m);
        }
      }
    }));
    const end = await fresh(m), have = codes(end).filter((c) => c !== "B-0");
    assert.equal(new Set(have).size, have.length, "nothing twice");
    for (const c of told) assert.ok(have.includes(c), `${c} was stored`);
    for (const c of have) assert.ok(tried.has(c));
    const count = end.tables.boxes.get(counter.id)!.count;
    assert.ok(count >= sure && count <= asked, `${sure} <= ${count} <= ${asked}`);
  }
});
