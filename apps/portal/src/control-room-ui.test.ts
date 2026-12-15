// @vitest-environment happy-dom
import { request as httpRequest } from "node:http";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmHost, ToastHost } from "./kitx";
import { setAccount, type ControlOrder } from "./portal";
import { ControlRoom } from "./sections/ControlRoom";

// Untyped JSON as decoded from the portal wire (JSON.parse's own return type).
type Wire = ReturnType<typeof JSON.parse>;

function need<T>(v: T | null | undefined, what: string): T {
	if (v == null) throw new Error(`missing ${what}`);
	return v;
}

const fx = vi.hoisted(() => ({ request: vi.fn(), direct: vi.fn(), session: undefined as Wire }));
vi.mock("./session", () => ({ useSession: () => fx.session ?? ({ account: "fixture", org: { id: process.env.MINI_P56_ORG ?? "org-1" }, me: { user: { id: "fixture-viewer" } } }) }));
vi.mock("@mini/sdk", async (orig) => ({
  ...(await orig<typeof import("@mini/sdk")>()),
  mini: { portal: { request: fx.request }, request: fx.direct, activeInterval: () => () => {} },
}));

const root = document.createElement("div");
let order: ControlOrder;
const control = { id: "order-a", title: "Release notes", team: null, rootVisible: true, canIntervene: true,
  cannotInterveneBecause: null, runs: [], hiddenRuns: 0, counts: {}, limits: "Already running work is not stopped." };
const paused = (revision: number, reason: string): ControlOrder => ({
  ...control, paused: true, revision, control: { paused: true, revision, reason },
});

