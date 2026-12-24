// @vitest-environment happy-dom
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RunHandoffs } from "./sections/RunHandoffs";
import type { RunHandoff } from "./runHandoffs";
import type { MeWorkspace } from "./types";
import { clearPortalGetCache } from "./portal";

const fx = vi.hoisted(() => ({ request: vi.fn(), fresh: vi.fn(), go: vi.fn(), openView: vi.fn(), account: "receipt-fixture", org: "org", user: "recipient", workspaces: [] as MeWorkspace[] }));
vi.mock("./session", () => ({ useSession: () => ({
  account: fx.account, org: { id: fx.org, workspaces: fx.workspaces }, me: { user: { id: fx.user } }, nameOf: () => "Teammate", go: fx.go,
}) }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: { request: fx.fresh, portal: { request: fx.request }, ui: { openView: fx.openView } } }));
const root = document.createElement("div");
let offer: RunHandoff;

beforeEach(() => {
  clearPortalGetCache();
  fx.workspaces = [{ id: "workspace", name: "Platform", role: "viewer", projects: [{ id: "project", name: "Review", role: "viewer" }] }];
  fx.account = "receipt-fixture"; fx.org = "org"; fx.user = "recipient"; fx.go.mockClear(); fx.openView.mockClear();
  offer = { id: "handoff", orgId: "org", projectId: "project", from: { id: "sender", name: "Sender" }, to: { id: "recipient", name: "Recipient" },
    status: "offered", version: 1, task: "Release notes", note: "Parked waiting for a decision", expiresAt: Date.now() + 600_000,
    completedSteps: [{ id: "done", title: "Collect changes" }], nextSteps: [{ id: "next", title: "Write the draft" }],
    localOnlySteps: [{ id: "local", title: "Run local preview" }], decision: { question: "What tone?", options: ["Formal", "Casual"] },
    evidence: [{ snapshotId: "evidence-1", title: "Shared test log", accessible: true }],
  };
  fx.fresh.mockReset().mockImplementation(async (method: string, path: string, body?: unknown) => {
    if (!path.startsWith("/api/v1/portal/")) throw new Error("Unexpected Host request");
    const [, , , , account, ...route] = path.split("/");
    const portalPath = `/${route.join("/")}`;
    if (portalPath === "/orgs/org/handoffs/handoff") return { handoff: offer };
    if (portalPath === "/snapshots/evidence-1") return { snapshot: { id: "evidence-1", title: "Shared test log" }, content: "Exact shared test log", readOnly: true };
    if (portalPath === "/snapshots/evidence-2") return { snapshot: { id: "evidence-2", title: "Shared test log" }, content: "Second same-title log", readOnly: true };
    return fx.request(decodeURIComponent(account), method, portalPath, body);
  });
  fx.request.mockReset().mockImplementation(async (_account: string, method: string, path: string, body?: { version: number; choice: string; continueStep: string }) => {
    if (method === "GET") return { received: fx.user === "recipient" ? [offer] : [], sent: fx.user === "sender" ? [offer] : [] };
    if (path.endsWith("/accept") && body?.version === 1) {
      offer = { ...offer, status: "accepted", version: 2, choice: body.choice, continueStep: body.continueStep };
      return { handoff: offer };
    }
    if (path.endsWith("/withdraw")) { offer = { ...offer, status: "withdrawn", version: 2 }; return { handoff: offer }; }
    throw new Error("Unexpected fixture request");
  });
});

afterEach(() => render(null, root));
const waitText = (text: string) => vi.waitFor(() => expect(root.textContent).toContain(text));
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const posts = () => fx.request.mock.calls.filter((c) => c[1] === "POST");
async function click(label: string) {
  const b = button(label);
  expect(b, label).toBeDefined();
  await act(async () => { b?.click(); });
}
async function open() {
  await act(async () => { render(h(RunHandoffs, { account: fx.account, org: fx.org }), root); });
}
async function choose(task: string) {
  await waitText(task);
  const b = [...root.querySelectorAll<HTMLButtonElement>("button.portal-rowbtn")].find((v) => v.textContent?.includes(task));
  expect(b).toBeDefined();
  await act(async () => { b?.click(); });
}
async function select(index: number, value: string) {
  const field = root.querySelectorAll("select")[index];
  expect(field).toBeDefined();
  await act(async () => { field.value = value; field.dispatchEvent(new Event("change", { bubbles: true })); });
}

it("shows the decision and shared evidence, and accepts the reviewed version exactly once", async () => {
  offer.evidence.push({ snapshotId: "evidence-2", title: "Shared test log", accessible: true });
  await open(); await choose("Release notes");
  expect(root.textContent).toContain("Collect changes");
  expect(root.textContent).toContain("What tone?");
  expect(root.textContent).toContain("Run local preview");
  expect([...root.querySelectorAll("option")].some((o) => o.value === "local")).toBe(false);
  await select(0, "Casual"); await select(1, "next");
  fx.fresh.mockClear();
  await click("Shared test log (2 of 2)");
  await waitText("Second same-title log");
  expect(root.textContent).not.toContain("Exact shared test log");
  expect(fx.go).not.toHaveBeenCalled();
  expect(posts()).toEqual([]);
  expect(fx.fresh.mock.calls).toEqual([
    ["GET", "/api/v1/portal/receipt-fixture/orgs/org/handoffs/handoff", undefined, { cache: "no-store" }],
    ["GET", "/api/v1/portal/receipt-fixture/snapshots/evidence-2", undefined, { cache: "no-store" }],
  ]);
  await click("Back to handoff");
  expect(Array.from(root.querySelectorAll("select")).map(s => s.value)).toEqual(["Casual", "next"]);
  const accept = button("Accept handoff");
  await act(async () => {
    const [choice, step] = root.querySelectorAll("select");
    if (!choice || !step) throw new Error("missing handoff selects");
    choice.value = "Casual"; choice.dispatchEvent(new Event("change", { bubbles: true }));
    step.value = "next"; step.dispatchEvent(new Event("change", { bubbles: true }));
    accept?.click(); accept?.click();
  });
  await waitText("No Agent run was started");
  expect(posts()).toEqual([["receipt-fixture", "POST", "/orgs/org/handoffs/handoff/accept", { version: 1, choice: "Casual", continueStep: "next" }]]);
});

