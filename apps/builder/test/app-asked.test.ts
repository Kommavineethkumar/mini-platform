// @vitest-environment node
// What the Agent is asked about a made app's records, and the way back from what it changed (core/app/asked.ts), run over the
// record actions as the worker of a packaged app has them.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ASKED_LIMITS, recordUndoId } from "../src/core/app/asked";
import { recordManifestActions, recordWorkerConfig, tablesOf } from "../src/core/app/records";
import { askedActions } from "./asked-actions";

const DECLARED = {
  clients: { one: "client", title: "name", fields: { name: "text!" } },
  deals: { one: "deal", title: "name", fields: { name: "text!", stage: "choice: New | Talking | Won", value: "number", close: "date", hot: "yesno", client: "link: clients", tags: "list" } },
};
const html = (tables: unknown = DECLARED) => `<!doctype html><html><head><title>CRM</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script><script></script></body></html>`;

function mini(tables: unknown = DECLARED, team?: string) {
  const kv = new Map<string, unknown>(), id = "local.crm", list = tablesOf(html(tables));
  const cfg = { ...recordWorkerConfig(id, list, "CRM"), ...(team ? { team } : {}) };
  const actions = askedActions(cfg);
  let room: ((name: string) => unknown) | null = null;
  const cap = async (capability: string, op: string, a: Record<string, unknown> = {}) => {
    if (capability === "collab.room") return room?.(String(a.room)) ?? null;
    if (op === "get") return { value: structuredClone(kv.get(String(a.key)) ?? null) };
    if (op === "set") kv.set(String(a.key), structuredClone(a.value));
    if (op === "setMany") for (const [k, v] of Object.entries(a.entries as object)) kv.set(k, structuredClone(v));
    if (op === "delete") kv.delete(String(a.key));
    if (op === "compareExchange") {
      const { expected, replacement } = a as { expected: { present: boolean; value?: unknown }; replacement: { value: unknown } };
      const swapped = kv.has(String(a.key)) === expected.present && JSON.stringify(kv.get(String(a.key))) === JSON.stringify(expected.value);
      if (swapped) kv.set(String(a.key), structuredClone(replacement.value));
      return { swapped };
    }
    if (op === "deleteMany") for (const k of a.keys as string[]) kv.delete(k);
    if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(String(a.prefix))) };
    if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(String(a.prefix))).map(([key, value]) => ({ key, value: structuredClone(value) })) };
    if (op === "getMany") return { values: Object.fromEntries((a.keys as string[]).map((k) => [k, structuredClone(kv.get(k))])) };
    return {};
  };
  const run = async (name: string, input: unknown = {}): Promise<any> => {
    vi.advanceTimersByTime(5);
    const h = actions[`${id}.${name}.v1`];
    if (!h) throw new Error(`no ${name}`);
    return h(input as never, { cap, actor: { kind: "agent" } } as never);
  };
  return { kv, run, id, list, live: (fn: typeof room) => { room = fn; }, records: (t: string) => [...kv].filter(([k]) => k.startsWith(`tb:${t}:`)).map(([, v]) => v as Record<string, unknown>), undo: (out: { undo?: { input: unknown } }) => run("records.undo", out.undo?.input) };
}

beforeEach(() => { vi.useFakeTimers({ now: new Date(2026, 4, 20, 12) }); });

async function filled() {
  const m = mini();
  await m.run("clients.import", { records: [{ name: "Oak" }, { name: "Elm" }] });
  await m.run("deals.import", { records: [
    { name: "A", stage: "Won", value: 0.1, close: "2026-04-03", client: "Oak", tags: ["web", "print"] },
    { name: "B", stage: "Won", value: 0.2, close: "2026-04-28", client: "Elm", tags: ["web"] },
    { name: "C", stage: "Talking", value: 1200, close: "2026-05-04", client: "Oak", hot: true },
    { name: "D" },
  ] });
  return m;
}

