// @vitest-environment happy-dom
import { request as httpRequest } from "node:http";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";
import type { Kv } from "@mini/sdk";
import { PortalError } from "./host";
import { isDeepStrictEqual } from "node:util";

import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { clearPortalGetCache, setAccount, type WorkOrderTimeline } from "./portal";
import { WorkOrderHistory } from "./sections/WorkOrderHistory";

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const fx = vi.hoisted(() => ({ request: vi.fn(), freshSummary: vi.fn(), context: { workspace: "fixture-host", account: undefined as string | undefined, org: undefined as string | undefined }, contextListeners: new Set<() => void>(), saved: new Map<string, unknown>(), failSave: false,
  device: {} as { kv?: Pick<Kv, "get" | "compareExchange">; key?: string } }));
vi.mock("@mini/sdk", async orig => ({
  ...(await orig<object>()), mini: { context: fx.context, portal: { request: fx.request },
    request: (method: string, path: string, body: unknown, init: RequestInit) => {
      fx.freshSummary(method, path, body, init);
      const route = /^\/api\/v1\/portal\/([^/]+)(\/work-orders\/[^/]+\/(?:recommendation-summary\?revision=\d+|recommendation-comparison(?:\/summary-preview)?\?otherOrder=[^&]+&leftRevision=\d+&rightRevision=\d+))$/.exec(path);
      const shift = /^\/api\/v1\/portal\/([^/]+)(\/orgs\/[^/]+\/work-orders\/[^/]+\/shift-marker-preview\?producingWorkspaceId=[^&]+)$/.exec(path);
      if (shift && method === "GET" && body === undefined && init.cache === "no-store" && init.signal) {
        return fx.request(decodeURIComponent(shift[1]!), method, shift[2]!, body);
      }
      if (!route || method !== "GET" || body !== undefined || init.cache !== "no-store") throw new Error("Unexpected exact summary request");
      return fx.request(decodeURIComponent(route[1]!), method, route[2]!, body);
    },
    kv: {
      get: async (key: string, ws: string) => fx.device.kv ? fx.device.kv.get(key, ws) : fx.saved.get(`${ws}/${key}`),
      compareExchange: async (key: string, before: unknown, after: unknown, ws: string) => {
        if (fx.failSave) throw new Error("Disk unavailable");
        fx.device.key = key;
        if (fx.device.kv) return fx.device.kv.compareExchange?.(key, before, after, ws);
        key = `${ws}/${key}`;
        if (!isDeepStrictEqual(fx.saved.get(key), before)) return false;
        if (after === undefined) fx.saved.delete(key); else fx.saved.set(key, structuredClone(after));
        return true;
      },
    },
    on: (_type: string, fn: () => void) => { fx.contextListeners.add(fn); return () => fx.contextListeners.delete(fn); } },
}));
const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); setAccount(""); fx.request.mockReset(); fx.freshSummary.mockReset(); Object.assign(fx.context, { workspace: "fixture-host", account: undefined, org: undefined }); fx.device = {}; fx.contextListeners.clear(); fx.saved.clear(); fx.failSave = false; });
const show = async (account = "fixture", workspace = "eng", person?: string) => {
  setAccount(account);
  await act(async () => { render(h(WorkOrderHistory, { key: [account, workspace, person].join("/"), account, workspace,
    workspaceName: "Fixture workspace", ...(person ? { person } : {}), onClose: vi.fn() }), root); });
};
const click = async (label: string) => {
  const button = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
  await vi.waitFor(() => expect(button()?.disabled, `${label}: ${root.textContent ?? ""}`).toBe(false));
  await act(async () => { need(button(), "button()").click(); });
};
const row = (id: string, objective = "Review fixture") => ({
  id, objective, status: "accepted", from: { id: "eng", name: "Engineering" }, to: { id: "support", name: "Support" },
});
const timeline = (id: string, record: string): WorkOrderTimeline => ({
  workOrderId: id, earlierEventsOmitted: 1, coverage: { agentExecution: "not_observed_by_portal" },
  events: [{ id: record, at: 1_798_640_000_000, source: "deliverable", recordId: record, actor: null,
    step: "run_outcome", revision: 1, certainty: "unknown", state: null }],
});

const shiftOrder = row("shift-source", "Same shift work");
const shiftSibling = row("shift-sibling", "Same shift work");
const shiftActor = "producer-manager";
const shiftAccount = "verified-shift-account";
const shiftPath = (id = shiftOrder.id) => `/orgs/fixture-org/work-orders/${id}/shift-marker-preview?producingWorkspaceId=support`;
const shiftAction = () => [...root.querySelectorAll("button")].find(b => b.textContent === "Review shift milestones");
const shiftPanel = () => root.querySelector('[aria-label="Shift milestone preview"]');
const shiftReply = ({ id = shiftOrder.id, revision = 5, reviewed = true } = {}) => {
  const submitted = { deliverableId: `dlv_${(id === shiftOrder.id ? "a" : "b").repeat(32)}`, revision, step: "delivery_submitted", at: 1_798_640_000_000 };
  return { v: 1, orgId: "fixture-org", producingWorkspaceId: "support", requestingWorkspaceId: "eng", workOrderId: id, revision, submitted,
    verdict: reviewed ? { ...submitted, step: "delivery_reviewed", decision: "accepted" } : null };
};
const showShift = async ({ workspace = "support", actor = shiftActor, offered = true, previewActor = actor, origin = "https://shift.test" }: {
  workspace?: string; actor?: string; offered?: boolean; previewActor?: string; origin?: string;
} = {}) => {
  setAccount(shiftAccount);
  await act(async () => { render(h(WorkOrderHistory, { key: [workspace, actor].join("/"), account: shiftAccount, workspace, person: actor,
    workspaceName: "Fixture workspace", onClose: vi.fn(),
    shiftMarker: offered ? { workspace, actor: previewActor, org: "fixture-org", origin, isCurrent: () => true } : undefined }), root); });
};
function stubShift(check: (path: string) => unknown) {
  fx.request.mockImplementation(async (account: string, method: string, path: string) => {
    expect(account).toBe(shiftAccount);
    expect(method).toBe("GET");
    if (path === "/workspaces/support/work-orders") return { sent: [], received: [shiftOrder, shiftSibling] };
    if (path === "/workspaces/eng/work-orders") return { sent: [shiftOrder], received: [] };
    if (path === `/work-orders/${shiftOrder.id}/timeline`) return timeline(shiftOrder.id, "retained");
    if (path === `/work-orders/${shiftSibling.id}/timeline`) return timeline(shiftSibling.id, "other retained");
    if (path === shiftPath() || path === shiftPath(shiftSibling.id)) return check(path);
    throw new Error("Unexpected non-preview read");
  });
}
const openShiftTimeline = (id = shiftOrder.id) => click(`View timeline for Same shift work (${id})`);

it("checks only the current shared shift milestones on a deliberate no-store read and shares nothing", async () => {
  let finish!: (v: unknown) => void;
  const held = new Promise(resolve => { finish = resolve; });
  stubShift(() => held);
  await showShift();
  await openShiftTimeline();
  await vi.waitFor(() => expect(shiftAction()).toBeDefined());
  expect(fx.freshSummary).not.toHaveBeenCalled();
  const button = need(shiftAction(), "shift milestone action");
  await act(async () => { button.click(); button.click(); });
  expect(fx.freshSummary).toHaveBeenCalledTimes(1);
  expect(fx.freshSummary).toHaveBeenCalledWith("GET", `/api/v1/portal/${shiftAccount}${shiftPath()}`, undefined,
    expect.objectContaining({ cache: "no-store", signal: expect.any(AbortSignal) }));
  expect(shiftPanel()?.textContent).toContain("Checking the current delivery");
  await act(async () => finish(shiftReply()));
  await vi.waitFor(() => expect(shiftPanel()?.textContent).toContain("Shared delivery revision 5 when checked"));
  expect(shiftPanel()?.textContent).toContain("Delivery submitted");
  expect(shiftPanel()?.textContent).toContain("Delivery reviewed");
  expect(shiftPanel()?.textContent).toContain("Accepted");
  expect(shiftPanel()?.textContent).toContain("two teams");
  expect(shiftPanel()?.textContent).toContain("Nothing has been shared");
  expect(shiftPanel()?.textContent).not.toContain("dlv_");
  expect(shiftPanel()?.querySelector("a,input")).toBeNull();
  expect(fx.request.mock.calls.map(([, method, path]) => [method, path])).toEqual([
    ["GET", "/workspaces/support/work-orders"], ["GET", `/work-orders/${shiftOrder.id}/timeline`], ["GET", shiftPath()],
  ]);
  expect(fx.saved.size).toBe(0);
});

it("does not offer the shift preview for the requesting team, a nonmanager or the wrong person", async () => {
  stubShift(() => { throw new Error("Unexpected shift read"); });
  for (const scope of [{ workspace: "eng" }, { offered: false }, { previewActor: "different-person" }]) {
    await showShift(scope);
    await openShiftTimeline();
    await vi.waitFor(() => expect(root.textContent).toContain("This history shows shared milestones"));
    expect(shiftAction()).toBeUndefined();
    await click("Back to work orders");
  }
  expect(fx.freshSummary).not.toHaveBeenCalled();
});

it.each<[Record<string, unknown>, string]>([
  [{ v: 0 }, "older version"],
  [{ workOrderId: shiftSibling.id }, "same-title different order"],
  [{ requestingWorkspaceId: "other-team" }, "wrong team"],
  [{ producingWorkspaceId: "other-team" }, "wrong producing team"],
  [{ verdict: { ...shiftReply().verdict, revision: 4 } }, "wrong verdict revision"],
  [{ verdict: { ...shiftReply().verdict, deliverableId: `dlv_${"c".repeat(32)}` } }, "different verdict record"],
  [{ verdict: { ...shiftReply().verdict, reasons: ["Private text"] } }, "unexpected detail"],
  [{ submitted: { ...shiftReply().submitted, at: Number.MAX_SAFE_INTEGER } }, "non-renderable date"],
])("fails closed on a malformed shift response (%j, %s)", async (change, _case) => {
  stubShift(() => ({ ...shiftReply(), ...change }));
  await showShift();
  await openShiftTimeline();
  await click("Review shift milestones");
  await vi.waitFor(() => expect(shiftPanel()?.textContent).toContain("Portal could not confirm"));
  expect(shiftPanel()?.textContent).not.toContain("Shared delivery revision");
  expect(shiftPanel()?.textContent).not.toContain("Private text");
});

it("clears confirmed shift details before a new read and separates denial, unavailability and a confirmed missing verdict", async () => {
  let take: () => unknown = () => shiftReply({ reviewed: false });
  stubShift(() => take());
  await showShift();
  await openShiftTimeline();
  await click("Review shift milestones");
  await vi.waitFor(() => expect(shiftPanel()?.textContent).toContain("No verdict was recorded for this revision when checked."));
  let deny!: (e: unknown) => void;
  take = () => new Promise((_, reject) => { deny = reject; });
  await click("Review shift milestones");
  expect(shiftPanel()?.textContent).not.toContain("Shared delivery revision");
  await act(async () => deny({ status: 403, code: "forbidden", message: "hidden detail" }));
  await vi.waitFor(() => expect(shiftPanel()?.textContent).toContain("Portal did not allow this preview"));
  expect(shiftPanel()?.textContent).not.toContain("hidden detail");
  take = () => Promise.reject({ status: 404, code: "not_found", message: "No such endpoint." });
  await click("Review shift milestones");
  await vi.waitFor(() => expect(shiftPanel()?.textContent).toContain("unavailable in this Portal view"));
  expect(shiftPanel()?.textContent).not.toContain("There are no milestones");
  expect(fx.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
});

it("drops a held same-title shift preview on Back, a different order or an A-to-B-to-A host scope change", async () => {
  let finish!: (value: unknown) => void;
  let held = new Promise(resolve => { finish = resolve; });
  stubShift(path => path === shiftPath() ? held : shiftReply({ id: shiftSibling.id, revision: 7 }));
  await showShift();
  await openShiftTimeline();
  await click("Review shift milestones");
  const prior = fx.freshSummary.mock.lastCall?.[3] as RequestInit | undefined;
  await click("Back to work orders");
  expect(prior?.signal?.aborted).toBe(true);
  await openShiftTimeline(shiftSibling.id);
  await click("Review shift milestones");
  await vi.waitFor(() => expect(shiftPanel()?.textContent).toContain("revision 7"));
  await act(async () => finish(shiftReply()));
  expect(shiftPanel()?.textContent).not.toContain("revision 5");

  await click("Back to work orders");
  await openShiftTimeline();
  held = new Promise(resolve => { finish = resolve; });
  await click("Review shift milestones");
  const scoped = fx.freshSummary.mock.lastCall?.[3] as RequestInit | undefined;
  await act(async () => {
    fx.context.workspace = "fixture-other";
    for (const event of fx.contextListeners) event();
    fx.context.workspace = "fixture-host";
    for (const event of fx.contextListeners) event();
    finish(shiftReply());
  });
  expect(scoped?.signal?.aborted).toBe(true);
  expect(shiftPanel()).toBeNull();
});

it("keeps only the same work order's still-listed delivery revision selected on refresh", async () => {
  const fixtureAccount = "delivery-choice-fixture";
  const first = row("focused-order", "Original order");
  const other = row("another-order", "Different order");
  const details = (id: string, revisions: number[]) => {
    const sample = timeline(id, "sample");
    return { ...sample, events: revisions.map(revision => ({
      ...sample.events[0]!, id: `submitted-${revision}`, step: "delivery_submitted", revision,
    })) };
  };
  let visible = [1, 2];
  let nextRefresh: Promise<unknown> | undefined;
  fx.request.mockImplementation(async (account, method, path) => {
    expect(account).toBe(fixtureAccount);
    expect(method).toBe("GET");
    if (path === "/workspaces/eng/work-orders") return { sent: [first, other], received: [] };
    if (path === "/work-orders/another-order/timeline") return details(other.id, [1, 2]);
    expect(path).toBe("/work-orders/focused-order/timeline");
    return nextRefresh ?? details(first.id, visible);
  });
  await show(fixtureAccount);
  await click("View timeline for Original order (focused-order)");
  const select = () => root.querySelector<HTMLSelectElement>('section[aria-label="Shared delivery reports"] select');
  await vi.waitFor(() => expect(select()).not.toBeNull());
  const chooseFirst = async () => {
    const control = need(select(), "report revision");
    await act(async () => { control.value = "1"; control.dispatchEvent(new Event("change", { bubbles: true })); });
  };
  await chooseFirst();
  const openReport = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Open exact report");
  expect(openReport()?.disabled).toBe(false);
  let finish!: (value: unknown) => void;
  nextRefresh = new Promise(resolve => { finish = resolve; });
  try {
    const oldSelect = need(select(), "current select");
    const refresh = need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Refresh timeline"), "Refresh timeline");
    await act(async () => { refresh.click(); oldSelect.value = "2"; oldSelect.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(select()).toBeNull();
    expect(root.textContent).toContain("Loading timeline");
  } finally { await act(async () => { finish(details(first.id, visible)); }); }
  nextRefresh = undefined;
  await vi.waitFor(() => expect(select()).not.toBeNull());
  expect(openReport()?.disabled, "The same confirmed delivery revision should stay selected").toBe(false);
  expect(select()?.value).toBe("1");
  expect(fx.request.mock.calls.map(([, , path]) => path)).toEqual([
    "/workspaces/eng/work-orders", "/work-orders/focused-order/timeline", "/work-orders/focused-order/timeline",
  ]);

  visible = [2];
  await click("Refresh timeline");
  await vi.waitFor(() => expect(select()).not.toBeNull());
  expect(select()?.value).toBe("");
  visible = [1, 2];
  await click("Refresh timeline");
  await vi.waitFor(() => expect(select()).not.toBeNull());
  expect(select()?.value).toBe("");
  await chooseFirst();
  await click("Back to work orders");
  await click("View timeline for Different order (another-order)");
  await vi.waitFor(() => expect(select()).not.toBeNull());
  expect(select()?.value).toBe("");
  expect(fx.request.mock.calls.every(([, method, path]) => method === "GET" &&
    ["/workspaces/eng/work-orders", "/work-orders/focused-order/timeline", "/work-orders/another-order/timeline"].includes(path))).toBe(true);
});

it("does not accept a work-order handoff after cancelling its review", async () => {
  const { AssignmentIncoming } = await import("./sections/AssignmentIncoming");
  setAccount("fixture");
  const offer = { id:"fixture-offer", workOrderId:"fixture-order", nomineeId:"fixture-nominee",
    proposedBy:"fixture-lead", state:"offered" as const, expiresAt:Date.now()+60_000 };
  const onSettled = vi.fn();
  fx.request.mockResolvedValue({ offer:{ ...offer, state:"accepted" } });
  await act(async () => render(h(AssignmentIncoming, { account:"fixture", offer, onSettled }), root));
  await click("Review incoming handoff");
  const control = (label: string) => need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label), label);
  const oldConfirm = control("Confirm handoff acceptance");
  await act(async () => { control("Cancel review").click(); oldConfirm.click(); });
  expect(fx.request).not.toHaveBeenCalled();
  expect(onSettled).not.toHaveBeenCalled();
  await click("Review incoming handoff");
  const fresh = control("Confirm handoff acceptance");
  await act(async () => { fresh.click(); fresh.click(); });
  expect(fx.request).toHaveBeenCalledExactlyOnceWith("fixture", "POST", "/work-orders/fixture-order/assignment-offers/fixture-offer/accept", { confirmed:true });
  await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
});

it("does not send a work-order handoff acceptance after the reviewed offer deadline", async () => {
  const { AssignmentIncoming } = await import("./sections/AssignmentIncoming");
  setAccount("fixture");
  const expiresAt = Date.now() + 60_000;
  const offer = { id: "fixture-offer", workOrderId: "fixture-order", nomineeId: "fixture-nominee",
    proposedBy: "fixture-lead", state: "offered" as const, expiresAt };
  fx.request.mockResolvedValue({ offer: { ...offer, state: "accepted" } });
  await act(async () => render(h(AssignmentIncoming, { account: "fixture", offer }), root));
  await click("Review incoming handoff");
  const now = vi.spyOn(Date, "now").mockReturnValue(expiresAt);
  try {
    await click("Confirm handoff acceptance");
    expect(fx.request).not.toHaveBeenCalled();
    expect(root.textContent).toContain("The response window ended.");
    expect(root.textContent).not.toContain("Your handoff acceptance was recorded.");
  } finally { now.mockRestore(); }
});

it.each(["acceptance","withdrawal"] as const)("closes an open work-order handoff review at its deadline (%s)", async decision => {
  const { AssignmentIncoming } = await import("./sections/AssignmentIncoming");
  const control = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  vi.useFakeTimers();
  try {
    setAccount("fixture");
    const expiresAt = Date.now() + 500;
    const offer = { id:"timer-offer", workOrderId:"fixture-order", nomineeId:"fixture-nominee",
      proposedBy:"fixture-lead", state:"offered" as const, expiresAt };
    const outgoing = decision === "withdrawal";
    const start = outgoing ? "Review withdrawal" : "Review incoming handoff";
    const confirm = `Confirm handoff ${decision}`;
    await act(() => render(h(AssignmentIncoming, { account:"fixture", offer, outgoing, allowDismiss:true }), root));
    await act(() => need(control(start), "work-order review button").click());
    const oldConfirm = need(control(confirm), "work-order confirmation");
    await act(async () => { await vi.advanceTimersByTimeAsync(499); });
    expect(control(confirm)).toBe(oldConfirm);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(root.textContent, "Work-order review closes when its own deadline passes").toContain("The response window ended.");
    expect(control(confirm)).toBeUndefined();
    expect(control(start)).toBeUndefined();
    await act(() => oldConfirm.click());
    expect(fx.request).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    vi.useRealTimers();
  }
});

it("discards the earlier selected order’s response after opening another timeline", async () => {
  let finish!: (data: unknown) => void;
  const delayed = new Promise(resolve => { finish = resolve; });
  fx.request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/work-orders")) return { sent: [row("first", "First fixture"), row("second", "Second fixture")], received: [] };
    if (path.includes("/first/")) return delayed;
    return timeline("second", "delivery-two");
  });
  await show();
  await click("View timeline for First fixture (first)");
  await click("Back to work orders");
  await click("View timeline for Second fixture (second)");
  await vi.waitFor(() => expect(root.textContent).toContain("No run outcome was reported"));
  await act(async () => { finish({ ...timeline("first", "delivery-one"),
    events: [{ ...timeline("first", "delivery-one").events[0], certainty: "reported", state: "succeeded" }] }); });
  expect(root.querySelector('section[aria-label="Work order timeline"]')?.textContent).toContain("Second fixture");
  expect(root.textContent).not.toContain("Team report");
  expect(root.textContent).toContain("earlier milestones are not shown");
});

