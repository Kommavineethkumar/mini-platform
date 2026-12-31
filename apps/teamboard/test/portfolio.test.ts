// @vitest-environment happy-dom
// The portfolio lead view over two projects: the rows and timeline the model builds, and the view itself (changes since the
// last review, risks with who decides, keyboard walk, marking reviewed) against a fake portal; a limited viewer sees none of it.
import { request as httpRequest } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { buildPortfolioTimeline, buildRows, MAX_PORTFOLIO_DAYS, summarize } from "../src/portfolio-model";
import type { PortfolioData } from "../src/portfolio-model";

const sdk = vi.hoisted(() => ({
  saved: new Map<string, unknown>(),
  mini: {
    context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1" },
    view: { id: "portfolio", params: undefined as unknown, slot: "full-page" },
    ui: { openView: vi.fn(), toast: vi.fn(), setTitle: vi.fn() },
    on: () => () => {},
    portal: { request: vi.fn() },
    kv: { get: vi.fn(), compareExchange: vi.fn() },
  },
}));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: sdk.mini }));

const ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1" };
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** API ships late (its date moved since the review); Billing launches after it and waits on it; Docs is shared with no date. */
function leadData(): PortfolioData {
  return {
    portfolio: { id: "pf1", name: "Q3 delivery", leadUserId: "u_lead" },
    projects: [{ id: "prj_a", name: "API", workspaceName: "Engineering" }, { id: "prj_b", name: "Billing", workspaceName: "Engineering" }],
    items: [
      { shareId: "s_api", projectId: "prj_a", kind: "milestone", itemId: "m_api", title: "Ship API", due: day(-3), done: false, late: true, changes: ["due_changed"], previousDue: day(-20) },
      { shareId: "s_docs", projectId: "prj_a", kind: "task", itemId: "t_docs", title: "Write API docs", due: null, done: false, late: false, changes: [] },
      { shareId: "s_bill", projectId: "prj_b", kind: "milestone", itemId: "m_bill", title: "Launch billing", due: day(10), done: false, late: false, changes: ["added"] },
    ],
    dependencies: [{ id: "d1", shareId: "s_api", dependentKind: "milestone", dependentId: "m_bill", blockerVisible: true, blockerDone: false, changes: ["added"] }],
    risks: [{
      dependencyId: "d1", reasons: ["late_blocker"], blockerItemId: "m_api", blockerProjectId: "prj_a", dependentItemId: "m_bill", dependentProjectId: "prj_b",
      decisionOwner: { userId: "u_rahul", name: "Rahul Mehta", source: "project_lead" },
    }],
    reviewVersion: "first-version",
    review: { id: "pfr_1", reviewedBy: "u_lead", reviewedAt: Date.now() - 3_600_000 },
    removedSince: { items: [{ kind: "task", itemId: "t_old", projectId: "prj_b", title: "Old cleanup" }], dependencies: [] },
    withdrawn: [],
    view: "lead",
  };
}

/** What the portal sends a limited viewer: shared items and the edges between them, nothing else. */
function viewerData(): PortfolioData {
  const lead = leadData();
  return {
    portfolio: { id: "pf1", name: "Q3 delivery", leadUserId: "u_lead" },
    projects: lead.projects,
    items: lead.items.map(({ shareId, projectId, kind, itemId, title, due, done, late }) => ({ shareId, projectId, kind, itemId, title, due, done, late })),
    dependencies: [{ id: "d1", shareId: "s_api", dependentKind: "milestone", dependentId: "m_bill", blockerDone: false }],
    view: "limited",
  };
}

