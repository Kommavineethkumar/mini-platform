// "Check this change" (`core/bot-check.ts`): which of a bot's past inputs are run again, what is said about the others, and that
// running them on the saved and the edited bot changes nothing real.
import { describe, expect, it, vi } from "vitest";
import { type BotCheckPlan, checkKey, estimateBotCheck, planBotCheck, refuseOutside, runBotSide } from "../src/core/bot-check";
import { appendBotRunLedger } from "../src/core/bot-ledger";
import { REHEARSAL_WORDS } from "../src/core/rehearsal";
import { AgentStore } from "../src/core/store";
import type { BotRunEntry, BotTrigger, Conversation, Run } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const deploys: BotTrigger = { id: "t_dep", kind: "event", label: "Deploys", enabled: true, eventTopic: "deploy.finished", filter: { status: "fail*" }, prompt: "Look at {{payload}}" };
const daily: BotTrigger = { id: "t_day", kind: "schedule", label: "Mornings", enabled: true, scheduleHint: "daily 08:00" };
const bot = (more: Partial<Conversation> = {}): Conversation => ({ id: "bot", title: "Scout", bot: true, botMode: "full", botRole: "Watcher", botInstructions: "Be brief", botTriggers: [deploys, daily], createdAt: 1, updatedAt: 1, items: [], history: [], ...more }) as Conversation;
const row = (n: number, more: Partial<BotRunEntry> = {}): BotRunEntry => ({ runId: `r${n}`, conversationId: "bot", at: n, source: "trigger:t_dep", triggerId: "t_dep", status: "done", steps: 1, tokens: { inputTokens: 1_000_000, outputTokens: 0 }, ...more });
const failed = (n: number) => ({ status: "failed", n });

async function ledger(rows: [BotRunEntry, unknown?][]) {
  const p = new FakePlatform();
  for (const [e, payload] of rows) await appendBotRunLedger(p.store, e, payload);
  return p;
}
const plan = (p: FakePlatform, saved: Conversation, edited: Conversation, runs: Record<string, Partial<Run>> = {}, max?: number) => planBotCheck(p.store, saved, edited, async (id) => runs[id] as Run | undefined, max);
const inputsOf = (x: BotCheckPlan) => { if (!x.ok) throw new Error(x.reason); return x.inputs; };

describe("which inputs are run again", () => {
  it("takes the latest five that differ, newest first, with the payload each really had", async () => {
    const p = await ledger([1, 2, 3, 4, 5, 6, 6].map((n, i) => [row(i + 1), failed(n)]));
    const got = inputsOf(await plan(p, bot(), bot({ botInstructions: "Be long" })));
    expect(got.map((i) => i.given)).toEqual([6, 5, 4, 3, 2].map((n) => JSON.stringify(failed(n))));
    expect(got[0]).toMatchObject({ id: "r7", label: "Deploys", input: { triggerId: "t_dep" } });
  });

  it("leaves dry runs out, and an input whose payload is no longer kept", async () => {
    const p = await ledger([[row(1), failed(1)], [row(2, { dryRun: true }), failed(2)], [row(3, { payloadPreview: "{…" })], [row(4)]]);
    // r4 kept no trace of its payload, but the run's own words show it had one.
    const got = inputsOf(await plan(p, bot(), bot({ botInstructions: "x" }), { r4: { prompt: "Look at <trigger_event>…" } }));
    expect(got.map((i) => i.id)).toEqual(["r1"]);
  });

  it("runs a schedule once, however often it fired, and words the bot was sent as they were", async () => {
    const p = await ledger([[row(1, { triggerId: "t_day" })], [row(2, { triggerId: "t_day" })], [row(3, { triggerId: undefined, source: "ask" })]]);
    const got = inputsOf(await plan(p, bot(), bot({ botInstructions: "x" }), { r3: { prompt: "What is new?" } }));
    expect(got.map((i) => i.input)).toEqual([{ prompt: "What is new?" }, { triggerId: "t_day" }]);
  });

  it("takes what a person wrote in the bot's chat, in turn with what it was woken for", async () => {
    const p = await ledger([[row(2), failed(2)]]);
    const chat = (id: string, startedAt: number, prompt: string, more: Partial<Run> = {}) => ({ id, conversationId: "bot", startedAt, prompt, status: "done", steps: [], segments: [], tokens: { inputTokens: 900, outputTokens: 30 }, ...more }) as unknown as Run;
    const runs = { a: chat("a", 1, "What is new?"), b: chat("b", 3, "Sum up the week"), c: chat("c", 4, "Look at <trigger_event>…", { triggerSource: "trigger:t_old" }), d: chat("d", 5, "Only a test", { dryRun: true }), e: chat("e", 6, "Not done yet", { status: "running" }), r2: chat("r2", 2, "Look at it", { triggerSource: "trigger:t_dep" }) };
    const items = Object.keys(runs).flatMap((id) => [{ kind: "user" as const, id: `u_${id}`, text: "x", at: 1 }, { kind: "run" as const, id: `i_${id}`, runId: id, at: 1 }]);
    const got = inputsOf(await plan(p, bot({ items }), bot({ items, botInstructions: "x" }), runs));
    expect(got.map((i) => [i.id, i.input.prompt])).toEqual([["b", "Sum up the week"], ["r2", undefined], ["a", "What is new?"]]);
    expect(got[0]).toMatchObject({ given: "Sum up the week", tokens: { inputTokens: 900 } });
  });

  it("uses the bot's test cases when it was never given anything, and says so when it has none", async () => {
    const p = new FakePlatform();
    const cases = [{ id: "c1", label: "Failed deploy", triggerId: "t_dep", payload: failed(1), expect: { contains: ["x"] } }];
    expect(await plan(p, bot({ botTestCases: cases }), bot({ botTestCases: cases, botInstructions: "x" }))).toMatchObject({ ok: true, from: "cases", inputs: [{ id: "c1", input: { triggerId: "t_dep" } }] });
    expect(await plan(p, bot(), bot({ botInstructions: "x" }))).toEqual({ ok: false, reason: "no_inputs" });
  });
});