it("returns focus to the exact timeline launcher after reviewing same-name work across both teams", async () => {
  const target = (direction: "Sent" | "Received", id: string) =>
    [...root.querySelectorAll<HTMLButtonElement>(`section[aria-label="${direction} work orders"] button`)]
      .find(b => b.getAttribute("aria-label") === `View timeline for Same objective (${id})`);
  const back = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Back to work orders");
  let finish!: (data: unknown) => void;
  const held = new Promise(resolve => { finish = resolve; });
  fx.request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/work-orders")) return {
      sent: [row("focus-sent", "Same objective")],
      received: [{ ...row("focus-received", "Same objective"), from: { id: "support", name: "Support" }, to: { id: "eng", name: "Engineering" } }],
    };
    if (path.includes("/focus-received/")) return held;
    return timeline("focus-sent", "sent-fixture");
  });
  try {
    await show("focus-fixture");
    await vi.waitFor(() => expect(target("Received", "focus-received")).toBeDefined());
    const received = need(target("Received", "focus-received"), "received launcher");
    received.focus();
    await click("View timeline for Same objective (focus-received)");
    expect(document.activeElement).toBe(back());
    await click("Back to work orders");
    const restored = target("Received", "focus-received");
    expect(restored).not.toBe(received);
    expect(document.activeElement).toBe(restored);
    await act(async () => { finish(timeline("focus-received", "received-fixture")); });
    expect(document.activeElement).toBe(restored);
    await click("View timeline for Same objective (focus-sent)");
    expect(document.activeElement).toBe(back());
    await click("Back to work orders");
    expect(document.activeElement).toBe(target("Sent", "focus-sent"));
    expect(fx.request.mock.calls.map(([, , p]) => p)).toEqual([
      "/workspaces/eng/work-orders", "/work-orders/focus-received/timeline", "/work-orders/focus-sent/timeline",
    ]);
  } finally { finish(timeline("focus-received", "received-fixture")); }
});

it("returns focus to the work-order heading if the launcher is not in the current list", async () => {
  fx.request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/work-orders")) return { sent: [row("fallback-order")], received: [] };
    return timeline("fallback-order", "fallback-fixture");
  });
  await show("focus-fallback");
  await click("View timeline for Review fixture (fallback-order)");
  fx.context.workspace = "next-host";
  await click("Back to work orders");
  expect(document.activeElement?.textContent).toBe("Work order list");
  expect(fx.request).toHaveBeenCalledTimes(2);
});

it.each([false,true])("returns focus to the comparison launcher or heading (changed workspace: %s)", async changed => {
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  fx.request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    expect(path).toBe("/workspaces/eng/work-orders");
    return {
      sent: [row("support-order"), { ...row("design-order"), to: { id: "design", name: "Design" } }],
      received: [],
    };
  });
  await show(changed ? "comparison-focus-changed" : "comparison-focus-current");
  await vi.waitFor(() => expect(button("Compare recommendations")).toBeDefined());
  const launcher = need(button("Compare recommendations"), "comparison launcher");
  launcher.focus();
  await click("Compare recommendations");
  expect(document.activeElement, "Comparison should focus Back when its launcher is replaced").toBe(button("Back to work orders"));
  expect(root.querySelector('[aria-label="Compare recommendations"]')).not.toBeNull();
  if (changed) fx.context.workspace = "next-host";
  await click("Back to work orders");
  const returned = changed ? root.querySelector("h3") : button("Compare recommendations");
  expect(returned).not.toBe(launcher);
  expect(document.activeElement).toBe(returned);
  if (changed) expect(returned?.textContent).toBe("Work order list");
  expect(fx.request).toHaveBeenCalledTimes(1);
});

it("does not open work order rows retired by an explicit refresh", async () => {
  let lists = 0;
  let finish!: (data: unknown) => void;
  const refreshed = new Promise(resolve => { finish = resolve; });
  fx.request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (!path.endsWith("/work-orders")) return timeline("fresh", "delivery-fresh");
    return ++lists === 1 ? { sent: [row("old", "Old fixture")], received: [] } : refreshed;
  });
  await show();
  const control = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
  await vi.waitFor(() => expect(control("Refresh work orders")).toBeTruthy());
  const refresh = need(control("Refresh work orders"), "refresh work orders");
  const old = need(control("View timeline for Old fixture (old)"), "old timeline");
  await act(() => { refresh.click(); old.click(); refresh.click(); });
  expect(root.textContent).toContain("Loading work orders");
  expect(fx.request.mock.calls.some(call => String(call[2]).includes("/old/"))).toBe(false);
  expect(lists).toBe(2);

  await act(async () => { finish({ sent: [row("fresh", "Fresh fixture")], received: [] }); });
  await click("View timeline for Fresh fixture (fresh)");
  await vi.waitFor(() => expect(root.querySelector('section[aria-label="Work order timeline"]')?.textContent).toContain("Fresh fixture"));
  expect(fx.request.mock.calls.filter(call => String(call[2]).endsWith("/timeline"))).toHaveLength(1);
});

it("opens only the original read-only delivery when this Portal lacks the timeline route", async () => {
  fx.request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/work-orders")) return { sent: [row("old", "Legacy fixture")], received: [] };
    if (path.endsWith("/timeline")) throw { code: "not_found", status: 404, message: "No such endpoint." };
    return { deliverable: { workOrderId: "old", summary: { delivered: 2, verdict: "accepted", accepted: true },
      revisions: [{ number: 2, verdict: { decision: "accepted" }, artifact: { title: "Approved report", sections: [{ heading: "Findings", body: "Existing shared report text." }] } }] } };
  });
  await show();
  await click("View timeline for Legacy fixture (old)");
  expect(fx.request.mock.calls.some(c => String(c[2]).endsWith("/deliverable"))).toBe(false);
  await click("Open saved delivery");
  await vi.waitFor(() => expect(root.textContent).toContain("Existing shared report text."));
  expect(root.textContent).toContain("Approved report");
  expect(root.textContent).toContain("Accepted");
  expect(root.textContent).not.toContain("Open verification checkpoints");
  expect(root.textContent).not.toContain("Prepare delivery report");
});

it("does not display legacy report text if the delivery belongs to another work order", async () => {
  fx.request.mockImplementation(async (_account, _method, path) => {
    if (path.endsWith("/work-orders")) return { sent: [row("wanted")], received: [] };
    if (path.endsWith("/timeline")) throw { code: "upstream_error", status: 405, message: "Method Not Allowed" };
    return { deliverable: { workOrderId: "different", summary: { delivered: 1, verdict: "accepted", accepted: true },
      revisions: [{ number: 1, verdict: { decision: "accepted" }, artifact: { title: "Other title", sections: [{ heading: "Facts", body: "Other report text." }] } }] } };
  });
  await show();
  await click("View timeline for Review fixture (wanted)");
  await click("Open saved delivery");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm the saved delivery for this work order."));
  expect(root.textContent).not.toContain("Other report text.");
});

it("does not switch to the compatibility view when a timeline is hidden or access fails", async () => {
  for (const error of [
    { code: "not_found", status: 404, message: "Work order not found." },
    { code: "forbidden", status: 403, message: "Forbidden" },
    { code: "timeout", status: 504, message: "Timed out" },
  ]) {
    fx.request.mockReset().mockImplementation(async (_account, _method, path) => {
      if (path.endsWith("/work-orders")) return { sent: [row("protected")], received: [] };
      throw error;
    });
    await act(async () => render(null, root));
    await show();
    await click("View timeline for Review fixture (protected)");
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).not.toBeNull());
    expect(root.textContent).not.toContain("Open saved delivery");
    expect(fx.request.mock.calls.some(c => String(c[2]).endsWith("/deliverable"))).toBe(false);
  }
});

it("never displays a mismatched response and keeps the selected order on a read failure", async () => {
  fx.request.mockImplementation(async (_account, _method, path) => path.endsWith("/work-orders")
    ? { sent: [row("expected")], received: [] } : timeline("another-order", "not-mine"));
  await show();
  await click("View timeline for Review fixture (expected)");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm the timeline for this work order."));
  expect(root.textContent).not.toContain("No run outcome was reported");
  expect(root.textContent).toContain("expected");
  expect(root.textContent).not.toContain("another-order");
});

it("does not display a late timeline after the connected account changes", async () => {
  let finish!: (data: unknown) => void;
  const delayed = new Promise(resolve => { finish = resolve; });
  fx.request.mockImplementation(async (account, _method, path) => {
    if (account === "other-account") return { sent: [], received: [] };
    if (path.endsWith("/work-orders")) return { sent: [row("old-order", "Old account order")], received: [] };
    return delayed;
  });
  await show();
  await click("View timeline for Old account order (old-order)");
  await show("other-account");
  await vi.waitFor(() => expect(root.textContent).toContain("No sent work orders"));
  await act(async () => { finish(timeline("old-order", "old-record")); });
  expect(root.textContent).not.toContain("Old account order");
  expect(root.textContent).not.toContain("No run outcome");
  expect(fx.request.mock.calls.every(([,method]) => method === "GET")).toBe(true);
});

it("clearing a verification outcome before Review leaves the next choice editable", async () => {
  const order = { ...row("review-pick", "Current verification"), status: "delivered" };
  fx.request.mockImplementation(async (account, method, route: string) => {
    expect(account).toBe("verification-outcome-fixture");
    expect(method).toBe("GET");
    if (route === "/workspaces/support/work-orders") return { sent: [], received: [order] };
    if (route === "/work-orders/review-pick/timeline") return timeline(order.id, "fixture-delivery");
    if (route === "/work-orders/review-pick/verification-checkpoints") return {
      acceptedRevision: { number: 2, binding: "f".repeat(64) }, canPropose: true, canReview: false, checkpoints: [],
    };
    throw new Error(`Unexpected request ${method} ${route}`);
  });
  await show("verification-outcome-fixture", "support", "provider-person");
  await click("View timeline for Current verification (review-pick)");
  await click("Open verification checkpoints");
  await choose("Reported verification outcome", "failed");
  const label = need([...root.querySelectorAll("label")].find(l => l.textContent?.trim() === "Reported verification outcome"), "outcome label");
  const field = need(document.getElementById(label.htmlFor) as HTMLSelectElement | null, "outcome selector");
  const review = need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Review verification report"), "review control");
  await act(() => {
    field.value = "";
    field.dispatchEvent(new Event("change", { bubbles: true }));
    review.click();
  });
  expect(field.disabled, "Cleared outcome must not lock the verification picker").toBe(false);
  expect(field.value).toBe("");
  expect(root.textContent).not.toContain("Send for review");
  await choose("Reported verification outcome", "passed");
  await click("Review verification report");
  expect(root.textContent).toContain("Report passed for revision 2?");
  expect(root.textContent).toContain("Send for review");
  expect(fx.request.mock.calls.map(([, method]) => method)).toEqual(["GET", "GET", "GET"]);
  expect(fx.saved.size).toBe(0);
});

it.each([false, true])("retries only local cleanup of a confirmed verification (competing check: %s)", async competing => {
  const account = "verify-cleanup-fixture", viewer = "cleanup-provider";
  const order = { ...row("verify-cleanup", "Verified result"), status: "delivered" };
  const binding = "a".repeat(64);
  const checkpoint = { id: "cleanup-result", revision: 2, outcome: "failed", state: "awaiting_review", scope: "not_reported",
    portalObservedRun: false, reportedBy: { id: viewer, name: "Provider" }, reportedAt: 1, review: null };
  fx.request.mockImplementation(async (owner, method, route: string) => {
    expect(owner).toBe(account);
    if (route.endsWith("/work-orders") && method === "GET") return { sent: [], received: [order] };
    if (route.endsWith("/timeline") && method === "GET") return timeline(order.id, "fixture-delivery");
    if (route.endsWith("/verification-checkpoints") && method === "GET") return {
      acceptedRevision: { number: 2, binding }, canPropose: true, canReview: false, checkpoints: [],
    };
    if (route.endsWith("/verification-checkpoints") && method === "POST") {
      // Only fail the exact local cleanup, not the pre-submit reservation.
      fx.failSave = true;
      return { checkpoint };
    }
    throw new Error(`Unexpected call ${method} ${route}`);
  });
  await show(account, "support", viewer);
  await click("View timeline for Verified result (verify-cleanup)");
  await click("Open verification checkpoints");
  await choose("Reported verification outcome", "failed");
  await click("Review verification report");
  await click("Send for review");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal confirmed"));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  expect(button("Retry local cleanup"), "Confirmed verification needs local cleanup only").toBeDefined();
  expect(button("Check Portal for this verification")).toBeUndefined();
  const attempts = fx.request.mock.calls.length;
  const marker = need([...fx.saved.keys()][0], "reserved marker");
  await click("Retry local cleanup");
  await vi.waitFor(() => expect(button("Retry local cleanup")?.disabled).toBe(false));
  expect(fx.saved.has(marker)).toBe(true);
  expect(fx.request.mock.calls).toHaveLength(attempts);

  const replacement = { kind: "proposal", id: "competing-receipt", revision: { number: 2, binding }, outcome: "passed" };
  if (competing) fx.saved.set(marker, replacement);
  fx.failSave = false;
  await click("Retry local cleanup");
  await vi.waitFor(() => expect(root.textContent).toContain("Verification report saved; awaiting its own review."));
  expect(button("Retry local cleanup")).toBeUndefined();
  expect(fx.request.mock.calls).toHaveLength(attempts);
  expect(fx.request.mock.calls.filter(([,method]) => method === "POST")).toHaveLength(1);
  if (competing) {
    expect(fx.saved.get(marker)).toEqual(replacement);
    expect(button("Check Portal for this verification")).toBeDefined();
  } else {
    expect(fx.saved.has(marker)).toBe(false);
    expect(button("Check Portal for this verification")).toBeUndefined();
  }
});

it("recovers the exact verification receipt without another write after a lost reply", async () => {
  const order = { ...row("verify-order", "Verification fixture"), status: "delivered" };
  const binding = "a".repeat(64);
  let requestId = "";
  let posted = 0;
  let mismatched = true;
  const checkpoint = { id: "vcp_saved", revision: 2, outcome: "failed", state: "awaiting_review", scope: "not_reported",
    portalObservedRun: false, reportedBy: { id: "provider-person", name: "Provider" }, reportedAt: 1, review: null };
  fx.request.mockImplementation(async (account, method, route: string, body?: { requestId: string; outcome: string; binding: string }) => {
    expect(account).toBe("provider");
    if (route.endsWith("/work-orders")) return { sent: [], received: [order] };
    if (route.endsWith("/timeline")) return timeline(order.id, "fixture-delivery");
    if (route.endsWith("/verification-checkpoints") && method === "GET") return {
      acceptedRevision: { number: 2, binding }, canPropose: true, canReview: false, checkpoints: [],
    };
    if (route.endsWith("/verification-checkpoints") && method === "POST") {
      posted++;
      expect(body).toMatchObject({ binding, outcome: "failed" });
      requestId = need(body, "body").requestId;
      throw { status: 503, message: "Fixture lost the confirmation" };
    }
    expect(method).toBe("GET");
    expect(route).toBe(`/work-orders/verify-order/verification-checkpoints/requests/${requestId}`);
    return { workOrderId: mismatched ? "another" : order.id, binding, requestId, checkpoint };
  });
  await show("provider", "support", "provider-person");
  await click("View timeline for Verification fixture (verify-order)");
  await click("Open verification checkpoints");
  await choose("Reported verification outcome", "failed");
  await click("Review verification report");
  expect(posted).toBe(0);
  fx.failSave = true;
  await click("Send for review");
  await vi.waitFor(() => expect(root.textContent).toContain("nothing was sent"));
  expect(posted).toBe(0);
  fx.failSave = false;
  await click("Send for review");
  await vi.waitFor(() => expect(posted).toBe(1));
  await click("Back to the timeline");
  await click("Open verification checkpoints");
  await click("Check Portal for this verification");
  await vi.waitFor(() => expect(root.textContent).toContain("did not confirm this exact verification"));
  mismatched = false;
  await click("Check Portal for this verification");
  await vi.waitFor(() => expect(root.textContent).toContain("Verification report saved; awaiting its own review."));
  expect(root.textContent).not.toContain("Later verification reviewed");
  await vi.waitFor(() => expect(posted).toBe(1));
  expect(fx.saved.size).toBe(0);
});