it("does not fall back to prior evidence when a fresh read is refused", async () => {
  await open(); await choose("Release notes");
  await select(0, "Casual");
  await click("Shared test log"); await waitText("Exact shared test log");
  await click("Back to handoff");
  fx.fresh.mockClear()
    .mockResolvedValueOnce({ handoff: offer })
    .mockRejectedValueOnce(new Error("Snapshot unavailable"));
  await click("Shared test log");
  await waitText("Shared evidence could not be confirmed.");
  expect(root.textContent).not.toContain("Exact shared test log");
  expect(posts()).toEqual([]);
  await click("Back to handoff");
  expect(root.querySelector("select")?.value).toBe("Casual");
});

it("retries the exact same-titled handoff evidence in place without losing the review draft", async () => {
  offer.evidence.push({ snapshotId: "evidence-2", title: "Shared test log", accessible: true });
  await open(); await choose("Release notes");
  await select(0, "Casual");
  fx.fresh.mockClear().mockResolvedValueOnce({ handoff: offer }).mockRejectedValueOnce(new Error("Temporary fixture interruption"));
  await click("Shared test log (2 of 2)");
  await waitText("Shared evidence could not be confirmed.");
  const retry = button("Retry shared evidence");
  expect(retry, "a failed shared evidence read has an exact retry").toBeDefined();
  await act(() => { retry?.click(); retry?.click(); });
  await waitText("Second same-title log");
  expect(fx.fresh.mock.calls.map(([, path]) => path)).toEqual([
    "/api/v1/portal/receipt-fixture/orgs/org/handoffs/handoff",
    "/api/v1/portal/receipt-fixture/snapshots/evidence-2",
    "/api/v1/portal/receipt-fixture/orgs/org/handoffs/handoff",
    "/api/v1/portal/receipt-fixture/snapshots/evidence-2",
  ]);
  expect(root.textContent).not.toContain("Exact shared test log");
  expect(posts()).toEqual([]);
  await click("Back to handoff");
  expect(root.querySelector("select")?.value).toBe("Casual");
  await act(() => retry?.click());
  expect(fx.fresh).toHaveBeenCalledTimes(4);
});


it("keeps a focused keyboard retry in the same evidence sheet without changing the review draft", async () => {
  document.body.append(root);
  try {
    offer.evidence.push({ snapshotId: "evidence-2", title: "Shared test log", accessible: true });
    await open(); await choose("Release notes");
    await select(0, "Casual");
    fx.fresh.mockClear().mockResolvedValueOnce({ handoff: offer }).mockRejectedValueOnce(new Error("Fixture interruption"));
    const opener = button("Shared test log (2 of 2)");
    if (!opener) throw new Error("Missing exact evidence opener");
    opener.focus();
    await click("Shared test log (2 of 2)");
    await waitText("Shared evidence could not be confirmed.");
    const sheet = root.querySelector<HTMLElement>('aside[role="dialog"][aria-label="Shared evidence"]');
    const retry = button("Retry shared evidence");
    if (!sheet || !retry) throw new Error("Missing evidence retry");
    let release!: (value: unknown) => void;
    const held = new Promise(resolve => { release = resolve; });
    fx.fresh.mockResolvedValueOnce({ handoff: offer }).mockReturnValueOnce(held);
    retry.focus();
    expect(document.activeElement).toBe(retry);
    await act(() => { retry.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })); });
    expect(document.activeElement).toBe(sheet);
    expect(sheet.textContent).toContain("Checking shared evidence…");
    await act(() => { release({ snapshot: { id: "evidence-2" }, content: "Second same-title log", readOnly: true }); });
    await waitText("Second same-title log");
    expect(document.activeElement).toBe(sheet);
    expect(fx.fresh.mock.calls.map(([, path]) => path)).toEqual([
      "/api/v1/portal/receipt-fixture/orgs/org/handoffs/handoff",
      "/api/v1/portal/receipt-fixture/snapshots/evidence-2",
      "/api/v1/portal/receipt-fixture/orgs/org/handoffs/handoff",
      "/api/v1/portal/receipt-fixture/snapshots/evidence-2",
    ]);
    expect(posts()).toEqual([]);
    await act(() => { sheet.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })); });
    await vi.waitFor(() => expect(document.activeElement).toBe(opener));
    expect(root.querySelector("select")?.value).toBe("Casual");
  } finally { root.remove(); }
});

