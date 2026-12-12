// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { SnippetPicker } from "../src/SnippetPicker";

it("selects only the current snippet and ignores composing or held Enter", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const pick = vi.fn(), close = vi.fn();
  try {
    await act(() => render(<SnippetPicker snippets={[
      { id: "old", name: "Archived", text: "archived fixture text", run: false },
      { id: "first", name: "Work one", text: "first fixture text", run: false },
      { id: "second", name: "Work two", text: "second fixture text", run: false },
    ]} ended={false} onPick={pick} onSave={() => {}} onClose={close} />, root));
    const search = root.querySelector<HTMLInputElement>('[aria-label="Search snippets"]');
    const old = root.querySelector<HTMLElement>('[role="option"]');
    if (!search || !old) throw new Error("Missing snippet picker");
    const key = (key: string, options: KeyboardEventInit = {}) =>
      search.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }));
    await act(() => {
      search.value = "Work";
      search.dispatchEvent(new Event("input", { bubbles: true }));
      old.click();
      key("Enter", { isComposing: true });
      key("Escape", { isComposing: true });
      key("Enter", { repeat: true });
    });
    expect(pick).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    const second = root.querySelectorAll<HTMLElement>('[role="option"]')[1];
    if (!second) throw new Error("Missing second matching snippet");
    await act(() => { key("ArrowDown"); key("Enter"); key("Enter"); second.click(); });
    expect(pick).toHaveBeenCalledExactlyOnceWith("second fixture text", false);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("uses the new query and arrow selection even before the list repaints", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const pick = vi.fn();
  try {
    await act(() => render(<SnippetPicker snippets={[
      { id: "old", name: "Archived", text: "archived fixture text", run: false },
      { id: "first", name: "Work one", text: "first fixture text", run: false },
      { id: "second", name: "Work two", text: "second fixture text", run: false },
    ]} ended={false} onPick={pick} onSave={() => {}} onClose={() => {}} />, root));
    const search = root.querySelector<HTMLInputElement>('[aria-label="Search snippets"]');
    if (!search) throw new Error("Missing snippet search");
    const key = (key: string) =>
      search.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await act(() => {
      search.value = "Work";
      search.dispatchEvent(new Event("input", { bubbles: true }));
      key("ArrowDown");
      key("Enter");
      key("Enter");
    });
    expect(pick).toHaveBeenCalledExactlyOnceWith("second fixture text", false);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("does not insert a snippet from an unfinished search composition", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const pick = vi.fn();
  try {
    await act(() => render(<SnippetPicker snippets={[
      { id: "draft", name: "仮", text: "unfinished fixture", run: false },
      { id: "final", name: "確定", text: "finished fixture", run: false },
    ]} ended={false} onPick={pick} onSave={() => {}} onClose={() => {}} />, root));
    const search = root.querySelector<HTMLInputElement>('[aria-label="Search snippets"]');
    if (!search) throw new Error("Missing snippet search");
    const enter = () => search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await act(() => {
      search.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      search.value = "仮";
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const option = root.querySelector<HTMLElement>('[role="option"]');
    if (!option?.textContent?.includes("unfinished fixture")) throw new Error("Missing uncommitted result");
    await act(() => { option.click(); enter(); });
    expect(pick).not.toHaveBeenCalled();
    await act(() => {
      search.value = "確定";
      search.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "確定" }));
      enter();
    });
    expect(pick).toHaveBeenCalledExactlyOnceWith("finished fixture", false);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