it("does not offer replay from a stale accepted revision after an exact receipt is absent", async () => {
  const order = { ...row("verify-shift", "Handoff fixture"), status: "delivered" };
  const binding = "a".repeat(64);
  let requestId = "";
  let reads = 0, writes = 0;
  fx.request.mockImplementation(async (_account, method, route: string, body?: { requestId: string }) => {
    if (route.endsWith("/work-orders")) return { sent: [], received: [order] };
    if (route.endsWith("/timeline")) return timeline(order.id, "fixture-delivery");
    if (route.endsWith("/verification-checkpoints") && method === "GET") {
      reads++;
      if (reads === 2) throw { status: 503, message: "Cannot refresh the accepted revision" };
      return {
        acceptedRevision: reads === 1 ? { number: 1, binding } : { number: 2, binding: "b".repeat(64) },
        canPropose: true, canReview: false, checkpoints: [],
      };
    }
    if (route.endsWith("/verification-checkpoints") && method === "POST") {
      writes++; requestId = need(body, "body").requestId;
      throw { status: 503, message: "Fixture never stored the request" };
    }
    expect(method).toBe("GET");
    expect(route).toBe(`/work-orders/${order.id}/verification-checkpoints/requests/${requestId}`);
    throw { status: 404, message: "No report" };
  });
  await show("provider", "support", "provider-person");
  await click("View timeline for Handoff fixture (verify-shift)");
  await click("Open verification checkpoints");
  await choose("Reported verification outcome", "passed");
  await click("Review verification report");
  await click("Send for review");
  await click("Check Portal for this verification");
  await vi.waitFor(() => expect(root.textContent).toContain("Could not refresh the accepted revision"));
  expect(root.textContent).not.toContain("Repeat this exact request");
  expect(root.textContent).not.toContain("Dismiss local check");
  expect(fx.saved.size).toBe(1);
  await click("Check Portal for this verification");
  await vi.waitFor(() => expect(root.textContent).toContain("Accepted revision 2"));
  expect(root.textContent).toContain("Dismiss local check for revision 1");
  expect(root.textContent).not.toContain("Repeat this exact request");
  await click("Dismiss local check for revision 1");
  await vi.waitFor(() => expect(fx.saved.size).toBe(0));
  expect(writes).toBe(1);
});

it("does not revive a verification read when the host leaves and returns to its original workspace", async () => {
  const order = { ...row("held-verification", "Held verification"), status: "delivered" };
  let release!: (data: unknown) => void;
  const held = new Promise(resolve => { release = resolve; });
  fx.request.mockImplementation(async (_account, method, route: string) => {
    expect(method).toBe("GET");
    if (route.endsWith("/work-orders")) return { sent: [order], received: [] };
    if (route.endsWith("/timeline")) return timeline(order.id, "fixture-delivery");
    return held;
  });
  await show();
  await click("View timeline for Held verification (held-verification)");
  await click("Open verification checkpoints");
  await vi.waitFor(() => expect(fx.request.mock.calls.some(([, , route]) => String(route).endsWith("/verification-checkpoints"))).toBe(true));
  await act(async () => {
    fx.context.workspace = "other";
    fx.contextListeners.forEach(fn => { fn(); });
    fx.context.workspace = "fixture-host";
    fx.contextListeners.forEach(fn => { fn(); });
    release({ acceptedRevision: { number: 2, binding: "b".repeat(64) }, canPropose: true, canReview: false, checkpoints: [] });
  });
  expect(root.textContent).toContain("The Portal workspace changed. Reopen the work order.");
  expect(root.textContent).not.toContain("Accepted revision 2");
  expect(root.textContent).not.toContain("Review verification report");
});

if (process.env.MINI_P100_PACKAGED === "1") it("recovers cross-team verification receipts after both private Mini hosts restart", async () => {
  const { MINI_P63_PORTAL: address, MINI_P63_FROM: from, MINI_P63_TO: to, MINI_P63_ORDER: order,
    MINI_P100_ORG: org, MINI_P100_PROVIDER_ID: providerId, MINI_P100_REVIEWER_ID: reviewerId,
    MINI_P100_HOST: binary, MINI_P100_HOST_SHA256: hash, MINI_P100_APP_SHA256: appHash } = process.env;
  const url = new URL(address ?? "");
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || !from || !to || !order || !org ||
    !providerId || !reviewerId || providerId === reviewerId || !binary || !hash || !appHash ||
    !/^[0-9a-f]{64}$/.test(appHash) || createHash("sha256").update(readFileSync(binary)).digest("hex") !== hash) {
    throw new Error("Expected digest-pinned private test fixture inputs.");
  }
  const appId = "dev.mini.portal";
  const make = () => guardedHostFixture(binary, appId, (code, message, status) => new PortalError(code, message, status));
  const provider = await make(), reviewer = await make();
  type Fixture = typeof provider;
  type Host = Awaited<ReturnType<Fixture["open"]>>;
  type Profile = { host: Host; fixture: Fixture; account: string; org: string; workspace: string; team: string; person: string };
  const verify = async (host: Host) => expect(await host.shell("GET", `/apps/${appId}`))
    .toMatchObject({ id: appId, firstParty: true, enabled: true, sha256: appHash });
  const connect = async (fixture: Fixture, email: string, team: string, person: string): Promise<Profile> => {
    const host = await fixture.open();
    const { id: account } = await host.shell("POST", "/accounts", { portalUrl: url.origin, email, password: "correct horse" });
    const workspace = `${account}/${team}`;
    await host.shell("PUT", "/contexts/active", { account, org, workspace });
    const installed = await host.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: appId }, trustFirstParty: true });
    if (installed.status === "review") await host.shell("POST", "/apps/install/confirm", { reviewId: installed.review.id,
      grants: installed.review.capabilities.filter((x: { id: string; autoGranted: boolean }) => !x.autoGranted && ["storage.kv", "portal.api"].includes(x.id)).map((x: { id: string }) => x.id) });
    await verify(host);
    return { fixture, host, account, org, workspace, team, person };
  };
  const reopen = async (profile: Profile) => {
    await act(async () => render(null, root));
    Object.assign(fx.context, { account: profile.account, org, workspace: profile.workspace });
    fx.device.kv = await profile.host.appKv();
    await show(profile.account, profile.team, profile.person);
    await click(`View timeline for Summarise refund tickets for 1.4 (${order})`);
    await click("Open verification checkpoints");
  };
  const restart = async (profile: Profile) => {
    await act(async () => render(null, root));
    const pid = profile.host.pid;
    profile.host = await profile.fixture.restart();
    expect(profile.host.pid).not.toBe(pid);
    expect((await profile.host.shell("GET", "/contexts")).active).toMatchObject({
      account: profile.account, org, workspace: profile.workspace,
    });
    await verify(profile.host);
  };
  const waitText = (text: string) => vi.waitFor(() => expect(root.textContent).toContain(text));
  const check = "Check Portal for this verification";
  const missingCheck = () => expect([...root.querySelectorAll("button")].some(b => b.textContent?.trim() === check)).toBe(false);
  const route = `/work-orders/${order}/verification-checkpoints`;
  try {
    const a = await connect(provider, "omar@acme.test", to, providerId);
    const b = await connect(reviewer, "priya@acme.test", from, reviewerId);
    const req = <T,>(profile: Profile, method: string, path: string, body?: unknown) =>
      profile.host.appRequest<T>(method, `/portal/${profile.account}${path}`, body);
    const before = await req(b, "GET", `/work-orders/${order}/deliverable`);
    const writes: string[] = [];
    fx.request.mockImplementation(async (account: string, method: string, path: string, body?: unknown) => {
      const profile = account === a.account ? a : account === b.account ? b : undefined;
      if (!profile) throw new Error("Unknown fixture profile.");
      if (method !== "GET") expect(path).toMatch(profile === a
        ? new RegExp(`^${route}$`) : new RegExp(`^${route}/[^/]+/approve$`));
      const data = await req(profile, method, path, body);
      if (method === "POST") { writes.push(path); throw new PortalError("upstream_error", "Test dropped the committed response.", 503); }
      return data;
    });

    await reopen(a);
    await choose("Reported verification outcome", "failed");
    await click("Review verification report");
    expect(writes).toEqual([]);
    await click("Send for review");
    await waitText("Portal did not confirm the action.");
    const proposalKey = need(fx.device.key, "fx.device.key");
    const proposalReceipt = await need(fx.device.kv, "fx.device.kv").get(proposalKey, a.workspace);
    expect(proposalReceipt).toEqual({ kind: "proposal", id: expect.any(String), revision: { number: 2, binding: expect.stringMatching(/^[a-f0-9]{64}$/) }, outcome: "failed" });
    expect(writes).toEqual([route]);
    await restart(a);
    await reopen(b);
    await waitText("Awaiting review");
    missingCheck();
    expect(await need(fx.device.kv, "fx.device.kv").get(proposalKey, b.workspace)).toBeUndefined();
    await reopen(a);
    expect(await need(fx.device.kv, "fx.device.kv").get(proposalKey, a.workspace)).toEqual(proposalReceipt);
    await click(check);
    await waitText("Verification report saved; awaiting its own review.");
    expect(await need(fx.device.kv, "fx.device.kv").get(proposalKey, a.workspace)).toBeUndefined();
    expect(writes).toEqual([route]);

    await reopen(b);
    await click("Review reported verification");
    await click("Record review");
    await waitText("Portal did not confirm the action.");
    const reviewKey = need(fx.device.key, "fx.device.key");
    const reviewReceipt = await need(fx.device.kv, "fx.device.kv").get(reviewKey, b.workspace);
    expect(reviewReceipt).toEqual({ kind: "review", id: expect.any(String), revision: { number: 2, binding: expect.stringMatching(/^[a-f0-9]{64}$/) }, outcome: "failed" });
    expect(reviewKey).not.toBe(proposalKey);
    expect(writes).toHaveLength(2);
    await restart(b);
    await reopen(a);
    await waitText("Reviewed separately");
    missingCheck();
    expect(await need(fx.device.kv, "fx.device.kv").get(reviewKey, a.workspace)).toBeUndefined();
    await reopen(b);
    expect(await need(fx.device.kv, "fx.device.kv").get(reviewKey, b.workspace)).toEqual(reviewReceipt);
    await click(check);
    await waitText("Verification review recorded separately.");
    expect(await need(fx.device.kv, "fx.device.kv").get(reviewKey, b.workspace)).toBeUndefined();
    expect(writes).toHaveLength(2);
    await click("Back to the timeline");
    await waitText("Later verification reviewed");
    expect(root.textContent).toContain("The providing team reported a failed verification.");
    expect(root.textContent).toContain("Delivery reviewed");
    expect(await req(b, "GET", `/work-orders/${order}/deliverable`)).toEqual(before);
  } finally {
    await act(async () => render(null, root));
    await Promise.all([provider.close(), reviewer.close()]);
  }
}, 28000);

if (process.env.MINI_P89_LEGACY) it("reads the accepted delivery from the real older Portal without enabling writes", async () => {
  const url = new URL(need(process.env.MINI_P89_LEGACY, "process.env.MINI_P89_LEGACY"));
  const { MINI_P89_ORDER: order, MINI_P89_REQUESTER: requester, MINI_P89_PROVIDER: provider, MINI_P89_FROM: from, MINI_P89_TO: to } = process.env;
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || !order || !requester || !provider || !from || !to) {
    throw new Error("Expected a disposable loopback Portal and two test teams.");
  }
  const observed: { method: string; path: string; status: number }[] = [];
  fx.request.mockImplementation(async (account: string, method: string, path: string) => {
    expect(method).toBe("GET");
    const response = await fetch(`${url.origin}/portal/v1${path}`, { method, signal: AbortSignal.timeout(2500),
      headers: { Authorization: `Bearer ${account === "legacy-requester" ? requester : provider}` } });
    observed.push({ method, path, status: response.status });
    const raw = await response.text();
    let data: { error?: Record<string, unknown> } | undefined;
    try { data = JSON.parse(raw); } catch { /* The old router's 405 response is not JSON. */ }
    if (!response.ok) throw { code: "upstream_error", message: response.statusText, ...data?.error, status: response.status };
    return data;
  });
  for (const [account, team] of [["legacy-requester", from], ["legacy-provider", to]] as const) {
    await show(account, team);
    await click(`View timeline for Read the saved legacy report (${order})`);
    await click("Open saved delivery");
    await vi.waitFor(() => expect(root.textContent).toContain("The legacy report is still readable."));
    expect(root.textContent).toContain("Legacy delivery report · revision 1");
    expect(root.textContent).toContain("Saved delivery, read only. Accepted");
    expect(root.textContent).not.toContain("Open verification checkpoints");
    expect(root.textContent).not.toContain("Prepare delivery report");
  }
  expect(observed.filter(row => row.path.includes(`/work-orders/${order}/`))).toEqual([405, 200, 405, 200].map((status, i) => ({
    status, method: "GET", path: `/work-orders/${order}/${i % 2 === 0 ? "timeline" : "deliverable"}`,
  })));
});

const shiftWirePortal = process.env.MINI_P3428_PORTAL;
if (shiftWirePortal) it("reads the real producer shift milestone preview across two teams without sharing", async () => {
  const url = new URL(shiftWirePortal);
  const env = (key: string) => need(process.env[`MINI_P3428_${key}`], key);
  const org = env("ORG"), from = env("FROM"), to = env("TO"), order = env("ORDER"), decoy = env("DECOY");
  const accounts = {
    "shift-wire-producer": { token: env("PRODUCER"), actor: env("PRODUCER_ID"), workspace: to },
    "shift-wire-requester": { token: env("REQUESTER"), actor: env("REQUESTER_ID"), workspace: from },
    "shift-wire-inherited": { token: env("INHERITED"), actor: env("INHERITED_ID"), workspace: to },
  };
  type Account = keyof typeof accounts;
  const submittedAt = Number(env("SUBMITTED_AT")), reviewedAt = Number(env("REVIEWED_AT"));
  if (shiftWirePortal !== url.origin + "/portal/v1" || url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port ||
      ![org, from, to, order, decoy, ...Object.values(accounts).map(x => x.actor)].every(id => /^[a-z0-9_-]{1,128}$/i.test(id)) ||
      from === to || order === decoy || !Number.isSafeInteger(submittedAt) || !Number.isSafeInteger(reviewedAt) ||
      new Set(Object.values(accounts).map(a => a.token)).size !== 3 || new Set(Object.values(accounts).map(a => a.actor)).size !== 3) {
    throw new Error("Expected a private loopback Portal with distinct synthetic team members and exact fixture records.");
  }
  const previewPath = `/orgs/${org}/work-orders/${order}/shift-marker-preview?producingWorkspaceId=${to}`;
  const observed: Array<[Account, string, number, string | undefined]> = [];
  const read = <T,>(a: Account, path: string): Promise<T> => new Promise((resolve, reject) => {
    const selected = accounts[a];
    const allowed = ["/me", `/workspaces/${selected.workspace}/work-orders`, `/work-orders/${order}/timeline`, previewPath];
    if (!allowed.includes(path)) return reject(new Error("Unexpected shift fixture read"));
    const request = httpRequest(shiftWirePortal + path, {
      method: "GET", headers: { authorization: `Bearer ${selected.token}`, ...(path === previewPath ? { "cache-control": "no-store" } : {}) },
    }, response => {
      const status = response.statusCode ?? 500;
      if (path === previewPath) observed.push([a, path, status, response.headers["cache-control"]]);
      let body = "";
      response.setEncoding("utf8");
      response.on("data", part => {
        body += part;
        if (body.length > 128_000) request.destroy(new Error("Shift fixture reply exceeded its bound"));
      });
      response.on("error", reject);
      response.on("end", () => {
        try {
          const decoded = JSON.parse(body);
          if (status >= 400) reject({ ...decoded.error, status });
          else resolve(decoded as T);
        } catch (e) { reject(e); }
      });
    });
    request.setTimeout(2_000, () => request.destroy(new Error("Shift fixture request timed out")));
    request.on("error", reject);
    request.end();
  });
  type Me = { user: { id: string }; orgs: { id: string; role: string; workspaces: {id: string; role: string | null}[] }[] };
  const who = async (a: Account) => {
    const result = await read<Me>(a, "/me");
    expect(result.user.id).toBe(accounts[a].actor);
    return need(result.orgs.find(o => o.id === org), "exact fixture organisation");
  };
  const producer = await who("shift-wire-producer"), requester = await who("shift-wire-requester"),
    inherited = await who("shift-wire-inherited");
  expect(producer.role).toBe("member");
  expect(producer.workspaces.find(w => w.id === to)?.role).toBe("admin");
  expect(producer.workspaces.some(w => w.id === from && w.role)).toBe(false);
  expect(requester.role).toBe("member");
  expect(requester.workspaces.find(w => w.id === from)?.role).toBe("admin");
  expect(requester.workspaces.some(w => w.id === to && w.role)).toBe(false);
  expect(inherited.role).toBe("admin");
  expect(inherited.workspaces.some(w => w.id === to && w.role)).toBe(false);

  const open = async (a: Account, me: Awaited<ReturnType<typeof who>>) => {
    const { actor, workspace } = accounts[a];
    const actualMembership = me.workspaces.find(w => w.id === workspace)?.role;
    const hasManagement = !!actualMembership && (me.role === "admin" || actualMembership === "admin");
    const readsBeforeOpening = fx.freshSummary.mock.calls.length;
    fx.request.mockImplementation(async (account: string, method: string, path: string, body?: unknown) => {
      expect([account, method, body]).toEqual([a, "GET", undefined]);
      expect([`/workspaces/${workspace}/work-orders`, `/work-orders/${order}/timeline`]).toContain(path);
      return read(a, path);
    });
    setAccount(a);
    await act(async () => { render(h(WorkOrderHistory, { key: a, account: a, workspace, person: actor,
      workspaceName: "Shift fixture team", onClose: vi.fn(), shiftMarker: hasManagement
        ? { workspace, actor, org, origin: url.origin, isCurrent: () => true } : undefined }), root); });
    const objective = "Summarise refund tickets for 1.4";
    await vi.waitFor(() => expect(root.textContent).toContain(objective));
    expect(root.querySelector(`[data-work-order-id="${decoy}"]`)?.textContent).toContain(objective);
    await click(`View timeline for ${objective} (${order})`);
    await vi.waitFor(() => expect(root.textContent).toContain("This history shows shared milestones"));
    expect(fx.freshSummary).toHaveBeenCalledTimes(readsBeforeOpening);
  };

  const kv = { get: vi.fn(), compareExchange: vi.fn() };
  fx.device.kv = kv;
  await open("shift-wire-producer", producer);
  expect(observed).toEqual([]);
  expect(fx.saved.size).toBe(0);
  let reply: unknown;
  type PreviewReply = { revision: number; submitted: { at: number; step: string }; verdict: { at: number; step: string; decision: string } };
  const requestThrough = fx.request.getMockImplementation();
  fx.request.mockImplementation(async (account: string, method: string, path: string, body?: unknown) => {
    if (path !== previewPath) return need(requestThrough, "exact ordinary history")(account, method, path, body);
    expect([account, method, body]).toEqual(["shift-wire-producer", "GET", undefined]);
    const data = await read<PreviewReply>("shift-wire-producer", path);
    expect(data).toMatchObject({
      orgId: org, producingWorkspaceId: to, requestingWorkspaceId: from, workOrderId: order, revision: 2,
      submitted: { at: submittedAt, step: "delivery_submitted" },
      verdict: { at: reviewedAt, step: "delivery_reviewed", decision: "accepted" },
    });
    reply = data;
    return data;
  });
  await click("Review shift milestones");
  await vi.waitFor(() => expect(shiftPanel()?.textContent).toContain("Shared delivery revision 2 when checked"));
  expect(shiftPanel()?.textContent).toContain("Delivery submitted");
  expect(shiftPanel()?.textContent).toContain("Accepted");
  expect(shiftPanel()?.textContent).toContain("Nothing has been shared");
  expect(shiftPanel()?.querySelector("a,input")).toBeNull();
  expect(shiftPanel()?.textContent).not.toMatch(/dlv_|Second fixture delivery|Double charges lead|run-refunds-41/);
  expect(JSON.stringify(reply)).not.toMatch(/"artifact"|"hash"|"reasons"|"actor"|"run"|Double charges lead/);
  expect(fx.freshSummary).toHaveBeenCalledTimes(1);
  expect(fx.freshSummary).toHaveBeenCalledWith("GET", `/api/v1/portal/shift-wire-producer${previewPath}`, undefined,
    expect.objectContaining({cache:"no-store", signal:expect.any(AbortSignal)}));
  expect(observed).toEqual([["shift-wire-producer", previewPath, 200, "no-store"]]);

  await open("shift-wire-requester", requester);
  expect(shiftPanel()).toBeNull();
  await open("shift-wire-inherited", inherited);
  expect(shiftPanel()).toBeNull();
  for (const a of ["shift-wire-requester", "shift-wire-inherited"] as const) await expect(read(a, previewPath)).rejects.toEqual({
    status:404, code:"not_found", message:"The shift milestone preview is unavailable.",
  });
  expect(observed).toEqual([["shift-wire-producer", previewPath, 200, "no-store"],
    ["shift-wire-requester", previewPath, 404, "no-store"], ["shift-wire-inherited", previewPath, 404, "no-store"]]);
  expect(fx.freshSummary).toHaveBeenCalledTimes(1);
  expect(kv.get).not.toHaveBeenCalled();
  expect(kv.compareExchange).not.toHaveBeenCalled();
  expect(fx.saved.size).toBe(0);
}, 15_000);

