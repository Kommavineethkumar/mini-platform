// @vitest-environment happy-dom
import { request as httpRequest } from "node:http";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { clearPortalGetCache, setAccount } from "./portal";
import { WorkOrderHistory } from "./sections/WorkOrderHistory";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
const env = (name: string) => need(process.env[name], name);

const fx = vi.hoisted(() => {
  const request = vi.fn();
  return { request, fresh: vi.fn((method: string, path: string, body: unknown, init: RequestInit) => {
    const route = /^\/api\/v1\/portal\/([^/]+)(\/work-orders\/[^/]+\/evidence-lifecycle)$/.exec(path);
    if (method !== "GET" || !route || body !== undefined || init?.cache !== "no-store") {
      throw new Error("Unexpected evidence retention request");
    }
    return request(decodeURIComponent(must(route[1], "route id")), method, must(route[2], "route path"), body);
  }) };
});
vi.mock("@mini/sdk", async orig => ({ ...(await orig<object>()), mini:{
  context:{workspace:"fixture-host"}, portal:{request:fx.request}, request:fx.fresh,
} }));
const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null,root); setAccount(""); clearPortalGetCache(); fx.request.mockReset(); fx.fresh.mockClear(); });
const click = async (label: string) => {
  const node = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
  await vi.waitFor(() => expect(node()?.disabled, root.textContent ?? "").toBe(false));
  await act(async () => { node()?.click(); });
};
const show = async (account: string, workspace: string) => {
  setAccount(account);
  await act(async () => { render(h(WorkOrderHistory, {account,workspace,workspaceName:"Fixture team",
    key:[account,workspace].join("/"),onClose:vi.fn()}), root); });
};
const status = () => root.querySelector('section[aria-label="Evidence retention"]')?.textContent ?? "";
const order = { id:"order", objective:"Fixture work", status:"accepted",
  from:{id:"eng",name:"Engineering"},to:{id:"support",name:"Support"} };
const record = { id:"eg_test", sourceTitle:"Fixture evidence", status:"expired", expiresAt:1_793_000_000_000,
  recordedReads:1, retention:{sourceState:"expired",excerptRead:"unavailable",grantRecordRetained:true,
    priorReadsCanBeRecalled:false,derivedCopiesTracked:false} };

it("distinguishes older Portal support from revoked order visibility, and prevents stale retained evidence", async () => {
  let error = {status:404,code:"not_found",message:"No such endpoint."};
  let deferred: ((body:unknown) => void) | undefined;
  let mode = "normal";
  fx.request.mockImplementation(async (account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/work-orders")) return account === "second" ? {sent:[],received:[]} : {sent:[order],received:[]};
    if (path.endsWith("/timeline")) return {workOrderId:order.id,coverage:{},earlierEventsOmitted:0,events:[]};
    if (mode === "hold") return new Promise(resolve => { deferred = resolve; });
    if (mode === "expire") return {workOrderId:order.id,grants:[record]};
    return Promise.reject(error);
  });
  await show("first","eng");
  await click("View timeline for Fixture work (order)");
  await click("View evidence retention");
  await vi.waitFor(() => expect(status()).toContain("does not show evidence retention"));
  error = {status:404,code:"not_found",message:"Work order not found."};
  await click("Hide evidence retention");
  await click("View evidence retention");
  await vi.waitFor(() => expect(status()).toContain("Check your workspace access"));
  expect(status()).not.toContain("does not show evidence retention");
  mode = "expire";
  await click("Refresh evidence retention");
  await vi.waitFor(() => expect(status()).toContain("Source expired · Grant expired"));
  mode = "hold";
  await click("Refresh evidence retention");
  await vi.waitFor(() => expect(deferred).toBeTypeOf("function"));
  await show("second","support");
  await act(async () => { deferred?.({workOrderId:order.id,grants:[record]}); });
  expect(root.textContent).not.toContain("Fixture evidence");
});