describe("an input the edited trigger no longer takes", () => {
  const with1 = () => ledger([[row(1), failed(1)]]);
  it("is said, with why, and not left out silently", async () => {
    const p = await with1();
    const other = (triggers: BotTrigger[]) => bot({ botTriggers: triggers });
    const why = async (triggers: BotTrigger[]) => inputsOf(await plan(p, bot(), other(triggers))).map((i) => i.leftOut);
    expect(await why([{ ...deploys, filter: { status: "ok" } }, daily])).toEqual(["filtered"]);
    expect(await why([{ ...deploys, enabled: false }, daily])).toEqual(["disabled"]);
    expect(await why([daily])).toEqual(["not_found"]);
  });

  it("goes to the trigger that replaced a deleted one", async () => {
    const p = await with1();
    const [same] = inputsOf(await plan(p, bot(), bot({ botTriggers: [daily, { ...deploys, id: "t_new", prompt: "Say why" }] })));
    expect(same).toMatchObject({ input: { triggerId: "t_dep" }, next: { triggerId: "t_new" } });
    expect(same?.leftOut).toBeUndefined();
    const [stricter] = inputsOf(await plan(p, bot(), bot({ botTriggers: [daily, { ...deploys, id: "t_new", filter: { status: "ok" } }] })));
    expect(stricter?.leftOut).toBe("filtered");
  });

  it("says when only the edited bot takes it", async () => {
    const p = await with1();
    expect(inputsOf(await plan(p, bot({ botTriggers: [{ ...deploys, enabled: false }] }), bot()))[0]?.leftOut).toBe("only_edited");
  });
});

describe("a change that alters no answer costs nothing", () => {
  it("runs nothing for a change that touches none of the inputs", async () => {
    const p = await ledger([[row(1), failed(1)]]);
    expect(await plan(p, bot(), bot({ botTriggers: [deploys] }))).toEqual({ ok: false, reason: "not_touched" });
  });

  it("does not count limits, handoffs or when a trigger last fired as a change", async () => {
    const p = await ledger([[row(1), failed(1)]]);
    const edited = bot({ botMaxRunsPerHour: 4, botHandoffs: [{ id: "h", targetBotId: "x", on: "always" }], botAllowedActions: [], botTriggers: [{ ...deploys, fireCount: 9 }, daily] });
    expect(checkKey(edited)).toBe(checkKey(bot()));
    expect(await plan(p, bot(), edited)).toEqual({ ok: false, reason: "nothing_changed" });
  });
});

