// @vitest-environment happy-dom
import { request as httpRequest } from "node:http";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { setAccount } from "./portal";
import { PolicyImpact } from "./sections/PolicyImpact";
import type { Preview } from "./policyImpact";

const fixture = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@mini/sdk", async orig => ({
  ...(await orig<object>()),
  mini: { portal: { request: fixture.request } },
}));
function need<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); setAccount(""); fixture.request.mockReset(); });
const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
const show = async (draftKey: string, account = "account-original", org = "org-one", person = "author") => {
  setAccount(account);
  await act(async () => { render(h(PolicyImpact, { account, person, org, draftKey, onClose: vi.fn(), onPublished: async () => {} }), root); });
};
const body = () => root.textContent ?? "";
const releasePromise = <T,>() => {
  let release!: (reply: T) => void;
  const response = new Promise<T>(done => { release = done; });
  return { response, release };
};
function preview(id: string, label: string, org = "org-one"): Preview {
  return { preview: { id, orgId: org, area: "agent", draftHash: id, draftVersion: 2, baseVersion: 1,
    createdBy: "author", createdAt: Date.now(), freshness: "fresh", stale: false },
    report: { teams: [{ teamId: label, label, current: [], proposed: [] }], queued: [], running: [], unevaluated: [],
      counts: { unchanged: 0, becomesBlocked: 0, newlyAllowed: 0, approverChanged: 0 }, warnings: [] } };
}
const click = async (label: string) => {
  await vi.waitFor(() => expect(button(label)?.disabled).toBe(false));
  await act(async () => { need(button(label), label).click(); });
};

it("discards a late preview for a replaced draft and only publishes the one still shown", async () => {
  const old = releasePromise<Preview>();
  fixture.request.mockReturnValueOnce(old.response)
    .mockResolvedValueOnce(preview("new-review", "Newest reviewed draft"))
    .mockResolvedValueOnce({ policy: {}, freshAuthorizationRequired: [] });
  await show("draft-one");
  await vi.waitFor(() => expect(fixture.request).toHaveBeenCalledTimes(1));
  await show("draft-two");
  await vi.waitFor(() => expect(body()).toContain("Newest reviewed draft"));
  await act(async () => { old.release(preview("old-review", "Previous reviewed draft")); });
  expect(body()).not.toContain("Previous reviewed draft");
  await click("Publish this draft");
  expect(fixture.request.mock.calls.at(-1)?.slice(0, 3)).toEqual(["account-original", "POST", "/orgs/org-one/policies/agent/previews/new-review/publish"]);
});

it("does not publish a displayed review after the account switches", async () => {
  fixture.request.mockResolvedValue(preview("old-review", "Previous account’s review"));
  await show("draft");
  await vi.waitFor(() => expect(button("Publish this draft")?.disabled).toBe(false));
  setAccount("account-next");
  await act(async () => { need(button("Publish this draft"), "Publish this draft").click(); });
  expect(fixture.request).toHaveBeenCalledTimes(1);
});

it("does not let a failed replacement preview re-enable publishing the previous review", async () => {
  fixture.request.mockResolvedValueOnce(preview("old-review", "Previous reviewed draft"))
    .mockRejectedValueOnce(new Error("Portal did not answer"));
  await show("draft");
  await vi.waitFor(() => expect(button("Publish this draft")?.disabled).toBe(false));
  await click("Run preview again");
  await vi.waitFor(() => expect(body()).toContain("Portal did not answer"));
  expect(button("Publish this draft")?.disabled).toBe(true);
  expect(body()).not.toContain("Previous reviewed draft");
});

it("does not display a preview returned for another reviewer", async () => {
  const wrong = preview("wrong-review", "Another reviewer’s results");
  wrong.preview.createdBy = "other-author";
  fixture.request.mockResolvedValueOnce(wrong);
  await show("draft");
  await vi.waitFor(() => expect(body()).toContain("Portal did not confirm a preview for this reviewer"));
  expect(body()).not.toContain("Another reviewer’s results");
  expect(button("Publish this draft")?.disabled).toBe(true);
});

