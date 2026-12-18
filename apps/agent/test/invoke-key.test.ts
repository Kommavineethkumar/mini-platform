import { afterEach, describe, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { invokeKey, receiptReason, replayOutcome, retryKey } from "../src/core/invoke-key";
import { runTurn } from "../src/core/loop";
import type { InvokeResponse } from "../src/core/types";
import { createUiPlatform } from "../src/platform/ui";
import { createWorkerPlatform } from "../src/platform/worker";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const denied = (detail?: unknown, code = "conflict"): InvokeResponse => ({ status: "denied", invocation: "inv_1", error: { code, message: "No.", ...(detail === undefined ? {} : { detail }) } } as InvokeResponse);

describe("invokeKey", () => {
  it("names the run, the turn and the call", () => {
    expect(invokeKey("run_1", 3, "toolu_9")).toBe("run_1:3:toolu_9");
  });

  it("tells apart a tool-use id a provider repeats in another turn or run", () => {
    expect(invokeKey("run_1", 3, "call_0")).not.toBe(invokeKey("run_1", 5, "call_0"));
    expect(invokeKey("run_1", 3, "call_0")).not.toBe(invokeKey("run_2", 3, "call_0"));
  });

  it("gives no key the host would refuse", () => {
    expect(invokeKey("run_1", 3, "x".repeat(192))).toHaveLength(200);
    expect(invokeKey("run_1", 3, "x".repeat(193))).toBeUndefined();
    // The host counts bytes.
    expect(invokeKey("run_1", 3, "é".repeat(100))).toBeUndefined();
    expect(invokeKey("run_1", 3, "é".repeat(96))).toBeDefined();
    for (const id of ["a\nb", "a\u0000b", "a\u007fb", "a\u0085b"]) expect(invokeKey("run_1", 3, id)).toBeUndefined();
    expect(invokeKey("", 3, "call_0")).toBeUndefined();
    expect(invokeKey("run_1", 3, "")).toBeUndefined();
  });
});

describe("replayOutcome", () => {
  it("turns a call that already ran and finished into a plain result", () => {
    expect(replayOutcome(denied({ reason: "already_ran", outcome: "ok" }))).toEqual({
      content: "This action already ran once and finished. It was not run again; do not repeat it.",
      isError: false,
    });
  });

  it("turns a call that already ran and failed into an error result", () => {
    const failed = replayOutcome(denied({ reason: "already_ran", outcome: "error", errorCode: "upstream_error" }));
    expect(failed?.isError).toBe(true);
    expect(failed?.content).toContain("already ran once and failed (upstream_error)");
    expect(failed?.content).toContain("not run again");
    expect(replayOutcome(denied({ reason: "already_ran", outcome: "error" }))?.content).toContain("already ran once and failed.");
    // An outcome this build does not know is never reported as a success.
    expect(replayOutcome(denied({ reason: "already_ran" }))?.isError).toBe(true);
  });

  it("says in words why a call that failed because nobody answered did not happen, and what to do next", () => {
    const expired = replayOutcome(denied({ reason: "already_ran", outcome: "error", errorCode: "request_expired" }));
    expect(expired?.reason).toBe("Nobody answered the app's question in time. Ask them to answer it in the app (Browser: Allow for this task), then try again.");
    expect(expired?.content).toContain("already ran once and failed (request_expired)");
    expect(expired?.content).toContain(expired?.reason ?? "?");
    expect(replayOutcome(denied({ reason: "already_ran", outcome: "error", errorCode: "request_denied" }))?.reason).toMatch(/said no/);
    expect(replayOutcome(denied({ reason: "already_ran", outcome: "error", errorCode: "timeout" }))?.reason).toMatch(/did not answer in time.*open/);
    // A code with no words of its own, and a success, carry no separate reason.
    expect(replayOutcome(denied({ reason: "already_ran", outcome: "error", errorCode: "upstream_error" }))?.reason).toBeUndefined();
    expect(replayOutcome(denied({ reason: "already_ran", outcome: "ok" }))).not.toHaveProperty("reason");
  });

  it("leaves every other answer as the denial it is", () => {
    for (const reason of ["in_progress", "outcome_unknown"]) expect(replayOutcome(denied({ reason }))).toBeUndefined();
    expect(replayOutcome(denied())).toBeUndefined();
    expect(replayOutcome(denied("already_ran"))).toBeUndefined();
    expect(replayOutcome(denied([{ reason: "already_ran" }]))).toBeUndefined();
    expect(replayOutcome(denied(null, "request_denied"))).toBeUndefined();
    expect(replayOutcome({ status: "ok", output: { reason: "already_ran" }, invocation: "inv_1" })).toBeUndefined();
    expect(replayOutcome({ status: "pending", request: "req_1", expiresAt: 1, invocation: "inv_1" })).toBeUndefined();
  });

  it("never repeats the host's \"nothing was run\" for a key that was used from another place", () => {
    const reused = replayOutcome(denied({ reason: "idempotency_key_reused" }));
    expect(reused?.isError).toBe(true);
    expect(reused?.content).toContain("was not run again");
    expect(reused?.content).toContain("may have run");
  });
});

describe("retryKey", () => {
  it("gives a key no earlier attempt of the call was sent with", () => {
    expect(retryKey("run_1:3:toolu_9")).toBe("run_1:3:toolu_9:retry1");
    expect(retryKey("run_1:3:toolu_9:retry1")).toBe("run_1:3:toolu_9:retry2");
    expect(retryKey("run_1:3:toolu_9:retry9")).toBe("run_1:3:toolu_9:retry10");
  });

  it("gives none rather than one the host would refuse", () => {
    expect(retryKey("k".repeat(193))).toBe(`${"k".repeat(193)}:retry1`);
    expect(retryKey("k".repeat(194))).toBeUndefined();
  });
});

describe("receiptReason", () => {
  it("reads the host's reason off a denial only", () => {
    expect(receiptReason(denied({ reason: "outcome_unknown" }))).toBe("outcome_unknown");
    expect(receiptReason(denied({ reason: 7 }))).toBeUndefined();
    expect(receiptReason(denied())).toBeUndefined();
    expect(receiptReason({ status: "ok", output: { reason: "outcome_unknown" }, invocation: "inv_1" })).toBeUndefined();
  });
});

describe("the key on a run's calls", () => {
  it("goes with each call that changes something, and with no read", async () => {
    const p = new FakePlatform({
      actions: [action("notes.list.v1", "none"), action("mail.send.v1", "external")],
      script: [
        [tool("a", "notes__list__v1", {}), tool("b", "mail__send__v1", { to: "a@b.example" }), done("tool_use")],
        [tool("b", "mail__send__v1", { to: "c@d.example" }), done("tool_use")],
        [text("sent"), done()],
      ],
    });
    const out = await runTurn(p, { text: "send it", options: opts() });
    const sent = p.invocations.map((call, k) => [call.action, p.extras[k]?.idempotencyKey] as const);
    expect(sent[0]).toEqual(["notes.list.v1", undefined]);
    const keys = sent.filter(([name]) => name === "mail.send.v1").map(([, key]) => key);
    expect(keys).toHaveLength(2);
    for (const key of keys) expect(key).toMatch(new RegExp(`^${out.run.id}:\\d+:b$`));
    // The model's id for the call came back in a later turn: that is another call, with another key.
    expect(keys[0]).not.toBe(keys[1]);
  });

  it("is the same on the invoke that follows an approval", async () => {
    const p = new FakePlatform({
      actions: [action("mail.send.v1", "external")],
      script: [[tool("x", "mail__send__v1", { to: "a@b.example" }), done("tool_use")], [text("sent"), done()]],
    });
    p.invokeImpl = async (_a, _input, n) => (n === 1 ? { status: "pending", invocation: "i", request: "req_1", expiresAt: 9e12 } : { status: "ok", invocation: "inv_2", output: {} });
    await runTurn(p, { text: "send it", options: opts() });
    expect(p.extras).toHaveLength(2);
    expect(p.extras[0]?.idempotencyKey).toBeTruthy();
    expect(p.extras[1]).toEqual(p.extras[0]);
  });

  it("stays a new key for a repeated tool-use id after the history was summarized mid-run", async () => {
    // Summarizing drops the messages before the run's own, so a later turn's message can sit where an earlier turn's
    // did. A provider that repeats its ids must still get a key per call: the second send is another call.
    const p = new FakePlatform({
      actions: [action("mail.send.v1", "external")],
      script: [
        [text("Sure."), done("end_turn", 20, 5)], // an earlier chat: two messages ahead of the run
        [tool("call_0", "mail__send__v1", { to: "a@b.example" }), done("tool_use", 30, 5)],
        [text("- earlier: a greeting"), done("end_turn", 50, 10)], // the summary
        [tool("call_0", "mail__send__v1", { to: "c@d.example" }), done("tool_use", 30, 5)],
        [text("sent twice"), done("end_turn", 30, 5)],
      ],
    });
    p.invokeImpl = async (_a, _input, n) => ({ status: "ok", invocation: `inv_${n}`, output: n === 1 ? { log: "x".repeat(30000) } : {} });
    const first = await runTurn(p, { text: "Hello", options: opts({ contextWindow: 8000 }) });
    const out = await runTurn(p, { text: "Send it to both", conversationId: first.conversation.id, options: opts({ contextWindow: 8000 }) });
    expect(out.run.steps.filter((s) => s.action === "compact")).toHaveLength(1);
    const keys = p.extras.map((extra) => extra?.idempotencyKey);
    expect(keys).toHaveLength(2);
    for (const key of keys) expect(key).toMatch(new RegExp(`^${out.run.id}:\\d+:call_0$`));
    expect(keys[0]).not.toBe(keys[1]);
  });
});

describe("the key on the wire", () => {
  const OK = { status: "ok", output: {}, invocation: "i" };
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  const uiPlatform = () => {
    const invoke = vi.fn(async (..._a: unknown[]) => OK);
    const cap = vi.fn(async (..._a: unknown[]) => OK);
    const mini = { context: { workspace: "local:ws_1" }, invoke, cap } as unknown as Mini;
    return { p: createUiPlatform({ mini, token: "tok", hostUrl: "http://host/", onEvent: () => {}, onBudget: async () => "stop" }), invoke, cap };
  };

  it("takes the view's capability route, with or without a mode, because the SDK's invoke cannot carry it", async () => {
    const { p, invoke, cap } = uiPlatform();
    await p.invoke("mail.send.v1", {}, "run_1", undefined, undefined, { idempotencyKey: "run_1:2:x" });
    expect(cap).toHaveBeenLastCalledWith("actions.invoke", "invoke", { action: "mail.send.v1", input: {}, task: "run_1", waitMs: 0, idempotencyKey: "run_1:2:x" });
    await p.invoke("mail.send.v1", {}, "run_1", "ask", undefined, { idempotencyKey: "run_1:2:x", stain: { from: ["docs.example"], to: "mail.example" } });
    expect(cap).toHaveBeenLastCalledWith("actions.invoke", "invoke", { action: "mail.send.v1", input: {}, task: "run_1", waitMs: 0, mode: "ask", stain: { from: ["docs.example"], to: "mail.example" }, idempotencyKey: "run_1:2:x" });
    expect(invoke).not.toHaveBeenCalled();
    // Without a key or a mode the call still goes through the SDK.
    await p.invoke("notes.list.v1", {}, "run_1");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(cap).toHaveBeenCalledTimes(2);
  });

  it("goes on the HTTP route a project's context uses", async () => {
    const bodies: Record<string, unknown>[] = [];
    globalThis.fetch = vi.fn(async (_u: string | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify(OK), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as never;
    const { p } = uiPlatform();
    await p.invoke("mail.send.v1", {}, "run_1", "full", { workspace: "local:ws_1", project: "p1" }, { idempotencyKey: "run_1:2:x" });
    await p.invoke("mail.send.v1", {}, "run_1", "full", { workspace: "local:ws_1", project: "p1" });
    expect(bodies[0]?.idempotencyKey).toBe("run_1:2:x");
    expect(bodies[1]).not.toHaveProperty("idempotencyKey");
  });

  it("goes on the worker's capability call", async () => {
    const calls: Record<string, unknown>[] = [];
    const p = createWorkerPlatform({ cap: async (_c: string, _o: string, args: Record<string, unknown>) => { calls.push(args); return OK; }, context: {} } as never);
    await p.invoke("mail.send.v1", {}, "run_1", "full", undefined, { idempotencyKey: "run_1:2:x" });
    await p.invoke("mail.send.v1", {}, "run_1", "full");
    expect(calls[0]?.idempotencyKey).toBe("run_1:2:x");
    expect(calls[1]).not.toHaveProperty("idempotencyKey");
  });
});
