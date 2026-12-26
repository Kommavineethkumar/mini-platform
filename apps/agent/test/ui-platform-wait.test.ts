import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { runTurn } from "../src/core/loop";
import { AgentStore, type BotClaim } from "../src/core/store";
import type { AgentPlatform } from "../src/core/types";
import { createUiPlatform } from "../src/platform/ui";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

/**
 * The view platform's request wait (`GET /requests/{id}/wait`). The host answers 404 both for a request that does not
 * exist and for one this caller may not see, so a 404 proves neither denial nor expiry: someone may still approve the
 * request and the host run its action. Only a body that says `denied` or `expired` settles it.
 */

type Reply = { status: number; body?: unknown } | Error;

/** A fetch that answers the given replies in order (the last one repeats) and records each URL. */
function scriptedFetch(replies: Reply[], onCall?: (n: number) => void) {
  const urls: string[] = [];
  const fn = vi.fn(async (url: string | URL) => {
    urls.push(String(url));
    const n = urls.length;
    onCall?.(n);
    const r = replies[Math.min(n - 1, replies.length - 1)];
    if (r instanceof Error) throw r;
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
  });
  return { fn, urls };
}

function uiPlatform(cap: (cap: string, op: string, args: unknown) => Promise<unknown> = async () => ({})) {
  const mini = { context: { workspace: "local:ws_1" }, cap } as unknown as Mini;
  return createUiPlatform({ mini, token: "tok", hostUrl: "http://host/", onEvent: () => {}, onBudget: async () => "stop" });
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.useRealTimers();
});

