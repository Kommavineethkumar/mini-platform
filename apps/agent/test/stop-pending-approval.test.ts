import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { AgentStore, type BotClaim } from "../src/core/store";
import type { AgentPlatform, WaitResult } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

/**
 * A host whose side-effect action needs approval. The request stays pending until someone answers it, possibly long after
 * the run that made it was stopped; an approval runs the action once on the host. `cancel` is the host's withdraw op.
 */
function approvalHost(o: { cancel?: (state: HostState) => ReturnType<NonNullable<AgentPlatform["cancelRequest"]>> } = {}) {
  const p = new FakePlatform({
    actions: [action("notes.delete.v1", "destructive")],
    script: [[tool("x", "notes__delete__v1", {}), done("tool_use")], [text("never reached"), done()], [text("next run"), done()]],
  });
  const host: HostState = { state: "pending", executions: 0 };
  p.invokeImpl = async () => ({ status: "pending", invocation: "i", request: "req_1", expiresAt: 9e12 });
  let waiting!: () => void;
  const waitStarted = new Promise<void>((resolve) => { waiting = resolve; });
  // Like the UI platform: a wait the run's own stop ends reports the request still pending (it is, on the host).
  p.waitRequest = async (_id: string, signal?: AbortSignal): Promise<WaitResult> => {
    waiting();
    await new Promise<void>((resolve) => (signal?.aborted ? resolve() : signal?.addEventListener("abort", () => resolve(), { once: true })));
    return { status: "pending" };
  };
  // FakePlatform has no withdraw op, like the hosts today; this one adds it.
  if (o.cancel) (p as AgentPlatform).cancelRequest = async () => o.cancel!(host);
  /** Someone answers the request after the run ended: the host runs the action unless the request was withdrawn. */
  const lateApproval = () => {
    if (host.state !== "pending") return false;
    host.state = "approved";
    host.executions++;
    return true;
  };
  return { p, host, waitStarted, lateApproval };
}
type HostState = { state: "pending" | "cancelled" | "approved"; executions: number };

async function botChat(p: FakePlatform) {
  await new AgentStore(p.store).saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });
}

/** Run the bot, stop it once its approval wait starts. */
async function stopWhileWaiting(h: ReturnType<typeof approvalHost>, extra: Partial<ReturnType<typeof opts>> & Record<string, unknown> = {}) {
  const ac = new AbortController();
  const turn = runTurn(h.p, { conversationId: "bot", text: "delete it", signal: ac.signal, options: { ...opts(), ...extra } });
  await h.waitStarted;
  ac.abort();
  return turn;
}

