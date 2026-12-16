// @vitest-environment happy-dom
// BLD-06: the Visual studio's generated code: the files the canvas writes, shown beside it and following each change.
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { App, type Host } from "../src/ui/App";
import { VisualStudio } from "../src/ui/VisualStudio";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { applyVisual, block, generatedFiles, visualOf } from "../src/core/visual";
import type { Draft } from "../src/core/types";

it("lists the files the canvas writes for an app, a skill and a bot, exactly as applyVisual writes them", () => {
  const d = draftOf("live");
  const v = visualOf(d);
  const app = generatedFiles(d, v);
  expect(app.map((f) => f.name)).toEqual(["src/main.tsx", "src/worker.ts"]);
  expect(app[0]?.text).toBe(applyVisual(d, v).files.view);
  expect(generatedFiles(d, { ...v, intent: "skill" }).map((f) => f.name)).toEqual(["skills/SKILL.md"]);
  expect(generatedFiles(d, { ...v, intent: "bot" }).map((f) => f.name)).toEqual(["bot.json", "skills/SKILL.md"]);
});

it("puts the blocks in canvas order into the generated view", () => {
  const d = draftOf("live");
  const a = { ...block("Card"), text: "First card" }, b = { ...block("Button"), text: "Then a button" };
  const view = generatedFiles(d, { ...visualOf(d), blocks: [a, b] })[0]?.text ?? "";
  expect(view.indexOf("First card")).toBeLessThan(view.indexOf("Then a button"));
  const swapped = generatedFiles(d, { ...visualOf(d), blocks: [b, a] })[0]?.text ?? "";
  expect(swapped.indexOf("Then a button")).toBeLessThan(swapped.indexOf("First card"));
});

it("shows the code beside the canvas, follows a reorder, and opens Code to edit it", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const onPreview = vi.fn(), onEditCode = vi.fn();
  const start = draftOf("live");
  const first = { ...block("Card"), text: "Alpha" }, second = { ...block("Button"), text: "Beta" };
  const initial = applyVisual(start, { ...visualOf(start), blocks: [first, second] });
  function Host() {
    const [d, setD] = useState<Draft>(initial);
    return <VisualStudio draft={d} set={setD} store={new Store(null)} onPreview={onPreview} onEditCode={onEditCode} />;
  }
  try {
    await act(async () => { render(<Host />, root); });
    expect(root.querySelector('[aria-label="Generated code"]')).toBeNull();
    const press = (word: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === word)?.click();
    await act(async () => { press("Code"); });
    const pre = () => root.querySelector<HTMLTextAreaElement>('[aria-label="Generated code"] textarea')?.value ?? "";
    expect(pre().indexOf("Alpha")).toBeLessThan(pre().indexOf("Beta"));
    // Move the second block up with its keyboard shortcut; the code follows.
    const beta = root.querySelector('[aria-label="Button: Beta"]');
    await act(async () => { beta?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true })); });
    expect(pre().indexOf("Beta")).toBeLessThan(pre().indexOf("Alpha"));
    // The worker is the other file.
    const worker = [...root.querySelectorAll<HTMLElement>('[aria-label="File"] button')].find((b) => b.textContent === "src/worker.ts");
    await act(async () => { worker?.click(); });
    expect(pre()).toContain("studio.widget.v1");
    await act(async () => { press("Edit as code"); });
    expect(onEditCode).toHaveBeenCalledTimes(1);
    expect(onPreview).not.toHaveBeenCalled();
  } finally { act(() => render(null, root)); root.remove(); }
});

