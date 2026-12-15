// @vitest-environment happy-dom
import { request as httpRequest } from "node:http";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearPortalGetCache, setAccount } from "./portal";
import { serviceRequestDigest } from "./serviceReceipt";
import { AgentServicesDirectory } from "./sections/AgentServicesDirectory";

const fx = vi.hoisted(() => {
  const saved = new Map<string, unknown>();
  return { request: vi.fn(), saved, kv: {
    get: vi.fn(async (key: string) => saved.get(key)),
    compareExchange: vi.fn(async (key: string, old: unknown, next: unknown) => {
      if (JSON.stringify(saved.get(key)) !== JSON.stringify(old)) return false;
      if (next === undefined) saved.delete(key); else saved.set(key, JSON.parse(JSON.stringify(next)));
      return true;
    }),
  } };
});
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: { context: { workspace: "fixture-host" }, kv: fx.kv, portal: { request: fx.request } } }));
const root = document.createElement("div");
document.body.append(root);
beforeEach(() => clearPortalGetCache());
afterEach(() => { render(null, root); setAccount(""); fx.request.mockReset(); fx.saved.clear(); fx.kv.compareExchange.mockClear(); });
const button = (s: string, surface = root) => [...surface.querySelectorAll("button")].find(b => b.textContent?.trim() === s);
async function click(s: string, surface = root) {
  await vi.waitFor(() => expect(button(s, surface), surface.textContent ?? "").toBeTruthy());
  await act(async () => { button(s, surface)?.click(); });
}
async function show(ws = "support", account = "fixture", person = "reviewer") {
  setAccount(account);
  await act(async () => { render(h(AgentServicesDirectory, { key: [ws,account,person].join("/"), account, person, workspace: ws, workspaceName: "Support", onClose: vi.fn() }), root); });
}
async function reopen(ws = "support", account = "fixture", person = "reviewer") {
  await act(async () => { render(null, root); });
  await show(ws, account, person);
}
async function fill(label: string, value: string) {
  const l = [...root.querySelectorAll("label")].find(n => n.textContent?.trim() === label);
  const input = l && document.getElementById(l.htmlFor) as HTMLTextAreaElement | HTMLInputElement | null;
  if (!input) throw new Error(`Missing ${label}`);
  await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
}

const listing = { id: "svc1", revision: 1, name: "Release review", team: { id: "eng", name: "Engineering" }, owner: { id: "lead", name: "Priya" },
  leadTimeDays: 2, requiredInputs: "Release brief", output: "Reviewed checklist", excludes: "No deployment", retired: false };
const listing2 = { ...listing, id: "svc2", name: "Accessibility review" };
const order = { id: "wo_1", status: "submitted", to: listing.team, service: listing };
const sent = () => fx.request.mock.calls.filter(c => c[1] === "POST");
function setup(send: () => unknown) {
  fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method === "GET" && path.endsWith("/agent-services")) return { offered: [listing, listing2] };
    if (method === "GET" && path.endsWith("/revisions/1")) return { listing };
    if (method === "GET" && path.includes("/receipt?")) return { state: "unconfirmed" };
    if (method === "POST" && path.endsWith("/request")) return send();
    throw new Error("Unknown fixture route");
  });
}
async function draft() {
  await click("Review Release review");
  await vi.waitFor(() => expect(root.textContent).toContain("Sending creates a work order"));
  await fill("Objective and required inputs", "Review this release brief");
  await fill("Acceptance criteria", "Return the checklist");
}

it.each(["latest", "blank", "close"] as const)("handles a %s service request before the form repaints", async action => {
  setup(() => ({ order, duplicate: false }));
  await show();
  await draft();
  const get = (label: string) => {
    const l = [...root.querySelectorAll("label")].find(n => n.textContent?.trim() === label);
    const el = l && document.getElementById(l.htmlFor);
    if (!(el instanceof HTMLTextAreaElement)) throw new Error(`Missing ${label}`);
    return el;
  };
  const change = (field: HTMLTextAreaElement, value: string) => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const objective = get("Objective and required inputs");
  const acceptance = get("Acceptance criteria");
  const send = button("Send work order");
  expect(send?.disabled).toBe(false);
  await act(async () => {
    change(objective, action === "blank" ? " " : "Review the final release brief");
    change(acceptance, "Return the verified checklist");
    if (action === "close") button("Close")?.click();
    send?.click();
    send?.click();
  });
  if (action === "latest") {
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.[3]).toMatchObject({
      objective: "Review the final release brief", acceptance: "Return the verified checklist",
    });
  } else {
    await vi.waitFor(() => expect(button("Close")?.disabled).toBe(false));
    expect(sent()).toHaveLength(0);
    expect(fx.kv.compareExchange).not.toHaveBeenCalled();
  }
});


