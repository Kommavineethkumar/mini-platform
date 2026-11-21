// @vitest-environment happy-dom
// The portfolio lead view over two projects: the rows and timeline the model builds, and the view itself (changes since the
// last review, risks with who decides, keyboard walk, marking reviewed) against a fake portal; a limited viewer sees none of it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { buildPortfolioTimeline, buildRows, summarize } from "../src/portfolio-model";
import type { PortfolioData } from "../src/portfolio-model";

const sdk = vi.hoisted(() => ({
  mini: {
    context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1" },
    view: { id: "portfolio", params: undefined as unknown, slot: "full-page" },
    ui: { openView: vi.fn(), toast: vi.fn(), setTitle: vi.fn() },
    on: () => () => {},
    portal: { request: vi.fn() },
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
    const api = rows.find((r) => r.item.itemId === "m_api")!;
    expect(api.status).toBe("late");
    expect(api.blocks).toEqual(["Launch billing"]);
    expect(api.changes[0]).toMatch(/^Date moved \(was /);
    expect(api.causes).toEqual([{ reasons: ["Blocker is late"], owner: "Rahul Mehta (project lead)", dependentTitle: "Launch billing" }]);
    const bill = rows.find((r) => r.item.itemId === "m_bill")!;
    expect(bill.waitsOn).toEqual(["Ship API"]);
    expect(bill.exposed).toBe(true);
    expect(bill.changes).toEqual(["New"]);
  });

  it("says plainly when the owner is the portfolio lead because the blocker's project has none", () => {
    const data = leadData();
    data.risks![0]!.decisionOwner = { userId: "u_lead", name: "Vinny Kumar", source: "portfolio_lead" };
    expect(buildRows(data).find((r) => r.item.itemId === "m_api")!.causes[0]!.owner).toBe("Vinny Kumar (portfolio lead; the project has none)");
  });

  it("lays out one lane per project on a shared axis, dated items by day and undated ones listed under their lane", () => {
    const data = leadData();
    const t = buildPortfolioTimeline(data, buildRows(data), day(0));
    expect(t.lanes.map((l) => l.name)).toEqual(["API", "Billing"]);
    const [api, bill] = [t.lanes[0]!.markers[0]!, t.lanes[1]!.markers[0]!];
    expect(bill.offset - api.offset).toBe(13);
    expect(api.late && api.atRisk && api.changed).toBe(true);
    expect(t.todayOffset - api.offset).toBe(3);
    expect(t.lanes[0]!.undated.map((r) => r.item.title)).toEqual(["Write API docs"]);
    expect(t.weeks[0]!.offset).toBe(0);
    expect(t.days).toBeGreaterThanOrEqual(14);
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
const click = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const key = async (k: string, target: Element) => { await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text)) as HTMLButtonElement | undefined;
const headers = () => [...host.querySelectorAll("th")].map((t) => t.textContent?.trim());

async function mount() {
  const { Portfolio } = await import("../src/Portfolio");
  await act(async () => { render(h(Portfolio, { ctx }), host); });
  await flush();
}

beforeEach(() => {
  data = leadData(); listing = [{ id: "pf1", name: "Q3 delivery", role: "lead" }]; reviews = 0;
  sdk.mini.portal.request.mockImplementation(async (_a: string, method: string, path: string) => {
    if (path === "orgs/org_1/portfolios" && method === "GET") return { portfolios: listing };
    if (path === "portfolios/pf1" && method === "GET") return JSON.parse(JSON.stringify(data));
    if (path === "portfolios/pf1/reviews" && method === "POST") { reviews++; data = { ...data, review: { id: "pfr_2", reviewedBy: "u_lead", reviewedAt: Date.now() }, items: data.items.map((i) => ({ ...i, changes: [] })), removedSince: { items: [], dependencies: [] } }; return { review: data.review }; }
    throw new Error(`unexpected ${method} ${path}`);
  });
});
afterEach(() => { render(null, host); vi.clearAllMocks(); });

describe("portfolio lead view", () => {
  it("shows both projects on the timeline and, beside it, a table with changes, the risk's reason and who decides", async () => {
    await mount();
    expect(host.textContent).toContain("Q3 delivery");
    expect([...host.querySelectorAll(".tl-label")].map((n) => n.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("API"), expect.stringContaining("Billing")]));
    expect(host.querySelectorAll(".pf-mark")).toHaveLength(2);
    expect(headers()).toEqual(expect.arrayContaining(["Since last review", "At risk", "Waits on", "Blocks"]));
    const text = host.querySelector("table")!.textContent!;
    expect(text).toContain("Blocker is late");
    expect(text).toContain("Decision: Rahul Mehta (project lead)");
    expect(text).toContain("Date moved (was");
    expect(host.textContent).toContain("1 at risk");
    expect(host.textContent).toContain("2 changed, 1 removed since review");
    expect(host.querySelector(".pf-removed")!.textContent).toContain("Old cleanup");
    expect(host.querySelectorAll("tr.pf-risk")).toHaveLength(2);
  });

  it("walks the rows with the arrow keys, keeps the timeline marker and table row selected together, and is usable by button alone", async () => {
    await mount();
    const opens = [...host.querySelectorAll<HTMLButtonElement>("button.pf-open")];
    expect(opens.map((b) => b.textContent)).toEqual(["Ship API", "Write API docs", "Launch billing"]);
    opens[0]!.focus();
    await key("ArrowDown", opens[0]!);
    expect(document.activeElement).toBe(opens[1]);
    expect(host.querySelector("tr.sel")!.textContent).toContain("Write API docs");
    await key("ArrowUp", opens[1]!);
    expect(document.activeElement).toBe(opens[0]);
    await key("ArrowUp", opens[0]!);
    expect(document.activeElement).toBe(opens[0]);
    // a marker on the timeline selects its row
    const marker = host.querySelector<HTMLButtonElement>('.pf-mark[aria-label^="Launch billing"]')!;
    expect(marker.getAttribute("aria-label")).toContain("at risk");
    await click(marker);
    expect(host.querySelector("tr.sel")!.textContent).toContain("Launch billing");
    expect(marker.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector("caption")!.textContent).toContain("arrow keys");
  });

  it("marks the portfolio reviewed and then shows nothing as changed", async () => {
    await mount();
    await click(button("Mark reviewed")!);
    expect(reviews).toBe(1);
    expect(host.textContent).toContain("0 changed since review");
    expect(host.querySelector(".pf-removed")).toBeNull();
    expect(host.querySelector("table")!.textContent).not.toContain("Date moved");
  });

  it("gives a listed viewer the shared commitments only: no review button, change column, risk, owner or counts", async () => {
    data = viewerData(); listing = [{ id: "pf1", name: "Q3 delivery", role: "viewer" }];
    await mount();
    expect(button("Mark reviewed")).toBeUndefined();
    expect(headers()).not.toEqual(expect.arrayContaining(["Since last review"]));
    expect(headers()).not.toEqual(expect.arrayContaining(["At risk"]));
    const text = host.textContent!;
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