describe("UI platform waitRequest: a missing or inaccessible request is not an expiry", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));

  /** Run one wait to completion, letting its retry back-off elapse. */
  async function settle<T>(p: Promise<T>): Promise<T> {
    await vi.advanceTimersByTimeAsync(2_000);
    return p;
  }

  it("reports a 404 as still pending (with a note), never expired or denied", async () => {
    const f = scriptedFetch([{ status: 404, body: { error: { code: "not_found", message: "No such request." } } }]);
    globalThis.fetch = f.fn as never;
    const w = await settle(uiPlatform().waitRequest("req 1"));
    expect(w.status).toBe("pending");
    expect(w.note).toMatch(/may still be approved/);
    expect(f.urls[0]).toBe("http://host/api/v1/requests/req%201/wait?timeoutMs=25000");
  });

  it("asks and runs with the token the view holds now, not the one its chat was opened with", async () => {
    const direct = vi.fn();
    globalThis.fetch = direct as never;
    const hostFetch = vi.fn(async (path: string, _init?: RequestInit) => new Response(JSON.stringify(path.includes("/wait") ? { request: { status: "allowed" } } : { status: "ok", output: 1 })));
    const mini = { context: { workspace: "local:ws_1" }, cap: async () => ({}), hostFetch } as unknown as Mini;
    const platform = createUiPlatform({ mini, token: "tok_of_yesterday", hostUrl: "http://host/", onEvent: () => {}, onBudget: async () => "stop" });
    expect((await platform.waitRequest("req_1")).status).toBe("allowed");
    expect(await platform.invoke("x.y.v1", {}, { id: "t" } as never, undefined, { project: "prj_1" } as never)).toMatchObject({ status: "ok" });
    expect(hostFetch.mock.calls.map(([path]) => path)).toEqual(["/api/v1/requests/req_1/wait?timeoutMs=25000", "/api/v1/actions/invoke"]);
    expect(JSON.stringify(hostFetch.mock.calls)).not.toContain("tok_of_yesterday");
    expect(direct).not.toHaveBeenCalled();
  });

  it("backs off before answering a 404, so a caller polling in a loop does not spin", async () => {
    globalThis.fetch = scriptedFetch([{ status: 404 }]).fn as never;
    let settled = false;
    const p = uiPlatform().waitRequest("req_1").then((w) => {
      settled = true;
      return w;
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(600);
    expect(settled).toBe(true);
    expect((await p).status).toBe("pending");
  });

  it("a stop cuts the back-off short and the request still reads pending", async () => {
    const ac = new AbortController();
    globalThis.fetch = scriptedFetch([{ status: 404 }], () => ac.abort()).fn as never;
    const w = await uiPlatform().waitRequest("req_1", ac.signal); // no timers advanced: resolves only because the stop ends the back-off
    expect(w.status).toBe("pending");
  });

  it("does not start an HTTP wait after the stop signal has already fired", async () => {
    const abort = new AbortController();
    abort.abort();
    const f = scriptedFetch([{ status: 404 }]);
    globalThis.fetch = f.fn as never;
    await expect(uiPlatform().waitRequest("req_1", abort.signal)).resolves.toEqual({ status: "pending" });
    expect(f.urls).toEqual([]);
  });

  it.each([403, 500, 502])("reports HTTP %i as still pending", async (status) => {
    globalThis.fetch = scriptedFetch([{ status }]).fn as never;
    expect((await settle(uiPlatform().waitRequest("req_1"))).status).toBe("pending");
  });

  it("reports a network failure as still pending", async () => {
    globalThis.fetch = scriptedFetch([new TypeError("fetch failed")]).fn as never;
    expect((await settle(uiPlatform().waitRequest("req_1"))).status).toBe("pending");
  });

  it.each([
    ["missing", {}],
    ["unknown", { status: "gone" }],
    ["non-string", { status: 7 }],
  ])("reports a %s status in a 200 body as still pending", async (_label, request) => {
    globalThis.fetch = scriptedFetch([{ status: 200, body: { request } }]).fn as never;
    expect((await uiPlatform().waitRequest("req_1")).status).toBe("pending");
  });

  it("settles only on a status the host states: expired, denied, allowed with its result", async () => {
    const result = { status: "ok", invocation: "inv_1", output: { id: "n_1" } };
    globalThis.fetch = scriptedFetch([
      { status: 200, body: { request: { status: "expired" } } },
      { status: 200, body: { request: { status: "denied", decision: "deny" } } },
      { status: 200, body: { request: { status: "allowed" }, result } },
    ]).fn as never;
    const p = uiPlatform();
    expect(await p.waitRequest("req_1")).toMatchObject({ status: "expired" });
    expect(await p.waitRequest("req_1")).toMatchObject({ status: "denied", decision: "deny" });
    expect(await p.waitRequest("req_1")).toMatchObject({ status: "allowed", result });
  });

  it("an approval without a result is declared not run (this view invokes with waitMs 0), one with its result is not", async () => {
    const result = { status: "ok", invocation: "inv_1", output: {} };
    globalThis.fetch = scriptedFetch([
      { status: 200, body: { request: { status: "allowed", decision: "allow_once" } } },
      { status: 200, body: { request: { status: "allowed" }, result } },
      { status: 200, body: { request: { status: "denied" } } },
    ]).fn as never;
    const p = uiPlatform();
    expect(await p.waitRequest("req_1")).toEqual({ status: "allowed", decision: "allow_once", answer: undefined, result: undefined, execution: "not_run" });
    expect((await p.waitRequest("req_1")).execution).toBeUndefined();
    expect((await p.waitRequest("req_1")).execution).toBeUndefined();
  });

  it("names who decided from the request record's decidedBy: the person, an organisation admin, or nobody it can tell", async () => {
    const result = { status: "ok", invocation: "inv_1", output: {} };
    globalThis.fetch = scriptedFetch([
      { status: 200, body: { request: { status: "allowed", decidedBy: "user" }, result } },
      { status: 200, body: { request: { status: "denied", decidedBy: "org:acme" } } },
      { status: 200, body: { request: { status: "allowed" }, result } },
      { status: 200, body: { request: { status: "allowed", decidedBy: "someone" }, result } },
      { status: 200, body: { request: { status: "allowed", decidedBy: "org:" }, result } },
      { status: 200, body: { request: { status: "expired", decidedBy: "user" } } },
    ]).fn as never;
    const p = uiPlatform();
    expect((await p.waitRequest("req_1")).decidedBy).toBe("person");
    expect((await p.waitRequest("req_1")).decidedBy).toBe("admin");
    for (let i = 0; i < 4; i++) expect(await p.waitRequest("req_1")).not.toHaveProperty("decidedBy");
  });

  it("a question keeps waiting through 404s and ends only when the host confirms the expiry", async () => {
    const f = scriptedFetch([{ status: 404 }, { status: 404 }, { status: 200, body: { request: { status: "expired" } } }]);
    globalThis.fetch = f.fn as never;
    const asked: string[] = [];
    const p = uiPlatform(async (cap, op) => (cap === "actions.invoke" && op === "ask" ? { request: "req_q" } : {}));
    const out = p.ask!("run_1", { prompt: "Which one?" }, (id) => asked.push(id));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await out).toEqual({ status: "expired" });
    expect(asked).toEqual(["req_q"]);
    expect(f.urls).toHaveLength(3);
  });

  it("a question keeps waiting through a 404 and takes the answer that follows", async () => {
    globalThis.fetch = scriptedFetch([{ status: 404 }, { status: 200, body: { request: { status: "allowed", answer: { choiceId: "b" } } } }]).fn as never;
    const p = uiPlatform(async () => ({ request: "req_q" }));
    const out = p.ask!("run_1", { prompt: "Which one?", choices: [{ id: "a", label: "A" }, { id: "b", label: "B" }] }, () => {});
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await out).toMatchObject({ status: "answered", choiceId: "b" });
  });
});

