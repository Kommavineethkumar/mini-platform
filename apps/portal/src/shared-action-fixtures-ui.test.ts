// @vitest-environment happy-dom
import { request as httpRequest } from "node:http";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { setAccount } from "./portal";
import { SharedActionFixtures } from "./sections/SharedActionFixtures";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: { context: { workspace: "test-host" }, portal: { request } } }));
const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); setAccount(""); request.mockReset(); });
const button = (label: string) => [...root.querySelectorAll("button")].find(node => node.textContent?.trim() === label);
async function click(label: string) {
  await vi.waitFor(() => expect(button(label)?.disabled, root.textContent ?? "").toBe(false));
  await act(async () => { button(label)?.click(); });
}
async function show(workspace = "support", account = "test-recipient", canManage = false) {
  setAccount(account);
  await act(async () => render(h(SharedActionFixtures, { key: [account, workspace].join("/"), account, workspace, workspaceName: canManage ? "Engineering" : "Support", canManage, onClose: vi.fn() }), root));
}
const row = { ownerTeamId: "eng", ownerTeamName: "Engineering", revision: 1 };
const chosen = { reference: { ownerTeamId: "eng", revision: 1, actionId: "mini.fixture.service-record" },
  contract: { input: "serviceKey", output: "status", sideEffect: "read", scope: "fixture.service-record.read", description: "Read the status of a synthetic service." }, grantsAccess: false };

it("previews only the selected revision, refuses substituted revisions, and pages without writes", async () => {
  const v2 = { ...row, revision: 2 };
  request.mockImplementation(async (_acct, _method, path) => {
    if (path.endsWith("/eng/1")) return chosen;
    if (path.endsWith("/eng/2")) return chosen;
    if (path.includes("?afterOwner=eng&afterRevision=1")) return { offered: [v2], next: null };
    return { offered: [row], next: { afterOwner: "eng", afterRevision: 1 } };
  });
  await show();
  await click("Preview Engineering · revision 1");
  await vi.waitFor(() => expect(root.textContent).toContain("serviceKey"));
  expect(root.textContent).toContain("does not give anyone permission");
  await click("Next page");
  expect(root.textContent).not.toContain("serviceKey");
  await click("Preview Engineering · revision 2");
  await vi.waitFor(() => expect(root.textContent).toContain("did not return the selected action revision"));
  expect(root.textContent).not.toContain("serviceKey");
  await click("Previous page");
  await vi.waitFor(() => expect(button("Preview Engineering · revision 1")).toBeTruthy());
  expect(request.mock.calls.every(call => call[1] === "GET")).toBe(true);
});

it("drops an in-flight preview when the account changes", async () => {
  let finish: (value: typeof chosen) => void = () => {};
  request.mockImplementation(async (account, _method, path) => {
    if (path.endsWith("/eng/1")) return await new Promise(resolve => { finish = resolve; });
    return { offered: account === "test-recipient" ? [row] : [], next: null };
  });
  await show();
  await click("Preview Engineering · revision 1");
  await show("support", "other-account");
  await act(async () => finish(chosen));
  await vi.waitFor(() => expect(root.textContent).toContain("No action revisions"));
  expect(root.textContent).not.toContain("serviceKey");
});

