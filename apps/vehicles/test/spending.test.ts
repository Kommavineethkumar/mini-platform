// Car and bike beside the real Spending: what is written there, once, and what becomes of it after a change here.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";
import { spendingBeside } from "./neighbour";
import { misfit, type Schema } from "./schema";

let host: ReturnType<typeof createTestHost>, restore: () => void, spending: ReturnType<typeof spendingBeside>;
function start(currency = "INR") {
  spending = spendingBeside(currency);
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), actions: spending.actions }); restore = host.clock.install();
}
beforeEach(() => start());
afterEach(() => restore());
async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  const out = await host.run<Actions[K]["output"]>(worker, action, input), schema = manifest.actions.find((a) => a.id === action)?.output;
  expect(misfit(out, (schema ?? {}) as Schema), action).toBeNull();
  return out;
}
const put = (id: string, there = true) => run("vehicles.spending.set.v1", { id, there });
const back = (version?: string) => run("vehicles.history.restore.v1", { undo: [version ?? ""] });
const marks = () => [...host.kv.keys()].filter((k) => k.startsWith("spent:"));
/** What Spending was asked, to see that it is left in peace. */
const asked = () => { const seen: string[] = []; for (const [a, f] of Object.entries(spending.actions)) spending.actions[a] = (i, c) => { seen.push(a); return f(i, c); }; return seen; };
const car = (x = {}) => run("vehicles.vehicle.v1", { name: "Swift", currency: "INR", ...x });
const fill = (x = {}) => run("vehicles.fill.v1", { odometer: 1000, amount: 30, cost: 3000, ...x });

