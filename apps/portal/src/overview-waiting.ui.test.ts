// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Overview } from "./sections/Overview";

const { catalog, agent } = vi.hoisted(() => ({ catalog: vi.fn(), agent: vi.fn().mockResolvedValue([]) }));
vi.mock("./session", () => ({ useSession: () => ({ org: { id: "fixture", name: "Fixture" }, role: "admin", go: vi.fn() }) }));
vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(),
  overview: async () => ({ members: 1, invited: 0, devices: 0, devicesWaiting: 0, approvals: 0, listings: {}, activity: [] }),
  agentRequests: agent,
  pendingListings: catalog,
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
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture Agent approvals unavailable"));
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
    expect(stat("member")).toBe("1member");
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
