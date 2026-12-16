// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { SendChecks } from "../src/ui/SendChecks";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => act(() => render(null, root)));
const context = { account: "fixture-account", org: "fixture-org", workspace: "fixture-workspace", project: "fixture-project" };
const mounted = async (options: { shown?: boolean; read?: () => unknown; readAgent?: () => unknown; readPlaybooks?: () => unknown; binding?: typeof context } = {}) => {
  let listener = () => {}, visibility = (_active: boolean) => {};
  const open = vi.fn();
  const read = vi.fn((..._args: unknown[]) => options.read?.() ?? ({ status: "unknown" }));
  const readAgent = vi.fn((..._args: unknown[]) => options.readAgent?.() ?? ({ status: "unknown" }));
  const readPlaybooks = vi.fn((..._args: unknown[]) => options.readPlaybooks?.() ?? ({ status: "unknown" }));
  const cap = vi.fn((kind: string, op: string, args: unknown) =>
    op === "readPacketCheck" ? Promise.resolve(read(kind, op, args))
    : op === "readAgentCheck" ? Promise.resolve(readAgent(kind, op, args))
    : op === "readPlaybookCheck" ? Promise.resolve(readPlaybooks(kind, op, args))
    : open(kind, op, args));
  const nav = { cap, context: { ...(options.binding ?? context) }, on: (type: string, cb: () => void) => {
    expect(type).toBe("context"); listener = cb; return () => { listener = () => {}; };
  }, onActive: (cb: (active: boolean) => void) => {
    visibility = cb; cb(options.shown !== false); return () => { visibility = () => {}; };
  } };
  await act(async () => render(h(SendChecks, { nav: nav as never }), root));
  return { nav, cap, open, read, readPlaybooks, changed: () => listener(), shown: (visible: boolean) => visibility(visible) };
};
const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label);
const click = async (label: string) => act(async () => need(button(label), `button "${label}"`).click());

it("opens only the requested app-owned check, and opens no pane on Dashboard load", async () => {
  const { open: cap } = await mounted();
  expect(cap).not.toHaveBeenCalled();
  cap.mockResolvedValueOnce({ appId: "dev.mini.agent", viewId: "agent-send-checks" });
  await click("Open Agent checks");
  cap.mockResolvedValueOnce({ appId: "dev.mini.browser", viewId: "packet-send-checks" });
  await click("Open Browser checks");
  cap.mockResolvedValueOnce({ appId: "dev.mini.agent", viewId: "playbook-checks" });
  await click("Open Playbook checks");
  expect(cap.mock.calls).toEqual([
    ["shell.views", "openHere", { appId: "dev.mini.agent", viewId: "agent-send-checks", expectedContext: context }],
    ["shell.views", "openHere", { appId: "dev.mini.browser", viewId: "packet-send-checks", expectedContext: context }],
    ["shell.views", "openHere", { appId: "dev.mini.agent", viewId: "playbook-checks", expectedContext: context }],
  ]);
  expect(root.textContent).not.toContain("couldn’t open");
});

it("does not fall back to opening the app's main view when checks are unavailable", async () => {
  const { open: cap } = await mounted();
  cap.mockRejectedValueOnce({ code: "not_found" });
  await click("Open Browser checks");
  expect(root.textContent).toContain("Update Mini or install the latest Browser");
  expect(cap).toHaveBeenCalledTimes(1);
  cap.mockResolvedValueOnce({ appId: "dev.mini.agent", viewId: "main" });
  await click("Open Agent checks");
  expect(root.textContent).toContain("couldn’t open Agent");
  expect(cap).toHaveBeenCalledTimes(2);
});

it("drops an old response and hides navigation on switching to a personal workspace", async () => {
  const { nav, open: cap, changed } = await mounted();
  let reply!: (error: unknown) => void;
  cap.mockImplementationOnce(() => new Promise((_resolve, reject) => { reply = reject; }));
  await click("Open Agent checks");
  await act(async () => {
    nav.context.account = "";
    nav.context.workspace = "local:private";
    changed();
    reply({ code: "not_found" });
  });
  expect(root.textContent).toBe("");
  expect(cap).toHaveBeenCalledTimes(1);
});