describe("questions about many records", () => {
  it("counts and adds up over everything that matches, without listing it", async () => {
    const m = await filled();
    const all = await m.run("deals.list", { groupBy: "stage", totalOf: "value" });
    expect(all).toEqual({ items: [], total: 4, numbers: { count: 3, sum: 1200.3, average: 400.1, smallest: 0.1, largest: 1200 }, groups: [
      { value: "New", records: 1, count: 0 },
      { value: "Talking", records: 1, count: 1, sum: 1200, average: 1200, smallest: 1200, largest: 1200 },
      { value: "Won", records: 2, count: 2, sum: 0.3, average: 0.15, smallest: 0.1, largest: 0.2 },
    ] });
    // With the filters it has, and with some of the records where they are asked for too.
    expect(await m.run("deals.list", { stage: "Won", totalOf: "value", limit: 1 })).toMatchObject({ total: 2, items: [{ name: "A" }], numbers: { sum: 0.3 } });
    expect((await m.run("deals.list", {})).groups).toBeUndefined();
  });

  it("counts a record once in a group that its list names twice", async () => {
    const m = mini();
    await m.run("deals.add", { name: "A", value: 5, tags: ["Red", "blue", "red"] });
    await m.run("deals.add", { name: "B", value: 2, tags: ["red"] });
    const { groups } = await m.run("deals.list", { groupBy: "tags", totalOf: "value" });
    expect(groups.map((g: { value: string; records: number; sum: number }) => [g.value, g.records, g.sum])).toEqual([["Red", 2, 7], ["blue", 1, 5]]);
  });

  it("groups by a link's name, each word of a list, yes or no, and dates by month, week, day or year", async () => {
    const m = await filled();
    const groups = async (q: object) => (await m.run("deals.list", q)).groups.map((g: { value: string; records: number }) => `${g.value}=${g.records}`);
    expect(await groups({ groupBy: "client" })).toEqual(["Oak=2", "Elm=1", "=1"]);
    expect(await groups({ groupBy: "tags" })).toEqual(["web=2", "print=1", "=2"]);
    expect(await groups({ groupBy: "hot" })).toEqual(["No=3", "Yes=1"]);
    expect(await groups({ groupBy: "close" })).toEqual(["2026-04=2", "2026-05=1", "=1"]);
    expect(await groups({ groupBy: "close", per: "week" })).toEqual(["2026-03-30=1", "2026-04-27=1", "2026-05-04=1", "=1"]);
    expect(await groups({ groupBy: "close", per: "year" })).toEqual(["2026=3", "=1"]);
    expect(await groups({ groupBy: "createdAt", per: "day" })).toEqual(["2026-05-20=4"]);
  });

  it("finds what has nothing in a field, and what was added or changed when", async () => {
    const m = await filled();
    const names = async (q: object) => (await m.run("deals.list", q)).items.map((r: { name: string }) => r.name);
    expect(await names({ missing: "value" })).toEqual(["D"]);
    expect(await names({ missing: "client" })).toEqual(["D"]);
    vi.setSystemTime(new Date(2026, 4, 22, 9));
    await m.run("deals.update", { id: "A", stage: "Talking" });
    expect(await names({ changedFrom: "2026-05-21" })).toEqual(["A"]);
    expect(await names({ changedTo: "2026-05-20" })).toEqual(["B", "C", "D"]);
    expect(await names({ createdFrom: "2026-05-21" })).toEqual([]);
    await expect(m.run("deals.list", { createdFrom: "soon" })).rejects.toThrow("day it was added");
  });

  it("an app's own field of one of those names keeps it", async () => {
    const own = { runs: { one: "run", title: "what", fields: { what: "text!", missing: "yesno", per: "choice: A | B" } } };
    const m = mini(own);
    await m.run("runs.import", { records: [{ what: "x", missing: true, per: "A" }, { what: "y", per: "B" }] });
    expect((await m.run("runs.list", { missing: true })).items.map((r: { what: string }) => r.what)).toEqual(["x"]);
    expect((await m.run("runs.list", { per: "B" })).total).toBe(1);
    const list = recordManifestActions("local.crm", "CRM", tablesOf(html(own))).find((a) => String(a.id).endsWith("runs.list.v1")) as { input: { properties: Record<string, { type: string }> } };
    expect(list.input.properties.missing?.type).toBe("boolean");
  });
});

