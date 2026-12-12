// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { SnippetPicker } from "../src/SnippetPicker";

it.each([false, true])("uses the current placeholder values once unless Back was clicked (%s)", async (back) => {
  const root = document.body.appendChild(document.createElement("div"));
  const pick = vi.fn();
  try {
    await act(() => render(<SnippetPicker snippets={[{ id: "fixture", name: "Example", text: "Fixture {{first}} and {{second}}", run: false }]}
      ended={false} onPick={pick} onSave={() => {}} onClose={() => {}} />, root));
    const example = root.querySelector<HTMLElement>('[role="option"]');
    if (!example) throw new Error("Missing snippet");
    await act(() => example.click());
    const form = root.querySelector("form");
    const [first, second] = Array.from(form?.querySelectorAll("input") ?? []);
    const backButton = [...(form?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Back");
    if (!form || !first || !second || !backButton) throw new Error("Missing placeholder form controls");
    const type = (field: HTMLInputElement, value: string) => {
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => {
      type(first, "latest one"); type(second, "latest two");
      if (back) backButton.click();
      submit(); submit();
    });
    if (back) expect(pick).not.toHaveBeenCalled();
    else expect(pick).toHaveBeenCalledExactlyOnceWith("Fixture latest one and latest two", false);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