it("does not read the snapshot if the fresh handoff no longer confirms access", async () => {
  await open(); await choose("Release notes");
  fx.fresh.mockClear().mockResolvedValueOnce({ handoff: { ...offer, evidence: [{ snapshotId: "evidence-1", accessible: false }] } });
  await click("Shared test log");
  await waitText("Shared evidence could not be confirmed.");
  expect(fx.fresh.mock.calls.filter(([, path]) => path.includes("/snapshots/"))).toHaveLength(0);
  expect(root.textContent).not.toContain("Exact shared test log");
  expect(posts()).toEqual([]);
});

it("does not read the snapshot after the signed-in reviewer changes during the offer check", async () => {
  let finish!: (result: unknown) => void;
  await open(); await choose("Release notes");
  fx.fresh.mockClear().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click("Shared test log");
  expect(fx.fresh).toHaveBeenCalledTimes(1);
  fx.user = "sender";
  await open();
  await act(async () => finish({ handoff: offer }));
  expect(fx.fresh.mock.calls.filter(([, path]) => path.includes("/snapshots/"))).toHaveLength(0);
  expect(root.textContent).not.toContain("Exact shared test log");
  expect(posts()).toEqual([]);
});

it.each(["actor", "version"] as const)("hides a held snapshot across changed %s", async (change) => {
  await open(); await choose("Release notes");
  let finish!: (result: unknown) => void;
  fx.fresh.mockClear().mockResolvedValueOnce({ handoff: offer })
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click("Shared test log");
  await vi.waitFor(() => expect(fx.fresh).toHaveBeenCalledTimes(2));
  if (change === "actor") { fx.user = "sender"; await open(); }
  else {
    offer = { ...offer, version: 2, status: "withdrawn" };
    await click("Refresh handoffs");
    await waitText("Withdrawn");
  }
  await act(async () => finish({ snapshot: { id: "evidence-1" }, readOnly: true, content: "Late snapshot content" }));
  expect(root.textContent).not.toContain("Late snapshot content");
  expect(button("Back to handoff")).toBeUndefined();
  expect(posts()).toEqual([]);
});

it("lets the sender read their already-accessible evidence without decision or share writes", async () => {
  fx.user = "sender";
  await open(); await click("Sent"); await choose("Release notes");
  await click("Shared test log"); await waitText("Exact shared test log");
  expect(button("Delete")).toBeUndefined();
  expect(button("Share with a partner")).toBeUndefined();
  await click("Back to handoff");
  expect(button("Withdraw offer")).toBeDefined();
  expect(posts()).toEqual([]);
});

it("keeps a recorded handoff acceptance when the inbox refresh lags behind", async () => {
  const original = offer;
  const accepted: RunHandoff = { ...original, status: "accepted", version: 2 };
  fx.request.mockImplementation(async (_account, method) => {
    if (method === "POST") return { handoff: accepted };
    return { received: [original], sent: [] };
  });
  await open(); await choose("Release notes");
  const reads = () => fx.request.mock.calls.filter(([, method]) => method === "GET").length;
  await click("Accept handoff");
  await vi.waitFor(() => expect(reads()).toBe(2));
  await vi.waitFor(() => expect(button("Refresh handoffs")?.disabled).toBe(false));
  expect(root.textContent).toContain("Accepted");
  expect(button("Accept handoff")).toBeUndefined();
  expect(posts()).toHaveLength(1);
  expect(button("Preview in Agent")?.disabled).toBe(true);
  expect(button("Shared test log")?.disabled).toBe(true);

  fx.request.mockImplementation(async () => ({ received: [accepted], sent: [] }));
  await click("Refresh handoffs");
  await vi.waitFor(() => expect(button("Preview in Agent")?.disabled).toBe(false));

  fx.request.mockImplementation(async () => ({ received: [], sent: [] }));
  await click("Refresh handoffs");
  await waitText("Nothing handed over");
  expect(root.textContent).not.toContain("Release notes");
});

it("blocks another decision when a pending handoff review is reopened and retains its exact receipt", async () => {
  const original = offer;
  const accepted: RunHandoff = { ...original, status: "accepted", version: 2 };
  let settle: (() => void) | undefined;
  const pending = new Promise(resolve => { settle = () => resolve({ handoff: accepted }); });
  fx.request.mockImplementation(async (_account, method) => method === "POST" ? pending : { received: [original], sent: [] });
  await open(); await choose("Release notes");
  await click("Accept handoff");
  expect(posts()).toHaveLength(1);
  await click("Sent");
  expect(root.textContent).not.toContain("Release notes");
  await click("Received");
  await choose("Release notes");
  await click("Decline handoff");
  expect(posts()).toHaveLength(1);
  expect(button("Accept handoff")?.disabled).toBe(true);
  expect(button("Decline handoff")?.disabled).toBe(true);
  const finish = settle;
  if (!finish) throw new Error("Missing exact receipt");
  await act(async () => { finish(); await pending; });
  await waitText("Accepted");
  await choose("Release notes");
  expect(button("Accept handoff")).toBeUndefined();
  expect(button("Preview in Agent")?.disabled).toBe(true);
  expect(posts()).toHaveLength(1);
});