describe("taking back what an action changed", () => {
  it("an added record goes, a changed one is as it was, and a removed one is there again", async () => {
    const m = await filled(), start = m.records("deals");
    const added = await m.run("deals.add", { name: "E" });
    expect(added.undo).toMatchObject({ action: recordUndoId(m.id), title: "Take E out again" });
    expect(await m.undo(added)).toEqual({ restored: 1, leftCount: 0, message: "Took E out of CRM again." });
    const changed = await m.run("deals.update", { id: "C", value: 5, stage: "Won" });
    expect(await m.undo(changed)).toMatchObject({ message: "C is as it was before." });
    const removed = await m.run("deals.remove", { id: "B" });
    expect(await m.undo(removed)).toMatchObject({ message: "Put B back in CRM." });
    expect(m.records("deals").map(({ updatedAt: _, ...r }) => r).sort((a, b) => String(a.name).localeCompare(String(b.name)))).toEqual(start.map(({ updatedAt: _, ...r }) => r));
    // Once.
    await expect(m.undo(removed)).rejects.toThrow("cannot be taken back any more");
  });

  it("many at once by their id, with one way back, which leaves alone what was changed since", async () => {
    const m = await filled(), ids = Object.fromEntries(m.records("deals").map((r) => [r.name, r.id]));
    const out = await m.run("deals.import", { records: [{ id: ids.A, stage: "Talking" }, { id: ids.B, stage: "Talking" }, { id: ids.C, stage: "Lost" }, { id: "nobody", stage: "Won" }, { name: "F" }] });
    expect(out).toMatchObject({ updated: 2, added: 1, problems: [{ row: 3 }, { row: 4, message: 'There is no deal with the id "nobody".' }] });
    expect(m.records("deals").filter((r) => r.stage === "Talking").map((r) => r.name)).toEqual(["A", "B", "C"]);
    await m.run("deals.update", { id: ids.B, value: 9 });
    expect(await m.undo(out)).toEqual({ restored: 2, leftCount: 1, message: "2 deals in CRM are as before. 1 was changed since and stayed." });
    expect(m.records("deals").find((r) => r.name === "A")).toMatchObject({ stage: "Won", value: 0.1 });
    expect(m.records("deals").find((r) => r.name === "B")).toMatchObject({ stage: "Talking", value: 9 });
    expect(m.records("deals").some((r) => r.name === "F")).toBe(false);
  });

  it("a pin, a place in the list and a step that was done since stay, and what the change itself did to the pin goes back", async () => {
    const m = mini({ jobs: { one: "job", title: "name", fields: { name: "text!", status: "choice: Open | Done", due: "date", again: "repeat" } } });
    await m.run("jobs.import", { records: [{ name: "Filter", due: "2026-05-18", again: "Every month" }, { name: "Roof" }] });
    const at = (name: string) => m.records("jobs").find((r) => r.name === name && !String(r.id).endsWith("_r2")) as Record<string, unknown>;
    const put = (name: string, more: object) => m.kv.set(`tb:jobs:${String(at(name).id)}`, { ...at(name), ...more });
    const out = await m.run("jobs.update", { id: "Roof", name: "New roof" });
    // Mini keeps these beside the fields: no change of the record, so the way back is still open.
    put("New roof", { "~:pin": true, "~:at": "i", "~:no": "J-7" });
    await m.undo(out);
    expect(at("Roof")).toMatchObject({ "~:pin": true, "~:at": "i", "~:no": "J-7" });
    put("Filter", { "~:pin": true });
    const done = await m.run("jobs.update", { id: String(at("Filter").id), status: "Done" });
    expect(at("Filter")["~:pin"]).toBeUndefined();
    await m.undo(done);
    expect(at("Filter")).toMatchObject({ status: "Open", again: "Every month", "~:pin": true });
  });
  it("records that are added at the same moment get a number each", async () => {
    const m = mini({ bills: { one: "bill", title: "name", fields: { no: "numbered: B-01", name: "text!" } } });
    const made = await Promise.all(["a", "b", "c", "d"].map((name) => m.run("bills.add", { name })));
    expect(made.map((r) => r.item.no).sort()).toEqual(["B-01", "B-02", "B-03", "B-04"]);
  });
  it("many at once by their id go by the table's checks, as one does", async () => {
    const m = mini({ jobs: { one: "job", title: "name", fields: { name: "text!", hours: "number" }, checks: { hours: "0 to 24" } } });
    await m.run("jobs.import", { records: [{ name: "Roof" }, { name: "Gate" }] });
    const [roof, gate] = m.records("jobs");
    const out = await m.run("jobs.import", { records: [{ id: roof?.id, hours: 30 }, { id: gate?.id, hours: 3 }] });
    expect(out).toMatchObject({ updated: 1, problems: [{ row: 1, message: "The hours must be from 0 to 24." }] });
    expect(m.records("jobs").map((r) => r.hours)).toEqual([null, 3]);
  });
  it("a record that repeats: finishing it adds the next one, alone or among many, and the way back takes that out again", async () => {
    const m = mini({ visits: { one: "visit", title: "what", fields: { what: "text!", due: "date", status: "choice: Planned | Done", repeats: "repeat: due" } } });
    await m.run("visits.import", { records: [{ what: "Boiler", due: "2030-01-07", repeats: "Every week" }, { what: "Roof", due: "2030-01-08" }] });
    const says = () => m.records("visits").map((v) => `${v.what} ${v.status} ${v.due}`).sort(), start = says();
    const id = (what: string) => m.records("visits").find((v) => v.what === what)?.id;
    const one = await m.run("visits.update", { id: "Boiler", status: "Done" });
    expect(says()).toEqual(["Boiler Done 2030-01-07", "Boiler Planned 2030-01-14", "Roof Planned 2030-01-08"]);
    await m.undo(one);
    expect(says()).toEqual(start);
    const many = await m.run("visits.import", { records: [{ id: id("Boiler"), status: "Done" }, { id: id("Roof"), status: "Done" }] });
    expect(says()).toEqual(["Boiler Done 2030-01-07", "Boiler Planned 2030-01-14", "Roof Done 2030-01-08"]);
    await m.undo(many);
    expect(says()).toEqual(start);
  });

  it("never over a later change, never away from what belongs to it, not after a day, and not by a made-up name", async () => {
    const m = await filled();
    const client = await m.run("clients.add", { name: "Yew" });
    await m.run("deals.add", { name: "G", client: "Yew" });
    await expect(m.undo(client)).rejects.toThrow("Some deals belong to this client now, so it was left as it is.");
    const change = await m.run("deals.update", { id: "A", value: 1 });
    await m.run("deals.update", { id: "A", value: 2 });
    await expect(m.undo(change)).rejects.toThrow("This deal was changed since, so it was left as it is.");
    const old = await m.run("deals.update", { id: "A", value: 3 });
    vi.advanceTimersByTime(ASKED_LIMITS.keep + 1000);
    await expect(m.undo(old)).rejects.toThrow("cannot be taken back any more");
    for (const name of ["nobodysaid1", "../tb:deals:x", "", 5]) await expect(m.run("records.undo", { changeId: name })).rejects.toThrow("cannot be taken back any more");
    expect(m.records("deals").find((r) => r.name === "A")).toMatchObject({ value: 3 });
  });

  it("keeps the last ones only, and a change that cannot be kept is still made", async () => {
    const m = await filled();
    for (let i = 0; i < ASKED_LIMITS.changes + 5; i++) await m.run("deals.update", { id: "A", value: i });
    expect([...m.kv.keys()].filter((k) => k.startsWith("tb-undo:")).length).toBe(ASKED_LIMITS.changes);
    vi.advanceTimersByTime(ASKED_LIMITS.keep + 1000);
    await m.run("deals.update", { id: "A", value: 0 });
    expect([...m.kv.keys()].filter((k) => k.startsWith("tb-undo:")).length).toBe(1);
  });

  it("not once the records are the workspace's", async () => {
    const m = mini(DECLARED, "k3y9");
    const added = await m.run("deals.add", { name: "A" });
    m.kv.set("team/v1/in-use", { at: "collab/v1/t/w:a/o/ws/k3y9.t-" });
    await expect(m.undo(added)).rejects.toThrow("shared with the workspace now");
    expect(m.records("deals").length).toBe(1);
  });
});

