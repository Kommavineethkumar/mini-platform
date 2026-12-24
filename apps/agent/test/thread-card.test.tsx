// @vitest-environment happy-dom
// TRUST-SPEC step 4, the thread: the Agent's request card is the compact form (5.11). It shows the host's What, Where and
// Undo (`detail.card`, read with a GET), offers Review only, and never decides: the only thing it sends the shell is
// `request.review`. A legacy request (no card) shows Review only too, with an Undo that is never better than "Can't be undone".
// A new card never takes focus.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run, Step } from "../src/core/types";
import { heldByMini, REQUEST_NOTE, RequestCard, sameAsTitle } from "../src/ui/AskCard";
import { Controller } from "../src/ui/controller";
import { SECRET_HIDDEN, agentIdOf, fetchThreadCard, threadCardOf } from "../src/ui/threadCard";

/** What card.rs sends for a mail send (TRUST-HOST.md Part 2). */
const hostCard = (over: Record<string, unknown> = {}) => ({
  v: 1, kind: "send", risk: "medium", riskClass: "send_publish", title: "Send an email to accounts@northwind.example",
  who: { kind: "agent", name: "Agent" },
  what: { text: "Send 1 email, 86 words", source: "mini" },
  where: { text: "Mail · accounts@northwind.example", sub: "Outside Halden Studio", source: "mini" },
  cost: { text: "Free", source: "mini" },
  undo: { text: "Can't be undone", sub: "It leaves your computer", state: "no", source: "mini" },
  offers: [{ id: "deny", decision: "deny", label: "Don't allow" }, { id: "once", decision: "allow_once", label: "Allow once", primary: true }],
  flags: [], routedTo: "user", expiresAt: 600_000, ...over,
});
const request = (card: unknown, over: Record<string, unknown> = {}) => ({ id: "req_1", kind: "action", risk: "medium", status: "pending", detail: card === undefined ? { input: {} } : { card }, ...over });

describe("why a chat that may make changes is still asked", () => {
  it("is Mini's own setting or a rule, only for a change inside Mini in such a chat", () => {
    expect(heldByMini({ mode: "full" }, "write_local")).toBe(true);
    expect(heldByMini({ mode: "ask" }, "write_local")).toBe(false);
    for (const risk of ["write_external", "send_publish", "destructive"] as const) expect(heldByMini({ mode: "full" }, risk)).toBe(false);
    expect(heldByMini({ mode: "full", guard: { flagged: true, reasons: [], downgradedFrom: "full", at: 1 } }, "write_local")).toBe(false);
    expect(heldByMini(undefined, "write_local")).toBe(false);
  });
});