it("requires a fresh directory before reopening service management after a failed refresh", async () => {
  let reads = 0;
  fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method !== "GET" || !path.endsWith("/agent-services")) throw new Error("Unexpected Portal operation");
    if (++reads === 2) throw new Error("Directory temporarily unavailable");
    return { offered: [], canManage: true, managed: [], requesterTeams: [] };
  });
  await show();
  await vi.waitFor(() => expect(button("Manage services")?.disabled).toBe(false));
  await click("Refresh directory");
  await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent ?? "").toContain("Directory temporarily unavailable"));
  expect(button("Manage services")).toBeUndefined();
  await click("Refresh directory");
  await vi.waitFor(() => expect(button("Manage services")?.disabled).toBe(false));
  expect(reads).toBe(3);
  expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
});

it("compares descriptions without writing and checks an uncertain request with its original key", async () => {
  let tries = 0;
  setup(() => { if (tries++ === 0) throw { message: "Connection reset", code: "network_error" }; return { order, duplicate: true }; });
  await show();
  await vi.waitFor(() => expect(root.textContent).toContain("Accessibility review"));
  expect(root.textContent).toContain("No deployment");
  await draft();
  expect(sent()).toHaveLength(0);
  await click("Send work order");
  await vi.waitFor(() => expect(root.textContent).toContain("did not confirm"));
  const stored = JSON.stringify([...fx.saved.values()]);
  expect(stored).not.toContain("Review this release brief");
  expect(stored).not.toContain("Return the checklist");
  await reopen();
  await click("Check request status");
  await vi.waitFor(() => expect(root.textContent).toContain("original send could still arrive"));
  expect(sent()).toHaveLength(1);
  await click("Review retry");
  await vi.waitFor(() => expect(root.textContent).toContain("Enter the original objective"));
  await fill("Objective and required inputs", "Different objective");
  await fill("Acceptance criteria", "Return the checklist");
  await click("Retry exact request");
  await vi.waitFor(() => expect(root.textContent).toContain("don’t match the original request"));
  expect(sent()).toHaveLength(1);
  await fill("Objective and required inputs", "Review this release brief");
  await click("Retry exact request");
  await vi.waitFor(() => expect(root.textContent).toContain("Awaiting team acceptance"));
  expect(sent()).toHaveLength(2);
  expect(sent()[0]).toEqual(sent()[1]);
  expect(sent()[0]?.[2]).toBe("/workspaces/support/agent-services/svc1/revisions/1/request");
});

it("keeps the saved work-order receipt when Keep and an old Discard arrive together", async () => {
  setup(() => { throw new Error("Fixture lost the reply"); });
  await show();
  await draft();
  await click("Send work order");
  await vi.waitFor(() => expect(root.textContent).toContain("did not confirm"));
  const original = [...fx.saved.entries()];
  expect(original).toHaveLength(1);
  await click("Discard local receipt");
  const keep = button("Keep receipt");
  const previous = button("Discard receipt");
  if (!keep || !previous) throw new Error("Missing receipt review");
  const writes = fx.kv.compareExchange.mock.calls.length;
  await act(async () => { keep.click(); previous.click(); });
  await vi.waitFor(() => expect(button("Close")?.disabled).toBe(false));

  expect(fx.kv.compareExchange).toHaveBeenCalledTimes(writes);
  expect([...fx.saved.entries()]).toEqual(original);
  expect(button("Check request status")).toBeDefined();
  await click("Discard local receipt");
  await click("Discard receipt");
  await vi.waitFor(() => expect(root.textContent).toContain("Local receipt cleared"));
  expect(fx.saved.size).toBe(0);
  expect(fx.kv.compareExchange).toHaveBeenCalledTimes(writes + 1);
  expect(sent()).toHaveLength(1);
});

it.each([false, true])("does not send from a stale retry pane after another pane clears the receipt (replacement: %s)", async replace => {
  setup(() => { throw { message: "Connection reset", code: "network_error" }; });
  await show(); await draft(); await click("Send work order");
  await vi.waitFor(() => expect(root.textContent).toContain("did not confirm"));
  const original = sent()[0];
  await click("Check request status");
  await click("Review retry");
  await vi.waitFor(() => expect(root.textContent).toContain("Enter the original objective"));
  await fill("Objective and required inputs", "Review this release brief");
  await fill("Acceptance criteria", "Return the checklist");

  const other = document.createElement("div");
  document.body.append(other);
  try {
    await act(async () => { render(h(AgentServicesDirectory, {
      account: "fixture", person: "reviewer", workspace: "support", workspaceName: "Support", onClose: vi.fn(),
    }), other); });
    await click("Discard local receipt", other);
    await click("Discard receipt", other);
    await vi.waitFor(() => expect(other.textContent).toContain("Local receipt cleared"));
    expect(fx.saved.size).toBe(0);
    if (replace) {
      // Simulate another pane's already-saved receipt for the same listing, but a different request.
      const receiptKey = fx.kv.compareExchange.mock.calls[0]?.[0] as string;
      const previous = fx.kv.compareExchange.mock.calls[0]?.[2] as Record<string, unknown>;
      const key = "another-request-key";
      const digest = await serviceRequestDigest("A different release brief", "A new checklist", key);
      fx.saved.set(receiptKey, { ...previous, key, digest });
    }

    await click("Retry exact request");
    await vi.waitFor(() => expect(button("Close")?.disabled).toBe(false));
    expect(sent()).toEqual([original]);
    expect(root.textContent).toContain("The saved request changed");
    expect(button("Retry exact request")).toBeUndefined();
    expect(root.textContent).not.toContain("Enter the original objective");
    expect(fx.saved.size).toBe(replace ? 1 : 0);
    expect(!!button("Check request status")).toBe(replace);
  } finally {
    await act(async () => { render(null, other); });
    other.remove();
  }
});

