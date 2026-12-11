// AGT-50 · The owner's limits on board tasks: only tasks tagged #tag start on their own, and at most N run at once.
import { describe, expect, it } from "vitest";
import { parseAddress, type Address, type BotAddress } from "@mini/types";
import { MAX_AT_ONCE_LIMIT, boardHold, checkRules, normTag, resolveRules, taskHasTag, type WorkTask } from "../src/core/work";
import { runTask, startWaiting, type WorkHost, type WorkPortal } from "../src/core/work-run";
import type { Conversation } from "../src/core/types";

const ME = "usr_me";
const BOT = `bot:${ME}/b1` as BotAddress;
const a = (s: string) => parseAddress(s) as Address;

function wt(o: Partial<WorkTask> = {}): WorkTask {
  return {
    id: "t1", title: "Check Brightside Cabs invoice #invoice", notes: "", assignee: BOT, assignedBy: a(`user:${ME}`), assignedByName: "Me", trust: "owner",
    workspaceId: "ws1", projectId: null, column: "doing", columns: [{ id: "doing", name: "Doing" }, { id: "review", name: "Review" }],
    depth: 0, work: { state: "claimed", wait: null, host: "h1", claimedAt: 1, error: null },
    bot: { address: BOT, name: "Finance helper", acceptsFrom: "owner", workspaceId: "ws1" }, ...o,
  };
}

function host(t: WorkTask, rules: Conversation["botWorkRules"], others: WorkTask[] = []) {
  const log: string[] = [];
  const moves: { to: string; deferUntil?: number }[] = [];
  let queueCalls = 0;
  const portal: WorkPortal = {
    task: async () => JSON.parse(JSON.stringify(t)),
    queue: async () => { queueCalls++; return [t, ...others].map((x) => JSON.parse(JSON.stringify(x))); },
    move: async (_id, m) => {
      if (t.work?.state !== m.from) throw Object.assign(new Error("moved"), { code: "conflict" });
      moves.push({ to: m.to, ...(m.deferUntil ? { deferUntil: m.deferUntil } : {}) });
      t.work = { state: m.to, wait: m.to === "waiting_owner" ? m.wait ?? "start" : null, host: m.to === "queued" ? null : m.host, claimedAt: 1, error: null };
      log.push(`${m.from}>${m.to}${m.wait ? `:${m.wait}` : ""}`);
      return JSON.parse(JSON.stringify(t));
    },
    renew: async () => undefined,
    column: async () => undefined,
  };
  const runs: string[] = [];
  const bot = { id: "b1", title: "Finance helper", bot: true, createdAt: 0, updatedAt: 0, items: [], history: [], botWorkRules: rules } as unknown as Conversation;
  const m = new Map<string, unknown>();
  const h: WorkHost = {
    portal,
    kv: { get: async <T,>(k: string) => m.get(k) as T | undefined, set: async (k: string, v: unknown) => void m.set(k, v), delete: async (k: string) => void m.delete(k), compareExchange: async () => true } as never,
    owner: ME,
    bot: async (id) => (id === "b1" ? bot : undefined),
    run: async (_b, prompt) => { runs.push(prompt); return { runId: "run_1", status: "done", text: "Checked." }; },
  };
  return { h, log, moves, runs, task: t, get queueCalls() { return queueCalls; } };
}

const running = (id: string, title = "Other #invoice") => wt({ id, title, work: { state: "running", wait: null, host: "h2", claimedAt: 1, error: null } });