describe("stopping a bot run while a side-effect approval is pending", () => {
  it("without a host withdraw, leaves the outcome unknown and the claim unsealed, blocks automatic retry, and survives a late approval", async () => {
    const h = approvalHost();
    await botChat(h.p);
    const out = await stopWhileWaiting(h);
    expect(out.run.steps.find((s) => s.kind === "tool")).toMatchObject({ status: "stopped", error: expect.stringMatching(/may still approve it/) });
    expect(out.botOutcomeUnknown).toBe(true);
    expect(out.botAcknowledged).toBe(false);
    const held = await h.p.store.get<BotClaim>("conv-lock:bot");
    // Not sealed (a seal would promise nothing more happens for this bot) and naming the request still out there.
    expect(held).toMatchObject({ id: out.run.id, unresolvedRequests: ["req_1"] });
    expect(held!.sealed).toBeUndefined();
    expect(h.p.events.some((e) => e.type === "island" && /waiting for approval/.test((e as { text?: string }).text ?? ""))).toBe(true);

    // No new run (automatic or not) can start and repeat the action while the claim is held.
    await expect(runTurn(h.p, { conversationId: "bot", text: "retry", options: { ...opts(), origin: "worker", triggerSource: "heartbeat" } })).rejects.toMatchObject({ code: "conflict" });
    expect(h.p.invocations).toHaveLength(1);

    // The person approves the stale request later: the host runs the action, once.
    expect(h.lateApproval()).toBe(true);
    expect(h.host.executions).toBe(1);

    // Recovery fails closed without the person's word, and tells them which request to check.
    const store = new AgentStore(h.p.store);
    await expect(store.recoverBotLock("bot", held)).rejects.toMatchObject({ code: "conflict", detail: { reason: "holder_unconfirmed", runId: out.run.id, unresolvedRequests: ["req_1"] } });
    expect(await h.p.store.get("conv-lock:bot")).toEqual(held);
    // Their word that the holder stopped is not enough: the host may still run an approved request whoever holds it.
    await expect(store.recoverBotLock("bot", held, { holderStopped: true })).rejects.toMatchObject({ code: "conflict", detail: { reason: "unresolved_requests", openRequests: ["req_1"] } });
    // Confirming some other request leaves this one open.
    await expect(store.recoverBotLock("bot", held, { holderStopped: true, resolvedRequests: ["req_other"] })).rejects.toMatchObject({ detail: { reason: "unresolved_requests", openRequests: ["req_1"] } });
    expect(await h.p.store.get("conv-lock:bot")).toEqual(held);
    // Once they have checked the request by its id (here: it was approved and ran), they release it.
    expect(await store.recoverBotLock("bot", held, { holderStopped: true, resolvedRequests: ["req_1"] })).toBe(true);
    expect(await h.p.store.get("conv-lock:bot")).toBeUndefined();

    // The next run starts fresh and never replays the action the late approval already ran.
    const next = await runTurn(h.p, { conversationId: "bot", text: "anything else?", options: opts() });
    expect(next.run.status).toBe("done");
    expect(h.p.invocations).toHaveLength(1);
    expect(h.host.executions).toBe(1);
  });

  it("with keepBotClaim, hands the claim back as outcome-unknown with no seal reason, so the caller keeps it unsealed", async () => {
    const h = approvalHost();
    await botChat(h.p);
    const out = await stopWhileWaiting(h, { origin: "worker", triggerSource: "heartbeat", keepBotClaim: true });
    expect(out).toMatchObject({ botClaimKept: true, botOutcomeUnknown: true, botAcknowledged: false });
    expect(out.botClaimSeal).toBeUndefined();
    const held = await h.p.store.get<BotClaim>("conv-lock:bot");
    expect(held).toMatchObject({ unresolvedRequests: ["req_1"] });
    expect(held!.sealed).toBeUndefined();
  });

  it("is proven unexecuted only when the host confirms the request withdrawn: then the claim is sealed and a late approval cannot run it", async () => {
    for (const status of ["cancelled", "denied", "expired"] as const) {
      const h = approvalHost({ cancel: async (host) => { host.state = "cancelled"; return { status }; } });
      await botChat(h.p);
      const out = await stopWhileWaiting(h);
      expect(out.botOutcomeUnknown, status).toBeUndefined();
      const held = await h.p.store.get<BotClaim>("conv-lock:bot");
      expect(held, status).toMatchObject({ sealed: { reason: "run_unfinished" } });
      expect(held!.unresolvedRequests, status).toBeUndefined();
      expect(h.lateApproval(), status).toBe(false);
      expect(h.host.executions, status).toBe(0);
      // A sealed claim is recovered without anyone's attestation.
      expect(await new AgentStore(h.p.store).recoverBotLock("bot", held), status).toBe(true);
    }
  });

  it("a withdraw the host does not confirm (already approved, still pending, or failed) leaves the outcome unknown", async () => {
    const answers: ((host: HostState) => Promise<{ status: "cancelled" | WaitResult["status"] }>)[] = [
      async (host) => { host.state = "approved"; host.executions++; return { status: "allowed" }; },
      async () => ({ status: "pending" }),
      async () => { throw new Error("host unreachable"); },
    ];
    for (const [i, cancel] of answers.entries()) {
      const h = approvalHost({ cancel });
      await botChat(h.p);
      const out = await stopWhileWaiting(h);
      expect(out.botOutcomeUnknown, `answer ${i}`).toBe(true);
      const held = await h.p.store.get<BotClaim>("conv-lock:bot");
      expect(held, `answer ${i}`).toMatchObject({ unresolvedRequests: ["req_1"] });
      expect(held!.sealed, `answer ${i}`).toBeUndefined();
      await expect(new AgentStore(h.p.store).recoverBotLock("bot", held), `answer ${i}`).rejects.toMatchObject({ detail: { reason: "holder_unconfirmed" } });
    }
  });

  it("a host that ran the approved action as the stop arrived has its result recorded instead of being called stopped", async () => {
    const p = new FakePlatform({ actions: [action("notes.delete.v1", "destructive")], script: [[tool("x", "notes__delete__v1", {}), done("tool_use")], [text("done"), done()]] });
    await botChat(p);
    p.invokeImpl = async () => ({ status: "pending", invocation: "i", request: "req_1", expiresAt: 9e12 });
    const ac = new AbortController();
    p.waitRequest = async () => {
      ac.abort();
      return { status: "allowed", result: { status: "ok", invocation: "inv_host", output: { deleted: true } } };
    };
    const out = await runTurn(p, { conversationId: "bot", text: "delete it", signal: ac.signal, options: opts() });
    expect(out.run.steps.find((s) => s.kind === "tool")).toMatchObject({ status: "ok" });
    expect(p.invocations).toHaveLength(1);
    // The request was settled by the host: nothing is left pending, so the outcome is known.
    expect(out.botOutcomeUnknown).toBeUndefined();
    expect((await p.store.get<BotClaim>("conv-lock:bot"))?.unresolvedRequests).toBeUndefined();
  });
});