describe("writing a cost into Spending", () => {
  it.each([["KWD", 1.234, "1.234"], ["JPY", 3000, "3000"], ["EUR", 12.5, "12.5"]])("keeps an amount in %s to its last decimal, also after a change", async (code, cost, there) => {
    restore(); start(code);
    await car({ currency: code }); const { id } = await fill({ cost });
    await put(id);
    expect(await spending.rows()).toEqual([`2026-12-24 Fuel ${there} Transport`]);
    await fill({ id, cost: cost * 2 });
    expect(await spending.rows()).toEqual([`2026-12-24 Fuel ${cost * 2} Transport`]);
  });
  it("writes a fill-up and work once, and takes them out again", async () => {
    const { id: swift } = await car(), f = await fill({ day: "yesterday" }), w = await run("vehicles.work.v1", { what: "New tyres", cost: 18400.5 });
    expect(await spending.rows()).toEqual([]);
    expect(await run("vehicles.spending.state.v1", {})).toEqual({ ready: true, ids: [] });
    const done = await put(f.id);
    expect(done.message).toBe("Written in Spending: Fuel, ₹3,000");
    await put(w.id);
    expect(await put(f.id)).toEqual({ id: f.id, message: "In Spending already: Fuel, ₹3,000" });
    expect(await spending.rows()).toEqual(["2026-12-23 Fuel 3000 Transport", "2026-12-24 New tyres 18400.5 Transport"]);
    expect((await run("vehicles.spending.state.v1", { vehicle: swift })).ids.sort()).toEqual([f.id, w.id].sort());
    expect((await host.run<{ message: string }>(worker, done.undo?.action ?? "", done.undo?.input)).message).toBe("Taken out of Spending: Fuel, ₹3,000");
    expect(await spending.rows()).toEqual(["2026-12-24 New tyres 18400.5 Transport"]);
    expect(await put(f.id, false)).toEqual({ id: f.id, message: "It is not in Spending any more." });
    await put(f.id);
    expect(await spending.rows()).toHaveLength(2);
  });
  it("is not written twice when Mini stopped before it was remembered, and is put right", async () => {
    await car(); const { id } = await fill();
    await put(id);
    host.kv.delete(`spent:${id}`);
    await fill({ id, cost: 3100 });
    expect((await put(id)).message).toBe("In Spending already: Fuel, ₹3,100");
    expect(await spending.rows()).toEqual(["2026-12-24 Fuel 3100 Transport"]);
  });
  it("keeps the vehicles apart, and names charging", async () => {
    await car(); const { id } = await fill(); await put(id);
    const nexon = await car({ name: "Nexon", fuel: "kwh" }), c = await fill({ vehicle: "Nexon", cost: 400 });
    expect(await run("vehicles.spending.state.v1", { vehicle: nexon.id })).toEqual({ ready: true, ids: [] });
    await put(c.id);
    expect((await spending.rows()).sort()).toEqual(["2026-12-24 Charging 400 Transport", "2026-12-24 Fuel 3000 Transport"]);
  });
  it("says what is in the way", async () => {
    await car(); const { id } = await fill({ cost: undefined });
    await expect(put(id)).rejects.toMatchObject({ code: "conflict", message: "Nothing is written down about what this cost. Add the cost first." });
    await expect(put("fill:x:y")).rejects.toMatchObject({ code: "not_found" });
    await expect(put("car:x")).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("asks Spending nothing for an entry that was never written there", async () => {
    const seen = asked();
    await car(); const { id } = await fill();
    await fill({ id, cost: 3100 }); await back((await run("vehicles.delete.v1", { id })).version);
    expect(seen).toEqual([]);
  });
});

describe("after a change here", () => {
  let id: string;
  beforeEach(async () => { await car(); id = (await fill()).id; await put(id); });
  it("follows a new cost and day, and the way back", async () => {
    const c = await fill({ id, cost: 3200, day: "yesterday" });
    expect(c.spending).toBe("Spending is changed too.");
    expect(await spending.rows()).toEqual(["2026-12-23 Fuel 3200 Transport"]);
    expect((await back(c.version)).text).toMatch(/^Undone: .*\. Spending is changed too\.$/);
    expect(await spending.rows()).toEqual(["2026-12-24 Fuel 3000 Transport"]);
    expect(await fill({ id, amount: 31 })).not.toHaveProperty("spending");
  });
  it("goes with a delete or a cost that is taken away, and comes back with it", async () => {
    for (const change of [() => run("vehicles.delete.v1", { id }), () => fill({ id, cost: undefined, without: ["cost"] })]) {
      const c = await change();
      expect(c.spending).toBe("It is taken out of Spending too.");
      expect(await spending.rows()).toEqual([]);
      expect(await run("vehicles.restore.v1", { id: String(c.undo?.input.id) })).toMatchObject({ spending: "It is in Spending again too." });
      expect(await spending.rows()).toEqual(["2026-12-24 Fuel 3000 Transport"]);
    }
  });
  it("leaves an entry the person changed in Spending, and one they deleted there", async () => {
    const [entry] = await spending.entries();
    await spending.run("spending.update.v1", { id: entry?.id, amount: 2900 });
    expect((await fill({ id, cost: 3200 })).spending).toBe("Spending stays as it is, because you changed the entry there.");
    expect((await put(id, false)).message).toBe("It stays in Spending, because you changed it there.");
    expect((await run("vehicles.delete.v1", { id })).spending).toBe("It stays in Spending, because you changed it there.");
    expect(await spending.rows()).toEqual(["2026-12-24 Fuel 2900 Transport"]);
    const w = await run("vehicles.work.v1", { what: "Wash", cost: 200 });
    await put(w.id);
    await spending.run("spending.delete.v1", { id: (await spending.entries()).find((e) => e.what === "Wash")?.id });
    expect(await run("vehicles.work.v1", { id: w.id, cost: 250 })).not.toHaveProperty("spending");
    expect(await spending.rows()).toHaveLength(1);
  });
  it("does not come back by itself once the person took it out", async () => {
    await put(id, false);
    await back((await run("vehicles.delete.v1", { id })).version);
    expect(await spending.rows()).toEqual([]);
    expect(marks()).toEqual([]);
  });
  it("stays when the whole vehicle is deleted, and is forgotten here with it after 30 days", async () => {
    const { vehicle } = await run("vehicles.get.v1", {});
    expect((await run("vehicles.delete.v1", { id: vehicle.id })).spending).toBe("What is in Spending stays there.");
    expect(await spending.rows()).toHaveLength(1);
    restore(); host.clock.advance(31 * 86_400_000); restore = host.clock.install();
    await car({ name: "Activa" });
    expect(marks()).toEqual([]);
  });
  it("goes when the import it came from is taken back", async () => {
    const { vehicle } = await run("vehicles.get.v1", {}), { undo } = await run("vehicles.import.v1", { vehicle: vehicle.id, text: "Date,Odometer,Litres,Cost\n2026-12-01,500,20,2000\n" }), old = (await run("vehicles.get.v1", {})).fills[1]?.id ?? "";
    await put(old);
    expect(await spending.rows()).toHaveLength(2);
    expect((await run("vehicles.import.undo.v1", { id: String(undo?.input.id) })).message).toMatch(/It is taken out of Spending too\.$/);
    expect(await spending.rows()).toEqual(["2026-12-24 Fuel 3000 Transport"]);
    expect(marks()).toEqual([`spent:${id}`]);
  });
});

describe("without Spending, or with another currency there", () => {
  const AWAY = "Spending is not installed here, or it is turned off.";
  it("says that it is away, keeps the change here, and follows with the next one", async () => {
    await car(); const { id } = await fill();
    await put(id);
    spending.app.on = false;
    expect(await run("vehicles.spending.state.v1", {})).toEqual({ ready: false, why: AWAY, ids: [] });
    expect((await fill({ id, cost: 3200 })).spending).toBe(`It stays as it is in Spending. ${AWAY}`);
    await expect(put(id)).rejects.toMatchObject({ code: "conflict", message: AWAY });
    expect((await run("vehicles.get.v1", {})).fills[0]?.cost).toBe(3200);
    spending.app.on = true;
    await run("vehicles.fill.v1", { id, amount: 31 });
    expect(await spending.rows()).toEqual(["2026-12-24 Fuel 3200 Transport"]);
  });
  it("writes nothing into a Spending that keeps another currency", async () => {
    restore(); start("USD");
    await car(); const { id } = await fill();
    expect(await run("vehicles.spending.state.v1", {})).toEqual({ ready: false, differs: true, ids: [], why: "Spending is in US dollars and Swift is in Indian rupees, so nothing can be written there." });
    await expect(put(id)).rejects.toMatchObject({ code: "conflict" });
    expect(await spending.rows()).toEqual([]);
    expect(marks()).toEqual([]);
  });
  it("writes nothing into a Spending from before it could take entries with a key", async () => {
    delete spending.actions["spending.linked.v1"];
    await car(); const { id } = await fill();
    await expect(put(id)).rejects.toThrow(AWAY);
    expect(await spending.rows()).toEqual([]);
  });
});