describe("reading the host's card for the thread", () => {
  it("keeps the title, risk, What, Where and Undo, and drops the sub lines", () => {
    expect(threadCardOf(request(hostCard()))).toEqual({
      title: "Send an email to accounts@northwind.example", risk: "medium", riskClass: "send_publish", kind: "send",
      what: { text: "Send 1 email, 86 words" }, where: { text: "Mail · accounts@northwind.example" }, undo: { text: "Can't be undone", state: "no" },
    });
  });

  it("keeps a What that names the thing whole, and what would be written, with numbers masked and secrets hidden", () => {
    const named = "Mark a bill as paid: 'Electricity and gas, flat 4'";
    const c = threadCardOf(request(hostCard({ title: named, what: { text: named, source: "mini" }, preview: { kind: "text", text: "Amount: 450\nCard: 4242 4242 4242 4242", more: 3 } })));
    expect(c?.what.text).toBe(named);
    expect(c?.preview).toMatch(/^Amount: 450\nCard: .*4242\n… and 3 more characters$/);
    expect(c?.preview).not.toContain("4242 4242");
    expect(threadCardOf(request(hostCard({ preview: { kind: "text", text: "key sk-abcdefghijklmnop1234" } })))?.preview).toBe(SECRET_HIDDEN);
    expect(threadCardOf(request(hostCard({ preview: { kind: "text", text: " " } })))).not.toHaveProperty("preview");
  });

  it("is none for a legacy request or a card of another shape", () => {
    for (const r of [request(undefined), request({ ...hostCard(), v: 2 }), request({ ...hostCard(), where: { text: "", source: "mini" } }),
      request({ ...hostCard(), undo: { text: "Rewind restores it", state: "maybe", source: "mini" } }), request({ ...hostCard(), risk: "severe" }), null, "x"]) {
      expect(threadCardOf(r)).toBeUndefined();
    }
  });

  it("is pessimistic: an unknown Undo is can't be undone, the request's risk is the floor", () => {
    const unknown = threadCardOf(request(hostCard({ undo: { text: "Rewind restores it", state: "undoable", source: "mini", unknown: true } })));
    expect(unknown?.undo).toEqual({ text: "Can't be undone", state: "no" });
    expect(threadCardOf(request(hostCard({ risk: "low" }), { risk: "high" }))?.risk).toBe("high");
  });

  it("marks a cell the agent stated, and hides what looks like a secret", () => {
    const c = threadCardOf(request(hostCard({ what: { text: "Run a command", source: "agent" }, where: { text: "Post sk-abcdefghijklmnop1234", source: "mini" } })));
    expect(c?.what.text).toBe("Run a command (as the agent says)");
    expect(c?.where.text).toBe(SECRET_HIDDEN);
  });

  it("keeps the card's Agent ID (Labs), says when the agent is outside the fence, and drops a malformed one", () => {
    const SIGNS_IN = "Signs in to tickets with its own agent ID (agent/dev.mini.agent)";
    expect(threadCardOf(request(hostCard({ agentId: { text: SIGNS_IN, server: "tickets", agent: "agent/dev.mini.agent", subject: "wimse://i/agent/dev.mini.agent" } })))?.agentId)
      .toEqual({ text: SIGNS_IN, agent: "agent/dev.mini.agent" });
    expect(threadCardOf(request(hostCard()))).not.toHaveProperty("agentId");
    const OUTSIDE = "Gets no agent ID for tickets in this workspace: it takes agents from workspace Work only";
    expect(agentIdOf({ text: OUTSIDE, server: "tickets", agent: "agent/dev.mini.agent", outside: true })).toEqual({ text: OUTSIDE, agent: "agent/dev.mini.agent", outside: true });
    for (const bad of [undefined, "agent/x", { text: SIGNS_IN, server: "tickets" }, { text: SIGNS_IN, agent: "agent/x" }, { text: 3, server: "tickets", agent: "agent/x" }, { text: "", server: "tickets", agent: "agent/x" }]) {
      expect(agentIdOf(bad)).toBeUndefined();
      expect(threadCardOf(request(hostCard({ agentId: bad })))).not.toHaveProperty("agentId");
    }
    expect(agentIdOf({ text: "Signs in with ghp_abcdefghijklmnopqrstuvwxyz0123", server: "tickets", agent: "agent/x" })?.text).toBe(SECRET_HIDDEN);
  });

  it("only reads: one GET for the request, and none without a request or a host", async () => {
    const host = { request: vi.fn(async () => request(hostCard())) };
    expect((await fetchThreadCard(host, "req 1"))?.what.text).toBe("Send 1 email, 86 words");
    expect(host.request).toHaveBeenCalledWith("GET", "/api/v1/requests/req%201");
    expect(await fetchThreadCard(host, undefined)).toBeUndefined();
    expect(await fetchThreadCard({}, "req_1")).toBeUndefined();
    expect(await fetchThreadCard({ request: async () => { throw new Error("404"); } }, "req_1")).toBeUndefined();
    expect(host.request).toHaveBeenCalledTimes(1);
  });
});