it("previews the current visual draft without opening Code, converting it or losing the editor", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const store = new Store(null);
  const ask = vi.fn(), loadWorkshop = vi.fn(), save = vi.spyOn(store, "save");
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light",
    onTheme: () => {}, setTitle: () => {}, ask, loadWorkshop };
  const button = (word: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === word)!;
  const preview = "Live interactive preview";
  const click = (word: string) => act(async () => { button(word).focus(); button(word).click(); });
  const frame = () => root.querySelector<HTMLIFrameElement>('[role="dialog"] iframe');
  try {
    await act(async () => render(<App initial={draftOf("focus")} host={host} />, root));
    await click("Visual");
    const editor = root.querySelector(".visual-studio");
    await click(preview);
    expect(root.querySelector(".bd-title")?.textContent).toBe("Visual");
    await vi.waitFor(() => expect(frame()?.getAttribute("sandbox")).toBe("allow-scripts"));
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain("Sample layout only");
    expect(frame()?.srcdoc).toContain("Make something useful");
    expect(root.querySelector("textarea.code")).toBeNull();
    await click("Back to editing");
    expect(document.activeElement).toBe(button(preview));
    expect(button("Undo").disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();

    await act(async () => root.querySelector<HTMLElement>('[aria-label="Hero: Make something useful"]')!.click());
    const content = root.querySelector<HTMLTextAreaElement>(".studio-inspector textarea")!;
    await act(async () => {
      content.value = "Pilot review on Friday";
      content.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(preview);
    expect(frame()?.srcdoc).toContain("Pilot review on Friday");
    expect(frame()?.srcdoc).not.toContain("Make something useful");
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(frame()).toBeNull();
    expect(document.activeElement).toBe(button(preview));
    expect(root.querySelector(".visual-studio")).toBe(editor);
    expect(root.querySelector(".studio-inspector textarea")).toBe(content);
    expect(content.value).toBe("Pilot review on Friday");
    expect(ask).not.toHaveBeenCalled();
    expect(loadWorkshop).not.toHaveBeenCalled();
  } finally { render(null, root); root.remove(); }
});

it("keeps boundaries and editor keys out of layout history, and moves the focused block one step at a time", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const kv = { get: vi.fn(async () => null), set: vi.fn(async () => {}) };
  const host: Host = { store: new Store(kv), fs: null, fsState: Promise.resolve("standalone"),
    theme: () => "light", onTheme: () => {}, setTitle: () => {} };
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name)!;
  const blocks = () => [...root.querySelectorAll<HTMLElement>(".canvas-block")];
  const key = async (el: HTMLElement, key: string, extra?: KeyboardEventInit) => {
    const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, altKey: true, key, ...extra });
    await act(async () => { el.focus(); el.dispatchEvent(e); });
    return e.defaultPrevented;
  };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(async () => render(<App initial={draftOf("focus")} host={host} />, root));
    await act(async () => button("Visual").click());
    const [hero, card, last] = blocks();
    await key(hero, "ArrowUp");
    await key(last, "ArrowDown");
    await key(hero, "Enter", { altKey: false });
    await act(async () => hero.querySelector<HTMLButtonElement>('[aria-label="Move block up"]')!.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(450); });
    expect(kv.set).not.toHaveBeenCalled();
    expect(button("Undo").disabled).toBe(true);

    const editor = hero.querySelector<HTMLElement>('[role="textbox"]')!;
    expect(await key(editor, "ArrowDown")).toBe(false);
    expect(document.activeElement).toBe(editor);
    expect(await key(hero, "ArrowDown", { isComposing: true })).toBe(false);
    expect(blocks().map(b => b.getAttribute("aria-label"))).toEqual(["Hero: Make something useful", "Card: Card", "Button: Button"]);
    expect(button("Undo").disabled).toBe(true);

    expect(await key(hero, "ArrowDown")).toBe(true);
    expect(blocks()[0]).toBe(card);
    expect(blocks()[1]).toBe(hero);
    expect(blocks()[2]).toBe(last);
    expect(document.activeElement).toBe(hero);
    await act(async () => button("Undo").click());
    expect(blocks()[0]?.getAttribute("aria-label")).toBe("Hero: Make something useful");
    expect(button("Undo").disabled).toBe(true);
    await key(blocks()[0]!, "ArrowUp");
    expect(button("Redo").disabled).toBe(false);
  } finally {
    act(() => render(null, root));
    vi.useRealTimers();
    root.remove();
  }
});