const portalUrl = process.env.MINI_P57_PORTAL;
if (portalUrl) it("publishes only the more recent reviewed draft through a real Portal", async () => {
  const url = new URL(portalUrl);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) throw new Error("Expected disposable loopback Portal.");
  const { MINI_P57_TOKEN: token, MINI_P57_ORG: org, MINI_P57_PERSON: person } = process.env;
  if (!token || !org || !person) throw new Error("Missing fixture identity.");
  const account = "fixture-account";
  const policyPath = `/orgs/${org}/policies/agent`;
  const previewPath = `${policyPath}/previews`;
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = httpRequest(url.origin + url.pathname.replace(/\/$/, "") + path, {
        method, headers: { authorization: `Bearer ${token}`,
          ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}) },
      }, res => {
        let bytes = "";
        res.setEncoding("utf8");
        res.on("data", piece => { bytes += piece; });
        res.on("end", () => {
          try {
            const value = JSON.parse(bytes);
            (res.statusCode ?? 500) < 400 ? resolve(value) : reject(value?.error ?? new Error("Portal refused request."));
          } catch (e) { reject(e); }
        });
      });
      req.setTimeout(2000, () => req.destroy(new Error("Loopback Portal timed out.")));
      req.on("error", reject); req.end(payload);
    });
  }

  const old = releasePromise<void>();
  const made = releasePromise<Preview>();
  let created = 0;
  let latest: Preview | undefined;
  fixture.request.mockImplementation(async (target, method, path, requestBody) => {
    expect(target).toBe(account);
    if (method === "POST" && path === previewPath) {
      const sequence = ++created;
      const out = await call<Preview>(method, path, requestBody);
      if (sequence === 1) { made.release(out); await old.response; }
      else latest = out;
      return out;
    }
    return call(method, path, requestBody);
  });

  const baseline = { highRisk: [{ action: "files.write", decision: "member" }] };
  const first = { highRisk: [{ action: "files.write", decision: "admin", routeTo: "approvers" }] };
  const second = { highRisk: [{ action: "files.write", decision: "blocked" }] };
  await call("PUT", policyPath, baseline);
  await call("POST", `${policyPath}/publish`, {});
  await call("PUT", policyPath, first);
  await show(JSON.stringify(first), account, org, person);
  const earlier = await made.response;
  try {
    await call("PUT", policyPath, second);
    await show(JSON.stringify(second), account, org, person);
    await vi.waitFor(() => {
      expect(latest?.preview.id).not.toBe(earlier.preview.id);
      expect(button("Publish this draft")?.disabled).toBe(false);
    });
    expect((await call<{ policies: { agent: { json: unknown } } }>("GET", `/orgs/${org}/policy`)).policies.agent.json).toEqual(baseline);
  } finally {
    await act(async () => { old.release(); });
  }
  await click("Publish this draft");
  await vi.waitFor(async () => expect((await call<{ policies: { agent: { json: unknown } } }>("GET", `/orgs/${org}/policy`)).policies.agent.json).toEqual(second));
  expect(fixture.request.mock.calls.filter(([, , path]) => path.endsWith("/publish")).map(([, , path]) => path))
    .toEqual([`${previewPath}/${latest?.preview.id}/publish`]);
});

it("retires the open policy preview immediately when Close is clicked", async () => {
  fixture.request.mockResolvedValueOnce(preview("closed-review", "Reviewed draft"))
    .mockResolvedValueOnce({ policy: {}, freshAuthorizationRequired: [] });
  const onClose = vi.fn(() => { queueMicrotask(() => render(null, root)); });
  setAccount("account-original");
  await act(() => render(h(PolicyImpact, {
    account: "account-original", person: "author", org: "org-one", draftKey: "draft",
    onClose, onPublished: async () => {},
  }), root));
  await vi.waitFor(() => expect(button("Publish this draft")?.disabled).toBe(false));
  const publish = need(button("Publish this draft"), "Publish this draft");
  const close = need(button("Close"), "Close");
  await act(() => { close.click(); publish.click(); });
  expect(onClose).toHaveBeenCalledOnce();
  expect(fixture.request.mock.calls.map(([, , path]) => path)).toEqual(["/orgs/org-one/policies/agent/previews"]);
});
