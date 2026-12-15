// @vitest-environment happy-dom
import { request as http } from "node:http";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ConfirmHost } from "./kitx";
import { clearPortalGetCache, setAccount } from "./portal";
import { SessionProvider, type Session } from "./session";
import { PartnerWorkOrders } from "./sections/PartnerWorkOrders";

const { request, freshRequest } = vi.hoisted(() => ({ request: vi.fn(), freshRequest: vi.fn() }));
vi.mock("./host", async (orig) => ({ ...(await orig<object>()), mini: { portal: { request }, request: freshRequest } }));
const root = document.createElement("div");
document.body.append(root);
const org = process.env.MINI_P69_ORG ?? "fixture-org";
const recipient = process.env.MINI_P69_RECIPIENT ?? "user:partner@fixture.test";
type Wire = Record<string, unknown>;
function need<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const shown = () => root.textContent ?? "";
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label);
async function click(label: string) {
  await vi.waitFor(() => expect(button(label)?.disabled, shown()).toBe(false));
  await act(async () => { button(label)?.click(); });
}
async function fill(label: string, value: string) {
  const field = [...root.querySelectorAll("label")].find(e => e.textContent?.includes(label));
  const input = field && document.getElementById(field.htmlFor) as HTMLInputElement | HTMLTextAreaElement | null;
  expect(input, label).toBeTruthy();
  await act(async () => { const el = need(input, label); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
}
async function show(account = "author", organization = org, admin = true) {
  setAccount("deliberately-not-the-active-portal");
  const o = { id: organization, name: "Fixture org", role: admin ? "admin" : "member", workspaces: [] };
  const asyncNoop = async () => {};
  const s: Session = { account, org: o, me: { user: { id: account === "author" ? (process.env.MINI_P69_RESULT_AUTHOR ?? account) : account, name: account, email: "fixture@example.test" }, orgs: [o] },
    isAdmin: admin, isOperator: false, seesAdmin: admin, portalHost: "fixture.test", role: o.role, people: [], nameOf: () => "Fixture",
    badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }, nav: { section: "shared", params: {} },
    go: () => {}, switchOrg: () => {}, reloadMe: asyncNoop, reloadOrg: asyncNoop, reloadPeople: asyncNoop, refreshBadges: asyncNoop, liveOn: false, liveAt: 0 };
  await act(async () => render(h(SessionProvider, { session: s, children: [h(PartnerWorkOrders, {}), h(ConfirmHost, {})] }), root));
}
const off = () => act(async () => render(null, root));
afterEach(async () => { await off(); setAccount(""); clearPortalGetCache(); request.mockReset(); freshRequest.mockReset(); });

function loopback(base: string) {
  const uri = new URL(base);
  if (uri.protocol !== "http:" || uri.hostname !== "127.0.0.1" || !uri.port) throw new Error("Disposable Portal required");
  return (account: string, method: string, path: string, body: unknown) => new Promise((resolve, reject) => {
    const token = account === "author" ? process.env.MINI_P69_AUTHOR_TOKEN : process.env.MINI_P69_NEIGHBOR_TOKEN;
    if (!token || !["author", "neighbor"].includes(account)) throw new Error("Unknown test account");
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http(uri.origin + uri.pathname.replace(/\/$/, "") + path, { method,
      headers: { authorization: `Bearer ${token}`, ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) },
    }, res => {
      let text = ""; res.setEncoding("utf8"); res.on("data", d => { text += d; });
      res.on("end", () => { try { const v = JSON.parse(text); Number(res.statusCode) < 400 ? resolve(v) : reject({ ...v.error, status: res.statusCode }); } catch (e) { reject(e); } });
    });
    req.setTimeout(3000, () => req.destroy(new Error("Fixture timed out"))); req.on("error", reject); req.end(data);
  });
}

it("P69 previews, recovers exactly one private save, isolates accounts, reopens and discards", async () => {
  const base = process.env.MINI_P69_BASE;
  const draft = new Map<string, Wire>();
  const fallback = async (account: string, method: string, path: string, body: Wire) => {
    const candidate = (input: Wire) => ({ ...input, recipient: { address: input.recipient, portal: "fixture.test" } });
    const review = (input: Wire) => ({ candidate: candidate(input), blockers: [], reviewDigest: "a".repeat(64) });
    if (path.endsWith("/preview")) return review(body);
    if (method === "POST" && path.endsWith("/drafts")) {
      const row = { ...review(body.proposal as Wire), state: "privateDraft", requestId: body.requestId, savedAt: 123 };
      draft.set(account, row); return row;
    }
    const row = draft.get(account);
    if (path.endsWith("/drafts")) return { drafts: row ? [{ requestId: row.requestId, recipient, savedAt: row.savedAt }] : [], next: null };
    if (!row || !path.endsWith(`/${row.requestId}`)) throw { status: 404, code: "not_found" };
    if (method === "DELETE") { draft.delete(account); return { state: "discarded", requestId: row.requestId }; }
    return row;
  };
  const call = base ? loopback(base) : fallback;
  request.mockImplementation(async (a, m, p, b) => {
    const v = await call(a, m, p, b);
    if (m === "POST" && p.endsWith("/drafts")) throw new Error("Fixture discarded the successful save reply");
    return v;
  });
  await show();
  await vi.waitFor(() => expect(button("Preview proposal")).toBeTruthy());
  await fill("Partner address", recipient);
  await fill("Objective", "First draft");
  await fill("Acceptance condition", "Two suggested edits");
  await click("Preview proposal");
  await vi.waitFor(() => expect(button("Save privately")).toBeTruthy());
  await fill("Objective", "Exactly reviewed release notes");
  expect(button("Save privately")).toBeUndefined();
  await click("Preview proposal");
  await click("Save privately");
  await vi.waitFor(() => expect(shown()).toContain("Portal did not confirm the save"));
  await click("Check saved draft");
  await vi.waitFor(() => expect(shown()).toContain("Saved privately. Nothing has been sent."));
  const attempts = request.mock.calls.filter(([, m, p]) => m === "POST" && p.endsWith("/drafts"));
  expect(attempts).toHaveLength(1);
  expect(request.mock.calls.some(([a, m, p]) => a === "author" && m === "GET" && p.endsWith(`/${need(attempts[0], "attempt")[3].requestId}`))).toBe(true);

  await show("neighbor");
  await vi.waitFor(() => expect(shown()).toContain("No private drafts on this page."));
  expect(shown()).not.toContain("Exactly reviewed release notes");
  await show();
  await vi.waitFor(() => expect(button("Open draft")).toBeTruthy());
  expect(shown()).not.toContain("Exactly reviewed release notes");
  await click("Open draft");
  await vi.waitFor(() => expect(shown()).toContain("Exactly reviewed release notes"));
  await click("Review discard");
  await click("Cancel");
  expect(request.mock.calls.filter(([, m]) => m === "DELETE")).toHaveLength(0);
  await click("Review discard");
  await click("Discard draft");
  await vi.waitFor(() => expect(shown()).toContain("Draft discarded. Nothing has been sent."));
  expect(shown()).not.toContain("Exactly reviewed release notes");
  expect(request.mock.calls.filter(([, m]) => m === "DELETE")).toHaveLength(1);
  expect(request.mock.calls.every(([a]) => a === "author" || a === "neighbor")).toBe(true);
});

it("uses the exact current partner terms for the private draft preview and save", async () => {
  const previewBodies: Wire[] = [], savedBodies: Wire[] = [];
  const review = (proposal: Wire) => ({ reviewDigest: "e".repeat(64), blockers: [],
    candidate: { ...proposal, recipient: { address: proposal.recipient, portal: "fixture.test" } } });
  request.mockImplementation(async (_account, method, path: string, body: Wire) => {
    if (method === "GET" && path.endsWith("/drafts")) return { drafts: [], next: null };
    if (method === "GET" && path.endsWith("/proposals")) return { proposals: [], next: null };
    if (method === "POST" && path.endsWith("/preview")) {
      previewBodies.push(body); return review(body);
    }
    if (method === "POST" && path.endsWith("/drafts")) {
      const proposal = body.proposal as Wire;
      savedBodies.push(proposal);
      return { ...review(proposal), state: "privateDraft", requestId: body.requestId, savedAt: 1 };
    }
    throw new Error(`Unexpected fixture request ${method} ${path}`);
  });
  await show("exact-draft-author");
  await vi.waitFor(() => expect(button("Preview proposal")).toBeTruthy());
  await fill("Partner address", recipient);
  await fill("Objective", "First objective");
  await fill("Acceptance condition", "Initial acceptance");
  await click("Preview proposal");
  const staleSave = need(button("Save privately"), "first private save control");
  const objective = need(root.querySelector<HTMLTextAreaElement>("textarea"), "objective");
  const writeObjective = (value: string) => {
    objective.value = value;
    objective.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(async () => { writeObjective("Updated objective"); staleSave.click(); });
  expect(savedBodies, "An edited partner draft must retire the old reviewed save immediately").toHaveLength(0);
  expect(button("Save privately")).toBeUndefined();
  const oldPreview = need(button("Preview proposal"), "proposal preview control");
  await act(async () => { writeObjective("Final objective"); oldPreview.click(); });
  expect(previewBodies.map(body => body.objective), "Preview must read the latest partner objective").toEqual(["First objective", "Final objective"]);
  await click("Save privately");
  expect(savedBodies).toEqual([{ recipient, objective: "Final objective", acceptanceCondition: "Initial acceptance" }]);
  expect(shown()).toContain("Saved privately. Nothing has been sent.");
});

it("does not open a saved partner draft under a different recipient", async () => {
  const id = "fixture-draft";
  let consistent = false;
  request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/drafts")) return { drafts: [{ requestId: id, recipient, savedAt: 1 }], next: null };
    if (path.endsWith("/proposals")) return { proposals: [], next: null };
    if (path.endsWith(`/drafts/${id}`)) return {
      state: "privateDraft", requestId: id, reviewDigest: "a".repeat(64), savedAt: 1, blockers: [],
      candidate: { recipient: { address: consistent ? recipient : "user:unexpected@fixture.test", portal: "fixture.test" },
        objective: consistent ? "Checked terms" : "Unrelated partner terms", acceptanceCondition: "Review the plan" },
    };
    throw new Error("Unexpected fixture request");
  });
  await show();
  await click("Open draft");
  await vi.waitFor(() => expect(shown()).toContain("Portal did not return the selected partner draft."));
  expect(shown()).not.toContain("Unrelated partner terms");
  expect(button("Preview message to partner")).toBeUndefined();

  consistent = true;
  await click("Open draft");
  await vi.waitFor(() => expect(shown()).toContain("Checked terms"));
  expect(button("Preview message to partner")).toBeDefined();
});

