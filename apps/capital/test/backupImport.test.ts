import { describe, expect, it, vi } from "vitest";
import { countWords, LISTS, partsOf, planBackup, readBackup, refused, total } from "../src/backupImport";
import type { Backup, Row } from "../src/core";
import worker from "../src/worker";

/** The worker over a Map, as other tests here run it. */
function host() {
  const store = new Map<string, unknown>();
  const ctx = { context: { workspace: "local:one" }, cap: async (_cap: string, op: string, a: { key: string; value?: unknown; prefix?: string }) => {
    const bare = op.replace("Guarded", "");
    if (bare === "get") return { value: store.get(a.key) ?? null };
    if (bare === "set") { store.set(a.key, JSON.parse(JSON.stringify(a.value))); return {}; }
    if (bare === "delete") { store.delete(a.key); return {}; }
    return { entries: [...store].filter(([k]) => k.startsWith(a.prefix ?? "")).map(([key, value]) => ({ key, value })) };
  } };
  const run = <T,>(action: string, input: object = {}): Promise<T> => (worker as unknown as Record<string, (i: object, c: object) => Promise<T>>)[`capital.${action}.v1`]?.({ expectedWorkspace: "local:one", ...input }, ctx) as Promise<T>;
  return { store, run };
}
const hour = (id: string, more: object = {}): Row => ({ id, date: "2026-12-01", intention: `Hour ${id}`, status: "planned", updatedAt: "2026-12-01T00:00:00.000Z", ...more });
const backup = (hours: Row[], more: object = {}): Backup => ({ version: 1, hours, backlog: [], tasks: [], ...more });

describe("a backup before anything changes", () => {
  it("says what would be added, what is here and what cannot be kept", () => {
    const p = planBackup(backup([hour("a"), hour("b"), hour("x".repeat(101)), hour("big", { output: "y".repeat(200_001) })]), { hours: [hour("a", { intention: "Mine" })], backlog: [], tasks: [] });
    expect(p.adds.hours.map((r) => r.id)).toEqual(["b"]);
    expect(p.here.hours).toBe(1);
    expect(p.left.map((l) => l.why)).toEqual(["Its id is not one Capital can keep.", "It is too large."]);
    expect(countWords({ hours: 2, backlog: 1, tasks: 1, reviews: 0 })).toBe("2 hours, 1 backlog item and 1 Agent task");
  });
  it("refuses other files in plain words", () => {
    expect(() => readBackup("not json")).toThrow("This is not a Capital backup");
    expect(() => readBackup('{"version":2}')).toThrow("This is not a Capital backup");
    expect(() => readBackup('{"version":1,"hours":[{"id":""}],"backlog":[],"tasks":[]}')).toThrow("damaged");
    expect(() => readBackup(JSON.stringify(backup([hour("a"), hour("a")])))).toThrow("damaged");
    expect(refused(hour("a b"))).not.toBe("");
  });
  it("keeps odd keys as plain data", () => {
    const b = readBackup('{"version":1,"__proto__":{"polluted":1},"hours":[{"id":"__proto__"}],"backlog":[],"tasks":[]}');
    expect(planBackup(b, { hours: [], backlog: [], tasks: [] }).adds.hours).toHaveLength(1);
    expect(({} as { polluted?: number }).polluted).toBeUndefined();
  });
  it("cuts a large one into parts that fit in one call", () => {
    const rows = Array.from({ length: 50 }, (_, i) => hour(`h${i}`, { output: "z".repeat(50_000) }));
    const parts = partsOf(backup(rows, { note: "kept" }), { hours: rows, backlog: [], tasks: [], reviews: [], projects: [] });
    expect(parts.length).toBeGreaterThan(5);
    expect(parts.every((p) => JSON.stringify(p).length < 500_000)).toBe(true);
    expect(parts.flatMap((p) => p.hours).map((r) => r.id)).toEqual(rows.map((r) => r.id));
    expect(parts.filter((p) => p.note)).toHaveLength(1);
  });
});