it("refreshes the exact evidence read count without opening any evidence", async () => {
  const endpoint = "/work-orders/order/evidence-lifecycle";
  let reads = 1;
  let fail = false;
  fx.request.mockImplementation(async (account, method, path) => {
    if (account !== "first" || method !== "GET") throw new Error("Unexpected operation");
    if (path.endsWith("/work-orders")) return {sent:[order],received:[]};
    if (path.endsWith("/timeline")) return {workOrderId:order.id,coverage:{},earlierEventsOmitted:0,events:[]};
    if (path !== endpoint) throw new Error("Unexpected read");
    if (fail) throw {status:503,message:"Could not check evidence retention"};
    return {workOrderId:order.id,grants:[{...record, recordedReads:reads}]};
  });
  await show("first","eng");
  await click("View timeline for Fixture work (order)");
  expect(fx.fresh).not.toHaveBeenCalled();
  await click("View evidence retention");
  await vi.waitFor(() => expect(status()).toContain("1 recorded read"));
  reads = 2;
  await click("Refresh evidence retention");
  await vi.waitFor(() => expect(status()).toContain("2 recorded reads"));
  fail = true;
  await click("Refresh evidence retention");
  await vi.waitFor(() => expect(status()).toContain("Could not check evidence retention"));
  expect(status()).not.toContain("2 recorded reads");
  fail = false;
  await click("Refresh evidence retention");
  await vi.waitFor(() => expect(status()).toContain("2 recorded reads"));
  expect(fx.fresh.mock.calls).toEqual(Array.from({length:4}, () =>
    ["GET", `/api/v1/portal/first${endpoint}`, undefined, {cache:"no-store"}]));
  expect(fx.request.mock.calls.filter(([, , path]) => path !== endpoint).map(([, , path]) => path))
    .toEqual(["/workspaces/eng/work-orders", "/work-orders/order/timeline"]);
});

const base = process.env.MINI_P68_FIXTURE;
function local<T = unknown>(portal:URL, token:string, method:string, path:string): Promise<T> {
  if (portal.protocol !== "http:" || portal.hostname !== "127.0.0.1" || !path.startsWith("/") || path.startsWith("//")) {
    throw new Error("A disposable loopback Portal is required.");
  }
  return new Promise<T>((resolve,reject) => {
    const req = httpRequest(portal.origin + portal.pathname.replace(/\/$/,"") + path, {
      method, headers:{Authorization:`Bearer ${token}`},
    }, res => {
      const chunks:Buffer[] = [];
      res.on("data", (data:Buffer) => chunks.push(data));
      res.on("end", () => {
        try {
          const result = JSON.parse(Buffer.concat(chunks).toString());
          if ((res.statusCode ?? 500) >= 400) reject({ ...result.error,status:res.statusCode });
          else resolve(result);
        } catch (e) { reject(e); }
      });
    });
    req.setTimeout(2000, () => req.destroy(new Error("Fixture timed out")));
    req.on("error",reject);
    req.end();
  });
}
if (base && !process.env.MINI_P68_EXPIRY_RESTART) it("lets both teams read the same evidence lifecycle before and after withdrawal", async () => {
  const portal = new URL(base);
  const sender = env("MINI_P68_SENDER"), reviewer = env("MINI_P68_REVIEWER");
  const from = env("MINI_P68_FROM"), to = env("MINI_P68_TO"), id = env("MINI_P68_ORDER");
  const endpoint = `/work-orders/${id}/evidence-lifecycle`;
  const snapshots = env("MINI_P68_SNAPSHOT_PATH");
  const retainedId = process.env.MINI_P68_RETAINED_REPORT;
  const retainedRevision = Number(process.env.MINI_P68_RETAINED_REVISION);
  fx.request.mockImplementation(async (account, method, path) => {
    expect(method).toBe("GET");
    const result = await local<{grants:Record<string,unknown>[]}>(portal,account === "sender" ? sender : reviewer,method,path);
    if (path === endpoint) {
      const keep = result.grants.filter(row => row.retainedReport);
      expect(keep).toHaveLength(retainedId ? 1 : 0);
      for (const row of result.grants) expect(Object.keys(row).sort()).toEqual(
        ["id","sourceTitle","status","expiresAt","recordedReads","retention", ...(row.retainedReport ? ["retainedReport"] : [])].sort());
      if (retainedId) expect(keep[0]?.retainedReport).toMatchObject({deliverableId:retainedId,revision:retainedRevision});
    }
    return result;
  });
  const view = async (account:string, workspace:string) => {
    await show(account,workspace);
    await click(`View timeline for Answer: how many refunds were double charges? (${id})`);
    await click("View evidence retention");
  };
  const sharedState = retainedId ? "Source shared · Work order closed" : "Source shared · Grant active";
  const revokedState = retainedId ? "Source revoked · Work order closed" : "Source revoked · Source no longer shared";
  const reportLabel = `Declared in accepted report · revision ${retainedRevision}`;
  const reportDetails = () => {
    if (!retainedId) { expect(status()).not.toContain("Declared in accepted report"); return; }
    expect(status()).toContain(reportLabel);
    expect(status()).toContain(retainedId);
    expect(status()).toContain("does not reopen the source");
    expect(root.querySelector('section[aria-label="Evidence retention"] a')).toBeNull();
  };
  await view("sender",from);
  await vi.waitFor(() => expect(status()).toContain(sharedState));
  expect(status()).toContain("1 recorded read");
  expect(status()).not.toContain("Forty tickets");
  reportDetails();
  await view("reviewer",to);
  await vi.waitFor(() => expect(status()).toContain(sharedState));
  reportDetails();
  await local(portal,sender,"DELETE",snapshots);
  await click("Refresh evidence retention");
  await vi.waitFor(() => expect(status()).toContain(revokedState));
  expect(status()).toContain("Excerpt no longer available");
  expect(status()).toContain("1 recorded read");
  reportDetails();
  await view("sender",from);
  await vi.waitFor(() => expect(status()).toContain(revokedState));
  expect(status()).toContain("cannot recall past reads");
  reportDetails();
  expect(fx.request.mock.calls.filter(c => c[2] === endpoint)).toHaveLength(4);
  expect(fx.request.mock.calls.some(c => String(c[2]).includes("/evidence-grants"))).toBe(false);
});

