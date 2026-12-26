// @vitest-environment happy-dom
import { homeOf } from "@mini/types/region";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { forgetFolds } from "./fold";
import { Overview } from "./sections/Overview";

const { catalog, agent, go, overview, devices, fixture } = vi.hoisted(() => {
  const start = { members: 4, invited: 0, devices: 0, devicesWaiting: 0, approvals: 0, listings: {} as Record<string, number>, activity: [] as number[] };
  return { catalog: vi.fn(), agent: vi.fn().mockResolvedValue([]), go: vi.fn(), overview: { now: start }, devices: { now: [] as object[] }, fixture: { workspaces: [] as object[], createdAt: undefined as number | undefined, policies: [] as object[] } };
});
vi.mock("./session", () => ({ useSession: () => ({ org: { id: "fixture", name: "Fixture", workspaces: fixture.workspaces }, orgInfo: { createdAt: fixture.createdAt }, account: "acct", role: "admin", go, nameOf: () => "Someone" }) }));
vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(),
  overview: async () => overview.now,
  devices: async () => devices.now, jointRuns: async () => [], projectAccessToDecide: async () => [],
  agentRequests: agent,
  pendingListings: catalog,
  policies: async () => fixture.policies,
}));

/** A count at the top, as its button is named: by its own words, the number among them. */
const stat = (about: string) => [...document.querySelectorAll("button.adm-stat")].find((b) => !b.hasAttribute("aria-label") && b.textContent?.includes(about))?.textContent;

