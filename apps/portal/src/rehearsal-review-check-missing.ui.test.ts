// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { agentRehearsalConfig } from "@mini/types";
import { AgentRehearsalReview } from "./sections/AgentRehearsalReview";
import { clearPortalGetCache } from "./portal";

const fx = vi.hoisted(() => ({ receipt: undefined as unknown, request: vi.fn() }));
vi.mock("./host", async original => ({ ...await original<typeof import("./host")>(),
  mini: { context: { workspace: "fixture-host" }, portal: { request: fx.request }, kv: {
    get: async () => fx.receipt,
    compareExchange: async (_key: string, previous: unknown, next: unknown) => {
      if (JSON.stringify(fx.receipt) !== JSON.stringify(previous)) return false;
      fx.receipt = next;
      return true;
    },
  } },
}));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(), getAccount: () => "fixture" }));

it("keeps an uncertain review read-only if another window removed its local receipt", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const row = { id: "asr_fixture", service: { id: "svc", name: "Fixture rehearsal", revision: 1 }, decision: null, publishedAt: 1, otherWorkspaceName: "Engineering" };
  const publication = { ...row, published: true, portalVerifiedReplay: false, failed: false, incomplete: false,
    author: { id: "author", name: "Author" }, reviewer: { id: "reviewer", name: "Reviewer" },
    providerWorkspace: { id: "eng", name: "Engineering" }, reviewerWorkspace: { id: "ops", name: "Operations" },
    comparisonDigest: "a".repeat(64), reviewBinding: "b".repeat(64),
    comparison: { fixtureDigest: "c".repeat(64), names: { current: "standard", candidate: "codex-wire" },
      configs: { current: agentRehearsalConfig("standard"), candidate: agentRehearsalConfig("codex-wire") }, rows: [] } };
  const decision = { publicationId: row.id, reviewBinding: publication.reviewBinding, reviewer: publication.reviewer,
    decision: "acknowledge", recordedAt: 2 };
  let recorded = false;
  fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method === "POST") throw { code: "network_error", status: 0, message: "Fixture lost reply" };
    if (path.endsWith(row.id)) return { publication, decision: recorded ? decision : null };
    return { rehearsals: [row], nextBefore: null };
  });
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim().startsWith(label));
  const click = async (label: string) => {
    await vi.waitFor(() => expect(button(label)?.disabled).toBe(false));
    await act(() => { button(label)?.click(); });
  };
  try {
    await act(() => render(h(AgentRehearsalReview, { account: "fixture", person: "reviewer", workspace: "ops", workspaceName: "Operations", canReceive: true, onClose: vi.fn() }), root));
    await click("Open Fixture rehearsal");
    await click("Acknowledge");
    await click("Confirm decision");
    await vi.waitFor(() => expect(root.textContent).toContain("Decision not confirmed"));
    expect(fx.receipt).toBeDefined();
    fx.receipt = undefined; // Another window no longer has the saved local check.
    await click("Check whether the decision was saved");
    await vi.waitFor(() => expect(root.textContent).toContain("The original request might still arrive"));
    expect(button("Acknowledge")).toBeUndefined();
    expect(button("Request changes")).toBeUndefined();
    expect(button("Stop checking this decision")).toBeUndefined();
    recorded = true;
    await click("Check whether the decision was saved");
    await vi.waitFor(() => expect(root.textContent).toContain("Acknowledged"));
    expect(fx.request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
    expect(fx.request.mock.calls.filter(([, method, path]) => method === "GET" && path.endsWith(row.id))).toEqual(
      Array.from({ length: 3 }, () => ["fixture", "GET", `/agent-service-rehearsals/${row.id}`, undefined]),
    );
  } finally {
    await act(() => render(null, root));
    root.remove();
    fx.request.mockReset();
    fx.receipt = undefined;
  }
});

