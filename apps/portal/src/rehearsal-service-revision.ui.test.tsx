// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { agentRehearsalConfig } from "@mini/types";
import { PortalError } from "./host";
import { agentRehearsals, agentServices, clearPortalGetCache, setAccount, withFreshPortalReads, type OpenRehearsal } from "./portal";
import { AgentRehearsalReview } from "./sections/AgentRehearsalReview";

const must = <T,>(value: T | null | undefined, what: string): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

const fx = vi.hoisted(() => ({
  request: vi.fn(), context: { workspace: "fixture-host" },
  kv: { get: vi.fn(async () => undefined), compareExchange: vi.fn(async () => true) },
}));
vi.mock("@mini/sdk", async original => ({
  ...(await original<object>()), mini: { context: fx.context, kv: fx.kv, portal: { request: fx.request } },
}));
const root = document.body.appendChild(document.createElement("div"));
const panel = () => root.querySelector('[aria-label="Opened rehearsal"]');
const status = () => panel()?.querySelector('[aria-label="Service revision"] [role="status"]')?.textContent;
const button = (label: string | RegExp) => [...root.querySelectorAll("button")].find(b =>
  label instanceof RegExp ? label.test(b.textContent ?? "") : b.textContent?.trim() === label);
const checkLabel = "Check service revision";
const click = async (label: string | RegExp) => {
  await vi.waitFor(() => expect(button(label)?.disabled, String(label)).toBe(false));
  await act(async () => button(label)?.click());
};
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};

const publication = {
  id: "asr_closed_release", service: { id: "svc_release", name: "Release checks", revision: 1 },
  author: { id: "author", name: "Alice" }, reviewer: { id: "reviewer", name: "Bob" },
  providerWorkspace: { id: "eng", name: "Engineering" }, reviewerWorkspace: { id: "ops", name: "Operations" },
  published: true, publishedAt: 1700000000000, comparisonDigest: "a".repeat(64), reviewBinding: "c".repeat(64),
  portalVerifiedReplay: false, failed: false, incomplete: false,
  comparison: {
    kind: "mini.agent.shadow-review.v1",
    fixtureDigest: "b".repeat(64), names: { current: "standard", candidate: "codex-wire" },
    configs: { current: agentRehearsalConfig("standard"), candidate: agentRehearsalConfig("codex-wire") }, rows: [],
  },
} satisfies OpenRehearsal["publication"];
const decision = {
  publicationId: publication.id, reviewBinding: publication.reviewBinding,
  reviewer: publication.reviewer, decision: "acknowledge" as const, recordedAt: 1700000001000,
};
const snapshotPath = `/agent-service-rehearsals/${publication.id}`;
const offerPath = (workspace: string) => `/workspaces/${workspace}/agent-services`;
const listing = (revision: number, id = publication.service.id, team = publication.providerWorkspace.id) => ({
  id, revision, name: publication.service.name, team: { id: team }, retired: false,
});
const decoy = listing(99, "same_title_other_service");
const fixture = () => {
  let card: OpenRehearsal = { publication, decision, feedbackVersion: 1 };
  let directory: unknown = { offered: [decoy, listing(1)] };
  let cardError: unknown;
  let heldCard: Promise<OpenRehearsal> | undefined;
  let directoryError: unknown;
  fx.request.mockImplementation(async (_account, method, path: string) => {
    expect(method).toBe("GET");
    if (path === snapshotPath) {
      if (cardError) throw cardError;
      return heldCard ?? card;
    }
    if (path === offerPath("ops") || path === offerPath("eng")) {
      if (directoryError) throw directoryError;
      return await directory;
    }
    if (path.startsWith("/workspaces/") && path.includes("/agent-service-rehearsals?")) {
      return { nextBefore: null, rehearsals: [{ ...publication, decision: card.decision?.decision ?? null,
        otherWorkspaceName: "The other team", digestHint: publication.comparisonDigest.slice(0, 12) }] };
    }
    throw new Error(`Unexpected fixture path: ${path}`);
  });
  return {
    setDirectory(value: unknown) { directoryError = undefined; directory = value; },
    refuseDirectory() { directoryError = new PortalError("not_found", "Directory unavailable.", 404); },
    setCard(value: OpenRehearsal) { card = value; },
    holdCard(value: Promise<OpenRehearsal>) { heldCard = value; },
    denyCard() { cardError = new PortalError("not_found", "Rehearsal unavailable.", 404); },
  };
};
const show = async (direction: "received" | "sent", onClose = vi.fn()) => {
  const isReceived = direction === "received";
  const account = isReceived ? "receiver" : "sender";
  const person = isReceived ? "reviewer" : "author";
  const workspace = isReceived ? "ops" : "eng";
  setAccount(account);
  await act(async () => {
    render(h(AgentRehearsalReview, { key: account, account, person, workspace, workspaceName: workspace,
      canReceive: isReceived, onClose }), root);
  });
  await click(/Open Release checks/);
};
const reads = (path: string) => fx.request.mock.calls.filter(c => c[2] === path);

