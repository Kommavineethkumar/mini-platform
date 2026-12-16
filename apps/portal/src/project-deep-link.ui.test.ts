// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Projects } from "./sections/Projects";
import type { ProjectRow } from "./projects";

const { selected, projectDetails, projectProbe } = vi.hoisted(() => ({ selected: { project: "payments", otherProject: { id: "search", name: "Search" } }, projectDetails: vi.fn().mockResolvedValue([]), projectProbe: vi.fn().mockResolvedValue([]) }));
vi.mock("./session", () => ({
  useSession: () => ({
    account: "fixture", role: "owner", isAdmin: true, nav: { params: { project: selected.project } },
    me: { user: { id: "reviewer" } }, org: { id: "org", workspaces: [{ id: "team", name: "Team", role: "admin",
      projects: [{ id: "payments", name: "Payments" }, selected.otherProject] }] },
  }),
}));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(),
  orgTasks: async () => [], projects: projectDetails, milestones: projectProbe, projectSummaries: async () => null,
}));
vi.mock("./sections/ProjectSheet", () => ({
  ProjectSheet: ({ row, onClose }: { row: ProjectRow; onClose: () => void }) => h("section", { "aria-label": "Opened project" },
    row.name, h("button", { onClick: onClose }, "Close project")),
}));
vi.mock("./sections/AccessNotices", async original => ({
  ...await original<typeof import("./sections/AccessNotices")>(),
  useAccessNotices: () => ({ list: [], reload: vi.fn() }), NoticeItems: () => null,
}));

it("switches to the new project in a second deep link without leaving Projects", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const show = () => act(() => render(h(Projects, {}), root));
  const opened = () => root.querySelector('[aria-label="Opened project"]')?.textContent;
  try {
    await show();
    expect(opened()).toContain("Payments");
    selected.project = "search";
    await show();
    expect(opened()).toContain("Search");
  } finally {
    await act(() => render(null, root));
    root.remove();
    selected.project = "payments";
  }
});

it("does not recheck a known linked project after closing its sheet", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const show = () => act(() => render(h(Projects, {}), root));
  const opened = () => root.querySelector('[aria-label="Opened project"]');
  projectProbe.mockClear().mockRejectedValue({ status: 503, message: "Fixture access read unavailable" });
  try {
    await show();
    expect(opened()?.textContent).toContain("Payments");
    expect(projectProbe).not.toHaveBeenCalled();
    await act(async () => { opened()?.querySelector("button")?.click(); });
    expect(opened()).toBeNull();
    expect(projectProbe, "Closing a confirmed project must not trigger an access check").not.toHaveBeenCalled();
    expect(root.textContent).not.toMatch(/Checking project access|Could not check project access/);

    selected.project = "absent-project";
    await show();
    await vi.waitFor(() => expect(root.textContent).toContain("Could not check project access"));
    expect(opened()).toBeNull();
    expect(projectProbe.mock.calls).toEqual([["absent-project"]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    selected.project = "payments";
    projectProbe.mockReset().mockResolvedValue([]);
  }
});

it("retries missing project details without hiding the known project", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  projectDetails.mockClear().mockRejectedValueOnce(new Error("Fixture details unavailable"))
    .mockResolvedValue([{ id: "payments", name: "Payments", status: "paused", description: "Reviewed rollout status" }]);
  try {
    await act(() => render(h(Projects, {}), root));
    await vi.waitFor(() => expect(projectDetails).toHaveBeenCalledTimes(1));
    expect(root.querySelector('[aria-label="Payments"]')).not.toBeNull();
    await vi.waitFor(() => expect(root.textContent).toContain("Some project details couldn’t be loaded."));
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry project details");
    if (!retry) throw new Error("Missing project details retry");
    await act(() => retry.click());
    await vi.waitFor(() => expect(root.textContent).toContain("Reviewed rollout status"));
    expect(root.textContent).not.toContain("Some project details couldn’t be loaded.");
    expect(projectDetails.mock.calls).toEqual([["team"], ["team"]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    projectDetails.mockReset().mockResolvedValue([]);
  }
});

it("reloads details when an organisation replaces one project without changing the project count", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  projectDetails.mockReset().mockResolvedValueOnce([{ id: "search", name: "Search", description: "Old search details" }])
    .mockResolvedValue([{ id: "launch", name: "Launch", description: "Current launch details" }]);
  const show = () => act(() => render(h(Projects, {}), root));
  try {
    await show();
    await vi.waitFor(() => expect(root.textContent).toContain("Old search details"));
    selected.otherProject = { id: "launch", name: "Launch" };
    await show();
    expect(root.querySelector('[aria-label="Search"]')).toBeNull();
    await vi.waitFor(() => expect(root.textContent).toContain("Current launch details"));
    expect(projectDetails.mock.calls).toEqual([["team"], ["team"]]);
  } finally {
    selected.otherProject = { id: "search", name: "Search" };
    await act(() => render(null, root));
    root.remove();
    projectDetails.mockReset().mockResolvedValue([]);
  }
});
