import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWebData, type WebDataAnswer } from "../src/webData";

const answer = (at: number, rate: number): WebDataAnswer => ({ id: "d_1", name: "Rates", site: "rates.example", page: "https://rates.example/", fields: [], rows: [{ rate }], input: {}, at, changedAt: at, every: 5, least: 1 });
function host() {
  const calls: [string, unknown][] = [], hear: ((e: unknown) => void)[] = [], seen: (() => void)[] = [];
  const h = { calls, now: answer(1, 1), hidden: false, fail: null as null | Error, ids: 0, tell: (data: object, name = "web.data") => { for (const f of hear) f({ type: "app.event", name, data }); }, look: (hidden: boolean) => { h.hidden = hidden; for (const f of seen) f(); }, count: (op: string) => calls.filter((c) => c[0] === op).length };
  const cap = async (_c: string, op: string, args: { watchId?: string }) => {
    calls.push([op, args]);
    if (h.fail) throw h.fail;
    if (op === "watch") return args.watchId ? { watchId: args.watchId, leaseMs: 1000 } : { watchId: `w${++h.ids}`, leaseMs: 1000, data: h.now };
    return op === "read" ? h.now : {};
  };
  const data = makeWebData({ cap } as never, (_t, cb) => { hear.push(cb as never); return () => { hear.splice(hear.indexOf(cb as never), 1); }; }, { hidden: () => h.hidden, onChange: (cb) => { seen.push(cb); return () => { seen.splice(seen.indexOf(cb), 1); }; } });
  return { h, data, hear, seen };
}
const settle = () => vi.advanceTimersByTimeAsync(0);
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("mini.webData.watch", () => {
  it("shows the rows now and when they change, and leaves nothing behind", async () => {
    const { h, data, hear, seen } = host(), got: number[] = [];
    const stop = data.watch("d_1", (a) => got.push(a.rows[0]?.rate as number), { maxAge: 5 });
    await settle();
    expect(got).toEqual([1]);
    h.now = answer(2, 2);
    h.tell({ watchId: "w1", changed: true });
    h.tell({ watchId: "other", changed: true });
    h.tell({ watchId: "w1", changed: true }, "something.else");
    await settle();
    expect(got).toEqual([1, 2]);
    expect(h.count("read")).toBe(1);
    stop();
    stop();
    await settle();
    expect([hear.length, seen.length, h.count("unwatch")]).toEqual([0, 0, 1]);
  });

  it("renews while somebody looks, lets go when nobody does, and begins anew", async () => {
    const { h, data } = host();
    data.watch("d_1", () => {});
    await vi.advanceTimersByTimeAsync(1600);
    expect(h.calls.filter((c) => (c[1] as { watchId?: string }).watchId === "w1")).toHaveLength(3);
    h.look(true);
    await vi.advanceTimersByTimeAsync(5000);
    const n = h.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.calls.length).toBe(n);
    h.look(false);
    await settle();
    expect(h.ids).toBe(2);
  });

  it("says in words why there is nothing, and when access was taken back", async () => {
    const { h, data } = host(), said: string[] = [];
    h.fail = new Error("The request was denied.");
    data.watch("d_1", () => {}, { onProblem: (s) => said.push(s) });
    await settle();
    h.fail = null;
    data.watch("d_1", () => {}, { onProblem: (s) => said.push(s) });
    await settle();
    h.tell({ watchId: "w1", ended: true });
    expect(said).toEqual(["The request was denied.", "You took back this app’s access to the data."]);
  });

  it("stops also when it is ended before the host answered", async () => {
    const { h, data } = host();
    data.watch("d_1", () => { throw new Error("shown after it ended"); })();
    await settle();
    expect(h.count("unwatch")).toBe(1);
  });

  it("begins again by itself when Mini did not answer, and says so once", async () => {
    const { h, data } = host(), said: string[] = [];
    h.fail = Object.assign(new Error("Mini did not answer."), { code: "network_error" });
    const stop = data.watch("d_1", () => {}, { onProblem: (s) => said.push(s) });
    await vi.advanceTimersByTimeAsync(4000);
    expect([said.length, h.count("watch")]).toEqual([1, 3]);
    h.fail = null;
    await vi.advanceTimersByTimeAsync(4000);
    expect(h.ids).toBe(1);
    stop();
  });
});
