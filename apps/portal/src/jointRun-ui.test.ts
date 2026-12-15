// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { Gateway } from "./sections/Gateway";
import { JointRuns } from "./sections/JointRuns";
import { JointRows } from "./sections/ApprovalsQueue";
import type { JointRun } from "./jointRun";
import { setAccount, clearPortalGetCache } from "./portal";
import { PortalError } from "./host";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";

type Fixture = Awaited<ReturnType<typeof guardedHostFixture>>;
type Host = Awaited<ReturnType<Fixture["open"]>>;
type Kv = Awaited<ReturnType<Host["appKv"]>>;
const fixtures: Fixture[] = [];
type Reply = { jointRun?: { events: { kind: string; by: string }[] }; jointRuns?: { settlementReview?: unknown }[] };

const fx = vi.hoisted(() => ({ request: vi.fn(), get: vi.fn(), saved: new Map<string, unknown>(), context: { workspace: "joint-fixture" }, device: {} as { kv?: Kv }, account: "requester", org: "org", person: "asker", reviewId: undefined as string | undefined, go: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({ account: fx.account, org: { id: fx.org }, me: { user: { id: fx.person } }, role: "member", nav:{ params:{ jointRun:fx.reviewId } }, go:fx.go, isOperator: false, nameOf: (id: string) => id }) }));
vi.mock("@mini/sdk", async orig => ({ ...(await orig<object>()), mini: { context: fx.context, portal: { request: fx.request }, kv: {
  get: async (key: string, workspace: string) => { await fx.get(key, workspace); return fx.device.kv ? fx.device.kv.get(key, workspace) : fx.saved.get(workspace + key); },
  compareExchange: async (key: string, before: unknown, after: unknown, workspace: string) => {
    if (fx.device.kv) return fx.device.kv.compareExchange(key, before, after, workspace);
    const address = workspace + key;
    if (JSON.stringify(fx.saved.get(address)) !== JSON.stringify(before)) return false;
    if (after === undefined) fx.saved.delete(address); else fx.saved.set(address, structuredClone(after));
    return true;
  },
} } }));
function need<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const root = document.createElement("div");
document.body.append(root);
afterEach(async () => {
  render(null, root); clearPortalGetCache(); fx.request.mockReset(); fx.get.mockReset(); fx.saved.clear(); setAccount("");
  fx.device.kv = undefined; fx.context.workspace = "joint-fixture"; fx.reviewId=undefined; fx.go.mockReset();
  await Promise.all(fixtures.splice(0).map(fixture => fixture.close()));
});
const show = async (account = "requester", org = "org", person = "asker") => {
  Object.assign(fx, {account, org, person});
  setAccount(account);
  await act(async () => render(h(JointRuns, {}), root));
};
const button = (label: string) => [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
const click = async (label: string) => {
  await vi.waitFor(() => expect(button(label)?.disabled).toBe(false));
  await act(async () => need(button(label), label).click());
};
const field = <T extends HTMLElement>(label: string) => {
  const match = [...root.querySelectorAll("label")].find(el => el.textContent?.trim() === label);
  return (match?.htmlFor ? document.getElementById(match.htmlFor) : null) as T | null;
};
const select = async (label: string, value: string) => {
  const input = field<HTMLSelectElement>(label);
  if (!input) throw new Error(`Missing ${label}`);
  await act(async () => { input.value = value; input.dispatchEvent(new Event("change", { bubbles: true })); });
};
const type = async (label: string, value: string) => {
  const input = field<HTMLInputElement>(label);
  if (!input) throw new Error(`Missing ${label}`);
  await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
};
const picker = () => field<HTMLSelectElement>("Accepted work order");
const opts = () => [...(picker()?.options ?? [])].map(option => option.value);

it("retries an unreadable saved proposal check without re-sending the proposal", async () => {
  const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  const address = `joint-fixturejoint-proposal:${hash(["requester", "asker", "org", "joint-fixture"])}`;
  const saved = { id: "jr-12345678-1234-1234-1234-123456789abc", order: "older-order", from: "first", to: "producing",
    sponsor: "sponsor", ceiling: 50000, estimate: hash([null, null, null]) };
  fx.saved.set(address, saved);
  fx.get.mockRejectedValueOnce(new Error("Temporary storage read failure"));
  fx.request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/workspaces")) return { workspaces: [] };
    expect(path.endsWith("/joint-runs")).toBe(true);
    return { jointRuns: [] };
  });
  await show();
  await vi.waitFor(() => expect(root.textContent).toContain("couldn’t read the saved proposal check"));
  expect(button("Check that the proposal was saved")).toBeUndefined();
  const reads = fx.get.mock.calls.length;
  await vi.waitFor(() => expect(button("Retry saved proposal check")?.disabled).toBe(false));
  const retry = need(button("Retry saved proposal check"), "retry");
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(button("Check that the proposal was saved")?.disabled).toBe(false));
  expect(root.textContent).toContain("Saved check for work order older-order");
  expect(fx.get.mock.calls.length).toBe(reads + 1);
  expect(fx.saved.get(address)).toEqual(saved);
  expect(fx.request.mock.calls.every(call => call[1] === "GET" && !call[2].includes(saved.id))).toBe(true);
});