it("checks the exact handoff after a lost decision reply, even if the inbox still shows it as offered", async () => {
  const original = offer;
  const accepted: RunHandoff = { ...original, status: "accepted", version: 2, choice: "Casual" };
  fx.request.mockImplementation(async (_account, method) => {
    if (method === "POST") throw { status: 503, message: "Synthetic reply lost" };
    return { received: [original], sent: [] };
  });
  await open(); await choose("Release notes"); await select(0, "Casual");
  await click("Accept handoff");
  await vi.waitFor(() => expect(button("Refresh handoffs")?.disabled).toBe(false));
  await vi.waitFor(() => expect(button("Check handoff decision")).toBeDefined());
  expect(button("Accept handoff")?.disabled).toBe(true);
  expect(button("Decline handoff")?.disabled).toBe(true);
  expect(posts()).toHaveLength(1);
  await click("Sent"); await click("Received"); await choose("Release notes");
  expect(button("Accept handoff")?.disabled).toBe(true);

  // A mismatched result cannot unlock the old controls or present a decision.
  fx.fresh.mockResolvedValueOnce({ handoff: { ...accepted, projectId: "other-project" } });
  await click("Check handoff decision");
  await waitText("Could not confirm this handoff decision");
  expect(button("Accept handoff")?.disabled).toBe(true);
  expect(posts()).toHaveLength(1);
  await click("Check handoff decision");
  await waitText("Portal still lists the handoff as offered");
  expect(button("Accept handoff")?.disabled).toBe(true);
  fx.fresh.mockResolvedValueOnce({ handoff: accepted });
  const check = button("Check handoff decision");
  await act(async () => { check?.click(); check?.click(); });
  await waitText("No Agent run was started");
  expect(root.textContent).toContain("Casual");
  expect(button("Check handoff decision")).toBeUndefined();
  expect(posts()).toHaveLength(1);
  expect(fx.fresh.mock.calls.filter(([, route]) => route.endsWith("/handoffs/handoff"))).toEqual(Array.from({ length: 3 }, () =>
    ["GET", "/api/v1/portal/receipt-fixture/orgs/org/handoffs/handoff", undefined, { cache: "no-store" }]));
  expect(fx.openView).not.toHaveBeenCalled();
});

it("retires an old Portal handoff decision while refreshing its status", async () => {
  let finish!: (result: { received: RunHandoff[]; sent: RunHandoff[] }) => void;
  const pending = new Promise<{ received: RunHandoff[]; sent: RunHandoff[] }>(resolve => { finish = resolve; });
  await open(); await choose("Release notes");
  fx.request.mockImplementationOnce(() => pending);
  const accept = button("Accept handoff"), refresh = button("Refresh handoffs"), evidence = button("Shared test log");
  if (!accept || !refresh || !evidence) throw new Error("Missing current handoff controls");
  const reads = fx.request.mock.calls.filter(call => call[1] === "GET").length;
  await act(() => { refresh.click(); accept.click(); evidence.click(); refresh.click(); });
  expect(posts()).toEqual([]);
  expect(fx.go).not.toHaveBeenCalled();
  expect(fx.request.mock.calls.filter(call => call[1] === "GET")).toHaveLength(reads + 1);
  expect(button("Accept handoff")?.disabled).toBe(true);
  await act(async () => { finish({ received: [offer], sent: [] }); await pending; });
  await vi.waitFor(() => expect(button("Accept handoff")?.disabled).toBe(false));
  await click("Accept handoff");
  await waitText("No Agent run was started");
  expect(posts()).toHaveLength(1);
});

it("retires the received handoff decision as soon as the reviewer changes direction", async () => {
  await open(); await choose("Release notes");
  const accept = button("Accept handoff"), sent = button("Sent"), evidence = button("Shared test log");
  if (!accept || !sent || !evidence) throw new Error("Missing handoff controls");
  await act(async () => { sent.click(); accept.click(); evidence.click(); });
  expect(posts()).toEqual([]);
  expect(fx.go).not.toHaveBeenCalled();
  expect(button("Accept handoff")).toBeUndefined();
  await click("Received"); await choose("Release notes"); await click("Accept handoff");
  await waitText("No Agent run was started");
  expect(posts()).toEqual([["receipt-fixture", "POST", "/orgs/org/handoffs/handoff/accept", { version: 1 }]]);
});

it.each(["Accept handoff", "Withdraw offer"] as const)("does not post %s after a visible offer expires between clock ticks", async label => {
  if (label === "Withdraw offer") fx.user = "sender";
  await open();
  if (fx.user === "sender") await click("Sent");
  await choose("Release notes");
  expect(button(label)?.disabled).toBe(false);
  const clock = vi.spyOn(Date, "now").mockReturnValue(offer.expiresAt);
  try {
    await click(label);
    expect(posts()).toEqual([]);
    expect(root.textContent).toContain("Expired");
    expect(button(label)).toBeUndefined();
    expect(fx.openView).not.toHaveBeenCalled();
  } finally { clock.mockRestore(); }
});

it("can decline but cannot accept or see the title of evidence it cannot open", async () => {
  offer = { ...offer, evidence: [{ snapshotId: "hidden", title: "Private title", accessible: false }] };
  await open(); await choose("Release notes");
  expect(button("Accept handoff")?.disabled).toBe(true);
  expect(button("Decline handoff")?.disabled).toBe(false);
  expect(root.textContent).not.toContain("Private title");
  expect(posts()).toHaveLength(0);
});

