// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Projects } from "./sections/Projects";
import type { ProjectRow } from "./projects";

const selected = vi.hoisted(() => ({ project: "payments" }));
vi.mock("./session", () => ({
  useSession: () => ({
    account: "fixture", role: "owner", isAdmin: true, nav: { params: { project: selected.project } },
    me: { user: { id: "reviewer" } }, org: { id: "org", workspaces: [{ id: "team", name: "Team", role: "admin",
      projects: [{ id: "payments", name: "Payments" }, { id: "search", name: "Search" }] }] },
  }),
}));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(),
  orgTasks: async () => [], projects: async () => [], projectSummaries: async () => null,
}));
vi.mock("./sections/ProjectSheet", () => ({
  ProjectSheet: ({ row }: { row: ProjectRow }) => h("section", { "aria-label": "Opened project" }, row.name),
}));
vi.mock("./sections/AccessNotices", () => ({
  useAccessNotices: () => ({ list: [], reload: vi.fn() }), NoticeItems: () => null, ProjectUnavailable: () => null,
}));

it("switches to the new project in a second deep link without leaving Projects", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const show = () => act(() => render(h(Projects, {}), root));
  const opened = () => root.querySelector('[aria-label="Opened project"]')?.textContent;
  try {
    await show();
    expect(opened()).toBe("Payments");
    selected.project = "search";
    await show();
    expect(opened()).toBe("Search");
  } finally {
    await act(() => render(null, root));
    root.remove();
    selected.project = "payments";
  }
});