it.each(["approval", "settlement"])("retries a saved %s check without making the decision again", async (decision) => {
  const id = "joint-older";
  const hash = createHash("sha256").update(JSON.stringify(["sponsor", "fin", "org", "joint-fixture", id])).digest("hex");
  const prefix = `joint-${decision}`;
  const address = `joint-fixture${prefix}:${hash}`;
  const saved = { order: "earlier-order", from: "first", to: "producing", sponsor: "sponsor", ceiling: 50000,
    ...(decision === "settlement" ? { settlement: "a".repeat(64) } : {}) };
  fx.saved.set(address, saved);
  fx.get.mockImplementation(async (key: string) => { if (key.startsWith(`${prefix}:`)) throw new Error("Could not read"); });
  const workspace = (id: string) => ({ id, name: id });
  fx.request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/workspaces")) return { workspaces: [] };
    expect(path.endsWith("/joint-runs")).toBe(true);
    return { jointRuns: [{ id, workOrder: { id: saved.order }, state: decision === "approval" ? "proposed" : "approved",
      requestingWorkspace: workspace(saved.from), producingWorkspace: workspace(saved.to), sponsorWorkspace: workspace(saved.sponsor),
      ceilingMicros: saved.ceiling, roles: { sponsor: true }, events: [], attempts: [], settlementReview: saved.settlement }] };
  });
  await show("sponsor", "org", "fin");
  await vi.waitFor(() => expect(root.textContent).toContain(`couldn’t read the saved ${decision} check`));
  const action = decision === "approval" ? "Approve and reserve" : "Settle costs";
  expect(button(action)?.disabled).toBe(true);
  fx.get.mockImplementation(async () => undefined);
  await click(`Retry saved ${decision} check`);
  await vi.waitFor(() => expect(button(decision === "approval" ? "Check that the approval was saved" : "Check that the costs were settled")?.disabled).toBe(false));
  expect(button(action)?.disabled).toBe(true);
  expect(fx.saved.get(address)).toEqual(saved);
  expect(fx.request.mock.calls.every(call => call[1] === "GET" && !call[2].endsWith(id))).toBe(true);
});

const jointDecisionPath = "/orgs/org/joint-runs";
const fixtureJointDecision = (id: string) => {
  const workspace = (name: string) => ({ id: name, name });
  return { id, workOrder: { id: `order-${id}` }, state: "proposed", roles: { sponsor: true },
    requestingWorkspace: workspace("requesting"), producingWorkspace: workspace("producing"), sponsorWorkspace: workspace("sponsor"),
    ceilingMicros: 50000, events: [], attempts: [] };
};
function jointDecisionButton(id: string, label: string) {
  const card = [...root.querySelectorAll(".card")].find(el => el.querySelector("strong")?.textContent === `order-${id}`);
  return [...(card?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === label);
}
function jointDecisionWrites() {
  return fx.request.mock.calls.filter(([, method]) => method === "POST").map(([, , path]) => path);
}

it("P3774 keeps opposite decisions out of an active approval and exact receipt check", async () => {
  const first = fixtureJointDecision("first"), other = fixtureJointDecision("other");
  const path = `${jointDecisionPath}/${first.id}`, otherPath = `${jointDecisionPath}/${other.id}`;
  let rejectApproval!: (why: Error) => void;
  let resolveCheck!: (result: unknown) => void;
  const approvalReply = new Promise((_, reject) => { rejectApproval = reject; });
  // The old regression may fail before the held approval handler consumes the promise.
  void approvalReply.catch(() => {});
  const checkReply = new Promise(resolve => { resolveCheck = resolve; });
  fx.request.mockImplementation(async (_actor, method, url: string) => {
    if (method === "GET" && url.endsWith("/workspaces")) return { workspaces: [] };
    if (method === "GET" && url === jointDecisionPath) return { jointRuns: [first, other] };
    if (method === "POST" && url === `${path}/approve`) return approvalReply;
    if (method === "GET" && url === path) return checkReply;
    if (method === "POST" && (url === `${path}/cancel` || url === `${path}/decline` || url === `${otherPath}/decline`)) {
      return { jointRun: { ...(url.startsWith(otherPath) ? other : first), state: url.endsWith("/decline") ? "declined" : "cancelled" } };
    }
    throw new Error(`Unexpected mock request: ${method} ${url}`);
  });
  try {
    await show("sponsor", "org", "fin");
    const approval = await vi.waitFor(() => {
      const b = jointDecisionButton(first.id, "Approve and reserve");
      expect(b?.disabled).toBe(false);
      return need(b, "first approval");
    });
    const decline = need(jointDecisionButton(first.id, "Decline"), "decline");
    const cancel = need(jointDecisionButton(first.id, "Cancel"), "cancel");
    await act(async () => { approval.click(); decline.click(); cancel.click(); });
    await vi.waitFor(() => expect(jointDecisionWrites()).toContain(`${path}/approve`));
    expect(jointDecisionWrites(), "Competing same-card actions must not run during the first decision").toEqual([`${path}/approve`]);
    expect(jointDecisionButton(first.id, "Decline")?.disabled).toBe(true);
    expect(jointDecisionButton(first.id, "Cancel")?.disabled).toBe(true);
    const otherDecline = need(jointDecisionButton(other.id, "Decline"), "other card decline");
    expect(otherDecline.disabled).toBe(false);
    await act(async () => { otherDecline.click(); });

    await act(async () => { rejectApproval(new Error("Fixture lost the approval reply")); });
    const check = await vi.waitFor(() => {
      const b = jointDecisionButton(first.id, "Check that the approval was saved");
      expect(b?.disabled).toBe(false);
      return need(b, "first exact check");
    });
    const freshDecline = need(jointDecisionButton(first.id, "Decline"), "decline after approval timeout");
    const freshCancel = need(jointDecisionButton(first.id, "Cancel"), "cancel after approval timeout");
    expect(freshDecline.disabled).toBe(false);
    expect(freshCancel.disabled).toBe(false);
    await act(async () => { check.click(); freshDecline.click(); freshCancel.click(); });
    await vi.waitFor(() => expect(fx.request.mock.calls.filter(([, method, url]) => method === "GET" && url === path)).toHaveLength(1));
    expect(jointDecisionWrites()).toEqual([`${path}/approve`, `${otherPath}/decline`]);
    expect(jointDecisionButton(first.id, "Decline")?.disabled).toBe(true);
    expect(jointDecisionButton(first.id, "Cancel")?.disabled).toBe(true);

    await act(async () => { resolveCheck({ jointRun: first }); });
    const available = await vi.waitFor(() => {
      const b = jointDecisionButton(first.id, "Cancel");
      expect(b?.disabled).toBe(false);
      return need(b, "cancel after inconclusive read");
    });
    expect(jointDecisionButton(first.id, "Decline")?.disabled).toBe(false);
    expect(jointDecisionButton(first.id, "Approve and reserve")?.disabled).toBe(true);
    expect(root.textContent).toContain("Checking the receipt won’t approve or reserve again.");
    expect(jointDecisionWrites()).toHaveLength(2);
    await act(async () => { available.click(); });
    expect(jointDecisionWrites()).toEqual([`${path}/approve`, `${otherPath}/decline`, `${path}/cancel`]);
  } finally {
    rejectApproval(new Error("Fixture cleanup"));
    resolveCheck({ jointRun: first });
  }
});

it.each(["Decline", "Cancel"] as const)("P3774 does not start an approval while %s is in flight", async label => {
  const first = fixtureJointDecision("first"), path = `${jointDecisionPath}/${first.id}`;
  const closing = `${path}/${label.toLowerCase()}`;
  let release!: (value: unknown) => void;
  const held = new Promise(resolve => { release = resolve; });
  fx.request.mockImplementation(async (_actor, method, url: string) => {
    if (method === "GET" && url.endsWith("/workspaces")) return { workspaces: [] };
    if (method === "GET" && url === jointDecisionPath) return { jointRuns: [first] };
    if (method === "POST" && url === closing) return held;
    if (method === "POST" && url === `${path}/approve`) return { jointRun: first };
    throw new Error(`Unexpected mock request: ${method} ${url}`);
  });
  try {
    await show("sponsor", "org", "fin");
    const approval = await vi.waitFor(() => {
      const b = jointDecisionButton(first.id, "Approve and reserve");
      expect(b?.disabled).toBe(false);
      return need(b, "initial approval");
    });
    const close = need(jointDecisionButton(first.id, label), label);
    const digest = vi.spyOn(crypto.subtle, "digest");
    try {
      await act(async () => { close.click(); approval.click(); });
      expect(digest, "Competing same-card actions must not run during the first decision").not.toHaveBeenCalled();
    } finally { digest.mockRestore(); }
    expect(jointDecisionWrites()).toEqual([closing]);
    expect(jointDecisionButton(first.id, "Approve and reserve")?.disabled).toBe(true);
    expect([...fx.saved.keys()].some(key => key.includes("joint-approval:"))).toBe(false);
  } finally { release({ jointRun: { ...first, state: label === "Decline" ? "declined" : "cancelled" } }); }
});

it("does not show or submit a delayed order from a workspace the requester left", async () => {
  let release!: (value: unknown) => void;
  const hold = new Promise(resolve => { release = resolve; });
  const workspace = (id: string) => ({ id, name: id, slug: id });
  const order = (id: string, from: string) => ({ id, objective: "Same title", status: "accepted",
    from: workspace(from), to: workspace("producing") });
  fx.request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/workspaces")) return { workspaces: ["first", "second", "sponsor"].map(workspace) };
    if (path.endsWith("/joint-runs")) return { jointRuns: [] };
    if (path.endsWith("/first/work-orders")) return hold;
    return { sent: [order("second-order","second")], received: [] };
  });
  await show();
  await click("Propose who pays");
  await vi.waitFor(() => expect(field<HTMLSelectElement>("Requesting workspace")?.options).toHaveLength(4));
  await select("Requesting workspace","first");
  await vi.waitFor(() => expect(fx.request.mock.calls.some(call => call[2] === "/workspaces/first/work-orders")).toBe(true));
  await select("Requesting workspace","second");
  await vi.waitFor(() => expect(opts()).toEqual(["","second-order"]));
  await act(async () => release({ sent: [order("first-order","first")], received: [] }));
  expect(opts()).toEqual(["","second-order"]);
  expect(button("Propose")?.disabled).toBe(true);
  expect(fx.request.mock.calls.every(call => call[1] === "GET")).toBe(true);
});