it("keeps the canvas editable with left live preview, and retires it on width or exact project changes", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const store = new Store(null), save = vi.spyOn(store, "save").mockResolvedValue(undefined), ask = vi.fn();
  const start = draftOf("focus");
  const initial = applyVisual({ ...start, projectId: "project:one" }, { ...visualOf(start), blocks: [
    { ...block("Hero"), text: "Original title" },
  ] });
  let finish!: (draft: Draft) => void;
  vi.spyOn(store, "create").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light",
    onTheme: () => {}, setTitle: () => {}, ask };
  const media = new EventTarget() as EventTarget & { matches: boolean };
  media.matches = true;
  vi.stubGlobal("matchMedia", vi.fn(() => media));
  const button = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text)!;
  const click = (text: string) => act(async () => { const b = button(text); b.focus(); b.click(); });
  const frame = () => root.querySelector<HTMLIFrameElement>('[aria-label="Editing preview"] iframe');
  const canvas = () => root.querySelector<HTMLElement>('[aria-label="Canvas, scrolls sideways"]')!;
  const leftTab = (label: string) => [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Left rail"] button')]
    .find(b => b.textContent?.trim() === label);
  const switched = async (label: string) => act(async () => {
    const tab = leftTab(label)!;
    tab.focus();
    tab.click();
  });
  const setWide = (wide: boolean) => act(async () => {
    media.matches = wide;
    media.dispatchEvent(new Event("change"));
  });
  try {
    await act(async () => render(<App initial={initial} host={host} />, root));
    await click("Visual");
    await switched("Live view");
    expect(button("Go to canvas")).toBeDefined();
    await click("Go to canvas");
    expect(document.activeElement).toBe(canvas());
    expect(save).not.toHaveBeenCalled();
    await switched("Blocks");
    await click("1. Hero · Original title");
    const center = canvas();
    const contentEditable = center.querySelector<HTMLElement>('[aria-label="Edit Hero text"]')!;
    const idea = root.querySelector<HTMLInputElement>(".studio-helper input")!;
    await act(async () => {
      idea.value = "A separate idea";
      idea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const centerTitle = root.querySelector(".canvas-toolbar b")?.textContent;
    expect(leftTab("Blocks")?.getAttribute("aria-selected")).toBe("true");
    expect(frame()).toBeNull();
    await switched("Live view");
    await vi.waitFor(() => expect(frame()?.srcdoc).toContain("Original title"));
    expect(frame()?.closest(".studio-left")).not.toBeNull();
    expect(canvas()).toBe(center);
    expect(canvas().hidden).toBe(false);
    expect(root.querySelector(".canvas-toolbar b")?.textContent).toBe(centerTitle);
    expect(button("Pan")).toBeDefined();
    expect(button("Live interactive preview")).toBeUndefined();
    const keptFrame = frame();
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect(keptFrame?.getAttribute("sandbox")).toBe("allow-scripts");
    await click("Edit selected block");
    expect(document.activeElement).toBe(contentEditable);
    await act(async () => contentEditable.blur());
    expect(frame()).toBe(keptFrame);
    expect(idea.value).toBe("A separate idea");
    expect(save).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
    expect(button("Undo").disabled).toBe(true);
    const content = root.querySelector<HTMLTextAreaElement>(".studio-inspector textarea")!;
    await act(async () => {
      content.focus();
      content.value = "Updated title";
      content.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => expect(frame()?.srcdoc).toContain("Updated title"));
    expect(frame()).toBe(keptFrame);
    expect(document.activeElement).toBe(content);
    await act(async () => {
      contentEditable.focus();
      contentEditable.textContent = "Edited from the canvas";
      contentEditable.blur();
    });
    await vi.waitFor(() => expect(frame()?.srcdoc).toContain("Edited from the canvas"));
    expect(frame()).toBe(keptFrame);
    expect(center.querySelector('[aria-label="Edit Hero text"]')).toBe(contentEditable);
    expect(content.value).toBe("Edited from the canvas");
    expect(idea.value).toBe("A separate idea");
    expect(ask).not.toHaveBeenCalled();
    content.focus();

    await setWide(false);
    expect(frame()).toBeNull();
    expect(leftTab("Live view")).toBeUndefined();
    expect(button("Live interactive preview")).toBeDefined();
    expect(document.activeElement).toBe(content); // the editor still owns focus
    await setWide(true);
    expect(frame()).toBeNull();
    await switched("Live view");
    await vi.waitFor(() => expect(frame()?.srcdoc).toContain("Edited from the canvas"));
    expect(document.activeElement).toBe(leftTab("Live view"));
    await setWide(false);
    expect(frame()).toBeNull();
    expect(document.activeElement).toBe(button("Live interactive preview"));
    await setWide(true);
    expect(frame()).toBeNull();
    await switched("Live view");
    await vi.waitFor(() => expect(frame()?.srcdoc).toContain("Edited from the canvas"));
    frame()?.focus();
    await setWide(false);
    expect(document.activeElement).toBe(button("Live interactive preview"));
    await setWide(true);
    await switched("Live view");
    await vi.waitFor(() => expect(frame()?.srcdoc).toContain("Edited from the canvas"));
    await click("Suggest layout");
    const review = root.querySelector('[role="dialog"][aria-label="Review suggested layout"]')!;
    expect(frame()).toBeNull();
    await click("Preview suggestion");
    await vi.waitFor(() => expect(review.querySelector("iframe")?.srcdoc).toContain("A separate idea"));
    expect(root.querySelectorAll("iframe")).toHaveLength(1);
    await click("Back to editing");
    await vi.waitFor(() => expect(frame()?.srcdoc).toContain("Edited from the canvas"));
    await click("New project");
    expect(frame()).toBeNull();
    await vi.waitFor(() => expect(typeof finish).toBe("function"));
    const next = { ...applyVisual(start, visualOf(start)), name: initial.name, projectId: "project:two" };
    await act(async () => finish(next));
    expect(frame()).toBeNull();
    expect(leftTab("Blocks")?.getAttribute("aria-selected")).toBe("true");
    expect(root.querySelector<HTMLInputElement>(".studio-projects input")?.value).toBe(initial.name);
    expect(ask).not.toHaveBeenCalled();
  } finally { act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); }
});

it("shows review details only for the exact applied Visual preview and retires stale ones", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const make = (name: string, projectId: string, version: string, label: string) => {
    const start = { ...draftOf("focus"), name, projectId, version };
    return applyVisual(start, { ...visualOf(start), blocks: [{ ...block("Button"), text: label }] });
  };
  const first = make("Studio check-in", "project:first", "2.4.1", "Check in");
  const second = make("Morning board", "project:second", "3.0.0", "Open board");
  const store = new Store(null), save = vi.spyOn(store, "save").mockResolvedValue(undefined);
  const ask = vi.fn(), loadWorkshop = vi.fn();
  let finish!: (draft: Draft) => void;
  vi.spyOn(store, "create").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light",
    onTheme: () => {}, setTitle: () => {}, ask, loadWorkshop };
  const dialog = () => root.querySelector('[role="dialog"][aria-label="Preview draft"]');
  const details = () => dialog()?.querySelector<HTMLDetailsElement>(".draft-preview-review");
  const button = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text)!;
  const click = (text: string) => act(async () => { const b = button(text); b.focus(); b.click(); });
  const openPreview = () => click("Live interactive preview");
  try {
    await act(async () => render(<App initial={first} host={host} />, root));
    await click("Visual");
    await click("1. Button · Check in");
    await openPreview();
    expect(details()?.open).toBe(false);
    expect(details()?.querySelector("summary")?.textContent).toBe("Draft review details");
    expect(details()?.textContent).toContain("Studio check-in");
    expect(details()?.textContent).toContain("Version 2.4.1");
    expect(details()?.textContent).toContain("Selected block: Button · Check in");
    expect(details()?.textContent).toContain("Not a Workshop submission.");
    await click("Back to editing");
    expect(document.activeElement).toBe(button("Live interactive preview"));
    expect(button("Undo").disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
    expect(loadWorkshop).not.toHaveBeenCalled();

    await openPreview();
    // A revision that arrives while the preview is open cannot inherit the old selected context.
    const content = root.querySelector<HTMLTextAreaElement>(".studio-inspector textarea")!;
    await act(async () => {
      content.value = "Updated check-in";
      content.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(dialog()).toBeNull();
    await openPreview();
    expect(details()?.textContent).toContain("Selected block: Button · Updated check-in");
    expect(details()?.textContent).not.toContain("Button · Check in");

    await click("New project");
    expect(dialog()).toBeNull(); // hide the exact old preview at the start, not the completion of the load
    expect(button("Live interactive preview").getAttribute("aria-disabled")).toBe("true");
    await openPreview();
    expect(dialog()).toBeNull();
    await vi.waitFor(() => expect(typeof finish).toBe("function"));
    await act(async () => finish(second));
    expect(dialog()).toBeNull();
    await openPreview();
    expect(details()?.textContent).toContain("Morning board");
    expect(details()?.textContent).toContain("Version 3.0.0");
    expect(details()?.textContent).not.toContain("Selected block:");
    await click("Back to editing");

    // A manual view can still be previewed by the existing path, but is not labeled an exact generated draft review.
    const custom = { ...second, files: { ...second.files, view: "// Hand-edited\n" + second.files.view } };
    await act(async () => render(<App key="custom" initial={custom} host={host} />, root));
    await click("Visual");
    await openPreview();
    expect(dialog()).not.toBeNull();
    expect(details()).toBeNull();
    expect(ask).not.toHaveBeenCalled();
    expect(loadWorkshop).not.toHaveBeenCalled();
  } finally { render(null, root); root.remove(); }
});