describe("shared records, by how far this person goes with them", () => {
  const AT = "collab/v1/t/w:a/o/ws/k3y9.t-";
  const shared = () => {
    const m = mini(DECLARED, "k3y9");
    m.kv.set("team/v1/in-use", { at: AT });
    m.kv.set(`${AT}deals/e/S`, { value: { name: "Kept", stage: "Won", value: 7, createdAt: 5, addedBy: "Kim Oduya", addedById: "u1" }, seq: 2, at: 9, by: "kim" });
    return m;
  };
  const room = (can: string) => (name: string) => ({ live: true, role: "member", made: { can }, entries: name.endsWith(".t-deals") ? [{ id: "S", value: { name: "Acme", stage: "Won", value: 5, createdAt: 5, addedBy: "Kim Oduya" }, at: 9 }, { id: "T", value: { name: "Birch", stage: "New", value: 2, createdAt: 6, addedBy: "Sam" }, at: 9 }] : [] });

  it("the note says what this person may not do, so that nobody is asked for a change that is refused", async () => {
    const m = shared(), note = async (can: string) => { m.live(room(can)); return (await m.run("deals.list")).note; };
    expect(await note("view")).toBe("These deals are shared with the workspace. This person can look at them but not change them.");
    expect(await note("add")).toBe("These deals are shared with the workspace. This person can add to them and change the ones they added, not other people's.");
    for (const can of ["edit", "manage"]) expect(await note(can)).toBe("These deals are shared with the workspace.");
    expect((await m.run("deals.list", { addedBy: "kim" })).items.map((r: { name: string }) => r.name)).toEqual(["Acme"]);
    expect((await m.run("deals.list", { groupBy: "addedBy", totalOf: "value" })).groups).toMatchObject([{ value: "Kim Oduya", sum: 5 }, { value: "Sam", sum: 2 }]);
  });

  it("without an answer from the workspace: what it said last", async () => {
    const m = shared();
    expect(await m.run("deals.list")).toMatchObject({ total: 1, note: expect.stringMatching(/last time CRM was open on this computer\.$/) });
    m.kv.set("team/v1/k3y9/w:a/o/ws", { can: "view" });
    expect((await m.run("deals.list")).note).toMatch(/look at them but not change them\.$/);
    m.kv.set("team/v1/k3y9/w:a/o/ws", { can: "none" });
    expect(await m.run("deals.list")).toMatchObject({ total: 0, items: [], note: expect.stringContaining("not shared with this person any more") });
  });
});