it("only offers the Playbook shortcut in a Portal project and never falls back on an older Agent", async () => {
  const { nav, open: cap, changed } = await mounted({ binding: { ...context, project: "" } });
  expect(button("Open Playbook checks")).toBeUndefined();
  expect(button("Open Agent checks")).toBeDefined();
  expect(cap).not.toHaveBeenCalled();
  await act(async () => { nav.context.project = "next-project"; changed(); });
  cap.mockRejectedValueOnce({ code: "not_found" });
  await click("Open Playbook checks");
  expect(root.textContent).toContain("Playbook checks aren’t available here. Update Mini or install the latest Agent");
  expect(cap.mock.calls).toEqual([
    ["shell.views", "openHere", { appId: "dev.mini.agent", viewId: "playbook-checks", expectedContext: { ...context, project: "next-project" } }],
  ]);
});

it("drops a delayed Playbook response after another account takes over Dashboard", async () => {
  const { nav, open: cap, changed } = await mounted();
  let reply!: (error: unknown) => void;
  cap.mockImplementationOnce(() => new Promise((_resolve, reject) => { reply = reject; }));
  await click("Open Playbook checks");
  await act(async () => {
    nav.context.account = "another-account";
    nav.context.workspace = "other-workspace";
    changed();
    reply({ code: "not_found" });
  });
  expect(root.textContent).not.toContain("Playbook checks aren’t available here");
  expect(cap).toHaveBeenCalledTimes(1);
  cap.mockResolvedValueOnce({ appId: "dev.mini.agent", viewId: "playbook-checks" });
  await click("Open Playbook checks");
  expect(cap).toHaveBeenLastCalledWith("shell.views", "openHere", {
    appId: "dev.mini.agent", viewId: "playbook-checks",
    expectedContext: { ...context, account: "another-account", workspace: "other-workspace" },
  });
});

it("opens only the Portal invitation pane from an organisation workspace without fetching batch status", async () => {
  const { nav, cap, open, changed } = await mounted({ binding: { ...context, org: "", project: "" } });
  expect(button("Open invitation checks")).toBeUndefined();
  expect(cap).not.toHaveBeenCalled();
  await act(async () => { nav.context.org = "confirmed-org"; changed(); });
  expect(cap).not.toHaveBeenCalled();
  open.mockRejectedValueOnce({ code: "not_found" });
  await click("Open invitation checks");
  expect(root.textContent).toContain("Invitation checks aren’t available here. Update Mini or install the latest Portal");
  open.mockResolvedValueOnce({ appId: "dev.mini.portal", viewId: "invite-batch-checks" });
  await click("Open invitation checks");
  const expected = { appId: "dev.mini.portal", viewId: "invite-batch-checks", expectedContext: { ...nav.context } };
  expect(cap.mock.calls).toEqual([["shell.views", "openHere", expected], ["shell.views", "openHere", expected]]);
});

it("drops a delayed invitation navigation result after switching organisations", async () => {
  const { nav, open, changed } = await mounted();
  let fail!: (error: unknown) => void;
  open.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  await click("Open invitation checks");
  await act(async () => {
    nav.context.org = "different-org";
    nav.context.workspace = "another-workspace";
    changed();
    fail({ code: "not_found" });
  });
  expect(root.textContent).not.toContain("Invitation checks aren’t available here");
  expect(open).toHaveBeenCalledTimes(1);
});

it("shows only the scoped saved Browser status before opening either app, and refreshes without opening", async () => {
  let status = "pending";
  const { cap } = await mounted({ read: () => ({ status, secret: "must-not-render" }) });
  await vi.waitFor(() => expect(root.textContent).toContain("A saved Browser item needs a check before it is sent."));
  expect(cap.mock.calls).toEqual([
    ["shell.views", "readPacketCheck", { expectedContext: context }],
    ["shell.views", "readAgentCheck", { expectedContext: context }],
    ["shell.views", "readPlaybookCheck", { expectedContext: context }],
  ]);
  expect(root.textContent).not.toContain("must-not-render");
  status = "clear";
  await click("Refresh check status");
  await vi.waitFor(() => expect(root.textContent).toContain("No saved Browser item needs a check here."));
  expect(cap.mock.calls.map(c => c[1])).toEqual(["readPacketCheck", "readAgentCheck", "readPlaybookCheck", "readPacketCheck", "readAgentCheck", "readPlaybookCheck"]);
});