describe("portfolio model", () => {
  it("joins each item to what it waits on, what waits on it, what changed, and why and who decides when it puts work at risk", () => {
    const rows = buildRows(leadData());
    // project order, then due date (an undated item last in its project)
    expect(rows.map((r) => r.item.title)).toEqual(["Ship API", "Write API docs", "Launch billing"]);
    const api = need(rows.find((r) => r.item.itemId === "m_api"), "m_api row");
    expect(api.status).toBe("late");
    expect(api.blocks).toEqual(["Launch billing"]);
    expect(api.changes[0]).toMatch(/^Date moved \(was /);
    expect(api.causes).toEqual([{ reasons: ["Blocker is late"], owner: "Rahul Mehta (project lead)", dependentTitle: "Launch billing" }]);
    const bill = need(rows.find((r) => r.item.itemId === "m_bill"), "m_bill row");
    expect(bill.waitsOn).toEqual(["Ship API"]);
    expect(bill.exposed).toBe(true);
    expect(bill.changes).toEqual(["New"]);
  });

  it("says plainly when the owner is the portfolio lead because the blocker's project has none", () => {
    const data = leadData();
    need(data.risks?.[0], "risk").decisionOwner = { userId: "u_lead", name: "Vinny Kumar", source: "portfolio_lead" };
    expect(need(buildRows(data).find((r) => r.item.itemId === "m_api"), "m_api row").causes[0]?.owner).toBe("Vinny Kumar (portfolio lead; the project has none)");
  });

  it("lays out one lane per project on a shared axis, dated items by day and undated ones listed under their lane", () => {
    const data = leadData();
    const t = buildPortfolioTimeline(data, buildRows(data), day(0));
    expect(t.lanes.map((l) => l.name)).toEqual(["API", "Billing"]);
    const [api, bill] = [need(t.lanes[0]?.markers[0], "API marker"), need(t.lanes[1]?.markers[0], "Billing marker")];
    expect(bill.offset - api.offset).toBe(13);
    expect(api.late && api.atRisk && api.changed).toBe(true);
    expect(t.todayOffset - api.offset).toBe(3);
    expect(t.lanes[0]?.undated.map((r) => r.item.title)).toEqual(["Write API docs"]);
    expect(t.weeks[0]?.offset).toBe(0);
    expect(t.days).toBeGreaterThanOrEqual(14);
  });

  it("shows today and what is to come when some of the work is older than fits", () => {
    const data = leadData(), all = MAX_PORTFOLIO_DAYS;
    need(data.items.find((i) => i.itemId === "m_api"), "api").due = day(-all - 100);
    need(data.items.find((i) => i.itemId === "m_bill"), "bill").due = day(30);
    const t = buildPortfolioTimeline(data, buildRows(data), day(0)), offset = (lane: number) => need(t.lanes[lane]?.markers[0], "marker").offset;
    expect(t.days).toBe(all);
    expect(offset(1) - t.todayOffset).toBe(30);
    expect(offset(0)).toBe(0);
    // Far ahead: today still has its place, and what does not fit stands on the last day.
    need(data.items.find((i) => i.itemId === "m_bill"), "bill").due = day(all + 200);
    const far = buildPortfolioTimeline(data, buildRows(data), day(0));
    expect(far.todayOffset).toBeGreaterThanOrEqual(7);
    expect(far.todayOffset).toBeLessThan(14);
    expect(need(far.lanes[1]?.markers[0], "marker").offset).toBe(far.days - 1);
  });

  it("summarizes risk, change and removal counts for the lead, and nothing for a viewer", () => {
    expect(summarize(leadData())).toEqual({ atRisk: 1, changed: 2, removed: 1 });
    expect(summarize(viewerData())).toEqual({ atRisk: 0, changed: 0, removed: 0 });
    expect(buildRows(viewerData()).every((r) => !r.changes.length && !r.causes.length && !r.exposed)).toBe(true);
  });
});

let data: PortfolioData = leadData();
let listing = [{ id: "pf1", name: "Q3 delivery", role: "lead" }];
let reviews = 0;
const host = document.createElement("div");
document.body.append(host);
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const turns = flush;
const click = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const key = async (k: string, target: Element) => { await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text)) as HTMLButtonElement | undefined;
const headers = () => [...host.querySelectorAll("th")].map((t) => t.textContent?.trim());

async function mount() {
  const { Portfolio } = await import("../src/Portfolio");
  await act(async () => { render(h(Portfolio, { ctx }), host); });
  await flush();
}