it("keeps the current rehearsal page and retries the same cursor after an older page fails", async () => {
  clearPortalGetCache("fixture");
  const root = document.body.appendChild(document.createElement("div"));
  const row = { id: "asr_latest", service: { id: "svc", name: "Latest collaboration rehearsal", revision: 2 }, decision: null, publishedAt: 1, otherWorkspaceName: "Engineering" };
  const older = { ...row, id: "asr_older", service: { ...row.service, name: "Older collaboration rehearsal", revision: 1 } };
  const olderReads: string[] = [];
  fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
    expect(method).toBe("GET");
    if (!path.includes("before=")) return { rehearsals: [row], nextBefore: "fixture-page" };
    olderReads.push(path);
    if (olderReads.length === 1) throw { code: "network_error", status: 0, message: "Fixture older page unavailable" };
    return { rehearsals: [older], nextBefore: null };
  });
  const button = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Older rehearsals");
  try {
    await act(() => render(h(AgentRehearsalReview, { account: "fixture", person: "reviewer", workspace: "ops", workspaceName: "Operations", canReceive: true, onClose: vi.fn() }), root));
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
    await act(() => button()?.click());
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("Fixture older page unavailable"));
    expect(root.textContent).toContain("Latest collaboration rehearsal");
    expect(button()?.disabled).toBe(false);
    await act(() => button()?.click());
    await vi.waitFor(() => expect(root.textContent).toContain("Older collaboration rehearsal"));
    expect(root.textContent).not.toContain("Latest collaboration rehearsal");
    expect(olderReads).toHaveLength(2);
    expect(olderReads[0]).toContain("before=fixture-page");
    expect(olderReads[1]).toBe(olderReads[0]);
    expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  } finally {
    await act(() => render(null, root));
    root.remove();
    fx.request.mockReset();
  }
});

it("sends only the finished feedback when a rehearsal reviewer is composing text", async () => {
  clearPortalGetCache("fixture");
  const root = document.body.appendChild(document.createElement("div"));
  const row = { id: "asr_feedback", service: { id: "svc", name: "Composition rehearsal", revision: 1 }, decision: null, publishedAt: 1, otherWorkspaceName: "Engineering" };
  const publication = { ...row, published: true, portalVerifiedReplay: false, failed: false, incomplete: false,
    author: { id: "author", name: "Author" }, reviewer: { id: "reviewer", name: "Reviewer" },
    providerWorkspace: { id: "eng", name: "Engineering" }, reviewerWorkspace: { id: "ops", name: "Operations" },
    comparisonDigest: "a".repeat(64), reviewBinding: "b".repeat(64),
    comparison: { fixtureDigest: "c".repeat(64), names: { current: "standard", candidate: "codex-wire" },
      configs: { current: agentRehearsalConfig("standard"), candidate: agentRehearsalConfig("codex-wire") }, rows: [] } };
  fx.request.mockImplementation(async (_account: string, method: string, path: string, body) => {
    if (method === "POST") return { decision: { ...body, publicationId: row.id, reviewer: publication.reviewer, recordedAt: 2 } };
    if (path.endsWith(row.id)) return { publication, decision: null, feedbackVersion: 1 };
    return { rehearsals: [row], nextBefore: null };
  });
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim().startsWith(label));
  const click = async (label: string) => {
    await vi.waitFor(() => expect(button(label)?.disabled).toBe(false));
    await act(() => { button(label)?.click(); });
  };
  const sends = () => fx.request.mock.calls.filter(([, method]) => method === "POST");
  try {
    await act(() => render(h(AgentRehearsalReview, { account: "fixture", person: "reviewer", workspace: "ops", workspaceName: "Operations", canReceive: true, onClose: vi.fn() }), root));
    await click("Open Composition rehearsal");
    await click("Request changes");
    const textarea = root.querySelector("textarea");
    const confirm = button("Confirm decision");
    if (!textarea || !confirm) throw new Error("Missing review composer");
    await act(() => {
      textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      textarea.value = "確";
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      confirm.click();
    });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    expect(sends()).toHaveLength(0);
    expect(confirm.disabled).toBe(true);
    await act(() => {
      textarea.value = "確認をお願いします";
      textarea.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    });
    await act(() => { confirm.click(); confirm.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Changes requested"));
    expect(sends()).toEqual([["fixture", "POST", "/agent-service-rehearsals/asr_feedback/decision",
      { decision: "request_changes", feedback: "確認をお願いします", reviewBinding: publication.reviewBinding }]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    fx.request.mockReset();
    fx.receipt = undefined;
  }
});