function stub(get: (path: string) => unknown, calls: string[]) {
  const data = new Map<string, unknown>();
  return {
    context: { workspace: "test" }, settings: {},
    on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    request: async (method: string, path: string) => { calls.push(`${method} ${path}`); return get(path); },
    async updateSettings() { return {}; },
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;
const step = (o: Partial<Step> = {}): Step => ({
  id: "s1", kind: "tool", action: "mail.send.v1", title: "Send mail · accounts", status: "waiting", startedAt: 1_000, risk: "send_publish", request: "req_1",
  requestExpiresAt: Date.now() + 8 * 60_000, input: { to: ["accounts@northwind.example"], body: "The over-budget note" }, ...o,
});
const run = (steps: Step[]): Run => ({
  id: "r1", conversationId: "conv_1", title: "Send note", prompt: "Send Northwind the over-budget note", status: "waiting",
  startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui",
});

let root: HTMLElement;
let parentDesc: PropertyDescriptor | undefined;
const controllers: Controller[] = [];
beforeAll(() => { parentDesc = Object.getOwnPropertyDescriptor(window, "parent"); });
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  if (parentDesc) Object.defineProperty(window, "parent", parentDesc);
  vi.restoreAllMocks();
});

async function setup(get: (path: string) => unknown) {
  const calls: string[] = [];
  const c = new Controller(stub(get, calls) as never, init);
  controllers.push(c);
  await c.load();
  const s = step();
  c.set({ runs: { r1: run([s]) } });
  const shell = { postMessage: vi.fn() };
  Object.defineProperty(window, "parent", { value: shell, configurable: true });
  await act(() => render(<RequestCard step={s} c={c} runId="r1" />, root));
  await act(() => new Promise((r) => setTimeout(r, 0)));
  return { c, calls, shell };
}
const card = () => root.querySelector<HTMLElement>(".mini-approval")!;
const cell = (term: string) => [...card().querySelectorAll(".mini-approval-cell")].find((x) => x.querySelector("dt")?.textContent === term);
const value = (term: string) => cell(term)?.querySelector("dd")?.textContent;
const buttons = () => [...card().querySelectorAll<HTMLButtonElement>(".mini-approval-verbs button")].map((b) => b.textContent?.trim());

