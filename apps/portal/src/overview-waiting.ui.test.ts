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

it("reports unknown approvals when the catalog approval list fails, then recovers", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  agent.mockClear();
  catalog.mockRejectedValueOnce(new Error("Fixture catalog unavailable")).mockResolvedValueOnce([]);
  try {
    await act(() => render(h(Overview, {}), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Could not check catalog approvals"));
    expect(root.textContent).not.toContain("Nothing waiting");
    expect(root.querySelector('[aria-label="Approvals waiting"]')?.textContent).toContain("Unknown");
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
    expect(root.querySelector('[aria-label="Approvals waiting"]')?.textContent).toContain("Unknown");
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