beforeEach(() => {
  sdk.saved.clear();
  sdk.mini.kv.get.mockImplementation(async (key: string) => sdk.saved.get(key));
  sdk.mini.kv.compareExchange.mockImplementation(async (key: string, old: unknown, next: unknown) => {
    if (JSON.stringify(sdk.saved.get(key)) !== JSON.stringify(old)) return false;
    if (next === undefined) sdk.saved.delete(key);
    else sdk.saved.set(key, next);
    return true;
  });
  data = leadData(); listing = [{ id: "pf1", name: "Q3 delivery", role: "lead" }]; reviews = 0;
  sdk.mini.portal.request.mockImplementation(async (_a: string, method: string, path: string, body?: { reviewVersion?: string }) => {
    if (path === "orgs/org_1/portfolios" && method === "GET") return { portfolios: listing };
    if (path === "portfolios/pf1" && method === "GET") return JSON.parse(JSON.stringify(data));
    if (path === "portfolios/pf1/reviews" && method === "POST") {
      reviews++;
      if (!body?.reviewVersion || body.reviewVersion !== data.reviewVersion) throw new Error("The portfolio changed. Refresh it before marking it reviewed.");
      data = { ...data, review: { id: "pfr_2", reviewedBy: "u_lead", reviewedAt: Date.now() }, items: data.items.map((i) => ({ ...i, changes: [] })), removedSince: { items: [], dependencies: [] } }; return { review: data.review };
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
});
afterEach(() => { render(null, host); vi.clearAllMocks(); });

function sameTitleShares(): PortfolioData {
  return { ...viewerData(), items: viewerData().items.filter(item => item.due !== null).map(item =>
    ({ ...item, title: "Ship together", due: day(3) })) };
}

describe("portfolio timeline marker navigation", () => {
  const markers = () => [...host.querySelectorAll<HTMLButtonElement>("button.pf-mark")];
  const titles = () => [...host.querySelectorAll<HTMLButtonElement>("button.pf-open")];

  it("focuses and reveals only the exact second project commitment on deliberate activation", async () => {
    data = sameTitleShares();
    await mount();
    const [first, second] = titles();
    const [one, two] = markers();
    expect(first.textContent).toBe(second.textContent);
    const firstScroll = vi.spyOn(first, "scrollIntoView");
    const secondScroll = vi.spyOn(second, "scrollIntoView");
    const reads = sdk.mini.portal.request.mock.calls.length;
    two.focus();
    await click(two);
    expect(document.activeElement).toBe(second);
    expect(secondScroll).toHaveBeenCalledExactlyOnceWith({ block: "nearest", inline: "nearest" });
    expect(firstScroll).not.toHaveBeenCalled();
    expect(one.getAttribute("aria-label")).toContain("API");
    expect(two.getAttribute("aria-label")).toContain("Billing");
    expect(second.getAttribute("aria-current")).toBe("true");
    expect(first.getAttribute("aria-current")).toBe("false");
    await key("ArrowUp", second);
    expect(document.activeElement).toBe(first);
    expect(sdk.mini.portal.request).toHaveBeenCalledTimes(reads);
    expect(sdk.mini.ui.openView).not.toHaveBeenCalled();
  });

  it("does not focus a retained marker after switching portfolios before repaint", async () => {
    data = sameTitleShares();
    listing = [...listing, { id: "pf2", name: "Support", role: "viewer" }];
    const regular = sdk.mini.portal.request.getMockImplementation();
    if (!regular) throw new Error("missing request mock");
    sdk.mini.portal.request.mockImplementation((account, method, path, body) =>
      path === "portfolios/pf2" ? Promise.resolve({ ...data, portfolio: { ...data.portfolio, id: "pf2", name: "Support" } }) :
      regular(account, method, path, body));
    await mount();
    const picker = need(host.querySelector<HTMLSelectElement>('select[aria-label="Portfolio"]'), "portfolio picker");
    const old = need(markers()[1], "previous portfolio marker");
    const oldScroll = vi.spyOn(titles()[1], "scrollIntoView");
    picker.focus();
    await act(() => {
      picker.value = "pf2";
      picker.dispatchEvent(new Event("change", { bubbles: true }));
      old.click();
    });
    await flush();
    expect(picker.value).toBe("pf2");
    expect(document.activeElement).toBe(picker);
    expect(oldScroll).not.toHaveBeenCalled();
    expect(host.querySelector("tr.sel")).toBeNull();
    expect(sdk.mini.portal.request.mock.calls.filter(call => call[1] !== "GET")).toEqual([]);
  });

  it("keeps focus through passive removal and refuses duplicate share identity", async () => {
    const initial = sameTitleShares();
    data = initial;
    await mount();
    const first = need(titles()[0], "first commitment");
    const old = need(markers()[1], "removed marker");
    first.focus();
    data = { ...initial, items: initial.items.slice(0, 1) };
    await act(() => { window.dispatchEvent(new Event("focus")); });
    await flush();
    expect(markers()).toHaveLength(1);
    await click(old);
    expect(document.activeElement).toBe(first);
    expect(host.querySelector("tr.sel")).toBeNull();

    data = { ...initial, items: initial.items.map(item => ({ ...item, shareId: initial.items[0].shareId })) };
    await act(() => { window.dispatchEvent(new Event("focus")); });
    await flush();
    const [safeControl, ambiguous] = markers();
    safeControl.focus();
    const reads = sdk.mini.portal.request.mock.calls.length;
    await click(ambiguous);
    expect(document.activeElement).toBe(safeControl);
    expect(host.querySelector("tr.sel")).toBeNull();
    expect(sdk.mini.portal.request).toHaveBeenCalledTimes(reads);
  });
});

describe("portfolio lead view", () => {
  it("shows both projects on the timeline and, beside it, a table with changes, the risk's reason and who decides", async () => {
    await mount();
    expect(host.textContent).toContain("Q3 delivery");
    expect([...host.querySelectorAll(".tl-label")].map((n) => n.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("API"), expect.stringContaining("Billing")]));
    expect(host.querySelectorAll(".pf-mark")).toHaveLength(2);
    expect(headers()).toEqual(expect.arrayContaining(["Since last review", "At risk", "Waits on", "Blocks"]));
    const text = need(host.querySelector("table")?.textContent, "table text");
    expect(text).toContain("Blocker is late");
    expect(text).toContain("Decision: Rahul Mehta (project lead)");
    expect(text).toContain("Date moved (was");
    expect(host.textContent).toContain("1 at risk");
    expect(host.textContent).toContain("2 changed, 1 removed since review");
    expect(host.querySelector(".pf-removed")?.textContent).toContain("Old cleanup");
    expect(host.querySelectorAll("tr.pf-risk")).toHaveLength(2);
  });

  it("walks the rows with the arrow keys, keeps the timeline marker and table row selected together, and is usable by button alone", async () => {
    await mount();
    const opens = [...host.querySelectorAll<HTMLButtonElement>("button.pf-open")];
    expect(opens.map((b) => b.textContent)).toEqual(["Ship API", "Write API docs", "Launch billing"]);
    opens[0]?.focus();
    await key("ArrowDown", need(opens[0], "open button 0"));
    expect(document.activeElement).toBe(opens[1]);
    expect(host.querySelector("tr.sel")?.textContent).toContain("Write API docs");
    await key("ArrowUp", need(opens[1], "open button 1"));
    expect(document.activeElement).toBe(opens[0]);
    await key("ArrowUp", need(opens[0], "open button 0"));
    expect(document.activeElement).toBe(opens[0]);
    // a marker on the timeline selects its row
    const marker = need(host.querySelector<HTMLButtonElement>('.pf-mark[aria-label^="Launch billing"]'), "Launch billing marker");
    expect(marker.getAttribute("aria-label")).toContain("at risk");
    await click(marker);
    expect(host.querySelector("tr.sel")?.textContent).toContain("Launch billing");
    expect(marker.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector("caption")?.textContent).toContain("arrow keys");
  });

  it("marks the portfolio reviewed and then shows nothing as changed", async () => {
    await mount();
    await click(need(button("Mark reviewed"), "Mark reviewed"));
    expect(reviews).toBe(1);
    expect(host.textContent).not.toContain("changed since review");
    expect(host.textContent).toContain("Last reviewed");
    expect(host.querySelector(".pf-removed")).toBeNull();
    expect(host.querySelector("table")?.textContent).not.toContain("Date moved");
  });

  it("makes a lead refresh and review again after another session changes a commitment", async () => {
    await mount();
    data = { ...data, reviewVersion: "new-version", items: data.items.map((i) =>
      i.itemId === "m_api" ? { ...i, title: "Ship API next week", changes: ["retitled"] } : i) };
    await click(need(button("Mark reviewed"), "Mark reviewed"));
    expect(reviews).toBe(1);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("The portfolio changed");
    expect(button("Mark reviewed")?.disabled).toBe(true);
    expect(host.textContent).not.toContain("Ship API next week");
    await click(need(button("Refresh portfolio"), "Refresh portfolio"));
    expect(host.textContent).toContain("Ship API next week");
    expect(reviews).toBe(1);
    await click(need(button("Mark reviewed"), "Mark reviewed"));
    expect(reviews).toBe(2);
    expect(host.textContent).not.toContain("changed since review");
    expect(host.textContent).toContain("Last reviewed");
  });

  it("does not make an unfenced review on an older Portal", async () => {
    data = { ...data, reviewVersion: undefined };
    await mount();
    expect(button("Mark reviewed")?.disabled).toBe(true);
    expect(host.textContent).toContain("Update Portal to mark this portfolio reviewed");
    expect(reviews).toBe(0);
  });

  it("gives a listed viewer the shared commitments only: no review button, change column, risk, owner or counts", async () => {
    data = viewerData(); listing = [{ id: "pf1", name: "Q3 delivery", role: "viewer" }];
    await mount();
    expect(button("Mark reviewed")).toBeUndefined();
    expect(headers()).not.toEqual(expect.arrayContaining(["Since last review"]));
    expect(headers()).not.toEqual(expect.arrayContaining(["At risk"]));
    const text = need(host.textContent, "page text");
    for (const leak of ["Decision", "at risk", "Blocker is late", "changed", "removed", "Not reviewed", "Last reviewed"]) expect(text).not.toContain(leak);
    expect(text).toContain("Shared commitments only");
    expect(host.querySelectorAll("button.pf-open")).toHaveLength(3);
  });

  it("says so when there is no portfolio, and surfaces a refusal instead of an empty page", async () => {
    listing = [];
    await mount();
    expect(host.textContent).toContain("No portfolio yet");
    render(null, host);
    sdk.mini.portal.request.mockImplementation(async () => { throw Object.assign(new Error("Portfolio not found."), { code: "not_found" }); });
    await mount();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("not found");
  });
});

it.each(["status check", "status check with dismissal open", "dismissal confirmation"] as const)(
  "retires a past goal proposal not-confirmed result during a fresh %s", async action => {
    const { GoalChangeProposal } = await import("../src/GoalChangeProposal");
    const pending = {requestId: "fixture_request_007", binding: "a".repeat(64), revision: 2};
    const slot = `teamboard.goal-proposal-pending.v1:${JSON.stringify([ctx.account, ctx.workspace, "pf1", "u_lead"])}`;
    sdk.saved.set(slot, pending);
    const receipt = `portfolios/pf1/goal-proposals/ws_1/receipts/${pending.requestId}?reviewBinding=${pending.binding}`;
    const options = "portfolios/pf1/goal-change-options?requestingWorkspaceId=ws_1";
    let refuse!: (error: Error) => void;
    let next = async (): Promise<{state: string}> => ({state: "unconfirmed"});
    const request = sdk.mini.portal.request.mockImplementation(async (account, method, path) => {
      if (account !== ctx.account || method !== "GET") throw new Error("Unexpected proposal operation");
      if (path === receipt) return next();
      if (path === options && !sdk.saved.has(slot)) return {portfolioId: "pf1", requestingWorkspaceId: "ws_1", orders: []};
      throw new Error("Unexpected proposal read");
    });
    await act(() => render(h(GoalChangeProposal, {ctx, portfolio: "pf1", owner: "u_lead", onClose: vi.fn()}), host));
    await flush();
    const check = () => need(button("Check proposal status"), "check proposal status");
    const missingText = "The original send could still arrive.";
    await click(check());
    expect(host.textContent).toContain(missingText);
    const dismiss = need(button("Forget on this device"), "dismissal review");
    if (action !== "status check") await click(dismiss);
    const confirm = button("Confirm local dismissal");
    if (action !== "status check") expect(confirm).toBeDefined();

    next = () => new Promise((_resolve, reject) => { refuse = reject; });
    const fresh = action === "dismissal confirmation" ? need(confirm, "confirmation") : check();
    await act(() => { fresh.click(); fresh.click(); });
    await flush();
    expect(host.textContent).toContain("Checking Portal…");
    expect(host.textContent).not.toContain(missingText);
    expect(button("Forget on this device")).toBeUndefined();
    expect(button("Confirm local dismissal")).toBeUndefined();
    expect(sdk.saved.get(slot)).toEqual(pending);
    expect(sdk.mini.kv.compareExchange).not.toHaveBeenCalled();

    await act(async () => { refuse(new Error("Temporary receipt read failure")); });
    await flush();
    expect(host.textContent).toContain("Temporary receipt read failure");
    expect(host.textContent).not.toContain(missingText);
    expect(check().disabled).toBe(false);
    expect(button("Forget on this device")).toBeUndefined();
    expect(button("Confirm local dismissal")).toBeUndefined();

    next = async () => ({state: "unconfirmed"});
    await click(check());
    expect(host.textContent).toContain(missingText);
    expect(button("Forget on this device")?.disabled).toBe(false);
    expect(button("Confirm local dismissal")).toBeUndefined(); // A new result requires a new deliberate review.
    expect(sdk.saved.get(slot)).toEqual(pending);
    expect(sdk.mini.kv.compareExchange).not.toHaveBeenCalled();
    expect(request.mock.calls).toEqual(Array.from({length: 3}, () => [ctx.account, "GET", receipt, undefined]));

    if (action === "dismissal confirmation") {
      await click(need(button("Forget on this device"), "fresh dismissal review"));
      expect(sdk.saved.get(slot)).toEqual(pending);
      expect(sdk.mini.kv.compareExchange).not.toHaveBeenCalled();
      await click(need(button("Confirm local dismissal"), "fresh dismissal confirmation"));
      expect(sdk.mini.kv.compareExchange).toHaveBeenCalledExactlyOnceWith(slot, pending, undefined, ctx.workspace);
      expect(sdk.saved.has(slot)).toBe(false);
      expect(request.mock.calls.slice(3)).toEqual([[ctx.account, "GET", receipt, undefined], [ctx.account, "GET", options, undefined]]);
      expect(button("Check proposal status")).toBeUndefined();
    }
  },
);

it("keeps an exact off-page goal work order visible and removable without reloading", async () => {
  const { GoalChangeProposal } = await import("../src/GoalChangeProposal");
  const path = "portfolios/pf1/goal-change-options?requestingWorkspaceId=ws_1";
  const after = `${path}&after=page-two`;
  const first = {workOrderId: "work_api11111", label: "Launch review", status: "accepted",
    recipient: {id: "api", name: "Integrations"}};
  const second = {workOrderId: "work_ops22222", label: "Launch review", status: "closed",
    recipient: {id: "ops", name: "Operations"}};
  const request = sdk.mini.portal.request.mockImplementation(async (account, method, route) => {
    if (account !== ctx.account || method !== "GET" || (route !== path && route !== after))
      throw new Error("Unexpected goal work-order operation");
    return {portfolioId: "pf1", requestingWorkspaceId: "ws_1", orders: [route === path ? first : second],
      next: route === path ? "page-two" : null};
  });
  await act(() => render(h(GoalChangeProposal, {ctx, portfolio: "pf1", owner: "u_lead", onClose: vi.fn()}), host));
  await flush();

  const currentPage = () => need(host.querySelector('[aria-label="Work orders available to review"]'), "work order page");
  const checkbox = () => need(currentPage().querySelector<HTMLInputElement>('input[type="checkbox"]'), "work order checkbox");
  const selections = () => host.querySelector('[aria-label="Selected from other pages"]');
  const exactRemove = (row: typeof first) => need([...need(selections(), "other-page selections")
    .querySelectorAll<HTMLButtonElement>("button")].find(button =>
      button.getAttribute("aria-label") === `Remove ${row.label} for ${row.recipient.name} (${row.workOrderId.slice(-8)})`), "exact Remove");
  const text = need(host.querySelector<HTMLTextAreaElement>("textarea"), "goal text");
  const draft = "Pilot only after both teams review.";
  await act(() => { text.value = draft; text.dispatchEvent(new Event("input", {bubbles: true})); });
  await click(checkbox());
  expect(selections()).toBeNull();
  await click(need(button("More work orders"), "next page"));
  expect(currentPage().textContent).toContain(second.recipient.name);
  expect(currentPage().textContent).not.toContain(first.recipient.name);
  expect(host.textContent).toContain("1 selected");
  expect(text.value).toBe(draft);
  expect(selections(), "the selected work order is still visible off-page").not.toBeNull();
  expect(selections()?.textContent).toContain("Launch review · Integrations · api11111");
  expect(selections()?.textContent).not.toContain("accepted");
  expect(selections()?.textContent).not.toContain("Operations");
  await click(checkbox());
  expect(checkbox().checked).toBe(true);
  expect(host.textContent).toContain("2 selected");

  const remove = exactRemove(first);
  await act(() => { remove.click(); remove.click(); });
  expect(selections()).toBeNull();
  expect(checkbox().checked).toBe(true);
  expect(host.textContent).toContain("1 selected");
  expect(request.mock.calls).toEqual([[ctx.account, "GET", path, undefined], [ctx.account, "GET", after, undefined]]);

  await click(need(button("First work-order page"), "first page"));
  expect(checkbox().checked).toBe(false);
  expect(selections()?.textContent).toContain("Launch review · Operations · ops22222");
  await click(checkbox());
  await click(need(button("More work orders"), "second visit"));
  // The earlier Remove cannot remove a new deliberate selection of the same exact order.
  await act(() => remove.click());
  expect(exactRemove(first).disabled).toBe(false);
  expect(checkbox().checked).toBe(true);
  expect(host.textContent).toContain("2 selected");
  expect(text.value).toBe(draft);
  expect(request.mock.calls).toEqual([path, after, path, after].map(route => [ctx.account, "GET", route, undefined]));
  expect(sdk.mini.kv.compareExchange).not.toHaveBeenCalled();
});

it("P67 records the exact reviewed proposal and privately checks a lost confirmation after reopening", async () => {
  const base = process.env.MINI_P67_BASE;
  const portfolio = process.env.MINI_P67_PORTFOLIO ?? "pf1";
  const org = process.env.MINI_P67_ORG ?? "org_1";
  const ws = process.env.MINI_P67_WORKSPACE ?? "ws_1";
  const order = process.env.MINI_P67_ORDER ?? "work_12345678";
  const scope = { account: "acct", org: `acct/${org}`, workspace: `acct/${ws}` };
  const proposalGoal = "Use a smaller pilot";
  let stored: unknown;
  let shared = false, asked = 0;
  const request = sdk.mini.portal.request;
  const remote = (method: string, path: string, body: unknown) => new Promise((resolve, reject) => {
    const uri = new URL(`/portal/v1/${path}`, base);
    if (uri.protocol !== "http:" || uri.hostname !== "127.0.0.1" || !uri.port) { reject(new Error("Disposable Portal required")); return; }
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = httpRequest(uri, { method, headers: { authorization: `Bearer ${process.env.MINI_P67_TOKEN}`,
      ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}) } }, res => {
      let value = ""; res.setEncoding("utf8"); res.on("data", d => { value += d; });
      res.on("end", () => { try { const v = JSON.parse(value); Number(res.statusCode) < 400 ? resolve(v) : reject(new Error(v.error?.message)); } catch (e) { reject(e); } });
    });
    req.setTimeout(2000, () => req.destroy(new Error("Fixture timed out"))); req.on("error", reject); req.end(payload);
  });
  const impact = [{ workOrderId: order, recipient: { id: "support", name: "Support" }, status: "accepted",
    disposition: "fresh_team_confirmation", reusableUnderProposedGoal: false }];
  const preview = { portfolioId: portfolio, requestingWorkspaceId: ws, proposedGoal: proposalGoal, latestProposalRevision: 0,
    reviewBinding: "a".repeat(64), changesApplied: false, approvalsCarriedForward: false, impact };
  const mocked = async (method: string, path: string, body: unknown) => {
    if (path.includes("/goal-change-options")) return { portfolioId: portfolio, requestingWorkspaceId: ws,
      orders: [{ ...impact[0], label: "Accept pilot fixture" }], next: null };
    if (path.endsWith("/goal-change-preview")) return preview;
    if (path.endsWith("/review-shares")) return { portfolioId: portfolio, requestingWorkspaceId: ws, proposalRevision: 1, currentProposal: true,
      teams: [{ recipient: { id: "support", name: "Support" }, share: shared ? { shareId: "pfrs_1", reviewBinding: "b".repeat(64) } : null, decision: null }] };
    if (path.endsWith("/review-shares/support")) return { reviewBinding: "b".repeat(64), shared: false,
      proposal: { portfolio: { id: portfolio }, requester: { id: ws }, recipient: { id: "support", name: "Support" },
        proposedGoal: proposalGoal, proposalRevision: 1, changesApplied: false, impact } };
    if (path.endsWith("/latest")) return { proposal: stored };
    if (path.endsWith("/goal-proposals")) return { proposalRevision: 1, state: "proposed", preview, requestId: (body as {requestId: string}).requestId };
    if (path.includes("/receipts/")) return { state: "recorded", proposal: stored };
    if (path.endsWith("/portfolios")) return { portfolios: listing };
    if (method === "GET" && path === `portfolios/${portfolio}`) return leadData();
    throw new Error(`Unexpected ${method} ${path}`);
  };
  request.mockImplementation(async (_account: string, method: string, path: string, body: unknown) => {
    asked++;
    const answer = await (base ? remote(method, path, body) : mocked(method, path, body)).finally(() => { asked--; });
    if (method === "POST" && path.endsWith("/goal-proposals")) {
      stored = answer;
      throw new Error("Lost goal proposal confirmation");
    }
    if (method === "POST" && path.includes("/review-shares/")) {
      shared = true;
      throw new Error("Lost exact share reply");
    }
    return answer;
  });
  const { Portfolio } = await import("../src/Portfolio");
  // A real Portal takes longer to answer than a few turns.
  const flush = async () => { do await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); while (asked > 0); await turns(); };
  const click = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); }); await flush(); };
  const show = async () => {
    await act(async () => { render(h(Portfolio, { ctx: scope }), host); });
    await flush();
  };
  await show();
  await click(need(button("Propose goal change"), "Propose goal change"));
  const options = (label: string) => [...host.querySelectorAll("label")].find(node => node.textContent?.includes(label));
  const selectWork = async (label: string) => {
    await vi.waitFor(() => expect(options(label)).toBeTruthy());
    const control = need(need(options(label), `${label} options`).querySelector<HTMLInputElement>("input[type=checkbox]"), `${label} checkbox`);
    if (!control.checked) await click(control);
  };
  await selectWork("Accept pilot fixture");
  if (base) await selectWork("Hold the unaccepted fixture");
  await vi.waitFor(() => expect(host.textContent).toContain(base ? "2 selected (up to 24)" : "1 selected (up to 24)"));
  const input = need(host.querySelector<HTMLTextAreaElement>("textarea"), "textarea");
  await act(async () => { input.value = proposalGoal; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(need(button("Preview goal impact"), "Preview goal impact"));
  expect(host.textContent).toContain("Needs fresh team confirmation");
  expect(request.mock.calls.filter(x => x[2].endsWith("/goal-proposals"))).toHaveLength(0);
  const oldRecord = need(button("Record reviewed proposal"), "old Record control");
  const editProposal = need(button("Edit goal proposal"), "Edit goal proposal");
  await act(() => { editProposal.click(); oldRecord.click(); });
  await flush();
  expect(request.mock.calls.filter(x => x[1] === "POST" && x[2].endsWith("/goal-proposals"))).toHaveLength(0);
  expect(sdk.saved.size).toBe(0);
  await click(need(button("Preview goal impact"), "Preview proposal again"));
  await click(need(button("Record reviewed proposal"), "Record reviewed proposal"));
  expect(host.textContent).toContain("Lost goal proposal confirmation");
  expect(JSON.stringify([...sdk.saved.values()])).not.toContain(proposalGoal);
  await act(async () => { render(null, host); });
  await show();
  await click(need(button("Propose goal change"), "Propose goal change"));
  await click(need(button("Check proposal status"), "Check proposal status"));
  expect(host.textContent).toContain("Proposal revision 1 recorded: Use a smaller pilot");
  expect(request.mock.calls.filter(x => x[2].endsWith("/goal-proposals"))).toHaveLength(1);
  await vi.waitFor(() => expect(button("Review share with Support")).toBeTruthy());
  expect(request.mock.calls.filter(x => x[1] === "POST" && x[2].includes("/review-shares/"))).toHaveLength(0);
  await click(need(button("Review share with Support"), "Review share with Support"));
  expect(host.textContent).toContain("Share revision 1 with Support?");
  expect(request.mock.calls.filter(x => x[1] === "POST" && x[2].includes("/review-shares/"))).toHaveLength(0);
  const staleShare = need(button("Share reviewed proposal"), "old Share control");
  const cancelShare = need(button("Cancel sharing review"), "Cancel sharing review");
  await act(() => { cancelShare.click(); staleShare.click(); });
  await flush();
  expect(request.mock.calls.filter(x => x[1] === "POST" && x[2].includes("/review-shares/"))).toHaveLength(0);
  await click(need(button("Review share with Support"), "Reopen sharing review"));
  await click(need(button("Share reviewed proposal"), "Share reviewed proposal"));
  await vi.waitFor(() => expect(host.textContent).toContain("Shared · Awaiting response"));
  expect(request.mock.calls.filter(x => x[1] === "POST" && x[2].includes("/review-shares/"))).toHaveLength(1);
  await act(async () => { render(null, host); });
  await show();
  await click(need(button("Propose goal change"), "Propose goal change"));
  await click(need(button("Open latest proposal"), "Open latest proposal"));
  await vi.waitFor(() => expect(host.textContent).toContain("Shared · Awaiting response"));
  expect(request.mock.calls.filter(x => x[1] === "POST" && x[2].includes("/review-shares/"))).toHaveLength(1);

});

