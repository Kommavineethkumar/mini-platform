// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ProjectAccess } from "./sections/ProjectAccess";
import type { AccessChange, AccessPreview, ProjectAccess as Access } from "./types";

const fx = vi.hoisted(() => ({
  list: vi.fn<() => Promise<Access>>(),
  preview: vi.fn<(project: string, change: AccessChange) => Promise<AccessPreview>>(),
  apply: vi.fn(),
}));
vi.mock("./portal", async original => ({
  ...(await original<object>()), projectAccess: fx.list, previewProjectAccess: fx.preview, applyProjectAccess: fx.apply,
}));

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

    await act(() => (button("Preview change") as HTMLButtonElement).click());
    await vi.waitFor(() => expect(document.body.textContent).toContain("Fresh role preview"));
    expect(button("Apply change…")?.disabled).toBe(false);
    expect(fx.preview.mock.calls[1]?.[1]).toMatchObject({ kind: "setProjectRole", userId: person.id });
    expect(fx.apply).not.toHaveBeenCalled();
  } finally {
    resolve(response({ kind: "removeProjectMember", userId: person.id }, "Unused cleanup"));
    await act(() => render(null, root));
    root.remove();
  }
});
