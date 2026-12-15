// @vitest-environment happy-dom
import { request as httpRequest } from "node:http";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearPortalGetCache, setAccount } from "./portal";
import { Catalog } from "./sections/Catalog";

const fx = vi.hoisted(() => ({ request: vi.fn(), tab: "rollouts", older: false, org: "org-1", account: "fixture", contextListeners: new Set<() => void>(), workspace: undefined as string | undefined, kv: new Map<string, unknown>(), readKv: vi.fn<(key: string) => unknown>() }));
vi.mock("./session", () => ({ useSession: () => ({ account: fx.account, org: { id: fx.org }, role: "approver", isAdmin: false, nav: { params: { tab: fx.tab } } }) }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: { get context() { return { workspace: fx.workspace }; }, kv: {
  get: async (key: string) => fx.readKv(key),
  compareExchange: async (key: string, before: unknown, after: unknown) => {
    if (JSON.stringify(fx.kv.get(key)) !== JSON.stringify(before)) return false;
    if (after === undefined) fx.kv.delete(key); else fx.kv.set(key, after);
    return true;
  },
}, portal: { request: fx.request }, on: (_name: string, fn: () => void) => {
  fx.contextListeners.add(fn); return () => { fx.contextListeners.delete(fn); };
} } }));

const root = document.createElement("div");
const path = "/orgs/org-1/rollouts";
let refreshFailed: boolean;
let ready: boolean, stage: "pilot" | "paused" | "stopped", refuse: boolean;
beforeEach(() => {
  clearPortalGetCache();
  setAccount("fixture"); fx.account = "fixture";
  fx.workspace = undefined; fx.kv.clear(); fx.readKv.mockReset().mockImplementation(key => fx.kv.get(key));
  refreshFailed = false;
  fx.tab = "rollouts"; fx.older = false; fx.org = "org-1"; ready = false; stage = "pilot"; refuse = false;
  fx.request.mockReset().mockImplementation(async (_account: string, method: string, url: string) => {
    if (method === "POST" && /\/rollouts\/pilot-1\/(pause|resume)$/.test(url)) {
      if (refuse) { stage = "stopped"; throw { code: "conflict", status: 409, message: "Another approver stopped this rollout." }; }
      stage = url.endsWith("/pause") ? "paused" : "pilot";
      return { rollout: { id: "pilot-1", orgId: "org-1", subject: { kind: "app", id: "fixture.notes" }, toVersion: "2.0.0", stage } };
    }
    if (method !== "GET") throw new Error("Unexpected fixture mutation");
    if (url !== path) return { listings: [] };
    if (refreshFailed) throw { code: "unavailable", status: 503, message: "Portal is temporarily unavailable." };
    if (fx.older) throw { code: "not_found", status: 404, message: "Unknown route" };
    return { rollouts: [{
      id: "pilot-1", subject: { kind: "app", id: "fixture.notes" }, stage, fromVersion: "1.0.0", toVersion: "2.0.0",
      readyToPromote: ready, waitingOn: ready ? [] : ["design", "ops"],
      pilots: [
        { workspaceId: "design", name: "Design", check: { ok: ready, note: ready ? "Restored correctly" : "Workspace did not reopen", at: 1 } },
        { workspaceId: "ops", name: "Operations", check: ready ? { ok: true, note: null, at: 1 } : null },
      ],
    }] };
  });
});
afterEach(() => { render(null, root); setAccount(""); fx.contextListeners.clear(); });

async function mount() {
  await act(async () => { render(h(Catalog, {}), root); });
}

it("shows existing pilot checks and target version to a Catalog approver, and refreshes without promoting", async () => {
  await mount();
  await vi.waitFor(() => expect(root.textContent).toContain("fixture.notes"), { timeout: 500 });
  expect(root.textContent).toContain("1.0.0");
  expect(root.textContent).toContain("2.0.0");
  expect(root.textContent).toContain("Promotion blocked");
  expect(root.textContent).toContain("Check failed");
  expect(root.textContent).toContain("Workspace did not reopen");
  expect(root.textContent).toContain("Operations");
  expect(root.textContent).toContain("Waiting for check");
  ready = true;
  await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
  await vi.waitFor(() => expect(root.textContent).toContain("Ready for promotion"));
  expect(root.textContent).not.toContain("Promotion blocked");
  expect(fx.request).toHaveBeenCalledWith("fixture", "GET", path, undefined);
  expect(fx.request.mock.calls.every((c) => c[1] === "GET")).toBe(true);
});


it.each(["pending", "failed"] as const)("does not show cached promotion readiness as current during a %s Catalog refresh", async state => {
  const reports = (designWorks: boolean) => ({
    rollouts: [{
      id: "pilot-1", orgId: "org-1", subject: { kind: "app", id: "fixture.notes" }, stage: "pilot", fromVersion: "1.0.0", toVersion: "2.0.0",
      readyToPromote: designWorks, promotionReview: designWorks ? "a".repeat(64) : undefined,
      pilots: [
        { workspaceId: "design", name: "Design", check: { ok: designWorks, revision: designWorks ? 1 : 2, note: designWorks ? "Design verified the update." : "Design reported an issue." } },
        { workspaceId: "ops", name: "Operations", check: { ok: true, revision: 1, note: "Operations verified the update." } },
      ],
    }],
  });
  const rolloutRead = ["fixture", "GET", path, undefined];
  const rolloutCalls = () => fx.request.mock.calls.filter(call => call[2] === path);
  const previous = reports(true), replacement = reports(false);
  const list = () => root.querySelector('[aria-label="Staged app rollouts"]');
  fx.request.mockImplementation(async (_account: string, method: string, url: string) => {
    if (method !== "GET") throw new Error("Unexpected fixture mutation");
    return url === path ? previous : { listings: [] };
  });
  await mount();
  await vi.waitFor(() => expect(list()?.textContent).toContain("Ready for promotion"));
  expect(list()?.textContent).toContain("2 of 2 pilots report it works");
  expect(button("Review promotion…").disabled).toBe(false);
  expect(rolloutCalls()).toEqual([rolloutRead]);

  let finish!: (value: ReturnType<typeof reports>) => void;
  let fail!: (reason: unknown) => void;
  const pending = new Promise<ReturnType<typeof reports>>((resolve, reject) => { finish = resolve; fail = reject; });
  fx.request.mockImplementationOnce(() => pending);
  try {
    await act(async () => { button("Refresh rollouts").click(); });
    expect(rolloutCalls()).toEqual([rolloutRead, rolloutRead]);
    if (state === "failed") {
      await act(() => { fail({ code: "unavailable", status: 503, message: "Portal is temporarily unavailable." }); });
      await vi.waitFor(() => expect(root.textContent).toContain("Portal is temporarily unavailable."));
    }

    expect(list()?.textContent).toContain(state === "pending" ? "Checking promotion readiness…" : "Promotion readiness unverified");
    expect(list()?.textContent).not.toContain("Ready for promotion");
    expect(list()?.textContent).not.toContain("Promotion blocked");
    expect(list()?.querySelector('[data-testid="pilot-gate"]')).toBeNull();
    expect(list()?.textContent).toContain("Target: 2.0.0");
    expect(list()?.textContent).toContain("Design verified the update.");
    expect(list()?.textContent).toContain("Operations verified the update.");
    expect(button("Review promotion…").disabled).toBe(true);
    expect(button("Pause pilot…").disabled).toBe(true);

    if (state === "pending") {
      await act(() => finish(replacement));
    } else {
      fx.request.mockResolvedValueOnce(replacement);
      await act(async () => { button("Refresh rollouts").click(); });
    }
    await vi.waitFor(() => expect(list()?.textContent).toContain("Promotion blocked"));
    expect(list()?.textContent).toContain("1 of 2 pilots report it works");
    expect(list()?.textContent).toContain("Design reported an issue.");
    expect(list()?.textContent).toContain("Operations verified the update.");
    expect(list()?.textContent).not.toMatch(/Checking promotion readiness|Promotion readiness unverified/);
    expect(rolloutCalls()).toEqual(Array.from({ length: state === "pending" ? 2 : 3 }, () => rolloutRead));
    expect(fx.request.mock.calls.every(call => call[1] === "GET")).toBe(true);
    expect(fx.kv.size).toBe(0);
  } finally { finish(replacement); }
});

it("shows the blocked workflow and distinguishes failed support from a missing observation", async () => {
  fx.request.mockResolvedValue({
    rollouts: [{
      id: "pilot-1", subject: { kind: "app", id: "fixture.canvas" }, stage: "pilot", fromVersion: "1.0.0", toVersion: "2.0.0",
      readyToPromote: false, portalRequirement: "canvasWorkshopPublicationV1",
      pilots: [
        { workspaceId: "design", name: "Design", check: { ok: true, portalObservation: {
          capability: "canvasWorkshopPublicationV1", status: "unsupported", portalVersion: "0.1.1-beta.1",
        } } },
        { workspaceId: "ops", name: "Operations", check: { ok: true } },
        { workspaceId: "review", name: "Review", check: { ok: true, portalObservation: {
          capability: "canvasWorkshopPublicationV1", status: "supported", portalVersion: "0.1.1-beta.2",
        } } },
      ],
    }],
  });
  await mount();
  await vi.waitFor(() => expect(root.textContent).toContain("Required Portal workflow: Canvas workshop publishing"));
  expect(root.textContent).toContain("Promotion blocked");
  expect(root.textContent).toContain("Not supported · 0.1.1-beta.1");
  expect(root.textContent).toContain("Not checked");
  expect(root.textContent).toContain("Supported · 0.1.1-beta.2");
  expect(posts()).toHaveLength(0);
});

it("distinguishes an older Portal without staged rollouts from an empty rollout list", async () => {
  fx.older = true;
  await mount();
  await vi.waitFor(() => expect(root.textContent).toContain("This Portal does not support staged rollouts."), { timeout: 500 });
  expect(root.textContent).not.toContain("No staged rollouts");
});

