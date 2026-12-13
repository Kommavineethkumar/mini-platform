// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { normGatewayRequest, setAccount } from "./portal";
import { GatewayEstimateReview } from "./sections/GatewayEstimateReview";
import { Gateway } from "./sections/Gateway";
import type { GatewayProvider, GatewayUsage } from "./types";
import { PortalError } from "./host";
import { ToastHost } from "./kitx";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";

// Untyped JSON as decoded from the portal wire (JSON.parse's own return type).
type Wire = ReturnType<typeof JSON.parse>;

function need<T>(v: T | null | undefined, what: string): T {
	if (v == null) throw new Error(`missing ${what}`);
	return v;
}

type Fixture = Awaited<ReturnType<typeof guardedHostFixture>>;
type Host = Awaited<ReturnType<Fixture["open"]>>;
type Kv = Awaited<ReturnType<Host["appKv"]>>;
const fixtures: Fixture[] = [];

const fx = vi.hoisted(() => ({ request: vi.fn(), kvRead: vi.fn(), go: vi.fn(), role: "admin", account: "fixture", org: "org-1", person: "fixture-synthetic", context: {workspace:"fixture-workspace"}, device: {} as { kv?: Kv }, kv: new Map<string, unknown>() }));
vi.mock("./session", () => ({ useSession: () => ({ account: fx.account, org: { id: fx.org }, role: fx.role, me: { user: { id: fx.person } }, isOperator: false, go: fx.go }) }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: { context:fx.context, portal: { request: fx.request }, kv: {
  get: async (key: string, workspace: string) => { await fx.kvRead(key, workspace); return fx.device.kv ? fx.device.kv.get(key, workspace) : fx.kv.get(workspace + key); },
  compareExchange: async (key: string, before: unknown, after: unknown, workspace: string) => {
    if (fx.device.kv) return fx.device.kv.compareExchange(key, before, after, workspace);
    const address = workspace + key;
    if (JSON.stringify(fx.kv.get(address)) !== JSON.stringify(before)) return false;
    if (after === undefined) fx.kv.delete(address); else fx.kv.set(address, structuredClone(after));
    return true;
  },
} } }));

const root = document.createElement("div");
let revision: number, budget: number, calls: number, supported: boolean, loseConfirmation: boolean;
const route = "/orgs/org-1/gateway";
let budgetCapacity: GatewayUsage["budgetCapacity"];
let providers: GatewayProvider[];
beforeEach(() => {
  fx.account = "fixture";
  fx.org = "org-1";
  fx.person = "fixture-synthetic"; fx.kv.clear(); fx.kvRead.mockReset();
  setAccount(fx.account);
  fx.role = "admin";
  fx.go.mockReset();
  revision = 1; budget = 2_000_000; calls = 0; supported = true; loseConfirmation = false; budgetCapacity = undefined; providers = [];
  fx.request.mockReset().mockImplementation(async (_account: string, method: string, path: string, body?: { workspaceBudgetsMicros: Record<string, number>; expectedUpdatedAt?: number | null }) => {
    if (path === route && (method === "GET" || method === "PUT")) {
      if (method === "PUT" && body) {
        if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== revision) {
          throw { code: "conflict", status: 409, detail: { reason: "gateway_changed" }, message: "Settings changed" };
        }
        budget = body.workspaceBudgetsMicros["ws-1"] ?? 0; revision++;
        if (loseConfirmation) { loseConfirmation = false; throw { code: "network_error", status: 0, message: "Connection reset" }; }
      }
      return {
        ...(supported ? { supportsConditionalSave: true } : {}),
        gateway: { enabled: false, updatedAt: revision, workspaceBudgetsMicros: { "ws-1": budget }, providers },
        usage: { requests: calls, budgetCapacity },
        canManage: fx.role === "admin",
      };
    }
    if (path === "/orgs/org-1/workspaces") return { workspaces: [{ id: "ws-1", name: "Design" }] };
    if (path.includes("/gateway/requests")) return { requests: [], canSeeEveryone: false };
    throw { status: 404, code: "not_found", message: "No fixture route" };
  });
});
afterEach(async () => {
  render(null, root); setAccount("");
  fx.device.kv = undefined; fx.context.workspace = "fixture-workspace";
  await Promise.all(fixtures.splice(0).map(fixture => fixture.close()));
});

async function mount() {
  await act(async () => { render(h(Gateway, {}), root); });
  await vi.waitFor(() => expect(read().value).toBe("2"));
}
function read() {
  const input = root.querySelector<HTMLInputElement>('input[aria-label="Monthly budget for Design, in dollars"]');
  if (!input) throw new Error("No workspace budget field");
  return input;
}
const type = (value: string) => act(async () => {
  const input = read();
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const save = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Save changes");
const refresh = () => act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });

