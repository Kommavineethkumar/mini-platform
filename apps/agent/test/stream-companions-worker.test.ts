// Stream companions through the real worker: a companion made with `agent.bot.create.v1`, woken by the Agent itself with
// `agent.bot.trigger.v1 {event: "stream.sweep"}` (its own schedule, or the Stream view after a post), running its own
// `stream.entry` trigger under its own Read mode with the entry as untrusted payload, and its answer kept by Stream.
import { describe, expect, it } from "vitest";
import { companionCreateInput, REPLIES_KEY, STREAM_SWEEP_EVENT, STREAM_SWEEP_SCHEDULE_ID } from "../src/core/stream/companions";
import type { Conversation } from "../src/core/types";
import worker from "../src/worker";

const say = (t: string) => [{ type: "text", text: t }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 2 } }];
const AGENT = { kind: "app", appId: "dev.mini.agent" };

function fakeCtx(o: { answer?: () => string; notes?: () => unknown[]; settings?: Record<string, unknown>; script?: () => unknown[] | undefined; more?: { id: string; title: string; sideEffect: string }[] } = {}) {
  const offeredTools: string[] = [];
  const kv = new Map<string, unknown>();
  const host = new Map<string, Record<string, unknown>>();
  const prompts: string[] = [];
  const invoked: { action: string; input: unknown }[] = [];
  const ctx: Record<string, any> = {
    actor: { kind: "user" },
    context: { workspace: "local:ws_1" },
    settings: { defaultMode: "full", maxSteps: 25, memory: false, labsStream: true, ...o.settings },
    log() {},
    async invoke() { throw new Error("use actions.invoke cap"); },
    async cap(cap: string, op: string, args: any = {}) {
      const copy = (v: unknown) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
      if (cap === "storage.kv" && op === "compareExchange") {
        const old = kv.get(args.key), expected = args.expected.present ? args.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (args.replacement.present) kv.set(args.key, copy(args.replacement.value)); else kv.delete(args.key);
        return { swapped: true };
      }
      if (cap === "storage.kv" && op === "get") return { value: copy(kv.get(args.key)) };
      if (cap === "storage.kv" && op === "set") return void (args.value === undefined ? kv.delete(args.key) : kv.set(args.key, copy(args.value)));
      if (cap === "storage.kv" && op === "delete") return void kv.delete(args.key);
      if (cap === "storage.kv" && op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(args.prefix ?? "")) };
      if (cap === "model" && op === "complete") {
        prompts.push(JSON.stringify(args.messages ?? args));
        offeredTools.push(...((args.tools ?? []) as { name: string }[]).map((t) => t.name));
        const scripted = o.script?.();
        if (scripted) return scripted;
        return say(o.answer?.() ?? "Friday is a holiday\n\nYou noted the office is closed that day.");
      }
      if (cap === "actions.invoke" && op === "list") return { actions: [{ id: "notes.list.v1", title: "List notes", sideEffect: "none" }, { id: "notes.search.v1", title: "Search notes", sideEffect: "none" }, ...(o.more ?? [])] };
      if (cap === "actions.invoke" && op === "invoke") {
        invoked.push({ action: args.action, input: args.input });
        if (args.action === "notes.list.v1") return { status: "ok", output: { notes: o.notes?.() ?? [] }, invocation: "i" };
        return { status: "denied", error: { code: "forbidden", message: "no" }, invocation: "i" };
      }
      if (cap === "actions.invoke" && (op === "endTask" || op === "skills")) return {};
      if (cap === "notify") return {};
      if (cap === "schedule") {
        if (op === "list") return { schedules: [...host.values()] };
        if (op === "remove") return { removed: host.delete(args.id) };
        if (op === "set") {
          const e = { ...args, spec: args.every !== undefined ? { kind: "every", minutes: args.every } : { kind: "cron", expr: args.cron } };
          host.set(args.id, e);
          return { schedule: e };
        }
      }
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
    },
  };
  return { ctx, kv, host, prompts, invoked, offeredTools };
}

const as = (ctx: Record<string, unknown>, actor: unknown) => ({ ...ctx, actor }) as never;
const trigger = (ctx: Record<string, unknown>, input: Record<string, unknown>, actor: unknown = AGENT) => worker["agent.bot.trigger.v1"](input as never, as(ctx, actor)) as Promise<Record<string, any>>;