beforeEach(() => { clearPortalGetCache(); fx.request.mockReset(); fx.kv.get.mockClear(); fx.kv.compareExchange.mockClear(); });
afterEach(() => { render(null, root); setAccount(""); clearPortalGetCache(); });

it("checks only the received service, refreshing the exact old comparison without changing its acknowledgment", async () => {
  const state = fixture();
  await show("received");
  expect(reads(offerPath("ops"))).toHaveLength(0);
  expect(status()).toBeUndefined();
  const first = deferred<unknown>();
  state.setDirectory(first.promise);
  await vi.waitFor(() => expect(button(checkLabel)?.disabled).toBe(false));
  const check = must(button(checkLabel), "check");
  await act(() => { check.click(); check.click(); });
  expect(status()).toBe("Checking service listing…");
  expect(button("Close")?.disabled).toBe(false);
  expect(reads(offerPath("ops"))).toHaveLength(1);
  expect(panel()?.textContent).toContain("Acknowledged");
  await act(async () => first.resolve({ offered: [decoy, listing(1)] }));
  await vi.waitFor(() => expect(status()).toBe("Current in your directory at this check."));
  expect(reads(snapshotPath)).toHaveLength(2);

  const second = deferred<unknown>();
  state.setDirectory(second.promise);
  await click(checkLabel);
  expect(status()).toBe("Checking service listing…");
  await act(async () => second.resolve({ offered: [decoy, listing(2)] }));
  await vi.waitFor(() => expect(status()).toBe("Historical: your directory lists a newer service revision."));
  expect(panel()?.textContent).toContain("Release checks · revision 1");
  expect(panel()?.textContent).toContain(publication.comparisonDigest.slice(0, 16));
  expect(panel()?.textContent).toContain("Acknowledged");
  expect(panel()?.textContent).not.toContain(decoy.id);
  expect(fx.request.mock.calls.filter(c => c[1] !== "GET")).toEqual([]);
  expect(reads(offerPath("ops"))).toHaveLength(2);
  expect(reads(snapshotPath)).toHaveLength(3);
  expect(fx.kv.compareExchange).not.toHaveBeenCalled();
});

it("uses only the sender’s visible managed listing and refuses absent, conflicting and wrong-team evidence", async () => {
  const state = fixture();
  await show("sent");
  for (const directory of [
    { canManage: false, managed: [listing(2)], offered: [listing(2)] },
    { canManage: true, managed: [decoy, listing(2, publication.service.id, "another_team")] },
    { canManage: true, managed: [listing(1), listing(2)] },
    { canManage: true, managed: [{ ...listing(2), revision: "2" }] },
    { canManage: true, managed: [{ ...listing(2), retired: true }] },
  ]) {
    state.setDirectory(directory);
    await click(checkLabel);
    await vi.waitFor(() => expect(status()).toBe("Service revision could not be verified."));
    expect(panel()?.textContent).toContain("Acknowledged");
  }
  state.setDirectory({ canManage: true, offered: [decoy], managed: [listing(2)] });
  await click(checkLabel);
  await vi.waitFor(() => expect(status()).toBe("Historical: your directory lists a newer service revision."));
  expect(reads(offerPath("eng"))).toHaveLength(6);
  expect(reads(offerPath("ops"))).toHaveLength(0);
  expect(fx.request.mock.calls.every(c => c[1] === "GET")).toBe(true);
});

it("does not move a held check across teardown and re-open under a different teammate", async () => {
  const state = fixture();
  const late = deferred<unknown>();
  state.setDirectory(late.promise);
  await show("received");
  await click(checkLabel);
  await vi.waitFor(() => expect(reads(offerPath("ops"))).toHaveLength(1));
  await show("sent"); // normal opener remounts on the account/workspace/person key.
  expect(status()).toBeUndefined();
  await act(async () => late.resolve({ offered: [listing(2)] }));
  expect(status()).toBeUndefined();
  expect(reads(snapshotPath)).toHaveLength(2);
});

