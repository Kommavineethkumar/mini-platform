// The small choices kept on this device (kept.ts): read and written at once, over Mini's own storage.
import { afterEach, describe, expect, it, vi } from "vitest";
import { KEPT_LONGEST, KEPT_PREFIX, KEPT_SESSIONS, Kept, keptKey, type KeptKv } from "../src/kept";

const rico = { person: "rico", workspace: "ws" }, amy = { person: "amy", workspace: "ws" };
/** A storage whose first reading can be held back. */
function store(rows: [string, unknown][] = [], hold = false) {
  const data = new Map<string, unknown>(rows);
  let let_go = () => {};
  const gate = hold ? new Promise<void>((r) => { let_go = r; }) : Promise.resolve();
  const kv: KeptKv = {
    list: vi.fn(async (p = "") => { const keys = [...data.keys()].filter((k) => k.startsWith(p)); await gate; return keys; }),
    get: async <T,>(k: string) => data.get(k) as T | undefined,
    set: vi.fn(async (k: string, v: unknown) => { data.set(k, v); }),
    delete: vi.fn(async (k: string) => { data.delete(k); }),
  };
  return { kv, data, arrive: () => let_go() };
}
const at = (n: number) => () => n;
afterEach(() => { vi.unstubAllGlobals(); });

describe("choices kept on this device", () => {
  it("are there the next time, for the person who made them alone", async () => {
    const { kv, data } = store();
    const first = new Kept(at(5));
    await first.open(rico, kv);
    first.setItem("mini.creative.newKind", "review");
    expect(first.getItem("mini.creative.newKind")).toBe("review");
    await vi.waitFor(() => expect(data.get(keptKey(rico, "mini.creative.newKind"))).toEqual({ v: "review", at: 5 }));
    const next = new Kept();
    await next.open(rico, kv);
    expect(next.getItem("mini.creative.newKind")).toBe("review");
    await next.open(amy, kv);
    expect(next.getItem("mini.creative.newKind")).toBeNull();
    // Written under the workspace it was read from, which the host checks.
    expect(kv.set).toHaveBeenCalledWith(expect.any(String), expect.anything(), "ws");
  });

  it("a choice made before the reading came back stays, and one taken away stays away", async () => {
    const { kv, data, arrive } = store([[keptKey(rico, "a"), { v: "old", at: 1 }], [keptKey(rico, "b"), { v: "old", at: 1 }], [keptKey(rico, "c"), { v: "old", at: 1 }]], true);
    const kept = new Kept(), told = vi.fn();
    kept.onArrive(told);
    const reading = kept.open(rico, kv);
    expect(kept.known).toBe(false);
    kept.setItem("a", "new");
    kept.removeItem("b");
    expect(kv.set).not.toHaveBeenCalled();
    arrive();
    await reading;
    expect(told).toHaveBeenCalledTimes(1);
    expect(kept.known).toBe(true);
    expect([kept.getItem("a"), kept.getItem("b"), kept.getItem("c")]).toEqual(["new", null, "old"]);
    await vi.waitFor(() => { expect(data.get(keptKey(rico, "a"))).toMatchObject({ v: "new" }); expect(data.has(keptKey(rico, "b"))).toBe(false); });
  });

  it("puts records by name together, so an early change does not lose the older ones", async () => {
    const { kv, arrive } = store([[keptKey(rico, "marks"), { v: '{"s1":[3,1],"s2":[4,1]}', at: 1 }]], true);
    const kept = new Kept();
    const reading = kept.open(rico, kv);
    kept.setItem("marks", '{"s2":[5,2]}');
    arrive();
    await reading;
    expect(JSON.parse(kept.getItem("marks") ?? "")).toEqual({ s1: [3, 1], s2: [5, 2] });
  });

  it("writes nothing over what could not be read, and still remembers while Creative is open", async () => {
    const { kv } = store();
    kv.list = async () => { throw new Error("No storage"); };
    const kept = new Kept();
    await kept.open(rico, kv);
    kept.setItem("a", "1");
    expect(kept.getItem("a")).toBe("1");
    expect(kept.known).toBe(false);
    await Promise.resolve();
    expect(kv.set).not.toHaveBeenCalled();
  });

  it("ends with the latest value when changes come faster than they are written", async () => {
    const { kv, data } = store();
    const kept = new Kept(at(1));
    await kept.open(rico, kv);
    for (const v of ["1", "2", "3"]) kept.setItem("a", v);
    await vi.waitFor(() => expect(data.get(keptKey(rico, "a"))).toEqual({ v: "3", at: 1 }));
    kept.setItem("a", "4");
    kept.removeItem("a");
    await vi.waitFor(() => expect(data.size).toBe(0));
    const calls = vi.mocked(kv.set).mock.calls.length;
    kept.setItem("b", "x"); await vi.waitFor(() => expect(data.size).toBe(1));
    kept.setItem("b", "x");
    expect(vi.mocked(kv.set).mock.calls.length).toBe(calls + 1);
  });

  it("keeps the latest sessions only, never at the cost of a choice about all of them, and stores no very long value", async () => {
    const { kv, data } = store();
    let now = 0;
    const kept = new Kept(() => ++now);
    await kept.open(rico, kv);
    kept.setItem("mini.creative.play.sounds", "on");
    for (let i = 0; i < KEPT_SESSIONS + 3; i++) kept.setItem(`creative.order.s${i}`, "votes");
    kept.setItem("long", "x".repeat(KEPT_LONGEST + 1));
    expect(kept.getItem("creative.order.s2")).toBeNull();
    expect(kept.getItem("creative.order.s3")).toBe("votes");
    expect(kept.getItem("mini.creative.play.sounds")).toBe("on");
    await vi.waitFor(() => expect(data.size).toBe(KEPT_SESSIONS + 1));
    expect(kept.getItem("long")).toHaveLength(KEPT_LONGEST + 1);
  });

  it("goes on counting whose it is, and opening again for the same person waits for nothing", async () => {
    const { kv } = store();
    const kept = new Kept();
    await kept.open(rico, kv);
    const turn = kept.turn;
    expect(kept.open({ ...rico }, kv)).toBeNull();
    expect(kept.turn).toBe(turn);
    await kept.open(amy, kv);
    expect(kept.turn).not.toBe(turn);
    expect([...vi.mocked(kv.list).mock.calls].every(([p]) => p?.startsWith(KEPT_PREFIX))).toBe(true);
  });

  it("outside Mini is the page's own storage, and only memory where that is refused", () => {
    const page = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => page.get(k) ?? null, setItem: (k: string, v: string) => { page.set(k, v); }, removeItem: (k: string) => { page.delete(k); } });
    const kept = new Kept();
    expect(kept.open(rico, undefined)).toBeNull();
    kept.setItem("a", "1");
    expect(page.get("a")).toBe("1");
    expect(kept.known).toBe(true);
    kept.removeItem("a");
    expect(page.size).toBe(0);
    const refuse = () => { throw new Error("SecurityError"); };
    vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse, removeItem: refuse });
    kept.setItem("b", "2");
    expect(kept.getItem("b")).toBe("2");
    kept.removeItem("b");
    expect(kept.getItem("b")).toBeNull();
  });
});