it("shows the sender’s withdraw action rather than allowing them to accept their own offer", async () => {
  fx.user = "sender";
  await open(); await click("Sent"); await choose("Release notes");
  expect(button("Accept handoff")).toBeUndefined();
  await click("Withdraw offer"); await waitText("Withdrawn");
  expect(posts()).toEqual([["receipt-fixture", "POST", "/orgs/org/handoffs/handoff/withdraw", { version: 1 }]]);
});

it.each(["project", "evidence"] as const)("explains why the Agent preview is missing for an accepted handoff (%s)", async missing => {
  offer = { ...offer, status: "accepted", version: 2 };
  const originalWorkspaces = fx.workspaces;
  const originalEvidence = offer.evidence;
  if (missing === "project") fx.workspaces = [];
  else offer = { ...offer, evidence: originalEvidence.map(item => ({ ...item, accessible: false })) };
  const why = missing === "project"
    ? "Agent preview needs this project in your current workspace list."
    : "Agent preview needs access to all shared evidence. Refresh handoffs after access changes.";
  await open();
  await choose("Release notes");
  expect(root.textContent).toContain("No Agent run was started");
  expect(root.textContent).toContain(why);
  expect(button("Preview in Agent")).toBeUndefined();
  expect(fx.fresh).toHaveBeenCalledExactlyOnceWith("GET", "/api/v1/portal/receipt-fixture/orgs/org/handoffs", undefined, { cache: "no-store" });
  const initiallyRead = [["receipt-fixture", "GET", "/orgs/org/handoffs", undefined]];
  expect(fx.request.mock.calls).toEqual(initiallyRead);

  if (missing === "project") {
    fx.workspaces = originalWorkspaces;
    await open();
    expect(fx.fresh).toHaveBeenCalledTimes(1);
  } else {
    let finish!: (value: { received: RunHandoff[]; sent: RunHandoff[] }) => void;
    fx.fresh.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await click("Refresh handoffs");
    expect(root.textContent).not.toContain(why);
    expect(button("Preview in Agent")).toBeUndefined();
    await act(async () => finish({ received: [{ ...offer, evidence: originalEvidence }], sent: [] }));
    expect(fx.fresh).toHaveBeenCalledTimes(2);
  }
  await vi.waitFor(() => expect(button("Preview in Agent")?.disabled).toBe(false));
  expect(root.textContent).not.toContain(why);
  expect(fx.openView).not.toHaveBeenCalled();
  expect(fx.request.mock.calls).toEqual(initiallyRead);
});

it("records a free-text answer and opens a read-only Agent preview by scoped ID only", async () => {
  offer = { ...offer, decision: { question: "How should this read?", options: [] } };
  await open(); await choose("Release notes");
  const textarea = root.querySelector("textarea");
  if (!textarea) throw new Error("Missing optional answer");
  await act(async () => {
    textarea.value = "Keep it plain.";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    button("Accept handoff")?.click();
  });
  await waitText("Recorded decision:");
  expect(root.textContent).toContain("Keep it plain.");
  await click("Preview in Agent");
  expect(fx.openView).toHaveBeenCalledWith({
    app: "dev.mini.agent", view: "handoff-preview", slot: "pane", newInstance: true,
    context: { account: "receipt-fixture", workspace: "receipt-fixture/workspace", org: "org", project: "project" },
    params: { account: "receipt-fixture", org: "org", project: "project", handoffId: "handoff" },
  });
  expect(posts()).toHaveLength(1);
});

