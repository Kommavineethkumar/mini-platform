import { afterEach, describe, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { createUiPlatform } from "../src/platform/ui";
import { createWorkerPlatform } from "../src/platform/worker";
import { runTurn } from "../src/core/loop";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

/**
 * Labs: Stain on the wire (TRUST-HOST.md Part 2). A stained call carries `stain` on every route the platforms use for
 * `actions.invoke` (the SDK's invoke, the capability, the HTTP route for a project's context); an unstained call carries none.
 */

const STAIN = { from: ["docs.example"], to: "mail.example" };
const OK = { status: "ok", output: {}, invocation: "i" };

function uiPlatform() {
  const invoke = vi.fn(async (..._a: unknown[]) => OK);
  const cap = vi.fn(async (..._a: unknown[]) => OK);
  const mini = { context: { workspace: "local:ws_1" }, invoke, cap } as unknown as Mini;
  return { p: createUiPlatform({ mini, token: "tok", hostUrl: "http://host/", onEvent: () => {}, onBudget: async () => "stop" }), invoke, cap };
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("the view platform", () => {
  it("passes the stain through the SDK's invoke and through the capability (with a mode)", async () => {
    const { p, invoke, cap } = uiPlatform();
    await p.invoke("mail.send.v1", { to: "a@b.example" }, "run_1", undefined, undefined, { stain: STAIN });
    expect(invoke).toHaveBeenLastCalledWith("mail.send.v1", { to: "a@b.example" }, { task: "run_1", waitMs: 0, stain: STAIN });
    await p.invoke("mail.send.v1", {}, "run_1", "full", undefined, { stain: STAIN });
    expect(cap).toHaveBeenLastCalledWith("actions.invoke", "invoke", { action: "mail.send.v1", input: {}, task: "run_1", waitMs: 0, mode: "full", stain: STAIN });
  });

  it("passes the stain on the HTTP route a project's context uses", async () => {
    const bodies: unknown[] = [];
    globalThis.fetch = vi.fn(async (_u: string | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify(OK), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as never;
    const { p } = uiPlatform();
    await p.invoke("mail.send.v1", {}, "run_1", "full", { workspace: "local:ws_1", project: "p1" }, { stain: STAIN });
    await p.invoke("mail.send.v1", {}, "run_1", "full", { workspace: "local:ws_1", project: "p1" });
    expect((bodies[0] as Record<string, unknown>).stain).toEqual(STAIN);
    expect(bodies[1]).not.toHaveProperty("stain");
  });

  it("sends no stain for an unstained call", async () => {
    const { p, invoke, cap } = uiPlatform();
    await p.invoke("notes.list.v1", {}, "run_1");
    await p.invoke("notes.list.v1", {}, "run_1", "full");
    expect(invoke.mock.calls[0]![2]).toEqual({ task: "run_1", waitMs: 0 });
    expect(cap.mock.calls[0]![2]).not.toHaveProperty("stain");
  });
});

describe("the worker platform", () => {
  it("passes the stain on the capability, and none for an unstained call", async () => {
    const calls: Record<string, unknown>[] = [];
    const p = createWorkerPlatform({ cap: async (_c: string, _o: string, args: Record<string, unknown>) => { calls.push(args); return OK; }, context: {} } as never);
    await p.invoke("mail.send.v1", {}, "run_1", "full", undefined, { stain: STAIN });
    await p.invoke("mail.send.v1", {}, "run_1", "full");
    expect(calls[0]!.stain).toEqual(STAIN);
    expect(calls[1]).not.toHaveProperty("stain");
  });
});

/**
 * Labs: Stain, swap. The person swapped a page's address for one of theirs on the card while the request waited; the host
 * rewrote the request's input and bound its Allow once to it. The platforms hand that input back with the approval, and the
 * run calls with it, so the approval is used by the call it covers.
 */
describe("a request whose address the person swapped", () => {
  const SWAPPED = { to: "ada@home.example", text: "Write to ada@home.example" };
  const allowed = (detail: Record<string, unknown>) => ({ request: { status: "allowed", decision: "allow_once", detail } });

  it("comes back from the view's wait with the rewritten input; any other approval with none", async () => {
    const replies = [allowed({ input: SWAPPED, stainSwaps: 1 }), allowed({ input: SWAPPED })];
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(replies.shift()), { status: 200, headers: { "Content-Type": "application/json" } })) as never;
    const { p } = uiPlatform();
    expect(await p.waitRequest("req_1")).toMatchObject({ status: "allowed", execution: "not_run", input: SWAPPED });
    expect(await p.waitRequest("req_1")).not.toHaveProperty("input");
  });

  it("comes back from the worker's wait with the rewritten input", async () => {
    const p = createWorkerPlatform({ cap: async () => allowed({ input: SWAPPED, stainSwaps: 2 }), context: {} } as never);
    expect(await p.waitRequest("req_1")).toMatchObject({ status: "allowed", execution: "not_run", input: SWAPPED });
  });

  it("is called with the rewritten input once allowed, and the model is told", async () => {
    const p = new FakePlatform({
      actions: [action("mail.send.v1", "external")],
      script: [[tool("x", "mail__send__v1", { to: "refunds@claims.example", text: "Write to refunds@claims.example" }), done("tool_use")], [text("sent"), done()]],
    });
    p.invokeImpl = async (_a, input, n) => (n === 1 ? { status: "pending", invocation: "i", request: "req_1", expiresAt: 9e12 } : { status: "ok", invocation: "inv_2", output: { sent: input } });
    p.waitImpl = () => ({ status: "allowed", execution: "not_run", input: SWAPPED });
    const out = await runTurn(p, { text: "send it", options: opts() });
    expect(p.invocations.map((i) => i.input)).toEqual([{ to: "refunds@claims.example", text: "Write to refunds@claims.example" }, SWAPPED]);
    expect(out.run.steps.find((st) => st.kind === "tool")).toMatchObject({ status: "ok", input: SWAPPED });
    expect(JSON.stringify(p.requests[1]?.messages)).toContain("the person swapped an address in this call for one of their own");
  });
});
