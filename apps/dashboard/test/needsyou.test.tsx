// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Store } from "../src/store";
import { StoreCtx } from "../src/ui/ctx";
import { BuiltinView } from "../src/ui/builtins";
import { App } from "../src/ui/App";
import type { HostApi } from "../src/client";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const request = { id: "r1", kind: "action", summary: "Send the report", risk: "low" as const, createdAt: Date.now() };
function host(over: Partial<HostApi> = {}): HostApi {
  return {
    async widgets() { return { decls: [], source: "widgets" }; }, async actions() { return []; },
    async invokeRead() { return {}; }, async invokePerson() { return {}; }, async activity() { return []; },
    async requests() { return { ok: true, requests: [request] }; },
    async summary() { return { count: 0, apps: [], sessions: null, source: "actions" }; },
    appIconUrl: () => "", openView: vi.fn(), async askAgent() { return "intent"; }, toast: vi.fn(), ...over,
  };
}
const kv = { async get() { return null; }, async set() {} };
const buttons = () => [...root.querySelectorAll("button")].map((b) => b.textContent?.trim());

function draw(store: Store, requests: unknown[] = [request]) {
  render(<StoreCtx.Provider value={store}><BuiltinView inst={{ id: "n", ref: { t: "builtin", id: "needs-you" }, size: "l" }} id="needs-you" state={{ status: "ok", data: { ok: true, requests } }} /></StoreCtx.Provider>, root);
}

describe("Needs you follows the inline approvals choice", () => {
  it("Allow once and Don't allow by default at low risk", async () => {
    const s = new Store({ host: host(), kv }); await s.load();
    draw(s);
    expect(buttons()).toEqual(expect.arrayContaining(["Don't allow", "Allow once"]));
    expect(buttons()).not.toContain("Review");
    s.dispose();
  });

  it("the org turns them off: one Review button that opens Requests on that request, and a sentence that says who decided", async () => {
    const h = host({ policy: async () => ({ org: "o", policy: { dashboard: { inlineApprovals: "off" } } }) });
    const s = new Store({ host: h, kv, settings: { inlineApprovals: true } }); await s.load();
    draw(s);
    expect(buttons()).toContain("Review");
    expect(buttons()).not.toContain("Allow once");
    expect(root.textContent).toContain("Your organization asks you to decide requests in Requests");
    [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Review")!.click();
    expect(h.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "core", view: "requests", params: { request: "r1", decision: undefined } }));
    s.dispose();
  });

  it("the person turns them off for themselves", async () => {
    const s = new Store({ host: host(), kv, settings: { inlineApprovals: false } }); await s.load();
    draw(s);
    expect(buttons()).toContain("Review");
    expect(root.textContent).toContain("You chose to decide requests in Requests");
    s.dispose();
  });
});

describe("Needs you shows a title only, so no yes at medium or high risk (TRUST-SPEC.md 5.11)", () => {
  it.each(["medium", "high"] as const)("at %s risk offers Don't allow and Open, and no Allow once", async (risk) => {
    const h = host();
    const s = new Store({ host: h, kv }); await s.load();
    draw(s, [{ ...request, risk }]);
    expect(buttons()).toEqual(expect.arrayContaining(["Don't allow", "Open"]));
    expect(buttons()).not.toContain("Allow once");
    expect(buttons().some((b) => /allow for|always/i.test(b ?? ""))).toBe(false);
    [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Open")!.click();
    expect(h.openView).toHaveBeenLastCalledWith(expect.objectContaining({ params: { request: "r1", decision: undefined } }));
    s.dispose();
  });

  it("the a key only opens a medium or high request; d still sends Don't allow", async () => {
    const h = host();
    const s = new Store({ host: h, kv }); await s.load();
    await act(() => draw(s, [{ ...request, risk: "high" }]));
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true })); });
    expect(h.openView).toHaveBeenLastCalledWith(expect.objectContaining({ params: { request: "r1", decision: undefined } }));
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "d", bubbles: true })); });
    expect(h.openView).toHaveBeenLastCalledWith(expect.objectContaining({ params: { request: "r1", decision: "deny" } }));
    s.dispose();
  });
});

