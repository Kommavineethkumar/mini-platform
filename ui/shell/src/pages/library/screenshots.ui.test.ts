// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { Screenshots } from "./Screenshots";

it("closes a removed screenshot after the listing refreshes without reopening it", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const shots = [
    { file: "first.png", url: "https://fixture.invalid/first.png", alt: "First" },
    { file: "last.png", url: "https://fixture.invalid/last.png", alt: "Last" },
  ];
  const show = (selected: typeof shots) => act(() => render(h(Screenshots, { shots: selected }), root));
  const open = (alt: string) => {
    const seen = root.querySelector<HTMLButtonElement>(`[aria-label="Enlarge: ${alt}"]`);
    if (!seen) throw new Error("Missing fixture screenshot");
    return act(() => seen.click());
  };
  try {
    await show(shots);
    await open("Last");
    expect(root.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Screenshot 2 of 2");
    await show(shots.slice(0, 1));
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect(root.querySelector('[aria-label="Enlarge: First"]')).not.toBeNull();
    await show(shots);
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    await open("First");
    expect(root.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Screenshot 1 of 2");
    await show([...shots].reverse());
    expect(root.querySelector('[role="dialog"] img')?.getAttribute("alt")).toBe("First");
    expect(root.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Screenshot 2 of 2");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps Library thumbnails as named buttons inside the screenshot list", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const shots = [
    { file: "list.png", url: "https://fixture.invalid/list.png", alt: "List view" },
    { file: "editor.png", url: "https://fixture.invalid/editor.png", alt: "Editor view" },
  ];
  try {
    await act(() => render(h(Screenshots, { shots }), root));
    const list = root.querySelector<HTMLElement>(".shots-strip");
    if (!list) throw new Error("Missing screenshot list");
    const buttons = [...list.querySelectorAll("button")];
    expect(buttons.map(button => button.getAttribute("role"))).toEqual([null, null]);
    expect(list.getAttribute("role")).toBe("list");
    expect(list.getAttribute("aria-label")).toBe("App screenshots");
    expect([...list.children].map(item => item.tagName)).toEqual(["LI", "LI"]);
    expect(buttons.map(button => button.parentElement?.parentElement)).toEqual([list, list]);
    expect(buttons.map(button => button.getAttribute("aria-label"))).toEqual(["Enlarge: List view", "Enlarge: Editor view"]);
    expect(buttons.map(button => button.tabIndex)).toEqual([0, 0]);

    const editor = buttons[1]!;
    editor.focus();
    await act(() => editor.click());
    const dialog = root.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute("aria-label")).toBe("Screenshot 2 of 2");
    expect(dialog?.querySelector("img")?.getAttribute("alt")).toBe("Editor view");
    const close = dialog?.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
    if (!close) throw new Error("Missing lightbox Close button");
    expect(document.activeElement).toBe(close);
    await act(() => { close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(editor);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