it("never proposes the previous workspace's order or sends a stale ceiling before repaint", async () => {
  const workspace = (id: string) => ({ id, name: id, slug: id });
  fx.request.mockImplementation(async (_account, method, path, body) => {
    if (method === "POST") return { jointRun: { id: body.requestId, workOrder: { id: body.workOrder.id },
      requestingWorkspace: workspace(body.workOrder.requestingWorkspaceId), producingWorkspace: workspace("producing"),
      sponsorWorkspace: workspace("sponsor"), ceilingMicros: body.ceilingMicros, roles: { requester: true },
      events: [{ kind: "proposed", by: "asker" }], estimate: { basis: {} } } };
    if (path.endsWith("/workspaces")) return { workspaces: ["first", "second", "sponsor"].map(workspace) };
    if (path.endsWith("/joint-runs")) return { jointRuns: [] };
    const from = path === "/workspaces/first/work-orders" ? "first" : "second";
    return { sent: [{ id: `${from}-order`, objective: "Same title", status: "accepted", from: workspace(from), to: workspace("producing") }], received: [] };
  });
  await show();
  await click("Propose who pays");
  await vi.waitFor(() => expect(field<HTMLSelectElement>("Requesting workspace")?.options).toHaveLength(4));
  await select("Requesting workspace", "first");
  await vi.waitFor(() => expect(opts()).toEqual(["", "first-order"]));
  await select("Accepted work order", "first-order");
  await select("Who pays (the sponsor)", "sponsor");
  await type("Cost ceiling (USD)", "0.05");
  const oldPropose = need(button("Propose"), "old Propose");
  const makeId = vi.spyOn(crypto, "randomUUID");
  try {
    await act(() => { need(button("Cancel"), "Cancel").click(); oldPropose.click(); });
    expect(makeId).not.toHaveBeenCalled();
  } finally { makeId.mockRestore(); }
  expect(fx.request.mock.calls.filter(call => call[1] === "POST")).toEqual([]);
  expect(fx.saved.size).toBe(0);
  await click("Propose who pays");
  await select("Requesting workspace", "first");
  await vi.waitFor(() => expect(opts()).toEqual(["", "first-order"]));
  await select("Accepted work order", "first-order");
  await select("Who pays (the sponsor)", "sponsor");
  await type("Cost ceiling (USD)", "0.05");

  const change = (control: HTMLInputElement | HTMLSelectElement, value: string, event: "change" | "input") => {
    control.value = value;
    control.dispatchEvent(new Event(event, { bubbles: true }));
  };
  const submitted = () => fx.request.mock.calls.filter(call => call[1] === "POST");
  await act(() => {
    change(need(field<HTMLSelectElement>("Requesting workspace"), "requester"), "second", "change");
    need(button("Propose"), "Propose").click();
  });
  await vi.waitFor(() => expect(opts()).toEqual(["", "second-order"]));
  expect(fx.saved.size).toBe(0);
  expect(submitted()).toHaveLength(0);
  await select("Accepted work order", "second-order");
  await act(() => {
    change(need(field<HTMLInputElement>("Cost ceiling (USD)"), "ceiling"), "0.08", "input");
    need(button("Propose"), "Propose").click();
  });
  await vi.waitFor(() => expect(submitted()).toHaveLength(1));
  expect(submitted()[0]?.[3]).toMatchObject({ ceilingMicros: 80_000, sponsorWorkspaceId: "sponsor",
    workOrder: { id: "second-order", requestingWorkspaceId: "second", producingWorkspaceId: "producing" } });
});

