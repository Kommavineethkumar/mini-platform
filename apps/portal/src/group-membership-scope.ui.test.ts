// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Groups } from "./sections/Groups";

const { projects } = vi.hoisted(() => ({ projects: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({ org: { id: "fixture" }, role: "admin" }) }));
vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(),
  workspaces: async () => [{ id: "old", name: "Old team" }, { id: "current", name: "Current team" }],
  projects,
}));
vi.mock("./sections/Memberships", () => ({
  MembershipEditor: ({ kind, id }: { kind: string; id: string }) => h("div", null, `Editing ${kind} ${id}`),
}));

it("does not offer projects from the previous workspace while the new workspace loads", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let finish!: (rows: { id: string; name: string }[]) => void;
  const loading = new Promise<{ id: string; name: string }[]>(resolve => { finish = resolve; });
  projects.mockImplementation(async (workspace: string) =>
    workspace === "old" ? [{ id: "previous-project", name: "Previous project" }] : loading);
  try {
    await act(() => render(h(Groups, {}), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Editing workspace old"));
    const level = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Project members");
    if (!level) throw new Error("Missing Project members button");
    await act(() => level.click());
    await vi.waitFor(() => expect(root.textContent).toContain("Editing project previous-project"));
    const workspace = root.querySelector("select");
    if (!workspace) throw new Error("Missing workspace selector");
    await act(() => { workspace.value = "current"; workspace.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(projects).toHaveBeenCalledWith("current");
    expect(root.textContent).not.toContain("Previous project");
    expect(root.textContent).not.toContain("Editing project previous-project");
    await act(async () => { finish([{ id: "exact-project", name: "Current project" }]); await loading; });
    await vi.waitFor(() => expect(root.textContent).toContain("Editing project exact-project"));
  } finally {
    await act(() => render(null, root));
    root.remove();
    projects.mockReset();
  }
});

it("counts the permissions that match a search in the role matrix", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  projects.mockImplementation(async () => []);
  try {
    await act(() => render(h(Groups, {}), root));
    const field = root.querySelector<HTMLInputElement>("input[aria-label='Find a permission']");
    if (!field) throw new Error("Missing Find a permission");
    await act(() => { field.value = "listing"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    const rows = root.querySelectorAll("table[aria-label='Role permission matrix'] tbody th[scope='row']").length;
    expect(rows).toBeGreaterThan(0);
    expect(root.querySelector("[role='status']")?.textContent).toContain(`${rows} permission`);
    await act(() => { field.value = "zzz"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.textContent).toContain("No permissions match");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