describe("the request card in the thread (TRUST-SPEC 5.11)", () => {
  it("is the compact form with the host's What, Where and Undo, and Review as its only answer", async () => {
    const { calls } = await setup(() => request(hostCard()));
    expect(card().dataset.variant).toBe("compact");
    expect(card().dataset.card).toBe("host");
    expect(card().querySelector(".mini-approval-title")!.textContent).toBe("Send an email to accounts@northwind.example");
    expect(card().querySelector(".mini-approval-risk")!.textContent).toBe("Sends or publishes");
    expect(card().dataset.risk).toBe("medium");
    expect(value("What")).toBe("Send 1 email, 86 words");
    expect(value("Where")).toBe("Mail · accounts@northwind.example");
    expect(value("Undo")).toContain("Can't be undone");
    expect(cell("Undo")!.getAttribute("data-undo")).toBe("no");
    // Sub lines are dropped in the compact form; Cost is left to the review.
    expect(card().textContent).not.toContain("It leaves your computer");
    expect(cell("Cost")).toBeUndefined();
    expect(buttons()).toEqual(["Review to allow or deny"]);
    // The next step reads as one: it is the card's primary button.
    expect(card().querySelector('[data-action="review"]')?.classList.contains("primary")).toBe(true);
    expect(card().textContent).not.toMatch(/Allow once|Allow for this task|Always for|Don't allow/);
    expect(calls).toEqual(["GET /api/v1/requests/req_1"]);
  });

  it("never decides: Review only asks the shell to open its review", async () => {
    const { shell, calls } = await setup(() => request(hostCard()));
    await act(() => { card().querySelector<HTMLButtonElement>('[data-action="review"]')!.click(); });
    expect(shell.postMessage.mock.calls.map((x) => x[0])).toEqual([{ mini: 1, type: "request.review", requestId: "req_1" }]);
    expect(calls.every((x) => x.startsWith("GET "))).toBe(true);
    expect(calls.some((x) => x.includes("/decide"))).toBe(false);
  });

  it("a legacy request (no card) shows Review only, with what the step says and an Undo never better than no", async () => {
    await setup(() => request(undefined));
    expect(card().dataset.card).toBe("step");
    expect(card().querySelector(".mini-approval-title")!.textContent).toBe("Send mail");
    expect(value("What")).toBe("Send mail · accounts");
    expect(value("Undo")).toContain("Can't be undone");
    expect(buttons()).toEqual(["Review to allow or deny"]);
  });

  it("leaves out a What row that only repeats the title, and says in plain words where else the request is", async () => {
    await setup(() => request(hostCard({ title: "Create a note", kind: "change", risk: "low", riskClass: "write_local", what: { text: "Create a note", source: "mini" } }), { risk: "low" }));
    expect(card().querySelector(".mini-approval-title")?.textContent).toBe("Create a note");
    expect(cell("What")).toBeUndefined();
    expect(value("Where")).toBe("Mail · accounts@northwind.example");
    expect(card().querySelector(".mini-approval-risk")?.textContent).toBe("Changes in Mini");
    expect(card().dataset.risk).toBe("low");
    const note = card().querySelector(".mini-approval-note")?.textContent;
    expect(note).toBe(REQUEST_NOTE);
    expect(note).toBe("This is also in Requests.");
    expect(note).not.toMatch(/island/i);
  });

  it("keeps a What row with words of its own, or a second line the title lacks", () => {
    expect(sameAsTitle("Create a note", "Create a note")).toBe(true);
    expect(sameAsTitle(" create a  note ", "Create a note")).toBe(true);
    expect(sameAsTitle({ text: "Create a note" }, "Create a note")).toBe(true);
    expect(sameAsTitle({ text: "Create a note", sub: "“call the plumber”" }, "Create a note")).toBe(false);
    expect(sameAsTitle("Send 1 email, 86 words", "Send an email")).toBe(false);
    expect(sameAsTitle(undefined, "Create a note")).toBe(false);
  });

  it("shows the Agent ID quietly above its note, read-only, and still offers Review only (Labs)", async () => {
    const SIGNS_IN = "Signs in to tickets with its own agent ID (agent/dev.mini.agent)";
    await setup(() => request(hostCard()));
    expect(card().querySelector(".req-agent-id")).toBeNull();
    const before = buttons();
    await act(() => render(null, root));
    const { calls } = await setup(() => request(hostCard({ agentId: { text: SIGNS_IN, server: "tickets", agent: "agent/dev.mini.agent" } })));
    const line = card().querySelector(".req-agent-id");
    expect(line?.textContent).toBe(`Agent ID: ${SIGNS_IN}`);
    expect(line?.closest(".mini-approval-note")).not.toBeNull();
    expect(line?.getAttribute("title")).toBe("agent/dev.mini.agent");
    expect(line?.hasAttribute("data-outside")).toBe(false);
    expect(buttons()).toEqual(before);
    expect(buttons()).toEqual(["Review to allow or deny"]);
    expect(calls.every((x) => x.startsWith("GET "))).toBe(true);
  });

  it("marks an agent outside the workspace fence, and shows no line for a malformed Agent ID (Labs)", async () => {
    await setup(() => request(hostCard({ agentId: { text: "Gets no agent ID for tickets in this workspace: it takes agents from workspace Work only", server: "tickets", agent: "agent/dev.mini.agent", outside: true } })));
    expect(card().querySelector(".req-agent-id")?.hasAttribute("data-outside")).toBe(true);
    await act(() => render(null, root));
    await setup(() => request(hostCard({ agentId: { text: "Signs in", server: 4, agent: "agent/x" } })));
    expect(card().dataset.card).toBe("host");
    expect(card().querySelector(".req-agent-id")).toBeNull();
    expect(buttons()).toEqual(["Review to allow or deny"]);
  });

  it("does not take focus when it appears", async () => {
    const before = document.activeElement;
    await setup(() => request(hostCard()));
    expect(document.activeElement).toBe(before);
    expect(card().contains(document.activeElement)).toBe(false);
  });
});
