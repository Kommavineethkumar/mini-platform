// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ProjectAccess } from "./sections/ProjectAccess";
import type { AccessChange, AccessPreview, ProjectAccess as Access } from "./types";
import { PortalError } from "./host";

const fx = vi.hoisted(() => ({
  list: vi.fn<() => Promise<Access>>(),
  preview: vi.fn<(project: string, change: AccessChange) => Promise<AccessPreview>>(),
  apply: vi.fn(), confirm: vi.fn(),
}));
vi.mock("./portal", async original => ({
  ...(await original<object>()), projectAccess: fx.list, previewProjectAccess: fx.preview, applyProjectAccess: fx.apply,
}));

vi.mock("./kitx", async original => ({ ...(await original<object>()), confirmDialog: fx.confirm }));

it("does not apply a Project Access preview after its parent dialog is canceled", async () => {
  fx.apply.mockReset().mockRejectedValue(new PortalError("unavailable", "Synthetic apply connection failed", 503));
  fx.confirm.mockReset();
  const person = { id: "fixture-person", name: "Reviewer", email: "reviewer@example.test" };
  const change: AccessChange = { kind: "removeProjectMember", userId: person.id };
  const preview: AccessPreview = {
    change, summary: "Reviewed access change", person, membershipChanges: true, accessChanges: true, canOpenAfter: true,
    keptBecause: [], lost: [], kept: [], gained: [], agents: [], workspace: null, leadsCleared: [],
    history: { tasksCreated: 0, comments: 0, tasksAssigned: 0, text: "", assignedText: null },
    stillReachable: [], exported: { withdrawn: "", notWithdrawable: [] },
    canApply: true, applyNote: null, fingerprint: "fixture-review",
  };
  fx.list.mockResolvedValue({
    project: { id: "fixture-project", name: "Fixture", workspaceId: "fixture-space", workspaceName: "Workspace" },
    surfaces: [], operatorNote: "", fingerprint: "fixture",
    people: [{ user: person, orgRole: "member", canOpen: true, reasons: [{ kind: "project", role: "viewer", text: "can view this project" }], surfaces: [], agents: [] }],
  });
  fx.preview.mockReset().mockResolvedValue(preview);
  let finish = (_choice: boolean) => {};
  const held = new Promise<boolean>(resolve => { finish = resolve; });
  fx.confirm.mockReturnValue(held);
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => {
    const found = [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing button ${label}`);
    return found;
  };
  const prepare = async () => {
    await act(() => { button("Preview a change…").click(); });
    await act(() => { button("Preview change").click(); });
    await vi.waitFor(() => expect(button("Apply change…").disabled).toBe(false));
  };
  try {
    await act(() => render(<ProjectAccess projectId="fixture-project" />, root));
    await vi.waitFor(() => expect(button("Preview a change…")).toBeTruthy());
    await prepare();
    const apply = button("Apply change…");
    await act(() => { apply.click(); apply.click(); });
    await act(() => { button("Cancel").click(); });
    await act(async () => { finish(true); await held; });
    expect(fx.apply).not.toHaveBeenCalled();
    expect(fx.confirm).toHaveBeenCalledTimes(1);
    expect(fx.confirm.mock.calls[0]?.[0]?.signal.aborted).toBe(true);
    fx.confirm.mockResolvedValue(true);
    await prepare();
    await act(() => { button("Apply change…").click(); });
    expect(fx.apply).toHaveBeenCalledExactlyOnceWith("fixture-project", change, "fixture-review");
    expect(root.textContent).not.toContain("changed and verified");
    await vi.waitFor(() => expect(document.body.textContent).toContain("Portal did not confirm the access change"));
    expect(button("Apply change…").disabled).toBe(true);
    await act(() => { button("Apply change…").click(); });
    expect(fx.apply).toHaveBeenCalledTimes(1);
    await act(() => { button("Preview change").click(); });
    await vi.waitFor(() => expect(button("Apply change…").disabled).toBe(false));
    expect(fx.apply).toHaveBeenCalledTimes(1);
  } finally {
    finish(false);
    await act(() => render(null, root));
    root.remove();
    fx.apply.mockReset(); fx.confirm.mockReset(); fx.preview.mockReset();
  }
});

it("does not show a late access preview after the operator changes the selected action", async () => {
  const person = { id: "fixture-person", name: "Reviewer", email: "reviewer@example.test" };
  fx.list.mockResolvedValue({
    project: { id: "fixture-project", name: "Fixture", workspaceId: "fixture-space", workspaceName: "Workspace" },
    surfaces: [], operatorNote: "", fingerprint: "fixture",
    people: [{ user: person, orgRole: "member", canOpen: true, reasons: [{ kind: "project", role: "viewer", text: "can view this project" }], surfaces: [], agents: [] }],
  });
  const response = (change: AccessChange, summary: string): AccessPreview => ({
    change, summary, person, membershipChanges: true, accessChanges: true, canOpenAfter: true,
    keptBecause: [], lost: [], kept: [], gained: [], agents: [], workspace: null, leadsCleared: [],
    history: { tasksCreated: 0, comments: 0, tasksAssigned: 0, text: "", assignedText: null },
    stillReachable: [], exported: { withdrawn: "", notWithdrawable: [] },
    canApply: true, applyNote: null, fingerprint: summary,
  });
  let resolve!: (preview: AccessPreview) => void;
  const delayed = new Promise<AccessPreview>(done => { resolve = done; });
  fx.preview.mockReturnValueOnce(delayed)
    .mockImplementationOnce(async (_project, change) => response(change, "Fresh role preview"));
  const root = document.body.appendChild(document.createElement("div"));
  const button = (name: string) => [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  try {
    await act(() => render(<ProjectAccess projectId="fixture-project" />, root));
    await vi.waitFor(() => expect(button("Preview a change…")).toBeDefined());
    await act(() => (button("Preview a change…") as HTMLButtonElement).click());
    await act(() => (button("Preview change") as HTMLButtonElement).click());
    expect(fx.preview).toHaveBeenCalledExactlyOnceWith("fixture-project", { kind: "removeProjectMember", userId: person.id });
    await act(() => {
      const select = document.querySelector('[role="dialog"] select') as HTMLSelectElement;
      select.value = "setProjectRole";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      resolve(response({ kind: "removeProjectMember", userId: person.id }, "Old removal preview"));
      await delayed;
    });
    expect(document.body.textContent).not.toContain("Old removal preview");
    expect(button("Apply change…")?.disabled).toBe(true);
    await vi.waitFor(() => expect(button("Preview change")?.disabled).toBe(false));

    const role = document.querySelectorAll<HTMLSelectElement>('[role="dialog"] select')[1];
    if (!role) throw new Error("Missing role choice");
    const next = [...role.options].find(option => option.value !== role.value)?.value;
    if (!next) throw new Error("Missing alternate role");
    await act(() => {
      role.value = next;
      role.dispatchEvent(new Event("change", { bubbles: true }));
      (button("Preview change") as HTMLButtonElement).click();
    });
    await vi.waitFor(() => expect(document.body.textContent).toContain("Fresh role preview"));
    expect(button("Apply change…")?.disabled).toBe(false);
    expect(fx.preview.mock.calls[1]?.[1]).toMatchObject({ kind: "setProjectRole", userId: person.id, role: next });
    expect(fx.apply).not.toHaveBeenCalled();
  } finally {
    resolve(response({ kind: "removeProjectMember", userId: person.id }, "Unused cleanup"));
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["different person", "different action", "different role"] as const)("refuses a preview for a %s", async (mismatch) => {
  fx.preview.mockReset();
  fx.apply.mockReset();
  fx.confirm.mockReset();
  const person = { id: "target", name: "Target Reviewer", email: "target@example.test" };
  fx.list.mockResolvedValue({
    project: { id: "fixture-project", name: "Fixture", workspaceId: "fixture-space", workspaceName: "Workspace" },
    surfaces: [], operatorNote: "", fingerprint: "fixture",
    people: [{ user: person, orgRole: "member", canOpen: true, reasons: [{ kind: "project", role: "viewer", text: "can view this project" }], surfaces: [], agents: [] }],
  });
  const result = (change: AccessChange): AccessPreview => ({
    change, summary: "Unmatched review", person, membershipChanges: true, accessChanges: true, canOpenAfter: true,
    keptBecause: [], lost: [], kept: [], gained: [], agents: [], workspace: null, leadsCleared: [],
    history: { tasksCreated: 0, comments: 0, tasksAssigned: 0, text: "", assignedText: null },
    stillReachable: [], exported: { withdrawn: "", notWithdrawable: [] },
    canApply: true, applyNote: null, fingerprint: "fixture-review",
  });
  fx.preview.mockImplementationOnce(async (_project, change) => {
    const receipt = result(change);
    if (mismatch === "different person") return { ...receipt, person: { ...person, id: "other" }, change: { ...change, userId: "other" } };
    if (mismatch === "different action") return { ...receipt, change: { kind: "removeWorkspaceMember", userId: person.id } };
    if (change.kind !== "setProjectRole") throw new Error("Role was not selected");
    return { ...receipt, change: { ...change, role: change.role === "viewer" ? "member" : "viewer" } };
  }).mockImplementationOnce(async (_project, change) => ({ ...result(change), summary: "Matching review" }));
  const root = document.body.appendChild(document.createElement("div"));
  const button = (name: string) => [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === name) as HTMLButtonElement | undefined;
  try {
    await act(() => render(<ProjectAccess projectId="fixture-project" />, root));
    await vi.waitFor(() => expect(button("Preview a change…")).toBeDefined());
    await act(() => button("Preview a change…")?.click());
    if (mismatch === "different role") await act(() => {
      const action = document.querySelector<HTMLSelectElement>('[role="dialog"] select');
      if (!action) throw new Error("Missing access action");
      action.value = "setProjectRole";
      action.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(() => button("Preview change")?.click());
    await vi.waitFor(() => expect(document.body.textContent).toContain("Portal returned an access preview that did not match the selected change."));
    expect(document.body.textContent).not.toContain("Unmatched review");
    expect(button("Apply change…")?.disabled).toBe(true);
    expect(fx.confirm).not.toHaveBeenCalled();
    expect(fx.apply).not.toHaveBeenCalled();
    await act(() => button("Preview change")?.click());
    await vi.waitFor(() => expect(document.body.textContent).toContain("Matching review"));
    expect(button("Apply change…")?.disabled).toBe(false);
  } finally {
    await act(() => render(null, root));
    root.remove();
    fx.preview.mockReset();
  }
});