async function chooseAudience(value: string) {
  await vi.waitFor(() => expect(root.querySelector("select"), root.textContent ?? "").toBeTruthy());
  await act(async () => {
    const select = root.querySelector("select");
    if (!select) throw new Error("no select");
    select.value = value; select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

it("requires review and refuses sharing if the chosen team changes before confirmation", async () => {
  let name = "Support";
  request.mockImplementation(async (_account, method, path) => {
    if (method === "GET" && path.endsWith("/management")) return {
      managed: [{ ...chosen, state: "unpublished" }], audiences: [{ id: "support", name, slug: "support" }],
    };
    return { offered: [], next: null };
  });
  await show("eng", "publisher", true);
  await click("Manage shared actions");
  await chooseAudience("support");
  await click("Review sharing revision 1");
  expect(root.textContent).toContain("serviceKey");
  expect(request.mock.calls.every(args => args[1] === "GET")).toBe(true);
  name = "Other team name";
  await click("Confirm sharing");
  await vi.waitFor(() => expect(root.textContent).toContain("Review it again"));
  expect(request.mock.calls.every(args => args[1] === "GET")).toBe(true);
});

it("does not share a contract after canceling its review before repaint", async () => {
  const audience = { id: "support", name: "Support", slug: "support" };
  let published = false;
  request.mockImplementation(async (_account, method, path) => {
    if (method === "POST") { published = true; return chosen; }
    if (path.endsWith("/management")) return {
      managed: [{ ...chosen, ...(published ? { state: "published", audience } : { state: "unpublished" }) }], audiences: [audience],
    };
    return { offered: [], next: null };
  });
  await show("eng", "publisher", true);
  await click("Manage shared actions");
  await chooseAudience("support");
  await click("Review sharing revision 1");
  const stale = button("Confirm sharing");
  const cancel = button("Cancel review");
  if (!stale || !cancel) throw new Error("Missing contract review controls");
  await act(async () => { cancel.click(); stale.click(); });
  expect(request.mock.calls.filter(([, method]) => method === "POST")).toEqual([]);

  await click("Review sharing revision 1");
  await click("Confirm sharing");
  await vi.waitFor(() => expect(root.textContent).toContain("Revision 1 shared with Support."));
  expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
});

const loopback = process.env.MINI_P66_LOOPBACK;
it.skipIf(!loopback)("shares and retires from one account and previews both exact versions from another", async () => {
  if (!loopback) throw new Error("no loopback");
  const uri = new URL(loopback);
  const { MINI_P66_OWNER: owner, MINI_P66_RECIPIENT: recipient, MINI_P66_FROM: from, MINI_P66_TO: to } = process.env;
  if (uri.protocol !== "http:" || uri.hostname !== "127.0.0.1" || !uri.port || !owner || !recipient || !from || !to) throw new Error("A disposable fixture and its accounts are required");
  const call = (token: string, method: string, path: string, value?: unknown) => new Promise((resolve, reject) => {
    const body = value === undefined ? undefined : JSON.stringify(value);
    const req = httpRequest(uri.origin + uri.pathname.replace(/\/$/, "") + path, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : {}) } }, res => {
      let data = ""; res.setEncoding("utf8"); res.on("data", d => { data += d; });
      res.on("end", () => {
        try { const value = JSON.parse(data); Number(res.statusCode) < 400 ? resolve(value) : reject({ ...value.error, status: res.statusCode }); }
        catch (err) { reject(err); }
      });
    });
    req.setTimeout(2000, () => req.destroy(new Error("Test Portal timed out"))); req.on("error", reject); req.end(body);
  });
  let dropFirstResponse = true;
  request.mockImplementation(async (acct, method, path, body) => {
    const result = await call(acct === "publisher" ? owner : recipient, method, path, body);
    if (method === "POST" && dropFirstResponse) {
      dropFirstResponse = false;
      throw { code: "network_error", message: "Synthetic lost response" };
    }
    return result;
  });
  await show(from, "publisher", true);
  await click("Manage shared actions");
  await chooseAudience(to);
  await click("Review sharing revision 1");
  expect(request.mock.calls.filter(args => args[1] === "POST")).toHaveLength(0);
  await click("Confirm sharing");
  await vi.waitFor(() => expect(root.textContent).toContain("Refresh management to check"));
  await click("Refresh management");
  await vi.waitFor(() => expect(button("Review retirement of revision 1")).toBeTruthy());
  expect(request.mock.calls.filter(args => args[1] === "POST")).toHaveLength(1);
  await chooseAudience(to);
  await click("Review sharing revision 2");
  await click("Confirm sharing");
  await vi.waitFor(() => expect(root.textContent).toContain("Revision 2 shared with Support."));
  await show(to);
  await click("Preview Engineering · revision 1");
  await vi.waitFor(() => expect(root.textContent).toContain("serviceKey"));
  await click("Preview Engineering · revision 2");
  await vi.waitFor(() => expect(root.textContent).toContain("recordId"));
  await show(from, "publisher", true);
  await click("Manage shared actions");
  await click("Review retirement of revision 1");
  expect(request.mock.calls.filter(args => args[1] === "DELETE")).toHaveLength(0);
  await click("Confirm retirement");
  await vi.waitFor(() => expect(root.textContent).toContain("Revision 1 retired."));
  await show(to);
  await vi.waitFor(() => expect(button("Preview Engineering · revision 2")).toBeTruthy());
  expect(button("Preview Engineering · revision 1")).toBeUndefined();
  expect(request.mock.calls.filter(args => args[0] === "test-recipient").every(args => args[1] === "GET")).toBe(true);
});

