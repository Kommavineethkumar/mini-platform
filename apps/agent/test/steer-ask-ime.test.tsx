// @vitest-environment happy-dom
// The choice is local UI; callbacks are inert spies, never a real Agent run.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { SteerAsk } from "../src/ui/SteerAsk";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => act(() => render(null, root)));

it.each(["modern", "legacy"] as const)("does not pick or cancel from %s IME keys", async (mode) => {
  const pick = vi.fn(), cancel = vi.fn();
  await act(async () => render(<SteerAsk text="Fictional draft" onPick={pick} onCancel={cancel} />, root));
  const buttons = root.querySelectorAll<HTMLButtonElement>(".ag-steer-ask-pick");
  expect(buttons.length).toBe(2);
  buttons[1]!.focus();
  const key = (name: string, altKey = false, composing = true) => {
    const e = new KeyboardEvent("keydown", { key: name, altKey, bubbles: true, cancelable: true });
    if (composing) Object.defineProperty(e, mode === "modern" ? "isComposing" : "keyCode", { value: mode === "modern" ? true : 229 });
    act(() => { buttons[1]!.dispatchEvent(e); });
    return e;
  };
  expect(key("Enter", true).defaultPrevented).toBe(true);
  expect(pick).not.toHaveBeenCalled();
  expect(key(" ").defaultPrevented).toBe(true);
  key("Escape");
  key("ArrowLeft");
  expect(cancel).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(buttons[1]);
  expect(root.textContent).toContain("Fictional draft");
  key("Enter", true, false);
  expect(pick).toHaveBeenCalledExactlyOnceWith("steer");
  expect(cancel).not.toHaveBeenCalled();
});

it("a deliberate Escape still cancels instead of sending", async () => {
  const pick = vi.fn(), cancel = vi.fn();
  await act(async () => render(<SteerAsk text="Fictional draft" onPick={pick} onCancel={cancel} />, root));
  const b = root.querySelector<HTMLButtonElement>(".ag-steer-ask-pick")!;
  act(() => { b.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(cancel).toHaveBeenCalledOnce();
  expect(pick).not.toHaveBeenCalled();
});
