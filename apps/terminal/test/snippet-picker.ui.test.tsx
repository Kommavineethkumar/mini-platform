// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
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

describe("one new-snippet control", () => {
  const buttons = (root: Element, label: string) => [...root.querySelectorAll("button")].filter((b) => b.textContent?.trim() === label);
  const fillAndSave = async (root: Element, name: string, text: string) => {
    const form = root.querySelector("form");
    const nameField = form?.querySelector<HTMLInputElement>('input[placeholder="Run the tests"]');
    const textField = form?.querySelector("textarea");
    if (!form || !nameField || !textField) throw new Error("Missing snippet form");
    await act(() => {
      nameField.value = name; nameField.dispatchEvent(new Event("input", { bubbles: true }));
      textField.value = text; textField.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  };

  it("with no snippets the list has one primary New snippet and the bar has no New", async () => {
    const root = document.body.appendChild(document.createElement("div"));
    const onSave = vi.fn();
    try {
      await act(() => render(<SnippetPicker snippets={[]} ended={false} onPick={() => {}} onSave={onSave} onClose={() => {}} />, root));
      expect(buttons(root, "New")).toHaveLength(0);
      const make = buttons(root, "New snippet");
      expect(make).toHaveLength(1);
      expect(make[0]?.className).toContain("primary");
      expect(root.textContent).toContain("No snippets yet. Save commands you run often.");
      await act(() => make[0]?.click());
      await fillAndSave(root, "Tests", "npm test");
      expect(onSave).toHaveBeenCalledExactlyOnceWith([{ id: expect.any(String), name: "Tests", text: "npm test", run: false }]);
    } finally {
      await act(() => render(null, root));
      root.remove();
    }
  });

  it("with snippets the bar shows New", async () => {
    const root = document.body.appendChild(document.createElement("div"));
    const onSave = vi.fn();
    const first = { id: "first", name: "First fixture", text: "first fixture text", run: false };
    try {
      await act(() => render(<SnippetPicker snippets={[first]} ended={false} onPick={() => {}} onSave={onSave} onClose={() => {}} />, root));
      expect(buttons(root, "New snippet")).toHaveLength(0);
      const bar = buttons(root, "New");
      expect(bar).toHaveLength(1);
      await act(() => bar[0]?.click());
      await fillAndSave(root, "Second", "echo two");
      expect(onSave).toHaveBeenCalledExactlyOnceWith([first, { id: expect.any(String), name: "Second", text: "echo two", run: false }]);
    } finally {
      await act(() => render(null, root));
      root.remove();
    }
  });

  it("an ended session with no snippets offers no New snippet", async () => {
    const root = document.body.appendChild(document.createElement("div"));
    try {
      await act(() => render(<SnippetPicker snippets={[]} ended onPick={() => {}} onSave={() => {}} onClose={() => {}} />, root));
      expect(buttons(root, "New snippet")).toHaveLength(0);
      expect(buttons(root, "New")).toHaveLength(0);
    } finally {
      await act(() => render(null, root));
      root.remove();
    }
  });
});