it("accepts a Portal handoff only with the finished composed answer", async () => {
  offer = { ...offer, decision: { question: "How should this read?", options: [] } };
  await open(); await choose("Release notes");
  const input = root.querySelector("textarea"), accept = button("Accept handoff");
  if (!input || !accept) throw new Error("Missing handoff answer controls");
  await act(async () => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.value = "mise";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    accept.click();
  });
  expect(posts()).toEqual([]);
  expect(button("Accept handoff")?.disabled).toBe(true);
  await act(() => {
    input.value = "見せてください";
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  await click("Accept handoff");
  await waitText("Recorded decision:");
  expect(posts()).toEqual([["receipt-fixture", "POST", "/orgs/org/handoffs/handoff/accept", { version: 1, choice: "見せてください" }]]);
});

it("clears Portal handoff content when the same account points to a new person", async () => {
  await open(); await choose("Release notes");
  const accept = button("Accept handoff");
  if (!accept) throw new Error("Missing previous account review");
  let next!: (r: { received: RunHandoff[]; sent: RunHandoff[] }) => void;
  const held = new Promise<{ received: RunHandoff[]; sent: RunHandoff[] }>(resolve => { next = resolve; });
  fx.request.mockImplementationOnce(() => held);
  try {
    fx.user = "second-reviewer";
    await open();
    expect(root.textContent).not.toContain("Release notes");
    expect(root.textContent).not.toContain("Shared test log");
    expect(fx.fresh.mock.calls).toHaveLength(2);
    expect(fx.fresh.mock.calls[1]).toEqual(["GET", "/api/v1/portal/receipt-fixture/orgs/org/handoffs", undefined, { cache: "no-store" }]);
    expect(button("Accept handoff")).toBeUndefined();
    await act(() => accept.click());
    expect(posts()).toEqual([]);
  } finally {
    await act(async () => { next({ received: [{ ...offer, id: "new-handoff", task: "New reviewer task", to: { id: "second-reviewer" } }], sent: [] }); await held; });
  }
  await waitText("New reviewer task");
  expect(root.textContent).not.toContain("Release notes");
});

it("never paints an earlier reviewer’s held list or wrong-person rows", async () => {
  let resolve!: (result: unknown) => void;
  fx.request.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  await open();
  const current = { ...offer, id: "current", to: { id: "second-reviewer" }, task: "Current reviewer task" };
  const wrongDirection = { ...offer, id: "wrong-direction", from: { id: "second-reviewer" }, task: "Wrong direction task" };
  fx.user = "second-reviewer";
  fx.request.mockResolvedValueOnce({ received: [offer, wrongDirection, current], sent: [] });
  try {
    await open();
    await waitText("Current reviewer task");
  } finally {
    await act(async () => resolve({ received: [offer], sent: [] }));
  }
  expect(root.textContent).toContain("Current reviewer task");
  expect(root.textContent).not.toContain("Release notes");
  expect(root.textContent).not.toContain("Wrong direction task");
  expect(posts()).toEqual([]);
});

it("does not call a previously empty direction empty until the deliberate refresh settles", async () => {
  fx.request.mockResolvedValueOnce({ received: [], sent: [] });
  await open();
  await waitText("Nothing handed over");
  const sent = { ...offer, from: offer.to, to: offer.from, task: "Review the updated notes" };
  let finish!: (rows: { received: RunHandoff[]; sent: RunHandoff[] }) => void;
  const held = new Promise<{ received: RunHandoff[]; sent: RunHandoff[] }>(resolve => { finish = resolve; });
  fx.request.mockImplementationOnce(() => held);
  try {
    await click("Refresh handoffs");
    await waitText("Checking received handoffs…");
    expect(root.textContent).not.toContain("Nothing handed over");
    await click("Sent");
    await waitText("Checking sent handoffs…");
    expect(root.textContent).not.toContain("Nothing handed over");
  } finally {
    await act(async () => { finish({ received: [], sent: [sent] }); await held; });
  }
  await waitText("Review the updated notes");
  expect(root.textContent).not.toContain("Checking sent handoffs…");
  await click("Received");
  await waitText("Nothing handed over");
  expect(fx.request.mock.calls).toEqual([
    ["receipt-fixture", "GET", "/orgs/org/handoffs", undefined],
    ["receipt-fixture", "GET", "/orgs/org/handoffs", undefined],
  ]);
  expect(posts()).toEqual([]);
});

it("keeps refused Portal handoffs hidden until Retry has a fresh list", async () => {
  await open(); await choose("Release notes");
  fx.request.mockRejectedValueOnce(Object.assign(new Error("Handoff read refused"), { code: "forbidden" }));
  await click("Refresh handoffs");
  await vi.waitFor(() => expect(button("Try again")).toBeDefined());
  expect(root.textContent).not.toContain("Release notes");
  let finish!: (r: { received: RunHandoff[]; sent: RunHandoff[] }) => void;
  const held = new Promise<{ received: RunHandoff[]; sent: RunHandoff[] }>(resolve => { finish = resolve; });
  fx.request.mockImplementationOnce(() => held);
  try {
    await click("Try again");
    expect(root.textContent).not.toContain("Release notes");
    expect(root.textContent).not.toContain("Shared test log");
    expect(button("Accept handoff")).toBeUndefined();
    expect(root.textContent).not.toContain("Nothing handed over");
  } finally {
    await act(async () => { finish({ received: [{ ...offer, id: "new-handoff", task: "Current handoff" }], sent: [] }); await held; });
  }
  await waitText("Current handoff");
  expect(posts()).toEqual([]);
});

it.each([false, true])("recovers only the same handoff response after a temporary list failure (refused: %s)", async refused => {
  offer = { ...offer, decision: { question: "Which part needs an update?", options: [] } };
  await open(); await choose("Release notes");
  const input = () => root.querySelector("textarea");
  const type = (value: string) => {
    const field = input();
    if (!field) throw new Error("Missing handoff answer");
    field.value = value; field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(() => type("Use the confirmed meeting outline."));
  await select(0, "next");
  await act(() => {
    input()?.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    type("unfinished");
  });
  fx.request.mockRejectedValueOnce(refused ? { code: "forbidden", status: 403, message: "Fixture review refused" }
    : new Error("Simulated handoff outage"));
  await click("Refresh handoffs");
  await vi.waitFor(() => expect(button("Try again")).toBeDefined());
  expect(input()).toBeNull();
  expect(button("Accept handoff")).toBeUndefined();
  await click("Try again");
  await vi.waitFor(() => expect(input()).not.toBeNull());
  expect(input()?.value, "Same handoff review should recover the last finished answer").toBe(refused ? "" : "Use the confirmed meeting outline.");
  expect(root.querySelector("select")?.value).toBe(refused ? "" : "next");
  expect(posts()).toEqual([]);

  offer = { ...offer, version: 2 };
  await click("Refresh handoffs");
  await vi.waitFor(() => expect(input()?.value).toBe(""));
  expect(root.querySelector("select")?.value).toBe("");
  expect(posts()).toEqual([]);
});

it("patches only the acknowledged Portal handoff without undoing a newer list refresh", async () => {
  const unrelated: RunHandoff = { ...offer, id: "unrelated", task: "Older teammate handoff" };
  const newest: RunHandoff = { ...unrelated, task: "Updated teammate handoff", version: 2 };
  fx.request.mockImplementationOnce(async () => ({ received: [offer, unrelated], sent: [] }));
  await open(); await choose("Release notes");
  const receipt: RunHandoff = { ...offer, status: "accepted", version: 2 };
  let finish!: (r: { handoff: RunHandoff }) => void;
  const held = new Promise<{ handoff: RunHandoff }>(resolve => { finish = resolve; });
  fx.request.mockImplementationOnce(() => held);
  try {
    await click("Accept handoff");
    expect(posts()).toHaveLength(1);
    fx.request.mockImplementationOnce(async () => ({ received: [offer, newest], sent: [] }));
    await click("Refresh handoffs");
    await waitText("Updated teammate handoff");
  } finally {
    await act(async () => { finish({ handoff: receipt }); await held; });
  }
  await waitText("No Agent run was started");
  expect(root.textContent).toContain("Updated teammate handoff");
  expect(root.textContent).not.toContain("Older teammate handoff");
  expect(posts()).toHaveLength(1);
});

it("opens only one read-only Agent preview while the first open is pending", async () => {
  offer = { ...offer, status: "accepted", version: 2 };
  await open(); await choose("Release notes");
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  fx.openView.mockReturnValueOnce(held);
  const preview = button("Preview in Agent");
  if (!preview) throw new Error("Missing Agent preview control");
  try {
    await act(() => { preview.click(); preview.click(); });
    expect(fx.openView).toHaveBeenCalledTimes(1);
    expect(button("Opening Agent preview…")?.disabled).toBe(true);
    expect(posts()).toEqual([]);
  } finally { await act(async () => { finish(); await held; }); }
  await vi.waitFor(() => expect(button("Preview in Agent")?.disabled).toBe(false));
  expect(fx.openView.mock.calls[0]?.[0]).toMatchObject({ view: "handoff-preview", params: { handoffId: offer.id } });
});

// Opt-in: render the actual review UI against a disposable Portal binary and two independently signed-in people.
// MINI_P43_FIXTURE_BINARY=/absolute/path/to/mini pnpm --filter @mini-app/portal exec vitest run src/handoff-review-ui.test.ts
const binary = process.env.MINI_P43_FIXTURE_BINARY;
it.skipIf(!binary)("records one receipt and refreshes a losing decision against a real Portal", async () => {
  if (!binary) throw new Error("Missing fixture binary");
  const dir = await mkdtemp(join(tmpdir(), "mini-handoff-review-"));
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("Fixture did not get a TCP port");
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  const origin = `http://127.0.0.1:${address.port}/portal/v1`;
  const child = spawn(binary, ["portal", "--closed", "--data", join(dir, "portal"), "--listen", `127.0.0.1:${address.port}`], {
    cwd: dir, env: { PATH: "/usr/bin:/bin", HOME: dir, MINI_HOME: dir, MINI_SHELL_ENV: "0", MINI_KEYSTORE: "keyfile" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let setupCode: string | undefined;
  let output = "";
  child.stdout?.on("data", (data) => { output += String(data); setupCode = /Setup code:\s*([\w-]+)/.exec(output)?.[1]; });
  child.stderr?.resume();
  try {
    await vi.waitFor(() => expect(Boolean(setupCode)).toBe(true), { timeout: 4000 });
    async function call(method: string, path: string, token?: string, body?: unknown) {
      const response = await fetch(origin + path, {
        method, signal: AbortSignal.timeout(4000), headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body == null ? undefined : JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) throw Object.assign(new Error(data.error?.message ?? "Fixture response failed."), data.error, { status: response.status });
      return data;
    }
    const password = () => randomBytes(24).toString("base64url");
    const sender = await call("POST", "/auth/register", undefined, { email: "sender@fixture.test", name: "Sender", password: password(), setupCode });
    fx.org = (await call("POST", "/orgs", sender.token, { name: "Mini fixture", slug: "handoffs" })).org.id;
    const ws = (await call("POST", `/orgs/${fx.org}/workspaces`, sender.token, { name: "Team" })).workspace.id;
    const project = (await call("POST", `/workspaces/${ws}/projects`, sender.token, { name: "Release" })).project.id;
    const invite = await call("POST", `/orgs/${fx.org}/invites`, sender.token, { email: "recipient@fixture.test", role: "member", workspaceIds: [ws] });
    const recipient = await call("POST", "/auth/register", undefined, { email: "recipient@fixture.test", name: "Recipient", password: password(), inviteToken: invite.token });
    fx.user = recipient.user.id;
    await call("PUT", `/projects/${project}/members`, sender.token, { members: [
      { userId: sender.user.id, role: "manager" }, { userId: recipient.user.id, role: "member" },
    ] });
    const versioned = `/orgs/${fx.org}/handoffs`;
    const send = (run: string, title: string) => call("POST", versioned, sender.token, {
      runId: run, projectId: project, toUserId: recipient.user.id,
      summary: { task: title, completedSteps: [{ id: "done", title: "Read tests" }], evidence: [], decision: { question: "What tone?", options: ["Formal", "Casual"] },
        nextSteps: [{ id: "next", title: "Draft notes" }], localOnlySteps: [{ id: "local", title: "Open owner worktree" }] },
    }).then((x) => x.handoff);
    const good = await send("run_fixture_1", "Release notes for Friday");
    const race = await send("run_fixture_2", "Release notes for Monday");
    const declined = await send("run_fixture_3", "Release notes for Tuesday");
    fx.request.mockReset().mockImplementation((account: string, method: string, path: string, body?: unknown) => {
      if (account !== fx.account) throw new Error("Unexpected account");
      return call(method, path, recipient.token, body);
    });
    await open(); await choose("Release notes for Friday");
    await select(0, "Formal"); await select(1, "next");
    await click("Accept handoff"); await waitText("No Agent run was started");
    const accepted = (await call("GET", `${versioned}/${good.id}`, sender.token)).handoff;
    expect({ status: accepted.status, choice: accepted.choice, next: accepted.continueStep, by: accepted.decidedBy.id }).toEqual({
      status: "accepted", choice: "Formal", next: "next", by: recipient.user.id,
    });
    await choose("Release notes for Monday");
    await call("POST", `${versioned}/${race.id}/withdraw`, sender.token, { version: race.version });
    await click("Accept handoff");
    await waitText("Withdrawn");
    expect(button("Accept handoff")).toBeUndefined();
    expect(posts().map((c) => c[2])).toEqual([`${versioned}/${good.id}/accept`, `${versioned}/${race.id}/accept`]);
    const final = (await call("GET", `${versioned}/${race.id}`, recipient.token)).handoff;
    expect(final.status).toBe("withdrawn");
    await choose("Release notes for Tuesday");
    await click("Decline handoff");
    await waitText("Declined");
    const dropped = (await call("GET", `${versioned}/${declined.id}`, sender.token)).handoff;
    expect(dropped.status).toBe("declined");
    expect(dropped.decidedBy.id).toBe(recipient.user.id);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      await exited;
    }
    await rm(dir, { recursive: true, force: true });
  }
}, 15000);

it("distinguishes same-title run handoffs using only the current unambiguous project directory", async () => {
  const other: RunHandoff = { ...offer, id: "other", projectId: "peer-project" };
  const unresolved: RunHandoff = { ...offer, id: "unresolved", projectId: "unlisted" };
  fx.workspaces = [...fx.workspaces, { id: "peer-workspace", name: "Reference", role: "viewer",
    projects: [{ id: "acct/peer-project", name: "Review", role: "viewer" }] }];
  fx.fresh.mockResolvedValueOnce({ received: [offer, other, unresolved], sent: [] });
  await open();
  await waitText("Release notes");
  const choices = [...root.querySelectorAll<HTMLButtonElement>("button.portal-rowbtn")];
  expect(choices).toHaveLength(3);
  expect(choices.map(b => b.textContent)).toEqual([
    expect.stringContaining("Platform › Review"),
    expect.stringContaining("Reference › Review"),
    expect.stringContaining("Project not confirmed in your current list"),
  ]);
  await act(() => choices[1]!.click());
  expect(root.textContent).toMatch(/Reference › Review · Respond by/);
  expect(root.textContent).not.toMatch(/Platform › Review · Respond by/);

  // The same active view receives a directory that no longer resolves the selected project uniquely.
  fx.workspaces = [fx.workspaces[0]!, ...[1, 2].map(index => ({
    id: `different-workspace-${index}`, name: `Do not guess ${index}`, role: "viewer",
    projects: [{ id: index === 1 ? "peer-project" : "acct/peer-project", name: "Review", role: "viewer" }],
  }))];
  await open();
  expect(root.textContent).toMatch(/Project not confirmed in your current list · Respond by/);
  expect(root.textContent).not.toContain("Do not guess");
  expect(root.textContent).not.toContain("Reference › Review");
  expect(fx.fresh).toHaveBeenCalledExactlyOnceWith("GET", "/api/v1/portal/receipt-fixture/orgs/org/handoffs", undefined, { cache: "no-store" });
  expect(fx.request).not.toHaveBeenCalled();
  expect(fx.go).not.toHaveBeenCalled();
});

it("takes a focused keyboard activation to the exact inline handoff review, but leaves pointer and unfocused clicks alone", async () => {
  fx.request.mockResolvedValueOnce({ received: [offer, { ...offer, id: "next-offer", task: "Next release" }], sent: [] });
  document.body.append(root);
  try {
    await open();
    await waitText("Next release");
    const [first, next] = root.querySelectorAll<HTMLButtonElement>("button.portal-rowbtn");
    if (!first || !next) throw new Error("missing handoff rows");
    const activate = async (row: HTMLButtonElement, detail: number) => {
      await act(() => { row.dispatchEvent(new MouseEvent("click", { bubbles: true, detail })); });
    };
    first.focus();
    await activate(first, 0);
    expect(document.activeElement).toBe(root.querySelector('h3 [tabindex="-1"]'));
    expect(document.activeElement?.textContent).toBe("Release notes");

    next.focus();
    await activate(next, 1);
    expect(document.activeElement).toBe(next);
    expect(next.getAttribute("aria-current")).toBe("true");
    const refresh = button("Refresh handoffs");
    refresh?.focus();
    await activate(first, 0);
    expect(document.activeElement).toBe(refresh);
    expect(first.getAttribute("aria-current")).toBe("true");

    // An immediate second activation must not focus the outgoing review before the new one renders.
    next.focus();
    await act(() => {
      const click = () => next.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
      click();
      click();
      expect(document.activeElement).toBe(next);
    });
    expect(document.activeElement?.textContent).toBe("Next release");
    expect(fx.request.mock.calls).toEqual([["receipt-fixture", "GET", "/orgs/org/handoffs", undefined]]);
  } finally {
    root.remove();
  }
});