it("keeps the submitted proposal fixed while its confirmation is delayed or unconfirmed", async () => {
  let loseReply!: (reason: Error) => void;
  let proposalId = "";
  const checks: string[] = [];
  const pendingReply = new Promise((_, reject) => { loseReply = reject; });
  const workspace = (id: string) => ({ id, name: id, slug: id });
  fx.request.mockImplementation(async (_account, method, path, body) => {
    if (method === "POST") {
      proposalId = body.requestId;
      return pendingReply;
    }
    if (path.includes("/joint-runs/")) {
      checks.push(path);
      return { jointRun: { id: proposalId, workOrder: { id: "accepted-order" },
        requestingWorkspace: workspace("first"), producingWorkspace: workspace("producing"), sponsorWorkspace: workspace("sponsor"),
        ceilingMicros: checks.length === 1 ? 99_000 : 50_000, roles: { requester: true },
        events: [{ kind: "proposed", by: "asker" }], estimate: { basis: { model: "fixture-model" } },
      } };
    }
    if (path.endsWith("/workspaces")) return { workspaces: ["first", "producing", "sponsor"].map(workspace) };
    if (path.endsWith("/joint-runs")) return { jointRuns: [] };
    expect(path).toBe("/workspaces/first/work-orders");
    return { sent: [{ id: "accepted-order", objective: "Joint review", status: "accepted",
      from: workspace("first"), to: workspace("producing") }], received: [] };
  });
  await show();
  await click("Propose who pays");
  await vi.waitFor(() => expect(field<HTMLSelectElement>("Requesting workspace")?.options).toHaveLength(4));
  await select("Requesting workspace", "first");
  await vi.waitFor(() => expect(opts()).toEqual(["", "accepted-order"]));
  await select("Accepted work order", "accepted-order");
  await select("Who pays (the sponsor)", "sponsor");
  await type("Cost ceiling (USD)", "0.05");
  await type("Model (for the estimate)", "fixture-model");
  const submitted = () => fx.request.mock.calls.filter(call => call[1] === "POST");
  await click("Propose");
  await vi.waitFor(() => expect(submitted()).toHaveLength(1));
  for (const name of ["Requesting workspace", "Accepted work order", "Who pays (the sponsor)", "Cost ceiling (USD)",
    "Model (for the estimate)", "Expected input tokens", "Expected output tokens"]) {
    expect(field<HTMLInputElement | HTMLSelectElement>(name)?.disabled, name).toBe(true);
  }
  expect(button("Cancel")?.disabled).toBe(true);
  expect(root.textContent).toContain("Sending the reviewed proposal");
  await act(async () => { button("Cancel")?.click(); button("Propose")?.click(); });
  expect(field<HTMLInputElement>("Cost ceiling (USD)")?.value).toBe("0.05");
  expect(submitted()[0]?.[3]).toMatchObject({ ceilingMicros: 50_000, sponsorWorkspaceId: "sponsor",
    workOrder: { id: "accepted-order", requestingWorkspaceId: "first", producingWorkspaceId: "producing" } });
  await act(async () => loseReply(new Error("synthetic confirmation loss")));
  await vi.waitFor(() => expect(button("Check that the proposal was saved")?.disabled).toBe(false));
  expect(field<HTMLInputElement>("Cost ceiling (USD)")?.disabled).toBe(true);
  expect(field<HTMLInputElement>("Cost ceiling (USD)")?.value).toBe("0.05");
  expect(button("Propose")?.disabled).toBe(true);
  expect(submitted()).toHaveLength(1);
  await click("Check that the proposal was saved");
  await vi.waitFor(() => expect(checks).toHaveLength(1));
  await vi.waitFor(() => expect(button("Check that the proposal was saved")?.disabled).toBe(false));
  expect(field<HTMLInputElement>("Cost ceiling (USD)")?.disabled).toBe(true);
  expect(root.textContent).not.toContain("Proposal recorded for");
  expect(button("Propose who pays")?.disabled).toBe(true);

  await click("Check that the proposal was saved");
  await vi.waitFor(() => expect(root.textContent).toContain("Proposal recorded for accepted-order"));
  expect(field<HTMLInputElement>("Cost ceiling (USD)")).toBeNull();
  expect(button("Check that the proposal was saved")).toBeUndefined();
  expect(checks).toEqual([0, 1].map(() => `/orgs/org/joint-runs/${proposalId}`));
  expect(submitted()).toHaveLength(1);

  await click("Propose who pays");
  expect(field<HTMLInputElement>("Cost ceiling (USD)")?.value).toBe("");
  expect(button("Propose")?.disabled).toBe(true);
});