it("does not read while parked, and refreshes once each time Dashboard is shown", async () => {
  const { cap, shown } = await mounted({ shown: false });
  expect(cap).not.toHaveBeenCalled();
  await act(async () => shown(true));
  await vi.waitFor(() => expect(root.textContent).toContain("No status yet"));
  await act(async () => shown(false));
  expect(cap).toHaveBeenCalledTimes(3);
  await act(async () => shown(true));
  await vi.waitFor(() => expect(cap).toHaveBeenCalledTimes(6));
  expect(cap.mock.calls.map(c => c[1])).toEqual(["readPacketCheck", "readAgentCheck", "readPlaybookCheck", "readPacketCheck", "readAgentCheck", "readPlaybookCheck"]);
});

it("shows an older host as unsupported, not empty, and never falls back or polls", async () => {
  const unavailable = () => Promise.reject({ code: "not_found" });
  const { cap, shown } = await mounted({ read: unavailable, readAgent: unavailable, readPlaybooks: unavailable });
  await vi.waitFor(() => expect(root.textContent).toContain("This version of Mini can’t show saved Browser status"));
  await act(async () => shown(false));
  await act(async () => shown(true));
  expect(cap).toHaveBeenCalledTimes(3);
  expect(root.textContent).not.toContain("No saved Browser item needs");
  expect(button("Open Browser checks")).toBeDefined();
});

it("can explicitly recheck an unsupported source after installing an update without polling it", async () => {
  let supported = false;
  const result = () => supported ? ({ status: "pending" }) : Promise.reject({ code: "not_found" });
  const { cap, open, shown } = await mounted({ read: result, readAgent: result, readPlaybooks: result });
  await vi.waitFor(() => expect(root.textContent).toContain("This version of Mini can’t show saved playbook status"));
  expect(button("Refresh check status")?.disabled).toBe(false);
  supported = true;
  await act(async () => shown(false));
  await act(async () => shown(true));
  expect(cap).toHaveBeenCalledTimes(3);
  expect(root.textContent).not.toContain("A saved playbook check is pending.");
  await click("Refresh check status");
  await vi.waitFor(() => expect(root.textContent).toContain("A saved playbook check is pending."));
  expect(root.textContent).toContain("A saved Browser item needs a check before it is sent.");
  expect(root.textContent).toContain("An Agent plan needs a check before it is sent.");
  expect(cap.mock.calls.map(call => call[1])).toEqual([
    "readPacketCheck", "readAgentCheck", "readPlaybookCheck",
    "readPacketCheck", "readAgentCheck", "readPlaybookCheck",
  ]);
  expect(open).not.toHaveBeenCalled();
});

it("does not keep a delayed positive status when the project changes, or read without a project", async () => {
  let first = true, firstAgent = true;
  let resolveOld!: (value: unknown) => void;
  let resolveOldAgent!: (value: unknown) => void;
  const { nav, read, changed } = await mounted({ read: () => {
    if (!first) return { status: "unavailable" };
    first = false;
    return new Promise(resolve => { resolveOld = resolve; });
  }, readAgent: () => {
    if (!firstAgent) return { status: "unknown" };
    firstAgent = false;
    return new Promise(resolve => { resolveOldAgent = resolve; });
  } });
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  await act(async () => { nav.context.project = "other-project"; changed(); });
  await vi.waitFor(() => expect(root.textContent).toContain("status is unavailable"));
  await act(async () => { resolveOld({ status: "pending" }); resolveOldAgent({ status: "pending" }); });
  expect(root.textContent).not.toContain("needs a check before it is sent.");
  expect(read).toHaveBeenCalledWith("shell.views", "readPacketCheck", { expectedContext: { ...context, project: "other-project" } });
  await act(async () => { nav.context.project = ""; changed(); });
  expect(read).toHaveBeenCalledTimes(2);
  expect(root.textContent).not.toContain("status is unavailable");
  expect(button("Open Browser checks")).toBeDefined();
});