it("does not present an incomplete permission contract as the exact shared revision", async () => {
  let incomplete = true;
  request.mockImplementation(async (_acct, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/eng/1")) return incomplete ? { ...chosen, contract: { ...chosen.contract, scope: undefined } } : chosen;
    return { offered: [row], next: null };
  });
  await show();
  await click("Preview Engineering · revision 1");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal did not return a complete action contract"));
  expect(root.querySelector('[aria-label="Exact action contract"]')).toBeNull();
  incomplete = false;
  await click("Preview Engineering · revision 1");
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Exact action contract"]')?.textContent).toContain("fixture.service-record.read"));
  expect(root.textContent).not.toContain("Portal did not return a complete action contract");
});

it("retries a failed next action page at the same cursor", async () => {
  const next = { afterOwner: "eng", afterRevision: 1 };
  const paths: string[] = [];
  let allowNextPage = false;
  request.mockImplementation(async (_acct, method, path) => {
    expect(method).toBe("GET");
    if (path.includes("?afterOwner=eng&afterRevision=1")) {
      paths.push(path);
      if (!allowNextPage) throw new Error("Action page temporarily unavailable");
      return { offered: [{ ...row, revision: 2 }], next: null };
    }
    return { offered: [row], next };
  });
  await show("page-retry-fixture");
  await click("Next page");
  await vi.waitFor(() => expect(root.textContent).toContain("Action page temporarily unavailable"));
  expect(button("Retry action page")).toBeDefined();
  allowNextPage = true;
  const priorAttempts = paths.length;
  expect(priorAttempts).toBeGreaterThan(0);
  await click("Retry action page");
  await vi.waitFor(() => expect(button("Preview Engineering · revision 2")).toBeDefined());
  expect(root.textContent).not.toContain("Action page temporarily unavailable");
  expect(paths.length).toBeGreaterThan(priorAttempts);
  expect(new Set(paths).size).toBe(1);
  await click("Previous page");
  await vi.waitFor(() => expect(button("Preview Engineering · revision 1")).toBeDefined());
});

it("refreshes the shared action list after a teammate changes the offered revision", async () => {
  let offered = row;
  request.mockImplementation(async () => ({ offered: [offered], next: null }));
  await show("support", "fixture-fresh-list");
  await vi.waitFor(() => expect(button("Preview Engineering · revision 1")).toBeDefined());
  expect(request.mock.calls).toHaveLength(1);
  offered = { ...row, revision: 2 };
  await click("Refresh actions");
  await vi.waitFor(() => expect(button("Preview Engineering · revision 2")).toBeDefined());
  expect(button("Preview Engineering · revision 1")).toBeUndefined();
  expect(request.mock.calls).toHaveLength(2);
  expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
  expect(request.mock.calls[1]?.[1]).toBe("GET");
});