it("reports unknown approvals when the catalog approval list fails, then recovers", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  agent.mockClear();
  catalog.mockRejectedValueOnce(new Error("Fixture catalog unavailable")).mockResolvedValueOnce([]);
  try {
    await act(() => render(h(Overview, {}), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Could not check catalog approvals"));
    expect(root.textContent).not.toContain("Nothing waiting");
    expect(stat("approvals waiting")).toContain("Unknown");
    const retry = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Retry catalog approvals");
    if (!retry) throw new Error("Missing Retry catalog approvals button");
    await act(() => retry.click());
    await vi.waitFor(() => expect(root.textContent).toContain("Nothing waiting"));
    expect(root.textContent).not.toContain("Could not check catalog approvals");
    expect(catalog).toHaveBeenCalledTimes(2);
  } finally {
    await act(() => render(null, root));
    root.remove();
    catalog.mockReset();
    agent.mockClear();
  }
});

it("keeps known catalog reviews reachable when Agent approvals cannot be read", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  catalog.mockResolvedValueOnce([{ id: "fixture-listing" }]);
  agent.mockRejectedValueOnce(new Error("Fixture Agent approvals unavailable"));
  try {
    await act(() => render(h(Overview, {}), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Could not check agent requests"));
    expect(stat("approvals waiting")).toContain("Unknown");
    expect([...root.querySelectorAll("button")].some(button => button.textContent?.includes("1 catalog request"))).toBe(true);
    expect(root.textContent).not.toContain("Nothing waiting");
    expect(agent).toHaveBeenCalledTimes(1);
    expect(catalog).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => render(null, root));
    root.remove();
    agent.mockReset().mockResolvedValue([]);
    catalog.mockReset();
  }
});

it("shows only counts with something in them, one waiting list of five with Show all, and keeps activity in a fold", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const now = Date.now();
  agent.mockResolvedValueOnce(Array.from({ length: 7 }, (_, i) => ({
    id: `ar${i}`, userId: "u_p", user: { id: "u_p", name: "Ada" }, summary: `Request ${i}`, risk: "low", status: "pending", createdAt: now, expiresAt: now + 3_600_000,
  })));
  catalog.mockResolvedValueOnce([{ id: "fixture-listing" }]);
  try {
    await act(() => render(h(Overview, {}), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Request 6"));
    // Zero counts are left out; counts with something in them stay.
    expect(stat("member")).toBe("4members");
    expect(stat("device")).toBeUndefined();
    expect(stat("catalog")).toBeUndefined();
    // One list: seven agent requests and the catalog row, five in view and the rest one click away.
    const list = root.querySelector('[data-testid="overview-waiting"]');
    if (!list) throw new Error("Missing the waiting list");
    const rows = [...list.querySelectorAll<HTMLButtonElement>("button.mini-lr")];
    expect(rows).toHaveLength(8);
    expect(rows.filter(b => !b.closest("[hidden]"))).toHaveLength(5);
    expect(rows.some(b => b.textContent?.includes("1 catalog request"))).toBe(true);
    const all = [...list.querySelectorAll("button")].find(b => b.textContent?.trim() === "Show all (8)");
    if (!all) throw new Error("Missing Show all (8)");
    await act(() => all.click());
    expect(rows.filter(b => !b.closest("[hidden]"))).toHaveLength(8);
    // Activity is folded under "Recent activity" but stays in the page.
    const fold = [...root.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")].find(b => b.textContent?.includes("Recent activity"));
    expect(fold?.getAttribute("aria-expanded")).toBe("false");
    expect(root.textContent).toContain("Events per day");
    expect(root.textContent).toContain("Activity across Fixture");
  } finally {
    await act(() => render(null, root));
    root.remove();
    agent.mockReset().mockResolvedValue([]);
    catalog.mockReset();
  }
});

it("counts what waits as Approvals does, says each other kind once, and leads each figure to what it counts", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const start = overview.now;
  overview.now = { ...start, listings: { approved: 2, rejected: 1 } };
  devices.now = [{ id: "d1", userId: "u", name: "Mac", status: "pending", createdAt: Date.now() - 7_200_000 }, { id: "d2", status: "approved" }];
  catalog.mockResolvedValueOnce([{ id: "l1", requestedAt: Date.now() }]);
  const press = (text: string) => act(() => { [...root.querySelectorAll("button")].find(b => b.textContent?.includes(text))?.click(); });
  try {
    await act(() => render(h(Overview, {}), root));
    await vi.waitFor(() => expect(stat("approvals waiting")).toContain("2"));
    expect(root.textContent).toContain("Oldest waiting 2 hours");
    await press("1 device waiting to sign in");
    expect(go).toHaveBeenLastCalledWith("devices");
    await press("apps in the catalog");
    expect(go).toHaveBeenLastCalledWith("catalog", { tab: "listings", status: "approved" });
    await press("Sent back");
    expect(go).toHaveBeenLastCalledWith("catalog", { tab: "listings", status: "rejected" });
  } finally {
    await act(() => render(null, root));
    root.remove(); overview.now = start; devices.now = []; catalog.mockReset();
  }
});

it("shows a new organisation three first steps in place of figures", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const start = overview.now;
  overview.now = { ...start, members: 1 };
  catalog.mockResolvedValue([]);
  try {
    await act(() => render(h(Overview, {}), root));
    await vi.waitFor(() => expect(root.querySelectorAll('[data-testid="overview-first-steps"] button')).toHaveLength(3));
    expect(root.querySelector(".adm-stats")).toBeNull();
    expect(root.textContent).not.toContain("Nothing waiting");
    await act(() => { root.querySelector<HTMLButtonElement>('[data-testid="overview-first-steps"] button')?.click(); });
    expect(go).toHaveBeenLastCalledWith("members", { invite: "1" });
  } finally {
    await act(() => render(null, root));
    root.remove(); overview.now = start; catalog.mockReset();
  }
});

it("ticks the first steps as they are done, beside the figures, and drops them when all are", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const start = overview.now;
  overview.now = { ...start, members: 3 };
  Object.assign(fixture, { workspaces: [{ id: "w1" }], createdAt: Date.now() - 86_400_000 });
  catalog.mockResolvedValue([]);
  const steps = () => [...root.querySelectorAll('[data-testid="overview-first-steps"] button')].map((b) => b.textContent);
  try {
    await act(() => render(h(Overview, {}), root));
    await vi.waitFor(() => expect(steps()).toHaveLength(3));
    expect(root.textContent).toContain("2 of 3 done");
    expect(steps().map((t) => t?.includes("Done"))).toEqual([true, true, false]);
    expect(steps()[0]).toContain("3 people are here.");
    expect(root.querySelector(".adm-stats")).not.toBeNull();
    await act(() => render(null, root));
    fixture.policies = [{ area: "agent", version: 1, isDraft: false, json: {} }];
    await act(() => render(h(Overview, {}), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Nothing waiting"));
    expect(steps()).toEqual([]);
  } finally {
    await act(() => render(null, root));
    root.remove(); overview.now = start; Object.assign(fixture, { workspaces: [], createdAt: undefined, policies: [] }); catalog.mockReset();
  }
});

it("puts the first steps away by hand, keeps them away, and brings them back from More actions", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const start = overview.now;
  overview.now = { ...start, members: 1 };
  catalog.mockResolvedValue([]);
  forgetFolds();
  const steps = () => root.querySelectorAll('[data-testid="overview-first-steps"] button').length;
  const press = (label: string) => act(async () => { [...document.body.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find((b) => b.textContent?.trim() === label)?.click(); });
  try {
    await act(() => render(h(Overview, {}), root));
    await vi.waitFor(() => expect(steps()).toBe(3));
    await press("Hide steps");
    expect(steps()).toBe(0);
    // The page is never left empty: the figures and what waits stand in their place.
    expect(root.textContent).toContain("Nothing waiting");
    await act(() => render(null, root));
    await act(() => render(h(Overview, {}), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Nothing waiting"));
    expect(steps()).toBe(0);
    await act(async () => { root.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')?.click(); });
    await press("Show first steps");
    await vi.waitFor(() => expect(steps()).toBe(3));
  } finally {
    await act(() => render(null, root));
    root.remove(); overview.now = start; catalog.mockReset(); forgetFolds();
  }
});

it("names each cell and count of recent activity by the days they were counted on", async () => {
  const root = document.body.appendChild(document.createElement("div")), start = overview.now, tz = process.env.TZ;
  process.env.TZ = "America/New_York";
  // Eight in the evening on Thursday 24 December in New York: by the days the Portal counts by, Friday has begun.
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-25T01:00:00Z") });
  overview.now = { ...start, activity: [...new Array<number>(12).fill(0), 40, 2] };
  const place = globalThis as { miniHome?: unknown }, home = place.miniHome;
  place.miniHome = homeOf({ country: "GB" }); // where weeks begin on Monday
  try {
    await act(() => render(h(Overview, {}), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Events per day"));
    const cells = [...root.querySelectorAll<HTMLElement>("[title$='events']")];
    expect(cells.slice(-2).map((c) => c.title)).toEqual(["Dec 24: 40 events", "Dec 25: 2 events"]);
    // Thursday and Friday, in the weeks that begin on Monday.
    expect(cells.slice(-2).map((c) => [...(c.parentElement?.children ?? [])].indexOf(c))).toEqual([3, 4]);
    expect(stat("events")).toBe("42events in the last 7 days");
  } finally {
    await act(() => render(null, root));
    root.remove();
    overview.now = start;
    place.miniHome = home;
    vi.useRealTimers();
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
  }
});