it("refreshes a same-context sign-in notification without carrying the prior status forward", async () => {
  let status = "pending";
  const { changed, read } = await mounted({ read: () => ({ status }) });
  await vi.waitFor(() => expect(root.textContent).toContain("A saved Browser item needs a check before it is sent."));
  status = "unknown";
  await act(async () => changed());
  await vi.waitFor(() => expect(root.textContent).toContain("No status yet"));
  expect(root.textContent).not.toContain("A saved Browser item needs a check before it is sent.");
  expect(read).toHaveBeenCalledTimes(2);
});

it("shows both pending statuses then leaves Agent pending when Browser is confirmed", async () => {
  let browserStatus = "pending";
  const { open, cap } = await mounted({ read: () => ({ status: browserStatus }), readAgent: () => ({ status: "pending" }) });
  await vi.waitFor(() => expect(root.textContent).toContain("A saved Browser item needs a check before it is sent."));
  await vi.waitFor(() => expect(root.textContent).toContain("An Agent plan needs a check before it is sent."));
  expect(open).not.toHaveBeenCalled();

  browserStatus = "clear";
  await click("Refresh check status");
  await vi.waitFor(() => expect(root.textContent).toContain("No saved Browser item needs a check here."));
  expect(root.textContent).toContain("An Agent plan needs a check before it is sent.");
  expect(cap.mock.calls.map(c => c[1])).toEqual(["readPacketCheck", "readAgentCheck", "readPlaybookCheck", "readPacketCheck", "readAgentCheck", "readPlaybookCheck"]);
});

it("does not hide Browser status when the host cannot report Agent", async () => {
  const { cap, shown } = await mounted({
    read: () => ({ status: "pending" }), readAgent: () => Promise.reject({ code: "not_found" }),
  });
  await vi.waitFor(() => expect(root.textContent).toContain("This version of Mini can’t show Agent plan status"));
  expect(root.textContent).toContain("A saved Browser item needs a check before it is sent.");
  await act(async () => shown(false));
  await act(async () => shown(true));
  await vi.waitFor(() => expect(cap.mock.calls.map(c => c[1])).toEqual(["readPacketCheck", "readAgentCheck", "readPlaybookCheck", "readPacketCheck", "readPlaybookCheck"]));
});


it("shows one projected Playbook status without any private data, navigation or false all-clear", async () => {
  let status = "pending";
  const { readPlaybooks, open } = await mounted({
    readPlaybooks: () => ({ status, title: "PRIVATE METHOD", receipt: "PRIVATE RECEIPT" }),
  });
  await vi.waitFor(() => expect(root.textContent).toContain("A saved playbook check is pending."));
  expect(root.querySelectorAll('p[role="status"]').length).toBe(3);
  expect(root.textContent).not.toMatch(/PRIVATE METHOD|PRIVATE RECEIPT/);
  expect(open).not.toHaveBeenCalled();
  expect(readPlaybooks).toHaveBeenCalledExactlyOnceWith("shell.views", "readPlaybookCheck", { expectedContext: context });
  // A malformed or overly optimistic host must not make this UI assert that nothing is pending.
  status = "clear";
  const shortcut = need(button("Open Playbook checks"), "Playbook shortcut");
  shortcut.focus();
  await click("Refresh check status");
  await vi.waitFor(() => expect(root.textContent).toContain("Playbook status isn’t known here."));
  expect(document.activeElement).toBe(shortcut);
  expect(root.textContent).not.toContain("A saved playbook check is pending.");
  expect(open).not.toHaveBeenCalled();
});