it("keeps a late page out of a different scope and supports older Portals without sending", async () => {
  let ready!: (v: unknown) => void;
  const held = new Promise(resolve => { ready = resolve; });
  request.mockReturnValueOnce(held).mockRejectedValueOnce({ status: 404, code: "not_found" });
  await show("author", "previous-org");
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  await show("neighbor", "next-org");
  await vi.waitFor(() => expect(shown()).toContain("does not support partner work-order drafts"));
  await act(async () => { ready({ drafts: [{ requestId: "other-draft", recipient: "old-private-recipient", savedAt: 1 }], next: null }); });
  expect(shown()).not.toContain("old-private-recipient");
  expect(request.mock.calls.map(([a, m]) => [a, m])).toEqual([["author", "GET"], ["neighbor", "GET"]]);
  await show("member", "next-org", false);
  expect(shown()).not.toContain("Partner work-order drafts");
});

it("P69 retries only the exact reviewed save after Portal confirms it was not recorded", async () => {
  const base = process.env.MINI_P69_BASE;
  let posted: Wire | undefined;
  const fake = async (_a: string, method: string, path: string, body: Wire) => {
    const review = (proposal: Wire) => ({
      reviewDigest: "b".repeat(64),
      candidate: { ...proposal, recipient: { address: proposal.recipient, portal: "fixture.test" } },
      blockers: [],
    });
    if (method === "POST" && path.endsWith("/preview")) return review(body);
    if (method === "POST" && path.endsWith("/drafts")) {
      posted = { ...review(body.proposal as Wire), state: "privateDraft", requestId: body.requestId, savedAt: 1 };
      return posted;
    }
    if (path.endsWith("/drafts")) return { drafts: posted ? [{ requestId: posted.requestId, recipient, savedAt: 1 }] : [], next: null };
    if (posted && path.endsWith(String(posted.requestId)) && method === "DELETE") return { state: "discarded", requestId: posted.requestId };
    if (posted && path.endsWith(String(posted.requestId))) return posted;
    throw { status: 404, code: "not_found", detail: { code: "partner_draft_missing" } };
  };
  const call = base ? loopback(base) : fake;
  const saves: Wire[] = [];
  let checks = 0;
  request.mockImplementation(async (a, m, p, b) => {
    if (m === "POST" && p.endsWith("/drafts")) {
      saves.push(b);
      if (saves.length === 1) throw new Error("Request dropped before reaching Portal");
    }
    if (m === "GET" && p.includes("/drafts/") && ++checks === 1) {
      throw { status: 404, code: "not_found", message: "Organization access changed." };
    }
    return call(a, m, p, b);
  });
  await show();
  await vi.waitFor(() => expect(button("Preview proposal")).toBeTruthy());
  await fill("Partner address", recipient);
  await fill("Objective", "Review this privately");
  await fill("Acceptance condition", "Return two exact notes");
  await click("Preview proposal");
  await click("Save privately");
  await vi.waitFor(() => expect(shown()).toContain("Portal did not confirm the save"));
  expect(saves).toHaveLength(1);
  expect(button("Retry private save")).toBeUndefined();

  await click("Check saved draft");
  await vi.waitFor(() => expect(shown()).toContain("Organization access changed"));
  expect(button("Retry private save")).toBeUndefined();
  await click("Check saved draft");
  await vi.waitFor(() => expect(button("Retry private save")).toBeTruthy());
  expect(saves).toHaveLength(1);
  expect(shown()).toContain("Return two exact notes");
  await click("Retry private save");
  await vi.waitFor(() => expect(shown()).toContain("Saved privately. Nothing has been sent."));
  expect(saves).toHaveLength(2);
  expect(saves[0]).toEqual(saves[1]);
  if (!base) expect(posted?.requestId).toBe(saves[0].requestId);
  await click("Review discard");
  await click("Discard draft");
  await vi.waitFor(() => expect(shown()).toContain("Draft discarded."));
});

it("P69 sends only the displayed proposal and recovers delivery after a lost reply without resending", async () => {
  const base = process.env.MINI_P69_BASE;
  const expectedSubject = "Partner work-order proposal";
  const expectedBody = "This is a proposal, not accepted work. It grants no access and starts nothing.\n\nObjective:\nVerify the partner release\n\nAcceptance condition:\nReturn two deployment notes";
  let saved: Wire | undefined;
  let sent: Wire | undefined;
  const fallback = async (a: string, m: string, p: string, b: Wire) => {
    if (m === "POST" && p.endsWith("/preview")) return {
      reviewDigest: "a".repeat(64), blockers: [], candidate: { ...b, recipient: { address: recipient, portal: "fixture.test" } },
    };
    if (m === "POST" && p.endsWith("/drafts")) {
      saved = { requestId: b.requestId, state: "privateDraft", reviewDigest: b.reviewDigest, savedAt: 1,
        blockers: [], candidate: { ...(b.proposal as Wire), recipient: { address: recipient, portal: "fixture.test" } } };
      return saved;
    }
    if (p.endsWith("/send-preview")) return {
      requestId: saved?.requestId, state: "sendPreviewOnly", recipient, subject: expectedSubject, body: expectedBody, sendDigest: "a".repeat(64), blockers: [],
    };
    if (p.endsWith("/drafts")) return { drafts: a === "author" && saved && !sent ? [{ requestId: saved.requestId, recipient, savedAt: 1 }] : [], next: null };
    if (p.endsWith("/proposals")) return { proposals: a === "author" && sent ? [{ ...sent, recipient }] : [], next: null };
    if (m === "POST" && p.includes("/proposals/")) {
      sent = { requestId: saved?.requestId, state: "proposed", proposedAt: 2, accepted: false, delivery: "delivered" };
      return sent;
    }
    if (m === "GET" && p.includes("/proposals/")) return sent;
    throw { status: 404, code: "not_found" };
  };
  const call = base ? loopback(base) : fallback;
  let observed: Wire | undefined;
  request.mockImplementation(async (a, m, p, b) => {
    const outcome = await call(a, m, p, b);
    if (m === "GET" && p.endsWith("/send-preview")) observed = outcome as Wire;
    if (m === "POST" && p.includes("/proposals/")) throw new Error("Fixture discarded a successful delivery queue reply");
    return outcome;
  });
  const sends = () => request.mock.calls.filter(([,m,p]) => m === "POST" && p.includes("/proposals/"));
  await show();
  await vi.waitFor(() => expect(button("Preview proposal")).toBeTruthy());
  await fill("Partner address", recipient);
  await fill("Objective", "Verify the partner release");
  await fill("Acceptance condition", "Return two deployment notes");
  await click("Preview proposal");
  await click("Save privately");
  await vi.waitFor(() => expect(shown()).toContain("Saved privately."));
  expect(sends()).toHaveLength(0);
  await click("Preview message to partner");
  await vi.waitFor(() => expect(shown()).toContain(expectedBody));
  expect(shown()).toContain(expectedSubject);
  expect(shown()).toContain("cannot be recalled");
  expect(sends()).toHaveLength(0);
  const staleSend = need(button("Confirm and send proposal"), "old proposal send");
  await act(async () => { need(button("Cancel message preview"), "Cancel").click(); staleSend.click(); });
  expect(sends()).toHaveLength(0);
  expect(button("Confirm and send proposal")).toBeUndefined();
  expect(button("Check proposal delivery")).toBeUndefined();
  await click("Preview message to partner");
  await click("Confirm and send proposal");
  await vi.waitFor(() => expect(shown()).toContain("Portal did not confirm sending"));
  expect(sends()).toHaveLength(1);
  expect(need(sends()[0], "send")[3]).toEqual({ sendDigest: observed?.sendDigest });

  await click("Check proposal delivery");
  await vi.waitFor(() => expect(shown()).toContain("Not accepted."));
  // The real outbox is asynchronous; refresh the exact receipt, never the POST.
  for (let i = 0; i < 15 && !shown().includes("Delivered to partner Portal"); i++) {
    await click("Check delivery");
    await new Promise(r => setTimeout(r, 30));
  }
  await vi.waitFor(() => expect(shown()).toContain("Delivered to partner Portal"));
  expect(sends()).toHaveLength(1);
  expect(button("Confirm and send proposal")).toBeUndefined();
  await show("neighbor");
  await vi.waitFor(() => expect(shown()).toContain("No proposals on this page."));
  expect(shown()).not.toContain("Delivered to partner Portal");
  await show();
  await vi.waitFor(() => expect(shown()).toContain("Delivered to partner Portal"));
  expect(shown()).not.toContain("Return two deployment notes");
  expect(sends()).toHaveLength(1);
});

const counterId = "rendered-counter-1";
const testingDigest = "a".repeat(64);
const originalCounterTerms = { revision: 1, objective: "Verify the partner release", acceptanceCondition: "Return two deployment notes" };
const proposedCounter = { revision: 2, objective: "Review release and recovery", acceptanceCondition: "Provide rollback notes and two checks",
  counterDigest: testingDigest, baseReviewDigest: "b".repeat(64), proposedAt: 2, state: "pending", accepted: false, workStarted: false };
