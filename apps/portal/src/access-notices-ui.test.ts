// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { AccessNotices, ProjectUnavailable } from "./sections/AccessNotices";

const { read, milestones } = vi.hoisted(() => ({ read: vi.fn(), milestones: vi.fn() }));
vi.mock("./portal", async (orig) => ({ ...await orig<typeof import("./portal")>(), accessNotices: read, milestones }));

it("keeps the last access notice visible during an outage and retries the read", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const notice = { id: "notice-1", scopeKind: "project", scopeId: "project-1", scopeName: "Fixture project" };
  read.mockResolvedValueOnce([notice]).mockRejectedValueOnce(new Error("Fixture notice outage")).mockResolvedValueOnce([]);
  try {
    await act(() => render(h(AccessNotices, {}), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture project"));
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["members"] } })); });
    await vi.waitFor(() => expect(root.textContent).toContain("Could not check access notices."));
    expect(root.textContent).toContain("Fixture project");
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry access notices");
    if (!retry) throw new Error("Missing access notices retry");
    await act(() => retry.click());
    await vi.waitFor(() => expect(root.textContent).toBe(""));
    expect(read).toHaveBeenCalledTimes(3);
  } finally {
    await act(() => render(null, root));
    root.remove();
    read.mockReset();
  }
});

it("lets people retry an unavailable project-link check without claiming access was lost", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  milestones.mockRejectedValueOnce({ status: 503, message: "Fixture project check unavailable" }).mockResolvedValueOnce([]);
  try {
    await act(() => render(h(ProjectUnavailable, { id: "exact-project" }), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Could not check project access."));
    expect(root.textContent).not.toContain("You lost access");
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry project access");
    if (!retry) throw new Error("Missing project access retry");
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(root.textContent).toBe(""));
    expect(milestones.mock.calls).toEqual([["exact-project"], ["exact-project"]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    milestones.mockReset();
  }
});