it("waits for goal text composition before requesting the proposal impact", async () => {
  const { GoalChangeProposal } = await import("../src/GoalChangeProposal");
  const request = sdk.mini.portal.request;
  const workOrderId = "work-order-one";
  const recipient = { id: "peer", name: "Peer team" };
  const order = { workOrderId, label: "Fixture pilot", status: "queued", recipient };
  request.mockImplementation(async (_account, method, path, body) => {
    if (method === "GET" && path.includes("/goal-change-options")) return { portfolioId: "fixture", requestingWorkspaceId: "ws_1", orders: [order], next: null };
    if (method === "POST" && path.endsWith("/goal-change-preview")) return {
      portfolioId: "fixture", requestingWorkspaceId: "ws_1", proposedGoal: (body as { proposedGoal: string }).proposedGoal,
      latestProposalRevision: 0, reviewBinding: "a".repeat(64), changesApplied: false, approvalsCarriedForward: false,
      impact: [{ ...order, disposition: "review_before_dispatch", reusableUnderProposedGoal: false }],
    };
    throw new Error(`Unexpected fixture request: ${path}`);
  });
  const changes = () => request.mock.calls.filter(([, method]) => method === "POST");
  await act(() => render(h(GoalChangeProposal, { ctx: { account: "acct", workspace: "acct/ws_1" }, portfolio: "fixture", owner: "lead", onClose() {} }), host));
  await vi.waitFor(() => expect(host.querySelector('input[type="checkbox"]')).not.toBeNull());
  await click(need(host.querySelector("input"), "work-order checkbox"));
  const input = need(host.querySelector("textarea"), "goal text");
  await act(() => { input.value = "Pilot "; input.dispatchEvent(new Event("input", { bubbles: true })); });
  const preview = need(button("Preview goal impact"), "preview");
  await act(() => {
    input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    input.value = "Pilot ka";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    preview.click();
  });
  expect(changes()).toHaveLength(0);
  await act(() => { input.value = "Pilot 確認"; input.dispatchEvent(new Event("compositionend", { bubbles: true })); });
  await click(need(button("Preview goal impact"), "preview"));
  expect(changes()).toEqual([["acct", "POST", "portfolios/fixture/goal-change-preview", {
    proposedGoal: "Pilot 確認", requestingWorkspaceId: "ws_1", workOrderIds: [workOrderId],
  }]]);
});

// Commitments due on the same day used to sit on top of each other on the timeline, so only the last could be seen or pressed.
it("puts commitments due on the same day on rows of their own", async () => {
  const { markerRows } = await import("../src/Portfolio");
  expect(markerRows([{ offset: 3 }, { offset: 10 }, { offset: 3 }, { offset: 4 }, { offset: 3 }])).toEqual([0, 0, 1, 0, 2]);
});