it("fails closed when the private receipt cannot be saved", async () => {
  setup(() => ({ order, duplicate: false }));
  fx.kv.compareExchange.mockRejectedValueOnce(new Error("Local receipt storage failed"));
  await show(); await draft(); await click("Send work order");
  await vi.waitFor(() => expect(root.textContent).toContain("Local receipt storage failed"));
  expect(sent()).toHaveLength(0);
  expect(fx.saved.size).toBe(0);
});

it("clears a stale preview without substituting the latest revision", async () => {
  setup(() => { throw { status: 409, code: "conflict", message: "This service has a newer listing." }; });
  await show(); await draft(); await click("Send work order");
  await vi.waitFor(() => expect(root.textContent).toContain("newer listing"));
  expect(button("Send work order")).toBeUndefined();
  expect(sent()).toHaveLength(1);
  expect(button("Refresh directory")?.disabled).toBe(false);
});

const portal = process.env.MINI_P61_LOOPBACK;
/** The fields these loopback tests read from the fixture Portal's answers. */
type FixtureReply = { order: { id: string }; offered: { id: string; name: string; revision: number }[]; sent: unknown[] };
function testPortal(url: string) {
  const uri = new URL(url);
  if (uri.protocol !== "http:" || uri.hostname !== "127.0.0.1" || !uri.port) throw new Error("A disposable loopback Portal is required");
  return <T = FixtureReply>(token: string, method: string, path: string, data?: unknown) => new Promise<T>((resolve, reject) => {
    const payload = data === undefined ? undefined : JSON.stringify(data);
    const req = httpRequest(uri.origin + uri.pathname.replace(/\/$/, "") + path, { method,
      headers: { authorization: `Bearer ${token}`, ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}) },
    }, res => {
      let value = "";
      res.setEncoding("utf8"); res.on("data", part => { value += part; });
      res.on("end", () => { try { const json = JSON.parse(value); (res.statusCode ?? 500) < 400 ? resolve(json) : reject({ ...json.error, status: res.statusCode }); } catch (e) { reject(e); } });
    });
    req.setTimeout(2000, () => req.destroy(new Error("Fixture timed out")));
    req.on("error", reject); req.end(payload);
  });
}
if (portal) it("submits the selected listing from Portal and reads the immutable revision as the provider", async () => {
  const call = testPortal(portal);
  const { MINI_P61_REQUESTER: requester, MINI_P61_PROVIDER: provider, MINI_P61_FROM: from } = process.env;
  if (!requester || !provider || !from) throw new Error("Fixture accounts and workspace are required");
  let recorded: string | undefined;
  fx.request.mockImplementation(async (_account: string, method: string, path: string, body: unknown) => {
    const reply = await call(requester, method, path, body);
    if (method === "POST" && path.endsWith("/request")) {
      recorded = reply.order.id;
      throw { code: "network_error", message: "Fixture discarded receipt after commit" };
    }
    return reply;
  });
  await show(from);
  await vi.waitFor(() => expect(root.textContent).toContain("Accessibility review"));
  await draft();
  expect(root.textContent).toContain("does not start an Agent");
  await click("Send work order");
  await vi.waitFor(() => expect(root.textContent).toContain("did not confirm"));
  const savedReceipt = JSON.stringify([...fx.saved.values()]);
  expect(savedReceipt).not.toContain("Review this release brief");
  expect(savedReceipt).not.toContain("Return the checklist");
  expect(recorded).toBeTruthy();
  const providerWorkspace = process.env.MINI_P61_TO;
  const path = sent()[0]?.[2] as string;
  const [, idOfService] = /agent-services\/([^/]+)\/revisions/.exec(path) ?? [];
  await call(provider, "POST", `/workspaces/${providerWorkspace}/agent-services/${idOfService}/retire`, { expectedRevision: 1 });
  await reopen(from, "fixture", "another-person");
  await vi.waitFor(() => expect(root.textContent).toContain("Accessibility review"));
  expect(button("Check request status")).toBeUndefined();
  await reopen(from, "other-account", "another-person");
  await vi.waitFor(() => expect(root.textContent).toContain("Accessibility review"));
  expect(button("Check request status")).toBeUndefined();
  expect(fx.request.mock.calls.filter(c => c[0] === "other-account" && c[2].includes("/receipt?"))).toHaveLength(0);
  await reopen(from);
  await click("Check request status");
  await vi.waitFor(() => expect(root.textContent).toContain("Awaiting team acceptance"));
  const id = root.querySelector('[role="status"] code')?.textContent;
  expect(id).toBe(recorded);
  expect(fx.saved.size).toBe(0);
  const { order: saved } = await call(provider, "GET", `/work-orders/${id}`);
  expect(saved).toMatchObject({ objective: "Review this release brief", acceptance: "Return the checklist", status: "submitted", agent: null,
    service: { name: "Release review", revision: 1 } });
  expect(sent()).toHaveLength(1);
});

