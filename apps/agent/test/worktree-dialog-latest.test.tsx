// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { WorktreeDialog } from "../src/ui/WorktreeDialog";
import type { Controller } from "../src/ui/controller";

it.each(["latest", "invalid", "cancel"] as const)("keeps the %s worktree choice when the form has not repainted", async action => {
  const root = document.body.appendChild(document.createElement("div"));
  const make = vi.fn<Controller["newWorktreeThread"]>().mockResolvedValue("fixture-thread");
  const close = vi.fn();
  const c = {
    newWorktreeThread: make,
    gitBranches: vi.fn<Controller["gitBranches"]>().mockResolvedValue({ branches: [], current: "main" }),
  };
  try {
    await act(() => render(<WorktreeDialog c={c} onClose={close} />, root));
    const form = root.querySelector("form");
    if (!form) throw new Error("the worktree dialog rendered no form");
    const [title, branch, base] = form.querySelectorAll("input");
    if (!title || !branch || !base) throw new Error("the worktree dialog needs title, branch and base fields");
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    const button = (label: string) => {
      const found = [...root.querySelectorAll("button")].find(b => b.textContent === label);
      if (!found) throw new Error(`no "${label}" button in the worktree dialog`);
      return found;
    };
    const type = (field: HTMLInputElement, value: string) => {
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(() => type(title, "Old title"));
    await act(async () => {
      type(title, "Current title");
      type(branch, action === "invalid" ? "letters with spaces" : "mini/current");
      type(base, "review~1");
      if (action === "cancel") button("Cancel").click();
      else if (action === "latest") button("Make thread").click();
      submit();
    });
    if (action === "latest") {
      expect(make).toHaveBeenCalledExactlyOnceWith({ title: "Current title", branch: "mini/current", base: "review~1" });
      expect(close).toHaveBeenCalledTimes(1);
    } else {
      expect(make).not.toHaveBeenCalled();
      if (action === "cancel") expect(close).toHaveBeenCalledTimes(1);
      else {
        expect(close).not.toHaveBeenCalled();
        expect(root.querySelector('[role="alert"]')?.textContent).toContain("Use letters");
      }
    }
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