describe("bringing it in and taking it back", () => {
  it("adds in parts, never changes what is here, and gives one way back", async () => {
    const { store, run } = host();
    store.set("capital.hours.a", hour("a", { intention: "Mine" }));
    const first = await run<{ imported: object; undo?: { action: string; input: object } }>("backup.import", { backup: backup([hour("a"), hour("b")], { extra: 1 }), batch: "one", name: "old.json" });
    const second = await run<{ undo?: object }>("backup.import", { backup: backup([hour("c")]), batch: "one", name: "old.json" });
    expect(first.imported).toEqual({ hours: 1, backlog: 0, tasks: 0, reviews: 0 });
    expect(first.undo).toMatchObject({ action: "capital.backup.undo.v1", input: { id: "one" } });
    expect(second.undo).toBeUndefined();
    expect(store.get("capital.hours.a")).toMatchObject({ intention: "Mine" });
    expect(await run("backup.last")).toMatchObject({ last: { id: "one", name: "old.json", count: { hours: 2 } } });
    expect(await run("backup.undo", { id: "one" })).toMatchObject({ restored: true, removed: 2, kept: 0, message: "Took back 2 records." });
    expect([...store.keys()]).toEqual(["capital.hours.a"]);
    expect(await run("backup.last")).toEqual({ last: null });
    expect(await run("backup.undo", { id: "one" })).toMatchObject({ restored: false });
  });
  it("leaves what was changed since, and says so", async () => {
    const { store, run } = host();
    await run("backup.import", { backup: backup([hour("b"), hour("c")]), batch: "one", name: "" });
    store.set("capital.hours.c", hour("c", { status: "completed", updatedAt: "2026-12-24T00:00:00.000Z" }));
    expect(await run("backup.undo", { id: "one" })).toMatchObject({ removed: 1, kept: 1, message: "Took back 1 record. 1 you have changed since stays." });
    expect(store.has("capital.hours.c")).toBe(true);
  });
  it("brings back what was exported, the same", async () => {
    const a = host(), b = host();
    await a.run("backup.import", { backup: backup([hour("a", { odd: { deep: [1] } })], { extra: "x", backlog: [{ id: "i", title: "Idea" }] }), batch: "one", name: "" });
    const out = readBackup(JSON.stringify(await a.run("backup.export")));
    await b.run("backup.import", { backup: out, batch: "two", name: "" });
    expect({ ...(await b.run<object>("backup.export")), exportedAt: "" }).toEqual({ ...out, exportedAt: "" });
  });
  it("checks each part itself, whatever the window sent", async () => {
    const { store, run } = host();
    await expect(run("backup.import", { backup: { version: 1, hours: "no" }, batch: "one" })).rejects.toThrow();
    const r = await run<{ imported: { hours: number } }>("backup.import", { backup: backup([hour("bad id"), hour("ok")]), batch: "one" });
    expect(r.imported.hours).toBe(1);
    expect(store.has("capital.hours.bad id")).toBe(false);
    expect(total({ hours: 1, backlog: 2, tasks: 3, reviews: 0 })).toBe(6);
  });
});

describe("when something goes wrong", () => {
  it("an import that stops part way can be taken back whole, or run again without doubles", async () => {
    for (const next of ["undo", "again"] as const) {
      const { store, run } = host(), file = backup(["a", "b", "c", "d"].map((id) => hour(id)));
      store.set("capital.hours.mine", hour("mine"));
      const set = store.set.bind(store);
      store.set = (k, v) => { if (k === "capital.hours.c") throw new Error("disk full"); return set(k, v); };
      await expect(run("backup.import", { backup: file, batch: "one", name: "old" })).rejects.toThrow("disk full");
      store.set = set;
      const { last } = await run<{ last: { id: string } }>("backup.last");
      if (next === "undo") {
        expect(await run("backup.undo", { id: last.id })).toMatchObject({ restored: true, removed: 2 });
        expect([...store.keys()]).toEqual(["capital.hours.mine"]);
      } else {
        expect(await run("backup.import", { backup: file, batch: "two", name: "old" })).toMatchObject({ imported: { hours: 2 }, skipped: { hours: 2 } });
        expect((await run<{ hours: Row[] }>("hour.list")).hours.map((h) => h.id).sort()).toEqual(["a", "b", "c", "d", "mine"]);
      }
    }
  });
  it("a record that cannot be read is left as it is, hides no other, and an import does not go over it", async () => {
    for (const odd of ['{"id":"a","inten', [hour("a")], { v: 2, hour: { id: "a" } }]) {
      const { store, run } = host();
      store.set("capital.hours.a", odd);
      store.set("capital.hours.b", hour("b"));
      expect((await run<{ hours: Row[] }>("hour.list")).hours.map((h) => h.id)).toEqual(["b"]);
      await expect(run("hour.done", { id: "a" })).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("could not be read. Nothing was changed") });
      await expect(run("hour.delete", { id: "a" })).rejects.toMatchObject({ code: "conflict" });
      expect(await run("backup.import", { backup: backup([hour("a"), hour("c")]), batch: "one", name: "old" })).toMatchObject({ imported: { hours: 1 }, skipped: { hours: 1 } });
      expect(store.get("capital.hours.a")).toEqual(odd);
    }
  });
});