async function newListing() {
  await click("Manage services");
  await click("New service listing");
  await fill("Service name", "Design review");
  await fill("Required inputs", "A draft and access requirements");
  await fill("Expected output", "Written design review");
  await fill("Lead time in days", "3");
  await fill("What this service does not take", "No deployment");
  const support = [...root.querySelectorAll("label")].find(l => l.textContent?.trim() === "Support")?.querySelector("input");
  if (!support) throw new Error("Support audience missing");
  await act(async () => { support.click(); });
}

it("requires explicit lead publication after audience selection", async () => {
  fx.request.mockImplementation(async (_account, method) => method === "GET"
    ? { offered: [], managed: [], canManage: true, requesterTeams: [{ id: "support", name: "Support" }] }
    : { listing: { ...listing, name: "Design review" } });
  await show("eng");
  await newListing();
  expect(sent()).toHaveLength(0);
  await click("Publish listing");
  await vi.waitFor(() => expect(root.textContent).toContain("Listing published"));
  expect(sent()).toEqual([["fixture", "POST", "/workspaces/eng/agent-services", {
    name: "Design review", requiredInputs: "A draft and access requirements", output: "Written design review",
    excludes: "No deployment", requesterWorkspaceIds: ["support"], leadTimeDays: 3,
  }]]);
});

it("publishes a service only to the latest audience when checkboxes change before repaint", async () => {
  fx.request.mockImplementation(async (_account, method) => method === "GET"
    ? { offered: [], managed: [], canManage: true, requesterTeams: [{ id: "support", name: "Support" }, { id: "design", name: "Design" }] }
    : { listing: { ...listing, name: "Design review" } });
  await show("eng");
  await newListing();
  const checkbox = (name: string) => [...root.querySelectorAll("label")]
    .find(label => label.textContent?.trim() === name)?.querySelector("input");
  const publish = button("Publish listing");
  if (!publish || publish.disabled) throw new Error("Missing enabled publish control");
  await act(async () => {
    checkbox("Support")?.click();
    checkbox("Design")?.click();
    publish.click();
  });
  expect(sent()).toHaveLength(1);
  expect(sent()[0]?.[3]).toMatchObject({ requesterWorkspaceIds: ["design"] });
});

it("requires reloading a stale edit instead of retrying it", async () => {
  fx.request.mockImplementation(async (_account, method) => {
    if (method === "GET") return { offered: [], managed: [{ ...listing, canRevise: true, requesterWorkspaceIds: ["support"] }],
      canManage: true, requesterTeams: [{ id: "support", name: "Support" }] };
    throw { status: 409, code: "conflict", message: "This listing changed or retired." };
  });
  await show("eng");
  await click("Manage services");
  await click("Edit Release review");
  await fill("Service name", "New title");
  await click("Publish new revision");
  await vi.waitFor(() => expect(root.textContent).toContain("Check the current listings"));
  expect(button("Publish new revision")?.disabled).toBe(true);
  expect(fx.request.mock.calls.filter(call => call[1] === "PUT")).toHaveLength(1);
});

it("does not infer a clean ownership handoff when the older Portal has only order counts", async () => {
  fx.request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/stewardship")) return { transfer: null, revision: 1, nominees: [],
      impact: { awaitingDecision: 0, accepted: 1, existingWorkChanges: false } };
    return { offered: [], managed: [{ ...listing, canRevise: true, requesterWorkspaceIds: ["support"] }],
      canManage: true, requesterTeams: [{ id: "support", name: "Support" }] };
  });
  await show("eng");
  await click("Manage services");
  await click("Listing ownership: Release review");
  const panel = () => root.querySelector('[aria-label="Linked work review"]')?.textContent;
  await vi.waitFor(() => expect(panel()).toContain("Linked work review is unavailable."));
  expect(panel()).not.toContain("Assignment review: 0");
  expect(sent()).toHaveLength(0);
});