if (process.env.MINI_P58_PORTAL) it("recovers proposal, approval and reviewed settlement on a real Portal", async () => {
  const { MINI_P58_PORTAL: base, MINI_P58_ORG: org, MINI_P58_REQUESTER: requester, MINI_P58_SPONSOR_TOKEN: sponsorToken,
    MINI_P58_REQUESTER_ID: requesterId, MINI_P58_SPONSOR_ID: sponsorId, MINI_P58_PRODUCER_TOKEN: producerToken, MINI_P58_FROM: from, MINI_P58_TO: to, MINI_P58_SPONSOR: sponsor, MINI_P58_ORDER: order,
    MINI_P58_NEIGHBOR: neighbor, MINI_P58_PENDING: pending,
    MINI_P58_HOST: binary, MINI_P58_HOST_SHA256: hostHash, MINI_P58_APP_SHA256: packageHash } = process.env;
  const url = new URL(base ?? "");
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || !org || !requester ||
    !sponsorToken || !requesterId || !sponsorId || !producerToken || !from || !to || !sponsor || !order || !neighbor || !pending) throw new Error("Expected disposable Portal fixtures.");
  const writes: { requestId: string }[] = [];
  const checks: string[] = [];
  const approvals: string[] = [];
  const settlements: string[] = [];
  let legacyListing = false;
  let wrongActor = false;
  type Actor = "requester" | "sponsor";
  type Profile = { fixture: Fixture; host: Host; account: string; workspace: string };
  const profiles: Partial<Record<Actor, Profile>> = {};
  const people = { requester: requesterId, sponsor: sponsorId };
  const appId = "dev.mini.portal";
  const verify = async (host: Host) => expect(await host.shell("GET", `/apps/${appId}`))
    .toMatchObject({ id: appId, firstParty: true, enabled: true, sha256: packageHash });
  const connect = async (email: string, team: string, person: string): Promise<Profile> => {
    const fixture = await guardedHostFixture(need(binary, "binary"), appId, (code, message, status, detail) => new PortalError(code, message, status, detail));
    fixtures.push(fixture);
    const host = await fixture.open();
    const { id: account } = await host.shell("POST", "/accounts", { portalUrl: url.origin, email, password: "correct horse" });
    const workspace = `${account}/${team}`;
    await host.shell("PUT", "/contexts/active", { account, org, workspace });
    const installation = await host.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: appId }, trustFirstParty: true });
    if (installation.status === "review") await host.shell("POST", "/apps/install/confirm", { reviewId: installation.review.id,
      grants: installation.review.capabilities.filter((cap: { id: string; autoGranted: boolean }) =>
        !cap.autoGranted && ["storage.kv", "portal.api"].includes(cap.id)).map((cap: {id: string}) => cap.id) });
    await verify(host);
    expect((await host.appRequest<{ user: { id: string } }>("GET", `/portal/${account}/me`)).user.id).toBe(person);
    return { fixture, host, account, workspace };
  };
  if (binary) {
    if (!/^[a-f0-9]{64}$/.test(packageHash ?? "") || createHash("sha256").update(readFileSync(binary)).digest("hex") !== hostHash) {
      throw new Error("Expected a pinned disposable Mini and Portal package.");
    }
    profiles.requester = await connect("priya@acme.test", from, requesterId);
    profiles.sponsor = await connect("fiona@acme.test", sponsor, sponsorId);
  }
  const view = async (actor: Actor) => {
    await act(async () => render(null, root));
    const profile = profiles[actor];
    fx.context.workspace = profile?.workspace ?? "joint-fixture";
    fx.device.kv = await profile?.host.appKv();
    await show(profile?.account ?? actor, org, people[actor]);
  };
  const restart = async (actor: Actor) => {
    const profile = profiles[actor];
    if (!profile) return;
    await act(async () => render(null, root));
    const pid = profile.host.pid;
    profile.host = await profile.fixture.restart();
    expect(profile.host.pid).not.toBe(pid);
    expect((await profile.host.shell("GET", "/contexts")).active).toMatchObject({ account: profile.account, org, workspace: profile.workspace });
    await verify(profile.host);
  };
  // Assert the real host-backed record before each mutation boundary, not just the mock KV.
  const expectSaved = async (count: number) => {
    if (!binary) { expect(fx.saved.size).toBe(count); return; }
    let present = 0;
    for (const [actor, prefix, run] of [
      ["requester", "joint-proposal", undefined],
      ["sponsor", "joint-approval", writes[0]?.requestId],
      ["sponsor", "joint-settlement", writes[0]?.requestId],
    ] as const) {
      if (actor === "sponsor" && !run) continue;
      const profile = need(profiles[actor], actor);
      const scope = [profile.account, people[actor], org, profile.workspace, ...(run ? [run] : [])];
      const key = `${prefix}:${createHash("sha256").update(JSON.stringify(scope)).digest("hex")}`;
      const value = await (await profile.host.appKv()).get(key, profile.workspace);
      if (value != null) present++;
    }
    expect(present).toBe(count);
  };
  const loopback = (actor: string, method: string, path: string, body: unknown) => new Promise<Reply>((resolve, reject) => {
    const req = httpRequest(url.origin + url.pathname.replace(/\/$/, "") + path, {
      method, headers: { authorization: `Bearer ${actor === "sponsor" ? sponsorToken : actor === "producer" ? producerToken : requester}`, "Content-Type": "application/json" },
    }, res => {
      let raw = ""; res.setEncoding("utf8"); res.on("data", chunk => { raw += chunk; });
      res.on("end", () => {
        try {
          const parsed = JSON.parse(raw);
          if ((res.statusCode ?? 500) >= 400) reject({ ...parsed.error, detail: { ...parsed.error?.detail, portalStatus: res.statusCode } });
          else resolve(parsed);
        } catch (error) { reject(error); }
      });
    });
    req.setTimeout(2000, () => req.destroy(new Error("Loopback request timed out.")));
    req.on("error", reject); req.end(body === undefined ? undefined : JSON.stringify(body));
  });
  fx.request.mockImplementation(async (account, method, path, body) => {
    const match = (Object.entries(profiles) as [Actor, Profile][]).find(([, profile]) => profile.account === account);
    const actor = match?.[0] ?? account;
    if (method === "POST" && actor !== "producer") {
      await expectSaved(1);
      if (path.endsWith("/approve")) { expect(actor).toBe("sponsor"); approvals.push(path); }
      else if (path.endsWith("/reconcile-reviewed")) { expect(actor).toBe("sponsor"); settlements.push(body.review); }
      else { expect(actor).toBe("requester"); writes.push(body); }
    }
    if (method === "GET" && path.includes("/joint-runs/")) checks.push(path);
    const response: Reply = match ? (await match[1].host.appRequest(method, `/portal/${account}${path}`, body)) as Reply : await loopback(actor, method, path, body);
    if (method === "POST" && actor !== "producer") throw { status:503, code:"unavailable", message:"Fixture lost the committed write reply." };
    if (wrongActor && response.jointRun) response.jointRun.events = response.jointRun.events.map((ev: {kind: string; by: string}) =>
      ev.kind === "approved" ? { ...ev, by: "different-sponsor" } : ev);
    if (legacyListing && Array.isArray(response.jointRuns)) for (const run of response.jointRuns) delete run.settlementReview;
    return response;
  });
  await view("requester");
  await click("Propose who pays");
  await vi.waitFor(() => expect([...need(field<HTMLSelectElement>("Requesting workspace"), "requesting workspace").options].some(o => o.value === from)).toBe(true));
  await select("Requesting workspace", from);
  await vi.waitFor(() => expect(opts()).toHaveLength(3));
  expect(opts()).toEqual(expect.arrayContaining([order, neighbor]));
  expect(opts()).not.toContain(pending);
  expect([...need(picker(), "picker").options].find(option => option.value === order)?.textContent).toContain(order);
  await select("Accepted work order", order);
  await select("Who pays (the sponsor)", sponsor);
  await type("Cost ceiling (USD)", "0.05");
  await click("Propose");
  await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t verify this proposal."));
  expect(writes).toEqual([expect.objectContaining({
    workOrder: { id: order, requestingWorkspaceId: from, producingWorkspaceId: to },
    sponsorWorkspaceId: sponsor, ceilingMicros: 50_000,
  })]);
  expect(checks).toEqual([]);

  await view("sponsor");
  await vi.waitFor(() => expect(root.textContent).toContain("Approving holds up to"));
  expect(root.textContent).toContain(order);
  expect(root.textContent).not.toContain(neighbor);
  expect(root.textContent).toContain("Reserved $0.00");
  expect(button("Check that the proposal was saved")).toBeUndefined();

  await restart("requester");
  await view("requester");
  await vi.waitFor(() => expect(button("Check that the proposal was saved")).toBeDefined());
  expect(checks).toEqual([]);
  await click("Propose who pays");
  await vi.waitFor(() => expect([...need(field<HTMLSelectElement>("Requesting workspace"), "requesting workspace").options].some(o => o.value === from)).toBe(true));
  await select("Requesting workspace", from);
  await vi.waitFor(() => expect(opts()).toContain(neighbor));
  await select("Accepted work order", neighbor);
  await select("Who pays (the sponsor)", sponsor);
  await type("Cost ceiling (USD)", "0.09");
  expect(button("Propose")?.disabled).toBe(true);
  await click("Check that the proposal was saved");
  await vi.waitFor(() => expect(root.textContent).toContain(`Proposal recorded for ${order}`));
  expect(checks).toEqual([`/orgs/${org}/joint-runs/${writes[0].requestId}`]);
  expect(need(picker(), "picker").value).toBe(neighbor);
  expect(field<HTMLInputElement>("Cost ceiling (USD)")?.value).toBe("0.09");
  expect(writes).toHaveLength(1);
  await expectSaved(0);
  const route = `/orgs/${org}/joint-runs/${writes[0].requestId}`;
  await view("sponsor");
  await click("Approve and reserve");
  await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t verify your approval."));
  expect(approvals).toEqual([`${route}/approve`]);
  await expectSaved(1);
  await view("requester");
  await vi.waitFor(() => expect(root.textContent).toContain("Reserved"));
  expect(button("Check that the approval was saved")).toBeUndefined();
  await restart("sponsor");
  await view("sponsor");
  await vi.waitFor(() => expect(button("Check that the approval was saved")).toBeDefined());
  expect(button("Approve and reserve")).toBeUndefined();
  expect(checks).toEqual([route]);
  wrongActor = true;
  await click("Check that the approval was saved");
  await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t verify your approval."));
  await expectSaved(1);
  expect(root.textContent).not.toContain("Approval recorded for");
  wrongActor = false;
  await click("Check that the approval was saved");
  await vi.waitFor(() => expect(root.textContent).toContain(`Approval recorded for ${order}`));
  expect(root.textContent).toContain("original reservation $0.05");
  expect(checks).toEqual([route, route, route]);
  expect(approvals).toEqual([`${route}/approve`]);
  await expectSaved(0);

  const attempt = (attemptId: string) => fx.request("producer", "POST", `${route}/attempts`, {
    attemptId, outcome: "completed", model: "claude-sonnet-5-5", usage: { inputTokens: 0, outputTokens: 1000 },
  });
  await attempt("synthetic-initial");
  legacyListing = true;
  await view("requester");
  await vi.waitFor(() => expect(root.textContent).toContain("Update Portal before reconciling here."));
  expect(button("Settle costs")).toBeUndefined();
  expect(settlements).toEqual([]);
  legacyListing = false;
  await view("sponsor");
  await vi.waitFor(() => expect(button("Settle costs")?.disabled).toBe(false));
  expect(root.textContent).toContain("charged $0.015");
  await attempt("synthetic-arrived-after-review");
  await click("Settle costs");
  await vi.waitFor(() => expect(root.textContent).toContain("The settlement changed."));
  await vi.waitFor(() => expect(root.textContent).toContain("charged $0.03"));
  await expectSaved(0);
  expect(settlements).toHaveLength(1);
  expect(root.textContent).not.toContain("Settlement recorded for");
  await click("Settle costs");
  await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t verify settlement."));
  expect(settlements).toHaveLength(2);
  expect(settlements[1]).not.toEqual(settlements[0]);
  const checksBefore = [...checks];
  await view("requester");
  await vi.waitFor(() => expect(root.textContent).toContain("Costs settled"));
  expect(button("Check that the costs were settled")).toBeUndefined();
  await restart("sponsor");
  await view("sponsor");
  await vi.waitFor(() => expect(button("Check that the costs were settled")).toBeDefined());
  expect(checks).toEqual(checksBefore);
  await click("Check that the costs were settled");
  await vi.waitFor(() => expect(root.textContent).toContain(`Settlement recorded for ${order} · charged $0.03 · released $0.02.`));
  expect(checks).toEqual([...checksBefore, route]);
  expect(settlements).toHaveLength(2);
  expect(approvals).toHaveLength(1);
  await expectSaved(0);
  await act(async () => render(h(Gateway, {}), root));
  await vi.waitFor(() => expect(root.textContent).toContain("$0.07 available"));
  expect(root.textContent).toContain("Joint settled $0.03");
  expect(root.textContent).toContain("Joint reserved $0.00");
  expect(root.textContent).not.toContain("Joint reserved $0.05");
  expect(settlements).toHaveLength(2);
}, 45_000);

