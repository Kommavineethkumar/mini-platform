// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { SnippetPicker } from "../src/SnippetPicker";

it.each(["cancel", "save"] as const)("honors %s for the active Terminal snippet draft", async action => {
  const root = document.body.appendChild(document.createElement("div"));
  const onSave = vi.fn(), onPick = vi.fn();
  try {
    await act(() => render(<SnippetPicker snippets={[]} ended={false} draft="fixture text" onSave={onSave} onPick={onPick} onClose={() => {}} />, root));
    const form = root.querySelector("form")!;
    const name = form.querySelector("input.inp") as HTMLInputElement;
    const text = form.querySelector("textarea")!;
    const emitInput = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => emitInput(name, "Earlier name"));
    await act(() => {
      if (action === "cancel") [...form.querySelectorAll("button")].find(button => button.textContent === "Cancel")!.click();
      else { emitInput(name, "Latest name"); emitInput(text, "Latest fixture text"); }
      submit(); submit();
    });
    if (action === "cancel") expect(onSave).not.toHaveBeenCalled();
    else expect(onSave).toHaveBeenCalledExactlyOnceWith([{ id: expect.any(String), name: "Latest name", text: "Latest fixture text", run: false }]);
    expect(onPick).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