it.each(["direct", "recovered", "changed scope"] as const)(
  "P3743 keeps the verified ownership decision apart from the listing refresh (%s)", async mode => {
    const directoryPath = "/workspaces/eng/agent-services";
    const stewardshipPath = `${directoryPath}/svc1/stewardship`;
    const offer = {
      id: "offer1", serviceId: "svc1", workspaceId: "eng", listingRevision: 1, fromUserId: "lead", toUserId: "reviewer", state: "offered",
    };
    const recorded = { ...offer, state: "accepted", acceptedRevision: 2 };
    const managed = { ...listing, canRevise: true, requesterWorkspaceIds: ["support"] };
    const directory = (revision = 1) => ({ offered: [], canManage: true, requesterTeams: [],
      managed: [{ ...managed, revision, owner: revision === 1 ? managed.owner : { id: "reviewer", name: "New fixture owner" } }],
    });
    const known = "Portal recorded acceptance of this ownership offer.";
    let failRefresh!: (e: Error) => void;
    const held = new Promise<never>((_resolve, reject) => { failRefresh = reject; });
    let lists = 0;
    fx.request.mockImplementation(async (account, method, path) => {
      if (account === "other-account" && method === "GET" && path === directoryPath) return directory();
      expect(account).toBe("fixture");
      if (method === "GET" && path === directoryPath) {
        if (++lists === 2) return held;
        return directory(lists < 4 ? 1 : 2);
      }
      if (method === "GET" && path === stewardshipPath) return {
        transfer: offer, revision: 1, nominees: [], stale: false, canAccept: true,
        impact: { awaitingDecision: 1, accepted: 2, existingWorkChanges: false },
      };
      if (method === "POST" && path === `${stewardshipPath}/offer1/accept`) {
        if (mode === "recovered") throw { code: "network_error", message: "Fixture lost the reply" };
        return { transfer: recorded };
      }
      if (method === "GET" && path === `${stewardshipPath}/offer1`) return { transfer: recorded };
      throw new Error("Unexpected fixture request");
    });
    await show("eng");
    await click("Manage services");
    await click("Listing ownership: Release review");
    await vi.waitFor(() => expect(button("Accept listing ownership")?.disabled).toBe(false));
    await click("Accept listing ownership");
    if (mode === "recovered") {
      await vi.waitFor(() => expect(root.textContent).toContain("Fixture lost the reply"));
      expect(root.textContent).not.toContain(known);
      await click("Check ownership decision");
    }
    await vi.waitFor(() => expect(lists).toBe(2));
    try {
      expect(root.textContent, "A verified decision must be visible before the listing refresh").toContain(known);
      expect(button("New service listing")?.disabled).toBe(true);
      expect(button("Edit Release review")?.disabled).toBe(true);
      expect(button("Check ownership decision")).toBeUndefined();
      if (mode === "changed scope") {
        await show("eng", "other-account", "another-reviewer");
        await click("Manage services");
        expect(root.textContent).not.toContain(known);
      }
    } finally {
      await act(() => { failRefresh(new Error("Fixture listing read interrupted")); });
    }
    expect(sent()).toEqual([["fixture", "POST", `${stewardshipPath}/offer1/accept`, {}]]);
    expect(fx.saved.size).toBe(0);
    if (mode === "changed scope") {
      expect(root.textContent).not.toContain(known);
      expect(root.textContent).not.toContain("Mini couldn’t refresh the listings.");
      return;
    }
    await vi.waitFor(() => expect(button("Reload listings")?.disabled).toBe(false));
    expect(root.textContent).toContain("Mini couldn’t refresh the listings.");
    expect(root.textContent).toContain(known);
    expect(button("Edit Release review")?.disabled).toBe(true);
    await click("Reload listings");
    await vi.waitFor(() => expect(lists).toBe(3));
    await vi.waitFor(() => expect(button("Reload listings")?.disabled).toBe(false));
    expect(root.textContent).toContain(known);
    expect(button("Edit Release review")?.disabled).toBe(true);
    await click("Reload listings");
    await vi.waitFor(() => expect(root.textContent).toContain("New fixture owner"));
    expect(root.textContent).toContain(known);
    expect(button("Edit Release review")?.disabled).toBe(false);
    expect(sent()).toHaveLength(1);
    expect(fx.request.mock.calls.filter(([, method, path]) => method === "GET" && path === `${stewardshipPath}/offer1`))
      .toHaveLength(mode === "recovered" ? 1 : 0);
  },
);

if (portal) it("publishes, revises and retires an offer through the rendered lead controls", async () => {
  const call = testPortal(portal);
  const { MINI_P61_REQUESTER: requester, MINI_P61_PROVIDER: provider, MINI_P61_FROM: support, MINI_P61_TO: eng } = process.env;
  if (!requester || !provider || !support || !eng) throw new Error("Fixture accounts and workspaces are required");
  fx.request.mockImplementation((_account: string, method: string, path: string, body: unknown) => call(provider, method, path, body));
  const dir = `/workspaces/${support}/agent-services`;
  const offered = async () => (await call(requester, "GET", dir)).offered as { id: string; name: string; revision: number }[];
  await show(eng);
  await newListing();
  expect((await offered()).some(item => item.name === "Design review")).toBe(false);
  await click("Publish listing");
  await vi.waitFor(() => expect(root.textContent).toContain("Listing published"));
  const first = (await offered()).find(item => item.name === "Design review");
  expect(first?.revision).toBe(1);
  await click("Edit Design review");
  await fill("Service name", "Design and usability review");
  await click("Publish new revision");
  await vi.waitFor(() => expect(button("Retire Design and usability review")).toBeTruthy());
  expect((await offered()).find(item => item.id === first?.id)).toMatchObject({ name: "Design and usability review", revision: 2 });
  await click("Retire Design and usability review");
  expect((await offered()).some(item => item.id === first?.id)).toBe(true);
  await click("Confirm retirement");
  await vi.waitFor(() => expect(root.textContent).toContain("Listing retired"));
  expect((await offered()).some(item => item.id === first?.id)).toBe(false);
  expect((await call(requester, "GET", `/workspaces/${support}/work-orders`)).sent).toHaveLength(1);
});

