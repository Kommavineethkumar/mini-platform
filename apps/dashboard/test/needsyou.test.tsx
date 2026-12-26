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
    expect(root.textContent).toContain("Your organisation asks you to decide requests in Requests");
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

describe("Needs you in a team", () => {
  const portal = { appId: "dev.mini.portal", appName: "Portal", id: "projects", title: "Projects", action: "portal.widget.projects.v1", sizes: ["m"], defaultSize: "m", refreshSec: 60, placements: ["dashboard"] };
  it("leads to what teammates sent, which is in Portal, also with no request to decide", async () => {
    const h = host({ widgets: async () => ({ decls: [portal], source: "widgets" }) as never });
    const s = new Store({ host: h, kv, inOrg: () => true }); await s.load();
    draw(s, []);
    expect(root.textContent).toContain("No requests to decide");
    [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "From your team")!.click();
    expect(h.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.portal", view: "main" }));
    s.dispose();
  });
  it("not in a personal workspace, nor without Portal", async () => {
    for (const [decls, org] of [[[portal], false], [[], true]] as const) {
      const s = new Store({ host: host({ widgets: async () => ({ decls, source: "widgets" }) as never }), kv, inOrg: () => org }); await s.load();
      draw(s, []);
      expect(buttons()).toEqual(["Open Requests"]);
      s.dispose();
    }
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

describe("Needs you from the keyboard", () => {
  const two = [request, { ...request, id: "r2", summary: "Delete the draft" }];
  const press = (key: string, on: EventTarget = window) => act(() => { on.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
  const current = () => [...root.querySelectorAll("li")].map((li) => li.getAttribute("aria-current"));

  it("says the row that j and k move to, and marks it", async () => {
    const s = new Store({ host: host(), kv }); await s.load();
    await act(() => draw(s, two));
    expect(current()).toEqual(["true", null]);
    await press("j");
    expect(current()).toEqual([null, "true"]);
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Delete the draft, 2 of 2");
    await press("k");
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Send the report, 1 of 2");
    s.dispose();
  });

  it("leaves the keys to the layout while it is being edited, and to whatever took them first", async () => {
    const h = host();
    const s = new Store({ host: h, kv }); await s.load();
    await act(() => draw(s, two));
    s.editing.value = true;
    for (const k of ["Enter", "d", "a", "ArrowDown"]) await press(k);
    expect(h.openView).not.toHaveBeenCalled();
    expect(current()).toEqual(["true", null]);
    s.editing.value = false;
    const taken = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    taken.preventDefault();
    await act(() => { window.dispatchEvent(taken); });
    expect(h.openView).not.toHaveBeenCalled();
    s.dispose();
  });

  it("gives the arrows back to the page past the last row", async () => {
    const s = new Store({ host: host(), kv }); await s.load();
    await act(() => draw(s, two));
    const down = async () => { const e = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }); await act(() => { window.dispatchEvent(e); }); return e.defaultPrevented; };
    expect(await down()).toBe(true);
    expect(current()).toEqual([null, "true"]);
    expect(await down()).toBe(false);
    s.dispose();
  });

  it("a and d answer the row the focus is in, not the one selected before", async () => {
    const h = host();
    const s = new Store({ host: h, kv }); await s.load();
    await act(() => draw(s, two));
    const button = root.querySelector<HTMLButtonElement>('button[aria-label*="Delete the draft"]')!;
    await act(() => { button.focus(); button.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
    await press("d", button);
    expect(h.openView).toHaveBeenLastCalledWith(expect.objectContaining({ params: { request: "r2", decision: "deny" } }));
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
    expect(root.textContent).toContain("Your organisation sets this dashboard");
    s.dispose();
    const open = new Store({ host: host({ policy: async () => ({ org: "o", policy: { dashboard: { startPage: "dashboard" } } }) }), kv });
    await open.load();
    render(<App store={open} />, root);
    expect(buttons()).toContain("Edit");
    expect(root.textContent).toContain("Your organisation opens Mini here");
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

describe("Approve and Deny answer on Mini's own card, and the row clears in place (NTF-05)", () => {
  const pressButton = (t: string) => { const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.trim() === t); expect(b).toBeTruthy(); b?.click(); };
  /** A clock the test moves by hand. */
  function manualClock() {
    let t = 1_000; const timers: { at: number; fn: () => void }[] = [];
    return {
      clock: { now: () => t, setTimer: (fn: () => void, ms: number) => { const x = { at: t + ms, fn }; timers.push(x); return x; }, clearTimer: (h: unknown) => { const i = timers.indexOf(h as never); if (i >= 0) timers.splice(i, 1); } },
      async advance(ms: number) { t += ms; for (const x of timers.filter((y) => y.at <= t)) { timers.splice(timers.indexOf(x), 1); x.fn(); } for (let i = 0; i < 4; i++) await Promise.resolve(); },
    };
  }

  it("Allow once asks the shell with the decision and watches that request until it has left the waiting list", async () => {
    const mc = manualClock();
    let waiting = [request];
    const h = host({ requests: vi.fn(async () => ({ ok: true as const, requests: waiting })) });
    const s = new Store({ host: h, kv, clock: mc.clock as never }); await s.load();
    const refresh = vi.spyOn(s, "refresh");
    draw(s);
    pressButton("Allow once");
    expect(h.openView).toHaveBeenLastCalledWith(expect.objectContaining({ app: "core", view: "requests", params: { request: "r1", decision: "approve" } }));
    expect(s.announce.value).toContain("Mini's own card");
    expect(s.watchingAnswer("r1")).toBe(true);
    await mc.advance(2_000);
    expect(refresh).not.toHaveBeenCalled(); // still waiting: nothing redraws
    waiting = [];
    await mc.advance(2_000);
    expect(refresh).toHaveBeenCalledWith("n");
    expect(s.watchingAnswer("r1")).toBe(false);
    const calls = vi.mocked(h.requests).mock.calls.length;
    await mc.advance(10_000);
    expect(vi.mocked(h.requests).mock.calls.length).toBe(calls); // nothing left to look for
    s.dispose();
  });

  it("stops looking on its own when nobody answers, and Open watches nothing", async () => {
    const mc = manualClock();
    const h = host({ requests: vi.fn(async () => ({ ok: true as const, requests: [request] })) });
    const s = new Store({ host: h, kv, clock: mc.clock as never }); await s.load();
    draw(s, [{ ...request, risk: "medium" }]);
    pressButton("Open");
    expect(s.watchingAnswer("r1")).toBe(false);
    pressButton("Don't allow");
    expect(h.openView).toHaveBeenLastCalledWith(expect.objectContaining({ params: { request: "r1", decision: "deny" } }));
    expect(s.watchingAnswer("r1")).toBe(true);
    for (let i = 0; i < 100; i++) await mc.advance(2_000);
    expect(s.watchingAnswer("r1")).toBe(false);
    const calls = vi.mocked(h.requests).mock.calls.length;
    await mc.advance(10_000);
    expect(vi.mocked(h.requests).mock.calls.length).toBe(calls);
    s.dispose();
  });
});