describe("a pending side-effect approval whose wait 404s", () => {
  /**
   * A bot run whose destructive action needs approval, waiting through the real UI platform's `waitRequest`. The person
   * stops the run as the first wait comes back 404. Before the fix, the 404 read as `expired`, so the run recorded the
   * action as refused by expiry and sealed the claim, although the request might still be approved and run on the host.
   */
  async function stoppedOn404(o: { cancel?: AgentPlatform["cancelRequest"] } = {}) {
    const p = new FakePlatform({
      actions: [action("notes.delete.v1", "destructive")],
      script: [[tool("x", "notes__delete__v1", {}), done("tool_use")], [text("never reached"), done()]],
    });
    p.invokeImpl = async () => ({ status: "pending", invocation: "i", request: "req_1", expiresAt: 9e12 });
    const ac = new AbortController();
    const f = scriptedFetch([{ status: 404, body: { error: { code: "not_found" } } }], () => ac.abort());
    globalThis.fetch = f.fn as never;
    const ui = uiPlatform();
    p.waitRequest = (id: string, signal?: AbortSignal) => ui.waitRequest(id, signal);
    if (o.cancel) (p as AgentPlatform).cancelRequest = o.cancel;
    await new AgentStore(p.store).saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });
    const out = await runTurn(p, { conversationId: "bot", text: "delete it", signal: ac.signal, options: opts() });
    return { p, out, f };
  }

  it("is never recorded as expired or denied: the step is stopped and the outcome left unknown", async () => {
    const { out, f } = await stoppedOn404();
    expect(f.urls).toHaveLength(1);
    const step = out.run.steps.find((s) => s.kind === "tool");
    expect(step).toMatchObject({ status: "stopped", error: expect.stringMatching(/may still approve it/) });
    expect(step?.status).not.toBe("denied");
    expect(JSON.stringify(out.run.steps)).not.toMatch(/request_expired|request_denied/);
    expect(out.botOutcomeUnknown).toBe(true);
    expect(out.botAcknowledged).toBe(false);
  });

  it("keeps the bot claim held and unsealed, naming the unresolved request, so nothing retries the action on its own", async () => {
    const { p, out } = await stoppedOn404();
    const held = await p.store.get<BotClaim>("conv-lock:bot");
    expect(held).toMatchObject({ id: out.run.id, unresolvedRequests: ["req_1"] });
    expect(held!.sealed).toBeUndefined();
    await expect(runTurn(p, { conversationId: "bot", text: "retry", options: { ...opts(), origin: "worker", triggerSource: "heartbeat" } })).rejects.toMatchObject({ code: "conflict" });
    expect(p.invocations).toHaveLength(1);
  });

  it("settles cleanly once the host confirms the request withdrawn", async () => {
    const cancel = vi.fn(async () => ({ status: "cancelled" as const }));
    const { p, out } = await stoppedOn404({ cancel });
    expect(cancel).toHaveBeenCalledWith("req_1");
    expect(out.botOutcomeUnknown).toBeUndefined();
    const held = await p.store.get<BotClaim>("conv-lock:bot");
    expect(held).toMatchObject({ sealed: { reason: "run_unfinished" } });
    expect(held!.unresolvedRequests).toBeUndefined();
  });
});

it("preserves the host's typed local-folder reason for scoped hook reads", async () => {
  const error = { code: "forbidden", message: "no folder is available",
    detail: { detail: { reason: "no_workspace_folder", unboundWorkspace: "account/workspace" } } };
  const f = scriptedFetch([{ status: 403, body: { error } }]);
  globalThis.fetch = f.fn as never;
  await expect(uiPlatform().invoke("editor.read.v1", { path: ".mini/hooks.json" }, "fixture", "full",
    { workspace: "account/workspace", project: "project" })).rejects.toMatchObject(error);
  expect(f.urls).toEqual(["http://host/api/v1/actions/invoke"]);
});

it("invalidates the hook approval when the active context changes, not on an identical refresh", () => {
  const context = { account: "fixture", org: "team", workspace: "fixture/work", project: "a" };
  let notify!: () => void;
  const off = vi.fn();
  const mini = { context, on: (event: string, cb: () => void) => { expect(event).toBe("context"); notify = cb; return off; } } as unknown as Mini;
  const platform = createUiPlatform({ mini, token: "tok", hostUrl: "http://host/", onEvent: () => {}, onBudget: async () => "stop" });
  const changed = vi.fn();
  const stop = platform.watchHookContext?.(changed);
  notify();
  expect(changed).not.toHaveBeenCalled();
  context.project = "b";
  notify();
  expect(changed).toHaveBeenCalledOnce();
  stop?.();
  expect(off).toHaveBeenCalledOnce();
});