if (portal) it("changes listing ownership only after a different lead accepts the exact offer in Portal", async () => {
  const call = testPortal(portal);
  const { MINI_P61_PROVIDER: provider, MINI_P61_REQUESTER: requester, MINI_P61_FROM: support, MINI_P61_TO: eng,
    MINI_P65_PROVIDER_ID: sender, MINI_P65_RECIPIENT: recipient, MINI_P65_RECIPIENT_ID: nominee,
    MINI_P147_OPERATOR: operator, MINI_P147_ORG: org } = process.env;
  if (!provider || !requester || !support || !eng || !sender || !recipient || !nominee) throw new Error("Missing fixture leads");
  const directory = `/workspaces/${support}/agent-services`;
  const readListing = async () => (await call(requester, "GET", directory)).offered.find((row: { name: string }) => row.name === "Ownership review");
  const first = await readListing();
  if (!first) throw new Error("The fixture Portal lists no Ownership review");
  const { order } = await call(requester, "POST", `${directory}/${first.id}/revisions/1/request`,
    { objective: "Review this existing release", acceptance: "Provide a checklist", key: "stewardship-existing" });
  await call(provider, "POST", `/work-orders/${order.id}/accept`, {});
  const timeline = `/work-orders/${order.id}/timeline`;
  if (!operator || !org) throw new Error("Missing isolated fixture operator.");
  const { pool } = await call<{ pool: { id: string } }>(operator, "POST", `/orgs/${org}/compute/pools`, { name: "Review fixture", maxQueue: 5 });
  await call(operator, "PUT", `/compute/pools/${pool.id}/grants`, { team: org, maxConcurrent: 1, maxQueued: 5 });
  const dispatch = `/work-orders/${order.id}/fixture-dispatch`;
  const draft = { poolId: pool.id, fixtureId: "three-counts-v1" };
  const staged = await call<{ reviewBinding: string }>(provider, "POST", `${dispatch}-preview`, draft);
  await call(provider, "POST", dispatch, { requestId: "rendered-stewardship-fixture", reviewBinding: staged.reviewBinding, draft });
  const getDispatch = async () => (await call<{ fixtureDispatch: { state: string } }>(requester, "GET", timeline)).fixtureDispatch;
  const dispatchBefore = await getDispatch();
  expect(dispatchBefore.state).toBe("queued");
  let mismatchReceipt = false;
  let staleReview = false;
  let dropBeforeAcceptance = true;
  fx.request.mockImplementation(async (account, method, path, body) => {
    if (dropBeforeAcceptance && method === "POST" && path.includes("/stewardship/") && path.endsWith("/accept")) {
      dropBeforeAcceptance = false;
      throw { code: "network_error", message: "Fixture lost the acceptance before Portal received it" };
    }
    const reply = await call(account === "receiver" ? recipient : provider, method, path, body);
    if (method === "POST" && path.endsWith("/stewardship")) throw { code: "network_error", message: "Fixture lost the offer response" };
    if (method === "POST" && path.includes("/stewardship/") && path.endsWith("/accept")) {
      throw { code: "network_error", message: "Fixture lost the acceptance response" };
    }
    if (staleReview && method === "GET" && path.endsWith("/stewardship")) {
      return { ...reply, stale: true, canAccept: false };
    }
    if (mismatchReceipt && method === "GET" && path.includes("/stewardship/")) {
      return { transfer: { id: "another-offer" } };
    }
    return reply;
  });
  await show(eng, "sender", sender);
  await click("Manage services");
  await click("Listing ownership: Ownership review");
  await vi.waitFor(() => expect(root.textContent).toContain("0 awaiting a decision, 1 accepted"));
  const review = () => root.querySelector('[aria-label="Linked work review"]')?.textContent;
  expect(review()).toContain("Accepted orders checked: 1");
  expect(review()).toContain("Assignment review: 0");
  expect(review()).toContain("Known execution review: 1");
  expect(review()).toContain("Mini does not observe private Agent runs.");
  expect(review()).not.toContain(pool.id);
  expect(await getDispatch()).toEqual(dispatchBefore);
  expect(root.textContent).toContain("Existing work orders, runs, approvals and permissions stay as they are.");
  expect(sent()).toHaveLength(0);
  const select = root.querySelector<HTMLSelectElement>('section[aria-label="Listing ownership"] select');
  if (!select) throw new Error("Eligible nominee picker missing");
  expect([...select.options].map(option => option.value)).toEqual(["", nominee]);
  await act(async () => { select.value = nominee; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await click("Send ownership offer");
  await vi.waitFor(() => expect(root.textContent).toContain("Fixture lost the offer response"));
  expect(button("Send ownership offer")?.disabled).toBe(true);
  await click("Reload listings");
  await vi.waitFor(() => expect(button("Listing ownership: Ownership review")?.disabled).toBe(false));
  await click("Listing ownership: Ownership review");
  await vi.waitFor(() => expect(root.textContent).toContain("Waiting for the nominated teammate to accept."));
  expect(button("Accept listing ownership")).toBeUndefined();
  expect(await readListing()).toMatchObject({ revision: 1, owner: { id: sender } });
  expect(sent()).toHaveLength(1);

  await reopen(eng, "receiver", nominee);
  await click("Manage services");
  await click("Listing ownership: Ownership review");
  await click("Accept listing ownership");
  await vi.waitFor(() => expect(root.textContent).toContain("Fixture lost the acceptance before Portal received it"));
  expect(button("Accept listing ownership")?.disabled).toBe(true);
  expect(await readListing()).toMatchObject({ revision: 1, owner: { id: sender } });
  const acceptPath = String(sent().at(-1)?.[2]);
  await reopen(eng, "receiver", nominee);
  await click("Manage services");
  await click("Check ownership decision");
  await vi.waitFor(() => expect(root.textContent).toContain("this offer as open"));
  expect(sent()).toHaveLength(2);
  await click("Review original decision");
  expect(sent()).toHaveLength(2);
  staleReview = true;
  await click("Confirm original acceptance");
  await vi.waitFor(() => expect(root.textContent).toContain("The offer changed or is no longer available to you"));
  expect(sent()).toHaveLength(2);
  staleReview = false;
  await click("Check ownership decision");
  await click("Review original decision");
  await click("Confirm original acceptance");
  await vi.waitFor(() => expect(root.textContent).toContain("Fixture lost the acceptance response"));
  expect(sent()).toHaveLength(3);
  expect(sent().at(-1)?.[2]).toBe(acceptPath);
  expect(acceptPath).toMatch(/\/stewardship\/[^/]+\/accept$/);
  await reopen(eng, "sender", sender);
  await click("Manage services");
  expect(button("Check ownership decision")).toBeUndefined();
  await reopen(eng, "receiver", nominee);
  await click("Manage services");
  mismatchReceipt = true;
  await click("Check ownership decision");
  await vi.waitFor(() => expect(root.textContent).toContain("did not confirm this exact ownership offer"));
  expect(sent()).toHaveLength(3);
  expect(fx.saved.size).toBe(1);
  mismatchReceipt = false;
  await click("Check ownership decision");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal recorded acceptance of this ownership offer"));
  expect(fx.saved.size).toBe(0);
  expect(fx.request.mock.calls).toContainEqual(["receiver", "GET", acceptPath.replace(/\/accept$/, ""), undefined]);
  expect(await readListing()).toMatchObject({ revision: 2, owner: { id: nominee } });
  expect(await getDispatch()).toEqual(dispatchBefore);
  const unchanged = await call(requester, "GET", `/work-orders/${order.id}`);
  expect(unchanged.order).toMatchObject({ status: "accepted", owner: { id: sender }, service: { revision: 1 }, agent: null });
  expect(sent()).toHaveLength(3);
});

it("keeps a replacement local receipt visible in the status after the original work order is recorded", async () => {
  const newerKey = "42abcdef-aaaa-bbbb-cccc-000000000001";
  setup(() => {
    const [saved] = fx.saved.entries();
    if (!saved) throw new Error("Expected original receipt");
    fx.saved.set(saved[0], { ...saved[1] as object, key: newerKey });
    return { order, duplicate: false };
  });
  await show();
  await draft();
  await click("Send work order");
  await vi.waitFor(() => expect(root.textContent).toContain("Work order recorded."));
  await vi.waitFor(() => expect(root.textContent).toContain("Another local receipt is still saved. Reopen the directory to check it."));
  expect([...fx.saved.values()]).toEqual([expect.objectContaining({ key: newerKey })]);
  expect(sent()).toHaveLength(1);
});

it("checks a newly recorded service order without reusing a cached unconfirmed receipt", async () => {
  let recorded = false;
  fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method === "GET" && path.endsWith("/agent-services")) return { offered: [listing] };
    if (method === "GET" && path.endsWith("/revisions/1")) return { listing };
    if (method === "GET" && path.includes("/receipt?")) return recorded ? { state: "recorded", order } : { state: "unconfirmed" };
    if (method === "POST" && path.endsWith("/request")) throw { code: "network_error", message: "Fixture lost reply" };
    throw new Error("Unknown fixture route");
  });
  await show();
  await draft();
  await click("Send work order");
  await vi.waitFor(() => expect(button("Check request status")?.disabled).toBe(false));
  await click("Check request status");
  await vi.waitFor(() => expect(root.textContent).toContain("No recorded order is visible yet"));
  expect(fx.saved.size).toBe(1);
  recorded = true;
  await click("Check request status");
  await vi.waitFor(() => expect(root.textContent).toContain("Work order recorded."));
  expect(root.textContent).toContain(order.id);
  expect(fx.saved.size).toBe(0);
  expect(sent()).toHaveLength(1);
  const reads = fx.request.mock.calls.filter(([, method, path]) => method === "GET" && path.includes("/receipt?"));
  expect(reads).toHaveLength(2);
  expect(reads[1]).toEqual(reads[0]);
});