describe("before anything starts", () => {
  const models = [{ id: "m", provider: "p" }, { id: "cc", name: "Claude Code", provider: "x", providerKind: "local_agent" as const }];
  const side = (startModel: string, mainModel = startModel) => ({ options: {}, startModel, mainModel });

  it("refuses an outside agent on the saved bot, the edited one, or behind its check-in model", async () => {
    const p = { listModels: async () => models };
    await expect(refuseOutside(p, [side("x::cc"), side("p::m")])).rejects.toThrow(REHEARSAL_WORDS.refused("Claude Code"));
    await expect(refuseOutside(p, [side("p::m"), side("x::cc")])).rejects.toThrow(REHEARSAL_WORDS.refused("Claude Code"));
    await expect(refuseOutside(p, [side("p::m"), side("p::m", "x::cc")])).rejects.toThrow(REHEARSAL_WORDS.refused("Claude Code"));
    await expect(refuseOutside(p, [side("p::m"), side("p::m")])).resolves.toBeUndefined();
    await expect(refuseOutside({ listModels: async () => { throw new Error("offline"); } }, [side("p::m")])).rejects.toThrow(REHEARSAL_WORDS.unknown);
  });

  it("estimates both sides from what the real runs used, on the model each ended on", async () => {
    const p = await ledger([[row(1), failed(1)], [row(2, { escalated: true }), failed(2)], [row(3), { status: "ok" }]]);
    const inputs = inputsOf(await plan(p, bot(), bot({ botInstructions: "x" })));
    const prices = { a: { input: 1, output: 1, cachedInput: 1 }, b: { input: 10, output: 1, cachedInput: 10 } };
    // r1 on a and a, r2 on b and b; r3 is run by neither.
    expect(estimateBotCheck(inputs, [side("p::a", "p::b"), side("p::a", "p::b")], prices)).toEqual({ usd: 22, estimated: false });
    expect(estimateBotCheck([], [side("p::a")], prices)).toBeUndefined();
  });
});

describe("one side", () => {
  /** A bot whose run tries everything a check must hold back. */
  async function greedy() {
    const started = vi.fn(), hooks = vi.fn();
    const p = new FakePlatform({
      actions: [action("notes.create.v1", "local"), action("mail.send.v1", "external"), action("notes.list.v1", "none")],
      script: [
        [
          tool("a", "notes__create__v1", { text: "x" }), tool("b", "mail__send__v1", { text: "x" }), tool("c", "notes__list__v1", {}),
          tool("d", "bash_background", { command: "sleep 1" }), tool("e", "bot_state_set", { patch: { cursor: 2 } }),
          tool("f", "delegate", { task: "Tidy the repository", isolation: "worktree" }), done("tool_use"),
        ],
        [text("All done."), done()], [text("All done."), done()], [text("All done."), done()],
      ],
    });
    const spec = { id: "h", handler: { kind: "command", command: "node" } };
    Object.assign(p, {
      bgStart: async () => { started("background"); return { taskId: "t" }; }, bgKill: async () => started("kill"),
      createWorktree: async () => { started("worktree"); return { path: "/repo/w", branch: "b", repo: "/repo" }; },
      hookSettings: async () => ({ version: 1, events: Object.fromEntries(["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"].map((e) => [e, [spec]])) }),
      runHookCommand: async () => { hooks(); return { code: 0, stdout: "{}" }; },
    });
    const conv = bot({ botHealth: { consecutiveFailures: 1, totalRuns: 2, successRuns: 1, failedRuns: 1 }, goal: { id: "g", status: "active" } as never });
    await new AgentStore(p.store).saveConversation(conv);
    await p.store.set("bot-mem:bot", { v: 2, keys: { cursor: { value: 1, updatedAt: 1 } }, updatedAt: 1 });
    return { p, conv, started, hooks };
  }

  it("writes, mails, remembers and starts nothing, runs no hook command, and leaves no stamp, issue or ledger row", async () => {
    const { p, conv, started, hooks } = await greedy();
    const before = JSON.stringify([...p.store.data.entries()]);
    const setup = { options: opts({ provider: "p", model: "m" }) };
    const got = await runBotSide(p, conv, { triggerId: "t_dep", payload: failed(1) }, setup);
    expect(got).toMatchObject({ status: "done", text: "All done.", problems: [] });
    expect(got.simulated).toBeGreaterThanOrEqual(2);
    expect(p.invocations.map((x) => x.action)).toEqual(["notes.list.v1"]);
    expect(started).not.toHaveBeenCalled();
    expect(hooks).not.toHaveBeenCalled();
    expect(p.events).toEqual([]);
    // Storage is byte for byte what it was: no chat, run, memory, stamp, issue, alert, health or ledger write.
    expect(JSON.stringify([...p.store.data.entries()])).toBe(before);
  }, 20_000); // a whole bot run on each action, on a busy computer

  it("reports a failure and an answer that takes too long as problems, and stops when asked to", async () => {
    const broken = new FakePlatform({ script: Array.from({ length: 9 }, () => [{ type: "error" as const, message: "That model does not exist." }]) });
    const p = new FakePlatform({ script: [[text("x"), done()], [text("x"), done()]] });
    const input = { triggerId: "t_day" };
    const setup = { options: opts({ provider: "p", model: "m" }) };
    expect((await runBotSide(broken, bot(), input, setup)).problems).toContain("run_failed");
    p.gate = () => new Promise(() => {});
    expect(await runBotSide(p, bot(), input, setup, undefined, 30)).toMatchObject({ error: "It took too long to answer.", problems: ["run_failed"] });
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 20);
    await expect(runBotSide(p, bot(), input, setup, stop.signal)).rejects.toThrow();
  });
});