const portal = process.env.MINI_P63_PORTAL;
if (portal) it("shows both teams the same shared milestones and refuses an outsider on a real Portal", async () => {
  const url = new URL(portal);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) throw new Error("Expected disposable loopback Portal.");
  const { MINI_P63_REQUESTER: requester, MINI_P63_PROVIDER: provider, MINI_P63_OUTSIDER: outsider,
    MINI_P63_FROM: from, MINI_P63_TO: to, MINI_P63_ORDER: order } = process.env;
  if (!requester || !provider || !outsider || !from || !to || !order) throw new Error("Missing fixture identities.");
  const interactive = process.env.MINI_P100_REVIEW_UI === "1";
  const { MINI_P100_REVIEWER: reviewer, MINI_P100_PROVIDER_ID: providerId, MINI_P100_REVIEWER_ID: reviewerId } = process.env;
  if (interactive && (!reviewer || !providerId || !reviewerId)) throw new Error("Missing separate provider and reviewer fixture identities");
  const tokens: Record<string, string> = { requester, provider, outsider, ...(reviewer ? { reviewer } : {}) };
  const submitted: string[] = [];
  const { MINI_P100_PRIOR_BINDING: priorBinding } = process.env;
  let servePriorList = interactive;
  fx.request.mockImplementation((account: string, method: string, path: string, body?: unknown) => new Promise((resolve, reject) => {
    if (servePriorList && account === "provider" && method === "GET" && path.endsWith("/verification-checkpoints")) {
      // Model a panel opened just before the requester accepted revision 2. Every receipt/refresh after this is real Portal.
      servePriorList = false;
      resolve({ acceptedRevision: { number: 1, binding: priorBinding }, canPropose: true, canReview: false, checkpoints: [] });
      return;
    }
    if (method !== "GET") {
      expect(interactive).toBe(true);
      expect(method).toBe("POST");
      if (account === "provider") expect(path).toMatch(/\/verification-checkpoints$/);
      else { expect(account).toBe("reviewer"); expect(path).toMatch(/\/verification-checkpoints\/[^/]+\/approve$/); }
      submitted.push(path);
    }
    const req = httpRequest(url.origin + url.pathname.replace(/\/$/, "") + path, {
      method, headers: { authorization: `Bearer ${tokens[account]}`, "Content-Type": "application/json" },
    }, res => {
      let bytes = "";
      res.setEncoding("utf8"); res.on("data", part => { bytes += part; });
      res.on("end", () => {
        try {
          const raw = JSON.parse(bytes);
          if ((res.statusCode ?? 500) >= 400) reject({ ...raw.error, status: res.statusCode });
          else if (method === "POST") reject({ status: 503, message: "Fixture lost the Portal receipt." });
          else resolve(raw);
        } catch (e) { reject(e); }
      });
    });
    req.setTimeout(2000, () => req.destroy(new Error("Loopback request timed out")));
    req.on("error", reject); req.end(body === undefined ? undefined : JSON.stringify(body));
  }));
  const objective = "Summarise refund tickets for 1.4";
  await show("requester", from);
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Sent work orders"]')?.textContent).toContain(objective));
  await click(`View timeline for ${objective} (${order})`);
  await vi.waitFor(() => expect(root.textContent).toContain("No run outcome was reported"));
  expect(root.textContent).toContain("Team report");
  expect(root.textContent).toContain("Portal did not observe the run");
  expect(root.textContent).toContain("Delivery reviewed");
  expect(root.textContent).toContain("Release published");
  expect(root.textContent).toContain("Historical approval");
  expect(root.textContent).toContain("Used for publication");
  expect(root.textContent).not.toContain("PRIVATE-RELEASE-TEXT");
  expect(root.textContent).not.toContain("PRIVATE-NEXT-RELEASE-TEXT");
  expect(root.textContent).not.toContain("Double charges lead");
  expect(root.textContent).not.toContain("run-refunds-41");
  if (process.env.MINI_P100_TIMELINE) {
    expect(root.textContent).toContain("Agent run outcome");
    expect(root.textContent).toContain("Later verification reported");
    expect(root.textContent).toContain("Later verification reviewed");
    expect(root.textContent).toContain("The providing team reported a failed verification.");
    expect(root.textContent).toContain("Which checks ran was not reported.");
    expect(root.textContent).not.toContain("PRIVATE-REQUEST-KEY");
    expect(root.textContent).not.toContain("PRIVATE-PENDING-KEY");
  }
  const milestones = () => root.querySelector('[aria-label="Shared milestones"]')?.textContent ?? "";
  const first = milestones();
  const focus = async (revision: string) => {
    const select = root.querySelector<HTMLSelectElement>('select[aria-label="Focus shared timeline on delivery revision"]');
    expect(select).not.toBeNull();
    const before = fx.request.mock.calls.length;
    await act(async () => { need(select, "select").value = revision; need(select, "select").dispatchEvent(new Event("change", { bubbles: true })); });
    expect(fx.request.mock.calls).toHaveLength(before);
  };
  expect(first).toContain("Delivery terms version 1");
  expect(first).toContain("Release version 2");
  expect(first).toContain("Delivery revision 2");
  await focus("1");
  expect(milestones()).toContain("No run outcome was reported");
  expect(milestones()).toContain("Delivery terms version 1");
  expect(milestones()).toContain("Release version 2");
  expect(milestones()).not.toContain("Delivery revision 2");
  expect(milestones()).not.toContain("Later verification reported");
  await focus("2");
  const second = milestones();
  expect(second).toContain("Portal did not observe the run");
  expect(second).toContain("Delivery terms version 1");
  expect(second).toContain("Release version 2");
  expect(second).not.toContain("Delivery revision 1");
  if (process.env.MINI_P100_TIMELINE) expect(second).toContain("Later verification reviewed");
  await focus("");
  expect(milestones()).toBe(first);

  await show("provider", to);
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Received work orders"]')?.textContent).toContain(objective));
  await click(`View timeline for ${objective} (${order})`);
  await vi.waitFor(() => expect(milestones()).toBe(first));
  await focus("2");
  expect(milestones()).toBe(second);
  await click("Back to work orders");
  await click(`View timeline for ${objective} (${order})`);
  await vi.waitFor(() => expect(milestones()).toBe(first));

  if (interactive) {
    const open = async (account: string, workspace: string, personId?: string) => {
      await show(account, workspace, personId);
      await click(`View timeline for ${objective} (${order})`);
      await click("Open verification checkpoints");
    };
    const report = () => root.querySelector('[aria-label="Verification reports"]')?.textContent;
    expect(priorBinding).toMatch(/^[a-f0-9]{64}$/);
    const fixtureScope = JSON.stringify([null, null, fx.context.workspace, null]);
    const digest = await crypto.subtle.digest("SHA-256",
      new TextEncoder().encode(JSON.stringify(["provider", providerId, order, fixtureScope])));
    const key = `${fx.context.workspace}/verification-receipt:v1:${Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("")}`;
    fx.saved.set(key, { kind: "proposal", id: "unconfirmed-prior-fixture", revision: { number: 1, binding: priorBinding }, outcome: "passed" });
    await open("provider", to, providerId);
    await vi.waitFor(() => expect(root.textContent).toContain("Saved verification action for revision 1"));
    await vi.waitFor(() => expect(root.textContent).toContain("Accepted revision 1"));
    expect(root.textContent).not.toContain("Dismiss local check for revision 1");
    await click("Check Portal for this verification");
    await vi.waitFor(() => expect(root.textContent).toContain("This will not change anything saved in Portal."));
    expect(root.textContent).toContain("Accepted revision 2");
    expect(root.textContent).not.toContain("Repeat this exact request");
    expect(fx.saved.has(key)).toBe(true);
    fx.failSave = true;
    await click("Dismiss local check for revision 1");
    await vi.waitFor(() => expect(root.textContent).toContain("Mini could not dismiss the local receipt."));
    expect(fx.saved.has(key)).toBe(true);
    expect(submitted).toHaveLength(0);
    fx.failSave = false;
    await click("Check Portal for this verification");
    await click("Dismiss local check for revision 1");
    await vi.waitFor(() => expect(fx.saved.has(key)).toBe(false));
    expect(submitted).toHaveLength(0);

    await choose("Reported verification outcome", "failed");
    await click("Review verification report");
    expect(submitted).toHaveLength(0);
    await click("Send for review");
    await click("Back to the timeline");
    await open("requester", from);
    await vi.waitFor(() => expect(root.textContent).toContain("No verification reports are visible yet."));
    expect(root.textContent).not.toContain("Check Portal for this verification");
    await open("provider", to, providerId);
    expect(submitted).toHaveLength(1);
    await click("Check Portal for this verification");
    await vi.waitFor(() => expect(root.textContent).toContain("Verification report saved; awaiting its own review."));
    expect(report()).toContain("Awaiting review");
    expect(submitted).toHaveLength(1);

    await open("requester", from);
    await vi.waitFor(() => expect(root.textContent).toContain("No verification reports are visible yet."));
    await open("reviewer", from, reviewerId);
    await click("Review reported verification");
    expect(submitted).toHaveLength(1);
    await click("Record review");
    await click("Back to the timeline");
    await open("provider", to, providerId);
    await vi.waitFor(() => expect(report()).toContain("Reviewed separately"));
    expect(root.textContent).not.toContain("Check Portal for this verification");
    await open("reviewer", from, reviewerId);
    expect(submitted).toHaveLength(2);
    await click("Check Portal for this verification");
    await vi.waitFor(() => expect(root.textContent).toContain("Verification review recorded separately."));
    expect(report()).toContain("Reviewed separately");
    expect(submitted).toHaveLength(2);
    await click("Back to the timeline");
    await vi.waitFor(() => expect(root.textContent).toContain("Later verification reviewed"));
    expect(root.textContent).toContain("The providing team reported a failed verification.");
    expect(root.textContent).toContain("Which checks ran was not reported.");
    expect(root.textContent).toContain("Delivery reviewed");

    await open("provider", to, providerId);
    await vi.waitFor(() => expect(report()).toContain("Reviewed separately"));
    expect(submitted).toHaveLength(2);
    expect(fx.request.mock.calls.some(([, method, route]) => method === "GET" && String(route).includes("/requests/"))).toBe(true);
    expect(fx.saved.size).toBe(0);
  }

  await show("outsider", from);
  await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).not.toBeNull());
  expect(root.textContent).not.toContain(objective);
  expect(root.textContent).not.toContain(order);
  expect(fx.request.mock.calls.filter(([,method]) => method === "POST")).toHaveLength(interactive ? 2 : 0);
});

async function choose(label: string, value: string) {
  const select = () => {
    const tagged = root.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
    const linked = [...root.querySelectorAll("label")].find(node => node.textContent?.trim() === label)?.htmlFor;
    return tagged ?? (linked ? document.getElementById(linked) as HTMLSelectElement | null : null);
  };
  await vi.waitFor(() => expect([...select()?.options ?? []].map(o => o.value)).toContain(value));
  await act(async () => { need(select(), "select()").value = value; need(select(), "select()").dispatchEvent(new Event("change", { bubbles: true })); });
}

async function compareOrders(left: string, right: string, revision = "1") {
  await click("Compare recommendations");
  await choose("First work order", left);
  await choose("Second work order", right);
  await choose("First revision", revision);
  await choose("Second revision", revision);
  await click("Compare selected revisions");
}

it("waits for the new Portal revision selection before comparing work orders", async () => {
  const first = row("a"), second = { ...row("b"), to: { id: "research", name: "Research" } };
  fx.request.mockImplementation(async (_account, method, path: string) => {
    expect(method).toBe("GET");
    if (path.endsWith("/work-orders")) return { sent: [first, second], received: [] };
    if (path.includes("/recommendation-comparison?")) return {};
    const id = path.split("/")[2];
    const base = timeline(id, `${id}-submitted`);
    const event = { ...base.events[0], step: "delivery_submitted", certainty: "recorded" };
    return { ...base, events: [event, { ...event, id: `${id}-second`, revision: 2 }] };
  });
  await show();
  await click("Compare recommendations");
  await choose("First work order", "a");
  await choose("Second work order", "b");
  await choose("First revision", "1");
  await choose("Second revision", "1");
  const revision = need(root.querySelector<HTMLSelectElement>('select[aria-label="Second revision"]'), "second revision");
  const compare = need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Compare selected revisions"), "Compare");
  expect(compare.disabled).toBe(false);
  await act(async () => {
    revision.value = "2";
    revision.dispatchEvent(new Event("change", { bubbles: true }));
    compare.click();
  });
  const comparisons = () => fx.request.mock.calls.filter(([, , path]) => String(path).includes("/recommendation-comparison?"));
  expect(comparisons()).toEqual([]);
  await click("Compare selected revisions");
  await vi.waitFor(() => expect(comparisons()).toEqual([
    ["fixture", "GET", "/work-orders/a/recommendation-comparison?otherOrder=b&leftRevision=1&rightRevision=2", undefined],
  ]));
});

it("retries an unusable exact comparison without changing the selected reports", async () => {
  const first = row("a", "Same-title report"), second = { ...row("b", "Same-title report"), to: { id: "research", name: "Research" } };
  const pair = "/work-orders/a/recommendation-comparison?otherOrder=b&leftRevision=1&rightRevision=1";
  const report = (workOrderId: string, provider: typeof first.to, title: string) =>
    ({ workOrderId, revision: 1, contractVersion: 1, provider, isCurrent: true, title });
  let reads = 0;
  fx.request.mockImplementation(async (account, method, path: string) => {
    expect([account, method]).toEqual(["compare-retry-fixture", "GET"]);
    if (path === "/workspaces/eng/work-orders") return { sent: [first, second], received: [] };
    if (path === pair) return { comparison: {
      left: report("a", first.to, "First selected report"),
      right: ++reads === 1 ? report("wrong", second.to, "Wrong report") : report("b", second.to, "Right selected report"),
      evidenceStatus: "not_rechecked",
      sections: [{ heading: "Findings", relation: "same_text", left: "Confirmed fixture", right: "Confirmed fixture" }],
    } };
    if (/^\/work-orders\/[ab]\/timeline$/.test(path)) {
      const base = timeline(path.split("/")[2], "submitted");
      return { ...base, events: [{ ...base.events[0], step: "delivery_submitted", certainty: "recorded" }] };
    }
    throw new Error(`Unexpected comparison fixture request ${path}`);
  });
  await show("compare-retry-fixture");
  await compareOrders("a", "b");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm both selected report revisions."));
  expect(root.textContent).not.toContain("Wrong report");
  expect(reads).toBe(1);
  const retry = need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry comparison"), "comparison retry");
  await act(() => { retry.click(); retry.click(); });
  expect(reads, "Retry must get a new reply for the exact selected pair").toBe(2);
  await vi.waitFor(() => expect(root.textContent).toContain("Right selected report"));
  expect(root.textContent).not.toContain("Wrong report");
  expect(fx.request.mock.calls.filter(([, , path]) => String(path).includes("/recommendation-comparison?"))).toEqual([
    ["compare-retry-fixture", "GET", pair, undefined], ["compare-retry-fixture", "GET", pair, undefined],
  ]);
});

it("compares only explicit revisions, labels historical text, and clears it when a selection changes", async () => {
  const first = row("a", "Returns"), second = { ...row("b", "Returns"), to: { id: "research", name: "Research" } };
  let finish!: (data: unknown) => void;
  const delayed = new Promise(resolve => { finish = resolve; });
  const reply = {
    comparison: {
      left: { workOrderId: "a", revision: 1, contractVersion: 1, provider: first.to, isCurrent: false, title: "First report" },
      right: { workOrderId: "b", revision: 1, contractVersion: 1, provider: second.to, isCurrent: true, title: "Second report" },
      evidenceStatus: "not_rechecked",
      sections: [{ heading: "Findings", relation: "different_text", left: "First finding", right: "Second finding" }],
    },
  };
  let held = false;
  fx.request.mockImplementation(async (_account, method, path: string) => {
    expect(method).toBe("GET");
    if (path.endsWith("/work-orders")) return { sent: [first, second], received: [] };
    if (path.includes("/recommendation-comparison?")) {
      expect(path).toBe("/work-orders/a/recommendation-comparison?otherOrder=b&leftRevision=1&rightRevision=1");
      return held ? delayed : reply;
    }
    const id = path.split("/")[2];
    const base = timeline(id, `${id}-submitted`);
    return { ...base, events: [{ ...base.events[0], step: "delivery_submitted", certainty: "recorded" }] };
  });
  await show();
  await compareOrders("a", "b");
  await vi.waitFor(() => expect(root.textContent).toContain("First finding"));
  expect(root.textContent).toContain("Historical revision");
  expect(root.textContent).toContain("Evidence was not rechecked");
  expect(root.textContent).toContain("Different wording");
  await choose("Second work order", "");
  expect(root.textContent).not.toContain("First finding");
  held = true;
  await choose("Second work order", "b");
  await choose("Second revision", "1");
  await click("Compare selected revisions");
  await choose("Second work order", "");
  await act(async () => { finish(reply); });
  expect(root.textContent).not.toContain("First finding");
});

async function enterRationale(value: string) {
  const textarea = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Decision rationale"]');
  await vi.waitFor(() => expect(textarea()).not.toBeNull());
  await act(async () => { need(textarea(), "textarea()").value = value; need(textarea(), "textarea()").dispatchEvent(new Event("input", { bubbles: true })); });
}