it("keeps the unsent work order on Refresh until its current draft is deliberately discarded", async () => {
  setup(() => { throw new Error("No work order should be sent"); });
  await show();
  await draft();
  const reads = () => fx.request.mock.calls.length;
  const before = reads();
  const journalReads = fx.kv.get.mock.calls.length;
  const fields = () => [...root.querySelectorAll("textarea")].map(field => field.value);
  await click("Refresh directory");
  await vi.waitFor(() => expect(button("Keep editing")).toBeDefined());
  expect(fields()).toEqual(["Review this release brief", "Return the checklist"]);
  expect(reads()).toBe(before);
  expect(fx.kv.get.mock.calls).toHaveLength(journalReads);
  const retired = button("Discard draft and refresh");
  await act(() => {
    button("Keep editing")?.click();
    retired?.click();
  });
  expect(reads()).toBe(before);
  expect(fields()).toEqual(["Review this release brief", "Return the checklist"]);
  await click("Refresh directory");
  const oldDraft = button("Discard draft and refresh");
  expect(oldDraft).toBeDefined();
  const acceptance = root.querySelectorAll("textarea")[1];
  if (!acceptance) throw new Error("Missing acceptance field");
  await act(() => {
    acceptance.value = "Return a new checklist";
    acceptance.dispatchEvent(new Event("input", { bubbles: true }));
    oldDraft?.click();
  });
  expect(reads()).toBe(before);
  expect(fields()).toEqual(["Review this release brief", "Return a new checklist"]);
  await click("Refresh directory");
  await act(() => {
    const discard = button("Discard draft and refresh");
    discard?.click(); discard?.click();
  });
  await vi.waitFor(() => expect(button("Review Release review")?.disabled).toBe(false));
  expect(fields()).toEqual([]);
  expect(fx.request.mock.calls.slice(before).map(([, method, path]) => [method, path])).toEqual([
    ["GET", "/workspaces/support/agent-services"],
  ]);
  expect(sent()).toHaveLength(0);
  expect(fx.kv.compareExchange).not.toHaveBeenCalled();
});

