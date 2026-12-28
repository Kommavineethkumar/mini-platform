// What the Portal leaves out of its message about a made app's room is asked for by the Mini of whoever wrote it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MiniEvent } from "@mini/types";

type Row = { value?: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ rows: {} as Record<string, unknown>, asked: [] as string[] }));
vi.mock("../api/client", async (orig) => ({
  ...(await orig<typeof import("../api/client")>()),
  req: async (_m: string, path: string) => {
    portal.asked.push(path);
    const since = Number(/since=(\d+)/.exec(path)?.[1] ?? 0), rows = Object.entries(portal.rows as Record<string, Row>);
    if (since) return { ops: rows.filter(([, r]) => r.seq > since).map(([id, r]) => ("value" in r ? { op: "set", id, ...r } : { op: "del", id, ...r })) };
    return { entries: Object.fromEntries(rows.filter(([, r]) => "value" in r)) };
  },
}));
vi.mock("./itemDiscussions", () => ({ teamOfRow: () => ({ kind: "workspace", workspaceId: "ws", orgId: "org", key: "k", account: "acc", self: { id: "ben", name: "Ben" }, capabilities: { canWrite: true } }) }));
import { heardOps } from "./heardOps";

const ev = (head: number, o: object = {}): MiniEvent => ({ type: "portal.collab.ops", mine: true, account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, target: { id: "local.leads/k3y9k3y9.t-leads" }, data: { head, session: "s" }, ...o }) as never;
const opsOf = async (e: MiniEvent) => ((await heardOps(e)).data as { ops?: { id: string; op: string }[] }).ops?.map((o) => `${o.op} ${o.id}`);
beforeEach(() => { Object.assign(portal, { rows: {}, asked: [] }); });

describe("what was written in a made app's room", () => {
  it("is everything of that one request, and nothing a teammate did beside it", async () => {
    portal.rows = { a: { value: 1, seq: 60, by: "ben", at: 5 }, b: { value: 1, seq: 61, by: "sara", at: 6 }, c: { value: 1, seq: 62, by: "ben", at: 7 }, d: { value: 1, seq: 63, by: "ben", at: 7 }, e: { value: 1, seq: 64, by: "ben", at: 9 } };
    expect(await opsOf(ev(63))).toEqual(["set c", "set d"]);
  });
  it("is found in a new room too, the very first change and one that was taken out included", async () => {
    portal.rows = { a: { value: 1, seq: 1, by: "ben", at: 5 } };
    expect(await opsOf(ev(1))).toEqual(["set a"]);
    portal.rows = { a: { seq: 2, by: "ben", at: 6 } };
    expect(await opsOf(ev(2))).toEqual(["del a"]);
  });
  it("is asked for once, and only by whoever wrote it, where the message does not say", async () => {
    portal.rows = { a: { value: 1, seq: 9, by: "ben", at: 5 } };
    const one = ev(9);
    await Promise.all([heardOps(one), heardOps(one)]);
    expect(portal.asked).toHaveLength(1);
    const same = [ev(9, { mine: false }), ev(9, { data: { head: 9, ops: [] } }), ev(9, { target: { id: "core/picks" } }), ev(9, { target: { id: "dev.mini.teamboard/board.work" } })];
    for (const e of same) expect(await heardOps(e)).toBe(e);
    expect(portal.asked).toHaveLength(1);
  });
  it("stays unsaid where somebody has changed it since", async () => {
    portal.rows = { a: { value: 2, seq: 80, by: "sara", at: 8 } };
    const e = ev(79);
    expect(await heardOps(e)).toBe(e);
  });
});