it("an older host keeps the Playbook shortcut without hiding other saved check status", async () => {
  const { open, changed, nav } = await mounted({
    read: () => ({ status: "pending" }),
    readPlaybooks: () => Promise.reject({ code: "not_found" }),
  });
  await vi.waitFor(() => expect(root.textContent).toContain("This version of Mini can’t show saved playbook status here."));
  expect(root.textContent).toContain("A saved Browser item needs a check before it is sent.");
  expect(button("Open Playbook checks")).toBeDefined();
  expect(open).not.toHaveBeenCalled();
  await act(async () => { nav.context.project = ""; changed(); });
  expect(root.textContent).not.toContain("can’t show saved playbook status");
  expect(button("Open Playbook checks")).toBeUndefined();
});

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

it("P168 distinguishes a private packet preparation from a send and discards a stale project reply", async () => {
  let status: unknown = { status: "preparation", packetTitle: "private title" };
  const { nav, open, changed } = await mounted({ read: () => status });
  await vi.waitFor(() => expect(root.textContent).toContain("A saved Browser item preparation needs a check."));
  expect(root.textContent).not.toMatch(/private title|needs a check before it is sent/);
  expect(open).not.toHaveBeenCalled();
  let reply!: (value: unknown) => void;
  status = new Promise(resolve => { reply = resolve; });
  await click("Refresh check status");
  status = { status: "unknown" };
  await act(async () => { nav.context.project = "another-project"; changed(); });
  await act(async () => reply({ status: "preparation" }));
  await vi.waitFor(() => expect(root.textContent).toContain("No status yet"));
  expect(root.textContent).not.toContain("preparation needs a check");
});

it("lets a stalled Browser status expire without hiding Agent or accepting an old result", async () => {
  vi.useFakeTimers();
  try {
    let stale!: (reply: unknown) => void;
    let send: unknown = new Promise(resolve => { stale = resolve; });
    const { cap, open } = await mounted({ read: () => send, readAgent: () => ({ status: "pending" }) });
    expect(root.textContent).toContain("Checking saved Browser status");
    expect(root.textContent).toContain("An Agent plan needs a check before it is sent.");
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(root.textContent).toContain("Browser status check timed out.");
    expect(root.textContent).toContain("An Agent plan needs a check before it is sent.");
    expect(need(button("Refresh check status"), "refresh button").disabled).toBe(false);
    await act(async () => stale({ status: "preparation" }));
    expect(root.textContent).not.toContain("preparation needs a check");
    expect(root.textContent).toContain("Browser status check timed out.");
    send = { status: "clear" };
    await click("Refresh check status");
    expect(root.textContent).toContain("No saved Browser item needs a check here.");
    expect(open).not.toHaveBeenCalled();
    expect(cap.mock.calls.map(c => c[1])).toEqual([
      "readPacketCheck", "readAgentCheck", "readPlaybookCheck", "readPacketCheck", "readAgentCheck", "readPlaybookCheck",
    ]);
  } finally {
    vi.useRealTimers();
  }
});

it("rests folded under one quiet line, and its buttons still work while folded", async () => {
  const { open } = await mounted();
  const head = need(root.querySelector<HTMLButtonElement>(".mini-disc-head"), "fold head");
  expect(head.getAttribute("aria-expanded")).toBe("false");
  expect(head.textContent).toContain("Checks before sending");
  expect(root.querySelector("h2")).toBeNull();
  open.mockResolvedValueOnce({ appId: "dev.mini.agent", viewId: "agent-send-checks" });
  await click("Open Agent checks");
  expect(open).toHaveBeenCalledTimes(1);
  await act(async () => head.click());
  expect(head.getAttribute("aria-expanded")).toBe("true");
});

it("opens itself and counts what waits when a check is pending", async () => {
  await mounted({ read: () => ({ status: "pending" }) });
  await vi.waitFor(() => expect(root.textContent).toContain("A saved Browser item needs a check before it is sent."));
  const head = need(root.querySelector<HTMLButtonElement>(".mini-disc-head"), "fold head");
  await vi.waitFor(() => expect(head.getAttribute("aria-expanded")).toBe("true"));
  expect(head.textContent).toContain("Checks before sending · 1 waiting");
});