it.each(["stale", "recorded"] as const)("checks exact saved decision without resending (%s)", async outcome => {
  const account = `compare-decision-fixture-${outcome}`;
  const pairPath = "/work-orders/a/recommendation-comparison?otherOrder=b&leftRevision=1&rightRevision=1";
  const first = row("a"), second = { ...row("b"), to: { id: "research", name: "Research" } };
  const basis = "fixture-pair";
  let stale = false, called = 0, reads = 0;
  fx.request.mockImplementation(async (_account, method, path: string, body) => {
    if (path.endsWith("/work-orders")) return { sent: [first, second], received: [] };
    if (method === "POST") {
      called++;
      expect(body).toEqual({ otherOrder: "b", leftRevision: 1, rightRevision: 1, binding: basis, choice: "combine", reason: "Keep the two findings." });
      stale = outcome === "stale";
      if (stale) throw { status: 409, code: "conflict", message: "A report changed." };
      throw { status: 503, code: "unavailable", message: "Decision response was lost." };
    }
    if (path === pairPath) {
      reads++;
      return { comparison: {
        left: { workOrderId: "a", revision: 1, contractVersion: 1, provider: first.to, isCurrent: !stale, title: "First report" },
        right: { workOrderId: "b", revision: 1, contractVersion: 1, provider: second.to, isCurrent: true, title: "Second report" },
        binding: basis,
        comparisonDecision: outcome === "recorded" && called ? {
          id: "exact-decision", binding: basis, reviewerId: "fixture-reviewer", at: 100,
          reason: "Keep the two findings.", outcome: { kind: "combine" },
        } : null,
        evidenceStatus: "not_rechecked", sections: [],
      } };
    }
    const base = timeline(path.split("/")[2], "submitted");
    return { ...base, events: [{ ...base.events[0], step: "delivery_submitted", certainty: "recorded" }] };
  });
  await show(account);
  await compareOrders("a", "b");
  await choose("Recommendation decision", "left");
  await enterRationale("Keep the first finding.");
  expect(called).toBe(0);
  const decision = need(root.querySelector<HTMLSelectElement>('select[aria-label="Recommendation decision"]'), "decision");
  const rationale = need(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Decision rationale"]'), "rationale");
  const save = need([...root.querySelectorAll("button")].find(b => b.textContent === "Save decision"), "save");
  await act(async () => {
    decision.value = "combine";
    decision.dispatchEvent(new Event("change", { bubbles: true }));
    rationale.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    rationale.value = "Keep the two find";
    rationale.dispatchEvent(new Event("input", { bubbles: true }));
    save.click();
  });
  expect(fx.request.mock.calls.filter(c => c[1] === "POST")).toHaveLength(0);
  await act(async () => {
    rationale.value = "Keep the two findings.";
    rationale.dispatchEvent(new Event("compositionend", { bubbles: true }));
    save.click();
  });
  const writes = fx.request.mock.calls.filter(c => c[1] === "POST");
  expect(writes.map(c => c[3])).toEqual([{ otherOrder: "b", leftRevision: 1, rightRevision: 1, binding: basis,
    choice: "combine", reason: "Keep the two findings." }]);
  expect(reads).toBe(1);
  await click("Check for a saved decision");
  expect(reads, "An uncertain decision requires an exact fresh read").toBe(2);
  expect(fx.freshSummary).toHaveBeenCalledExactlyOnceWith("GET", `/api/v1/portal/${account}${pairPath}`,
    undefined, { cache: "no-store" });
  if (outcome === "stale") {
    await vi.waitFor(() => expect(root.textContent).toContain("Choose current revisions to save a new decision."));
    expect(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Decision rationale"]')?.value).toBe("Keep the two findings.");
  } else {
    await vi.waitFor(() => expect(root.textContent).toContain("Decision saved"));
    expect(root.textContent).toContain("Keep the two findings.");
  }
  expect(root.querySelector('[aria-label="Record comparison decision"] button')).toBeNull();
  expect(called).toBe(1);
});

it("previews only the selected provider and drops an older preview response", async () => {
  const account = "summary-reviewer-fixture";
  const first = row("a"), second = { ...row("b"), to: { id: "research", name: "Research" } };
  let finish!: (data: unknown) => void;
  let wrongPair = false;
  let published = false;
  let evidenceReads = 0, providerReads = 0;
  const previewKey = "a".repeat(64);
  const receipt = { workOrderId: "b", revision: 1, outcome: "preferred", publishedAt: 100 };
  const delayed = new Promise(resolve => { finish = resolve; });
  fx.request.mockImplementation(async (_account, method, path: string, body) => {
    if (method === "POST") {
      expect(path).toBe("/work-orders/b/recommendation-comparison/summary");
      expect(body).toEqual({ otherOrder: "a", leftRevision: 1, rightRevision: 1, previewKey });
      published = true;
      throw { code: "unavailable", status: 503, message: "Lost reply" };
    }
    expect(method).toBe("GET");
    if (path.endsWith("/work-orders")) return { sent: [first, second], received: [] };
    if (path.includes("/summary-preview?")) {
      if (path === "/work-orders/a/recommendation-comparison/summary-preview?otherOrder=b&leftRevision=1&rightRevision=1") return delayed;
      expect(path).toBe("/work-orders/b/recommendation-comparison/summary-preview?otherOrder=a&leftRevision=1&rightRevision=1");
      providerReads++;
      return { comparisonBinding: wrongPair ? "another-pair" : "fixture-pair", previewKey,
        publication: published ? { state: "published", receipt } : { state: "ready" },
        summaryPreview: { workOrderId: "b", revision: 1, outcome: "preferred", state: "preview_only" } };
    }
    if (path.includes("/recommendation-comparison/evidence?")) {
      expect(path).toBe("/work-orders/b/recommendation-comparison/evidence?otherOrder=a&leftRevision=1&rightRevision=1");
      evidenceReads++;
      return { binding: "fixture-pair", left: { workOrderId: "b", revision: 1, status: "unavailable" },
        right: { workOrderId: "a", revision: 1, status: "none_declared" } };
    }
    if (path.includes("/recommendation-comparison?")) return { comparison: {
      left: { workOrderId: "a", revision: 1, contractVersion: 1, provider: first.to, isCurrent: true, title: "First report" },
      right: { workOrderId: "b", revision: 1, contractVersion: 1, provider: second.to, isCurrent: true, title: "Second report" },
      binding: "fixture-pair", comparisonDecision: { id: "decision", binding: "fixture-pair", reviewerId: "reviewer", at: 1,
        reason: "Private rationale", outcome: { kind: "preferred", workOrderId: second.id } }, evidenceStatus: "not_rechecked", sections: [],
    } };
    const base = timeline(path.split("/")[2], "submitted");
    return { ...base, events: [{ ...base.events[0], step: "delivery_submitted", certainty: "recorded" }] };
  });
  const preview = () => root.querySelector('[aria-label="Provider summary preview"]')?.textContent;
  await show(account);
  await compareOrders("a", "b");
  await choose("Provider to preview", "a");
  await click("Preview summary");
  await choose("Provider to preview", "b");
  await click("Preview summary");
  await vi.waitFor(() => expect(preview()).toContain("Your report was preferred."));
  expect(preview()).toContain("Research");
  expect(preview()).toContain("Not shared");
  expect(preview()).not.toContain("Private rationale");
  await act(async () => finish({ comparisonBinding: "fixture-pair",
    summaryPreview: { workOrderId: "a", revision: 1, outcome: "not_preferred", state: "preview_only" } }));
  expect(preview()).not.toContain("Your report was not preferred.");
  wrongPair = true;
  clearPortalGetCache(account);
  await choose("Provider to preview", "");
  expect(preview()).toBeUndefined();
  await choose("Provider to preview", "b");
  await click("Preview summary");
  await vi.waitFor(() => expect(preview()).toContain("Portal did not confirm the preview for this decision and provider."));
  expect(preview()).not.toContain("Your report was preferred.");
  expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  wrongPair = false;
  clearPortalGetCache(account);
  await click("Retry preview");
  await vi.waitFor(() => expect(preview()).toContain("Your report was preferred."));
  await click("Review publication");
  expect(preview()).toContain("Publish this outcome to Research?");
  expect(published).toBe(false);
  expect(evidenceReads).toBe(0);
  await click("Check evidence before publishing");
  await vi.waitFor(() => expect(preview()).toContain("Selected provider’s report: At least one cited grant is unavailable."));
  expect(preview()).toContain("Other report: No scoped evidence grants were cited.");
  expect(evidenceReads).toBe(1);
  expect(published).toBe(false);
  const control = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const cancel = control("Cancel publication"), oldPublish = control("Publish summary");
  if (!cancel || !oldPublish) throw new Error("Missing publication review controls");
  await act(async () => { cancel.click(); oldPublish.click(); });
  expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  expect(preview()).not.toContain("At least one cited grant is unavailable.");
  expect(published).toBe(false);
  await click("Review publication");
  const beforeCheck = providerReads;
  await click("Publish summary");
  expect(preview()).not.toContain("Published to Research");
  await click("Check publication");
  expect(providerReads, "A lost publication reply needs a new exact read").toBe(beforeCheck + 1);
  expect(fx.freshSummary).toHaveBeenLastCalledWith("GET",
    "/api/v1/portal/summary-reviewer-fixture/work-orders/b/recommendation-comparison/summary-preview?otherOrder=a&leftRevision=1&rightRevision=1",
    undefined, { cache: "no-store" });
  await vi.waitFor(() => expect(preview()).toContain("Published to Research"));
  expect(fx.request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
});

it("reads only the receiving provider’s selected revision and ignores a superseded reply", async () => {
  const order = row("mine", "Provider fixture");
  let finish!: (v: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  let reads = 0;
  const published = { summary: { workOrderId: "mine", revision: 2, outcome: "preferred", publishedAt: 1,
    reason: "Private buyer rationale", anotherOrder: "other-provider" } };
  fx.request.mockImplementation(async (_account, method, path: string) => {
    expect(method).toBe("GET");
    if (path.endsWith("/work-orders")) return { sent: [], received: [order] };
    if (path.includes("/recommendation-summary?")) {
      reads++;
      if (path === "/work-orders/mine/recommendation-summary?revision=2") return reads === 1 ? pending : published;
      expect(path).toBe("/work-orders/mine/recommendation-summary?revision=1");
      return { summary: null };
    }
    expect(path).toBe("/work-orders/mine/timeline");
    const base = timeline("mine", "submitted");
    return { ...base, events: [1, 2].map(revision => ({ ...base.events[0], id: `submitted-${revision}`, step: "delivery_submitted", certainty: "recorded", revision })) };
  });
  const outcome = () => root.querySelector('[aria-label="Published recommendation summary"]')?.textContent;
  await show("provider", "support");
  await click("View timeline for Provider fixture (mine)");
  await choose("Published summary revision", "2");
  expect(reads).toBe(0);
  await click("View published summary");
  await choose("Published summary revision", "1");
  await click("View published summary");
  await vi.waitFor(() => expect(outcome()).toContain("No summary has been published for revision 1."));
  await act(async () => { finish(published); });
  expect(outcome()).not.toContain("Your report was preferred.");
  await choose("Published summary revision", "2");
  await click("View published summary");
  await vi.waitFor(() => expect(outcome()).toContain("Your report was preferred."));
  expect(outcome()).toContain("Revision 2");
  expect(outcome()).not.toContain("Private buyer rationale");
  expect(outcome()).not.toContain("other-provider");
  expect(reads).toBe(3);
});

it("checks the same open provider revision after a reviewer publishes it", async () => {
  const order = row("provider-order", "Provider refresh fixture");
  let published = false;
  const reads: string[] = [];
  fx.request.mockImplementation(async (account, method, path: string) => {
    expect(account).toBe("provider-refresh");
    expect(method).toBe("GET");
    if (path.endsWith("/work-orders")) return { sent: [], received: [order] };
    if (path === "/work-orders/provider-order/recommendation-summary?revision=3") {
      reads.push(path);
      return { summary: published ? { workOrderId: "provider-order", revision: 3, outcome: "preferred", publishedAt: 3 } : null };
    }
    expect(path).toBe("/work-orders/provider-order/timeline");
    const initial = timeline(order.id, "submitted");
    return { ...initial, events: [{ ...initial.events[0], step: "delivery_submitted", certainty: "recorded", revision: 3 }] };
  });
  await show("provider-refresh", "support");
  await click("View timeline for Provider refresh fixture (provider-order)");
  await choose("Published summary revision", "3");
  await click("View published summary");
  const summary = () => root.querySelector('[aria-label="Published recommendation summary"]')?.textContent;
  await vi.waitFor(() => expect(summary()).toContain("No summary has been published for revision 3."));
  published = true;
  expect(summary()).not.toContain("Your report was preferred.");
  await click("Check for published summary");
  await vi.waitFor(() => expect(summary()).toContain("Your report was preferred."));
  expect(reads).toEqual(Array(2).fill("/work-orders/provider-order/recommendation-summary?revision=3"));
});

const comparisonPortal = process.env.MINI_P64_PORTAL;
if (comparisonPortal) it("renders two exact team reports from a real Portal", async () => {
  const url = new URL(comparisonPortal);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) throw new Error("Expected disposable loopback Portal.");
  const { MINI_P64_REVIEWER: token, MINI_P64_WORKSPACE: ws, MINI_P64_LEFT: left, MINI_P64_RIGHT: right,
    MINI_P64_PROVIDER: provider, MINI_P64_PROVIDER_WORKSPACE: providerWorkspace,
    MINI_P64_OTHER_PROVIDER: otherProvider, MINI_P64_OTHER_WORKSPACE: otherWorkspace } = process.env;
  if (!token || !ws || !left || !right || !provider || !providerWorkspace || !otherProvider || !otherWorkspace) throw new Error("Missing fixture identities.");
  const tokens: Record<string, string> = { reviewer: token, provider, otherProvider };
  let posts = 0;
  let evidenceChecks = 0;
  fx.request.mockImplementation((account: string, method, path: string, body) => new Promise((resolve, reject) => {
    if (method === "POST") {
      expect(path).toContain("/recommendation-comparison");
      posts++;
    } else {
      expect(method).toBe("GET");
      if (path.includes("/recommendation-comparison/evidence?")) evidenceChecks++;
    }
    const req = httpRequest(url.origin + url.pathname.replace(/\/$/, "") + path, {
      method, headers: { authorization: `Bearer ${tokens[account]}`, "content-type": "application/json" },
    }, res => {
      let bytes = "";
      res.setEncoding("utf8"); res.on("data", part => { bytes += part; });
      res.on("end", () => {
        try {
          const raw = JSON.parse(bytes);
          if ((res.statusCode ?? 500) >= 400) reject({ ...raw.error, status: res.statusCode });
          else if (method === "POST") reject({ code: "unavailable", status: 503, message: "Save response was lost." });
          else resolve(raw);
        } catch (e) { reject(e); }
      });
    });
    req.setTimeout(2000, () => req.destroy(new Error("Loopback request timed out")));
    req.on("error", reject); req.end(body === undefined ? undefined : JSON.stringify(body));
  }));
  await show("reviewer", ws);
  await compareOrders(left, right);
  await vi.waitFor(() => expect(root.textContent).toContain("Double charges lead"));
  expect(root.textContent).toContain("Wording confusion leads");
  expect(root.textContent).toContain("Does this hold next week?");
  expect(root.textContent).toContain("Historical revision");
  expect(root.textContent).toContain("Both teams identified a distinct cause.");
  expect(root.textContent).not.toContain("42 refunds in week 14");
  expect(root.textContent).not.toContain("The next week changed the conclusion.");
  expect(evidenceChecks).toBe(0);
  await click("Check evidence availability");
  await vi.waitFor(() => expect(root.textContent).toContain("First report: At least one cited grant is unavailable."));
  expect(root.textContent).toContain("Second report: Cited grants are still limited to their named runs.");
  expect(root.textContent).toContain("Both teams identified a distinct cause.");
  expect(evidenceChecks).toBe(1);
  expect(posts).toBe(0);
  await click("Check evidence again");
  await vi.waitFor(() => expect(evidenceChecks).toBe(2));
  await click("Back to work orders");
  await compareOrders(left, right, "2");
  expect(root.textContent).not.toContain("First report: At least one cited grant is unavailable.");
  expect(evidenceChecks).toBe(2);
  await choose("Recommendation decision", "right");
  await enterRationale("The current report covers the new sample.");
  expect(posts).toBe(0);
  await click("Save decision");
  await click("Check for a saved decision");
  await vi.waitFor(() => expect(root.textContent).toContain("Preferred: Research"));
  expect(root.textContent).toContain("The current report covers the new sample.");
  expect(posts).toBe(1);
  await click("Back to work orders");
  await compareOrders(left, right, "2");
  await vi.waitFor(() => expect(root.textContent).toContain("Preferred: Research"));
  expect(posts).toBe(1);
  await choose("Provider to preview", right);
  await click("Preview summary");
  const preview = () => root.querySelector('[aria-label="Provider summary preview"]')?.textContent;
  await vi.waitFor(() => expect(preview()).toContain("Your report was preferred."));
  expect(preview()).toContain("Research");
  expect(preview()).toContain("Not shared");
  expect(preview()).not.toContain("The current report covers the new sample.");
  expect(posts).toBe(1);
  await click("Review publication");
  expect(preview()).toContain("Publish this outcome to Research?");
  expect(posts).toBe(1);
  expect(evidenceChecks).toBe(2);
  await click("Check evidence before publishing");
  await vi.waitFor(() => expect(preview()).toContain("Selected provider’s report: At least one cited grant is unavailable."));
  expect(preview()).toContain("Other report: No scoped evidence grants were cited.");
  expect(evidenceChecks).toBe(3);
  expect(posts).toBe(1);
  const openReceived = async (id: string) => {
    const button = () => [...root.querySelectorAll("button")].find(b => b.getAttribute("aria-label")?.endsWith(`(${id})`));
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
    await act(async () => { need(button(), "button()").click(); });
    await choose("Published summary revision", "2");
    await click("View published summary");
  };
  const received = () => root.querySelector('[aria-label="Published recommendation summary"]')?.textContent;
  if (process.env.MINI_P64_PROVIDER_REFRESH === "1") {
    await show("provider", providerWorkspace);
    await openReceived(right);
    await vi.waitFor(() => expect(received()).toContain("No summary has been published for revision 2."));
    const query = new URLSearchParams({ otherOrder: left, leftRevision: "2", rightRevision: "2" });
    const target = `/work-orders/${encodeURIComponent(right)}/recommendation-comparison`;
    const fresh = await fx.request("reviewer", "GET", `${target}/summary-preview?${query}`) as { previewKey: string };
    expect(fresh.previewKey).toMatch(/^[a-f0-9]{64}$/);
    await expect(fx.request("reviewer", "POST", `${target}/summary`, {
      otherOrder: left, leftRevision: 2, rightRevision: 2, previewKey: fresh.previewKey,
    })).rejects.toMatchObject({ status: 503 }); // The harness intentionally loses the publisher's acknowledgment.
    expect(received()).toContain("No summary has been published for revision 2.");
    await click("Check for published summary");
    await vi.waitFor(() => expect(received()).toContain("Your report was preferred."));
    expect(received()).toContain("Revision 2");
    expect(root.textContent).not.toContain("The current report covers the new sample.");
    await show("otherProvider", otherWorkspace);
    await openReceived(left);
    await vi.waitFor(() => expect(received()).toContain("No summary has been published for revision 2."));
    expect(posts).toBe(2);
    return;
  }
  await click("Publish summary");
  await click("Check publication");
  await vi.waitFor(() => expect(preview()).toContain("Published to Research"));
  expect(posts).toBe(2);

  await show("provider", providerWorkspace);
  await openReceived(right);
  const milestones = () => root.querySelector('[aria-label="Shared milestones"]')?.textContent;
  await vi.waitFor(() => expect(milestones()).toContain("Recommendation summary published"));
  const summaryMilestone = () => [...root.querySelectorAll('[aria-label="Shared milestones"] li')]
    .find(row => row.textContent?.includes("Recommendation summary published"))?.textContent;
  expect(summaryMilestone()).toContain("Delivery revision 2");
  expect(summaryMilestone()).toContain("The reviewer preferred this report.");
  expect(summaryMilestone()).toContain("This does not accept or reject the delivery.");
  await choose("Focus shared timeline on delivery revision", "1");
  expect(milestones()).not.toContain("Recommendation summary published");
  await choose("Focus shared timeline on delivery revision", "2");
  expect(milestones()).toContain("Recommendation summary published");
  await vi.waitFor(() => expect(received()).toContain("Your report was preferred."));
  expect(received()).toContain("Revision 2");
  expect(root.textContent).not.toContain("The current report covers the new sample.");
  expect(root.textContent).not.toContain("The next week changed the conclusion.");
  await show("otherProvider", otherWorkspace);
  await openReceived(left);
  await vi.waitFor(() => expect(received()).toContain("No summary has been published for revision 2."));
  expect(root.textContent).not.toContain("Your report was preferred.");
  expect(milestones()).not.toContain("Recommendation summary published");
  expect(posts).toBe(2);
});

it("keeps a test dispatch blocked when its acknowledged goal changes", async () => {
  const account = "provider", order = "goal-bound", dispatchId = `fd_${"a".repeat(64)}`;
  Object.assign(fx.context, { account, org: "org-fixture", workspace: "provider/support" });
  fx.request.mockImplementation(async (_account, method, path: string) => {
    expect(method).toBe("GET");
    if (path.endsWith("/work-orders")) return { sent: [], received: [{ ...row(order, "Goal-bound fixture"), canControlFixtureDispatch: true }] };
    if (path.endsWith("/timeline")) return { ...timeline(order, "work"), fixtureDispatch: { dispatchId, state: "held_needs_review" } };
    if (path.endsWith("/re-review/preview")) throw new PortalError("conflict", "Prior review is stale.", 409, { reason: "fixture_goal_review_not_current" });
    throw new Error("Unexpected route.");
  });
  await show(account, "support", "lead");
  await click("View timeline for Goal-bound fixture (goal-bound)");
  await click("Review stale test job");
  await vi.waitFor(() => expect(root.textContent).toContain("Open Goal reviews to review the current proposal."));
  expect(root.textContent).toContain("This test job stays blocked.");
  expect(root.textContent).not.toContain("Confirm fresh test job review");
  expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  expect(fx.saved.size).toBe(0);
});

it("previews and confirms only the acknowledged replacement and recovers its exact receipt without resending", async () => {
  const account = "provider", order = "replace-goal", dispatchId = `fd_${"a".repeat(64)}`;
  const suffix = `/work-orders/${order}/fixture-dispatch/re-review`;
  const reviewBinding = "b".repeat(64), goalReviewId = "synthetic-goal-revision-two";
  const review = { action: "re-review", workOrderId: order, dispatchId, reviewBinding, revision: 1,
    runningWorkAffected: false, grantsAccess: false, onConfirm: "held", previewOnly: true, confirmAvailable: true,
    replacesGoalRevision: 1, goalReview: { reviewId: goalReviewId, proposalRevision: 2, goalApplied: false },
    pool: { name: "Fixture pool" }, poolPolicy: { maxQueued: 2, maxConcurrent: 1, leaseMs: 1000 },
    fixture: { id: "three-counts-v1", kind: "data.summarize" } };
  let choice: "old" | "missing" | "wrong" | "exact" = "old";
  let posted = 0, requestId = "", wrongReceipt = true;
  Object.assign(fx.context, { account, org: "org-fixture", workspace: "provider/support" });
  fx.request.mockImplementation(async (selected, method, path: string, body?: { requestId: string }) => {
    expect(selected).toBe(account);
    if (path.endsWith("/work-orders")) return { sent: [], received: [{ ...row(order, "Replace goal"), canControlFixtureDispatch: true }] };
    if (path.endsWith("/timeline")) return { ...timeline(order, "work"), fixtureDispatch: { dispatchId, state: "held_needs_review" } };
    if (method === "GET" && path === `${suffix}/preview`) throw new PortalError("conflict", "Prior review is stale.", 409, { reason: "fixture_goal_review_not_current" });
    if (method === "GET" && path === `${suffix}/goal-choice`) {
      if (choice === "old") throw new PortalError("not_found", "No such endpoint.", 404);
      return { preview: choice === "wrong" ? { ...review, dispatchId: "wrong-dispatch" } : choice === "exact" ? review : null };
    }
    if (method === "POST" && path === `${suffix}/goal`) {
      posted++; requestId = need(body, "body").requestId;
      expect(body).toEqual({ requestId, reviewBinding, dispatchId, goalReviewId });
      expect([...fx.saved.values()]).toEqual([{ requestId, reviewBinding, dispatchId, goalReviewId, revision: 1, action: "re-review" }]);
      throw new PortalError("timeout", "Confirmation reply was lost.", 504);
    }
    if (method === "GET" && requestId && path === `${suffix}/receipts/${requestId}`) {
      return { action: "re-review", workOrderId: order, dispatchId, requestId, reviewBinding, revision: 1, runningWorkAffected: false,
        recordedAt: 123, transitionedTo: "held", replacementGoalReviewId: wrongReceipt ? "different-goal" : goalReviewId };
    }
    throw new Error(`Unexpected ${method} ${path}`);
  });
  const open = async () => { await show(account, "support", "lead"); await click("View timeline for Replace goal (replace-goal)"); };
  await open();
  await click("Review stale test job");
  await click("Find acknowledged replacement");
  await vi.waitFor(() => expect(root.textContent).toContain("This Portal does not support replacement goal reviews."));
  expect(root.textContent).not.toContain("Confirm replacement goal review");
  choice = "missing";
  await click("Find acknowledged replacement");
  await vi.waitFor(() => expect(root.textContent).toContain("No current acknowledged replacement was found."));
  expect(root.textContent).not.toContain("Confirm replacement goal review");
  choice = "wrong";
  await click("Find acknowledged replacement");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal returned a different test dispatch review."));
  expect(root.textContent).not.toContain("Confirm replacement goal review");
  choice = "exact";
  await click("Find acknowledged replacement");
  await vi.waitFor(() => expect(root.textContent).toContain("Goal revision 2 replaces revision 1"));
  expect(root.textContent).not.toContain(goalReviewId);
  expect(posted).toBe(0);
  await click("Confirm replacement goal review");
  await vi.waitFor(() => expect(root.textContent).toContain("Mini will not send it again automatically."));
  expect(posted).toBe(1);
  await act(async () => render(null, root));
  await open();
  await click("Check Portal for this action");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm this exact action."));
  expect(fx.saved.size).toBe(1);
  wrongReceipt = false;
  await click("Check Portal for this action");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal recorded the replacement goal review. The test job remains held."));
  expect(fx.saved.size).toBe(0);
  expect(fx.request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
});

const replacementPortal = process.env.MINI_P115_PORTAL;
if (replacementPortal) it("recovers the exact replacement goal through two installed Portal profiles", async () => {
  const url = new URL(replacementPortal);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) throw new Error("Expected a disposable Portal.");
  const { MINI_P115_HOST: binary, MINI_P115_HOST_SHA256: hash, MINI_P115_APP_SHA256: appHash, MINI_P115_ORG: org,
    MINI_P115_PROVIDER_PERSON: person, MINI_P115_FROM: from, MINI_P115_TO: to, MINI_P115_ORDER: order,
    MINI_P115_JOB: jobId, MINI_P115_GOAL: goalReviewId, MINI_P115_RECEIPT_MARKER: marker } = process.env;
  if (!binary || !org || !person || !from || !to || !order || !jobId || !goalReviewId || !marker ||
    !/^[0-9a-f]{64}$/.test(appHash ?? "") || createHash("sha256").update(readFileSync(binary)).digest("hex") !== hash) {
    throw new Error("Expected pinned Mini fixture and disposable fixture identities.");
  }
  const appId = "dev.mini.portal";
  const make = () => guardedHostFixture(binary, appId, (code, message, status, detail) => new PortalError(code, message, status, detail));
  const fixtures: Awaited<ReturnType<typeof make>>[] = [];
  const verify = async (host: Awaited<ReturnType<(typeof fixtures)[number]["open"]>>) =>
    expect(await host.shell("GET", `/apps/${appId}`)).toMatchObject({ id: appId, firstParty: true, enabled: true, sha256: appHash });
  const connect = async (email: string, team: string) => {
    const fixture = await make(); fixtures.push(fixture);
    const host = await fixture.open();
    const { id: account } = await host.shell("POST", "/accounts", { portalUrl: url.origin, email, password: "correct horse" });
    const workspace = `${account}/${team}`;
    await host.shell("PUT", "/contexts/active", { account, org, workspace });
    const installed = await host.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: appId }, trustFirstParty: true });
    if (installed.status === "review") await host.shell("POST", "/apps/install/confirm", {
      reviewId: installed.review.id,
      grants: installed.review.capabilities.filter((x: { id: string; autoGranted: boolean }) => !x.autoGranted && ["storage.kv", "portal.api"].includes(x.id)).map((x: { id: string }) => x.id),
    });
    await verify(host);
    return { fixture, host, account, workspace, team };
  };
  try {
    const provider = await connect("dispatch-lead@acme.test", to);
    const requester = await connect("priya@acme.test", from);
    expect(provider.account).not.toBe(requester.account);
    const base = `/work-orders/${order}/fixture-dispatch/re-review`;
    const open = async (profile: typeof provider) => {
      Object.assign(fx.context, { account: profile.account, org, workspace: profile.workspace });
      fx.device.kv = await profile.host.appKv();
      await show(profile.account, profile.team, profile === provider ? person : undefined);
      await click(`View timeline for Same title fixture (${order})`);
    };
    let posts = 0, requestId = "", checks = 0;
    fx.request.mockImplementation(async (account: string, method: string, path: string, body?: { requestId: string; goalReviewId: string }) => {
      const profile = account === provider.account ? provider : requester;
      expect(account).toBe(profile.account);
      if (method !== "GET") {
        expect([profile, method, path]).toEqual([provider, "POST", `${base}/goal`]);
        expect(body?.goalReviewId).toBe(goalReviewId);
        posts++; requestId = need(body, "body").requestId;
      }
      const data = await profile.host.appRequest<Record<string, unknown>>(method, `/portal/${account}${path}`, body);
      if (profile === requester) {
        for (const hidden of [goalReviewId, jobId,"internal-terms-fixture"]) expect(JSON.stringify(data)).not.toContain(hidden);
        expect(path).not.toContain("/re-review");
      }
      if (method === "POST") {
        expect(data).toMatchObject({ requestId, replacementGoalReviewId: goalReviewId, transitionedTo: "held" });
        throw new PortalError("upstream_error", "The synthetic committed reply was dropped.", 503);
      }
      if (path === `${base}/receipts/${requestId}`) checks++;
      return data;
    });
    await open(provider);
    await click("Review stale test job");
    await vi.waitFor(() => expect(root.textContent).toContain("The acknowledged goal review no longer applies."));
    await click("Find acknowledged replacement");
    await vi.waitFor(() => expect(root.textContent).toContain("Goal revision 4 replaces revision 3"));
    await click("Confirm replacement goal review");
    await vi.waitFor(() => expect(root.textContent).toContain("Mini will not send it again automatically."));
    const key = need(fx.device.key, "fx.device.key");
    expect((await need(fx.device.kv, "fx.device.kv").get(key, provider.workspace))).toMatchObject({ requestId, goalReviewId });
    await act(async () => render(null, root));
    const oldPid = provider.host.pid;
    provider.host = await provider.fixture.restart();
    expect(provider.host.pid).not.toBe(oldPid);
    await verify(provider.host);
    expect((await provider.host.shell("GET", "/contexts")).active).toMatchObject({ account: provider.account, org, workspace: provider.workspace });
    await open(provider);
    await click("Check Portal for this action");
    await vi.waitFor(() => expect(root.textContent).toContain("Portal recorded the replacement goal review. The test job remains held."));
    expect(await need(fx.device.kv, "fx.device.kv").get(key, provider.workspace)).toBeUndefined();
    await open(requester);
    await vi.waitFor(() => expect(root.textContent).toContain("Held before a runner could start it."));
    expect(root.textContent).not.toContain("Review test job release");
    expect(root.textContent).not.toContain(goalReviewId);
    expect([posts, checks]).toEqual([1, 1]);
    writeFileSync(marker, requestId, { flag: "wx" });
  } finally {
    await act(async () => render(null, root));
    for (const fixture of fixtures.reverse()) await fixture.close();
  }
}, 25000);