const counterReceipt = { requestId: counterId, original: originalCounterTerms, counter: proposedCounter, decision: null };
const historyRow = { requestId: counterId, recipient, proposedAt: 1, delivery: "delivered", accepted: false };
it("checks sender proposal history explicitly while private drafts are unavailable", async () => {
  const drafts = "/orgs/recovery-org/partner-work-orders/drafts";
  const history = "/api/v1/portal/author/orgs/recovery-org/partner-work-orders/proposals";
  request.mockRejectedValue({ status: 503, message: "Private draft list unavailable" });
  let release!: (value: unknown) => void;
  const pending = new Promise(resolve => { release = resolve; });
  const page = { proposals: [{ ...historyRow, accepted: true }], next: null };
  freshRequest.mockReturnValueOnce(pending);
  try {
    await show("author", "recovery-org");
    await vi.waitFor(() => expect(shown()).toContain("Private draft list unavailable"));
    expect(request.mock.calls).toEqual([["author", "GET", drafts, undefined]]);
    expect(freshRequest).not.toHaveBeenCalled();
    expect(button("Preview proposal")).toBeUndefined();
    const check = await vi.waitFor(() => need(button("Check proposal history"), "independent history check"));
    await act(async () => { check.click(); check.click(); });
    expect(freshRequest.mock.calls).toEqual([["GET", history, undefined, { cache: "no-store" }]]);
    expect(shown()).not.toContain("No proposals on this page.");
    await act(async () => { release(page); });
    await vi.waitFor(() => expect(shown()).toContain("Agreement recorded"));
    expect(button("Review result attachment")).toBeDefined();
    expect(button("Review counteroffer")).toBeUndefined();
    expect(button("Retry private drafts")).toBeDefined();
    expect(button("Preview proposal")).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
    expect(freshRequest).toHaveBeenCalledTimes(1);
    freshRequest.mockResolvedValueOnce({ requestId: counterId, result: null });
    await click("Review result attachment");
    await vi.waitFor(() => expect(shown()).toContain("No result has been attached to this agreement."));
    expect(freshRequest.mock.calls[1]).toEqual(["GET", `${history}/${counterId}/result`, undefined, { cache: "no-store" }]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(button("Preview result attachment")).toBeUndefined();
    expect(shown()).not.toContain("Existing partner share");
  } finally { release(page); }
});

it("retries unavailable proposal history without claiming there are no proposals", async () => {
  request.mockRejectedValue({ status: 503, message: "Private draft list unavailable" });
  freshRequest.mockRejectedValueOnce({ status: 503, message: "Proposal history unavailable" })
    .mockResolvedValueOnce({ proposals: [{ ...historyRow, accepted: true }], next: null });
  await show("author", "recovery-org");
  await click("Check proposal history");
  await vi.waitFor(() => expect(shown()).toContain("Proposal history unavailable"));
  expect(shown()).not.toContain("No proposals on this page.");
  await click("Retry proposal history");
  await vi.waitFor(() => expect(shown()).toContain("Agreement recorded"));
  expect(request).toHaveBeenCalledTimes(1);
  expect(freshRequest.mock.calls.map(([method]) => method)).toEqual(["GET", "GET"]);
});

it("retries the same older proposal-history page after a temporary read failure", async () => {
  const latest = "/orgs/recovery-org/partner-work-orders/proposals";
  const cursor = "older page +/=";
  const older = `${latest}?before=${encodeURIComponent(cursor)}`;
  const latestPage = { proposals: [{ ...historyRow, recipient: "user:recent@fixture.test" }], next: cursor };
  const olderPage = { proposals: [{ ...historyRow, requestId: "older", recipient: "user:older@fixture.test", accepted: true }], next: null };
  request.mockImplementation(async (_a, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/drafts")) return { drafts: [], next: null };
    if (path === latest) return latestPage;
    if (path === older) throw { status: 503, message: "Older proposal history unavailable" };
    throw new Error("Unexpected proposal-history route");
  });
  freshRequest.mockImplementation(async (_method, path) => path.endsWith(older) ? olderPage : latestPage);

  await show("author", "recovery-org");
  await click("Older proposals");
  await vi.waitFor(() => expect(shown()).toContain("Older proposal history unavailable"));
  expect(shown()).toContain("user:recent@fixture.test");
  await click("Retry proposal history");

  expect(freshRequest.mock.calls).toEqual([
    ["GET", `/api/v1/portal/author${older}`, undefined, { cache: "no-store" }],
  ]);
  await vi.waitFor(() => expect(shown()).toContain("user:older@fixture.test"));
  expect(shown()).toContain("Agreement recorded");
  expect(shown()).not.toContain("Older proposal history unavailable");
  expect(request.mock.calls.map(([, method]) => method)).toEqual(["GET", "GET", "GET"]);
});

it("checks current partner decisions when returning to Latest proposals", async () => {
  const latest = "/orgs/latest-proposals-org/partner-work-orders/proposals";
  const cursor = "older";
  const recent = { ...historyRow, requestId: "exact-recent", recipient: "user:current-partner@fixture.test", accepted: false };
  const older = { ...historyRow, requestId: "exact-older", recipient: "user:older-partner@fixture.test", accepted: true };
  let current = recent;
  request.mockImplementation(async (account, method, path) => {
    expect([account, method]).toEqual(["author", "GET"]);
    if (path.endsWith("/drafts")) return { drafts: [], next: null };
    if (path === latest) return { proposals: [current], next: cursor };
    if (path === latest + "?before=older") return { proposals: [older], next: null };
    throw new Error("Unexpected proposal route");
  });
  let finish!: () => void;
  const allowFreshReply = new Promise<void>(resolve => { finish = resolve; });
  freshRequest.mockImplementation(async () => {
    await allowFreshReply;
    return { proposals: [current], next: cursor };
  });

  await show("author", "latest-proposals-org");
  await vi.waitFor(() => expect(shown()).toContain("user:current-partner@fixture.test"));
  expect(shown()).toContain("Not accepted");
  await click("Older proposals");
  await vi.waitFor(() => expect(shown()).toContain("user:older-partner@fixture.test"));
  expect(freshRequest).not.toHaveBeenCalled();

  // The separate partner changes the underlying receipt without invalidating this author's local cache.
  current = { ...recent, accepted: true };
  const latestButton = need(button("Latest proposals"), "Latest proposals");
  try {
    await act(async () => { latestButton.click(); latestButton.click(); });
    expect(freshRequest.mock.calls, "Latest proposals must read the current partner decision").toEqual([
      ["GET", "/api/v1/portal/author" + latest, undefined, { cache: "no-store" }],
    ]);
    expect(button("Latest proposals")?.disabled).toBe(true);
    expect(shown()).toContain("user:older-partner@fixture.test");
  } finally {
    await act(async () => { finish(); });
  }

  await vi.waitFor(() => expect(shown()).toContain("user:current-partner@fixture.test"));
  expect(root.querySelector('[data-proposal-request="exact-recent"]')?.textContent).toContain("Agreement recorded");
  expect(shown()).not.toContain("user:older-partner@fixture.test");
  expect(request.mock.calls.map(([, method, path]) => [method, path])).toEqual([
    ["GET", "/orgs/latest-proposals-org/partner-work-orders/drafts"], ["GET", latest], ["GET", latest + "?before=older"],
  ]);
});

it("withdraws an old empty-history claim when its explicit refresh fails", async () => {
  request.mockImplementation(async (_a, _m, p) => {
    if (p.endsWith("/drafts")) throw { status: 503, message: "Private draft list unavailable" };
    throw { status: 503, message: "Latest history unavailable" };
  });
  freshRequest.mockResolvedValueOnce({ proposals: [], next: null })
    .mockRejectedValueOnce({ status: 503, message: "Latest history unavailable" })
    .mockResolvedValueOnce({ proposals: [{ ...historyRow, accepted: true }], next: null });
  await show("author", "recovery-org");
  await click("Check proposal history");
  await vi.waitFor(() => expect(shown()).toContain("No proposals on this page."));
  await click("Latest proposals");
  await vi.waitFor(() => expect(shown()).toContain("Latest history unavailable"));
  expect(shown()).not.toContain("No proposals on this page.");
  await click("Retry proposal history");
  await vi.waitFor(() => expect(shown()).toContain("Agreement recorded"));
  expect(request.mock.calls.map(([, m]) => m)).toEqual(["GET"]);
  expect(freshRequest.mock.calls.map(([m]) => m)).toEqual(["GET", "GET", "GET"]);
});

it("ignores a held history check when the sender changes", async () => {
  request.mockRejectedValue({ status: 503, message: "Private draft list unavailable" });
  let release!: (value: unknown) => void;
  freshRequest.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  const page = { proposals: [{ ...historyRow, recipient: "user:old-partner@fixture.test" }], next: null };
  try {
    await show("author", "same-org");
    await click("Check proposal history");
    await show("neighbor", "same-org");
    await vi.waitFor(() => expect(button("Check proposal history")?.disabled).toBe(false));
    await act(async () => { release(page); });
    expect(shown()).not.toContain("old-partner");
    expect(freshRequest).toHaveBeenCalledTimes(1);
    expect(request.mock.calls.map(([a, m]) => [a, m])).toEqual([["author", "GET"], ["neighbor", "GET"]]);
  } finally { release(page); }
});

const counterPath = (p: string) => p.endsWith(`/proposals/${counterId}/counter`);

it("sender compares and recovers the exact revised agreement", async () => {
  const base = process.env.MINI_P69_COUNTER_ORIGIN_BASE;
  let receipt: Wire = counterReceipt;
  const fake = async (_a: string, m: string, p: string, b: Wire) => {
    if (p.endsWith("/drafts")) return { drafts: [], next: null };
    if (p.endsWith("/proposals")) return { proposals: [historyRow], next: null };
    if (!counterPath(p)) throw new Error("Unexpected counter route");
    if (m === "POST") receipt = { ...counterReceipt, counter: { ...proposedCounter, state: "accepted", accepted: true },
      decision: { ...b, decidedAt: 3, workStarted: false } };
    return receipt;
  };
  const call = base ? loopback(base) : fake;
  let digest: string | undefined;
  request.mockImplementation(async (a, m, p, b) => {
    const result = await call(a, m, p, b) as typeof counterReceipt;
    if (counterPath(p)) {
      if (m === "POST") throw new Error("Fixture discarded the successful decision reply");
      digest ??= result.counter.counterDigest;
    }
    return result;
  });
  await show();
  await vi.waitFor(() => expect(button("Review counteroffer")).toBeTruthy());
  expect(shown()).not.toContain("Verify the partner release");
  expect(request.mock.calls.filter(([, , p]) => counterPath(p))).toHaveLength(0);
  await click("Review counteroffer");
  const terms = ["Verify the partner release", "Return two deployment notes", "Review release and recovery", "Provide rollback notes and two checks"];
  await vi.waitFor(() => { for (const value of terms) expect(shown()).toContain(value); });
  expect(shown()).toContain("Original terms · Revision 1");
  expect(shown()).toContain("Revised terms · Revision 2");
  expect(digest).toMatch(/^[a-f0-9]{64}$/);
  await click("Decline counteroffer");
  await click("Cancel");
  expect(request.mock.calls.filter(([, m]) => m === "POST")).toHaveLength(0);
  await click("Accept revised terms");
  await click("Confirm accept counteroffer");
  await vi.waitFor(() => expect(shown()).toContain("Portal did not confirm this decision"));
  expect(button("Accept revised terms")).toBeUndefined();
  expect(button("Decline counteroffer")).toBeUndefined();
  await click("Check counteroffer decision");
  await vi.waitFor(() => expect(shown()).toContain("Revised terms accepted. No work started."));
  expect(request.mock.calls.filter(([, , p]) => counterPath(p)).map(([a, m, , b]) => [a, m, b])).toEqual([
    ["author", "GET", undefined], ["author", "POST", { counterDigest: digest, choice: "accept" }], ["author", "GET", undefined],
  ]);
  freshRequest.mockImplementation((method, path) =>
    request("author", method, path.replace(/^\/api\/v1\/portal\/author/, ""), undefined));
  await click("Latest proposals");
  await vi.waitFor(() => expect(button("Review counteroffer")?.disabled).toBe(false));
});

it.each(["direct reply", "exact recovery check"] as const)("P3769 keeps the exact confirmed agreement on its row after another review (%s)", async (mode) => {
  const secondId = "different-counter-same-partner";
  const secondRow = { ...historyRow, requestId: secondId, proposedAt: 2 };
  const rows = [historyRow, secondRow];
  const proposalPath = `/orgs/${org}/partner-work-orders/proposals`;
  const firstCounter = `${proposalPath}/${counterId}/counter`;
  const secondCounter = `${proposalPath}/${secondId}/counter`;
  let receipt: Wire = counterReceipt;
  let releaseSecond!: (value: unknown) => void;
  const secondReview = new Promise(resolve => { releaseSecond = resolve; });
  const secondReceipt = { ...counterReceipt, requestId: secondId, counter: null };
  request.mockImplementation(async (account, method, path, body: Wire) => {
    if (method === "GET" && path.endsWith("/drafts")) return { drafts: [], next: null };
    if (method === "GET" && path === proposalPath) return { proposals: rows, next: null };
    expect(account).toBe("author");
    if (method === "GET" && path === secondCounter) return secondReview;
    if (path !== firstCounter) throw new Error(`Unexpected request: ${method} ${path}`);
    if (method === "GET") return receipt;
    expect(method).toBe("POST");
    expect(body).toEqual({ counterDigest: testingDigest, choice: "accept" });
    receipt = { ...counterReceipt, counter: { ...proposedCounter, state: "accepted", accepted: true },
      decision: { ...body, decidedAt: 3, workStarted: false } };
    if (mode === "exact recovery check") throw new Error("Fixture discarded the recorded decision reply");
    return receipt;
  });
  freshRequest.mockResolvedValue({ proposals: rows, next: null });
  const row = (id: string) => need(root.querySelector(`[data-proposal-request="${id}"]`), id);
  const rowButton = (id: string, label: string) =>
    [...row(id).querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const review = async (id: string) => {
    const control = await vi.waitFor(() => {
      const b = rowButton(id, "Review counteroffer");
      expect(b?.disabled).toBe(false);
      return need(b, "counteroffer control");
    });
    await act(async () => { control.click(); });
  };

  try {
    await show();
    await vi.waitFor(() => expect(row(counterId).textContent).toContain("Not accepted"));
    expect(row(secondId).textContent).toContain("Not accepted");
    await review(counterId);
    await click("Accept revised terms");
    await click("Confirm accept counteroffer");
    if (mode === "exact recovery check") {
      await vi.waitFor(() => expect(shown()).toContain("Portal did not confirm this decision"));
      expect(rowButton(counterId, "Review result attachment")).toBeUndefined();
      await click("Check counteroffer decision");
    }
    await vi.waitFor(() => expect(row(counterId).textContent).toContain("Revised terms accepted"));
    await review(secondId);
    expect(row(counterId).textContent, "A confirmed partner agreement must remain recorded when changing rows").toContain("Agreement recorded");
    expect(rowButton(counterId, "Review result attachment")).toBeDefined();
    expect(rowButton(counterId, "Review withdrawal")).toBeUndefined();
    expect(row(secondId).textContent).toContain("Not accepted");
    expect(rowButton(secondId, "Review result attachment")).toBeUndefined();
    await act(async () => { releaseSecond(secondReceipt); });
    await vi.waitFor(() => expect(row(secondId).textContent).toContain("No counteroffer has been recorded"));
    expect(row(counterId).textContent).toContain("Agreement recorded");

    const calls = request.mock.calls.map(([, method, path]) => [method, path]);
    expect(calls).toEqual([
      ["GET", `/orgs/${org}/partner-work-orders/drafts`], ["GET", proposalPath], ["GET", firstCounter],
      ["POST", firstCounter], ...(mode === "exact recovery check" ? [["GET", firstCounter]] : []), ["GET", secondCounter],
    ]);
    expect(freshRequest).not.toHaveBeenCalled();
    await click("Latest proposals");
    await vi.waitFor(() => expect(row(counterId).textContent).toContain("Not accepted"));
    expect(rowButton(counterId, "Review result attachment")).toBeUndefined();
    expect(freshRequest.mock.calls).toEqual([["GET", `/api/v1/portal/author${proposalPath}`, undefined, { cache: "no-store" }]]);
  } finally { releaseSecond(secondReceipt); }
});

it("sender review hides absent or late counter terms and cannot confirm after changing account", async () => {
  let response: Promise<unknown> | undefined;
  request.mockImplementation(async (_a, _m, p) => {
    if (p.endsWith("/drafts")) return { drafts: [], next: null };
    if (p.endsWith("/proposals")) return { proposals: [historyRow], next: null };
    if (counterPath(p)) return response ?? { ...counterReceipt, counter: null };
    throw new Error("Unexpected counter route");
  });
  await show();
  await click("Review counteroffer");
  await vi.waitFor(() => expect(shown()).toContain("No counteroffer has been recorded"));
  expect(shown()).not.toContain("Verify the partner release");
  expect(button("Decline counteroffer")).toBeUndefined();

  let deliver!: (v: unknown) => void;
  response = new Promise(resolve => { deliver = resolve; });
  await click("Review counteroffer");
  await show("neighbor", "neighbor-org");
  await act(async () => { deliver(counterReceipt); });
  expect(shown()).not.toContain("Review release and recovery");

  response = Promise.resolve(counterReceipt);
  await show();
  await click("Review counteroffer");
  await click("Decline counteroffer");
  await vi.waitFor(() => expect(button("Confirm decline counteroffer")).toBeTruthy());
  await show("neighbor", "neighbor-org");
  await click("Confirm decline counteroffer");
  expect(request.mock.calls.filter(([, m]) => m === "POST")).toHaveLength(0);
  expect(shown()).not.toContain("Review release and recovery");
});

it("sender withdraws the reviewed revision once and recovers the receipt", async () => {
  const base = process.env.MINI_P69_WITHDRAWAL_ORIGIN_BASE;
  const id = process.env.MINI_P69_WITHDRAWAL_REQUEST ?? "withdraw-first";
  const url = `/orgs/${org}/partner-work-orders/proposals/${id}/withdrawal`;
  const preview = { requestId: id, revision: 2, digest: "f".repeat(64), recipient,
    objective: "Review recovery too", acceptanceCondition: "Return two notes and a recovery check", canWithdraw: true, withdrawal: null };
  let receipt: Wire | null = null;
  let displayed: { revision: number; digest: string } | undefined;
  const fallback = async (_a: string, m: string, p: string, body: Wire) => {
    if (p.endsWith("/drafts")) return { drafts: [], next: null };
    if (p.endsWith("/proposals")) return { proposals: [{ ...historyRow, requestId: id, withdrawal: receipt }], next: null };
    if (p === url && m === "GET") return { ...preview, canWithdraw: !receipt, withdrawal: receipt };
    if (p === url && m === "POST") {
      receipt = { ...body, withdrawnAt: 3, workStarted: false };
      return { requestId: id, withdrawal: receipt };
    }
    if (p.endsWith("/counter")) return { requestId: id, original: originalCounterTerms,
      counter: { ...proposedCounter, counterDigest: preview.digest, state: "withdrawn" }, withdrawal: receipt, decision: null };
    throw new Error("Unexpected route in sender withdrawal fixture");
  };
  const call = base ? loopback(base) : fallback;
  request.mockImplementation(async (a, m, p, b) => {
    const value = await call(a, m, p, b) as typeof preview;
    if (p === url && m === "GET") displayed ??= { revision: value.revision, digest: value.digest };
    if (p === url && m === "POST") throw new Error("Fixture discarded the successful withdrawal reply");
    return value;
  });
  await show();
  const row = await vi.waitFor(() => {
    const rows = [...root.querySelectorAll<HTMLLIElement>('ul[aria-label="Partner proposal history"] > li')];
    const row = rows.find(v => v.textContent?.includes("Delivered to partner Portal") && !v.textContent?.includes("Withdrawn"));
    expect(row).toBeTruthy();
    return need(row, "proposal row");
  });
  expect(shown()).not.toContain("Review recovery too");
  expect(request.mock.calls.filter(([, , p]) => p === url)).toHaveLength(0);
  const clickRow = async (text: string) => {
    const btn = [...row.querySelectorAll("button")].find(b => b.textContent?.trim() === text);
    expect(btn?.disabled).toBe(false);
    await act(async () => { need(btn, text).click(); });
  };
  await clickRow("Review withdrawal");
  await vi.waitFor(() => expect(shown()).toContain("Withdrawal review · Revision 2"));
  expect(shown()).toContain("Review recovery too");
  expect(shown()).toContain("Return two notes and a recovery check");
  await click("Withdraw reviewed revision");
  await click("Cancel");
  expect(request.mock.calls.filter(([, m, p]) => m === "POST" && p === url)).toHaveLength(0);
  await click("Withdraw reviewed revision");
  await click("Confirm withdrawal");
  await vi.waitFor(() => expect(shown()).toContain("Portal did not confirm withdrawal."));
  expect(button("Withdraw reviewed revision")).toBeUndefined();
  await click("Check that the withdrawal was saved");
  await vi.waitFor(() => expect(shown()).toContain("Proposal withdrawn. The original message was not recalled."));
  expect(row.textContent).toContain("Withdrawn");
  expect(displayed?.revision).toBe(2);
  expect(displayed?.digest).toMatch(/^[a-f0-9]{64}$/);
  expect(request.mock.calls.filter(([, , p]) => p === url).map(([a, m, , body]) => [a, m, body])).toEqual([
    ["author", "GET", undefined], ["author", "POST", displayed], ["author", "GET", undefined],
  ]);
  await clickRow("Review counteroffer");
  await vi.waitFor(() => expect(shown()).toContain("Proposal withdrawn. No terms can be accepted now."));
  expect(button("Accept revised terms")).toBeUndefined();
  expect(button("Decline counteroffer")).toBeUndefined();
});

it("switching account after a withdrawal review cannot withdraw the old proposal", async () => {
  const id = "withdraw-old-account";
  request.mockImplementation(async (_a, _m, p) => {
    if (p.endsWith("/drafts")) return { drafts: [], next: null };
    if (p.endsWith("/proposals")) return { proposals: [{ ...historyRow, requestId: id }], next: null };
    return { requestId: id, revision: 1, digest: "a".repeat(64), recipient, objective: "Old account proposal",
      acceptanceCondition: "Do not cross accounts", canWithdraw: true, withdrawal: null };
  });
  await show();
  await click("Review withdrawal");
  await click("Withdraw reviewed revision");
  await show("neighbor", "other-org");
  await click("Confirm withdrawal");
  expect(request.mock.calls.filter(([, m]) => m === "POST")).toHaveLength(0);
  expect(shown()).not.toContain("Old account proposal");
});

it("sender attaches one reviewed existing result and recovers the receipt", async () => {
  const base = process.env.MINI_P69_RESULT_ORIGIN_BASE;
  const id = process.env.MINI_P69_RESULT_REQUEST ?? "result-preview-one";
  const expectedShare = process.env.MINI_P69_RESULT_SHARE ?? "share-first";
  const siblingShare = process.env.MINI_P69_SIBLING_SHARE ?? "share-sibling";
  const path = `/orgs/${org}/partner-work-orders/proposals/${id}/result`;
  const agreement = { revision: 1, digest: "a".repeat(64) };
  const firstDigest = "b".repeat(64);
  const artifact = { title: "Launch packet", kind: "report", recipient, expiresAt: 5 };
  let stored: Wire | null = null;
  let recorded = false;
  const fallback = async (_a: string, m: string, p: string, body: Wire) => {
    if (p.endsWith("/drafts")) return { drafts: [], next: null };
    if (p.endsWith("/proposals")) return { proposals: [{ ...historyRow, requestId: id, accepted: true }], next: null };
    if (p.endsWith("/partner-shares")) {
      const share = { title: artifact.title, recipient, state: "live", createdAt: 1, createdBy: { id: "author" } };
      return { shares: [{ ...share, id: expectedShare }, { ...share, id: siblingShare },
        { ...share, id: "wrong-person", recipient: "user:different@fixture.test" },
        { ...share, id: "wrong-author", createdBy: { id: "another-author" } }] };
    }
    if (p === path && m === "GET") return { requestId: id, result: recorded ? stored : null };
    if (p === `${path}-preview`) return { ...artifact, requestId: id, state: "resultPreviewOnly", agreement, workStarted: false,
      shareId: body.shareId, resultDigest: body.shareId === expectedShare ? firstDigest : "c".repeat(64) };
    if (p === path && m === "POST") {
      stored = { ...body, agreement, attachedAt: 2, available: true, accepted: false, workStarted: false, artifact };
      return { requestId: id, result: stored };
    }
    throw new Error("Unexpected result attachment fixture route");
  };
  const call = base ? loopback(base) : fallback;
  let reviewedDigest: string | undefined;
  request.mockImplementation(async (a, m, p, b) => {
    const value = await call(a, m, p, b) as { resultDigest?: string };
    if (p === `${path}-preview` && b.shareId === expectedShare) reviewedDigest = value.resultDigest;
    if (p === path && m === "POST") throw new Error("Fixture discarded the successful attachment reply");
    return value;
  });
  await show();
  const row = await vi.waitFor(() => {
    const row = [...root.querySelectorAll<HTMLLIElement>("li[data-proposal-request]")].find(r => r.dataset.proposalRequest === id);
    expect(row).toBeTruthy();
    return need(row, "proposal row");
  });
  expect(request.mock.calls.filter(([, , p]) => p === path || p.endsWith("/partner-shares"))).toHaveLength(0);
  const openRow = async () => {
    const b = [...row.querySelectorAll("button")].find(v => v.textContent === "Review result attachment");
    expect(b).toBeTruthy();
    await act(async () => { need(b, "Review result attachment").click(); });
  };
  await openRow();
  const choose = async (id: string) => {
    const select = await vi.waitFor(() => {
      const select = row.querySelector("select");
      expect(select?.disabled).toBe(false);
      expect([...need(select, "share select").options].map(o => o.value)).toContain(id);
      return need(select, "share select");
    });
    expect([...select.options].map(o => o.value)).not.toContain("wrong-author");
    expect([...select.options].map(o => o.value)).not.toContain("wrong-person");
    await act(async () => { select.value = id; select.dispatchEvent(new Event("change", { bubbles: true })); });
  };
  await choose(siblingShare);
  await click("Preview result attachment");
  await vi.waitFor(() => expect(button("Attach reviewed result")).toBeTruthy());
  await act(() => {
    const select = need(row.querySelector("select"), "share select");
    const stale = need(button("Attach reviewed result"), "old attachment button");
    select.value = expectedShare;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    stale.click();
  });
  expect(button("Confirm result attachment")).toBeUndefined();
  expect(button("Attach reviewed result")).toBeUndefined();
  await click("Preview result attachment");
  await vi.waitFor(() => expect(shown()).toContain("Reviewed result · Agreement revision 1"));
  expect(shown()).toContain("Launch packet");
  await click("Attach reviewed result");
  await click("Cancel");
  expect(request.mock.calls.filter(([, m, p]) => m === "POST" && p === path)).toHaveLength(0);
  await click("Attach reviewed result");
  await click("Confirm result attachment");
  await vi.waitFor(() => expect(shown()).toContain("Portal did not confirm attachment."));
  expect(button("Attach reviewed result")).toBeUndefined();
  if (!base) {
    await click("Check that the result was attached");
    await vi.waitFor(() => expect(shown()).toContain("Portal has not confirmed this exact attachment."));
    expect(button("Attach reviewed result")).toBeUndefined();
    recorded = true;
  }
  await click("Check that the result was attached");
  await vi.waitFor(() => expect(shown()).toContain("Result attached to agreement revision 1. It has not been accepted."));
  expect(reviewedDigest).toMatch(/^[a-f0-9]{64}$/);
  expect(request.mock.calls.filter(([, , p]) => p === path).map(([a, m, , b]) => [a, m, b])).toEqual([
    ["author", "GET", undefined], ["author", "POST", { shareId: expectedShare, resultDigest: reviewedDigest }], ["author", "GET", undefined],
    ...(base ? [] : [["author", "GET", undefined]]),
  ]);
  await click("Close result attachment");
  expect(shown()).not.toContain("Launch packet");
  await openRow();
  await vi.waitFor(() => expect(shown()).toContain("It has not been accepted."));
  expect(request.mock.calls.filter(([, m, p]) => m === "POST" && p === path)).toHaveLength(1);
});

it.each(["closing", "switching accounts during"] as const)("%s result review before confirmation leaves the old proposal untouched", async (exit) => {
  const id = "old-result";
  const row = { ...historyRow, requestId: id, accepted: true };
  request.mockImplementation(async (_a, m, p) => {
    if (p.endsWith("/drafts")) return { drafts: [], next: null };
    if (p.endsWith("/proposals")) return { proposals: [row], next: null };
    if (p.endsWith("/partner-shares")) return { shares: [
      { id: "one-share", title: "Private original title", recipient, state: "live", createdAt: 1, createdBy: { id: "author" } },
    ] };
    if (p.endsWith("/result") && m === "GET") return { requestId: id, result: null };
    if (p.endsWith("/result-preview")) return { requestId: id, shareId: "one-share", state: "resultPreviewOnly",
      title: "Private original title", kind: "note", recipient, expiresAt: 8, agreement: { revision: 2, digest: "a".repeat(64) },
      resultDigest: "b".repeat(64), workStarted: false };
    throw new Error("No write after close");
  });
  await show();
  await click("Review result attachment");
  await vi.waitFor(() => expect(root.querySelector("select")?.disabled).toBe(false));
  await act(async () => { const s = need(root.querySelector("select"), "select"); s.value = "one-share"; s.dispatchEvent(new Event("change", { bubbles: true })); });
  await click("Preview result attachment");
  await click("Attach reviewed result");
  if (exit === "closing") {
    await act(async () => {
      need(button("Close result attachment"), "close attachment review").click();
      need(button("Confirm result attachment"), "stale confirmation").click();
      await Promise.resolve();
    });
  } else {
    await show("neighbor", "other-org");
    await click("Confirm result attachment");
  }
  expect(request.mock.calls.filter(([, m, p]) => m === "POST" && p.endsWith("/result"))).toHaveLength(0);
  expect(shown()).not.toContain("Private original title");
});

it("P125 author checks the exact result decision without reopening a revoked artifact", async () => {
  const base = process.env.MINI_P69_BASE;
  const id = process.env.MINI_P125_SENDER_REQUEST ?? "stored-result";
  const note = "Please add the restore check.";
  const path = `/orgs/${org}/partner-work-orders/proposals/${id}/result`;
  const agreement = { revision: 1, digest: "a".repeat(64) };
  const resultDigest = "b".repeat(64);
  const saved = { agreement, resultDigest, requestedAt: 150, note, workStarted: false };
  let receipt: unknown = { requestId: id, decision: null };
  const fallback = async (_account: string, method: string, route: string) => {
    if (method !== "GET") throw new Error("The result decision is read-only");
    if (route.endsWith("/drafts")) return { drafts: [], next: null };
    if (route.endsWith("/proposals")) return { proposals: [{ ...historyRow, requestId: id, accepted: true }], next: null };
    if (route === path) return { requestId: id, result: { agreement, resultDigest, available: false, accepted: false,
      shareId: "private-result", attachedAt: 100, artifact: null, workStarted: false } };
    if (route === `${path}-decision`) return receipt;
    throw new Error("Unexpected read");
  };
  request.mockImplementation(base ? loopback(base) : fallback);
  await show();
  const opener = await vi.waitFor(() => {
    const row = [...root.querySelectorAll<HTMLLIElement>("li[data-proposal-request]")].find(item => item.dataset.proposalRequest === id);
    const control = [...(row?.querySelectorAll("button") ?? [])].find(b => b.textContent === "Review result attachment");
    expect(control?.disabled).toBe(false);
    return need(control, "Review result attachment button");
  });
  await act(async () => opener.click());
  await vi.waitFor(() => expect(shown()).toContain("The attached result is no longer available."));
  expect(shown()).not.toContain(note);
  expect(request.mock.calls.some(([, , p]) => p === `${path}-decision`)).toBe(false);
  if (!base) {
    await click("Check result decision");
    await vi.waitFor(() => expect(shown()).toContain("This Portal can’t check change requests."));
    receipt = { requestId: id, binding: { agreement, resultDigest }, decision: null, changeRequest: null };
    await click("Check result decision");
    await vi.waitFor(() => expect(shown()).toContain("No result decision has been recorded."));
    receipt = { requestId: id, binding: { agreement, resultDigest }, decision: null, changeRequest: { ...saved, resultDigest: "c".repeat(64) } };
    await click("Check result decision");
    await vi.waitFor(() => expect(shown()).toContain("Portal did not return the exact result decision."));
    expect(shown()).not.toContain(note);
    receipt = { requestId: id, binding: { agreement, resultDigest }, decision: null, changeRequest: saved };
  }
  await click("Check result decision");
  await vi.waitFor(() => expect(shown()).toContain(note));
  expect(shown()).toContain("The recipient requested changes.");
  expect(shown()).toContain("Agreement recorded");
  expect(shown()).toContain("The attached result is no longer available.");
  expect(request.mock.calls.every(([, m, p]) => m === "GET" && !p.endsWith("/result-open"))).toBe(true);
  expect(request.mock.calls.filter(([, , p]) => p.endsWith("/result-decision")).every(([, , p]) => p === `${path}-decision`)).toBe(true);
});

it("P125 drops a late decision after changing the signed-in author", async () => {
  const id = "same-request";
  const agreement = { revision: 1, digest: "a".repeat(64) };
  const resultDigest = "b".repeat(64);
  let release!: (value: unknown) => void;
  const held = new Promise(resolve => { release = resolve; });
  request.mockImplementation(async (account, _method, p) => {
    if (p.endsWith("/drafts")) return { drafts: [], next: null };
    if (p.endsWith("/proposals")) return { proposals: [{ ...historyRow, requestId: id, accepted: true }], next: null };
    if (p.endsWith("/result")) return { requestId: id, result: { agreement, resultDigest, available: false, accepted: false,
      shareId: "private-result", attachedAt: 100, artifact: null, workStarted: false } };
    if (p.endsWith("/result-decision") && account === "author") return held;
    throw new Error("Unexpected read");
  });
  await show();
  await click("Review result attachment");
  await click("Check result decision");
  await show("neighbor");
  await click("Review result attachment");
  await vi.waitFor(() => expect(button("Check result decision")?.disabled).toBe(false));
  await act(async () => release({ requestId: id, binding: { agreement, resultDigest }, decision: null, changeRequest: { agreement, resultDigest,
    requestedAt: 5, workStarted: false, note: "Old author's private feedback" } }));
  expect(shown()).not.toContain("Old author's private feedback");
  expect(request.mock.calls.filter(([, , p]) => p.endsWith("/result-decision")).map(([account]) => account)).toEqual(["author"]);
});

it("explicitly rechecks a confirmed empty revised result picker without choosing or sending a share", async () => {
  const id = "fixture-revised", previous = "a".repeat(64), agreement = { revision: 1, digest: "b".repeat(64) };
  const result = `/orgs/${org}/partner-work-orders/proposals/${id}/result`;
  const replacement = `${result}-replacement/${previous}`;
  const original = "original-share";
  let reads = 0;
  const option = (id: string, author = "author", to = recipient) =>
    ({ id, title: "Fixture packet", createdBy: { id: author }, recipient: to, state: "live", createdAt: 1 });
  request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/drafts")) return { drafts: [], next: null };
    if (path.endsWith("/proposals")) return { proposals: [{ ...historyRow, requestId: id, accepted: true }], next: null };
    if (path === result) return { requestId: id, result: { agreement, resultDigest: previous, shareId: original,
      available: false, artifact: null, attachedAt: 2, accepted: false, workStarted: false } };
    if (path === `${result}-decision`) return { requestId: id, binding: { agreement, resultDigest: previous }, decision: null,
      changeRequest: { agreement, resultDigest: previous, requestedAt: 3, note: "Fixture feedback", workStarted: false } };
    if (path === replacement) return { requestId: id, previousResultDigest: previous, replacement: null };
    if (path.endsWith("/partner-shares")) {
      reads++;
      if (reads === 1) return { shares: [] };
      if (reads === 2) throw { status: 503, code: "unavailable", message: "Could not check live shares for this revised result." };
      return { shares: [option(original), option("new-share"), option("other-author", "other"), option("wrong-recipient", "author", "user:other@fixture.test")] };
    }
    throw new Error("Unexpected fixture read");
  });
  const empty = "No other live shares you created for this partner are available.";
  await show();
  await click("Review result attachment");
  await click("Check result decision");
  await click("Prepare or check a revised result");
  await vi.waitFor(() => expect(shown()).toContain(empty));
  const openAgain = button("Check revised result again");
  expect(openAgain, "An empty revised picker must offer a deliberate fresh check").toBeDefined();
  await act(() => { openAgain?.click(); openAgain?.click(); });
  await vi.waitFor(() => expect(shown()).toContain("Could not check live shares for this revised result."));
  expect(shown()).not.toContain(empty);
  expect(root.querySelector("select")).toBeNull();
  await click("Check revised result again");
  const select = await vi.waitFor(() => need(root.querySelector("select"), "revised share selector"));
  expect([...select.options].map(option => option.value)).toEqual(["", "new-share"]);
  expect(select.value).toBe("");
  expect(button("Preview revised result")?.disabled).toBe(true);
  expect(request.mock.calls.filter(([, , path]) => path === replacement || path.endsWith("/partner-shares")).map(([, , path]) => path))
    .toEqual(Array.from({ length: 3 }, () => [replacement, `/orgs/${org}/partner-shares`]).flat());
  expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
});