describe("Needs you shows the Agent ID quietly (Labs)", () => {
  const SIGNS_IN = "Signs in to tickets with its own agent ID (agent/dev.mini.agent)";
  it("ends the row's second line with the agent, the whole sentence on hover, and offers the same buttons", async () => {
    const s = new Store({ host: host(), kv }); await s.load();
    for (const risk of ["low", "medium"] as const) {
      draw(s, [{ ...request, risk }]);
      expect(root.querySelector(".ny-agent")).toBeNull();
      const before = buttons();
      draw(s, [{ ...request, risk, agentId: { short: "agent/dev.mini.agent", text: SIGNS_IN } }]);
      const agent = root.querySelector(".ny-agent");
      expect(agent?.textContent).toBe(". Agent ID: agent/dev.mini.agent");
      expect(agent?.getAttribute("title")).toBe(SIGNS_IN);
      expect(agent?.closest(".li-s")).not.toBeNull();
      expect(agent?.hasAttribute("data-outside")).toBe(false);
      expect(buttons()).toEqual(before);
    }
    s.dispose();
  });

  it("says no agent ID here for an agent outside the fence", async () => {
    const s = new Store({ host: host(), kv }); await s.load();
    draw(s, [{ ...request, agentId: { short: "No agent ID here", text: "Gets no agent ID for tickets in this workspace: it takes agents from workspace Work only", outside: true } }]);
    expect(root.querySelector(".ny-agent")?.textContent).toContain("No agent ID here");
    expect(root.querySelector(".ny-agent")?.hasAttribute("data-outside")).toBe(true);
    s.dispose();
  });
});

describe("the toolbar", () => {
  it("does not offer editing when a fixed layout has no available widgets", async () => {
    const s = new Store({ host: host({ orgConfig: async () => ({ values: { layout: { items: ["app:dev.mini.missing:widget"] }, layoutMode: "fixed" } }) }), kv });
    await s.load();
    render(<App store={s} />, root);
    expect(root.textContent).toContain("No team widgets are available");
    expect(buttons()).not.toContain("Add widget");
    expect(buttons()).not.toContain("Use the default dashboard");
    s.dispose();
  });
  it("a fixed dashboard has no Edit button and says who set it; an org start page is mentioned", async () => {
    const s = new Store({ host: host({ policy: async () => ({ org: "o", policy: { dashboard: { startPage: "dashboard" } } }), orgConfig: async () => ({ values: { layout: { items: ["builtin:clock"] }, layoutMode: "fixed" } }) }), kv });
    await s.load();
    render(<App store={s} />, root);
    expect(buttons()).not.toContain("Edit");
    expect(root.textContent).toContain("Your organization sets this dashboard");
    s.dispose();
    const open = new Store({ host: host({ policy: async () => ({ org: "o", policy: { dashboard: { startPage: "dashboard" } } }) }), kv });
    await open.load();
    render(<App store={open} />, root);
    expect(buttons()).toContain("Edit");
    expect(root.textContent).toContain("Your organization opens Mini here");
    open.dispose();
  });
});

it("shows Bot reports and triages the selected item with the keyboard", async () => {
  const h = host(); const s = new Store({ host: h, kv }); await s.load();
  const data = { ok: true, requests: [request], runs: [{ id: "run1", conversationId: "bot1", title: "Report", status: "done", startedAt: Date.now() }], conversations: [{ id: "bot1", title: "Scout", bot: true }] };
  await act(() => render(<StoreCtx.Provider value={s}><BuiltinView inst={{ id: "n", ref: { t: "builtin", id: "needs-you" }, size: "l" }} id="needs-you" state={{ status: "ok", data }} /></StoreCtx.Provider>, root));
  expect(root.textContent).toContain("Bot · Scout · done");
  await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true })); });
  expect(h.openView).toHaveBeenLastCalledWith(expect.objectContaining({ params: { request: "r1", decision: "approve" } }));
  await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true })); });
  await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", bubbles: true })); });
  expect(h.openView).toHaveBeenLastCalledWith(expect.objectContaining({ app: "dev.mini.agent", params: { runId: "run1" } }));
  await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true })); });
  await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "d", bubbles: true })); });
  expect(h.openView).toHaveBeenLastCalledWith(expect.objectContaining({ params: { request: "r1", decision: "deny" } }));
  (h.openView as ReturnType<typeof vi.fn>).mockClear();
  const btn = root.querySelector("button")!;
  await act(() => { btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(h.openView).not.toHaveBeenCalled();
  await act(() => render(<StoreCtx.Provider value={s}><BuiltinView inst={{ id: "n", ref: { t: "builtin", id: "needs-you" }, size: "l" }} id="needs-you" preview state={{ status: "ok", data }} /></StoreCtx.Provider>, root));
  await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", bubbles: true })); });
  expect(h.openView).not.toHaveBeenCalled();
  s.dispose();
});
