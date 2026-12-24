import { describe, expect, it } from "vitest";
import { keepMe, readCopies, readHere } from "../src/teamCopy";
import type { WorkerCtx } from "../src/worker";

const TODAY = "2026-12-24", WS = "w:acc/org/ws", PROJECT = "p:acc/org/ws/p1";
const at = (scope: string) => `collab/v1/t/${scope}/list`;
const cap = (kv: Map<string, unknown>) => async (_c: string, op: string, a: Record<string, unknown>): Promise<unknown> => {
  if (op === "set") return kv.set(String(a.key), a.value);
  if (op === "get") return { value: kv.get(String(a.key)) };
  if (op === "getMany") return { values: Object.fromEntries((a.keys as string[]).filter((k) => kv.has(k)).map((k) => [k, kv.get(k)])) };
  return { entries: [...kv].filter(([k]) => k.startsWith(String(a.prefix))).map(([key, value]) => ({ key, value })) };
};
const entry = (value: unknown, day = "2026-12-20") => ({ value, seq: 1, by: "u1", at: +new Date(`${day}T09:00:00`) });
const problem = (_id: string, v: unknown) => (typeof v === "string" ? null : "not a word");
async function team() {
  const kv = new Map<string, unknown>(), ctx = (context: object = { account: "acc", org: "org", workspace: "ws" }) => ({ cap: cap(kv), context }) as unknown as WorkerCtx;
  await keepMe(ctx().cap, WS, { id: "u2", name: "Studio" }, "2026-12-20");
  kv.set(`${at(WS)}/meta`, { head: 1 }); kv.set(`${at(WS)}/e/a`, entry("Ladder"));
  return { kv, ctx, here: (context?: object) => readHere<string>(ctx(context), "list", problem, TODAY), all: () => readCopies<string>(ctx(), "list", problem, TODAY) };
}

describe("what the team shares, as this device last read it", () => {
  it("says who I am there, the place and the day, and leaves out what was taken out or is not what the app keeps", async () => {
    const t = await team();
    t.kv.set(`${at(WS)}/e/b`, { ...entry("Drill"), tomb: true }); t.kv.set(`${at(WS)}/e/c`, entry(7));
    expect(await t.here()).toEqual({ me: "u2", name: "Studio", day: "2026-12-20", entries: [{ id: "a", ...entry("Ladder") }] });
    t.kv.set(`${at(WS)}/e/d`, entry("Saw", "2026-12-23"));
    expect(await t.here()).toMatchObject({ day: "2026-12-23" });
  });
  it("says when a person may only look", async () => {
    const t = await team(); await keepMe(t.ctx().cap, WS, { id: "u2", name: "Studio", looks: true }, TODAY);
    expect(await t.here()).toMatchObject({ looks: true });
  });
  it("is none in a personal workspace, and nothing where it was closed, never read or not opened for a month", async () => {
    const t = await team();
    expect(await t.here({ workspace: "ws" })).toBe("none");
    expect(await t.here({ account: "acc", org: "org", workspace: "other" })).toBeNull();
    t.kv.set(`${at(WS)}/access-removed`, true); expect([await t.here(), await t.all()]).toEqual([null, []]);
    t.kv.delete(`${at(WS)}/access-removed`); await keepMe(t.ctx().cap, WS, { id: "u2", name: "Studio" }, "2026-11-20");
    expect(await t.here()).toBeNull();
  });
  it("is read for the workspace and its projects together", async () => {
    const t = await team(); await keepMe(t.ctx().cap, PROJECT, { id: "u2", name: "Spring" }, TODAY);
    t.kv.set(`${at(PROJECT)}/meta`, { head: 1 }); t.kv.set(`${at(PROJECT)}/e/a`, entry("Tent"));
    expect((await t.all()).map((c) => [c.name, c.entries.map((e) => e.value)])).toEqual([["Studio", ["Ladder"]], ["Spring", ["Tent"]]]);
  });
});