async function makeCompanion(f: ReturnType<typeof fakeCtx>, name = "Scout", focus = "spots risks"): Promise<string> {
  const out = (await worker["agent.bot.create.v1"](companionCreateInput(name, focus) as never, as(f.ctx, AGENT))) as { conversationId: string };
  return out.conversationId;
}

describe("Stream companions in the worker", () => {
  it("are made as Read mode bots limited to the Notes reads, with the Agent's own trigger", async () => {
    const f = fakeCtx();
    const id = await makeCompanion(f);
    const c = f.kv.get(`conv:${id}`) as Conversation;
    expect(c).toMatchObject({ bot: true, title: "Scout", botMode: "read", botAllowedActions: ["notes.list.v1", "notes.search.v1"], botMaxRunsPerHour: 12, botIdentity: { tagline: "spots risks" } });
    expect(c.botTriggers).toHaveLength(1);
    expect(c.botTriggers![0]).toMatchObject({ kind: "event", eventTopic: "stream.entry", enabled: true });
    // made by the Agent's own view: the owner's, not an app's
    expect(c.botTriggers![0].createdBy).toBeUndefined();
  });

  it("answer a note posted after they were added, under their own mode, and Stream keeps the reply", async () => {
    let created = 0;
    const f = fakeCtx({ notes: () => [{ id: "n_1", text: "Ship on Friday", createdAt: created, updatedAt: created }, { id: "n_0", text: "Older", createdAt: 1, updatedAt: 1 }] });
    const id = await makeCompanion(f);
    created = Date.now() + 1;
    const out = await trigger(f.ctx, { event: STREAM_SWEEP_EVENT });
    expect(out).toMatchObject({ fired: true, companions: 1, replies: 1 });
    expect(f.invoked.find((c) => c.action === "notes.list.v1")).toBeTruthy();
    // the entry reached the model as untrusted data
    expect(f.prompts.join("\n")).toContain("trigger_event");
    expect(f.prompts.join("\n")).toContain("Ship on Friday");
    expect(f.prompts.join("\n")).not.toContain("Older");
    const replies = f.kv.get(REPLIES_KEY) as Record<string, unknown>[];
    expect(replies).toEqual([expect.objectContaining({ noteId: "n_1", botId: id, botName: "Scout", summary: "Friday is a holiday", text: "You noted the office is closed that day." })]);
    // the run kept the bot's own Read mode
    const runId = replies[0].runId as string;
    expect((f.kv.get(`run:${runId}`) as { mode: string }).mode).toBe("read");
    // a second sweep finds nothing new
    const calls = f.prompts.length;
    expect(await trigger(f.ctx, { event: STREAM_SWEEP_EVENT })).toMatchObject({ fired: false });
    expect(f.prompts.length).toBe(calls);
  });

  it("are never offered a tool that changes anything, and a write the model asks for anyway is not run", async () => {
    let turn = 0;
    const f = fakeCtx({
      more: [{ id: "notes.create.v1", title: "Create a note", sideEffect: "local" }, { id: "notes.delete.v1", title: "Delete a note", sideEffect: "destructive" }, { id: "web.fetch.v1", title: "Fetch a page", sideEffect: "network" }],
      notes: () => [{ id: "n_1", text: "Ship on Friday", createdAt: Date.now() + 60_000, updatedAt: Date.now() + 60_000 }],
      script: () => (turn++ === 0 ? [{ type: "tool_use", id: "t1", name: "notes_create_v1", input: { text: "injected" } }, { type: "tool_use", id: "t2", name: "bash_background", input: { command: "touch x" } }, { type: "done", stopReason: "tool_use", usage: { inputTokens: 5, outputTokens: 2 } }] : undefined),
    });
    await makeCompanion(f);
    await trigger(f.ctx, { event: STREAM_SWEEP_EVENT });
    expect(f.offeredTools.length).toBeGreaterThan(0);
    // none of the Notes writes or the network action reached the model as a tool, and asking for one anyway ran nothing
    expect(f.offeredTools.filter((n) => ["notes_create_v1", "notes_delete_v1", "web_fetch_v1"].includes(n))).toEqual([]);
    const answer = f.prompts.join("\n");
    expect(answer).toContain("Unknown tool");
    expect(answer).toContain("notes_create_v1");
    expect(answer).toContain("Background commands are unavailable in read mode");
    expect(f.invoked.map((i) => i.action).filter((a) => a !== "notes.list.v1" && a !== "notes.search.v1")).toEqual([]);
  });

  it("keep nothing when the companion passes", async () => {
    let created = 0;
    const f = fakeCtx({ answer: () => "PASS", notes: () => [{ id: "n_1", text: "Lunch", createdAt: created, updatedAt: created }] });
    await makeCompanion(f);
    created = Date.now() + 1;
    expect(await trigger(f.ctx, { event: STREAM_SWEEP_EVENT })).toMatchObject({ fired: true, replies: 0 });
    expect(f.kv.has(REPLIES_KEY)).toBe(false);
  });

  it("wake for one entry the Stream view just posted, and answer it once", async () => {
    const f = fakeCtx();
    await makeCompanion(f, "Scout");
    await makeCompanion(f, "Critic", "pushes back on plans");
    const payload = { noteId: "n_7", text: "Hire two people", createdAt: Date.now() + 1 };
    expect(await trigger(f.ctx, { event: STREAM_SWEEP_EVENT, payload })).toMatchObject({ fired: true, companions: 2, replies: 2 });
    const calls = f.prompts.length;
    expect(await trigger(f.ctx, { event: STREAM_SWEEP_EVENT, payload })).toMatchObject({ fired: false });
    expect(f.prompts.length).toBe(calls);
    // the targeted wake read no notes
    expect(f.invoked.some((c) => c.action === "notes.list.v1")).toBe(false);
  });

  it("are woken only by the Agent itself", async () => {
    const f = fakeCtx();
    await makeCompanion(f);
    await expect(trigger(f.ctx, { event: STREAM_SWEEP_EVENT }, { kind: "app", appId: "dev.acme.other" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(trigger(f.ctx, { event: STREAM_SWEEP_EVENT }, { kind: "agent", runId: "r" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(trigger(f.ctx, { event: STREAM_SWEEP_EVENT, payload: { noteId: "" } })).rejects.toThrow(/payload/);
  });

  it("an app firing a companion's trigger goes through its own rule, never as the Agent's own firing", async () => {
    const f = fakeCtx();
    const id = await makeCompanion(f);
    const out = await trigger(f.ctx, { conversationId: id, triggerId: "stream-entry", payload: { noteId: "n", text: "x", createdAt: 1 } }, { kind: "app", appId: "dev.acme.other" });
    expect(out).toMatchObject({ fired: false, reason: "waits_for_owner" });
    expect(f.prompts).toHaveLength(0);
  });

  it("fire nothing with the lab off, and the sweep takes its schedule away", async () => {
    const f = fakeCtx({ settings: { labsStream: false }, notes: () => [{ id: "n_1", text: "x", createdAt: Date.now() + 5, updatedAt: Date.now() + 5 }] });
    await makeCompanion(f);
    f.host.set(STREAM_SWEEP_SCHEDULE_ID, { id: STREAM_SWEEP_SCHEDULE_ID });
    expect(await trigger(f.ctx, { event: STREAM_SWEEP_EVENT })).toMatchObject({ fired: false, reason: "stream_off" });
    expect(f.prompts).toHaveLength(0);
    expect(f.host.has(STREAM_SWEEP_SCHEDULE_ID)).toBe(false);
  });

  it("keep the sweep's schedule while the lab is on and a companion exists", async () => {
    const f = fakeCtx();
    const work = (ctx: Record<string, unknown>) => worker["agent.bot.work.v1"]({ op: "schedules" } as never, as(ctx, { kind: "user" })) as Promise<Record<string, unknown>>;
    expect(await work(f.ctx)).toMatchObject({ streamSweep: "kept" });
    expect(f.host.has(STREAM_SWEEP_SCHEDULE_ID)).toBe(false);
    await makeCompanion(f);
    expect(await work(f.ctx)).toMatchObject({ streamSweep: "set" });
    expect(f.host.get(STREAM_SWEEP_SCHEDULE_ID)).toMatchObject({ action: "agent.bot.trigger.v1", input: { event: STREAM_SWEEP_EVENT } });
    f.ctx.settings = { ...f.ctx.settings, labsStream: false };
    expect(await work(f.ctx)).toMatchObject({ streamSweep: "removed" });
  });
});