const dispatchPortal = process.env.MINI_P107_PORTAL;
if (dispatchPortal) it("renders the exact local test dispatch for both teams on a real Portal", async () => {
  const url = new URL(dispatchPortal);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) throw new Error("Expected a disposable Portal.");
  const { MINI_P107_REQUESTER: requester, MINI_P107_PROVIDER: provider, MINI_P107_FROM: from, MINI_P107_TO: to,
    MINI_P107_STALE: stale, MINI_P107_DONE: done, MINI_P107_UNKNOWN: unknown, MINI_P107_ABSENT: absent, MINI_P107_HELD: held,
    MINI_P107_PRIVATE: privateValues, MINI_P107_PROVIDER_ID: lead, MINI_P107_OTHER_COMPLETED: otherCompleted,
    MINI_P107_QUEUE_POOL: queuePool, MINI_P107_TWIN_POOL: twinPool,
    MINI_P107_RUN_REQUEST: runRequest, MINI_P107_CLAIM_SEEN: claimSeen } = process.env;
  if (!requester || !provider || !from || !to || !stale || !done || !unknown || !absent || !held || !privateValues || !lead || !otherCompleted || !queuePool || !twinPool || !runRequest || !claimSeen) throw new Error("Missing fixture.");
  let controls = false;
  let wrongRenewalRevision = false;
  let wrongSharedReceipt = false;
  let admittedJobId = "";
  let admissionRequest = "";
  let sentQueuePreview = 0;
  const posts: string[] = [];
  fx.request.mockImplementation((account: string, method: string, path: string, body?: unknown) => new Promise((resolve, reject) => {
    const queuePreview = path === `/work-orders/${absent}/fixture-dispatch-preview`;
    const queueConfirm = path === `/work-orders/${absent}/fixture-dispatch`;
    if (method !== "GET") {
      expect(method).toBe("POST");
      expect(controls && account === "provider").toBe(true);
      if (queuePreview) {
        expect(body).toEqual({poolId:queuePool,fixtureId:"three-counts-v1"});
        sentQueuePreview++;
      } else {
        expect(path).toMatch(new RegExp(`^/work-orders/(?:${held}/fixture-dispatch/controls/(hold|release)|${stale}/fixture-dispatch/re-review|${done}/fixture-dispatch/shared-result|${absent}/fixture-dispatch(?:/shared-result)?)$`));
        posts.push(path);
      }
    }
    const r = httpRequest(url.origin + url.pathname.replace(/\/$/, "") + path, {
      method, headers: { authorization: `Bearer ${account === "requester" ? requester : provider}`, "Content-Type": "application/json" },
    }, res => {
      res.setEncoding("utf8");
      let raw = "";
      res.on("data", part => { raw += part; });
      res.on("end", () => {
        try {
          const data = JSON.parse(raw);
          if ((res.statusCode ?? 500) >= 400) reject({ ...data.error, status: res.statusCode });
          else {
            // The lead may review the local pool; it never appears in the shared timeline or rendered IDs.
            const privateFields = privateValues.split(",");
            if (account === "provider" && (path.endsWith("/re-review/preview") || queuePreview || path.endsWith("/pool-choices"))) privateFields.pop();
            for (const hidden of privateFields) expect(raw).not.toContain(hidden);
            if (admittedJobId && account === "requester") expect(raw).not.toContain(admittedJobId);
            if (queueConfirm) { admittedJobId = data.jobId; admissionRequest = data.requestId; }
            if (method === "POST" && !queuePreview) reject({ status: 503, message: "Local fixture dropped this confirmation." });
            else if (wrongRenewalRevision && path.includes("/re-review/receipts/")) resolve({ ...data, revision: data.revision + 1 });
            else if (wrongSharedReceipt && path.includes("/shared-result/receipts/"))
              resolve({ ...data, dispatchId: `fd_${"a".repeat(64)}` });
            else resolve(data);
          }
        } catch (e) { reject(e); }
      });
    });
    r.setTimeout(2000, () => r.destroy(new Error("Loopback request timed out")));
    r.on("error", reject); r.end(body === undefined ? undefined : JSON.stringify(body));
  }));
  const check = async (id: string, message: string) => {
    await click(`View timeline for Same numeric fixture (${id})`);
    const section = () => root.querySelector('[aria-label="Shared test dispatch"]');
    await vi.waitFor(() => expect(section()?.textContent).toContain(message));
    expect(section()?.querySelectorAll("button").length).toBe(0);
    for (const hidden of privateValues.split(",")) expect(root.textContent).not.toContain(hidden);
    await click("Back to work orders");
  };
  await show("requester", from);
  await check(stale, "Needs a fresh review");
  await check(done, "No checked test result has been shared.");
  await check(unknown, "The outcome is unknown; Mini did not retry");
  await check(absent, "No test job has been queued");
  await check(held, "Held before a runner could start it");
  await show("provider", to);
  await check(held, "Held before a runner could start it");
  await check(stale, "Needs a fresh review");
  await check(unknown, "The outcome is unknown; Mini did not retry");
  expect(fx.request.mock.calls.every(([,method]) => method === "GET")).toBe(true);
  controls = true;
  await show("provider", to, lead);
  const openTarget = () => click(`View timeline for Same numeric fixture (${held})`);
  await openTarget();
  await click("Review test job release");
  expect(posts).toHaveLength(0);
  fx.failSave = true;
  await click("Confirm test job release");
  await vi.waitFor(() => expect(root.textContent).toContain("Nothing was sent."));
  expect(posts).toHaveLength(0);
  fx.failSave = false;
  await click("Review test job release");
  await click("Confirm test job release");
  await vi.waitFor(() => expect(root.textContent).toContain("Local fixture dropped this confirmation."));
  expect(posts).toHaveLength(1);
  expect(fx.saved.size).toBe(1);
  await click("Back to work orders");
  await show("requester", from, "separate-requester");
  await check(held, "Queued for a test runner");
  expect(root.textContent).not.toContain("Check Portal for this action");
  await show("provider", to, lead);
  await openTarget();
  await click("Check Portal for this action");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal recorded the release."));
  expect(posts).toHaveLength(1);
  expect(fx.saved.size).toBe(0);

  await click("Review test job hold");
  expect(posts).toHaveLength(1);
  await click("Confirm test job hold");
  await vi.waitFor(() => expect(root.textContent).toContain("Local fixture dropped this confirmation."));
  await click("Check Portal for this action");
  await vi.waitFor(() => {
    expect(root.textContent).toContain("Portal recorded the hold.");
    expect(root.textContent).toContain("Held before a runner could start it.");
  });
  expect(posts).toHaveLength(2);
  expect(fx.saved.size).toBe(0);
  await show("requester", from, "separate-requester");
  await check(held, "Held before a runner could start it");
  await check(stale, "Needs a fresh review");

  await show("provider", to, lead);
  const openStale = () => click(`View timeline for Same numeric fixture (${stale})`);
  await openStale();
  await click("Review stale test job");
  expect(posts).toHaveLength(2);
  await vi.waitFor(() => {
    expect(root.textContent).toContain("stays held until you separately release it");
    expect(root.textContent).toContain("Disposable pool");
  });
  await click("Confirm fresh test job review");
  await vi.waitFor(() => expect(root.textContent).toContain("Local fixture dropped this confirmation."));
  expect(posts).toHaveLength(3);
  await show("requester", from, "separate-requester");
  await check(stale, "Held before a runner could start it");
  await show("provider", to, lead);
  await openStale();
  wrongRenewalRevision = true;
  await click("Check Portal for this action");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm this exact action."));
  expect(fx.saved.size).toBe(1);
  wrongRenewalRevision = false;
  await click("Check Portal for this action");
  await vi.waitFor(() => {
    expect(root.textContent).toContain("The test job remains held.");
    expect(root.textContent).toContain("Held before a runner could start it");
  });
  expect(posts).toHaveLength(3);
  expect(fx.saved.size).toBe(0);

  const openDone = () => click(`View timeline for Same numeric fixture (${done})`);
  await click("Back to work orders");
  await openDone();
  await click("Review test result to share");
  await vi.waitFor(() => expect(root.textContent).toContain("Share the checked sum (10) and test completion time with Engineering?"));
  expect(posts).toHaveLength(3);
  await show("requester", from, "separate-requester");
  await check(done, "No checked test result has been shared.");
  await check(otherCompleted, "No checked test result has been shared.");
  await show("provider", to, lead);
  await openDone();
  await click("Review test result to share");
  await click("Share checked test result");
  await vi.waitFor(() => expect(root.textContent).toContain("Local fixture dropped this confirmation."));
  expect(posts).toHaveLength(4);
  await show("requester", from, "separate-requester");
  await check(done, "Shared test result: sum 10.");
  await check(otherCompleted, "No checked test result has been shared.");
  await show("provider", to, lead);
  await openDone();
  wrongSharedReceipt = true;
  await click("Check Portal for this action");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm this exact action."));
  expect(fx.saved.size).toBe(1);
  wrongSharedReceipt = false;
  await click("Check Portal for this action");
  await vi.waitFor(() => {
    expect(root.textContent).toContain("Portal recorded the test result share.");
    expect(root.textContent).toContain("Shared test result: sum 10.");
  });
  expect(posts).toHaveLength(4);
  expect(fx.saved.size).toBe(0);
  expect(root.textContent).not.toContain("Review test result to share");

  const openAbsent = () => click(`View timeline for Same numeric fixture (${absent})`);
  await click("Back to work orders");
  await openAbsent();
  await click("Choose a local test pool");
  const selector = () => root.querySelector<HTMLSelectElement>('select[aria-label="Local test pool"]');
  await vi.waitFor(() => expect(selector()?.options.length).toBe(3));
  expect(selector()?.querySelector(`option[value="${twinPool}"]`)?.textContent).toContain(twinPool.slice(-8));
  expect(selector()?.querySelector(`option[value="${queuePool}"]`)?.textContent).toContain(queuePool.slice(-8));
  await act(async () => { need(selector(), "selector()").value = queuePool; need(selector(), "selector()").dispatchEvent(new Event("change", { bubbles:true })); });
  await click("Review test job queue");
  await vi.waitFor(() => expect(root.textContent).toContain("Queue the fixed test to add 2, 3 and 5"));
  expect(sentQueuePreview).toBe(1);
  expect(posts).toHaveLength(4);
  await click("Confirm test job queue");
  await vi.waitFor(() => expect(root.textContent).toContain("Local fixture dropped this confirmation."));
  expect(posts).toHaveLength(5);
  expect(admittedJobId).toMatch(/^job/);
  expect(fx.saved.size).toBe(1);
  await show("requester", from, "separate-requester");
  await check(absent, "Queued for a test runner");
  expect(root.textContent).not.toContain(admittedJobId);
  await show("provider", to, lead);
  await openAbsent();
  await click("Check Portal for this queue request");
  await vi.waitFor(() => {
    expect(root.textContent).toContain("Portal recorded the queue request.");
    expect(root.textContent).toContain("Queued for a test runner");
  });
  expect(posts).toHaveLength(5);
  expect(fx.saved.size).toBe(0);
  expect(root.textContent).not.toContain(admittedJobId);

  // Start the separately authorized runner only after both teams saw the exact
  // queue admission. The identities used by this rendered test cannot claim jobs.
  expect(admissionRequest).toMatch(/^[A-Za-z0-9-]{36}$/);
  writeFileSync(runRequest, admissionRequest, { flag:"wx", mode:0o600 });
  const waitForState = async (message: string) => {
    await vi.waitFor(async () => {
      if (!root.textContent?.includes(message)) await click("Refresh timeline");
      expect(root.textContent).toContain(message);
    }, { timeout:6000 });
  };
  await waitForState("A test runner has claimed this job.");
  writeFileSync(claimSeen, admissionRequest, { flag:"wx", mode:0o600 });
  await waitForState("No checked test result has been shared.");
  await click("Review test result to share");
  await vi.waitFor(() => expect(root.textContent).toContain("Share the checked sum (10) and test completion time with Engineering?"));
  expect(posts).toHaveLength(5);
  await show("requester", from, "separate-requester");
  await check(absent, "No checked test result has been shared.");
  await show("provider", to, lead);
  await openAbsent();
  await click("Review test result to share");
  await click("Share checked test result");
  await vi.waitFor(() => expect(root.textContent).toContain("Local fixture dropped this confirmation."));
  expect(posts).toHaveLength(6);
  await show("requester", from, "separate-requester");
  await check(absent, "Shared test result: sum 10.");
  await check(otherCompleted, "No checked test result has been shared.");
  await show("provider", to, lead);
  await openAbsent();
  await click("Check Portal for this action");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal recorded the test result share."));
  expect(posts).toHaveLength(6);
  expect(fx.saved.size).toBe(0);
}, 20000);