describe("everything Capital keeps", () => {
  it("goes into a backup and comes back the same, with what ties one thing to another", async () => {
    const a = host(), b = host();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 22, 8, 5) });
    const { project } = await a.run<{ project: Row }>("project.add", { name: "The garden book" });
    const { item } = await a.run<{ item: Row }>("backlog.add", { title: "Write the chapter", minutes: 240, category: "Learning", energy: "Low", expectedOutput: "", importance: "High", due: "2026-12-25", project: project.id });
    await a.run("week.arrange", { put: [{ item: item.id, date: "2026-12-23", startTime: "10:00" }] });
    const { hour: worked } = await a.run<{ hour: Row }>("hour.plan", { intention: "Draw", category: "Learning", workMode: "human", expectedOutput: "", date: "2026-12-22", startTime: "07:00" });
    await a.run("hour.update", { id: worked.id, notes: "Use the soft pencil", steps: [{ id: "s1", text: "Outline", done: true }] });
    await a.run("usualday.save", { name: "Workday", hours: [{ startTime: "09:00", intention: "Mail", category: "Learning" }] });
    await a.run("hour.repeat", { id: worked.id, weekdays: [1, 3], until: "2027-01-31" });
    await a.run("review.save", { from: "2026-12-13", well: "The drawing", finished: true });
    const out = readBackup(JSON.stringify(await a.run("backup.export")));
    for (const l of LISTS) if (l !== "tasks") expect([l, (out[l] ?? []).length > 0]).toEqual([l, true]);
    await b.run("backup.import", { backup: out, batch: "one", name: "all.json" });
    expect({ ...(await b.run<object>("backup.export")), exportedAt: "" }).toEqual({ ...out, exportedAt: "" });
    // What was kept of the ties still means something there.
    const { hours } = await b.run<{ hours: Row[] }>("hour.list");
    expect(hours.find((h) => h.backlogId === item.id)).toMatchObject({ date: "2026-12-23", projectId: project.id });
    expect(hours.find((h) => h.id === worked.id)).toMatchObject({ notes: "Use the soft pencil", steps: [{ text: "Outline", done: true }] });
    expect(await b.run("backup.undo", { id: "one" })).toMatchObject({ restored: true, kept: 0 });
    expect(await b.run("backup.export")).toMatchObject({ hours: [], backlog: [], reviews: [], projects: [] });
    vi.useRealTimers();
  });
  it("still opens a file from before there were reviews, usual days, repeating hours and projects", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 22, 8, 5) });
    const { run } = host(), old = readBackup(JSON.stringify({ version: 1, hours: [hour("a", { status: "completed", score: 4 })], backlog: [{ id: "i", title: "Idea", status: "open", minutes: 30 }], tasks: [] }));
    expect(await run("backup.import", { backup: old, batch: "one", name: "old.json" })).toMatchObject({ imported: { hours: 1, backlog: 1 } });
    expect(await run("backlog.list")).toMatchObject({ backlog: [{ id: "i", title: "Idea" }] });
    expect(await run("week.arrange", { put: [{ item: "i", date: "2027-01-05", startTime: "10:00" }] })).toBeTruthy();
    vi.useRealTimers();
  });
});