describe("amounts in several currencies", () => {
  const COSTS = { costs: { one: "cost", title: "name", fields: { name: "text!", amount: "number", currency: "choice: EUR | INR", trip: "choice: Goa | Oslo", km: "number" } } };
  it("are never one sum: each currency has its own, in a group too, and what is no money still adds up", async () => {
    const m = mini(COSTS);
    await m.run("costs.import", { records: [
      { name: "Hotel", amount: 100, currency: "EUR", trip: "Oslo", km: 5 }, { name: "Taxi", amount: 900, currency: "INR", trip: "Goa", km: 7 }, { name: "Lunch", amount: 20.5, currency: "EUR", trip: "Goa" },
    ] });
    const all = await m.run("costs.list", { groupBy: "trip", totalOf: "amount" });
    const eur = { currency: "EUR", count: 2, sum: 120.5, average: 60.25, smallest: 20.5, largest: 100 }, inr = { currency: "INR", count: 1, sum: 900, average: 900, smallest: 900, largest: 900 };
    expect(all.numbers).toEqual({ count: 3, currencies: [eur, inr] });
    expect(all.groups).toEqual([
      { value: "Goa", records: 2, count: 2, currencies: [{ ...eur, count: 1, sum: 20.5, average: 20.5, largest: 20.5 }, inr] },
      { value: "Oslo", records: 1, count: 1, sum: 100, average: 100, smallest: 100, largest: 100, currency: "EUR" },
    ]);
    expect((await m.run("costs.list", { totalOf: "km" })).numbers).toMatchObject({ sum: 12 });
    expect((await m.run("costs.list", { totalOf: "amount", currency: "INR" })).numbers).toMatchObject({ sum: 900, currency: "INR" });
  });
  it("are told of in the app's description only where there are any", () => {
    const said = (t: unknown) => JSON.stringify(recordManifestActions("local.x", "X", tablesOf(html(t))));
    expect(said(COSTS)).toContain("currencies");
    expect(said(DECLARED)).not.toContain("currencies");
  });
});