const fixtureDeliveryPortal = process.env.MINI_P108_PORTAL;
if (fixtureDeliveryPortal) it("delivers only the selected checked local test evidence in the exact reviewed report", async () => {
  const url = new URL(fixtureDeliveryPortal);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) throw new Error("Expected a disposable Portal.");
  const { MINI_P108_PROVIDER: provider, MINI_P108_REQUESTER: requester, MINI_P108_PROVIDER_PERSON: person,
    MINI_P108_FROM: from, MINI_P108_TO: to, MINI_P108_MATCHED: matched, MINI_P108_NEIGHBOR: neighbor,
    MINI_P108_PUBLICATION: publication, MINI_P108_PRIVATE: privateValues, MINI_P108_ORG: org,
    MINI_P108_HOST: binary, MINI_P108_HOST_SHA256: hash, MINI_P108_APP_SHA256: appHash } = process.env;
  if (!provider || !requester || !person || !from || !to || !matched || !neighbor || !publication || !privateValues) {
    throw new Error("Missing fixture identities.");
  }
  const exactBase = `/work-orders/${matched}/deliverable`;
  const submitted: string[] = [];
  const decisions: string[] = [];
  if (binary && (!org || !/^[0-9a-f]{64}$/.test(appHash ?? "") ||
    createHash("sha256").update(readFileSync(binary)).digest("hex") !== hash)) throw new Error("Expected pinned Mini fixture.");
  const appId = "dev.mini.portal";
  const make = () => guardedHostFixture(need(binary, "binary"), appId, (code, message, status) => new PortalError(code, message, status));
  type Fixture = Awaited<ReturnType<typeof make>>;
  type Role = "requester" | "provider";
  type Profile = { fixture: Fixture; host: Awaited<ReturnType<Fixture["open"]>>; account: string; workspace: string; team: string };
  const fixtures: Fixture[] = [];
  const profiles: Partial<Record<Role, Profile>> = {};
  const verify = async (host: Profile["host"]) => expect(await host.shell("GET", `/apps/${appId}`))
    .toMatchObject({ id: appId, firstParty: true, enabled: true, sha256: appHash });
  const connect = async (role: Role, email: string, team: string) => {
    const fixture = await make();
    fixtures.push(fixture);
    const host = await fixture.open();
    const { id: account } = await host.shell("POST", "/accounts", { portalUrl: url.origin, email, password: "correct horse" });
    const workspace = `${account}/${team}`;
    await host.shell("PUT", "/contexts/active", { account, org, workspace });
    const installed = await host.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: appId }, trustFirstParty: true });
    if (installed.status === "review") await host.shell("POST", "/apps/install/confirm", {
      reviewId: installed.review.id,
      grants: installed.review.capabilities.filter((x: { id: string; autoGranted: boolean }) => !x.autoGranted && ["storage.kv", "portal.api"].includes(x.id)).map((x: { id: string }) => x.id),
    });
    await verify(host);
    profiles[role] = { fixture, host, account, workspace, team };
  };
  const restart = async (role: Role) => {
    await act(async () => render(null, root));
    const profile = profiles[role];
    if (profile) {
      const old = profile.host.pid;
      profile.host = await profile.fixture.restart();
      expect(profile.host.pid).not.toBe(old);
      await verify(profile.host);
      expect((await profile.host.shell("GET", "/contexts")).active).toMatchObject({ account: profile.account, org, workspace: profile.workspace });
    }
  };
  const boundShow = async (role: Role) => {
    const profile = profiles[role];
    if (profile) {
      Object.assign(fx.context, { account: profile.account, org, workspace: profile.workspace });
      fx.device.kv = await profile.host.appKv();
    }
    await show(profile?.account ?? role, role === "provider" ? to : from, role === "provider" ? person : undefined);
  };
  const currentReceipt = async () => {
    if (!binary) return fx.saved.size === 1;
    const profile = need(profiles.provider, "profiles.provider");
    return (await (await profile.host.appKv()).get(need(fx.device.key, "fx.device.key"), profile.workspace)) !== undefined;
  };
  fx.request.mockImplementation(async (account: string, method: string, path: string, body?: unknown) => {
    const role: Role = account === (profiles.requester?.account ?? "requester") ? "requester" : "provider";
    const profile = profiles[role];
    if (profile) expect(account).toBe(profile.account);
    if (method !== "GET") {
      expect(method).toBe("POST");
      if (path === `${exactBase}/submit-reviewed`) {
        expect(role).toBe("provider");
        expect(body).toMatchObject({ draft: { fixturePublicationId: publication } });
        submitted.push(path);
      } else if (path === `${exactBase}/revisions/1/decision`) {
        expect(role).toBe("requester");
        decisions.push(path);
      } else expect(path).toBe(`${exactBase}/submit-preview`);
    }
    const data = profile
      ? await profile.host.appRequest(method, `/portal/${account}${path}`, body)
      : await new Promise<unknown>((resolve, reject) => {
        const r = httpRequest(url.origin + url.pathname.replace(/\/$/, "") + path, {
          method, headers: { authorization: `Bearer ${role === "requester" ? requester : provider}`, "Content-Type": "application/json" },
        }, res => {
          res.setEncoding("utf8");
          let raw = "";
          res.on("data", part => { raw += part; });
          res.on("end", () => {
            try {
              const parsed = JSON.parse(raw);
              if ((res.statusCode ?? 500) >= 400) reject({ ...parsed.error, status: res.statusCode });
              else resolve(parsed);
            } catch (e) { reject(e); }
          });
        });
        r.setTimeout(2000, () => r.destroy(new Error("Loopback request timed out")));
        r.on("error", reject); r.end(body === undefined ? undefined : JSON.stringify(body));
      });
    for (const hidden of privateValues.split(",")) expect(JSON.stringify(data)).not.toContain(hidden);
    if (method === "POST" && (path.endsWith("/submit-reviewed") || (binary && path.endsWith("/decision")))) {
      throw new PortalError("upstream_error", "The synthetic committed reply was dropped.", 503);
    }
    return data;
  });
  const open = (id: string) => click(`View timeline for Identical numerical fixture (${id})`);
  const composer = () => root.querySelector('[aria-label="Prepare delivery report"]');
  const option = () => composer()?.querySelector<HTMLInputElement>('[aria-label="Checked test result option"] input');
  const previewed = () => composer()?.querySelector('[aria-label="Exact submission preview"]');
  const enter = async (label: string, value: string) => {
    const field = () => [...(composer()?.querySelectorAll("label") ?? [])].find(el => el.textContent?.trim() === label)
      ?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input,textarea");
    await vi.waitFor(() => expect(field()).toBeTruthy());
    await act(async () => { need(field(), "field()").value=value; need(field(), "field()").dispatchEvent(new Event("input", {bubbles:true})); });
  };
  const previewReport = async () => {
    await click("Preview delivery report");
    await vi.waitFor(() => expect(previewed()).toBeTruthy());
  };

  try {
    if (binary) {
      await connect("provider", "result-lead@acme.test", to);
      await connect("requester", "priya@acme.test", from);
    }
    await boundShow("provider");
    await open(neighbor);
    await click("Prepare delivery report");
    await vi.waitFor(() => expect(composer()?.textContent).toContain("Report title"));
    expect(option()).toBeNull();
    await click("Back to timeline");
    await click("Back to work orders");
    await open(matched);
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture result shared"));
    expect(root.textContent).toContain("This is a shared test result, not a record of an Agent run.");
    await click("Prepare delivery report");
    await enter("Report title","Same order test report");
    await enter("Section 1 heading","Findings");
    await enter("Section 1 text","Checked the fixed numerical fixture.");
    await vi.waitFor(() => expect(option()?.checked).toBe(false));
    await act(async () => { need(option(), "option()").click(); });
    await previewReport();
    expect(previewed()?.textContent).toContain("Checked local test result: sum 10");
    await act(async () => { need(option(), "option()").click(); });
    expect(previewed()).toBeNull();
    await previewReport();
    expect(previewed()?.textContent).not.toContain("Checked local test result: sum 10");
    await act(async () => { need(option(), "option()").click(); });
    expect(previewed()).toBeNull();
    await previewReport();
    expect(submitted).toHaveLength(0);
    expect(previewed()?.textContent).toContain("No Agent outcome reported.");
    await click("Submit reviewed report");
    await click("Confirm report submission");
    await vi.waitFor(() => expect(composer()?.textContent).toContain("Portal did not confirm the submission"));
    expect(submitted).toHaveLength(1);
    expect(await currentReceipt()).toBe(true);
    await restart("provider");
    expect(await currentReceipt()).toBe(true);
    await boundShow("provider");
    await open(matched);
    await click("Prepare delivery report");
    await click("Check exact submission");
    await vi.waitFor(() => expect(composer()?.textContent).toContain("Report submitted as revision 1"));
    expect(await currentReceipt()).toBe(false);
    expect(submitted).toHaveLength(1);

    const openReport = async () => {
      await boundShow("requester");
      await open(matched);
      const reportPicker = () => root.querySelector<HTMLSelectElement>('[aria-label="Shared delivery reports"] select');
      await vi.waitFor(() => expect([...reportPicker()?.options ?? []].map(option => option.value)).toContain("1"));
      await act(async () => { need(reportPicker(), "reportPicker()").value="1"; need(reportPicker(), "reportPicker()").dispatchEvent(new Event("change",{bubbles:true})); });
      await click("Open exact report");
    };
    await openReport();
    const exact = () => root.querySelector('[aria-label="Opened delivery report"]');
    await vi.waitFor(() => expect(exact()?.textContent).toContain("Checked local test result: sum 10"));
    expect(exact()?.textContent).toContain("No Agent result reported.");
    expect(exact()?.textContent).toContain("No decision on this revision.");
    expect(decisions).toHaveLength(0);
    await click("Accept delivery");
    await click("Confirm delivery decision");
    if (binary) {
      await vi.waitFor(() => expect(exact()?.textContent).toContain("Portal did not confirm the decision"));
      expect(decisions).toHaveLength(1);
      await restart("requester");
      await openReport();
    }
    await vi.waitFor(() => expect(exact()?.textContent).toContain("Accepted by priya"));
    expect(exact()?.textContent).toContain("Checked local test result: sum 10");
    expect(decisions).toHaveLength(1);
    expect(submitted).toHaveLength(1);
    expect(exact()?.textContent).not.toContain("Accept delivery");
  } finally {
    await act(async () => render(null, root));
    await Promise.all(fixtures.map(fixture => fixture.close()));
  }
}, 28000);

it.each(["decline", "withdraw"] as const)("can %s an exact handoff and check after a lost reply without repeating it", async (action) => {
  const outgoing = action === "withdraw";
  const word = outgoing ? "withdrawal" : "decline";
  const actor = outgoing ? "lead" : "nominee";
  const projection = outgoing ? "outgoingAssignmentOffer" : "incomingAssignmentOffer";
  const offer = { id: "offer-one", workOrderId: "one", nomineeId: "nominee", proposedBy: "lead",
    state: "offered", expiresAt: 1_798_640_000_000 };
  const terminal = { ...offer, state: outgoing ? "withdrawn" : "declined" };
  const calls: string[] = [];
  let recorded = offer;
  fx.request.mockImplementation(async (_account, method, path, body) => {
    if (path.endsWith("/work-orders")) return { sent: [], received: [row("one")] };
    if (path.endsWith("/timeline")) return { ...timeline("one","record"), [projection]:recorded, canDismissAssignmentOffers:true };
    calls.push(`${method} ${path}`);
    if (method === "POST") {
      expect(body).toEqual({ action, confirmed: true });
      recorded = terminal;
      throw { code: "unavailable", status: 503 };
    }
    expect(body).toBeUndefined();
    return { offer: terminal };
  });
  await show("fixture","support",actor);
  await click("View timeline for Review fixture (one)");
  await click(`Review ${word}`);
  expect(calls).toEqual([]);
  await click("Cancel review");
  expect(calls).toEqual([]);
  await click(`Review ${word}`);
  await click(`Confirm handoff ${word}`);
  await click(`Check handoff ${word}`);
  expect(calls).toEqual(["POST /work-orders/one/assignment-offers/offer-one/dismiss",
    "GET /work-orders/one/assignment-offers/offer-one"]);
  await vi.waitFor(() => expect(root.textContent).toContain(`This handoff offer is ${terminal.state}.`));
});