it("keeps an unsent service request on Close and Escape until exact discard", async () => {
  setup(() => { throw new Error("No work order should be sent"); });
  const closed = vi.fn();
  setAccount("fixture");
  await act(() => render(h(AgentServicesDirectory, { account: "fixture", person: "reviewer", workspace: "support",
    workspaceName: "Support", onClose: closed }), root));
  await draft();
  const requests = fx.request.mock.calls.length;
  const journalReads = fx.kv.get.mock.calls.length;
  const fields = () => [...root.querySelectorAll("textarea")].map(field => field.value);
  const send = button("Send work order");
  await act(() => { button("Close")?.click(); send?.click(); });
  expect(closed, "Closing the directory must not silently discard a staged service request").not.toHaveBeenCalled();
  expect(fields()).toEqual(["Review this release brief", "Return the checklist"]);
  expect(send?.disabled).toBe(true);
  const old = button("Discard draft and close");
  expect(old).toBeDefined();
  await act(() => { button("Keep editing")?.click(); old?.click(); });
  expect(closed).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(button("Send work order")?.disabled).toBe(false));

  await act(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  expect(button("Discard draft and close")).toBeDefined();
  const replaced = button("Discard draft and close");
  const acceptance = root.querySelectorAll("textarea")[1];
  if (!acceptance) throw new Error("Missing acceptance field");
  await act(() => {
    acceptance.value = "Return the updated checklist";
    acceptance.dispatchEvent(new Event("input", { bubbles: true }));
    replaced?.click();
  });
  expect(closed).not.toHaveBeenCalled();
  expect(fields()).toEqual(["Review this release brief", "Return the updated checklist"]);

  await click("Close");
  await act(() => {
    const discard = button("Discard draft and close");
    discard?.click(); discard?.click();
  });
  expect(closed).toHaveBeenCalledTimes(1);
  expect(fx.request.mock.calls).toHaveLength(requests);
  expect(fx.kv.get.mock.calls).toHaveLength(journalReads);
  expect(fx.kv.compareExchange).not.toHaveBeenCalled();
});

it("closes a service directory without a draft immediately", async () => {
  setup(() => { throw new Error("No work order should be sent"); });
  const closed = vi.fn();
  setAccount("fixture");
  await act(() => render(h(AgentServicesDirectory, { account: "fixture", person: "reviewer", workspace: "support",
    workspaceName: "Support", onClose: closed }), root));
  await vi.waitFor(() => expect(button("Review Release review")?.disabled).toBe(false));
  await click("Close");
  expect(closed).toHaveBeenCalledTimes(1);
  expect(button("Discard draft and close")).toBeUndefined();
  expect(sent()).toHaveLength(0);
});

it("keeps the service directory retryable when Portal did not return an offered list", async () => {
  fx.request.mockResolvedValueOnce({ canManage: true, managed: [] })
    .mockResolvedValueOnce({ offered: [listing] });
  await show();
  await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("Portal did not confirm the offered services."));
  expect(root.textContent).not.toContain("No Agent services are offered");
  expect(button("Manage services")).toBeUndefined();
  expect(fx.request).toHaveBeenCalledTimes(1);
  await click("Refresh directory");
  await vi.waitFor(() => expect(button("Review Release review")).toBeDefined());
  expect(fx.request.mock.calls.map(([, method, path]) => [method, path])).toEqual([
    ["GET", "/workspaces/support/agent-services"],
    ["GET", "/workspaces/support/agent-services"],
  ]);
  expect(fx.kv.compareExchange).not.toHaveBeenCalled();
});