it.each(["rapid retry", "workspace changed", "proposal cancelled"] as const)("keeps work-order retry on the exact open proposal (%s)", async mode => {
  let finish!: (value: unknown) => void;
  let firstReads = 0;
  const held = new Promise(resolve => { finish = resolve; });
  const workspace = (id: string) => ({ id, name: id, slug: id });
  const list = (id: string) => ({ sent: [{ id: `${id}-order`, objective: "Same title", status: "accepted",
    from: workspace(id), to: workspace("producer") }], received: [] });
  fx.request.mockImplementation(async (account, method, path) => {
    expect([account, method]).toEqual(["requester", "GET"]);
    if (path === "/orgs/org/joint-runs") return { jointRuns: [] };
    if (path === "/orgs/org/workspaces") return { workspaces: ["first", "second", "sponsor"].map(workspace) };
    if (path === "/workspaces/second/work-orders") return list("second");
    if (path === "/workspaces/first/work-orders") {
      if (++firstReads === 1) throw { status: 503, message: "Synthetic work-order list unavailable" };
      return held;
    }
    throw new Error("Unexpected request during work-order retry");
  });

  try {
    await show();
    await click("Propose who pays");
    await vi.waitFor(() => expect(field<HTMLSelectElement>("Requesting workspace")?.options).toHaveLength(4));
    await select("Requesting workspace", "first");
    await type("Model (for the estimate)", "Fixture estimate draft");
    const retry = await vi.waitFor(() => need(button("Retry work orders"), "work-order retry"));
    if (mode === "rapid retry") {
      await act(() => { retry.click(); retry.click(); });
      expect(firstReads, "Only a current proposal may retry its work orders, once per visit").toBe(2);
      expect(root.textContent).toContain("Checking accepted work orders");
      expect(field<HTMLInputElement>("Model (for the estimate)")?.value).toBe("Fixture estimate draft");
      await act(async () => { finish(list("first")); });
      await vi.waitFor(() => expect(opts()).toEqual(["", "first-order"]));
      await act(() => retry.click());
      expect(firstReads).toBe(2);
    } else if (mode === "workspace changed") {
      await act(() => {
        const requester = need(field<HTMLSelectElement>("Requesting workspace"), "requester");
        requester.value = "second";
        requester.dispatchEvent(new Event("change", { bubbles: true }));
        retry.click();
      });
      expect(firstReads, "Only a current proposal may retry its work orders").toBe(1);
      await vi.waitFor(() => expect(opts()).toEqual(["", "second-order"]));
      expect(field<HTMLInputElement>("Model (for the estimate)")?.value).toBe("Fixture estimate draft");
    } else {
      await act(() => { need(button("Cancel"), "Cancel").click(); retry.click(); });
      expect(firstReads, "Only a current proposal may retry its work orders").toBe(1);
      expect(picker()).toBeNull();
    }
    expect(fx.saved.size).toBe(0);
    expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  } finally { finish(list("first")); }
});