function button(label: string, within: ParentNode = root) {
  const found = [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  if (!found) throw new Error(`Missing ${label}`);
  return found;
}
const dialog = () => {
  const d = root.querySelector('[role="dialog"]');
  if (!d) throw new Error("Missing rollout confirmation");
  return d;
};
const posts = () => fx.request.mock.calls.filter((c) => c[1] === "POST");

it("requires confirmation for pause and resume and never promotes from these controls", async () => {
  await mount();
  await vi.waitFor(() => expect(root.textContent).toContain("Pilot only"));
  await act(async () => { button("Pause pilot…").click(); });
  expect(dialog().textContent).toContain("2.0.0");
  expect(dialog().textContent).toContain("Installed copies stay as they are");
  await act(async () => { button("Cancel", dialog()).click(); });
  expect(posts()).toEqual([]);
  await act(async () => { button("Pause pilot…").click(); });
  await act(async () => { const b = button("Pause pilot", dialog()); b.click(); b.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Paused"));
  await act(async () => { button("Resume pilot…").click(); });
  expect(dialog().textContent).toContain("Only the pilot workspaces");
  await act(async () => { button("Resume pilot", dialog()).click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Pilot only"));
  expect(posts()).toEqual([
    ["fixture", "POST", "/rollouts/pilot-1/pause", {}],
    ["fixture", "POST", "/rollouts/pilot-1/resume", {}],
  ]);
});

it.each([
  ["Pause", "pilot", "pause", "Pilot paused."],
  ["Resume", "paused", "resume", "Pilot resumed."],
] as const)("P3794 retires a cancelled %s confirmation even after reopening the same pilot", async (label, initial, route, status) => {
  stage = initial;
  await mount();
  const opener = `${label} pilot…`, confirm = `${label} pilot`;
  await vi.waitFor(() => expect(button(opener)?.disabled).toBe(false));
  const start = button(opener);
  await act(async () => { start.click(); });
  const stale = button(confirm, dialog());
  const cancel = button("Cancel", dialog());
  await act(async () => { cancel.click(); stale.click(); start.click(); stale.click(); });
  expect(posts(), "A cancelled pilot review must never change the offer").toEqual([]);
  expect(dialog().textContent).toContain("fixture.notes");
  await act(async () => { const fresh = button(confirm, dialog()); fresh.click(); fresh.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain(status));
  expect(posts()).toEqual([["fixture", "POST", `/rollouts/pilot-1/${route}`, {}]]);
});

it.each(["another rollout", "another version", "unchanged stage"])("does not claim a pause from an unmatched response (%s)", async (mismatch) => {
  const original = fx.request.getMockImplementation()!;
  fx.request.mockImplementation(async (account, method, target, body) => {
    if (method !== "POST") return original(account, method, target, body);
    return { rollout: { id: mismatch === "another rollout" ? "pilot-2" : "pilot-1", orgId: "org-1",
      subject: { kind: "app", id: "fixture.notes" }, toVersion: mismatch === "another version" ? "3.0.0" : "2.0.0",
      stage: mismatch === "unchanged stage" ? "pilot" : "paused" } };
  });
  await mount();
  await vi.waitFor(() => expect(root.textContent).toContain("Pilot only"));
  await act(async () => { button("Pause pilot…").click(); });
  await act(async () => { button("Pause pilot", dialog()).click(); });
  await vi.waitFor(() => expect(root.querySelector('[role="dialog"]')).toBeNull());
  expect(root.textContent).not.toContain("Pilot paused.");
  expect(root.textContent).toContain("Portal did not confirm this pilot change.");
  expect(root.textContent).toContain("Pilot only");
  expect(posts()).toHaveLength(1);
});

it("does not submit an open pause dialog after the workspace changes", async () => {
  fx.workspace = "fixture/engineering";
  await mount();
  await vi.waitFor(() => expect(root.textContent).toContain("Pilot only"));
  await act(async () => { button("Pause pilot…").click(); });
  const confirm = button("Pause pilot", dialog());
  // The host context changes before this frame receives its next render.
  fx.workspace = "fixture/operations";
  await act(async () => { confirm.click(); });
  expect(posts()).toHaveLength(0);
  await mount();
  await vi.waitFor(() => expect(root.querySelector('[role="dialog"]')).toBeNull());
  expect(root.textContent).not.toContain("Pilot paused.");
});

it("does not refresh from a departed workspace after a late pause response", async () => {
  fx.workspace = "fixture/engineering";
  const original = fx.request.getMockImplementation()!;
  let complete!: (result: unknown) => void;
  const held = new Promise(resolve => { complete = resolve; });
  fx.request.mockImplementation(async (account, method, target, body) => method === "POST"
    ? held : original(account, method, target, body));
  await mount();
  await vi.waitFor(() => expect(root.textContent).toContain("Pilot only"));
  await act(async () => { button("Pause pilot…").click(); });
  await act(async () => { button("Pause pilot", dialog()).click(); });
  expect(posts()).toHaveLength(1);
  fx.account = "other"; setAccount(fx.account); fx.workspace = "other/engineering";
  await mount();
  await vi.waitFor(() => expect(fx.request).toHaveBeenCalledWith("other", "GET", path, undefined));
  const before = fx.request.mock.calls.length;
  await act(async () => {
    complete({ rollout: { id: "pilot-1", orgId: "org-1", subject: { kind: "app", id: "fixture.notes" }, toVersion: "2.0.0", stage: "paused" } });
    await held;
  });
  expect(fx.request.mock.calls).toHaveLength(before);
  expect(root.textContent).not.toContain("Pilot paused.");
});

it("reloads a conflict without retrying the rollout action", async () => {
  await mount();
  await vi.waitFor(() => expect(root.textContent).toContain("Pilot only"));
  refuse = true;
  await act(async () => { button("Pause pilot…").click(); });
  await act(async () => { button("Pause pilot", dialog()).click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Stopped"));
  expect(root.textContent).toContain("Another approver stopped this rollout.");
  expect(posts()).toHaveLength(1);
});

it("does not change an open pilot until a failed refresh is resolved", async () => {
  await mount();
  await vi.waitFor(() => expect(root.textContent).toContain("Pilot only"));
  await act(async () => { button("Pause pilot…").click(); });
  refreshFailed = true;
  await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
  await vi.waitFor(() => expect(root.textContent).toContain("Portal is temporarily unavailable."));
  expect(root.textContent).toContain("Pilot only"); // still useful, but only as the last known state
  const confirm = button("Pause pilot", dialog());
  expect(confirm.disabled).toBe(true);
  await act(async () => { confirm.click(); });
  expect(posts()).toEqual([]);

  await act(async () => { button("Cancel", dialog()).click(); });
  expect(button("Pause pilot…").disabled).toBe(true);
  refreshFailed = false;
  await act(async () => { button("Refresh rollouts").click(); });
  await vi.waitFor(() => expect(button("Pause pilot…").disabled).toBe(false));
  await act(async () => { button("Pause pilot…").click(); });
  await act(async () => { button("Pause pilot", dialog()).click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Pilot paused."));
  expect(posts()).toEqual([["fixture", "POST", "/rollouts/pilot-1/pause", {}]]);
});

if (process.env.MINI_P89_ROLLOUT_PORTAL) it("reads real Portal workflow readiness without mutating the rollout", async () => {
  const base = new URL(process.env.MINI_P89_ROLLOUT_PORTAL!);
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port) throw new Error("Not a loopback fixture");
  const { MINI_P89_ROLLOUT_TOKEN: token, MINI_P89_ROLLOUT_ORG: org, MINI_P89_ROLLOUT_SUPPORTED: supported } = process.env;
  if (!token || !org) throw new Error("Missing fixture identity");
  fx.request.mockImplementation(async (_account, method, route) => {
    expect(method).toBe("GET");
    if (route !== path) return { listings: [] };
    return new Promise((resolve, reject) => {
      const target = `${base.origin + base.pathname.replace(/\/$/, "")}/orgs/${encodeURIComponent(org)}/rollouts`;
      const req = httpRequest(target, { headers: { authorization: `Bearer ${token}` } }, res => {
        let data = "";
        res.setEncoding("utf8"); res.on("data", part => { data += part; });
        res.on("end", () => {
          try { res.statusCode === 200 ? resolve(JSON.parse(data)) : reject(new Error("Portal refused the rollout list")); }
          catch (e) { reject(e); }
        });
      });
      req.on("error", reject); req.setTimeout(2000, () => req.destroy(new Error("Fixture timed out"))); req.end();
    });
  });
  await mount();
  await vi.waitFor(() => expect(root.textContent).toContain("Required Portal workflow: Canvas workshop publishing"));
  expect(root.textContent).toContain(supported === "1" ? "Ready for promotion" : "Promotion blocked");
  expect(root.textContent).toContain(supported === "1" ? "Supported · 0.1.1-beta.2" : "Not supported · 0.1.1-beta.1");
  expect(posts()).toHaveLength(0);
});

async function fillPilot(version: string) {
  const update = async (label: string, value: string, event: string) => {
    const el = root.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`) as HTMLInputElement | HTMLSelectElement;
    await act(async () => { el.value = value; el.dispatchEvent(new Event(event, { bubbles: true })); });
  };
  await update("App check", "passed", "change");
  await update("Required Portal workflow", "unsupported", "change");
  await update("Observed Portal version", version, "input");
  await update("Pilot note", "Publishing was not available on the pilot Portal.", "input");
}

it("keeps a stale pilot draft visible for copying but does not submit it twice", async () => {
  const { PilotChecks } = await import("./sections/PilotChecks");
  let posts = 0;
  fx.request.mockImplementation(async (_account, method, _path, body) => {
    if (method === "POST") {
      posts++;
      expect(body.expectedCheckRevision).toBe(3);
      throw { status: 409, code: "conflict", message: "The pilot check changed." };
    }
    return { rollouts: [{
      id: "rollout", orgId: "org-1", subject: { id: "fixture.canvas" }, toVersion: "2.0.0",
      portalRequirement: "canvasWorkshopPublicationV1",
      pilots: [{ workspaceId: "fixture-ws", canReport: true, check: { revision: posts ? 4 : 3 } }],
    }] };
  });
  await act(async () => render(h(PilotChecks, { account: "fixture", org: "org-1", workspace: "fixture-ws",
    workspaceName: "Pilot team", onClose: vi.fn() }), root));
  await vi.waitFor(() => expect(button("Start pilot check")).toBeDefined());
  await act(async () => { button("Start pilot check").click(); });
  await fillPilot("0.1.1-beta.1");
  expect(button("Submit pilot check").disabled).toBe(false);
  await act(async () => { button("Submit pilot check").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("This draft was not resent"));
  expect(button("Submit pilot check").disabled).toBe(true);
  expect(root.querySelector<HTMLTextAreaElement>('[aria-label="Pilot note"]')?.value).toContain("Publishing was not available");
  expect(posts).toBe(1);
});

it.each([true, false])("recovers a lost pilot reply only when the latest saved report matches the review (%s)", async same => {
  const { PilotChecks } = await import("./sections/PilotChecks");
  let check: Record<string, unknown> = { revision: 3 };
  let writes = 0;
  fx.request.mockImplementation(async (_account, method, _path, body) => {
    if (method === "POST") {
      writes++;
      check = { ...body, revision: 4, note: same ? body.note : "A different reviewer’s observation." };
      throw { code: "unavailable", status: 503, message: "Response lost." };
    }
    return { rollouts: [{
      id: "rollout", orgId: "org-1", subject: { id: "fixture.canvas", kind: "app" }, toVersion: "2.0.0",
      portalRequirement: "canvasWorkshopPublicationV1",
      pilots: [{ workspaceId: "fixture-ws", canReport: true, check }],
    }] };
  });
  await act(async () => render(h(PilotChecks, { account: "fixture", org: "org-1", workspace: "fixture-ws",
    workspaceName: "Pilot team", onClose: vi.fn() }), root));
  await vi.waitFor(() => expect(button("Start pilot check")).toBeDefined());
  await act(() => button("Start pilot check").click());
  await fillPilot("0.1.1-beta.1");
  await act(async () => button("Submit pilot check").click());
  expect(writes).toBe(1);
  await vi.waitFor(() => expect(fx.request.mock.calls.filter(([, method]) => method === "GET")).toHaveLength(2));
  if (same) {
    await vi.waitFor(() => expect(root.textContent).toContain("The latest saved pilot report matches these details."));
    expect(root.querySelector("form")).toBeNull();
  } else {
    expect(root.textContent).not.toContain("matches these details");
    expect(button("Submit pilot check").disabled).toBe(true);
    expect(root.querySelector<HTMLTextAreaElement>('[aria-label="Pilot note"]')?.value).toContain("Publishing was not available");
  }
});

it("keeps the verified saved pilot report when an earlier background refresh finishes afterward", async () => {
  const { PilotChecks } = await import("./sections/PilotChecks");
  let finishEarlier!: () => void;
  let finishPost!: () => void;
  let reads = 0, writes = 0;
  let check: Record<string, unknown> = { revision: 3 };
  const rows = () => ({ rollouts: [{
    id: "rollout", orgId: "org-1", subject: { id: "fixture.canvas", kind: "app" }, toVersion: "2.0.0",
    portalRequirement: "canvasWorkshopPublicationV1",
    pilots: [{ workspaceId: "fixture-ws", canReport: true, check }],
  }] });
  fx.request.mockImplementation(async (account, method, url, body) => {
    expect(account).toBe("fixture");
    if (method === "POST") {
      expect(url).toBe("/rollouts/rollout/checks");
      writes++;
      await new Promise<void>(resolve => { finishPost = resolve; });
      check = { ...body, revision: 4 };
      throw { code: "unavailable", status: 503, message: "Response lost." };
    }
    expect(method).toBe("GET");
    expect(url).toBe(path);
    const snapshot = rows();
    if (++reads === 2) await new Promise<void>(resolve => { finishEarlier = resolve; });
    return snapshot;
  });
  const invalidate = () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); };
  await act(async () => render(h(PilotChecks, { account: "fixture", org: "org-1", workspace: "fixture-ws",
    workspaceName: "Pilot team", onClose: vi.fn() }), root));
  await vi.waitFor(() => expect(button("Start pilot check")).toBeDefined());
  await act(() => button("Start pilot check").click());
  await fillPilot("0.1.1-beta.1");
  await act(() => button("Submit pilot check").click());
  await vi.waitFor(() => expect(finishPost).toBeTypeOf("function"));
  await act(invalidate);
  await vi.waitFor(() => expect(finishEarlier).toBeTypeOf("function"));
  await act(() => finishPost());
  await vi.waitFor(() => expect(root.textContent).toContain("The latest saved pilot report matches these details."));
  expect(root.textContent).toContain("App check: Passed");
  expect(root.querySelector("form")).toBeNull();
  await act(async () => { finishEarlier(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(root.textContent, "An earlier refresh must not replace the verified saved report").toContain("App check: Passed");

  check = { ...check, revision: 5, ok: false };
  await act(invalidate);
  await vi.waitFor(() => expect(root.textContent).toContain("App check: Failed"));
  expect(reads).toBe(4);
  expect(writes).toBe(1);
});

it.each(["truncated envelope", "unavailable route", "incomplete row"] as const)(
  "P3756 keeps the saved pilot-report recovery available for a %s", async fault => {
    const { PilotChecks } = await import("./sections/PilotChecks");
    let reads = 0, reports = 0;
    let saved: Record<string, unknown> = { revision: 3 };
    const roster = () => [{
      id: "rollout", orgId: "org-1", subject: { id: "fixture.canvas", kind: "app" }, toVersion: "2.0.0",
      portalRequirement: "canvasWorkshopPublicationV1",
      pilots: [{ workspaceId: "fixture-ws", canReport: true, check: saved }],
    }];
    fx.request.mockImplementation(async (account, method, route, body) => {
      expect(account).toBe("fixture");
      if (method === "POST") {
        expect(route).toBe("/rollouts/rollout/checks");
        reports++;
        saved = { ...body, revision: 4 };
        throw { code: "unavailable", status: 503, message: "Fixture lost the report response." };
      }
      expect(method).toBe("GET");
      expect(route).toBe(path);
      if (++reads === 1) return { rollouts: roster() };
      if (reads === 2) {
        if (fault === "unavailable route") throw { code: "not_found", status: 404, message: "No such endpoint." };
        if (fault === "incomplete row") return { rollouts: [{ ...roster()[0], pilots: undefined }] };
        return {};
      }
      if (fault === "unavailable route") return roster();
      if (fault === "incomplete row") return { items: roster() };
      return { rollouts: roster() };
    });
    await act(async () => render(h(PilotChecks, { account: "fixture", org: "org-1", workspace: "fixture-ws",
      workspaceName: "Pilot team", onClose: vi.fn() }), root));
    await vi.waitFor(() => expect(button("Start pilot check")?.disabled).toBe(false));
    await act(() => button("Start pilot check").click());
    await fillPilot("0.1.1-beta.1");
    await act(() => button("Submit pilot check").click());
    await vi.waitFor(() => {
      expect(root.textContent, "An incomplete read must keep the exact saved report check available").toContain("Mini couldn’t verify the latest saved pilot report.");
    });
    expect(root.textContent).not.toContain("Start a fresh check after reviewing the latest report.");
    expect(root.textContent).toContain("App check: Not reported");
    expect(button("Submit pilot check").disabled).toBe(true);
    const retry = button("Check saved report");
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("The latest saved pilot report matches these details."));
    expect(root.textContent).toContain("App check: Passed");
    expect(root.querySelector("form")).toBeNull();
    expect(reads).toBe(3);
    expect(reports).toBe(1);
  },
);

it("retries an unverified pilot report as a read only, even after two immediate clicks", async () => {
  const { PilotChecks } = await import("./sections/PilotChecks");
  let check: Record<string, unknown> = { revision: 3 };
  let writes = 0, reads = 0;
  fx.request.mockImplementation(async (_account, method, _path, body) => {
    if (method === "POST") {
      writes++;
      check = { ...body, revision: 4 };
      throw { code: "unavailable", status: 503, message: "Response lost." };
    }
    if (++reads === 2) throw { code: "unavailable", status: 503, message: "No connection." };
    return { rollouts: [{
      id: "rollout", orgId: "org-1", subject: { id: "fixture.canvas", kind: "app" }, toVersion: "2.0.0",
      portalRequirement: "canvasWorkshopPublicationV1",
      pilots: [{ workspaceId: "fixture-ws", canReport: true, check }],
    }] };
  });
  await act(async () => render(h(PilotChecks, { account: "fixture", org: "org-1", workspace: "fixture-ws",
    workspaceName: "Pilot team", onClose: vi.fn() }), root));
  await vi.waitFor(() => expect(button("Start pilot check")).toBeDefined());
  await act(() => button("Start pilot check").click());
  await fillPilot("0.1.1-beta.1");
  await act(async () => button("Submit pilot check").click());
  await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t verify"));
  expect(button("Submit pilot check").disabled).toBe(true);
  await act(() => {
    const checkSaved = button("Check saved report");
    checkSaved.click();
    checkSaved.click();
  });
  await vi.waitFor(() => expect(root.textContent).toContain("The latest saved pilot report matches these details."));
  expect(reads).toBe(3);
  expect(writes).toBe(1);
});

it("keeps the pilot report draft on incidental dismissal until the reporter explicitly closes it", async () => {
  const { PilotChecks } = await import("./sections/PilotChecks");
  const onClose = vi.fn();
  fx.request.mockImplementation(async (_account, method) => {
    expect(method).toBe("GET");
    return { rollouts: [{ id: "rollout", orgId: "org-1", subject: { id: "fixture.canvas" }, toVersion: "2.0.0",
      portalRequirement: "canvasWorkshopPublicationV1", pilots: [{ workspaceId: "fixture-ws", canReport: true, check: { revision: 3 } }] }] };
  });
  await act(() => render(h(PilotChecks, { account: "fixture", org: "org-1", workspace: "fixture-ws",
    workspaceName: "Pilot team", onClose }), root));
  await vi.waitFor(() => expect(button("Start pilot check")).toBeDefined());
  await act(() => button("Start pilot check").click());
  const dialog = root.querySelector('[role="dialog"]')!;
  const scrim = dialog.previousElementSibling as HTMLElement;
  const note = dialog.querySelector<HTMLTextAreaElement>('[aria-label="Pilot note"]')!;
  const headerClose = dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
  expect(scrim.classList.contains("mini-scrim")).toBe(true);
  await act(() => {
    note.value = "Pilot review notes not yet submitted";
    note.dispatchEvent(new Event("input", { bubbles: true }));
    scrim.click();
  });
  expect(onClose).not.toHaveBeenCalled();
  expect(root.textContent).toContain("Your pilot report draft is still here.");
  await act(() => {
    headerClose.click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(onClose).not.toHaveBeenCalled();
  expect(note.value).toBe("Pilot review notes not yet submitted");
  await act(() => button("Close").click());
  expect(onClose).toHaveBeenCalledOnce();
  expect(fx.request.mock.calls.map(([, method]) => method)).toEqual(["GET"]);
});

it("retires a Portal pilot report and refresh immediately after Close", async () => {
  const { PilotChecks } = await import("./sections/PilotChecks");
  const onClose = vi.fn();
  fx.request.mockImplementation(async (_account, method) => {
    if (method === "POST") return { rollout: { id: "rollout", orgId: "org-1", pilots: [{ workspaceId: "fixture-ws", check: { revision: 4 } }] } };
    return { rollouts: [{
      id: "rollout", orgId: "org-1", subject: { id: "fixture.canvas" }, toVersion: "2.0.0", portalRequirement: "canvasWorkshopPublicationV1",
      pilots: [{ workspaceId: "fixture-ws", canReport: true, check: { revision: 3 } }],
    }] };
  });
  const open = async () => {
    await act(async () => render(h(PilotChecks, { account: "fixture", org: "org-1", workspace: "fixture-ws",
      workspaceName: "Pilot team", onClose }), root));
    await vi.waitFor(() => expect(button("Start pilot check")).toBeDefined());
    await act(() => button("Start pilot check").click());
    await fillPilot("0.1.1-beta.1");
  };
  await open();
  const submit = button("Submit pilot check"), refresh = button("Refresh pilot checks"), close = button("Close");
  const before = fx.request.mock.calls.length;
  await act(() => { close.click(); submit.click(); refresh.click(); close.click(); });
  expect(fx.request.mock.calls).toHaveLength(before);
  expect(onClose).toHaveBeenCalledOnce();
  await act(() => render(null, root));
  await open();
  await act(async () => button("Submit pilot check").click());
  expect(fx.request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
});

it("freezes the old Portal pilot report as soon as a refresh starts", async () => {
  const { PilotChecks } = await import("./sections/PilotChecks");
  const payload = { rollouts: [{ id: "rollout", orgId: "org-1", subject: { id: "fixture.canvas" }, toVersion: "2.0.0",
    portalRequirement: "canvasWorkshopPublicationV1", pilots: [{ workspaceId: "fixture-ws", canReport: true, check: { revision: 3 } }] }] };
  let resolve!: (v: typeof payload) => void;
  const paused = new Promise<typeof payload>(r => { resolve = r; });
  let reads = 0;
  fx.request.mockImplementation(async (_account, method, _route, body) => {
    if (method === "POST") return { rollout: { id: "rollout", orgId: "org-1", pilots: [{ workspaceId: "fixture-ws", check: { ...body, revision: 4 } }] } };
    return ++reads === 2 ? paused : payload;
  });
  try {
    await act(async () => render(h(PilotChecks, { account: "fixture", org: "org-1", workspace: "fixture-ws",
      workspaceName: "Pilot team", onClose: vi.fn() }), root));
    await vi.waitFor(() => expect(button("Start pilot check")).toBeDefined());
    await act(() => button("Start pilot check").click());
    await fillPilot("0.1.1-beta.1");
    const refresh = button("Refresh pilot checks"), submit = button("Submit pilot check");
    await act(() => { refresh.click(); submit.click(); refresh.click(); });
    expect(reads).toBe(2);
    expect(fx.request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(0);
    await act(async () => { resolve(payload); await paused; });
    await vi.waitFor(() => expect(button("Submit pilot check").disabled).toBe(false));
    await act(async () => button("Submit pilot check").click());
    expect(fx.request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
  } finally { resolve(payload); }
});

it("does not report a Portal pilot note or version before composition finishes", async () => {
  const { PilotChecks } = await import("./sections/PilotChecks");
  fx.request.mockImplementation(async (_account, method, _route, body) => {
    if (method === "POST") return { rollout: { id: "rollout", orgId: "org-1", pilots: [{ workspaceId: "fixture-ws", check: { ...body, revision: 4 } }] } };
    return { rollouts: [{ id: "rollout", orgId: "org-1", subject: { id: "fixture.canvas" }, toVersion: "2.0.0",
      portalRequirement: "canvasWorkshopPublicationV1", pilots: [{ workspaceId: "fixture-ws", canReport: true, check: { revision: 3 } }] }] };
  });
  await act(async () => render(h(PilotChecks, { account: "fixture", org: "org-1", workspace: "fixture-ws",
    workspaceName: "Pilot team", onClose: vi.fn() }), root));
  await vi.waitFor(() => expect(button("Start pilot check")).toBeDefined());
  await act(() => button("Start pilot check").click());
  await fillPilot("0.1.1-beta.1");
  const version = root.querySelector<HTMLInputElement>('[aria-label="Observed Portal version"]') as HTMLInputElement;
  const note = root.querySelector<HTMLTextAreaElement>('[aria-label="Pilot note"]') as HTMLTextAreaElement;
  const fire = (el: HTMLElement, name: string) => el.dispatchEvent(new Event(name, { bubbles: true }));
  const writes = () => fx.request.mock.calls.filter(([, method]) => method === "POST");
  await act(() => { fire(version, "compositionstart"); button("Submit pilot check").click(); });
  expect(writes()).toHaveLength(0);
  await act(() => { version.value = "0.1.1-beta.2"; fire(version, "compositionend"); });
  await act(() => { fire(note, "compositionstart"); button("Submit pilot check").click(); });
  expect(writes()).toHaveLength(0);
  await act(() => { note.value = "パイロットは未対応"; fire(note, "compositionend"); });
  await act(async () => button("Submit pilot check").click());
  expect(writes()).toHaveLength(1);
  expect(writes()[0]?.[3]).toMatchObject({ note: "パイロットは未対応", portalObservation: { portalVersion: "0.1.1-beta.2" } });
});

it("reports the pilot observation and note just entered before the form repaints", async () => {
  const { PilotChecks } = await import("./sections/PilotChecks");
  const reports: unknown[] = [];
  fx.request.mockImplementation(async (_account, method, _path, body) => {
    if (method === "POST") {
      reports.push(body);
      return { rollout: { id: "rollout", orgId: "org-1", pilots: [{
        workspaceId: body.workspaceId, check: { ...body, revision: body.expectedCheckRevision + 1 },
      }] } };
    }
    return { rollouts: [{
      id: "rollout", orgId: "org-1", subject: { id: "fixture.canvas" }, toVersion: "2.0.0",
      portalRequirement: "canvasWorkshopPublicationV1",
      pilots: [{ workspaceId: "fixture-ws", canReport: true, check: { revision: 3 } }],
    }] };
  });
  await act(async () => render(h(PilotChecks, { account: "fixture", org: "org-1", workspace: "fixture-ws",
    workspaceName: "Pilot team", onClose: vi.fn() }), root));
  await vi.waitFor(() => expect(button("Start pilot check")).toBeDefined());
  await act(() => button("Start pilot check").click());
  await fillPilot("0.1.1-beta.1");
  await act(async () => {
    const update = (label: string, value: string, event: string) => {
      const el = root.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`) as HTMLInputElement | HTMLSelectElement;
      el.value = value;
      el.dispatchEvent(new Event(event, { bubbles: true }));
    };
    update("App check", "failed", "change");
    update("Required Portal workflow", "supported", "change");
    update("Observed Portal version", "0.1.1-beta.2", "input");
    update("Pilot note", "Publishing failed on the supporting Portal.", "input");
    const save = button("Submit pilot check");
    save.click(); save.click();
  });
  expect(reports).toEqual([{
    workspaceId: "fixture-ws", expectedCheckRevision: 3, ok: false, note: "Publishing failed on the supporting Portal.",
    portalObservation: { capability: "canvasWorkshopPublicationV1", status: "supported", portalVersion: "0.1.1-beta.2" },
  }]);
  await vi.waitFor(() => expect(root.textContent).toContain("Pilot check saved."));
});

it.each([false, true])("does not probe from a replaced pilot draft, even for the same rollout (%s)", async same => {
  const { PilotChecks } = await import("./sections/PilotChecks");
  fx.request.mockImplementation(async (_account, _method, route) => route === "/me"
    ? { user: { id: "tester" }, orgs: [{ id: "org-1", workspaces: [{ id: "fixture-ws" }] }], workshopPublication: 1 }
    : { rollouts: ["canvasWorkshopPublicationV1", "browserPacketRevisionsV1"].map((capability, i) => ({
      id: `rollout-${i}`, orgId: "org-1", subject: { id: `fixture.app-${i}` }, toVersion: "2.0.0",
      portalRequirement: capability, pilots: [{ workspaceId: "fixture-ws", canReport: true, check: { revision: 3 } }],
    })) });
  await act(async () => render(h(PilotChecks, { account: "fixture", org: "org-1", workspace: "fixture-ws",
    workspaceName: "Pilot team", onClose: vi.fn() }), root));
  const starters = () => [...root.querySelectorAll("button")].filter(b => b.textContent === "Start pilot check");
  await vi.waitFor(() => expect(starters()).toHaveLength(2));
  await act(() => starters()[0]?.click());
  const obsolete = button("Check connected Portal");
  await act(() => { starters()[same ? 0 : 1]?.click(); obsolete.click(); });
  const calls = () => fx.request.mock.calls.filter(([, , route]) => route === "/me").length;
  expect(calls()).toBe(0);
  await act(async () => button("Check connected Portal").click());
  expect(calls()).toBe(1);
  await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toContain(same ? "advertises this workflow" : "did not advertise"));
});

it("distinguishes unavailable Pilot checks from a supported workspace with no pilots", async () => {
  const { PilotChecks } = await import("./sections/PilotChecks");
  let available = false;
  fx.request.mockImplementation(async (_account, method) => {
    expect(method).toBe("GET");
    if (!available) throw { status: 404, code: "not_found", message: "Unknown route" };
    return { rollouts: [] };
  });
  await act(async () => render(h(PilotChecks, { account: "fixture", org: "org-1", workspace: "fixture-ws",
    workspaceName: "Pilot team", onClose: vi.fn() }), root));
  await vi.waitFor(() => expect(root.textContent).toContain("Pilot checks aren’t available on this Portal"));
  expect(root.textContent).not.toContain("No Portal-dependent pilot checks for this workspace");
  available = true;
  await act(async () => button("Refresh pilot checks").click());
  await vi.waitFor(() => expect(root.textContent).toContain("No Portal-dependent pilot checks for this workspace"));
  expect(root.textContent).not.toContain("Pilot checks aren’t available on this Portal");
});

it("checks capability read-only and distinguishes no advertisement from an unverifiable workspace", async () => {
  const { PilotChecks } = await import("./sections/PilotChecks");
  let scope = "fixture-ws", offline = false, late: Promise<unknown> | undefined;
  const observation = () => root.querySelector('[role="status"]')?.textContent;
  fx.request.mockImplementation(async (account, method, route) => {
    expect(account).toBe("fixture");
    expect(method).toBe("GET");
    if (route === "/me") {
      if (late) return late;
      if (offline) throw { status: 503, code: "unavailable" };
      return { user: { id: "tester" }, orgs: [{ id: "org-1", workspaces: [{ id: scope }] }] };
    }
    return { rollouts: [{ id: "rollout", orgId: "org-1", subject: { id: "fixture.browser" }, toVersion: "2.0.0",
      portalRequirement: "browserPacketRevisionsV1", pilots: [{ workspaceId: "fixture-ws", canReport: true, check: null }] }] };
  });
  await act(async () => render(h(PilotChecks, { account: "fixture", org: "org-1", workspace: "fixture-ws",
    workspaceName: "Pilot team", onClose: vi.fn() }), root));
  await vi.waitFor(() => expect(button("Start pilot check")).toBeDefined());
  await act(async () => { button("Start pilot check").click(); });
  await act(async () => { button("Check connected Portal").click(); });
  await vi.waitFor(() => expect(observation()).toContain("did not advertise"));
  expect(button("Submit pilot check").disabled).toBe(true);
  scope = "different-team";
  await act(async () => { button("Check connected Portal").click(); });
  await vi.waitFor(() => expect(observation()).toContain("couldn’t confirm"));
  expect(observation()).not.toContain("did not advertise");
  offline = true;
  await act(async () => { button("Check connected Portal").click(); });
  await vi.waitFor(() => expect(observation()).toContain("couldn’t confirm"));
  let release!: (value: unknown) => void;
  late = new Promise(resolve => { release = resolve; });
  const probeCount = () => fx.request.mock.calls.filter(([, , route]) => route === "/me").length;
  const previous = probeCount();
  const probe = button("Check connected Portal");
  await act(async () => { probe.click(); probe.click(); });
  await vi.waitFor(() => expect(observation()).toContain("Checking"));
  expect(probeCount() - previous).toBe(1);
  await act(async () => {
    setAccount("other-portal");
    for (const fn of fx.contextListeners) fn();
    setAccount("fixture");
    for (const fn of fx.contextListeners) fn();
    release({ user: { id: "tester" }, orgs: [{ id: "org-1", workspaces: [{ id: "fixture-ws" }] }],
      researchPacketRevisions: true });
  });
  expect(observation()).toBeUndefined();
  late = undefined; offline = false; scope = "fixture-ws";
  await act(() => button("Check connected Portal").click());
  await vi.waitFor(() => expect(observation()).toContain("did not advertise"));
  expect(probeCount() - previous).toBe(2);
  expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  expect(root.querySelector<HTMLSelectElement>('[aria-label="Required Portal workflow"]')?.value).toBe("");
});

if (process.env.MINI_P89_REPORT_PORTAL) it("reports an unsupported workflow as a pilot member on real Portal", async () => {
  const { PilotChecks } = await import("./sections/PilotChecks");
  const url = new URL(process.env.MINI_P89_REPORT_PORTAL!);
  const { MINI_P89_ROLLOUT_ORG: org, MINI_P89_PILOT: token, MINI_P89_WORKSPACE: workspace } = process.env;
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || !org || !token || !workspace) throw new Error("Expected disposable pilot.");
  let posts = 0;
  fx.request.mockImplementation((_account, method, path: string, body) => new Promise((resolve, reject) => {
    if (method === "POST") posts++;
    const request = httpRequest(url.origin + url.pathname.replace(/\/$/, "") + path, {
      method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    }, res => {
      let bytes = "";
      res.setEncoding("utf8"); res.on("data", part => { bytes += part; });
      res.on("end", () => {
        try {
          const raw = JSON.parse(bytes);
          (res.statusCode ?? 500) < 400 ? resolve(raw) : reject({ ...raw.error, status: res.statusCode });
        } catch (e) { reject(e); }
      });
    });
    request.setTimeout(2000, () => request.destroy(new Error("Loopback request timed out")));
    request.on("error", reject); request.end(body === undefined ? undefined : JSON.stringify(body));
  }));
  await act(async () => render(h(PilotChecks, { account: "fixture", org, workspace,
    workspaceName: "Pilot team", onClose: vi.fn() }), root));
  await vi.waitFor(() => expect(button("Start pilot check")).toBeDefined());
  await act(async () => { button("Start pilot check").click(); });
  await act(async () => { button("Check connected Portal").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("The connected Portal advertises this workflow."));
  expect(root.querySelector<HTMLSelectElement>('[aria-label="App check"]')?.value).toBe("");
  expect(root.querySelector<HTMLSelectElement>('[aria-label="Required Portal workflow"]')?.value).toBe("");
  expect(posts).toBe(0);
  await fillPilot("0.1.1-beta.1");
  expect(button("Submit pilot check").disabled).toBe(false);
  await act(async () => { button("Submit pilot check").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Pilot check saved."));
  expect(posts).toBe(1);
});

it("does not promote a rollout from a confirmation canceled before repaint", async () => {
  fx.request.mockImplementation(async (_account, method, path) => {
    if (method === "POST") return { rollout: { id: "fixture", orgId: "org-1", stage: "broad", toVersion: "2.0.0" } };
    if (path !== "/orgs/org-1/rollouts") return { listings: [] };
    return { rollouts: [{ id: "fixture", orgId: "org-1", subject: { id: "fixture.app" }, toVersion: "2.0.0",
      stage: "pilot", readyToPromote: true, promotionReview: "reviewed", pilots: [] }] };
  });
  await mount();
  await vi.waitFor(() => expect(button("Review promotion…")?.disabled).toBe(false));
  await act(() => button("Review promotion…").click());
  const stale = button("Release to the rest", dialog());
  const cancel = button("Cancel", dialog());
  const reopen = button("Review promotion…");
  await act(async () => { cancel.click(); stale.click(); reopen.click(); stale.click(); });
  expect(posts()).toHaveLength(0);
  await act(async () => button("Release to the rest", dialog()).click());
  expect(posts()).toHaveLength(1);
});

it("requires a fresh promotion review when a pilot replaces even a passing report", async () => {
  let review = "first";
  let promoted = false;
  fx.request.mockImplementation(async (_account, method, path, body) => {
    if (method === "POST") {
      expect(path).toBe("/rollouts/fixture/promote");
      expect(body).toEqual({ expectedReview: "second" });
      promoted = true;
      return { rollout: { id: "fixture", orgId: "org-1", stage: "broad", toVersion: "2.0.0" } };
    }
    if (path !== "/orgs/org-1/rollouts") return { listings: [] };
    return { rollouts: [{ id: "fixture", orgId: "org-1", subject: { id: "fixture.canvas", kind: "app" }, toVersion: "2.0.0",
      stage: promoted ? "broad" : "pilot", readyToPromote: !promoted,
      promotionReview: promoted ? undefined : review, portalRequirement: "canvasWorkshopPublicationV1",
      pilots: [{ workspaceId: "eng", name: "General", check: { ok: true, revision: review === "first" ? 1 : 2,
        portalObservation: { capability: "canvasWorkshopPublicationV1", status: "supported", portalVersion: "0.1.1-beta.2" } } }, { workspaceId: "ops", name: "General", check: { ok: true, revision: 1 } }],
    }] };
  });
  await mount();
  await vi.waitFor(() => expect(button("Review promotion…")).toBeDefined());
  await act(async () => { button("Review promotion…").click(); });
  expect(dialog().textContent).toContain("check 1");
  expect(posts()).toHaveLength(0);
  review = "second";
  const checksBefore = fx.request.mock.calls.filter(([, method, requestPath]) => method === "GET" && requestPath === path).length;
  const check = button("Check latest pilot results", dialog());
  expect(check).toBeDefined();
  await act(async () => { check.click(); check.click(); });
  await vi.waitFor(() => expect(dialog().textContent).toContain("General, pilot 1 of 2: Passed, check 1 → Passed, check 2"));
  const changed = dialog().querySelector('[aria-label="Changed pilot results"]');
  const reviewed = dialog().querySelector('[aria-label="Reviewed pilot results"]');
  expect(reviewed?.textContent).toContain("General, pilot 1 of 2");
  expect(reviewed?.textContent).toContain("General, pilot 2 of 2");
  expect(changed?.textContent).not.toMatch(/\(eng\)|\(ops\)|pilot 2 of 2/);
  expect(fx.request.mock.calls.filter(([, method, requestPath]) => method === "GET" && requestPath === path)).toHaveLength(checksBefore + 1);
  expect(button("Release to the rest", dialog()).disabled).toBe(true);
  expect(posts()).toHaveLength(0);
  await act(async () => { button("Cancel", dialog()).click(); });
  await vi.waitFor(() => expect(button("Review promotion…").disabled).toBe(false));
  await act(async () => { button("Review promotion…").click(); });
  expect(dialog().textContent).toContain("check 2");
  await act(async () => { button("Release to the rest").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Rollout promoted."));
  expect(posts()).toHaveLength(1);
});

it("keeps a confirmed promotion separate from a failed and retried current rollout read", async () => {
  const rollout = { id: "fixture", orgId: "org-1", subject: { id: "fixture.canvas", kind: "app" },
    toVersion: "2.0.0", stage: "pilot", readyToPromote: true, promotionReview: "reviewed", pilots: [] };
  const snapshot = { rollouts: [{ ...rollout, stage: "broad", readyToPromote: false, promotionReview: undefined }] };
  let failRead!: (reason: unknown) => void;
  const pending = new Promise<never>((_resolve, reject) => { failRead = reject; });
  let promoted = false, postPromotionReads = 0;
  fx.request.mockImplementation(async (account, method, target, body) => {
    expect(account).toBe("fixture");
    if (target === "/rollouts/fixture/promote") {
      expect(method).toBe("POST");
      expect(body).toEqual({ expectedReview: "reviewed" });
      promoted = true;
      return { rollout: snapshot.rollouts[0] };
    }
    expect(method).toBe("GET");
    if (target !== path) return { listings: [] };
    if (!promoted) return { rollouts: [rollout] };
    return ++postPromotionReads === 1 ? pending : snapshot;
  });
  await mount();
  await vi.waitFor(() => expect(button("Review promotion…")?.disabled).toBe(false));
  await act(async () => { button("Review promotion…").click(); });
  await act(async () => { button("Release to the rest", dialog()).click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Checking rollouts. Showing the last known pilot reports."));
  expect(root.textContent).toContain("Rollout promoted.");
  expect(root.textContent).not.toContain("Organisation-wide");
  expect(postPromotionReads).toBe(1);

  await act(async () => { failRead({ code: "unavailable", status: 503, message: "Portal is temporarily unavailable." }); });
  await vi.waitFor(() => expect(root.textContent).toContain("Showing the last known rollout state."));
  expect(root.textContent, "Confirmed promotion must not claim a refresh that has ended").not.toContain("Refreshing the current offer.");
  expect(root.textContent).toContain("Rollout promoted.");
  expect(root.textContent).not.toContain("Organisation-wide");
  expect(postPromotionReads).toBe(1);

  await act(async () => { button("Refresh rollouts").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Organisation-wide"));
  expect(root.textContent).toContain("Rollout promoted.");
  expect(root.textContent).not.toMatch(/Refreshing the current offer|Checking rollouts|last known rollout state/);
  expect(postPromotionReads).toBe(2);
  expect(posts()).toHaveLength(1);
});

it("recovers an exact promotion after reopen and rollback without replaying the write", async () => {
  fx.workspace = "acct/eng";
  const binding = "a".repeat(64);
  let offer = "pilot", wrongVersion = true, reads = 0;
  fx.request.mockImplementation(async (_account, method, target, body) => {
    expect(_account).toBe("fixture");
    if (target === "/rollouts/fixture/promote") {
      expect(method).toBe("POST");
      expect(body).toEqual({ expectedReview: binding });
      expect(fx.kv.size).toBe(1);
      offer = "broad";
      throw new Error("Confirmation response was lost.");
    }
    if (target === `/rollouts/fixture/promotion-receipt?expectedReview=${binding}`) {
      expect(method).toBe("GET"); expect(body).toBeUndefined(); reads++;
      return { promotionReceipt: { rolloutId: "fixture", orgId: "org-1", expectedReview: binding,
        toVersion: wrongVersion ? "9.0.0" : "2.0.0", promotedAt: 42 } };
    }
    if (target !== path) return { listings: [] };
    return { rollouts: [{ id: "fixture", orgId: "org-1", subject: { id: "fixture.canvas" }, toVersion: "2.0.0",
      stage: offer, promotionReceiptSupported: true, readyToPromote: offer === "pilot",
      promotionReview: offer === "pilot" ? binding : undefined, pilots: [] }] };
  });
  await mount();
  await vi.waitFor(() => expect(button("Review promotion…")?.disabled).toBe(false));
  await act(async () => { button("Review promotion…").click(); });
  await act(async () => { button("Release to the rest").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Organisation-wide"));
  expect(root.textContent).not.toContain("promotion to 2.0.0 was recorded");
  expect(posts()).toHaveLength(1);
  expect(reads).toBe(0);
  await act(async () => { render(null, root); });
  offer = "rolledBack";
  await mount();
  await vi.waitFor(() => expect(button("Check recorded promotion")?.disabled).toBe(false));
  expect(reads).toBe(0);
  await act(async () => { button("Check recorded promotion").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("hasn’t confirmed"));
  expect(root.textContent).not.toContain("Promotion to 2.0.0 was recorded");
  expect(fx.kv.size).toBe(1);
  wrongVersion = false;
  await act(async () => { button("Check recorded promotion").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Promotion to 2.0.0 was recorded"));
  expect(root.textContent).toContain("Rolled back");
  expect(reads).toBe(2);
  expect(posts()).toHaveLength(1);
  expect(fx.kv.size).toBe(0);
});

it("hides a pending promotion and drops a late receipt when the account changes", async () => {
  fx.workspace = "acct/eng";
  const binding = "b".repeat(64);
  const receipt = { rolloutId: "fixture", orgId: "org-1", expectedReview: binding, toVersion: "2.0.0", promotedAt: 42 };
  let finishCheck: ((value: { promotionReceipt: typeof receipt }) => void) | undefined;
  let offer = "pilot";
  fx.request.mockImplementation(async (account, method, target) => {
    if (method === "POST") {
      expect(account).toBe("fixture");
      offer = "broad";
      throw new Error("Lost reply.");
    }
    if (target === `/rollouts/fixture/promotion-receipt?expectedReview=${binding}`) {
      expect(account).toBe("fixture");
      return new Promise<{ promotionReceipt: typeof receipt }>(resolve => { finishCheck = resolve; });
    }
    if (target !== path) return { listings: [] };
    return { rollouts: [{ id: "fixture", orgId: "org-1", subject: { id: "fixture.canvas" }, toVersion: "2.0.0",
      stage: offer, promotionReceiptSupported: true, readyToPromote: offer === "pilot",
      promotionReview: offer === "pilot" ? binding : undefined, pilots: [] }] };
  });
  await mount();
  await vi.waitFor(() => expect(button("Review promotion…")?.disabled).toBe(false));
  await act(async () => { button("Review promotion…").click(); });
  await act(async () => { button("Release to the rest").click(); });
  await vi.waitFor(() => expect(button("Check recorded promotion")?.disabled).toBe(false));
  await act(async () => { button("Check recorded promotion").click(); });
  await vi.waitFor(() => expect(finishCheck).toBeTypeOf("function"));
  fx.account = "other"; setAccount(fx.account);
  await mount();
  await act(async () => { finishCheck?.({ promotionReceipt: receipt }); });
  expect([...root.querySelectorAll("button")].some(b => b.textContent?.trim() === "Check recorded promotion")).toBe(false);
  expect(root.textContent).not.toContain("was recorded");
  expect(fx.kv.size).toBe(1);
  fx.account = "fixture"; setAccount(fx.account);
  await mount();
  await vi.waitFor(() => expect(button("Check recorded promotion")?.disabled).toBe(false));
  expect(posts()).toHaveLength(1);
});

it("clears a refused review without automatically promoting the refreshed one", async () => {
  fx.workspace = "acct/eng";
  let binding = "c".repeat(64);
  fx.request.mockImplementation(async (_account, method, target) => {
    if (method === "POST") {
      expect(target).toBe("/rollouts/fixture/promote");
      binding = "d".repeat(64);
      throw { code: "conflict", status: 409, message: "Pilot checks changed. Review the latest checks." };
    }
    if (target !== path) return { listings: [] };
    return { rollouts: [{ id: "fixture", orgId: "org-1", subject: { id: "fixture.canvas" }, toVersion: "2.0.0",
      stage: "pilot", promotionReceiptSupported: true, readyToPromote: true, promotionReview: binding, pilots: [] }] };
  });
  await mount();
  await vi.waitFor(() => expect(button("Review promotion…")?.disabled).toBe(false));
  await act(async () => { button("Review promotion…").click(); });
  await act(async () => { button("Release to the rest").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Pilot checks changed"));
  await vi.waitFor(() => expect(button("Review promotion…")?.disabled).toBe(false));
  expect(fx.kv.size).toBe(0);
  expect(posts()).toHaveLength(1);
});

it("closes only the reviewed pending attempt after reopen without blocking another rollout", async () => {
  fx.workspace = "acct/eng";
  const expectedReview = "a".repeat(64);
  const toVersion = "2.0.0";
  const orgId = "org-1";
  let firstAttempt = "", freshAttempt = "", closes = 0, firstClosed = false, secondBroad = false;
  const witnesses: string[] = [];
  const row = (rollout: string) => [...root.querySelectorAll(".portal-list > li")].find(r => r.querySelector("h3")?.textContent === rollout)!;
  fx.request.mockImplementation(async (_account, method, target, body) => {
    if (target === path) return { rollouts: ["first", "second"].map(id => ({
      id, orgId, subject: { id }, toVersion, promotionReceiptSupported: true, promotionAttemptClosureSupported: true,
      stage: id === "second" && secondBroad ? "broad" : "pilot", readyToPromote: true, promotionReview: expectedReview, pilots: [],
    })) };
    if (target === "/rollouts/first/promote") {
      expect(method).toBe("POST"); expect(body.expectedReview).toBe(expectedReview);
      if (!firstAttempt) firstAttempt = body.attemptId; else freshAttempt = body.attemptId;
      throw new Error("Fixture dropped promotion before delivery.");
    }
    if (target === "/rollouts/second/promote") {
      expect(method).toBe("POST"); expect(body.attemptId).not.toBe(firstAttempt);
      secondBroad = true;
      return { rollout: { id: "second", orgId, toVersion, stage: "broad" },
        promotionReceipt: { rolloutId: "second", orgId, toVersion, expectedReview, promotedAt: 42 } };
    }
    if (target.startsWith("/rollouts/first/promotion-attempt")) {
      const id = method === "POST" ? body.attemptId : new URL(target, "http://127.0.0.1").searchParams.get("attemptId");
      expect(id).toBe(firstAttempt); witnesses.push(method);
      if (method === "POST") {
        expect(body).toEqual({ attemptId: firstAttempt, expectedReview, toVersion });
        closes++; firstClosed = true; throw new Error("Fixture dropped closure reply.");
      }
      return { attempt: { rolloutId: "first", orgId, attemptId: firstAttempt, expectedReview, toVersion,
        state: firstClosed ? "closed" : "unknown", decidedAt: firstClosed ? 43 : null } };
    }
    return { listings: [] };
  });
  await mount();
  await vi.waitFor(() => expect(button("Review promotion…", row("first"))?.disabled).toBe(false));
  await act(async () => { button("Review promotion…", row("first")).click(); });
  await act(async () => { button("Release to the rest").click(); });
  await vi.waitFor(() => expect(button("Check promotion attempt", row("first"))?.disabled).toBe(false));
  expect(button("Review promotion…", row("first")).disabled).toBe(true);
  await act(async () => { button("Review promotion…", row("second")).click(); });
  await act(async () => { button("Release to the rest").click(); });
  await vi.waitFor(() => expect(row("second").textContent).toContain("Organisation-wide"));
  await act(async () => { render(null, root); });
  await mount();
  await vi.waitFor(() => expect(button("Check promotion attempt", row("first"))?.disabled).toBe(false));
  expect(witnesses).toEqual([]);
  await act(async () => { button("Check promotion attempt", row("first")).click(); });
  await vi.waitFor(() => expect(button("Review closing this attempt…", row("first"))?.disabled).toBe(false));
  await act(async () => { button("Review closing this attempt…", row("first")).click(); });
  expect(closes).toBe(0);
  expect(dialog().textContent).toContain("2.0.0");
  await act(async () => { button("Close pending promotion").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("hasn’t confirmed"));
  expect(witnesses).toEqual(["GET", "POST"]);
  await act(async () => { render(null, root); });
  await mount();
  await vi.waitFor(() => expect(button("Check promotion attempt", row("first"))?.disabled).toBe(false));
  await act(async () => { button("Check promotion attempt", row("first")).click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("The offer did not change"));
  expect(witnesses).toEqual(["GET", "POST", "GET"]);
  expect(closes).toBe(1);
  expect(posts()).toHaveLength(3);
  await act(async () => { button("Review promotion…", row("first")).click(); });
  await act(async () => { button("Release to the rest").click(); });
  await vi.waitFor(() => expect(freshAttempt).toMatch(/[a-f0-9-]{36}/));
  expect(freshAttempt).not.toBe(firstAttempt);
  expect(row("second").textContent).toContain("Organisation-wide");
});

if (process.env.MINI_P89_PROMOTE_PORTAL) it("promotes the reviewed checks through real Portal Catalog", async () => {
  const url = new URL(process.env.MINI_P89_PROMOTE_PORTAL!);
  const { MINI_P89_ROLLOUT_TOKEN: token, MINI_P89_ROLLOUT_ORG: org } = process.env;
  if (!token || !org || url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) throw new Error("Expected disposable Portal.");
  fx.org = org; fx.workspace = "fixture/account-workspace";
  let reads = 0, forwardedPromotions = 0, closeWrites = 0;
  let firstAttempt: string | undefined;
  fx.request.mockImplementation((_account, method, path: string, body) => new Promise((resolve, reject) => {
    const attempt = /^\/rollouts\/[a-zA-Z0-9_-]+\/promotion-attempt(?:\?|$)/.test(path);
    const promote = method === "POST" && /^\/rollouts\/[a-zA-Z0-9_-]+\/promote$/.test(path);
    if (method === "GET" && !attempt && path !== `/orgs/${encodeURIComponent(org)}/rollouts`) { resolve({ listings: [] }); return; }
    if (method === "POST" && !attempt && !promote) { reject(new Error("Unexpected fixture mutation.")); return; }
    if (method === "GET" && attempt) reads++;
    if (promote) {
      if (!body.attemptId) { reject(new Error("Expected an exact promotion attempt.")); return; }
      if (!firstAttempt) { firstAttempt = body.attemptId; reject(new Error("Fixture withheld the first promotion.")); return; }
      if (firstAttempt === body.attemptId) { reject(new Error("Unexpected replay of closed attempt.")); return; }
      forwardedPromotions++;
    }
    if (method === "POST" && attempt) {
      if (firstAttempt !== body.attemptId) { reject(new Error("Unexpected close target.")); return; }
      closeWrites++;
    }
    const req = httpRequest(url.origin + url.pathname.replace(/\/$/, "") + path, { method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    }, res => {
      let bytes = "";
      res.setEncoding("utf8"); res.on("data", part => { bytes += part; });
      res.on("end", () => {
        try {
          const data = JSON.parse(bytes);
          if ((res.statusCode ?? 500) >= 400) reject({ ...data.error, status: res.statusCode });
          else if (method === "POST") reject(new Error("Fixture dropped confirmation."));
          else resolve(data);
        } catch (e) { reject(e); }
      });
    });
    req.setTimeout(2000, () => req.destroy(new Error("Loopback request timed out")));
    req.on("error", reject); req.end(body === undefined ? undefined : JSON.stringify(body));
  }));
  await mount();
  await vi.waitFor(() => expect(button("Review promotion…")?.disabled).toBe(false));
  await act(async () => { button("Review promotion…").click(); });
  expect(dialog().textContent).toContain("Canvas workshop publishing");
  expect(dialog().textContent).toContain("check 9");
  expect(posts()).toHaveLength(0);
  await act(async () => { button("Release to the rest").click(); });
  await vi.waitFor(() => expect(button("Check promotion attempt")?.disabled).toBe(false));
  expect(root.textContent).not.toContain("Organisation-wide");
  expect(reads).toBe(0);
  await act(async () => { button("Check promotion attempt").click(); });
  await vi.waitFor(() => expect(button("Review closing this attempt…")?.disabled).toBe(false));
  await act(async () => { button("Review closing this attempt…").click(); });
  await act(async () => { button("Close pending promotion").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("hasn’t confirmed"));
  expect(closeWrites).toBe(1);
  await act(async () => { render(null, root); });
  await mount();
  await vi.waitFor(() => expect(button("Check promotion attempt")?.disabled).toBe(false));
  expect(reads).toBe(1);
  await act(async () => { button("Check promotion attempt").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("The offer did not change"));
  expect(forwardedPromotions).toBe(0);
  await act(async () => { button("Review promotion…").click(); });
  await act(async () => { button("Release to the rest").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Organisation-wide"));
  await act(async () => { render(null, root); });
  await mount();
  await vi.waitFor(() => expect(button("Check promotion attempt")?.disabled).toBe(false));
  expect(reads).toBe(2);
  await act(async () => { button("Check promotion attempt").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Promotion to 2.0.0 was recorded"));
  expect(reads).toBe(3);
  expect(posts()).toHaveLength(3);
  expect(forwardedPromotions).toBe(1);
  expect(closeWrites).toBe(1);
});

it.skipIf(!process.env.MINI_P189_PORTAL)("pauses and resumes an exact pilot through real Portal Catalog", async () => {
  const base = new URL(process.env.MINI_P189_PORTAL ?? "");
  const { MINI_P189_ORG: org, MINI_P189_MANAGER: manager, MINI_P189_PILOT: pilot, MINI_P189_OUTSIDE: outside,
    MINI_P189_PILOT_WS: pilotWorkspace, MINI_P189_OUTSIDE_WS: outsideWorkspace, MINI_P189_ROLLOUT: id, MINI_P189_APP: app } = process.env;
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port ||
    !org || !manager || !pilot || !outside || !pilotWorkspace || !outsideWorkspace || !id || !app) {
    throw new Error("Expected a disposable Portal, rollout and scoped fixture identities.");
  }
  const list = `/orgs/${encodeURIComponent(org)}/rollouts`, route = `/rollouts/${encodeURIComponent(id)}`;
  const ws = `fixture/${pilotWorkspace}`;
  fx.org = org;
  fx.workspace = ws;
  const call = <T,>(token: string, method: string, path: string, body?: unknown) => new Promise<T>((resolve, reject) => {
    const req = httpRequest(base.origin + base.pathname.replace(/\/$/, "") + path, {
      method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    }, res => {
      let payload = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { payload += chunk; });
      res.on("error", reject);
      res.on("end", () => {
        try {
          const value = JSON.parse(payload);
          if ((res.statusCode ?? 500) < 400) resolve(value);
          else reject({ ...value.error, status: res.statusCode });
        } catch (error) { reject(error); }
      });
    });
    req.on("error", reject);
    req.setTimeout(3000, () => req.destroy(new Error("Local Portal timed out")));
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const version = async (token: string, workspace: string) => (await call<{ items: { packageId: string; version: string }[] }>(token, "GET",
    `/catalog?workspace=${encodeURIComponent(workspace)}`)).items.find(item => item.packageId === app)?.version;
  let committed = false;
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  fx.request.mockImplementation(async (account, method: string, target: string, body?: unknown) => {
    expect(account).toBe("fixture");
    if (method === "GET") return target === list ? call(manager, method, target, body) : { listings: [] };
    if (method !== "POST" || ![`${route}/pause`, `${route}/resume`].includes(target)) throw new Error("Unexpected fixture mutation");
    const response = await call<{ rollout: { id: string; stage: string; toVersion: string } }>(manager, method, target, body);
    expect(response.rollout).toMatchObject({ id, toVersion: "2.0.0", stage: target.endsWith("/pause") ? "paused" : "pilot" });
    if (target.endsWith("/pause")) { committed = true; await gate; }
    return response;
  });
  try {
    expect(await version(pilot, pilotWorkspace)).toBe("2.0.0");
    expect(await version(outside, outsideWorkspace)).toBe("1.0.0");
    await mount();
    await vi.waitFor(() => expect(root.textContent).toContain("Pilot only"));
    await act(() => { button("Pause pilot…").click(); });
    const old = button("Pause pilot", dialog());
    fx.workspace = `fixture/${outsideWorkspace}`;
    await act(() => { old.click(); });
    expect(posts()).toHaveLength(0);
    expect(await version(pilot, pilotWorkspace)).toBe("2.0.0");
    await mount();
    fx.workspace = ws;
    await mount();
    await vi.waitFor(() => expect(button("Pause pilot…").disabled).toBe(false));

    await act(() => { button("Pause pilot…").click(); });
    await act(() => { button("Pause pilot", dialog()).click(); });
    await vi.waitFor(() => expect(committed).toBe(true));
    expect(await version(pilot, pilotWorkspace)).toBe("1.0.0");
    expect(await version(outside, outsideWorkspace)).toBe("1.0.0");
    expect(root.textContent).not.toContain("Pilot paused.");
    await act(async () => { release(); await gate; });
    await vi.waitFor(() => expect(button("Resume pilot…").disabled).toBe(false));
    expect(root.textContent).toContain("Pilot paused.");

    await act(() => { button("Resume pilot…").click(); });
    await act(() => { button("Resume pilot", dialog()).click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Pilot resumed."));
    expect(await version(pilot, pilotWorkspace)).toBe("2.0.0");
    expect(await version(outside, outsideWorkspace)).toBe("1.0.0");
    expect(posts()).toEqual([
      ["fixture", "POST", `${route}/pause`, {}],
      ["fixture", "POST", `${route}/resume`, {}],
    ]);
    await act(() => render(null, root));
    await mount();
    await vi.waitFor(() => expect(root.textContent).toContain("Pilot only"));
    expect(posts()).toHaveLength(2);
  } finally { release(); }
}, 12000);

it("retries the private promotion check without promoting or enabling a new review", async () => {
  fx.workspace = "acct/eng";
  const expectedReview = "b".repeat(64);
  const saved = { rolloutId: "fixture", expectedReview, toVersion: "2.0.0" };
  fx.readKv.mockImplementationOnce(() => { throw new Error("Temporary fixture storage failure"); }).mockReturnValueOnce(saved);
  fx.request.mockImplementation(async (_account, method, target) => {
    expect(method).toBe("GET");
    if (target !== path) return { listings: [] };
    return { rollouts: [{ id: "fixture", orgId: "org-1", subject: { id: "fixture.canvas" }, toVersion: "2.0.0",
      stage: "pilot", promotionReceiptSupported: true, readyToPromote: true, promotionReview: expectedReview, pilots: [] }] };
  });
  await mount();
  await vi.waitFor(() => expect(root.textContent).toContain("Mini could not open the private promotion check"));
  expect(button("Review promotion…").disabled).toBe(true);
  const retry = button("Retry saved promotion check");
  const portalCalls = fx.request.mock.calls.length;
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Promotion to 2.0.0 is awaiting confirmation"));
  expect(button("Review promotion…").disabled).toBe(true);
  expect(fx.readKv).toHaveBeenCalledTimes(2);
  expect(fx.readKv.mock.calls[1]).toEqual(fx.readKv.mock.calls[0]);
  expect(fx.request.mock.calls).toHaveLength(portalCalls);
});

it("retries unreadable modern promotion attempts locally without enabling another promotion", async () => {
  fx.workspace = "acct/eng";
  const marker = { rolloutId: "fixture", attemptId: "00000000-0000-4000-8000-000000000001",
    expectedReview: "a".repeat(64), toVersion: "2.0.0" };
  let release!: (rows: typeof marker[]) => void;
  const delayed = new Promise<(typeof marker)[]>(resolve => { release = resolve; });
  let failed = false;
  fx.readKv.mockImplementation(key => {
    if (!key.startsWith("rollout-promotion:v2:")) return undefined;
    if (!failed) { failed = true; throw new Error("Fixture local read failed"); }
    return delayed;
  });
  fx.request.mockImplementation(async (_account, method, target) => {
    expect(method).toBe("GET");
    if (target !== path) return { listings: [] };
    return { rollouts: [{ id: "fixture", orgId: "org-1", subject: { id: "fixture.canvas" }, toVersion: "2.0.0",
      stage: "pilot", promotionReceiptSupported: true, promotionAttemptClosureSupported: true,
      readyToPromote: true, promotionReview: marker.expectedReview, pilots: [] }] };
  });
  try {
    await mount();
    await vi.waitFor(() => expect(root.textContent).toContain("Mini could not open the private promotion attempts."));
    expect(button("Review promotion…").disabled).toBe(true);
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry saved promotion attempts");
    expect(retry, "Modern promotion attempts can be rechecked in place").toBeDefined();
    const reads = () => fx.readKv.mock.calls.filter(([key]) => key.startsWith("rollout-promotion:v2:"));
    const before = fx.request.mock.calls.length;
    await act(() => { retry?.click(); retry?.click(); });
    await vi.waitFor(() => expect(reads()).toHaveLength(2));
    expect(button("Review promotion…").disabled).toBe(true);
    await act(async () => { release([marker]); await delayed; });
    await vi.waitFor(() => expect(button("Check promotion attempt")?.disabled).toBe(false));
    expect(button("Review promotion…").disabled).toBe(true);
    expect(reads()[1]).toEqual(reads()[0]);
    expect(root.textContent).not.toContain("Mini could not open the private promotion attempts.");
    expect(fx.request.mock.calls).toHaveLength(before);
    expect(fx.kv.size).toBe(0);
  } finally { release([marker]); }
});

it("shows only a neutral saved promotion status when the exact rollout leaves the list", async () => {
  fx.workspace = "acct/eng";
  const marker = { rolloutId: "fixture", attemptId: "00000000-0000-4000-8000-000000000001",
    expectedReview: "a".repeat(64), toVersion: "2.0.0" };
  const row = { id: marker.rolloutId, orgId: "org-1", subject: { id: "fixture.canvas" }, toVersion: marker.toVersion,
    stage: "pilot", promotionReceiptSupported: true, promotionAttemptClosureSupported: true,
    readyToPromote: true, promotionReview: marker.expectedReview, pilots: [] };
  const neighbor = { ...row, id: "different-rollout", subject: { id: "fixture.neighbor" } };
  let reads = 0;
  fx.readKv.mockImplementation(key => key.startsWith("rollout-promotion:v2:") ? [marker] : undefined);
  fx.request.mockImplementation(async (_account, method, target) => {
    expect(method).toBe("GET");
    if (target === "/listings/pending?org=org-1") return { listings: [] };
    if (target !== path) throw new Error("Unexpected rollout route");
    return { rollouts: [++reads === 2 ? neighbor : row] };
  });
  const text = "A saved promotion check is still on this device, but its rollout is not in the current list.";
  const controls = () => [...root.querySelectorAll("button")].filter(b => b.textContent === "Check promotion attempt");
  const { mini } = await import("./host");
  const localWrite = vi.spyOn(mini.kv as { compareExchange: NonNullable<typeof mini.kv.compareExchange> }, "compareExchange");
  try {
    await mount();
    await vi.waitFor(() => expect(controls()).toHaveLength(1));
    expect(root.textContent).not.toContain(text);
    const before = fx.readKv.mock.calls.length;
    await act(() => button("Refresh rollouts").click());
    await vi.waitFor(() => expect(root.textContent).toContain("fixture.neighbor"));
    const status = [...root.querySelectorAll('[role="status"]')].find(node => node.textContent?.includes(text));
    expect(status, "A hidden rollout must not make its saved promotion check disappear").toBeDefined();
    for (const privateValue of Object.values(marker)) expect(status?.textContent).not.toContain(privateValue);
    expect(controls()).toHaveLength(0);
    expect(fx.readKv.mock.calls).toHaveLength(before);
    await act(() => button("Refresh rollouts").click());
    await vi.waitFor(() => expect(controls()).toHaveLength(1));
    expect(root.textContent).not.toContain(text);
    expect(fx.readKv.mock.calls).toHaveLength(before);
    expect(fx.request.mock.calls.filter(([, , target]) => target === path)).toEqual(
      Array.from({ length: 3 }, () => ["fixture", "GET", path, undefined]));
    expect(fx.request.mock.calls.filter(([, , target]) => target !== path)).toEqual(
      [["fixture", "GET", "/listings/pending?org=org-1", undefined]]);
    expect(localWrite).not.toHaveBeenCalled();
  } finally { localWrite.mockRestore(); }
});

it("shows a confirmed promotion attempt even if clearing its local check fails", async () => {
  fx.workspace = "acct/eng";
  const marker = { rolloutId: "fixture", attemptId: "00000000-0000-4000-8000-000000000001",
    expectedReview: "a".repeat(64), toVersion: "2.0.0" };
  let failCleanup = false;
  let keyForAttempt = "";
  fx.readKv.mockImplementation(key => {
    if (!key.startsWith("rollout-promotion:v2:")) return undefined;
    if (!keyForAttempt) { keyForAttempt = key; fx.kv.set(key, [marker]); }
    if (failCleanup) { failCleanup = false; throw new Error("Temporary fixture storage failure"); }
    return fx.kv.get(key);
  });
  const receipts: string[] = [];
  fx.request.mockImplementation(async (_account, method, target) => {
    expect(method).toBe("GET");
    if (target === path) return { rollouts: [{ id: "fixture", orgId: "org-1", subject: { id: "fixture.canvas" }, toVersion: marker.toVersion,
      stage: "pilot", promotionReceiptSupported: true, promotionAttemptClosureSupported: true, readyToPromote: true,
      promotionReview: marker.expectedReview, pilots: [] }] };
    if (target.includes("/promotion-attempt?")) {
      receipts.push(target);
      if (receipts.length === 1) failCleanup = true;
      return { attempt: { ...marker, orgId: "org-1", state: "recorded", decidedAt: 101 } };
    }
    return { listings: [] };
  });
  await mount();
  await vi.waitFor(() => expect(button("Check promotion attempt")?.disabled).toBe(false));
  await act(() => button("Check promotion attempt").click());
  await vi.waitFor(() => expect(root.textContent).toContain("Promotion to 2.0.0 was recorded."));
  expect(root.textContent).toContain("couldn’t confirm that it cleared the saved check");
  expect(root.textContent).not.toContain("Portal hasn’t confirmed");
  expect(fx.kv.get(keyForAttempt)).toEqual([marker]);
  expect(button("Review promotion…").disabled).toBe(true);
  await act(() => button("Check promotion attempt").click());
  await vi.waitFor(() => expect(fx.kv.get(keyForAttempt)).toEqual([]));
  expect(root.textContent).not.toContain("couldn’t confirm that it cleared the saved check");
  expect(receipts).toHaveLength(2);
  expect(receipts[1]).toBe(receipts[0]);
  expect(posts()).toHaveLength(0);
});

it.each(["typed", "composing"] as const)("protects a %s pilot draft from stale Start controls until local discard", async mode => {
  const { PilotChecks } = await import("./sections/PilotChecks");
  fx.request.mockResolvedValue({ rollouts: ["canvasWorkshopPublicationV1", "browserPacketRevisionsV1"].map((capability, i) => ({
    id: `draft-pilot-${i}`, orgId: "org-1", subject: { id: `fixture.draft-${i}` }, toVersion: "2.0.0",
    portalRequirement: capability, pilots: [{ workspaceId: "fixture-ws", canReport: true, check: { revision: 3 } }],
  })) });
  await act(async () => render(h(PilotChecks, { account: "fixture", org: "org-1", workspace: "fixture-ws",
    workspaceName: "Pilot team", onClose: vi.fn() }), root));
  const starters = () => [...root.querySelectorAll("button")].filter(b => b.textContent === "Start pilot check");
  await vi.waitFor(() => expect(starters()).toHaveLength(2));
  await act(() => starters()[0]?.click());
  const note = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Pilot note"]');
  const original = note();
  if (!original) throw new Error("Missing pilot note");
  const first = starters()[0]!, second = starters()[1]!;
  const text = "Keep these observations in the first check";
  await act(async () => {
    if (mode === "composing") original.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    else {
      original.value = text;
      original.dispatchEvent(new Event("input", { bubbles: true }));
    }
    second.click(); first.click(); second.click();
  });
  expect(root.querySelector("form h3")?.textContent).toContain("fixture.draft-0");
  expect(starters().every(b => b.disabled)).toBe(true);
  const discard = button("Discard unsent draft");
  if (mode === "composing") {
    expect(discard.disabled).toBe(true);
    await act(async () => {
      original.value = text;
      original.dispatchEvent(new Event("compositionend", { bubbles: true }));
    });
  }
  expect(note()?.value).toBe(text);
  expect(root.textContent).toContain("Discard this draft before starting another pilot check.");
  expect(fx.request.mock.calls).toEqual([["fixture", "GET", path, undefined]]);
  expect(fx.readKv).not.toHaveBeenCalled();
  await act(async () => { button("Discard unsent draft").click(); });
  expect(note()).toBeNull();
  await act(async () => { starters()[1]?.click(); discard.click(); });
  expect(root.querySelector("form h3")?.textContent).toContain("fixture.draft-1");
  expect(note()?.value).toBe("");
  expect(fx.request).toHaveBeenCalledTimes(1);
  expect(fx.kv.size).toBe(0);
});

it.each(["empty","unsupported"] as const)("retires a cached %s rollout result while its current refresh is unverified", async initial => {
  const empty = { rollouts: [] };
  const populated = { rollouts:[{ id:"new-pilot", orgId:"org-1", subject:{ kind:"app", id:"fixture.new-pilot" },
    stage:"pilot", toVersion:"3.0.0", readyToPromote:false, pilots:[] }] };
  fx.request.mockImplementation(async (_account, method, url) => {
    expect(method).toBe("GET");
    if (url !== path) return { listings:[] };
    if (initial === "unsupported") throw { code:"not_found", status:404, message:"Unknown route" };
    return empty;
  });
  const absence = initial === "empty" ? "No staged rollouts" : "This Portal does not support staged rollouts.";
  await mount();
  await vi.waitFor(() => expect(root.textContent).toContain(absence));

  let refuse!: (error: unknown) => void;
  const pending = new Promise<never>((_,reject) => { refuse=reject; });
  fx.request.mockImplementationOnce(() => pending);
  try {
    await act(() => button("Refresh rollouts").click());
    expect(root.textContent, "A cached empty list cannot confirm current rollout availability").not.toContain(absence);
    expect(root.querySelector('[aria-label="Loading"]')).not.toBeNull();
    await act(() => refuse({ status:503, code:"unavailable", message:"Current rollout check unavailable." }));
    await vi.waitFor(() => expect(root.textContent).toContain("Current rollout check unavailable."));
    expect(root.textContent).not.toContain(absence);

    fx.request.mockResolvedValueOnce(populated);
    await act(() => button("Refresh rollouts").click());
    await vi.waitFor(() => expect(root.textContent).toContain("fixture.new-pilot"));
    expect(root.textContent).toContain("Target: 3.0.0");
    expect(root.textContent).not.toContain(absence);
    expect(fx.request.mock.calls.filter(([, , url]) => url === path)).toHaveLength(3);
    expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  } finally {
    refuse({ code:"unavailable", status:503, message:"Fixture released." });
  }
});

it("displays the latest saved app outcome independently of reported Portal support", async () => {
  const { PilotChecks } = await import("./sections/PilotChecks");
  const capability = "canvasWorkshopPublicationV1";
  const fixture = (id: string, check: unknown) => ({
    id, orgId:"org-1", subject:{ id:`fixture.${id}` }, toVersion:"2.0.0",
    portalRequirement:capability, pilots:[{ workspaceId:"fixture-ws", canReport:false, check }],
  });
  const observation = (status: string, workflow = capability) => ({ capability:workflow, status, portalVersion:"2.1.0" });
  fx.request.mockImplementation(async (_account, method) => {
    expect(method).toBe("GET");
    return { rollouts:[
      fixture("failed", { ok:false, revision:2, portalObservation:observation("supported") }),
      fixture("passed", { ok:true, revision:3, portalObservation:observation("unsupported") }),
      fixture("different-workflow", { ok:true, revision:4, portalObservation:observation("supported","browserPacketRevisionsV1") }),
      fixture("not-reported", null),
    ] };
  });
  await act(() => render(h(PilotChecks, { account:"fixture", org:"org-1", workspace:"fixture-ws",
    workspaceName:"Pilot team", onClose:vi.fn() }), root));
  const row = (id: string) => [...root.querySelectorAll("li")].find(li => li.querySelector("strong")?.textContent === `fixture.${id} · 2.0.0`)?.textContent;
  await vi.waitFor(() => expect(row("failed")).toBeDefined());
  expect(row("failed"), "App outcome and Portal support are different pilot results").toContain("App check: Failed");
  expect(row("failed")).toContain("Reported Portal support: Supported");
  expect(row("passed")).toContain("App check: Passed");
  expect(row("passed")).toContain("Reported Portal support: Not supported");
  expect(row("different-workflow")).toContain("App check: Passed");
  expect(row("different-workflow")).toContain("Reported Portal support: Not reported");
  expect(row("not-reported")).toContain("App check: Not reported");
  expect(row("not-reported")).toContain("Reported Portal support: Not reported");
  expect(fx.request.mock.calls.map(([, method]) => method)).toEqual(["GET"]);
});
