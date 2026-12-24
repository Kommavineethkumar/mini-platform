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
    // The first field has the keyboard, and the preview names the parts still to fill in.
    expect(document.activeElement).toBe(first);
    expect([...form.querySelectorAll(".pastepre .slot")].map((e) => e.textContent)).toEqual(["first", "second"]);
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

it.each([false, true])("does not insert or run a snippet with unfinished placeholder text (%s)", async (run) => {
  const root = document.body.appendChild(document.createElement("div"));
  const pick = vi.fn();
  try {
    await act(() => render(<SnippetPicker snippets={[{ id: "fixture", name: "Example", text: "Fixture {{name}}", run }]}
      ended={false} onPick={pick} onSave={() => {}} onClose={() => {}} />, root));
    await act(() => root.querySelector<HTMLElement>('[role="option"]')?.click());
    const form = root.querySelector("form"), field = form?.querySelector("input");
    if (!form || !field) throw new Error("Missing placeholder form");
    const send = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => {
      field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      field.value = "途";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      send();
    });
    expect(pick).not.toHaveBeenCalled();
    await act(() => {
      field.value = "東京";
      field.dispatchEvent(new Event("compositionend", { bubbles: true }));
      send(); send();
    });
    expect(pick).toHaveBeenCalledExactlyOnceWith("Fixture 東京", run);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
