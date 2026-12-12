// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { CustomsBring } from "../src/ui/CustomsBring";
import type { Controller } from "../src/ui/controller";
import type { CustomsBring as BringDraft } from "../src/ui/uiState";

it("does not send or edit a replacement room note from controls showing the old note", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const original: BringDraft = { runId: "first", stepId: "first-step", state: "editing", text: "First room draft" };
  const replacement: BringDraft = { runId: "second", stepId: "second-step", state: "editing", text: "Replacement room draft" };
  const c = {
    state: { customsBring: original },
    bringNote: vi.fn(async () => undefined),
    editBring: vi.fn(),
    closeBring: vi.fn(),
  };
  const draw = () => act(() => { render(<CustomsBring c={c as unknown as Controller} />, root); });
  const press = () => {
    const button = root.querySelector("button");
    if (!button) throw new Error("Missing transfer button");
    button.click();
  };
  try {
    await draw();
    c.state.customsBring = replacement;
    await act(() => {
      const input = root.querySelector("textarea");
      if (!input) throw new Error("Missing transfer input");
      input.value = "Old input";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      press();
    });
    expect(c.bringNote).not.toHaveBeenCalled();
    expect(c.editBring).not.toHaveBeenCalled();
    await draw();
    await act(() => press());
    expect(c.bringNote).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => { render(null, root); });
    root.remove();
  }
});