it("retries only a failed workspace roster and keeps the open proposal draft", async () => {
  let finish!: (value: unknown) => void;
  let reads = 0;
  const held = new Promise(resolve => { finish = resolve; });
  const rosterPath = "/orgs/roster-org/workspaces";
  const roster = { workspaces: [{ id: "first", name: "First team" }, { id: "second", name: "Second team" }] };
  fx.request.mockImplementation(async (account, method, path) => {
    expect([account, method]).toEqual(["roster-requester", "GET"]);
    if (path === "/orgs/roster-org/joint-runs") return { jointRuns: [] };
    if (path === rosterPath) {
      if (++reads === 1) throw { status: 503, message: "Fixture roster read unavailable" };
      return held;
    }
    throw new Error("Unexpected request during roster recovery");
  });
  try {
    await show("roster-requester", "roster-org");
    await click("Propose who pays");
    await type("Model (for the estimate)", "Fixture model note");
    await vi.waitFor(() => expect(button("Retry workspaces")?.disabled).toBe(false));
    expect(field<HTMLSelectElement>("Requesting workspace")?.disabled).toBe(true);
    expect(field<HTMLSelectElement>("Who pays (the sponsor)")?.disabled).toBe(true);
    expect(button("Propose")?.disabled).toBe(true);
    const retry = need(button("Retry workspaces"), "roster retry");
    await act(async () => { retry.click(); retry.click(); });
    expect(reads).toBe(2);
    expect(root.textContent).toContain("Checking workspaces");
    await act(async () => { finish(roster); });
    await vi.waitFor(() => expect(field<HTMLSelectElement>("Requesting workspace")?.disabled).toBe(false));
    expect(field<HTMLInputElement>("Model (for the estimate)")?.value).toBe("Fixture model note");
    expect(button("Propose")?.disabled).toBe(true);
    await act(async () => { retry.click(); });
    expect(reads).toBe(2);
    expect(fx.request.mock.calls.map(([, method, path]) => [method, path]).sort()).toEqual([
      ["GET", "/orgs/roster-org/joint-runs"], ["GET", rosterPath], ["GET", rosterPath],
    ].sort());
    expect(fx.saved.size).toBe(0);
  } finally { finish(roster); }
});

