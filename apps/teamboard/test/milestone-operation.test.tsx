// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { MilestoneManager } from "../src/Milestones";
import { boardApi, type BoardApi } from "../src/portal";
import type { Milestone } from "../src/core";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { context: { workspace: "fixture" }, ui: {}, call: async () => ({}) } }));

it.each(["cancel", "delete", "save"] as const)("keeps the intended milestone operation when choosing %s", async first => {
  const root = document.body.appendChild(document.createElement("div"));
  const milestone: Milestone = { id: "one", title: "Milestone one", dueDate: null, status: "open" };
  let settle!: (error: Error) => void;
  const gate = new Promise<never>((_, reject) => { settle = reject; });
  const remove = vi.fn<BoardApi["deleteMilestone"]>(() => gate);
  const save = vi.fn<BoardApi["updateMilestone"]>(() => gate);
  const api = { ...boardApi({ request: vi.fn() }, { account: "acct", workspace: "work", project: "proj" }), deleteMilestone: remove, updateMilestone: save };
  const close = vi.fn(), changed = vi.fn();
  const button = (scope: ParentNode, label: string) => [...scope.querySelectorAll("button")].find(b => b.textContent?.trim() === label) as HTMLButtonElement;
  try {
    await act(() => render(<MilestoneManager milestones={[milestone]} tasks={[]} doneColumn={undefined} api={api} canWrite focus="one" onClose={close} onChanged={changed} onOpenTask={() => {}} />, root));
    const title = root.querySelector("#ms-title") as HTMLInputElement;
    await act(() => { title.value = "Draft title"; title.dispatchEvent(new Event("input", { bubbles: true })); });
    const sheet = root.querySelector(".mini-sheet") as HTMLElement;
    if (first === "save") {
      await act(() => { button(sheet, "Save").click(); button(sheet, "Save").click(); button(sheet, "Delete").click(); });
      expect(save).toHaveBeenCalledExactlyOnceWith("one", expect.objectContaining({ title: "Draft title" }));
      expect(root.querySelector('[aria-label="Delete this milestone?"]')).toBeNull();
    } else {
      await act(() => button(sheet, "Delete").click());
      const dialog = root.querySelector('[aria-label="Delete this milestone?"]') as HTMLElement;
      await act(() => { if (first === "cancel") button(dialog, "Cancel").click(); button(dialog, "Delete").click(); button(dialog, "Delete").click(); });
      if (first === "delete") expect(remove).toHaveBeenCalledExactlyOnceWith("one");
      else expect(remove).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
    }
    expect(changed).not.toHaveBeenCalled();
    await act(async () => { settle(new Error("Fixture refused the write")); await gate.catch(() => {}); });
    expect(title.value).toBe("Draft title");
    if (first !== "cancel") expect(root.textContent).toContain("Fixture refused the write");
    expect(button(sheet, "Save").disabled).toBe(false);
  } finally {
    settle(new Error("Fixture released"));
    await gate.catch(() => {});
    await act(() => render(null, root));
    root.remove();
  }
});
