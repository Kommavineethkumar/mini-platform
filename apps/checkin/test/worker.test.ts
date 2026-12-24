import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import manifest from "../manifest.json";
function context(store = new Map<string, unknown>()) {
  const attempts: string[] = [];
  const calls: unknown[] = [];
  const ctx: WorkerCtx = { actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {},
    async cap<T>(cap: string, op: string, input: unknown) {
      const args = input as { key: string; keys: string[]; value: unknown; expectedWorkspace: string; expected: { present: boolean; value: unknown }; replacement: { value: { id: string }[] } };
      expect(cap).toBe("storage.kv");
      if (op === "get") return { value: store.get(args.key) } as T;
      if (op === "set") { store.set(args.key, args.value); return {} as T; }
      expect(args.expectedWorkspace).toBe("local:one");
      if (op === "getMany") return { values: Object.fromEntries(args.keys.filter(k => store.has(k)).map(k => [k, store.get(k)])) } as T;
      if (op === "compareExchange") {
        const { key, expected, replacement } = args;
        attempts.push(replacement.value[0].id);
        const swapped = store.has(key) === expected.present && JSON.stringify(store.get(key)) === JSON.stringify(expected.value);
        if (swapped) store.set(key, replacement.value);
        return { swapped } as T;
      }
      throw Error(op);
    },
    async invoke(action, input) { calls.push({ action, input }); return { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [{ id: "1", title: "Finished", column: "Done", columnId: "done", updatedAt: Date.now() }] } as any; },
  };
  return { ctx, store, calls, attempts };
}
describe("worker actions", () => {
  it("implements the declared actions", () => expect(Object.keys(worker).sort()).toEqual(manifest.actions.map(a => a.id).sort()));
  it("drafts from the current user's board", async () => { const { ctx, calls } = context(); expect(await worker["checkin.draft.v1"]({}, ctx)).toMatchObject({ done: "- Finished", suggestedHealth: "on_track" }); expect(calls).toEqual([{ action: "teamboard.tasks.list.v1", input: { limit: 500 } }, { action: "teamboard.today.list.v1", input: {} }]); });
  it("drafts only what is new since the person's own last check-in, and says what it went by", async () => {
    const { ctx, store } = context();
    const at = Date.now() - 1000;
    store.set("checkin:local:local%3Aone::updates", [{ id: "u", health: "on_track", body: "## Completed\n- finished.\n\n## Up next\nNone\n\n## Blockers\nNone", createdAt: at, author: { name: "You" } }]);
    expect(await worker["checkin.draft.v1"]({}, ctx)).toEqual({ done: "", next: "", blockers: "", suggestedHealth: "on_track", since: at, from: "since your check-in today", summary: "Since your check-in today: nothing finished, under way or blocked", more: [] });
  });
  it("keeps both worker posts when both read the same missing history before writing", async () => {
    const a = context(), b = context(a.store);
    const submit = (ctx: WorkerCtx, done: string) => worker["checkin.post.v1"]({ done, health: "on_track" }, ctx);
    const [first, second] = await Promise.all([submit(a.ctx, "One"), submit(b.ctx, "Two")]);
    expect(a.store.get("checkin:local:local%3Aone::updates")).toEqual([second.update, first.update]);
    expect(a.attempts).toHaveLength(1);
    expect(b.attempts).toEqual([b.attempts[0], b.attempts[0]]);
    expect(b.attempts[0]).not.toBe(a.attempts[0]);
  });
  it("posts locally and exposes the latest update in the widget", async () => { const { ctx } = context(); await worker["checkin.post.v1"]({ done: "Shipped", health: "on_track" }, ctx); const widget = await worker["checkin.widget.latest.v1"]({}, ctx); expect(widget).toMatchObject({ kind: "list", items: [{ title: "Shipped", subtitle: "On track" }] }); });
});
describe("release readiness of a shared project in the widget", () => {
  const shared = { account: "acct", org: "org1", workspace: "portal/ws1", project: "p1" }, at = "collab/v1/t/j:acct/org1/portal/ws1/p1/signoffs", line = "l:m1:a";
  const LINE = [`${at}/e/${line}`, { value: { kind: "line", on: "m1", title: "QA pass", name: "Asha" }, seq: 1, by: "u1", at: 1 }] as const;
  const signed = (by: string) => [`${at}/e/s:${line}~u1`, { value: { kind: "said", on: "m1", line, words: "QA pass", name: "Asha", say: "signed" }, seq: 2, by, at: 2 }] as const;
  const subtitle = async (entries: (readonly [string, unknown])[], columnId = "done") => {
    const store = new Map<string, unknown>(entries);
    const cap = async (name: string, op: string, input: unknown): Promise<unknown> => {
      const a = input as { key: string; prefix: string; path: string };
      if (name === "portal.api") return { status: 200, body: a.path.endsWith("/updates") ? { updates: [] } : a.path.endsWith("/milestones") ? { milestones: [{ id: "m1", title: "Beta" }] } : { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [{ id: "t", title: "Ship", columnId, milestoneId: "m1" }] } };
      return op === "list" ? { keys: [...store.keys()].filter(k => k.startsWith(a.prefix)) } : { value: store.get(a.key) };
    };
    const out = await worker["checkin.widget.latest.v1"]({}, { ...context().ctx, context: shared, cap } as unknown as WorkerCtx);
    return out.items?.at(-1)?.subtitle;
  };
  const META = [`${at}/meta`, { head: 2 }] as const;
  it("goes by this device's copy of the shared checklist, and never calls it ready outright", async () => {
    expect(await subtitle([META, LINE, signed("u1")])).toBe("Ready when you last looked");
    expect(await subtitle([META, LINE])).toBe("1 of 1 tasks complete, 1 not signed");
    expect(await subtitle([META, LINE, signed("u2")])).toBe("1 of 1 tasks complete, 1 not signed");
    expect(await subtitle([META, LINE, signed("u1")], "todo")).toBe("0 of 1 tasks complete");
  });
  it("says nothing of sign-offs without a copy, and never takes a private list for the project's", async () => {
    const own = ["checkin:acct:portal%2Fws1:p1:signoffs:m1", [{ id: "x", title: "Mine", reviewedAt: 1 }]] as const;
    expect(await subtitle([own])).toBe("Tasks complete. Check the sign-offs");
    expect(await subtitle([own, META, LINE, signed("u1"), [`${at}/access-removed`, true]])).toBe("Tasks complete. Check the sign-offs");
  });
});
describe("recurring project check actions", () => {
  it("declares the schedule capability and keeps delivery inside Mini", () => {
    expect(manifest.capabilities.map(c => c.id)).toContain("schedule");
    const run = manifest.actions.find(a => a.id === "checkin.check.run.v1")!;
    expect(run.description).toMatch(/only inside Mini/);
  });
  it("an agent or app cannot approve a publication", async () => {
    const { ctx } = context();
    await expect(worker["checkin.check.approve.v1"]({ checkId: "x", period: "2026-W48" }, { ...ctx, actor: { kind: "agent" } } as WorkerCtx)).rejects.toMatchObject({ code: "forbidden" });
  });
  it("a host wake for a removed check removes its schedule entry", async () => {
    const removed: unknown[] = [];
    const { ctx } = context();
    const c = { ...ctx, async cap(cap: string, op: string, args: any) { if (cap === "schedule") { removed.push([op, args]); return {}; } return ctx.cap(cap as any, op, args); } } as WorkerCtx;
    expect(await worker["checkin.check.run.v1"]({ checkId: "gone", scheduledFor: 1 }, c)).toMatchObject({ run: null, unknown: true });
    expect(removed).toEqual([["remove", { id: "pc.gone" }]]);
  });
});