it("saves changes to the exact provider rows after rapid removals and edits", async () => {
  providers = [
    { id: "a", kind: "anthropic", keySet: true, baseUrl: null },
    { id: "b", kind: "openai", keySet: true, baseUrl: null },
    { id: "c", kind: "google", keySet: true, baseUrl: null },
  ];
  await mount();
  const first = need(root.querySelector<HTMLButtonElement>('button[aria-label^="Remove provider 1"]'), "first provider");
  const second = need(root.querySelector<HTMLButtonElement>('button[aria-label^="Remove provider 2"]'), "second provider");
  const edit = need(root.querySelectorAll<HTMLInputElement>('input[placeholder="https://"]')[2], "third provider URL");
  await act(() => {
    first.click();
    second.click();
    edit.value = "https://fixture.example";
    edit.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const save = need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save changes"), "save");
  await act(() => { save.click(); });
  const writes = fx.request.mock.calls.filter(([, method, path]) => method === "PUT" && path === route);
  expect(writes).toHaveLength(1);
  expect(writes[0]?.[3]).toMatchObject({ expectedUpdatedAt: 1, providers: [{ id: "c", kind: "google", baseUrl: "https://fixture.example" }] });
});

it("a usage-only refresh updates the totals without losing a typed budget", async () => {
  await mount();
  await type("12.34");
  expect(save()?.disabled).toBe(false);
  calls = 17;
  await refresh();
  await vi.waitFor(() => expect(root.textContent).toContain("17 requests"));
  expect(read().value).toBe("12.34");
  await act(async () => { save()?.click(); });
  await vi.waitFor(() => expect(fx.request).toHaveBeenCalledWith("fixture", "PUT", route, expect.objectContaining({
    workspaceBudgetsMicros: { "ws-1": 12_340_000 },
    providers: [], expectedUpdatedAt: 1,
  })));
  await vi.waitFor(() => expect(save()?.disabled).toBe(true));
});

it("reopens an unreadable saved Gateway correction check without recording it again", async () => {
  const request = normGatewayRequest({ id: "correction-fixture", workspaceId: "ws-1", reason: "usage_attested_correction" });
  const address = `${fx.context.workspace}gateway-estimate-correction:${createHash("sha256")
    .update(JSON.stringify([fx.account, fx.person, fx.org, fx.context.workspace, request.id])).digest("hex")}`;
  const saved = { witness: "a".repeat(64) };
  fx.kv.set(address, saved);
  fx.kvRead.mockRejectedValueOnce(new Error("Temporary local read failure"));
  await act(() => render(h(GatewayEstimateReview, { account: fx.account, person: fx.person, org: fx.org, request,
    close: () => {}, onRefresh: () => {} }), root));
  await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t read the saved correction check."));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  expect(button("Check that the correction was saved")?.disabled).toBe(true);
  const retry = need(button("Retry saved correction check"), "Retry correction");
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("A correction check is saved."));
  expect(button("Check that the correction was saved")?.disabled).toBe(false);
  expect(fx.kvRead).toHaveBeenCalledTimes(2);
  expect(fx.kv.get(address)).toEqual(saved);
  expect(fx.request).not.toHaveBeenCalled();
});

it("requires fresh Gateway estimate confirmation after editing a reviewed amount", async () => {
  const settledAt = Date.UTC(2026, 0, 1), requestId = "estimate-fixture";
  const before = { costMicros: 10000, inputTokens: 10, outputTokens: 20 };
  const review = { requestId, workspaceId: "ws-1", usageStatus: "booked_estimate", settledAt, billingDay: "2026-01-01",
    billingMonth: "2026-01", providerReference: "req_fixture_usage", supportsEstimateCorrection: true, ...before };
  const request = normGatewayRequest({ id: requestId, workspaceId: review.workspaceId, updatedAt: settledAt, ...before });
  fx.request.mockImplementation(async (_account, method, path, body) => {
    if (path.endsWith("/estimate-review") && method === "GET") return review;
    if (path.endsWith("/estimate-correction") && method === "POST") {
      return { receipt: { ...review, ...body, before, recordedBy: fx.person, recordedAt: settledAt } };
    }
    throw new Error("Unexpected correction fixture request");
  });
  await act(() => render(h(GatewayEstimateReview, { account: fx.account, person: fx.person, org: fx.org, request,
    close: () => {}, onRefresh: () => {} }), root));
  const button = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Record correction");
  await vi.waitFor(() => expect(button()?.disabled).toBe(true));
  const input = (label: string) => need([...root.querySelectorAll<HTMLInputElement>("input")].find(el =>
    el.getAttribute("aria-label") === label || el.closest("label")?.textContent?.trim() === label), label);
  const type = (label: string, value: string) => {
    const el = input(label); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const confirm = () => {
    const box = input("Confirm exact correction"); box.checked = true; box.dispatchEvent(new Event("change", { bubbles: true }));
  };
  await act(() => type("Correction provider case", "case_fixture"));
  await act(() => type("Actual cost (USD)", "0.025"));
  await act(() => type("Actual input tokens", "123"));
  await act(() => type("Actual output tokens", "0"));
  await act(() => confirm());
  await vi.waitFor(() => expect(button()?.disabled).toBe(false));
  const writes = () => fx.request.mock.calls.filter(([, method]) => method === "POST");
  await act(async () => { type("Actual cost (USD)", "0.04"); button()?.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(writes()).toHaveLength(0);
  expect(fx.kv.size).toBe(0);
  expect(button()?.disabled).toBe(true);
  await act(() => confirm());
  await act(() => button()?.click());
  await vi.waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0]?.[3]).toMatchObject({ after: { costMicros: 40000, inputTokens: 123, outputTokens: 0 } });
});

it("shows only confirmed capacity and preserves a budget draft while the reservation settles", async () => {
  await mount();
  expect(root.textContent).toContain("Only recorded Gateway spend is shown");
  expect(root.textContent).not.toContain("Joint reserved");
  await type("4");
  budgetCapacity = { organization: { bookedMicros: 400_000, pendingMicros: 150_000, unconfirmedMicros: 25_000, jointReservedMicros: 600_000, jointSettledMicros: 0,
    committedMicros: 1_150_000, limitMicros: 2_000_000, availableMicros: 850_000, limitedByOrganization: false },
    workspaces: [{ workspaceId: "ws-1", capacity: { bookedMicros: 100_000, pendingMicros: 30_000, jointReservedMicros: 600_000, jointSettledMicros: 0,
      committedMicros: 730_000, limitMicros: 2_000_000, availableMicros: 850_000, limitedByOrganization: true } }] };
  const reload = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Refresh capacity");
  await act(async () => reload()?.click());
  await vi.waitFor(() => expect(root.textContent).toContain("$0.85 available (organization limit)"));
  expect(root.textContent).toContain("Gateway spend $0.40");
  expect(root.textContent).toContain("Gateway estimates still pending $0.125");
  expect(root.textContent).toContain("Held for unconfirmed usage $0.025");
  expect(root.textContent).toContain("The booked estimate breakdown isn’t available.");
  expect(root.textContent).toContain("Joint reserved $0.60");
  expect(read().value).toBe("4");
  budgetCapacity.organization = { ...budgetCapacity.organization, bookedEstimatedMicros: 50_000, jointReservedMicros: 0, jointSettledMicros: 200_000,
    committedMicros: 750_000, availableMicros: 1_250_000 };
  await act(async () => reload()?.click());
  await vi.waitFor(() => expect(root.textContent).toContain("$1.25 available"));
  expect(root.textContent).toContain("Joint settled $0.20");
  expect(root.textContent).toContain("$0.05 estimated and already counted");
  expect(root.textContent).not.toContain("The booked estimate breakdown isn’t available.");
  expect(read().value).toBe("4");
  expect(fx.request.mock.calls.every(c => c[1] === "GET")).toBe(true);
});

it("reviews only the selected Gateway hold, with no provider reference visible after role loss", async () => {
  const original = need(fx.request.getMockImplementation(), "fx.request.getMockImplementation()");
  const list = "/orgs/org-1/gateway/requests";
  const calls: string[] = [];
  const hold = (id: string) => ({id, reason:"usage_unconfirmed", state:"waiting", workspaceId:"ws-1", heldMicros:50_000});
  let release!: (value: unknown) => void;
  const delayed = new Promise(resolve => { release = resolve; });
  fx.request.mockImplementation(async (account, method, path, body) => {
    if (path.startsWith(`${list}/`)) {
      expect(account).toBe("fixture"); expect(method).toBe("GET");
      calls.push(path);
      if (path.includes("/gwr_one/")) return delayed;
      return { requestId:"gwr_two", workspaceId:"ws-1", heldMicros:50_000, usageStatus:"unconfirmed", providerReference:"req_fixture_second" };
    }
    if (path === list) return { requests: [hold("gwr_one"),hold("gwr_two")], canSeeEveryone: fx.role === "admin" };
    return original(account, method, path, body);
  });
  await mount();
  const choices = () => [...root.querySelectorAll("button")].filter(b => b.textContent?.trim() === "Review usage hold");
  await vi.waitFor(() => expect(choices()).toHaveLength(2));
  await act(async () => choices()[0].click());
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  await act(async () => choices()[1].click());
  await vi.waitFor(() => expect(root.textContent).toContain("req_fixture_second"));
  await act(async () => release({ requestId:"gwr_one", workspaceId:"ws-1", heldMicros:50_000, usageStatus:"unconfirmed", providerReference:"req_delayed_first" }));
  expect(root.textContent).not.toContain("req_delayed_first");
  expect(root.textContent).toContain("req_fixture_second");
  expect(root.textContent).not.toContain("Release this hold"); // older review endpoint did not advertise the action
  fx.role = "member";
  await act(async () => { render(h(Gateway, {}), root); });
  await vi.waitFor(() => expect(choices()).toHaveLength(0));
  expect(root.textContent).not.toContain("req_fixture_second");
  expect(calls).toEqual([`${list}/gwr_one/usage-review`,`${list}/gwr_two/usage-review`]);
  expect(fx.request.mock.calls.every(call => call[1] === "GET")).toBe(true);
});

const savedWrites = () => fx.request.mock.calls.filter(c => c[1] === "PUT");
const compare = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Compare with current settings");
const budgetReview = () => root.querySelector('table[aria-label="Gateway budget comparison"]');
const loadCurrent = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Discard draft and load current settings");

it("preserves a draft when a fresh saved budget arrives and requires explicit review", async () => {
  await mount();
  await type("12.34");
  revision++; budget = 3_500_000;
  await refresh();
  await vi.waitFor(() => expect(save()?.disabled).toBe(true));
  expect(read().value).toBe("12.34");
  expect(root.textContent).toContain("Your draft was kept");
  expect(savedWrites()).toHaveLength(0);
  await act(async () => { loadCurrent()?.click(); });
  await vi.waitFor(() => expect(read().value).toBe("3.5"));
  expect(savedWrites()).toHaveLength(0);
  await type("4");
  await act(async () => { save()?.click(); });
  await vi.waitFor(() => expect(savedWrites()).toHaveLength(1));
  expect(savedWrites()[0]?.[3]).toMatchObject({ expectedUpdatedAt: 2, workspaceBudgetsMicros: { "ws-1": 4_000_000 } });
});

it("shows the server's stale-save refusal without resending or dropping the draft", async () => {
  await mount(); await type("12.34");
  revision++; budget = 3_500_000; // no event has reached this browser yet
  await act(async () => { save()?.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Your draft was kept"));
  expect(read().value).toBe("12.34");
  expect(save()?.disabled).toBe(true);
  expect(savedWrites()).toHaveLength(1);
  expect(savedWrites()[0]?.[3]).toMatchObject({ expectedUpdatedAt: 1 });
  expect(budget).toBe(3_500_000);
});

it("checks current settings without resending when the first save succeeded but its answer was lost", async () => {
  await mount(); await type("12.34");
  loseConfirmation = true;
  await act(async () => { save()?.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm the save"));
  expect(save()?.disabled).toBe(true);
  expect(read().value).toBe("12.34");
  expect(savedWrites()).toHaveLength(1);
  await act(async () => { loadCurrent()?.click(); });
  await vi.waitFor(() => expect(root.textContent).not.toContain("Portal did not confirm the save"));
  expect(read().value).toBe("12.34");
  expect(savedWrites()).toHaveLength(1);
});

it("compares the reviewed, current and draft budgets without writing, then expires the comparison", async () => {
  await mount(); await type("12.34");
  revision++; budget = 3_500_000;
  await refresh();
  await vi.waitFor(() => expect(root.textContent).toContain("Your draft was kept"));
  expect(compare()).toBeTruthy();
  await act(async () => { compare()?.click(); });
  await vi.waitFor(() => expect(budgetReview()).toBeTruthy());
  expect([...need(budgetReview(), "budgetReview()").querySelectorAll("tbody tr:first-child > *")].map(c => c.textContent)).toEqual([
    "Design monthly budget", "$2.00", "$3.50", "$12.34",
  ]);
  expect(read().value).toBe("12.34");
  expect(save()?.disabled).toBe(true);
  expect(savedWrites()).toHaveLength(0);

  revision++; budget = 4_000_000;
  await refresh();
  await vi.waitFor(() => expect(budgetReview()).toBeNull());
  expect(root.textContent).toContain("The comparison is out of date");
  await act(async () => { compare()?.click(); });
  await vi.waitFor(() => expect(budgetReview()?.textContent).toContain("$4.00"));
  expect(savedWrites()).toHaveLength(0);
});

it("does not enable writes against an older Portal that cannot enforce reviewed saves", async () => {
  supported = false;
  await mount();
  expect(root.textContent).toContain("Update Portal to edit");
  expect(read().disabled).toBe(true);
  expect(save()).toBeUndefined();
  expect(savedWrites()).toHaveLength(0);
});

it("keeps a member's budget read-only", async () => {
  fx.role = "member";
  await mount();
  expect(read().disabled).toBe(true);
  expect(save()).toBeUndefined();
});

it("compares one exact Gateway run and its latest reported counts", async () => {
  const original = need(fx.request.getMockImplementation(), "Gateway mock");
  const path = "/orgs/org-1/gateway/reconcile";
  fx.request.mockImplementation(async (account, method, url, body) => {
    if (url === path) return { runId: body.runId, verdict: "match", explain: "Compared fixture run" };
    return original(account, method, url, body);
  });
  await mount();
  const field = (label: string) => need(root.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`), label);
  const change = (label: string, value: string) => {
    const input = field(label);
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const compare = () => need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Compare"), "Compare");
  await vi.waitFor(() => expect(field("Run id")).toBeTruthy());
  await act(() => { change("Run id", "old-run"); });
  const old = compare();
  await act(() => { change("Run id", ""); old.click(); });
  const reads = () => fx.request.mock.calls.filter(([, , url]) => url === path);
  expect(reads()).toHaveLength(0);
  await act(() => { change("Run id", "pre-filled"); });
  const next = compare();
  await act(() => {
    change("Run id", " exact-run ");
    change("Run reported inputTokens", "9.5");
    next.click();
  });
  expect(reads()).toHaveLength(0);
  expect(root.textContent).toContain("Enter whole numbers");
  await act(() => { change("Run reported inputTokens", "1"); });
  expect(next.disabled).toBe(false);
  await act(() => {
    change("Run reported inputTokens", "9007199254740992");
    next.click();
  });
  expect(reads()).toHaveLength(0);
  await act(() => { change("Run reported inputTokens", "2"); });
  expect(next.disabled).toBe(false);
  await act(() => {
    change("Run reported inputTokens", "35");
    change("Run reported outputTokens", "9");
    change("Run reported requests", "2");
    next.click();
    next.click();
  });
  expect(reads().map(([, method, , body]) => [method, body])).toEqual([["POST", {
    runId: "exact-run", inputTokens: 35, outputTokens: 9, requests: 2,
  }]]);
  await vi.waitFor(() => expect(root.textContent).toContain("Compared fixture run"));
});

it("does not show a delayed Gateway comparison beside a changed run draft", async () => {
  const original = need(fx.request.getMockImplementation(), "Gateway mock");
  const path = "/orgs/org-1/gateway/reconcile";
  const reply = (runId: string, explain: string) => ({ runId, verdict: "match", explain });
  let finish = () => {};
  const held = new Promise(resolve => { finish = () => resolve(reply("pending-run", "Old comparison receipt")); });
  fx.request.mockImplementation(async (account, method, url, body) => {
    if (url === path) return body.runId === "pending-run" ? held : reply(body.runId, "Current comparison receipt");
    return original(account, method, url, body);
  });
  await mount();
  const field = () => need(root.querySelector<HTMLInputElement>('input[aria-label="Run id"]'), "Run id");
  const change = (value: string) => act(() => {
    const input = field();
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const compare = () => need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Compare"), "Compare");
  await vi.waitFor(() => expect(field()).toBeTruthy());
  await change("pending-run");
  await act(() => { compare().click(); });
  await change("latest-run");
  await act(async () => {
    finish();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(root.textContent).not.toContain("Old comparison receipt");
  await act(() => { compare().click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Current comparison receipt"));
  expect(root.textContent).not.toContain("Old comparison receipt");
  await change("next-run");
  expect(root.textContent).not.toContain("Current comparison receipt");
  expect(fx.request.mock.calls.filter(([, , url]) => url === path).map(x => x[3]?.runId)).toEqual(["pending-run", "latest-run"]);
});

it("does not show a Gateway save from the previous organization", async () => {
  const original = need(fx.request.getMockImplementation(), "Gateway mock");
  let finish = () => {};
  const held = new Promise<void>(resolve => { finish = resolve; });
  fx.request.mockImplementation(async (account, method, path, body) => {
    if (method === "PUT" && path === route) await held;
    if (path === "/orgs/org-2/gateway" && method === "GET") {
      return { gateway: { enabled: false, updatedAt: 9, workspaceBudgetsMicros: { "ws-1": 8_000_000 } },
        usage: { requests: 0 }, canManage: true, supportsConditionalSave: true };
    }
    return original(account, method, path.replace("/orgs/org-2/", "/orgs/org-1/"), body);
  });
  const show = () => act(async () => { render(h("div", {}, h(Gateway, {}), h("div", { id: "gateway-fixture-toast" }, h(ToastHost, {}))), root); });
  const notice = () => root.querySelector('#gateway-fixture-toast')?.textContent ?? "";
  await show();
  await vi.waitFor(() => expect(read().value).toBe("2"));
  await act(() => {
    for (const b of root.querySelectorAll("button")) if (b.textContent === "Dismiss") b.click();
  });
  expect(notice()).not.toContain("AI budgets saved");
  await type("3");
  await act(() => { need(save(), "Save changes").click(); });
  expect(fx.request.mock.calls.filter(([, method]) => method === "PUT")).toHaveLength(1);
  fx.org = "org-2";
  await show();
  await vi.waitFor(() => expect(read().value).toBe("8"));
  await act(async () => {
    finish();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(budget).toBe(3_000_000);
  expect(notice()).not.toContain("AI budgets saved");
  expect(read().value).toBe("8");
});

it("does not carry a budget draft into a different Portal account", async () => {
  await mount();
  await type("12.34");
  budget = 4_500_000;
  fx.account = "other-fixture";
  setAccount(fx.account);
  await act(async () => { render(h(Gateway, {}), root); });
  await vi.waitFor(() => expect(read().value).toBe("4.5"));
  expect(save()?.disabled).toBe(true);
  expect(fx.request.mock.calls.filter((c) => c[1] === "PUT")).toHaveLength(0);
});

it.skipIf(!process.env.MINI_P96_GATEWAY)("keeps the second Portal admin's budget after a real stale editor save", async () => {
  const base = new URL(process.env.MINI_P96_GATEWAY ?? "");
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port) throw new Error("A disposable loopback Portal is required");
  const org = process.env.MINI_P96_ORG, workspace = process.env.MINI_P96_WORKSPACE;
  const first = process.env.MINI_P96_FIRST, second = process.env.MINI_P96_SECOND;
  if (!org || !workspace || !first || !second) throw new Error("Two synthetic administrators and a workspace are required");
  fx.org = org;
  const remote = (token: string, method: string, path: string, body?: unknown) => new Promise<Wire>((resolve, reject) => {
    if (!path.startsWith(`/orgs/${org}/`)) throw new Error("Unexpected test route");
    const request = httpRequest(`${base.origin}/portal/v1${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    }, response => {
      let data = "";
      response.setEncoding("utf8");
      response.on("data", chunk => { data += chunk; });
      response.on("end", () => {
        try {
          const value = JSON.parse(data);
          const status = response.statusCode ?? 500;
          if (status < 400) resolve(value); else reject({ ...value.error, status });
        } catch (error) { reject(error); }
      });
    });
    request.setTimeout(4000, () => request.destroy(new Error("Fixture timed out")));
    request.on("error", reject);
    request.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const path = `/orgs/${org}/gateway`;
  fx.request.mockImplementation((_account, method, route, body) => remote(first, method, route, body));
  const previous = await remote(second, "GET", path);
  expect(previous.supportsConditionalSave).toBe(true);
  await mount();
  await type("12.34");
  const saved = await remote(second, "PUT", path, {
    expectedUpdatedAt: previous.gateway.updatedAt, workspaceBudgetsMicros: { [workspace]: 3_500_000 },
  });
  await act(async () => { save()?.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Your draft was kept"));
  expect(read().value).toBe("12.34");
  expect(save()?.disabled).toBe(true);
  expect(savedWrites()).toHaveLength(1);
  expect((await remote(second, "GET", path)).gateway).toEqual(saved.gateway);
  await act(async () => { compare()?.click(); });
  await vi.waitFor(() => expect(budgetReview()?.textContent).toContain("$3.50"));
  expect(budgetReview()?.textContent).toContain("$12.34");
  expect(read().value).toBe("12.34");
  expect(savedWrites()).toHaveLength(1);
  await act(async () => { loadCurrent()?.click(); });
  await vi.waitFor(() => expect(read().value).toBe("3.5"));
  expect(savedWrites()).toHaveLength(1);
});

const findReviews = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Find shared rehearsal reviews");

it("opens the existing workspace route without transmitting rehearsal or Gateway data", async () => {
  await mount();
  const callsBefore = fx.request.mock.calls.length;
  expect(findReviews()?.disabled).toBe(false);
  await act(async () => { findReviews()?.click(); });
  expect(fx.go).toHaveBeenCalledExactlyOnceWith("workspaces");
  expect(fx.request.mock.calls).toHaveLength(callsBefore);
});

it("checks the latest Gateway budget before navigation or Save in the same repaint", async () => {
  await mount();
  const setBudget = (value: string) => {
    const input = read();
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(async () => { setBudget("12"); findReviews()?.click(); });
  expect(fx.go).not.toHaveBeenCalled();
  expect(savedWrites()).toHaveLength(0);
  await act(async () => { setBudget("not a budget"); save()?.click(); });
  expect(savedWrites()).toHaveLength(0);
  expect(root.textContent).toContain("Fix the highlighted fields");
  await type("13");
  await act(async () => { setBudget("14.25"); save()?.click(); });
  await vi.waitFor(() => expect(fx.request).toHaveBeenCalledWith("fixture", "PUT", route,
    expect.objectContaining({ workspaceBudgetsMicros: { "ws-1": 14_250_000 }, expectedUpdatedAt: 1 })));
  expect(savedWrites()).toHaveLength(1);
});

it("does not leave Gateway with an unsaved budget draft or after the account has changed", async () => {
  await mount();
  await type("12.34");
  expect(findReviews()?.disabled).toBe(true);
  expect(root.textContent).toContain("Finish editing Gateway settings before leaving");
  await act(async () => { findReviews()?.click(); });
  expect(read().value).toBe("12.34");
  expect(fx.go).not.toHaveBeenCalled();
  await type("2");
  expect(findReviews()?.disabled).toBe(false);
  setAccount("different-account");
  await act(async () => { findReviews()?.click(); });
  expect(fx.go).not.toHaveBeenCalled();
  expect(savedWrites()).toHaveLength(0);
});

it.skipIf(!process.env.MINI_P131_GATEWAY)(`recovers a lost committed Gateway ${process.env.MINI_P132_CORRECTION === "retry" ? "estimate retry" : process.env.MINI_P132_CORRECTION ? "estimate correction" : process.env.MINI_P131_CLOSURE === "retry" ? "closure retry" : process.env.MINI_P131_CLOSURE ? "closure receipt" : process.env.MINI_P131_BOOKING ? "booking" : "release"} from the exact Portal receipt`, async () => {
  const correctionRetry = process.env.MINI_P132_CORRECTION === "retry";
  const correction = process.env.MINI_P132_CORRECTION === "1" || correctionRetry;
  const closureRetry = process.env.MINI_P131_CLOSURE === "retry";
  const closure = process.env.MINI_P131_CLOSURE === "1" || closureRetry;
  const booking = process.env.MINI_P131_BOOKING === "1";
  const kind = correction ? "correction" : booking ? "booking" : "release";
  const journalShape = { ...(booking ? {kind:"booking"} : {}), witness:expect.stringMatching(/^[a-f0-9]{64}$/),
    ...(correction ? {} : {binding:{ revision:expect.any(Number), hash:expect.stringMatching(/^[a-f0-9]{64}$/) }}) };
  const closingShape = { ...journalShape, binding:{ ...journalShape.binding, closing:true } };
  let legacy = booking || correction;
  const base = new URL(process.env.MINI_P131_GATEWAY ?? "");
  const { MINI_P131_ORG:org, MINI_P131_ADMIN:admin, MINI_P131_MEMBER:member,
    MINI_P131_REQUEST:id, MINI_P131_ACTOR:person, MINI_P131_WORKSPACE:team,
    MINI_P131_HOST:binary, MINI_P131_HOST_SHA256:hostHash, MINI_P131_APP_SHA256:appHash } = process.env;
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port || !org || !admin || !member || !id || !person) {
    throw new Error("Expected a disposable loopback Portal and fixture accounts.");
  }
  fx.org = org; fx.person = person;
  const route = `/orgs/${org}/gateway/requests/${id}/${correction ? "estimate-correction" : `usage-${kind}`}`;
  const writes: unknown[] = [], checks: string[] = [];
  let wrongCase = true, wrongReview = false;
  const closureWrites: string[] = [], closureChecks: string[] = [];
  type Actor = "admin" | "member";
  type Profile = { fixture: Fixture; host: Host; account: string; workspace: string; person: string };
  const profiles: Partial<Record<Actor, Profile>> = {};
  const appId = "dev.mini.portal";
  const verify = async (host: Host) => expect(await host.shell("GET", `/apps/${appId}`))
    .toMatchObject({ id: appId, firstParty: true, enabled: true, sha256: appHash });
  const connect = async (email: string): Promise<Profile> => {
    const fixture = await guardedHostFixture(need(binary, "binary"), appId, (code, message, status, detail) => new PortalError(code, message, status, detail));
    fixtures.push(fixture);
    const host = await fixture.open();
    const { id: account } = await host.shell("POST", "/accounts", { portalUrl: base.origin, email, password: "correct horse" });
    const workspace = `${account}/${team}`;
    await host.shell("PUT", "/contexts/active", { account, org, workspace });
    const app = await host.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: appId }, trustFirstParty: true });
    if (app.status === "review") await host.shell("POST", "/apps/install/confirm", { reviewId: app.review.id,
      grants: app.review.capabilities.filter((cap: { id: string; autoGranted: boolean }) =>
        !cap.autoGranted && ["storage.kv", "portal.api"].includes(cap.id)).map((cap: {id: string}) => cap.id) });
    await verify(host);
    const me = await host.appRequest<{user:{id:string}}>("GET", `/portal/${account}/me`);
    return { fixture, host, account, workspace, person:me.user.id };
  };
  if (binary) {
    if (!team || !/^[a-f0-9]{64}$/.test(appHash ?? "") || createHash("sha256").update(readFileSync(binary)).digest("hex") !== hostHash) {
      throw new Error("Expected a digest-pinned disposable Mini and Portal package.");
    }
    profiles.admin = await connect("admin@acme.test");
    profiles.member = await connect("priya@acme.test");
    expect(profiles.admin.person).toBe(person);
    expect(profiles.member.person).not.toBe(person);
  }
  const journal = profiles.admin ? (correction ? "gateway-estimate-correction:" : "gateway-hold-release:") +
    createHash("sha256").update(JSON.stringify([profiles.admin.account, person, org, profiles.admin.workspace, id])).digest("hex") : undefined;
  const saved = async (actor: Actor = "admin") => {
    const profile = profiles[actor];
    return profile && journal ? (await profile.host.appKv()).get(journal, profile.workspace) : [...fx.kv.values()][0];
  };
  const view = async (actor: Actor) => {
    await act(async () => render(null, root));
    const profile = profiles[actor];
    fx.account = profile?.account ?? (actor === "admin" ? "fixture" : "fixture-member");
    fx.role = actor; fx.person = profile?.person ?? (actor === "admin" ? person : "synthetic-member");
    fx.context.workspace = profile?.workspace ?? "fixture-workspace";
    fx.device.kv = await profile?.host.appKv();
    setAccount(fx.account);
    await act(async () => render(h(Gateway, {}), root));
  };
  const loopback = (who: string, method: string, path: string, body: unknown) => new Promise<Wire>((resolve, reject) => {
    const req = httpRequest(`${base.origin}/portal/v1${path}`, {
      method, headers: { Authorization: `Bearer ${who === "fixture-member" ? member : admin}`, "Content-Type": "application/json" },
    }, response => {
      let data = ""; response.setEncoding("utf8"); response.on("data", c => { data += c; });
      response.on("end", () => {
        try {
          const value = JSON.parse(data), status = response.statusCode ?? 500;
          if (status >= 400) return reject({ ...value.error, status });
          resolve(value);
        } catch (error) { reject(error); }
      });
    });
    req.setTimeout(4000, () => req.destroy(new Error("Loopback fixture timed out")));
    req.on("error", reject); req.end(body === undefined ? undefined : JSON.stringify(body));
  });
  fx.request.mockImplementation(async (account, method, path, body) => {
    if (!path.startsWith(`/orgs/${org}/`)) throw new Error("Unexpected Portal scope");
    if (path === route && method === "POST") {
      const witness = await saved();
      expect(witness).toEqual(journalShape);
      expect(JSON.stringify(witness)).not.toContain("case_rendered_proof");
      expect(JSON.stringify(witness)).not.toContain("req_fixture_release_ui");
      writes.push(body);
      if (closure || (correctionRetry && writes.length === 1)) throw { code:"network_error", message:"Fixture never delivered original submission." };
    }
    if (path === route && method === "GET") checks.push(path);
    const closing = path.includes("/usage-review-closures/");
    if (closing && method === "POST") {
      expect(await saved()).toEqual(closingShape);
      closureWrites.push(path);
      if (closureRetry && closureWrites.length === 1) throw {code:"network_error", message:"Fixture never delivered closure."};
    }
    if (closing && method === "GET") closureChecks.push(path);
    const profile = Object.values(profiles).find(profile => profile?.account === account);
    const value: Wire = profile ? await profile.host.appRequest(method,`/portal/${account}${path}`,body) : await loopback(account,method,path,body);
    if (closing && method === "POST" && !closureRetry) throw { code:"network_error", message:"Fixture lost committed closure reply." };
    if (closing && method === "GET" && wrongCase) value.receipt.heldMicros++;
    if (path === route && method === "POST" && !correctionRetry) throw { code:"network_error", message:"Fixture lost committed reply." };
    if (path === route && method === "GET" && wrongCase) {
      if (correction) value.receipt.after.outputTokens = 7;
      else if (booking) value.receipt.outputTokens = 7;
      else value.receipt.evidenceReference = "case_wrong_receipt";
    }
    if (legacy && path.endsWith("/usage-review")) delete value.supportsPositiveUsageBooking;
    if (legacy && path.endsWith("/estimate-review")) delete value.supportsEstimateCorrection;
    if (wrongReview && path.endsWith("/usage-review")) value.providerReference = "req_fixture_mismatched";
    return value;
  });
  const button = (label: string) => [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
  const click = async (label: string) => {
    await vi.waitFor(() => expect(button(label)?.disabled, label).toBe(false));
    await act(async () => need(button(label), "button(label)").click());
  };
  const enter = async (label: string, value: string) => {
    const input = [...root.querySelectorAll<HTMLInputElement>("input")].find(el =>
      el.getAttribute("aria-label") === label || el.closest("label")?.textContent?.trim() === label);
    if (!input) throw new Error(`missing input ${label}`);
    await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles:true })); });
  };
  if (correction) {
    await view("admin");
    await click("Review booked estimate");
    await vi.waitFor(() => expect(root.textContent).toContain("Booked estimate:"));
    expect(button("Record correction")).toBeUndefined();
    legacy = false;
    await view("admin");
    await click("Review booked estimate");
    await vi.waitFor(() => expect(button("Record correction")?.disabled).toBe(true));
    const confirm = async () => {
      const box = need(root.querySelector<HTMLInputElement>('[aria-label="Confirm exact correction"]'), "root.querySelector<HTMLInputElement>('[aria-label=");
      await act(async () => { box.checked = true; box.dispatchEvent(new Event("change",{bubbles:true})); });
    };
    await enter("Correction provider case","case_rendered_proof");
    await enter("Actual cost (USD)","0.025001");
    await enter("Actual input tokens","123");
    await confirm();
    expect(button("Record correction")?.disabled).toBe(true);
    await enter("Actual output tokens","0");
    expect(button("Record correction")?.disabled).toBe(true);
    await confirm();
    await click("Record correction");
    await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t verify the correction."));
    expect(writes).toEqual([expect.objectContaining({ providerReference:"req_fixture_release_ui", evidenceReference:"case_rendered_proof",
      confirmedUsageAndCost:true, after:{costMicros:25_001,inputTokens:123,outputTokens:0} })]);
    expect(checks).toEqual([]);
    await view("member");
    await vi.waitFor(() => expect(root.textContent).toContain(correctionRetry ? "cost was estimated" : "An administrator corrected the booked estimate"));
    expect(button("Review recorded correction")).toBeUndefined();
    expect(button("Review booked estimate")).toBeUndefined();
    expect(root.textContent).not.toContain("req_fixture_release_ui");
    if (profiles.admin) {
      expect(await saved("member")).toBeUndefined();
      const profile = profiles.admin;
      const oldPid = profile.host.pid;
      profile.host = await profile.fixture.restart();
      expect(profile.host.pid).not.toBe(oldPid);
      expect((await profile.host.shell("GET", "/contexts")).active)
        .toMatchObject({ account:profile.account, org, workspace:profile.workspace });
      await verify(profile.host);
      expect(await saved()).toEqual(journalShape);
    }
    await view("admin");
    await click(correctionRetry ? "Review booked estimate" : "Review recorded correction");
    await vi.waitFor(() => expect(root.textContent).toContain("A correction check is saved"));
    expect(checks).toEqual([]);
    expect(button("Send the same correction again")).toBeUndefined();
    await click("Check that the correction was saved");
    if (correctionRetry) {
      await vi.waitFor(() => expect(root.textContent).toContain("No correction receipt was found."));
      await vi.waitFor(() => expect(button("Send the same correction again")?.disabled).toBe(true));
      expect(writes).toHaveLength(1);
      await enter("Correction provider case","case_different_proof");
      await enter("Actual cost (USD)","0.025001");
      await enter("Actual input tokens","123");
      await enter("Actual output tokens","0");
      await confirm();
      await click("Send the same correction again");
      await vi.waitFor(() => expect(root.textContent).toContain("These details do not match the saved correction."));
      expect(writes).toHaveLength(1);
      expect(await saved()).toEqual(journalShape);
      await enter("Correction provider case","case_rendered_proof");
      await confirm();
      await click("Send the same correction again");
    } else {
      await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t verify the correction."));
      expect(await saved()).toEqual(journalShape);
      wrongCase = false;
      await click("Check that the correction was saved");
    }
    await vi.waitFor(() => expect(root.textContent).toContain(`Recorded correction for ${id}`));
    expect(root.textContent).toContain("$0.025001");
    expect(checks).toEqual(correctionRetry ? [route] : [route,route]);
    expect(await saved()).toBeUndefined();
    expect(writes).toEqual(correctionRetry ? [writes[0],writes[0]] : [writes[0]]);
    return;
  }
  const attest = async () => {
    const box = need(root.querySelector<HTMLInputElement>(`[aria-label="Provider evidence confirms ${booking ? "cost and usage" : "no charge"}"]`), "root.querySelector<HTMLInputElement>(`[aria-label=");
    await act(async () => { box.checked = true; box.dispatchEvent(new Event("change", { bubbles:true })); });
  };
  await view("admin");
  await click("Review usage hold");
  await vi.waitFor(() => expect(button("Release this hold")?.disabled).toBe(true));
  if (booking) {
    expect(root.querySelector('[aria-label="Evidence outcome"]')).toBeNull();
    legacy = false;
    await view("admin");
    await click("Review usage hold");
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Evidence outcome"]')).not.toBeNull());
    const select = need(root.querySelector<HTMLSelectElement>('[aria-label="Evidence outcome"]'), "root.querySelector<HTMLSelectElement>('[aria-label");
    await act(async () => { select.value = "booking"; select.dispatchEvent(new Event("change", {bubbles:true})); });
  }
  const submit = booking ? "Record confirmed charge" : "Release this hold";
  await enter("Provider case reference", "case_rendered_proof");
  expect(button(submit)?.disabled).toBe(true);
  if (booking) {
    await enter("Confirmed cost (USD)", "0.025001");
    await enter("Confirmed input tokens", "123");
    await attest();
    expect(button(submit)?.disabled).toBe(true); // Blank is not a confirmed zero.
    await enter("Confirmed output tokens", "0");
    expect(button(submit)?.disabled).toBe(true); // Edited evidence needs fresh confirmation.
    expect(root.textContent).toContain("This exceeds the original hold.");
  }
  await attest();
  await click(submit);
  await vi.waitFor(() => expect(root.textContent).toContain(`Mini couldn’t verify the ${kind}.`));
  expect(writes).toEqual([expect.objectContaining({ providerReference:"req_fixture_release_ui", evidenceReference:"case_rendered_proof",
    ...(booking ? {confirmedUsageAndCost:true, costMicros:25_001, inputTokens:123, outputTokens:0} : {confirmedNoCharge:true}) })]);
  expect(checks).toEqual([]);
  if (closure) {
    expect(button("Close this review and keep the hold")).toBeUndefined();
    await click(`Check that the ${kind} was saved`);
    await vi.waitFor(() => expect(button("Close this review and keep the hold")?.disabled).toBe(false));
    expect(await saved()).toEqual(journalShape);
    expect(closureWrites).toEqual([]);
    await click("Close this review and keep the hold");
    await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t verify that the review closed."));
    expect(await saved()).toEqual(closingShape);
    expect(closureChecks).toEqual([]);
    await view("member");
    await vi.waitFor(() => expect(root.textContent).toContain("usage is unconfirmed"));
    expect(button("Review usage hold")).toBeUndefined();
    if (binary) expect(await saved("member")).toBeUndefined();
    if (profiles.admin) {
      const profile = profiles.admin;
      const oldPid = profile.host.pid;
      profile.host = await profile.fixture.restart();
      expect(profile.host.pid).not.toBe(oldPid);
      expect((await profile.host.shell("GET", "/contexts")).active)
        .toMatchObject({ account:profile.account, org, workspace:profile.workspace });
      await verify(profile.host);
      expect(await saved()).toEqual(closingShape);
    }
    await view("admin");
    await click("Review usage hold");
    await vi.waitFor(() => expect(button("Check review closure")?.disabled).toBe(false));
    expect(closureChecks).toEqual([]);
    expect(button("Send the same closure again")).toBeUndefined();
    await click("Check review closure");
    if (closureRetry) {
      await vi.waitFor(() => expect(root.textContent).toContain("No review closure was recorded yet."));
      expect(closureWrites).toHaveLength(1);
      expect(await saved()).toEqual(closingShape);
      wrongReview = true;
      await click("Send the same closure again");
      await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t verify that the review closed."));
      expect(closureWrites).toHaveLength(1);
      expect(button("Send the same closure again")).toBeUndefined();
      wrongReview = false;
      await click("Check review closure");
      await click("Send the same closure again");
    } else {
      await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t verify that the review closed."));
      expect(await saved()).toEqual(closingShape);
      expect(button("Send the same closure again")).toBeUndefined();
      wrongCase = false;
      await click("Check review closure");
      expect(closureWrites).toHaveLength(1);
    }
    await vi.waitFor(() => expect(root.textContent).toContain(`Review closed for ${id}. The hold remains.`));
    expect(closureChecks).toEqual([closureWrites[0],closureWrites[0]]);
    expect(closureWrites).toEqual(closureRetry ? [closureWrites[0],closureWrites[0]] : [closureWrites[0]]);
    expect(await saved()).toBeUndefined();
    expect(writes).toHaveLength(1);
    await click("Close usage review");
    await click("Review usage hold");
    await vi.waitFor(() => expect(button("Release this hold")?.disabled).toBe(true));
    expect(root.querySelector<HTMLInputElement>('[aria-label="Provider case reference"]')?.value).toBe("");
    expect(checks).toEqual([route]);
    expect(writes).toHaveLength(1);
    const profile = profiles.admin;
    const late = profile ? profile.host.appRequest("POST",`/portal/${profile.account}${route}`,writes[0])
      : loopback("fixture","POST",route,writes[0]);
    await expect(late).rejects.toMatchObject({status:409});
    return;
  }
  await view("member");
  if (binary) expect(await saved("member")).toBeUndefined();
  await vi.waitFor(() => expect(root.textContent).toContain(booking ? "An administrator recorded provider-confirmed usage" : "Hold released"));
  expect(button(`Review recorded ${kind}`)).toBeUndefined();
  expect(button(`Check that the ${kind} was saved`)).toBeUndefined();
  if (profiles.admin) {
    const profile = profiles.admin;
    const oldPid = profile.host.pid;
    profile.host = await profile.fixture.restart();
    expect(profile.host.pid).not.toBe(oldPid);
    expect((await profile.host.shell("GET", "/contexts")).active)
      .toMatchObject({ account:profile.account, org, workspace:profile.workspace });
    await verify(profile.host);
    expect(await saved()).toEqual(journalShape);
  }
  await view("admin");
  await click(`Review recorded ${kind}`);
  await vi.waitFor(() => expect(root.textContent).toContain(`A ${kind} check is saved`));
  expect(checks).toEqual([]);
  await click(`Check that the ${kind} was saved`);
  await vi.waitFor(() => expect(root.textContent).toContain(`Mini couldn’t verify the ${kind}.`));
  expect(await saved()).toEqual(journalShape);
  expect(root.textContent).not.toContain(`Recorded ${kind} for`);
  wrongCase = false;
  await click(`Check that the ${kind} was saved`);
  await vi.waitFor(() => expect(root.textContent).toContain(`Recorded ${kind} for ${id}`));
  if (booking) expect(root.textContent).toContain("$0.025001");
  expect(checks).toEqual([route,route]);
  expect(await saved()).toBeUndefined();
  expect(writes).toHaveLength(1);
}, 30_000);

it("does not present another run's Gateway usage as the requested comparison", async () => {
  const original = need(fx.request.getMockImplementation(), "Gateway mock");
  const path = "/orgs/org-1/gateway/reconcile";
  let comparisons = 0;
  fx.request.mockImplementation(async (account, method, url, body) => {
    if (url !== path) return original(account, method, url, body);
    if (++comparisons === 1) return { runId: "another-run", verdict: "match", explain: "Unrelated fixture comparison" };
    return { runId: body.runId, verdict: "match", explain: "Exact fixture comparison" };
  });
  await mount();
  const id = need(root.querySelector<HTMLInputElement>('input[aria-label="Run id"]'), "Run id");
  const compare = () => need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Compare"), "Compare");
  await act(() => { id.value = "requested-run"; id.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { compare().click(); });
  await vi.waitFor(() => expect(compare().disabled).toBe(false));
  expect(root.textContent).not.toContain("Unrelated fixture comparison");
  expect(root.textContent).toContain("Portal returned a comparison for a different run");
  await act(async () => { compare().click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Exact fixture comparison"));
  expect(fx.request.mock.calls.filter(([, , url]) => url === path).map(x => x[3]?.runId)).toEqual(["requested-run", "requested-run"]);
});