describe("tags and limits, as written", () => {
  it("reads a tag with or without its #, in any case, and refuses what is not one word", () => {
    expect(normTag("#Invoice")).toBe("invoice");
    expect(normTag(" invoice ")).toBe("invoice");
    expect(normTag("in voice")).toBeNull();
    expect(normTag("#")).toBeNull();
    expect(normTag("x".repeat(41))).toBeNull();
  });

  it("matches a whole tag in the title or notes, not a longer word", () => {
    expect(taskHasTag({ title: "Check it #invoice, please", notes: "" }, "invoice")).toBe(true);
    expect(taskHasTag({ title: "Check it", notes: "Tagged #INVOICE" }, "#invoice")).toBe(true);
    expect(taskHasTag({ title: "Check #invoices", notes: "" }, "invoice")).toBe(false);
    expect(taskHasTag({ title: "An invoice", notes: "" }, "invoice")).toBe(false);
  });

  it("checks and keeps the limits with the rules; a blank tag is no limit", () => {
    const before = resolveRules(undefined);
    const ok = checkRules({ rows: {}, tag: "#Invoice", maxAtOnce: 3 }, before);
    expect(ok).toMatchObject({ ok: true, rules: { tag: "invoice", maxAtOnce: 3 } });
    expect(resolveRules({ botWorkRules: ok.ok ? ok.rules : {} })).toMatchObject({ tag: "invoice", maxAtOnce: 3 });
    expect(checkRules({ rows: {}, tag: "" }, before)).toEqual({ ok: true, rules: { rows: {}, apps: [] } });
    expect(checkRules({ rows: {}, tag: "two words" }, before)).toMatchObject({ ok: false, code: "invalid_input" });
    for (const bad of [0, 1.5, MAX_AT_ONCE_LIMIT + 1, "3"]) expect(checkRules({ rows: {}, maxAtOnce: bad }, before)).toMatchObject({ ok: false, code: "invalid_input" });
    // a stored value that is not one is no limit, rather than a broken bot
    expect(resolveRules({ botWorkRules: { tag: "bad tag", maxAtOnce: 99 } })).not.toHaveProperty("tag");
    expect(resolveRules({ botWorkRules: { tag: "bad tag", maxAtOnce: 99 } })).not.toHaveProperty("maxAtOnce");
  });

  it("never holds the owner's own Start, and asks how many run only when there is a limit", async () => {
    let asked = 0;
    const count = async () => { asked++; return 9; };
    expect(await boardHold({ title: "no tag" }, { tag: "invoice", maxAtOnce: 1 }, true, count)).toBeNull();
    expect(await boardHold({ title: "no tag" }, {}, false, count)).toBeNull();
    expect(asked).toBe(0);
    expect(await boardHold({ title: "no tag" }, { tag: "invoice" }, false, count)).toBe("tag");
    expect(await boardHold({ title: "#invoice" }, { tag: "invoice", maxAtOnce: 9 }, false, count)).toBe("busy");
  });
});

describe("a board task under the limits", () => {
  it("runs a tagged task as before", async () => {
    const x = host(wt(), { tag: "invoice", maxAtOnce: 3 }, [running("t2")]);
    expect(await runTask(x.h, "t1", "h1")).toEqual({ outcome: "done", runId: "run_1" });
    expect(x.runs).toHaveLength(1);
  });

  it("leaves a task without the tag waiting for the owner's Start, and their Start runs it", async () => {
    const x = host(wt({ title: "Reconcile Lumen Hosting", notes: "#hosting" }), { tag: "invoice" });
    expect(await runTask(x.h, "t1", "h1")).toEqual({ outcome: "waiting", wait: "start" });
    expect(x.log).toEqual(["claimed>waiting_owner:start"]);
    expect(x.runs).toHaveLength(0);
    expect(await startWaiting(x.h, "t1", "h1")).toMatchObject({ outcome: "done" });
    expect(x.runs).toHaveLength(1);
  });

  it("puts one more back in the queue for a while once as many of the bot's tasks run as the limit allows", async () => {
    const x = host(wt(), { maxAtOnce: 2 }, [running("t2"), running("t3"), { ...running("t4"), assignee: `bot:${ME}/other` as BotAddress, bot: null }]);
    const r = await runTask(x.h, "t1", "h1");
    expect(r).toMatchObject({ outcome: "skipped" });
    expect(r.outcome === "skipped" && r.reason).toContain("2 at once");
    const back = x.moves.at(-1);
    expect(back?.to).toBe("queued");
    expect((back?.deferUntil ?? 0) - Date.now()).toBeGreaterThan(30_000);
    expect(x.runs).toHaveLength(0);
  });

  it("counts only this bot's running tasks, not the task itself or another bot's", async () => {
    const x = host(wt(), { maxAtOnce: 2 }, [running("t2"), { ...running("t4"), assignee: `bot:${ME}/other` as BotAddress, bot: null }]);
    expect(await runTask(x.h, "t1", "h1")).toMatchObject({ outcome: "done" });
  });

  it("holds back when it cannot tell how many run", async () => {
    const x = host(wt(), { maxAtOnce: 1 });
    x.h.portal.queue = async () => { throw new Error("offline"); };
    expect(await runTask(x.h, "t1", "h1")).toMatchObject({ outcome: "skipped" });
    expect(x.runs).toHaveLength(0);
  });

  it("does not ask the portal for the queue when there is no limit", async () => {
    const x = host(wt({ title: "No tag at all" }), undefined);
    expect(await runTask(x.h, "t1", "h1")).toMatchObject({ outcome: "done" });
    expect(x.queueCalls).toBe(0);
  });
});