/**
 * `allowed` without a result: the host's execution semantics decide (`WaitResult.execution`). Mini's host only records the
 * approval (`not_run`: the run's next invoke runs it, once); another host may resume the held invocation on approval and
 * run the action before it answers, losing the result. Without the host's word, Mini never invokes it again and never
 * calls it not run.
 */
describe("an approval answered without the action's result", () => {
  function approvedHost(wait: (ac: AbortController) => WaitResult) {
    const p = new FakePlatform({ actions: [action("notes.delete.v1", "destructive")], script: [[tool("x", "notes__delete__v1", {}), done("tool_use")], [text("done"), done()]] });
    // First call: pending. A second call is a repeat: on a host that already ran it on approval, a second deletion.
    p.invokeImpl = async (_a, _i, n) => (n === 1 ? { status: "pending", invocation: "i", request: "req_1", expiresAt: 9e12 } : { status: "ok", invocation: "inv_2", output: { deleted: true } });
    const ac = new AbortController();
    p.waitRequest = async () => wait(ac);
    return { p, ac };
  }
  const toolStep = (out: Awaited<ReturnType<typeof runTurn>>) => out.run.steps.find((s) => s.kind === "tool");

  it("a host that may have run it (no `execution`): not invoked again, reported as maybe run, the bot's outcome unknown", async () => {
    const { p } = approvedHost(() => ({ status: "allowed", decision: "allow_once" }));
    await botChat(p);
    const out = await runTurn(p, { conversationId: "bot", text: "delete it", options: opts() });
    expect(p.invocations).toHaveLength(1);
    expect(toolStep(out)).toMatchObject({ status: "error", error: expect.stringMatching(/may have run\. Mini did not run it again/) });
    expect(out.botOutcomeUnknown).toBe(true);
    expect(out.botAcknowledged).toBe(false);
    const held = await p.store.get<BotClaim>("conv-lock:bot");
    expect(held).toBeDefined();
    expect(held!.sealed).toBeUndefined();
    expect(p.events.some((e) => e.type === "island" && /did not say whether it ran/.test(e.text))).toBe(true);
  });

  it("the same answer in an ordinary chat is not invoked again either", async () => {
    const { p } = approvedHost(() => ({ status: "allowed" }));
    const out = await runTurn(p, { text: "delete it", options: opts() });
    expect(p.invocations).toHaveLength(1);
    expect(toolStep(out)).toMatchObject({ status: "error", error: expect.stringMatching(/may have run/) });
  });

  it("a host that says it has not run it (`not_run`): invoked once more, which runs it, and the bot is released", async () => {
    const { p } = approvedHost(() => ({ status: "allowed", execution: "not_run" }));
    await botChat(p);
    const out = await runTurn(p, { conversationId: "bot", text: "delete it", options: opts() });
    expect(p.invocations).toHaveLength(2);
    expect(toolStep(out)).toMatchObject({ status: "ok" });
    expect(out.botOutcomeUnknown).toBeUndefined();
    expect(await p.store.get("conv-lock:bot")).toBeUndefined();
  });

  it("stopped as the approval arrived, from a host that may have run it: not invoked, and never called not run", async () => {
    const { p, ac } = approvedHost((c) => (c.abort(), { status: "allowed" }));
    await botChat(p);
    const out = await runTurn(p, { conversationId: "bot", text: "delete it", signal: ac.signal, options: opts() });
    expect(p.invocations).toHaveLength(1);
    const step = toolStep(out)!;
    expect(step).toMatchObject({ status: "stopped", error: expect.stringMatching(/did not say whether it ran, so it may have/) });
    expect(step.error).not.toMatch(/before it ran|someone may still approve/);
    expect(out.botOutcomeUnknown).toBe(true);
    const held = await p.store.get<BotClaim>("conv-lock:bot");
    expect(held).toBeDefined();
    expect(held!.sealed).toBeUndefined();
  });

  it("stopped as the approval arrived, from a host that says it has not run it: not invoked, and known not run", async () => {
    const { p, ac } = approvedHost((c) => (c.abort(), { status: "allowed", execution: "not_run" }));
    await botChat(p);
    const out = await runTurn(p, { conversationId: "bot", text: "delete it", signal: ac.signal, options: opts() });
    expect(p.invocations).toHaveLength(1);
    expect(toolStep(out)).toMatchObject({ status: "stopped", error: expect.stringMatching(/before it ran: the host had not run it, and Mini did not/) });
    expect(out.botOutcomeUnknown).toBeUndefined();
    expect((await p.store.get<BotClaim>("conv-lock:bot"))?.unresolvedRequests).toBeUndefined();
  });
});
