import { describe, expect, it } from "vitest";
import type { ActivityEvent } from "@mini/types";
import { applyFilter, isNews } from "./logic";
import { catchUp, readSeen } from "./seen";

const T = Date.now();
let n = 0;
const ev = (ago: number, o: Partial<ActivityEvent> = {}): ActivityEvent => ({ id: `e${++n}`, at: T - ago, actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, appId: "a", kind: "action.invoke", summary: "x", result: "ok", detail: {}, ...o });

describe("what is new since the person last looked", () => {
  it("is what others did after it: not the person's own, not housekeeping, not what was there", () => {
    const from = T - 1000;
    expect(isNews(ev(0), from)).toBe(true);
    expect(isNews(ev(1000), from)).toBe(false);
    expect(isNews(ev(0, { actor: { kind: "user" } }), from)).toBe(false);
    expect(isNews(ev(0, { actor: { kind: "system" }, kind: "retention.sweep" }), from)).toBe(false);
    expect(applyFilter([ev(0), ev(0, { actor: { kind: "user" } }), ev(5000)], { actor: "all", app: "", q: "", range: "30d", after: from }, T)).toHaveLength(1);
  });
  it("puts what went wrong first, then the agents' tasks", () => {
    const app = (id: string): ActivityEvent["actor"] => ({ kind: "app", appId: id });
    const sum = catchUp([ev(0, { actor: app("big"), appId: "big" }), ev(1, { actor: app("big"), appId: "big" }), ev(2), ev(3, { actor: app("bad"), appId: "bad", result: "error" }), ev(4, { actor: app("one"), appId: "one" })]);
    expect(sum).toMatchObject({ total: 5, tasks: 1, others: 3, failed: 1, denied: 0, more: 1 });
    expect(sum.leads.map((s) => s.task ?? s.appId)).toEqual(["bad", "r1", "big"]);
  });
  it("starts from nothing when what was kept is not whole, or is from a clock ahead of this one", () => {
    expect(readSeen(JSON.stringify({ at: T, left: T }), T)).toEqual({ at: T, left: T });
    for (const raw of [null, "{", "3", JSON.stringify({ at: T }), JSON.stringify({ at: T + 3_600_000, left: T })]) expect(readSeen(raw, T)).toBeNull();
  });
});
