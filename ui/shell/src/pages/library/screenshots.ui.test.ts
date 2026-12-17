// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { Screenshots } from "./Screenshots";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };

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

    const editor = must(buttons[1]);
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

it.each([false, true])("returns lightbox keyboard focus to the exact reordered thumbnail (repeated captions: %s)", async repeated => {
  const root = document.body.appendChild(document.createElement("div"));
  const first = { file: "front.png", url: "https://fixture.invalid/front.png", alt: "Front desk" };
  const selected = { file: "review.png", url: "https://fixture.invalid/review.png", alt: "Review board" };
  const firstGroup = repeated ? [first, { ...first, file: "second-front.png" }] : [first];
  const show = (shots: typeof first[]) => act(() => render(h(Screenshots, { shots }), root));
  const thumbnail = () => root.querySelector<HTMLButtonElement>('[aria-label="Enlarge: Review board"]');
  try {
    await show([...firstGroup, selected]);
    const opener = must(thumbnail());
    opener.focus();
    await act(() => opener.click());
    const close = must(root.querySelector<HTMLButtonElement>('.lightbox [aria-label="Close"]'));
    expect(document.activeElement).toBe(close);
    await show([selected, ...firstGroup]);
    expect(root.querySelector('.lightbox img')?.getAttribute("alt")).toBe(selected.alt);
    await act(() => { close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(root.querySelector(".lightbox")).toBeNull();
    expect(document.activeElement).toBe(thumbnail());
    expect(document.activeElement).toBe(opener);
    expect(root.querySelectorAll(".shot")).toHaveLength(firstGroup.length + 1);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each([false, true])("explains that the current screenshot could not load without closing its lightbox (more images: %s)", async more => {
  const root = document.body.appendChild(document.createElement("div"));
  const first = { file: "first.png", url: "https://fixture.invalid/first.png", alt: "List view" };
  const second = { file: "next.png", url: "https://fixture.invalid/next.png", alt: "Editor view" };
  const message = () => root.querySelector('[role="dialog"] [role="status"]')?.textContent ?? "";
  const image = () => root.querySelector<HTMLImageElement>('[role="dialog"] img');
  const send = (target: EventTarget, key: string) => act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
  try {
    await act(() => render(h(Screenshots, { shots: more ? [first, second] : [first] }), root));
    const opener = must(root.querySelector<HTMLButtonElement>('[aria-label="Enlarge: List view"]'));
    opener.focus();
    await act(() => opener.click());
    const dialog = must(root.querySelector('[role="dialog"]'));
    const close = must(dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]'));
    const broken = image();
    if (!broken) throw new Error("The selected screenshot never opened");
    expect(broken.getAttribute("src")).toBe(first.url);
    expect(message()).toBe("");
    expect(document.activeElement).toBe(close);
    await act(() => { broken.dispatchEvent(new Event("error")); });
    expect(message()).toBe(more
      ? "Couldn’t load this screenshot. You can view another screenshot."
      : "Couldn’t load this screenshot.");
    expect(image()).toBeNull();
    expect(dialog.querySelector("figcaption")?.textContent).toContain(first.alt);
    expect(document.activeElement).toBe(close);

    if (more) {
      expect(dialog.querySelector('[aria-label="Next screenshot"]')).not.toBeNull();
      await send(close, "ArrowRight");
      expect(dialog.getAttribute("aria-label")).toBe("Screenshot 2 of 2");
      expect(image()?.getAttribute("src")).toBe(second.url);
      expect(message()).toBe("");
      await send(close, "ArrowLeft");
      expect(image()?.getAttribute("src")).toBe(first.url);
      expect(image()).not.toBe(broken);
      await act(() => { broken.dispatchEvent(new Event("error")); });
      expect(message()).toBe("");
    } else {
      expect(dialog.querySelector('[aria-label="Next screenshot"]')).toBeNull();
    }

    await send(close, "Escape");
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each([
  ["Meta", { metaKey: true }],
  ["Control", { ctrlKey: true }],
  ["Alt", { altKey: true }],
  ["Shift", { shiftKey: true }],
  ["composition", { isComposing: true }],
  ["legacy composition", {}],
  ["already handled key", {}],
  ["single screenshot", {}],
] satisfies [string, KeyboardEventInit][])("leaves arrows alone for %s in Library screenshots", async (reason, flags) => {
  const root = document.body.appendChild(document.createElement("div"));
  const first = { file: "overview.png", url: "https://fixture.invalid/overview.png", alt: "Overview" };
  const next = { file: "editor.png", url: "https://fixture.invalid/editor.png", alt: "Editor" };
  try {
    const shots = reason === "single screenshot" ? [first] : [first, next];
    await act(() => render(h(Screenshots, { shots }), root));
    const opener = must(root.querySelector<HTMLButtonElement>('[aria-label="Enlarge: Overview"]'));
    opener.focus();
    await act(() => opener.click());
    const close = must(root.querySelector<HTMLButtonElement>('.lightbox [aria-label="Close"]'));
    expect(document.activeElement).toBe(close);
    const arrow = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true, ...flags });
    if (reason === "legacy composition") Object.defineProperty(arrow, "keyCode", { value: 229 });
    if (reason === "already handled key") arrow.preventDefault();
    await act(() => { close.dispatchEvent(arrow); });
    expect(root.querySelector(".lightbox img")?.getAttribute("alt")).toBe(first.alt);
    expect(arrow.defaultPrevented).toBe(reason === "already handled key");
    expect(document.activeElement).toBe(close);
    await act(() => { close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(opener);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
