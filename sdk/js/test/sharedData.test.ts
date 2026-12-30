import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeSharedData, sharedSet } from "../src/sharedData";
import { offerData, OFFER_CALL } from "../src/offerData";

const BILLS = sharedSet({ app: "a.bills", set: "upcoming", fields: { name: "text", amount: "number" } });
const answer = (amount: number) => ({ app: "a.bills", appName: "Bills", set: "upcoming", title: "Bills to come", fields: [{ id: "name", name: "Name", kind: "text" }, { id: "amount", name: "Amount", kind: "number" }, { id: "later", name: "Later", kind: "flag" }], rows: [{ name: "Rent", amount, later: true }], at: amount, changedAt: amount });
function host() {
  const calls: [string, any][] = [], hear: ((e: unknown) => void)[] = [], seen: (() => void)[] = [];
  const h = { calls, now: answer(1) as any, hidden: false, fail: null as unknown, ids: 0, tell: (data: object) => { for (const f of [...hear]) f({ type: "app.event", name: "shared.data", data }); }, look: (hidden: boolean) => { h.hidden = hidden; for (const f of [...seen]) f(); }, count: (op: string) => calls.filter((c) => c[0] === op).length };
  const cap = async (_c: string, op: string, args: { watchId?: string }) => {
    calls.push([op, args]);
    if (h.fail) throw h.fail;
    if (op === "watch") return args.watchId ? { watchId: args.watchId, leaseMs: 1000 } : { watchId: `w${++h.ids}`, leaseMs: 1000, data: h.now };
    return op === "read" ? h.now : {};
  };
  const data = makeSharedData({ cap } as never, (_t, cb) => { hear.push(cb as never); return () => { hear.splice(hear.indexOf(cb as never), 1); }; }, { hidden: () => h.hidden, onChange: (cb) => { seen.push(cb); return () => { seen.splice(seen.indexOf(cb), 1); }; } });
  return { h, data, hear, seen };
}
const settle = () => vi.advanceTimersByTimeAsync(0);
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("mini.sharedData", () => {
  it("finds the apps by what they keep, and gives each record its own id", async () => {
    const asked: string[] = [];
    const cap = async (_c: string, op: string) => {
      asked.push(op);
      return op === "find" ? { sets: [{ app: "local.crm", set: "customers", record: { kind: "customer", one: "client", name: "name" }, allowed: false }] } : { fields: [{ id: "name", kind: "text" }, { id: "city", kind: "text" }], rows: [{ _id: "c1", name: "Acme", city: "Rome" }] };
    };
    const data = makeSharedData({ cap } as never, () => () => {}, { hidden: () => false, onChange: () => () => {} });
    const [found] = await data.find();
    expect([found?.record?.kind, found?.allowed]).toEqual(["customer", false]);
    const { rows } = await data.read(sharedSet({ app: "local.crm", set: "customers", fields: { name: "text" } }));
    expect(rows).toEqual([{ _id: "c1", name: "Acme" }]);
    expect(asked).toEqual(["find", "read"]);
  });

  it("shows typed rows now and when they change, and leaves nothing behind", async () => {
    const { h, data, hear, seen } = host(), got: unknown[] = [];
    const stop = data.watch(BILLS, (a) => { const n: number | null = a.rows[0]!.amount; got.push([n, Object.keys(a.rows[0]!)]); });
    await settle();
    h.now = answer(2);
    h.tell({ watchId: "other", changed: true });
    h.tell({ watchId: "w1", changed: true });
    await settle();
    expect(got).toEqual([[1, ["name", "amount"]], [2, ["name", "amount"]]]);
    stop();
    await settle();
    expect([hear.length, seen.length, h.count("unwatch")]).toEqual([0, 0, 1]);
  });

  it("begins again by itself when Mini did not answer, and says so once", async () => {
    const { h, data } = host(), said: string[] = [];
    h.fail = Object.assign(new Error("Mini did not answer."), { code: "network_error" });
    const stop = data.watch(BILLS, () => {}, { onProblem: (s) => said.push(s) });
    await vi.advanceTimersByTimeAsync(4000);
    expect([said.length, h.count("watch")]).toEqual([1, 3]);
    h.fail = null;
    await vi.advanceTimersByTimeAsync(4000);
    expect(h.ids).toBe(1);
    stop();
  });

  it("ends for good when the person stops it, and does not ask again by itself", async () => {
    const { h, data } = host(), said: string[] = [];
    data.watch(BILLS, () => {}, { onProblem: (_s, why) => said.push(why) });
    await settle();
    h.tell({ watchId: "w1", ended: true });
    h.look(true);
    h.look(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(said).toEqual(["stopped"]);
    expect(h.count("watch")).toBe(1);
  });

  it("lets go while nobody looks and begins anew", async () => {
    const { h, data } = host();
    data.watch(BILLS, () => {});
    await vi.advanceTimersByTimeAsync(1100);
    h.look(true);
    await vi.advanceTimersByTimeAsync(3000);
    const n = h.calls.length;
    await vi.advanceTimersByTimeAsync(3000);
    expect(h.calls.length).toBe(n);
    h.look(false);
    await settle();
    expect(h.ids).toBe(2);
  });

  it("says a no apart from a failure, and names a field that is not there any more", async () => {
    const { h, data } = host(), said: string[] = [];
    h.fail = Object.assign(new Error("The request was denied."), { code: "request_denied" });
    data.watch(BILLS, () => {}, { onProblem: (_s, why) => said.push(why) });
    await settle();
    expect(said).toEqual(["said_no"]);
    h.fail = null;
    h.now = { ...answer(1), fields: [] };
    await expect(data.read(BILLS)).rejects.toThrow("Bills does not share “name”");
  });

  it("gives only the sets that were named", async () => {
    const w = offerData({ upcoming: () => [{ name: "Rent" }] });
    await expect(w[OFFER_CALL]({ set: "upcoming" }, {} as never)).resolves.toEqual({ rows: [{ name: "Rent" }] });
    await expect(w[OFFER_CALL]({ set: "toString" }, {} as never)).rejects.toThrow("no such data");
  });
});