if (base && process.env.MINI_P68_EXPIRY_RESTART) it("retains both exact report references with distinct expiry after Portal restarts", async () => {
  const portal = new URL(base);
  const sender = env("MINI_P68_SENDER"), reviewer = env("MINI_P68_REVIEWER");
  const from = env("MINI_P68_FROM"), to = env("MINI_P68_TO"), id = env("MINI_P68_ORDER");
  const report = env("MINI_P68_EXPIRY_RESTART");
  let checks = 0;
  fx.request.mockImplementation(async (account, method, path) => {
    expect(method).toBe("GET");
    expect(path).not.toContain("/evidence-grants");
    if (path === `/work-orders/${id}/evidence-lifecycle`) checks++;
    return local(portal, account === "sender" ? sender : reviewer, method, path);
  });
  for (const [account, workspace] of [["sender", from], ["reviewer", to]] as const) {
    await show(account, workspace);
    await click(`View timeline for Answer: how many refunds were double charges? (${id})`);
    await click("View evidence retention");
    await vi.waitFor(() => expect(status()).toContain("Source expired · Grant expired"));
    const rows = [...root.querySelectorAll('section[aria-label="Evidence retention"] li')];
    expect(rows).toHaveLength(2);
    for (const [title, state] of [["First fixture source", "Source expired · Grant expired"], ["Second fixture source", "Source shared · Work order closed"]]) {
      const row = rows.find(item => item.querySelector("strong")?.textContent === title);
      expect(row?.textContent).toContain(state);
      expect(row?.textContent).toContain("Excerpt no longer available through this grant");
      expect(row?.textContent).toContain("1 recorded read");
      expect(row?.textContent).toContain("Declared in accepted report · revision 1");
      expect(row?.querySelector('code[title="Accepted report ID"]')?.textContent).toBe(report);
      expect(row?.querySelector("a")).toBeNull();
    }
    expect(status()).not.toContain("Independent fixture notes");
  }
  expect(checks).toBe(2);
});