it("retires a held roster retry when the proposal account and organisation change", async () => {
  let finish!: (value: unknown) => void;
  let reads = 0;
  const held = new Promise(resolve => { finish = resolve; });
  const old = { workspaces: [{ id: "old-team", name: "Previous team" }] };
  fx.request.mockImplementation(async (account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/joint-runs")) return { jointRuns: [] };
    if (path === "/orgs/old-roster/workspaces" && account === "old-account") {
      if (++reads === 1) throw { status: 503, message: "Fixture roster read unavailable" };
      return held;
    }
    if (path === "/orgs/new-roster/workspaces" && account === "new-account") return { workspaces: [] };
    throw new Error("Unexpected request during roster recovery");
  });
  try {
    await show("old-account", "old-roster", "old-person");
    await click("Propose who pays");
    const retry = await vi.waitFor(() => need(button("Retry workspaces"), "roster retry"));
    await act(async () => { retry.click(); });
    await vi.waitFor(() => expect(reads).toBe(2));
    await show("new-account", "new-roster", "new-person");
    await act(async () => { retry.click(); finish(old); });
    await click("Propose who pays");
    await vi.waitFor(() => expect(root.textContent).toContain("There are no workspaces to choose"));
    expect(root.textContent).not.toContain("Previous team");
    expect(button("Propose")?.disabled).toBe(true);
    expect(reads).toBe(2);
    expect(fx.saved.size).toBe(0);
    expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  } finally { finish(old); }
});

const proposalForSelection = (id: string, sponsor: string): JointRun => ({
  id, state:"proposed", workOrder:{ id:"shared-work-order" }, requestingWorkspace:{ id:"request", name:"Requesting" },
  producingWorkspace:{ id:"produce", name:"Producing" }, sponsorWorkspace:{ id:sponsor, name:sponsor },
  roles:{ requester:false, sponsor:false, producer:true }, funded:false, attempts:[], events:[],
});

it("keeps the exact selected Joint Run when following its Approvals row", async () => {
  const other = proposalForSelection("other-run", "Original sponsor");
  const target = proposalForSelection("selected-run", "Reviewed sponsor");
  await act(() => render(h(JointRows, { list:[other,target] }), root));
  const options = root.querySelectorAll("li");
  await act(() => need(options[1]?.firstElementChild as HTMLElement | null, "selected approval row").click());
  expect(fx.go, "Approvals must hand off the exact joint run ID").toHaveBeenCalledExactlyOnceWith("jointruns", { jointRun:"selected-run" });
  fx.reviewId = fx.go.mock.calls[0]![1].jointRun;
  fx.request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    return path.endsWith("/workspaces") ? { workspaces:[] } : { jointRuns:[other,target] };
  });
  await show();
  const selected = () => root.querySelector('[aria-label="Selected joint run review"]');
  await vi.waitFor(() => expect(selected()?.textContent).toContain("Reviewed sponsor pays"));
  expect(selected()?.textContent).not.toContain("Original sponsor");
  expect(root.textContent).toContain("Original sponsor pays");
  expect(root.textContent!.indexOf("Reviewed sponsor pays")).toBeLessThan(root.textContent!.indexOf("Original sponsor pays"));
  expect(fx.request.mock.calls.filter(([, , path]) => path.endsWith("/joint-runs"))).toHaveLength(1);
  expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
});

it.each(["missing","failed"] as const)("does not select a neighboring Joint Run when the exact target is %s", async state => {
  fx.reviewId = "not-in-fixture";
  fx.request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/workspaces")) return { workspaces:[] };
    if (state === "failed") throw { code:"unavailable", status:503, message:"Current joint runs could not be loaded." };
    return { jointRuns:[proposalForSelection("other-run", "Other sponsor")] };
  });
  await show();
  const notListed = "The run selected in Approvals is not in the current list.";
  await vi.waitFor(() => expect(root.textContent).toContain(state === "failed" ? "Current joint runs could not be loaded." : notListed));
  expect(root.querySelector('[aria-label="Selected joint run review"]')).toBeNull();
  if (state === "failed") expect(root.textContent).not.toContain(notListed);
  else expect(root.textContent).toContain("Other sponsor pays");
  expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
});
