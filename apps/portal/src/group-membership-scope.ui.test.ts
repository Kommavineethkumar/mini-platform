// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Groups } from "./sections/Groups";

const { projects, workspaces } = vi.hoisted(() => ({
  projects: vi.fn(), workspaces: vi.fn(async (): Promise<{ id: string; name: string; slug?: string }[]> =>
    [{ id: "old", name: "Old team" }, { id: "current", name: "Current team" }]),
}));
vi.mock("./session", () => ({ useSession: () => ({ org: { id: "fixture" }, role: "admin" }) }));
vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(),
  workspaces,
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
    expect([...root.querySelectorAll(".portal-split > section h3")].map(heading => heading.textContent))
      .toEqual(["Role permissions", "Workspace and project memberships"]);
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

it("distinguishes same-name workspaces before opening their membership list, without exposing IDs or guessing a missing short name", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  workspaces.mockResolvedValueOnce([
    { id: "acct/w1", name: "Studio", slug: "design-west" }, { id: "acct/w2", name: "Studio", slug: "design-east" },
    { id: "acct/w3", name: "QA", slug: "qa-team" }, { id: "acct/w4", name: "Review", slug: "reviewers" },
    { id: "acct/w5", name: "Review" },
  ]);
  projects.mockReset().mockResolvedValue([]);
  try {
    await act(() => render(h(Groups, {}), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Editing workspace w1"));
    const field = root.querySelector("select");
    if (!field) throw Error("Missing workspace selector");
    expect([...field.options].map(o => [o.value, o.text])).toEqual([
      ["w1", "Studio (design-west)"], ["w2", "Studio (design-east)"], ["w3", "QA"], ["w4", "Review"], ["w5", "Review"],
    ]);
    await act(() => { field.value = "w2"; field.dispatchEvent(new Event("change", { bubbles: true })); });
    await vi.waitFor(() => expect(root.textContent).toContain("Editing workspace w2"));
    expect(root.textContent).not.toContain("Editing workspace w1");
    expect(projects.mock.calls).toEqual([["w1"], ["w2"]]);
  } finally { await act(() => render(null, root)); root.remove(); projects.mockReset(); }
});