it("P126 sender saves the exact reviewed revision privately and checks without another submission", async () => {
  const base = process.env.MINI_P69_BASE;
  const id = process.env.MINI_P126_SENDER_REQUEST ?? "original-request";
  const previousResultDigest = process.env.MINI_P126_PREVIOUS_DIGEST ?? "a".repeat(64);
  const expectedShare = process.env.MINI_P126_REVISED_SHARE ?? "revised-share";
  const result = `/orgs/${org}/partner-work-orders/proposals/${id}/result`;
  const path = `${result}-replacement/${previousResultDigest}`;
  const previewPath = `${result}-replacement-preview`;
  const publishPath = `${path}/publish`;
  const publishOnly = process.env.MINI_P126_PUBLISH_SENDER === "1";
  const agreement = { revision: 1, digest: "b".repeat(64) };
  const oldShare = "original-share";
  const feedback = "Please add the restore check.";
  const option = (id: string, createdBy = "author", to = recipient) =>
    ({ id, title: "Launch packet", createdBy: { id: createdBy }, recipient: to, state: "live", createdAt: 1 });
  const plan = (shareId: string) => ({
    state: "resultReplacementPreviewOnly", requestId: id, agreement, previousResultDigest, changesRequestedAt: 3, workStarted: false,
    reviewDigest: (shareId === expectedShare ? "c" : "d").repeat(64),
    candidate: { state: "resultPreviewOnly", requestId: id, agreement, shareId, title: "Launch packet", kind: "report",
      recipient, expiresAt: Date.now() + 60_000, resultDigest: (shareId === expectedShare ? "e" : "f").repeat(64), workStarted: false },
  });
  let saved: {
    shareId: string; reviewDigest: string; resultDigest: string; available: boolean;
    [key: string]: unknown;
  } | null = null;
  const fallback = async (_account: string, method: string, p: string, body: Wire) => {
    if (p.endsWith("/drafts")) return { drafts: [], next: null };
    if (p.endsWith("/proposals")) return { proposals: [{ ...historyRow, requestId: id, accepted: true }], next: null };
    if (p === result) return { requestId: id, result: { agreement, resultDigest: previousResultDigest, shareId: oldShare,
      available: false, artifact: null, attachedAt: 2, accepted: false, workStarted: false } };
    if (p === `${result}-decision`) return { requestId: id, binding: { agreement, resultDigest: previousResultDigest },
      decision: null, changeRequest: { agreement, resultDigest: previousResultDigest, requestedAt: 3, note: feedback, workStarted: false } };
    if (p.endsWith("/partner-shares")) return { shares: [option(oldShare), option(expectedShare), option("same-title-other"),
      option("another-author", "other"), option("different-recipient", "author", "user:other@fixture.test")] };
    if (p === previewPath) return plan(String(body.shareId));
    if (p === path && method === "GET") return { requestId: id, previousResultDigest, replacement: saved };
    if (p === path && method === "POST") {
      if (String(body.shareId) === "same-title-other") throw { status: 404, code: "not_found", message: "This result share is not available for this agreement." };
      const reviewed = plan(String(body.shareId));
      saved = { state: "privateReplacement", agreement, previousResultDigest, shareId: String(body.shareId),
        resultDigest: reviewed.candidate.resultDigest, reviewDigest: reviewed.reviewDigest, savedAt: 8, available: true, workStarted: false };
      return { requestId: id, previousResultDigest, replacement: saved };
    }
    if (p === publishPath && method === "POST") {
      expect(body).toEqual({ reviewDigest: saved?.reviewDigest });
      if (!saved?.available) throw { status: 403, message: "This share has been revoked." };
      saved = { ...saved, publishedAt: 9 };
      return { requestId: id, previousResultDigest, replacement: saved };
    }
    throw new Error("Unexpected replacement request");
  };
  const call = base ? loopback(base) : fallback;
  let exactReviewed: string | undefined;
  let corruptCheck = false;
  let revokeOnConfirm = false;
  request.mockImplementation(async (a, m, p, b) => {
    if (!base && p === publishPath && revokeOnConfirm && saved) saved = { ...saved, available: false };
    const reply = await call(a, m, p, b);
    if (p === path && m === "GET" && corruptCheck && saved) {
      corruptCheck = false;
      return { requestId: id, previousResultDigest, replacement: { ...saved, resultDigest: "d".repeat(64) } };
    }
    if (p === path && m === "GET" && !exactReviewed) exactReviewed =
      (reply as { replacement?: { reviewDigest: string } })?.replacement?.reviewDigest;
    if (p === publishPath && m === "POST") throw new Error("Fixture withheld the committed publication");
    if (p === previewPath && b.shareId === expectedShare) exactReviewed = (reply as { reviewDigest: string }).reviewDigest;
    if (m === "POST" && p === path) throw new Error("Fixture withheld the committed private save");
    return reply;
  });
  const open = async () => {
    const control = await vi.waitFor(() => {
      const row = [...root.querySelectorAll<HTMLLIElement>("li[data-proposal-request]")].find(item => item.dataset.proposalRequest === id);
      const b = [...(row?.querySelectorAll("button") ?? [])].find(el => el.textContent === "Review result attachment");
      expect(b?.disabled).toBe(false);
      return need(b, "Review result attachment button");
    });
    await act(async () => control.click());
    expect(button("Prepare or check a revised result")).toBeUndefined();
    await click("Check result decision");
    await vi.waitFor(() => expect(shown()).toContain(feedback));
    await click("Prepare or check a revised result");
  };
  const select = async (share: string) => {
    const choose = await vi.waitFor(() => {
      const s = root.querySelector("select");
      expect(s?.disabled).toBe(false);
      return need(s, "select");
    });
    expect([...choose.options].map(o => o.value)).not.toContain(oldShare);
    expect([...choose.options].map(o => o.value)).not.toContain("another-author");
    expect([...choose.options].map(o => o.value)).not.toContain("different-recipient");
    await act(async () => { choose.value = share; choose.dispatchEvent(new Event("change", { bubbles: true })); });
  };
  const writes = () => request.mock.calls.filter(([, m, p]) => p === path && m === "POST");
  const publications = () => request.mock.calls.filter(([, m, p]) => p === publishPath && m === "POST");
  async function publishAndRecover() {
    await vi.waitFor(() => expect(shown()).toContain("Revision saved privately"));
    expect(shown()).toContain(expectedShare);
    await click("Share revision for review");
    await click("Cancel");
    expect(publications()).toHaveLength(0);
    if (!base) {
      await click("Share revision for review");
      await act(async () => {
        need(button("Close result attachment"), "close result review").click();
        need(button("Confirm sharing this revision"), "old publish confirmation").click();
        await Promise.resolve();
      });
      expect(publications()).toHaveLength(0);
      await open();
      await vi.waitFor(() => expect(shown()).toContain("Revision saved privately"));
    }
    expect(shown()).toContain("Not shared on this agreement.");
    await click("Share revision for review");
    await click("Confirm sharing this revision");
    await vi.waitFor(() => expect(shown()).toContain("Portal did not confirm sharing."));
    expect(shown(), "A lost publication reply must not say the revision was not shared").not.toContain("Not shared on this agreement.");
    expect(shown()).toContain("Sharing has not been confirmed.");
    expect(publications().map(c => c[3])).toEqual([{ reviewDigest: exactReviewed }]);
    expect(button("Share revision for review")).toBeUndefined();
    if (!base) {
      corruptCheck = true;
      await click("Check whether revision was shared");
      await vi.waitFor(() => expect(shown()).toContain("Portal did not confirm the exact revised result."));
      expect(shown()).not.toContain("Revision shared on this agreement");
      expect(shown()).not.toContain("Not shared on this agreement.");
      expect(shown()).toContain("Sharing has not been confirmed.");
    }
    const beforeCheck = request.mock.calls.length;
    await click("Check whether revision was shared");
    await vi.waitFor(() => expect(shown()).toContain("Revision shared on this agreement"));
    expect(shown()).not.toContain("Sharing has not been confirmed.");
    expect(shown()).not.toContain("Not shared on this agreement.");
    expect(request.mock.calls.slice(beforeCheck).map(([, m, p]) => [m, p])).toEqual([["GET", path]]);
    expect(shown()).toContain(feedback);
    expect(shown()).toContain("Agreement recorded");
    await click("Close result attachment");
    await open();
    await vi.waitFor(() => expect(shown()).toContain("Revision shared on this agreement"));
    expect(publications()).toHaveLength(1);
    expect(button("Share revision for review")).toBeUndefined();
  }
  await show(); await open();
  if (publishOnly) {
    await publishAndRecover();
    expect(writes()).toHaveLength(0);
    return;
  }
  await vi.waitFor(() => expect(button("Preview revised result")?.disabled).toBe(true));
  if (!base) {
    await select("same-title-other"); await click("Preview revised result");
    await vi.waitFor(() => expect(button("Save revised result privately")).toBeTruthy());
    await act(() => {
      const choose = need(root.querySelector("select"), "revision share select");
      const stale = need(button("Save revised result privately"), "old private save button");
      choose.value = expectedShare;
      choose.dispatchEvent(new Event("change", { bubbles: true }));
      stale.click();
    });
    expect(button("Confirm private revision save")).toBeUndefined();
    expect(writes()).toHaveLength(0);
    await select("same-title-other"); await click("Preview revised result");
    await click("Save revised result privately"); await click("Confirm private revision save");
    await vi.waitFor(() => expect(shown()).toContain("This result share is not available"));
    expect(button("Save revised result privately")).toBeUndefined();
    await click("Prepare or check a revised result");
  }
  await select(expectedShare); await click("Preview revised result");
  await click("Save revised result privately"); await click("Cancel");
  expect(writes()).toHaveLength(base ? 0 : 1);
  await click("Save revised result privately"); await click("Confirm private revision save");
  await vi.waitFor(() => expect(shown()).toContain("Portal did not confirm the private save."));
  expect(exactReviewed).toMatch(/^[a-f0-9]{64}$/);
  expect(writes().at(-1)?.[3]).toEqual({ shareId: expectedShare, reviewDigest: exactReviewed });
  expect(button("Save revised result privately")).toBeUndefined();
  await click("Check saved revision");
  await vi.waitFor(() => expect(shown()).toContain("Revision saved privately"));
  expect(shown()).toContain("Not shared on this agreement.");
  expect(shown()).toContain(feedback);
  expect(shown()).toContain("Agreement recorded");
  const count = writes().length;
  await click("Close result attachment");
  await open();
  await vi.waitFor(() => expect(shown()).toContain("Revision saved privately"));
  expect(writes()).toHaveLength(count);
  expect(button("Save revised result privately")).toBeUndefined();
  expect(request.mock.calls.filter(([, m, p]) => m === "POST" && p !== path && p !== previewPath)).toHaveLength(0);
  if (!base) {
    const privateReceipt = saved;
    await publishAndRecover();
    if (!privateReceipt) throw new Error("Expected private receipt fixture");
    saved = privateReceipt;
    await click("Close result attachment");
    await open();
    await click("Share revision for review");
    revokeOnConfirm = true;
    await click("Confirm sharing this revision");
    await vi.waitFor(() => expect(shown()).toContain("This share has been revoked."));
    await click("Check whether revision was shared");
    await vi.waitFor(() => expect(shown()).toContain("The saved share is no longer available."));
    expect(button("Share revision for review")).toBeUndefined();
    expect(publications()).toHaveLength(2);
  }
});