const stewardshipPortal = process.env.MINI_P65_TIMELINE_PORTAL;
if (stewardshipPortal) it("distinguishes the live service listing from the existing work order assignment", async () => {
  const url = new URL(stewardshipPortal);
  const { MINI_P65_TIMELINE_ORDER: order, MINI_P65_TIMELINE_FROM: from, MINI_P65_TIMELINE_TO: to,
    MINI_P65_TIMELINE_REQUESTER: requester, MINI_P65_TIMELINE_PROVIDER: provider,
    MINI_P129_CHECKED_NOMINEE: wanted, MINI_P129_OTHER_NOMINEE: other,
    MINI_P129_NOMINEE_TOKEN: nomineeToken, MINI_P129_NEARBY: neighbor } = process.env;
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || !order || !from || !to || !requester || !provider || !wanted || !other || !nomineeToken || !neighbor) {
    throw new Error("Expected a disposable loopback Portal and both fixture teams.");
  }
  let timelineReads = 0;
  const checked: string[] = [];
  let finishOld: (() => void) | undefined;
  const created: string[] = [];
  const receiptReads: string[] = [];
  let offeredId = "";
  let acceptedPosts = 0;
  const offerReads: string[] = [];
  const { MINI_P129_HOST: binary, MINI_P129_HOST_SHA256: hostHash, MINI_P129_APP_SHA256: appHash,
    MINI_P129_ORG: org } = process.env;
  if (binary && (!hostHash || !org || !/^[a-f0-9]{64}$/.test(appHash ?? "") ||
    createHash("sha256").update(readFileSync(binary)).digest("hex") !== hostHash)) {
    throw new Error("Expected digest-pinned disposable Mini and Portal app.");
  }
  const appId = "dev.mini.portal";
  type Installed = Awaited<ReturnType<typeof guardedHostFixture>>;
  type Host = Awaited<ReturnType<Installed["open"]>>;
  type Profile = { fixture: Installed; host: Host; account: string; workspace: string };
  const fixtures: Installed[] = [];
  const profiles: Partial<Record<"provider" | "nominee", Profile>> = {};
  const verify = async (host: Host) => expect(await host.shell("GET", `/apps/${appId}`))
    .toMatchObject({ id: appId, firstParty: true, enabled: true, sha256: appHash });
  const connect = async (email: string) => {
    if (!binary) throw new Error("No installed fixture.");
    const fixture = await guardedHostFixture(binary, appId, (code, message, status) => new PortalError(code, message, status));
    fixtures.push(fixture);
    const host = await fixture.open();
    const { id: account } = await host.shell("POST", "/accounts", { portalUrl: url.origin, email, password: "correct horse" });
    const workspace = `${account}/${to}`;
    await host.shell("PUT", "/contexts/active", { account, org, workspace });
    const installed = await host.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: appId }, trustFirstParty: true });
    if (installed.status === "review") await host.shell("POST", "/apps/install/confirm", { reviewId: installed.review.id,
      grants: installed.review.capabilities.filter((item: { id: string; autoGranted: boolean }) =>
        !item.autoGranted && ["storage.kv", "portal.api"].includes(item.id)).map((item: { id: string }) => item.id) });
    await verify(host);
    return { fixture, host, account, workspace };
  };
  const view = async (actor: "requester" | "provider" | "nominee", team: string, person?: string) => {
    await act(async () => render(null, root));
    const profile = actor === "requester" ? undefined : profiles[actor];
    Object.assign(fx.context, { account: profile?.account, org: profile ? org : undefined, workspace: profile?.workspace ?? "fixture-host" });
    fx.device.kv = profile ? await profile.host.appKv() : undefined;
    await show(profile?.account ?? actor, team, person);
  };
  const restart = async (profile: Profile) => {
    await act(async () => render(null, root));
    const pid = profile.host.pid;
    profile.host = await profile.fixture.restart();
    expect(profile.host.pid).not.toBe(pid);
    expect((await profile.host.shell("GET", "/contexts")).active).toMatchObject({
      account: profile.account, org, workspace: profile.workspace,
    });
    await verify(profile.host);
  };
  const loopback = (actor: string, method: string, path: string, body: unknown) => new Promise<unknown>((resolve, reject) => {
    const request = httpRequest(url.origin + url.pathname.replace(/\/$/, "") + path, {
      method, headers: { Authorization: `Bearer ${actor === "requester" ? requester : actor === "nominee" ? nomineeToken : provider}`,
        "Content-Type": "application/json" },
    }, res => {
      let bytes = "";
      res.setEncoding("utf8"); res.on("data", part => { bytes += part; });
      res.on("end", () => {
        try {
          const value = JSON.parse(bytes);
          return (res.statusCode ?? 500) >= 400 ? reject({ ...value.error, status: res.statusCode }) : resolve(value);
        } catch (error) { reject(error); }
      });
    });
    request.setTimeout(2000, () => request.destroy(new Error("Loopback request timed out")));
    request.on("error", reject); request.end(body === undefined ? undefined : JSON.stringify(body));
  });
  try {
    if (binary) {
      profiles.provider = await connect("rahul@same-name.test");
      profiles.nominee = await connect("rahul@acme.test");
    }
    fx.request.mockImplementation(async (account: string, method: string, path: string, body) => {
      const match = (Object.entries(profiles) as ["provider" | "nominee", Profile][]).find(([, p]) => p.account === account);
      const actor = match?.[0] ?? account;
      if (method === "POST" && path.endsWith("/accept")) {
        expect(actor).toBe("nominee");
        expect(path).toBe(`/work-orders/${order}/assignment-offers/${offeredId}/accept`);
        expect(body).toEqual({ confirmed: true });
        acceptedPosts++;
      } else if (method === "POST") {
        expect(path).toBe(`/work-orders/${order}/assignment-offers`);
        expect(actor).toBe("provider");
        expect(body).toMatchObject({ nomineeId: wanted, confirmedNoKnownActiveWork: true });
        expect(body.reviewBinding).toMatch(/^[a-f0-9]{64}$/);
        if (match) {
          expect(await need(fx.device.kv, "fx.device.kv").get(need(fx.device.key, "fx.device.key"), match[1].workspace)).toMatchObject({ requestId: body.requestId, nomineeId: wanted });
        } else expect(fx.saved.size).toBe(1);
        created.push(body.requestId);
      } else expect(method).toBe("GET");
      if (path.includes("assignment-offers/receipts/")) receiptReads.push(path);
      if (method === "GET" && path.endsWith(`/assignment-offers/${offeredId}`)) offerReads.push(path);
      if (path === `/work-orders/${order}/timeline`) timelineReads++;
      const profile = match?.[1];
      const value = (profile ? await profile.host.appRequest(method, `/portal/${profile.account}${path}`, body)
        : await loopback(actor, method, path, body)) as {offer: { id: string; state: string }; blockers?: string[]};
      if (method === "POST") {
        if (actor === "provider") {
          expect(value.offer.state).toBe("offered");
          offeredId = value.offer.id;
        } else expect(value.offer.state).toBe("accepted");
        throw new PortalError("upstream_error", "Fixture withheld the committed response.", 503);
      }
      if (path.includes("assignment-preflight")) {
        const nominee = path.split("nominee=")[1];
        checked.push(nominee);
        if (nominee === other) return new Promise(resolve => {
          finishOld = () => resolve({ ...value, blockers: ["registered_agent_requires_review"] });
        });
      }
      return value;
    });
  const listing = () => root.querySelector('section[aria-label="Service listing and assignment"]')?.textContent;
  await view("requester", from);
  await click(`View timeline for Review this release (${order})`);
  await vi.waitFor(() => expect(listing()).toContain("service listing revision 1"));
  expect(listing()).toContain("current service listing is revision 2 and has a different steward");
  expect(listing()).toContain("did not reassign this work order");
  expect(listing()).toContain("ask the receiving team to review its assignment");
  expect(listing()).not.toContain("rahul");
  expect(listing()).not.toContain("Review existing assignment");
  expect(root.querySelector('[aria-label="Check a replacement assignee"]')).toBeNull();
  await click("Refresh listing status");
  await vi.waitFor(() => expect(timelineReads).toBe(2));
  await view("provider", to, other);
  await click(`View timeline for Review this release (${order})`);
  await vi.waitFor(() => expect(listing()).toContain("service listing revision 1"));
  expect(listing()).not.toContain("current service listing is revision 2");
  expect(listing()).toContain("Review existing assignment");
  expect(listing()).toContain("The assigned person no longer has task access in this workspace.");
  expect(listing()).toContain("This does not move the order or carry over approvals or grants.");
  expect(timelineReads).toBe(3);
  const review = () => root.querySelector('[aria-label="Check a replacement assignee"]');
  const input = review()?.querySelector<HTMLInputElement>('input[aria-label="Teammate name"]');
  if (!input) throw new Error("Missing assignment review search.");
  expect(checked).toEqual([]);
  await act(async () => { input.value = "rahul"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Find teammate");
  const chooser = () => review()?.querySelector<HTMLSelectElement>('select[aria-label="Replacement teammate"]');
  await vi.waitFor(() => expect(chooser()?.options).toHaveLength(3));
  expect([...need(chooser(), "chooser()").options].filter(option => option.value).map(option => option.textContent).sort()).toEqual(
    [`rahul (${wanted})`, `rahul (${other})`].sort());
  const choose = async (id: string) => {
    await act(async () => { need(chooser(), "chooser()").value = id; need(chooser(), "chooser()").dispatchEvent(new Event("change", { bubbles: true })); });
  };
  await choose(other);
  await click("Check assignment");
  await vi.waitFor(() => expect(finishOld).toBeDefined());
  await choose(wanted);
  await click("Check assignment");
  await vi.waitFor(() => expect(review()?.textContent).toContain("No Portal-recorded blockers found."));
  await act(async () => finishOld?.());
  expect(review()?.textContent).not.toContain("Review the registered Agent binding separately.");
  expect(review()?.textContent).toContain("Checking an assignment does not send an offer");
  expect(checked).toEqual([other, wanted]);
  expect(created).toEqual([]);
  const attestation = review()?.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (!attestation) throw new Error("Missing attestation checkbox.");
  const confirm = () => [...need(review(), "review()").querySelectorAll("button")].find(button => button.textContent?.trim() === "Confirm handoff offer");
  expect(confirm()?.disabled).toBe(true);
  await act(async () => { attestation.click(); });
  await click("Confirm handoff offer");
  await vi.waitFor(() => expect(review()?.textContent).toContain("Mini couldn’t confirm this offer."));
  expect(created).toHaveLength(1);
  expect(receiptReads).toEqual([]);
  const savedKey = need(fx.device.key, "fx.device.key");
  const sender = profiles.provider;
  if (sender) {
    await restart(sender);
    const guarded = await sender.host.appKv();
    expect(await guarded.get(savedKey, sender.workspace)).toMatchObject({ requestId: created[0], nomineeId: wanted });
    expect(receiptReads).toEqual([]);
    expect(created).toHaveLength(1);
  }
  const incoming = () => root.querySelector('[aria-label="Incoming work-order handoff"]');
  await view("nominee", to, wanted);
  await click(`View timeline for Review this release (${neighbor})`);
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Shared milestones"]')).not.toBeNull());
  expect(incoming()).toBeNull();
  await click("Back to work orders");
  await click(`View timeline for Review this release (${order})`);
  await vi.waitFor(() => expect(incoming()?.textContent).toContain("This offer names you."));
  expect(acceptedPosts).toBe(0);
  expect(receiptReads).toEqual([]);
  await click("Review incoming handoff");
  expect(acceptedPosts).toBe(0);
  await click("Confirm handoff acceptance");
  await vi.waitFor(() => expect(incoming()?.textContent).toContain("Mini couldn’t confirm acceptance."));
  if (profiles.nominee) {
    const recipient = profiles.nominee;
    const guarded = await recipient.host.appKv();
    expect(await guarded.get(savedKey, recipient.workspace)).toBeUndefined();
    await restart(recipient);
    await view("nominee", to, wanted);
    await click(`View timeline for Review this release (${order})`);
    expect(offerReads).toEqual([]);
  } else {
    await click("Check handoff acceptance");
    expect(offerReads).toEqual([`/work-orders/${order}/assignment-offers/${offeredId}`]);
  }
  await vi.waitFor(() => expect(incoming()?.textContent).toContain("Your handoff acceptance was recorded."));
  expect(acceptedPosts).toBe(1);
  await click("Back to work orders");
  await click(`View timeline for Review this release (${order})`);
  await vi.waitFor(() => expect(incoming()?.textContent).toContain("Your handoff acceptance was recorded."));
  expect(acceptedPosts).toBe(1);

  await view("requester", from);
  await click(`View timeline for Review this release (${order})`);
  await vi.waitFor(() => expect(root.textContent).toContain("Work order reassigned"));
  expect(incoming()).toBeNull();

  await view("provider", to, other);
  await click(`View timeline for Review this release (${order})`);
  const recovery = () => root.querySelector('[aria-label="Work-order handoff offer"]');
  await vi.waitFor(() => expect(recovery()?.textContent).toContain("There’s a saved check for this order."));
  expect(review()).toBeNull();
  expect(receiptReads).toEqual([]);
  await click("Check that the offer was sent");
  await vi.waitFor(() => expect(recovery()?.textContent).toContain("Portal recorded this offer as accepted."));
  expect(receiptReads).toEqual([`/work-orders/${order}/assignment-offers/receipts/${created[0]}`]);
  expect(created).toHaveLength(1);
  if (sender) expect(await need(fx.device.kv, "fx.device.kv").get(savedKey, sender.workspace)).toBeUndefined();
  expect(fx.saved.size).toBe(0);
  } finally {
    await act(async () => render(null, root));
    await Promise.all(fixtures.map(fixture => fixture.close()));
  }
}, 30000);

it("refreshes the exact shared timeline when a teammate records a newer milestone", async () => {
  let latest = timeline("fresh-sync", "initial-milestone");
  fx.request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/work-orders")) return { sent: [row("fresh-sync", "Shared review")], received: [] };
    expect(path).toBe("/work-orders/fresh-sync/timeline");
    return latest;
  });
  await show("fixture-timeline-refresh");
  await click("View timeline for Shared review (fresh-sync)");
  await vi.waitFor(() => expect(root.textContent).toContain("initial-milestone"));
  latest = timeline("fresh-sync", "latest-milestone");
  await click("Refresh timeline");
  await vi.waitFor(() => expect(root.textContent).toContain("latest-milestone"));
  expect(root.textContent).not.toContain("initial-milestone");
  const reads = fx.request.mock.calls.filter(([, , path]) => path.endsWith("/timeline"));
  expect(reads).toHaveLength(2);
  expect(reads[1]).toEqual(reads[0]);
});

it("rechecks the exact selected assignee after another teammate resolves a blocker", async () => {
  const { AssignmentNomineeReview } = await import("./sections/AssignmentNomineeReview");
  const account = "assignment-refresh-account", order = "assignment-refresh-order", nominee = "fixture-colleague";
  const endpoint = `/work-orders/${order}/assignment-preflight?nominee=${nominee}`;
  setAccount(account);
  let blocked = true;
  fx.request.mockImplementation(async (acct, method, path) => {
    expect(acct).toBe(account);
    expect(method).toBe("GET");
    if (path === endpoint) return { workOrderId: order, nomineeId: nominee, nomineeEligible: true,
      agentExecution: "not_observed_by_portal", blockers: blocked ? ["fixture_dispatch_requires_review"] : [] };
    expect(path).toBe(`/work-orders/${order}/assignment-nominees?q=Alex`);
    return { workOrderId: order, query: "Alex", people: [{ id: nominee, name: "Alex" }], hasMore: false };
  });
  await act(() => render(h(AssignmentNomineeReview, { account, order }), root));
  const search = need(root.querySelector<HTMLInputElement>('input[aria-label="Teammate name"]'), "teammate search");
  await act(() => { search.value = "Alex"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Find teammate");
  const select = await vi.waitFor(() => need(root.querySelector<HTMLSelectElement>('select[aria-label="Replacement teammate"]'), "replacement teammate"));
  await act(() => { select.value = nominee; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await click("Check assignment");
  await vi.waitFor(() => expect(root.textContent).toContain("Resolve the Portal test job before proceeding."));
  blocked = false;
  await click("Check assignment");
  await vi.waitFor(() => expect(root.textContent).toContain("Alex: No Portal-recorded blockers found."));
  expect(root.textContent).not.toContain("Resolve the Portal test job before proceeding.");
  expect(fx.request.mock.calls.filter(([, , route]) => route === endpoint)).toEqual(Array.from({ length: 2 },
    () => [account, "GET", endpoint, undefined]));
  expect(fx.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
});

it("keeps a refused or mismatched provider summary from replacing the exact published result", async () => {
  const account = "provider-summary-exact", orderId = "provider-exact-order";
  const order = row(orderId, "Provider exact fixture");
  const route = `/work-orders/${orderId}/recommendation-summary?revision=3`;
  const initial = timeline(order.id, "submitted");
  const published = { workOrderId: order.id, revision: 3, outcome: "preferred", publishedAt: 3 };
  let stage: "current" | "refused" | "wrong" = "current";
  fx.request.mockImplementation(async (a, method, path) => {
    expect([a, method]).toEqual([account, "GET"]);
    if (path === "/workspaces/support/work-orders") return { sent: [], received: [order] };
    if (path === `/work-orders/${orderId}/timeline`) {
      return { ...initial, events: [{ ...initial.events[0], step: "delivery_submitted", revision: 3 }] };
    }
    if (path !== route) throw new Error("Unexpected summary endpoint");
    if (stage === "refused") throw { status: 403, code: "forbidden" };
    if (stage === "wrong") return { summary: { ...published, revision: 2, outcome: "combine" } };
    return { summary: published };
  });
  await show(account, "support");
  await click(`View timeline for Provider exact fixture (${orderId})`);
  await choose("Published summary revision", "3");
  await click("View published summary");
  const summary = () => root.querySelector('[aria-label="Published recommendation summary"]')?.textContent ?? "";
  await vi.waitFor(() => expect(summary()).toContain("Your report was preferred."));
  stage = "refused";
  await click("Check for published summary");
  await vi.waitFor(() => expect(summary()).toContain("Retry summary"));
  expect(summary()).not.toContain("Your report was preferred.");
  stage = "wrong";
  await click("Retry summary");
  await vi.waitFor(() => expect(summary()).toContain("did not confirm a published summary"));
  expect(summary()).not.toContain("combine recommendations");
  expect(summary()).not.toContain("Your report was preferred.");
  expect(summary()).not.toContain("No summary has been published");
  expect(fx.request.mock.calls.filter(c => c[2] === route)).toEqual(Array.from({ length: 3 }, () =>
    [account, "GET", route, undefined]));
  expect(fx.freshSummary.mock.calls).toEqual(Array.from({ length: 3 }, () =>
    ["GET", `/api/v1/portal/${account}${route}`, undefined, { cache: "no-store" }]));
});