it("shows an unverified service without clearing feedback, but closes the exact review after a fresh access refusal", async () => {
  const state = fixture();
  state.setCard({ publication, decision: null, feedbackVersion: 1 });
  state.refuseDirectory();
  await show("received");
  await click("Request changes");
  const feedback = panel()?.querySelector("textarea");
  expect(feedback).not.toBeNull();
  const feedbackBox = must(feedback, "feedback textarea");
  await act(() => {
    feedbackBox.value = "Continue to review these offline results.";
    feedbackBox.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(checkLabel);
  await vi.waitFor(() => expect(status()).toBe("Service revision could not be verified."));
  expect(panel()?.querySelector("textarea")?.value).toBe("Continue to review these offline results.");

  state.setDirectory({ offered: [listing(2)] });
  state.denyCard();
  await click(checkLabel);
  await vi.waitFor(() => expect(panel()).toBeNull());
  expect(root.textContent).toContain("Rehearsal unavailable.");
  expect(root.textContent).not.toContain("Historical:");
  expect(root.textContent).not.toContain(publication.comparisonDigest.slice(0, 16));
  expect(fx.request.mock.calls.every(c => c[1] === "GET")).toBe(true);
  expect(fx.kv.compareExchange).not.toHaveBeenCalled();
});


it("does not apply a valid directory result to a freshly mismatched rehearsal", async () => {
  const state = fixture();
  state.setDirectory({ offered: [listing(2)] });
  await show("received");
  state.setCard({ publication: { ...publication, reviewBinding: "d".repeat(64) }, decision });
  await click(checkLabel);
  await vi.waitFor(() => expect(status()).toBe("Service revision could not be verified."));
  expect(panel()?.textContent).toContain("Acknowledged");
  expect(panel()?.textContent).not.toContain("Historical:");
  expect(reads(snapshotPath)).toHaveLength(2);
  expect(fx.request.mock.calls.every(c => c[1] === "GET")).toBe(true);
});

it("starts a new service directory read on the click even when the same GET was already pending", async () => {
  const state = fixture();
  await show("received");
  const prior = deferred<unknown>();
  state.setDirectory(prior.promise);
  const pending = agentServices.list("receiver", "ops");
  try {
    expect(reads(offerPath("ops"))).toHaveLength(1);
    state.setDirectory({ offered: [listing(2)] });
    await click(checkLabel);
    await vi.waitFor(() => expect(reads(offerPath("ops"))).toHaveLength(2));
    await vi.waitFor(() => expect(status()).toBe("Historical: your directory lists a newer service revision."));
    expect(reads(snapshotPath)).toHaveLength(2);
  } finally {
    await act(async () => { prior.resolve({ offered: [listing(1)] }); await pending; });
  }
  expect(status()).toBe("Historical: your directory lists a newer service revision.");
  expect(panel()?.textContent).toContain("Acknowledged");
  expect(fx.request.mock.calls.every(c => c[0] === "receiver" && c[1] === "GET")).toBe(true);
});

it("rechecks access after the click rather than sharing an older authorized rehearsal GET", async () => {
  const state = fixture();
  state.setDirectory({ offered: [listing(2)] });
  await show("received");
  const prior = deferred<OpenRehearsal>();
  state.holdCard(prior.promise);
  // Keep the ordinary exact read pending even though the initial open already cached this response.
  const pending = withFreshPortalReads(() => agentRehearsals.open("receiver", publication.id));
  try {
    expect(reads(snapshotPath)).toHaveLength(2);
    state.denyCard();
    await click(checkLabel);
    await vi.waitFor(() => expect(reads(snapshotPath)).toHaveLength(3));
    await vi.waitFor(() => expect(panel()).toBeNull());
    expect(root.textContent).toContain("Rehearsal unavailable.");
  } finally {
    await act(async () => { prior.resolve({ publication, decision }); await pending; });
  }
  expect(panel()).toBeNull();
  expect(root.textContent).not.toContain("Historical:");
  expect(root.textContent).not.toContain(publication.comparisonDigest.slice(0, 16));
  expect(fx.request.mock.calls.every(c => c[0] === "receiver" && c[1] === "GET")).toBe(true);
  expect(fx.kv.compareExchange).not.toHaveBeenCalled();
});
