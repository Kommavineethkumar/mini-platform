// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { TemplatePicker } from "../src/Templates";

vi.mock("@mini/sdk", () => ({ mini: { ui: { toast: vi.fn() } } }));

it.each(["cancel", "confirm", "change scope", "switch board"] as const)("keeps the current template move decision when you %s", async action => {
  const blocked = { detail: { reason: "columns_in_use", boards: [
    { board: "Review board", column: "Doing", tasks: 2, firstColumn: "Ready" },
  ] } };
  const applyTemplate = vi.fn().mockRejectedValueOnce(blocked).mockResolvedValue({});
  const api = { applyTemplate, templates: async () => [{ id: "fixture", name: "Review", columns: [], fields: [], builtin: true }] };
  const board = { workspaceId: "fixture-ws", projectId: "fixture-project", project: { id: "fixture-project", name: "Review board" } };
  const can = { write: true, columns: true, delete: false, levels: { project: true, workspace: true, org: false } };
  const applied = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label);
  const requiredButton = (label: string) => {
    const item = button(label);
    if (!item) throw new Error(`Missing ${label}`);
    return item;
  };
  const show = (target = board) => render(<TemplatePicker api={api as never} board={target as never} can={can} onApplied={applied} />, root);
  try {
    await act(() => show());
    await vi.waitFor(() => expect(button("Use this template")).toBeDefined());
    await act(() => requiredButton("Use this template").click());
    await vi.waitFor(() => expect(button("Move tasks and apply")).toBeDefined());
    expect(applyTemplate).toHaveBeenCalledExactlyOnceWith("fixture", {
      level: "project", workspaceId: "fixture-ws", projectId: "fixture-project", moveTasks: false, resetBelow: undefined,
    });
    const confirm = requiredButton("Move tasks and apply");
    if (action === "switch board") await act(() => show({ ...board, projectId: "other-project" }));
    await act(async () => {
      if (action === "cancel") requiredButton("Cancel").click();
      if (action === "change scope") {
        const select = root.querySelector("select");
        if (!select) throw new Error("Missing target scope");
        select.value = "workspace";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
      confirm.click();
      confirm.click();
    });
    if (action === "confirm") {
      expect(applyTemplate).toHaveBeenCalledTimes(2);
      expect(applyTemplate).toHaveBeenLastCalledWith("fixture", {
        level: "project", workspaceId: "fixture-ws", projectId: "fixture-project", moveTasks: true, resetBelow: undefined,
      });
      expect(applied).toHaveBeenCalledTimes(1);
    } else {
      expect(applyTemplate).toHaveBeenCalledTimes(1);
      expect(applied).not.toHaveBeenCalled();
      expect(button("Move tasks and apply")).toBeUndefined();
      if (action === "switch board") {
        await act(async () => requiredButton("Use this template").click());
        expect(applyTemplate).toHaveBeenCalledTimes(2);
        expect(applyTemplate).toHaveBeenLastCalledWith("fixture", expect.objectContaining({ projectId: "other-project", moveTasks: false }));
      }
    }
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["already visible", "still loading"] as const)("never offers the previous Portal’s templates when they were %s", async previous => {
  const root = document.body.appendChild(document.createElement("div"));
  const template = (id: string, name: string) => ({ id, name, columns: [], fields: [], builtin: false });
  const old = [template("old", "Previous organisation")];
  const fresh = [template("fresh", "Current organisation")];
  let finishOld!: (items: typeof old) => void;
  let finishFresh!: (items: typeof fresh) => void;
  const oldRead = new Promise<typeof old>(resolve => { finishOld = resolve; });
  const freshRead = new Promise<typeof fresh>(resolve => { finishFresh = resolve; });
  const prior = { applyTemplate: vi.fn().mockResolvedValue({}), templates: () => oldRead };
  const current = { applyTemplate: vi.fn().mockResolvedValue({}), templates: () => freshRead };
  const board = { workspaceId: "same-workspace", projectId: "same-project", project: { id: "same-project", name: "Board" } };
  const can = { write: true, columns: true, delete: false, levels: { project: true, workspace: false, org: false } };
  const show = (api: typeof prior) => act(() => render(<TemplatePicker api={api as never} board={board as never} can={can} onApplied={vi.fn()} />, root));
  const tile = () => [...root.querySelectorAll("button")].find(button => button.textContent === "Use this template");
  try {
    await show(prior);
    if (previous === "already visible") {
      await act(async () => { finishOld(old); await oldRead; });
      expect(root.textContent).toContain("Previous organisation");
    }
    await show(current);
    expect(root.textContent).not.toContain("Previous organisation");
    expect(tile()).toBeUndefined();
    await act(async () => { finishFresh(fresh); await freshRead; });
    await act(async () => { finishOld(old); await oldRead; });
    expect(root.textContent).not.toContain("Previous organisation");
    expect(root.textContent).toContain("Current organisation");
    await act(() => tile()?.click());
    expect(prior.applyTemplate).not.toHaveBeenCalled();
    expect(current.applyTemplate).toHaveBeenCalledExactlyOnceWith("fresh", expect.objectContaining({ projectId: "same-project", moveTasks: false }));
  } finally {
    finishOld(old); finishFresh(fresh);
    await act(() => render(null, root));
    root.remove();
  }
});