beforeEach(() => {
  fx.session = undefined;
  fx.direct.mockReset();
  order = paused(1, "First pause");
  setAccount("fixture");
  fx.request.mockReset().mockImplementation(async (account: string, method: string, path: string, body?: { revision?: number; reviewed?: boolean }) => {
    expect(account).toBe("fixture");
    if (method === "GET" && path === "/orgs/org-1/control-room") return { orders: [order] };
    if (method === "POST" && path === "/tasks/order-a/control/resume") {
      if (body?.revision !== order.revision) throw { code: "conflict", message: "Dispatch changed. Refresh and review the work order again." };
      expect(body?.reviewed).toBe(true);
      const revision = order.revision + 1;
      order = { ...control, paused: false, revision, control: { paused: false, revision } };
      return {};
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  });
});
afterEach(() => { render(null, root); setAccount(""); });

function button(name: string): HTMLButtonElement {
  const value = [...root.querySelectorAll("button")].find((b) => b.textContent === name);
  if (!value) throw new Error(`Missing ${name}: ${root.textContent}`);
  return value;
}

async function open(title = "Release notes") {
  await act(async () => { render(h("div", null, h(ControlRoom, null), h(ToastHost, null)), root); });
  await vi.waitFor(() => expect(root.textContent).toContain(title));
  await act(async () => { button(title).click(); });
  expect(button("Resume work").disabled).toBe(true);
  const checkbox = root.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (!checkbox) throw new Error("Missing review acknowledgement");
  await act(async () => {
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(button("Resume work").disabled).toBe(false);
}

const refresh = () => act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
const posts = () => fx.request.mock.calls.filter((c) => c[1] === "POST");

it("does not reuse acknowledgement after a different supervisor resumes and pauses between refreshes", async () => {
  await open();
  await refresh(); // A same-revision fetch does not erase the acknowledgement.
  expect(button("Resume work").disabled).toBe(false);
  order = paused(3, "Second supervisor's pause");
  await refresh();
  await vi.waitFor(() => expect(root.textContent).toContain("Second supervisor's pause"));
  expect(button("Resume work").disabled).toBe(true);
  expect(posts()).toHaveLength(0);
});

it("requires a new acknowledgement after this supervisor resumes and another pause arrives", async () => {
  await open();
  await act(async () => { button("Resume work").click(); });
  expect(posts()).toEqual([["fixture", "POST", "/tasks/order-a/control/resume", { revision: 1, reviewed: true }]]);
  await vi.waitFor(() => expect(button("Pause new work").disabled).toBe(false));
  order = paused(3, "New pause after dispatch resumed");
  await refresh();
  await vi.waitFor(() => expect(root.textContent).toContain("New pause after dispatch resumed"));
  expect(button("Resume work").disabled).toBe(true);
});

it("refreshes a refused stale resume and never retries it on the newer revision", async () => {
  await open();
  order = paused(3, "New pause before this browser saw the update");
  await act(async () => { button("Resume work").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Dispatch changed."));
  await vi.waitFor(() => expect(root.textContent).toContain("New pause before this browser saw the update"), { timeout: 500 });
  expect(button("Resume work").disabled).toBe(true);
  expect(posts()).toEqual([["fixture", "POST", "/tasks/order-a/control/resume", { revision: 1, reviewed: true }]]);
});

it("does not pause the previous order from a confirmation after selecting another order", async () => {
  order = { ...control, paused: false, revision: 1, control: { paused: false, revision: 1 } };
  const second = { ...order, id: "order-b", title: "Other release" };
  fx.request.mockImplementation(async (_account, method, path) => {
    if (method === "GET" && path === "/orgs/org-1/control-room") return { orders: [order, second] };
    if (method === "POST") return {};
    throw new Error("Unexpected fixture call");
  });
  await act(() => render(h("div", null, h(ControlRoom, null), h(ToastHost, null), h(ConfirmHost, null)), root));
  await vi.waitFor(() => expect(root.textContent).toContain("Other release"));
  await act(() => button("Release notes").click());
  await act(() => button("Pause new work").click());
  const confirm = (label: string) => [...root.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
    .find(control => control.textContent?.trim() === label);
  await vi.waitFor(() => expect(confirm("Pause dispatch")).toBeTruthy());
  const previous = need(confirm("Pause dispatch"), "previous pause confirmation");
  await act(async () => { button("Other release").click(); previous.click(); });
  expect(posts()).toHaveLength(0);

  await act(() => button("Pause new work").click());
  await vi.waitFor(() => expect(confirm("Pause dispatch")).toBeTruthy());
  await act(async () => need(confirm("Pause dispatch"), "new pause confirmation").click());
  expect(posts().map(([, , path]) => path)).toEqual(["/tasks/order-b/control/pause"]);
});

const realPortal = process.env.MINI_P56_PORTAL;
function controlRequest(url: URL, token: string, method: string, path: string, body?: unknown,
  observe?: (status: number, cache: string | undefined) => void): Promise<Wire> {
  return new Promise((resolve, reject) => {
    const uri = url.origin + url.pathname.replace(/\/$/, "") + path;
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = httpRequest(uri, {
      method, headers: { Authorization: `Bearer ${token}`,
        ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}) },
    }, res => {
      let bytes = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { bytes += chunk; });
      res.on("end", () => {
        try {
          const value = JSON.parse(bytes);
          const status = res.statusCode ?? 500;
          observe?.(status, res.headers["cache-control"]);
          if (status >= 400) reject({ ...value.error, status });
          else resolve(value);
        } catch (error) { reject(error); }
      });
    });
    req.setTimeout(2000, () => req.destroy(new Error("Disposable Portal request timed out")));
    req.on("error", reject);
    req.end(payload);
  });
}
if (realPortal) it("uses a fresh review after a real second supervisor replaces the pause", async () => {
  const url = new URL(realPortal);
  const { MINI_P56_FIRST: first, MINI_P56_SECOND: second, MINI_P56_ROOT: id } = process.env;
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || !first || !second || first === second || !id) {
    throw new Error("Expected a disposable loopback Portal and two supervisor sessions.");
  }
  const call = (token: string, method: string, path: string, body?: unknown) => controlRequest(url, token, method, path, body);
  const controlPath = `/tasks/${id}/control`;
  const resumePath = `${controlPath}/resume`;
  const choices: unknown[] = [];
  fx.request.mockImplementation(async (account, method, path, body) => {
    expect(account).toBe("fixture");
    if (method === "POST") {
      expect(path).toBe(resumePath);
      choices.push(body);
    }
    return call(first, method, path, body);
  });

  await open("Migrate billing to the new ledger");
  expect(root.textContent).toContain("First reviewed pause");
  expect(root.textContent).toContain("In flight");
  expect(root.textContent).not.toContain("Check open refund tickets");
  const initial = (await call(second, "GET", controlPath)).order;
  expect(initial.revision).toBe(1);
  expect(initial.canIntervene).toBe(true);
  await call(second, "POST", resumePath, { revision: 1, reviewed: true });
  await call(second, "POST", `${controlPath}/pause`, { revision: 2, reason: "Second supervisor replaced the pause" });

  // No invalidate event reaches the first view here: it holds the consent for revision 1.
  await act(async () => { button("Resume work").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Second supervisor replaced the pause"));
  expect(root.textContent).toContain("Another supervisor changed this work order first.");
  expect(button("Resume work").disabled).toBe(true);
  expect(root.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false);
  expect(choices).toEqual([{ revision: 1, reviewed: true }]);
  const paused = (await call(second, "GET", controlPath)).order;
  expect(paused).toMatchObject({ revision: 3, paused: true });

  const review = need(root.querySelector<HTMLInputElement>('input[type="checkbox"]'), "root.querySelector<HTMLInputElement>('input[type=\"");
  await act(async () => { review.checked = true; review.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => { button("Resume work").click(); });
  await vi.waitFor(() => expect(button("Pause new work").disabled).toBe(false));
  expect(choices).toEqual([{ revision: 1, reviewed: true }, { revision: 3, reviewed: true }]);
  expect((await call(second, "GET", controlPath)).order).toMatchObject({ revision: 4, paused: false });
});

if (realPortal && process.env.MINI_P56_WORKSPACE) it("removes stale intervention controls after a real permission change", async () => {
  const url = new URL(realPortal);
  const { MINI_P56_FIRST: first, MINI_P56_SECOND: second, MINI_P56_ROOT: id,
    MINI_P56_WORKSPACE: workspace, MINI_P56_PERSON: person, MINI_P56_RUN_OWNER: runOwner } = process.env;
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || !first || !second || first === second
    || !id || !workspace || !person || !runOwner) throw new Error("Expected a disposable Portal and two supervisor sessions.");
  const controlPath = `/tasks/${id}/control`;
  const seen: unknown[] = [];
  const refusals: number[] = [];
  fx.request.mockImplementation(async (account, method, path, body) => {
    expect(account).toBe("fixture");
    if (method === "POST") {
      expect(path).toBe(`${controlPath}/resume`);
      seen.push(body);
    }
    try {
      return await controlRequest(url, first, method, path, body);
    } catch (error) {
      if (method === "POST") refusals.push((error as { status: number }).status);
      throw error;
    }
  });
  const setRole = (role: "admin" | "member") => controlRequest(url, second, "PUT", `/workspaces/${workspace}/members`, {
    members: [{ userId: person, role }, { userId: runOwner, role: "member" }],
  });
  await open("Migrate billing to the new ledger");
  await setRole("member");
  // The already checked acknowledgment is on screen; no invalidate event has reached this view.
  await act(async () => { button("Resume work").click(); });
  await vi.waitFor(() => expect(refusals).toEqual([403]));
  await vi.waitFor(() => expect(root.querySelector('[role="note"]')?.textContent ?? "").toContain("Only managers of the team"));
  expect(root.textContent).toContain("Draft the migration plan");
  expect([...root.querySelectorAll("button")].some(b => b.textContent === "Resume work")).toBe(false);
  expect(root.querySelector('input[type="checkbox"]')).toBeNull();
  expect(seen).toEqual([{ revision: 1, reviewed: true }]);
  expect((await controlRequest(url, second, "GET", controlPath)).order).toMatchObject({ revision: 1, paused: true });

  await setRole("admin");
  await refresh();
  await vi.waitFor(() => expect(root.textContent).toContain("Resume work"));
  expect(button("Resume work").disabled).toBe(true);
  expect(root.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false);
  expect(seen).toHaveLength(1);
});

it("keeps intervention hidden if the permission check after a refusal cannot refresh", async () => {
  let usable = true;
  let refuse: ((reason: unknown) => void) | undefined;
  fx.request.mockImplementation(async (_account, method) => {
    if (method === "POST") return new Promise((_resolve, reject) => { refuse = reject; });
    if (!usable) throw { code: "unavailable", status: 503, message: "Couldn’t check Portal." };
    return { orders: [structuredClone(order)] };
  });
  await open();
  await act(async () => { button("Resume work").click(); });
  // A still-allowed refresh arrives while the old write is in flight, before the rejection.
  expect(refuse).toBeTypeOf("function");
  await refresh();
  usable = false;
  await act(async () => { need(refuse, "refuse")({ code: "forbidden", status: 403, message: "Only managers may resume dispatch." }); });
  await vi.waitFor(() => expect(root.textContent).toContain("Recheck intervention permissions"));
  expect([...root.querySelectorAll("button")].some(b => b.textContent === "Resume work")).toBe(false);
  expect(posts()).toHaveLength(1);

  usable = true;
  await act(async () => { button("Recheck intervention permissions").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Resume work"));
  expect(button("Resume work").disabled).toBe(true);
  expect(root.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false);
  expect(posts()).toHaveLength(1);
});

const decisionPortal = process.env.MINI_P3424_PORTAL;
if (decisionPortal) it("checks real acknowledged decision access across two teams without deciding", async () => {
  const url = new URL(decisionPortal);
  const { MINI_P3424_MANAGER: manager, MINI_P3424_REQUESTER: requester, MINI_P3424_OWNER: owner, MINI_P3424_ORG: orgId, MINI_P3424_ACK: raw } = process.env;
  if (url.origin !== decisionPortal.replace(/\/portal\/v1$/, "") || !/^http:\/\/127\.0\.0\.1:\d+$/.test(url.origin) ||
    !manager || !requester || !owner || new Set([manager, requester, owner]).size !== 3 || !raw) {
    throw new Error("Expected a disposable loopback Portal and separate synthetic sessions.");
  }
  const ack = JSON.parse(raw);
  const { requesterTeam, deciderTeam, escalation: receipt } = ack;
  const holder = receipt.acknowledgedBy;
  const { workOrderId, id } = ack;
  const safeId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
  expect([orgId, workOrderId, id, requesterTeam.id, deciderTeam.id, holder.id].every(safeId)).toBe(true);
  expect(requesterTeam.id).not.toBe(deciderTeam.id);
  expect(ack.status).toBe("pending");
  expect(receipt).toMatchObject({ state: "acknowledged", routedTo: { id: holder.id } });
  const base = "/orgs/" + orgId;
  const expected = base + "/work-orders/" + workOrderId + "/blocked-decisions/" + id + "/decision-access?" + new URLSearchParams({
    deciderWorkspaceId: deciderTeam.id, escalatedAt: String(receipt.at), routeCount: String(receipt.routeCount), acknowledgedAt: String(receipt.acknowledgedAt),
  });
  const observed: [number, string | undefined][] = [];
  const read = (token: string, path: string) => controlRequest(url, token, "GET", path);
  async function openAs(token: string, team: string, title: string) {
    const me = await read(token, "/me");
    const org = me.orgs.find((row: { id: string }) => row.id === orgId);
    expect(org?.role).toBe("member");
    expect(org?.workspaces.find((w: { id: string }) => w.id === team)?.role).toBe("admin");
    expect(me.user.id).not.toBe(holder.id);
    expect(me.user.isOperator).not.toBe(true);
    const account = team;
    fx.session = { account, me, org, role: org.role, isOperator: false };
    setAccount(account);
    fx.request.mockImplementation((a, method, path, body) => {
      expect([a, method, body]).toEqual([account, "GET", undefined]);
      expect([base + "/control-room", base + "/blocked-decisions", base + "/blocked-decisions?workOrderId=" + workOrderId]).toContain(path);
      return read(token, path);
    });
    fx.direct.mockImplementation((method, path, body, options) => {
      expect(token).toBe(manager);
      expect([method, path, body, options]).toEqual(["GET", "/api/v1/portal/" + account + expected, undefined, { cache: "no-store" }]);
      return controlRequest(url, token, method, expected, undefined, (status, cache) => observed.push([status, cache]));
    });
    await act(async () => render(h(ControlRoom, null), root));
    await vi.waitFor(() => expect(root.textContent).toContain(title));
    await act(async () => button(title).click());
    await vi.waitFor(() => expect(root.textContent).toContain("Acknowledged by " + holder.name));
  }
  async function check(text: string, count: number) {
    await act(async () => button("Check decision access").click());
    await vi.waitFor(() => expect(root.textContent).toContain(text));
    expect(observed).toEqual(Array(count).fill([200, "no-store"]));
    expect(root.textContent).toContain("Acknowledged by " + holder.name);
    expect(root.querySelector("time[datetime='" + new Date(receipt.acknowledgedAt).toISOString() + "']")).not.toBeNull();
  }
  await openAs(manager, deciderTeam.id, "Migrate billing to the new ledger");
  expect(fx.direct).not.toHaveBeenCalled();
  await check("owner had access to decide", 1);
  const role = (value: "admin" | "member") => controlRequest(url, owner, "POST",
    "/workspaces/" + deciderTeam.id + "/members", { userId: holder.id, role: value });
  await role("member");
  await check("owner did not have access to decide", 2);
  expect(root.textContent).not.toContain("owner had access to decide");
  await role("admin");
  await check("owner had access to decide", 3);
  await openAs(requester, requesterTeam.id, "Work order you cannot read");
  expect(root.textContent).toContain("Check open refund tickets");
  expect([...root.querySelectorAll("button")].some(b => b.textContent === "Check decision access")).toBe(false);
  expect(fx.direct).toHaveBeenCalledTimes(3);
  await expect(read(requester, expected)).rejects.toMatchObject({ status: 404 });
});