it("P126 drops a late revised-result preview when the account changes", async () => {
  const id = "scope-change-result";
  const previousResultDigest = "a".repeat(64);
  const agreement = { revision: 1, digest: "b".repeat(64) };
  let release!: (value: unknown) => void;
  const held = new Promise(resolve => { release = resolve; });
  request.mockImplementation(async (a, _m, p) => {
    if (p.endsWith("/drafts")) return { drafts: [], next: null };
    if (p.endsWith("/proposals")) return { proposals: a === "author" ? [{ ...historyRow, requestId: id, accepted: true }] : [], next: null };
    if (p.endsWith("/result")) return { requestId: id, result: { agreement, resultDigest: previousResultDigest,
      shareId: "original-share", available: false, artifact: null, attachedAt: 2, accepted: false, workStarted: false } };
    if (p.endsWith("/result-decision")) return { requestId: id, binding: { agreement, resultDigest: previousResultDigest }, decision: null,
      changeRequest: { agreement, resultDigest: previousResultDigest, requestedAt: 3, note: "Earlier notes", workStarted: false } };
    if (p.includes("/result-replacement/")) return { requestId: id, previousResultDigest, replacement: null };
    if (p.endsWith("/partner-shares")) return { shares: [{ id: "other-share", title: "A saved artifact", createdBy: { id: "author" },
      recipient, state: "live", createdAt: 1 }] };
    if (p.endsWith("/result-replacement-preview") && a === "author") return held;
    throw new Error("Unexpected path");
  });
  await show(); await click("Review result attachment"); await click("Check result decision"); await click("Prepare or check a revised result");
  const select = await vi.waitFor(() => {
    const s = root.querySelector("select");
    expect(s?.disabled).toBe(false);
    return need(s, "select");
  });
  await act(async () => { select.value = "other-share"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await click("Preview revised result");
  await vi.waitFor(() => expect(request.mock.calls.some(([, , p]) => p.endsWith("/result-replacement-preview"))).toBe(true));
  await show("neighbor");
  await act(async () => release({ state: "resultReplacementPreviewOnly", requestId: id, agreement, previousResultDigest,
    reviewDigest: "c".repeat(64), changesRequestedAt: 3, workStarted: false, candidate: { state: "resultPreviewOnly",
      requestId: id, shareId: "other-share", agreement, resultDigest: "f".repeat(64), title: "Old author confidential preview",
      kind: "report", recipient, expiresAt: Date.now() + 60_000, workStarted: false } }));
  expect(shown()).not.toContain("Old author confidential preview");
  expect(button("Save revised result privately")).toBeUndefined();
  expect(request.mock.calls.filter(([, m, p]) => m === "POST" && p.includes("/result-replacement/"))).toHaveLength(0);
});

it("keeps the sender’s revised result selection while checking the same decision again", async () => {
  const id = "repeat-original-decision";
  const previousResultDigest = "a".repeat(64);
  const agreement = { revision: 1, digest: "b".repeat(64) };
  const saved = { requestId: id, binding: { agreement, resultDigest: previousResultDigest }, decision: null,
    changeRequest: { agreement, resultDigest: previousResultDigest, requestedAt: 3, note: "Fixture change request", workStarted: false } };
  let release = (_value: unknown): void => {};
  const held = new Promise<unknown>(resolve => { release = resolve; });
  let nextDecision: unknown = saved;
  request.mockImplementation(async (_account, method, path) => {
    if (method !== "GET") throw new Error("The fixture is read-only");
    if (path.endsWith("/drafts")) return { drafts: [], next: null };
    if (path.endsWith("/proposals")) return { proposals: [{ ...historyRow, requestId: id, accepted: true }], next: null };
    if (path.endsWith("/result")) return { requestId: id, result: { agreement, resultDigest: previousResultDigest,
      shareId: "original-share", available: false, artifact: null, attachedAt: 2, accepted: false, workStarted: false } };
    if (path.endsWith("/result-decision")) return nextDecision;
    if (path.includes("/result-replacement/")) return { requestId: id, previousResultDigest, replacement: null };
    if (path.endsWith("/partner-shares")) return { shares: [{ id: "revised-share", title: "Replacement fixture",
      createdBy: { id: "author" }, recipient, state: "live", createdAt: 1 }] };
    throw new Error("Unexpected fixture read");
  });
  await show();
  await click("Review result attachment");
  await click("Check result decision");
  await click("Prepare or check a revised result");
  const select = await vi.waitFor(() => need(root.querySelector<HTMLSelectElement>("select"), "replacement selection"));
  await act(() => {
    select.value = "revised-share";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  nextDecision = held;
  try {
    await click("Check result decision");
    expect(root.contains(select)).toBe(true);
    expect(select.value).toBe("revised-share");
    expect(button("Preview revised result")?.disabled).toBe(true);
    expect(shown()).toContain("Checking the current result decision.");
  } finally {
    await act(async () => { release(saved); await held; });
  }
  await vi.waitFor(() => expect(button("Preview revised result")?.disabled).toBe(false));
  expect(select.value).toBe("revised-share");

  nextDecision = { ...saved, binding: { agreement, resultDigest: "f".repeat(64) } };
  await click("Check result decision");
  await vi.waitFor(() => expect(shown()).toContain("Portal did not return the exact result decision."));
  expect(root.contains(select)).toBe(false);
  expect(button("Preview revised result")).toBeUndefined();
  expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
});

it("P127 sender checks the exact revised decision without repeating the original", async () => {
  const base = process.env.MINI_P127_SENDER_BASE;
  const id = process.env.MINI_P126_SENDER_REQUEST ?? "original-for-sender-review";
  const prior = process.env.MINI_P126_PREVIOUS_DIGEST ?? "a".repeat(64);
  const revised = process.env.MINI_P126_RESULT_DIGEST ?? "d".repeat(64);
  const result = `/orgs/${org}/partner-work-orders/proposals/${id}/result`;
  const savedPath = `${result}-replacement/${prior}`;
  const decisionPath = `${savedPath}/decision/${revised}`;
  const agreement = { revision: 1, digest: "b".repeat(64) };
  const note = "Please add the restore check.";
  let scenario: "awaiting" | "wrong" | "approved" | "late" = "awaiting";
  let release!: () => void;
  const approved = () => ({ requestId: id, version: 2, previousResultDigest: prior, resultDigest: revised,
    agreement, publishedAt: 9, reviewState: "approved", approval: { acceptedAt: 11, workStarted: false }, workStarted: false });
  const real = base ? loopback(base) : undefined;
  request.mockImplementation(async (account, method, path, body) => {
    expect(method).toBe("GET");
    if (real) return real(account, method, path, body);
    if (path.endsWith("/drafts")) return { drafts: [], next: null };
    if (path.endsWith("/proposals")) return { proposals: [{ ...historyRow, requestId: id, accepted: true }], next: null };
    if (path === result) return { requestId: id, result: { agreement, resultDigest: prior, shareId: "old",
      available: false, artifact: null, attachedAt: 2, accepted: false, workStarted: false } };
    if (path === `${result}-decision`) return { requestId: id, binding: { agreement, resultDigest: prior },
      decision: null, changeRequest: { agreement, resultDigest: prior, requestedAt: 3, note, workStarted: false } };
    if (path === savedPath) return { requestId: id, previousResultDigest: prior, replacement: {
      state: "privateReplacement", agreement, previousResultDigest: prior, shareId: "revised",
      resultDigest: revised, reviewDigest: "e".repeat(64), savedAt: 8, publishedAt: 9, available: false, workStarted: false,
    } };
    if (path === decisionPath) {
      if (scenario === "wrong") return { ...approved(), resultDigest: prior };
      if (scenario === "late") return new Promise(resolve => { release = () => resolve(approved()); });
      if (scenario === "awaiting") return { ...approved(), reviewState: "awaitingReview", approval: null };
      return approved();
    }
    throw new Error("Unexpected revised decision read");
  });
  const author = async () => {
    await show();
    const control = await vi.waitFor(() => {
      const row = [...root.querySelectorAll<HTMLLIElement>("li[data-proposal-request]")].find(x => x.dataset.proposalRequest === id);
      const b = [...(row?.querySelectorAll("button") ?? [])].find(x => x.textContent === "Review result attachment");
      expect(b?.disabled).toBe(false);
      return need(b, "Review result attachment button");
    });
    await act(async () => control.click());
    await click("Check result decision");
    await click("Prepare or check a revised result");
    await vi.waitFor(() => expect(shown()).toContain("Revision shared on this agreement"));
    expect(shown()).toContain("The saved share is no longer available.");
  };
  const reads = () => request.mock.calls.filter(([, , p]) => p === decisionPath);
  await author();
  expect(reads()).toHaveLength(0);
  if (!base) {
    await click("Check revised result decision");
    await vi.waitFor(() => expect(shown()).toContain("Version 2 is awaiting review."));
    scenario = "wrong";
    await click("Check revised result decision");
    await vi.waitFor(() => expect(shown()).toContain("Portal could not verify the decision for this exact revised result."));
    expect(shown()).not.toContain("Version 2 approved");
    expect(shown()).not.toContain("Version 2 is awaiting review.");
    scenario = "late";
    await click("Check revised result decision");
    await show("neighbor", "other-org", false);
    await act(async () => release());
    expect(shown()).not.toContain("Version 2 approved");
    expect(shown()).not.toContain(note);
    scenario = "approved";
    await author();
  }
  await click("Check revised result decision");
  await vi.waitFor(() => expect(shown()).toContain("Version 2 approved"));
  expect(shown()).toContain(note);
  expect(shown()).not.toContain("Only the new fixture recovery evidence");
  expect(reads()).toHaveLength(base ? 1 : 4);
  expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
});

it("dismisses a team's private partner draft discard review when changing organisation", async () => {
  const id = "fixture-draft-scope";
  request.mockImplementation(async (_account, method, path) => {
    if (method === "DELETE") return { state: "discarded", requestId: id };
    if (path.endsWith("/drafts")) return { drafts: [{ requestId: id, recipient, savedAt: 1 }], next: null };
    if (path.endsWith("/proposals")) return { proposals: [], next: null };
    if (path.endsWith(`/drafts/${id}`)) return {
      state: "privateDraft", requestId: id, reviewDigest: "a".repeat(64), savedAt: 1, blockers: [],
      candidate: { recipient: { address: recipient, portal: "fixture.test" }, objective: "Review a release", acceptanceCondition: "Share two notes" },
    };
    throw new Error("Unexpected fixture request");
  });
  await show("author", "original-org");
  await click("Open draft");
  await click("Review discard");
  const stale = need(button("Discard draft"), "original discard");
  await show("author", "next-org");
  expect(button("Discard draft")).toBeUndefined();
  await act(() => stale.click());
  expect(request.mock.calls.filter(([, method]) => method === "DELETE")).toEqual([]);
  await click("Open draft");
  await click("Review discard");
  await click("Discard draft");
  expect(request.mock.calls.filter(([, method]) => method === "DELETE")).toEqual([
    ["author", "DELETE", `/orgs/next-org/partner-work-orders/drafts/${id}`, undefined],
  ]);
});

it.each(["empty", "unavailable", "already attached", "closed"] as const)("can recheck an empty or unavailable attachment roster without contacting the partner (%s)", async mode => {
  const id = `attachment-list-${mode.replace(" ", "-")}`;
  const resultPath = `/orgs/${org}/partner-work-orders/proposals/${id}/result`;
  const sharesPath = `/orgs/${org}/partner-shares`;
  const freshPath = `/api/v1/portal/author${resultPath}`;
  const share = { id: "exact-share", snapshotId: "fixture-snapshot", title: "Same result title", recipient,
    createdBy: { id: "author" }, createdAt: 1, state: "live" };
  const roster = { shares: [
    { ...share, id: "different-recipient", recipient: "user:someone-else@fixture.test" },
    { ...share, id: "revoked", state: "revoked" },
    { ...share, id: "different-author", createdBy: { id: "another-author" } },
    share,
  ] };
  const saved = { requestId: id, result: { agreement:{ revision:2, digest:"a".repeat(64) },
    resultDigest:"b".repeat(64), shareId:"exact-share", attachedAt:20, available:true, accepted:false, workStarted:false,
    artifact:{ title:"Current agreed artifact", kind:"note", recipient, expiresAt:9_000_000_000_000 } } };
  let sharesReads = 0;
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  request.mockImplementation(async (account, method, url) => {
    expect([account, method]).toEqual(["author", "GET"]);
    if (url.endsWith("/drafts")) return { drafts:[], next:null };
    if (url.endsWith("/proposals")) return { proposals:[{ ...historyRow, requestId:id, accepted:true }], next:null };
    if (url === resultPath) return { requestId:id, result:null };
    if (url === sharesPath) {
      if (++sharesReads > 1) return roster;
      if (mode === "unavailable") throw { status:404, code:"not_found", message:"Fixture share list route unavailable" };
      return { shares:[] };
    }
    throw new Error("Unexpected attachment roster request");
  });
  freshRequest.mockImplementation(async (...args) => {
    expect(args).toEqual(["GET", freshPath, undefined, { cache:"no-store" }]);
    await held;
    return mode === "already attached" ? saved : { requestId:id, result:null };
  });
  try {
    await show();
    await click("Review result attachment");
    const copy = mode === "unavailable" ? "Could not check live shares for this partner." : "No live shares you created for this partner are available.";
    await vi.waitFor(() => expect(shown(), "An empty or unavailable partner roster can be checked in place").toContain(copy));
    if (mode === "unavailable") expect(shown()).not.toContain("No live shares you created");
    const retry = button("Check available shares");
    expect(retry, "An empty or unavailable partner roster can be checked in place").toBeDefined();
    if (mode === "closed") {
      await act(() => { need(button("Close result attachment"), "close").click(); retry?.click(); });
      expect(freshRequest).not.toHaveBeenCalled();
      expect(sharesReads).toBe(1);
      return;
    }
    await act(() => { retry?.click(); retry?.click(); });
    expect(freshRequest).toHaveBeenCalledTimes(1);
    expect(sharesReads).toBe(1);
    expect(shown()).toContain("Checking result");
    expect(shown()).not.toContain(copy);
    await act(async () => { finish(); await held; });
    if (mode === "already attached") {
      await vi.waitFor(() => expect(shown()).toContain("Current agreed artifact"));
      expect(sharesReads).toBe(1);
      expect(button("Preview result attachment")).toBeUndefined();
    } else {
      await vi.waitFor(() => expect(button("Preview result attachment")?.disabled).toBe(true));
      const select = need(root.querySelector<HTMLSelectElement>('select'), "existing share choices");
      expect([...select.options].map(o => o.value)).toEqual(["", "exact-share"]);
      expect(select.value).toBe("");
      expect(sharesReads).toBe(2);
    }
    await act(() => retry?.click());
    expect(freshRequest).toHaveBeenCalledTimes(1);
    expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  } finally { finish(); }
});

it("retries the exact partner attachment lookup after an unusable cached reply", async () => {
  const id = "attachment-retry";
  const path = `/orgs/${org}/partner-work-orders/proposals/${id}/result`;
  const agreement = { revision:2, digest:"a".repeat(64) };
  request.mockImplementation(async (_account, method, url) => {
    expect(method).toBe("GET");
    if (url.endsWith("/drafts")) return { drafts:[], next:null };
    if (url.endsWith("/proposals")) return { proposals:[{ ...historyRow, requestId:id, accepted:true }], next:null };
    if (url === path) return { requestId:id }; // Temporarily unusable successful reply is cached below the component.
    throw new Error("Unexpected partner attachment fixture route");
  });
  freshRequest.mockResolvedValue({ requestId:id, result: { agreement, resultDigest:"b".repeat(64), shareId:"current-share",
    attachedAt:20, available:true, accepted:false, workStarted:false,
    artifact:{ title:"Current agreed artifact", kind:"note", recipient, expiresAt:9_000_000_000_000 } } });
  await show();
  await click("Review result attachment");
  await vi.waitFor(() => expect(shown()).toContain("Portal did not return the exact result receipt"));
  expect(freshRequest).not.toHaveBeenCalled();
  await click("Retry attachment lookup");
  expect(freshRequest, "Explicit attachment retry must make a fresh exact GET").toHaveBeenCalledExactlyOnceWith(
    "GET", `/api/v1/portal/author${path}`, undefined, { cache:"no-store" });
  await vi.waitFor(() => expect(shown()).toContain("Result attached to agreement revision 2."));
  expect(shown()).toContain("Current agreed artifact");
  expect(button("Retry attachment lookup")).toBeUndefined();
  expect(request.mock.calls.filter(([, , p]) => p === path)).toHaveLength(1);
  expect(request.mock.calls.some(([, method]) => method !== "GET")).toBe(false);
});
