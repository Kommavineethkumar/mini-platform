import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Tab } from "../core/types";

const findIn = vi.hoisted(() => vi.fn(async () => ({ count: 0 })));
const toShell = vi.hoisted(() => vi.fn());
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: toShell }));
vi.mock("../pages", async (orig) => ({
  ...(await orig<typeof import("../pages")>()),
  startPageEffects: () => [], findIn,
}));

vi.mock("../state", async (orig) => ({
  ...(await orig<typeof import("../state")>()),
  refreshTabs: async () => {},
}));

import { Main } from "./Main";
import { ready as init } from "../mini";
import { pages } from "../pages";
import { tabs } from "../state";

const source: Tab = {
  id: "search-tab", url: "https://find-close.fixture.invalid/article", title: "Offline Find fixture",
  pinned: false, private: false, agent: false, lastActive: 1,
};
const wvId = "synthetic-offscreen";
let root: HTMLDivElement;
let surface: HTMLDivElement;
let pageInput: HTMLTextAreaElement;
const field = () => root.querySelector<HTMLInputElement>('input[aria-label="Find in page"]');

beforeEach(async () => {
  await init();
  root = document.createElement("div");
  document.body.append(root);
  surface = document.createElement("div");
  surface.className = "eng-surface";
  surface.dataset.wv = wvId;
  pageInput = document.createElement("textarea");
  pageInput.className = "eng-ime";
  surface.append(pageInput);
  document.body.append(surface);
  findIn.mockClear();
  tabs.value = { ...tabs.peek(), tabs: [source], activeId: source.id };
  pages.value = { [source.id]: { wvId, loading: false, loadStart: 1, loadCompletion: 1 } };
  await act(() => { render(h(Main, {}), root); });
});
afterEach(() => {
  act(() => { render(null, root); });
  surface.remove();
  root.remove();
  pages.value = {};
});

it.each(["toolbar button", "previous page"] as const)("a late page attachment preserves the current keyboard focus owner (%s)", async where => {
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="More"]');
  if (!button) throw new Error("Missing Browser toolbar control");
  const newer = document.body.appendChild(document.createElement("div"));
  newer.className = "eng-surface";
  newer.dataset.wv = "new-synthetic-surface";
  const newInput = newer.appendChild(document.createElement("textarea"));
  newInput.className = "eng-ime";
  const oldFocus = where === "toolbar button" ? button : pageInput;
  try {
    oldFocus.focus();
    expect(document.activeElement === oldFocus).toBe(true);
    await act(() => { pages.value = { [source.id]: { wvId: newer.dataset.wv, loading: false, loadStart: 2, loadCompletion: 2 } }; });
    expect(document.activeElement === (where === "toolbar button" ? button : newInput)).toBe(true);
  } finally { newer.remove(); }
});

it.each(["Next match", "Previous match"] as const)("keeps the focused %s button when its Browser Find result arrives", async (label) => {
  await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, cancelable: true })); });
  const input = field();
  const button = root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!input || !button) throw new Error("Missing the rendered Find input or match button");
  findIn.mockResolvedValueOnce({ count: 3 });
  await act(async () => {
    input.value = "fixture";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  expect(root.querySelector(".find-count")?.textContent).toBe("1 of 3");
  expect(button.disabled).toBe(false);
  expect(findIn).toHaveBeenCalledExactlyOnceWith(source.id, "fixture", false);

  let finish!: (value: { count: number }) => void;
  const pending = new Promise<{ count: number }>(resolve => { finish = resolve; });
  findIn.mockReturnValueOnce(pending);
  try {
    button.focus();
    await act(() => button.click());
    expect(findIn).toHaveBeenCalledTimes(2);
    expect(findIn).toHaveBeenLastCalledWith(source.id, "fixture", label === "Previous match");
    expect(document.activeElement).toBe(button);
  } finally {
    await act(async () => { finish({ count: 3 }); await pending; });
  }
  expect(root.querySelector(".find-count")?.textContent).toBe(label === "Previous match" ? "3 of 3" : "2 of 3");
  expect(document.activeElement).toBe(button);
  expect(input.value).toBe("fixture");
  expect(findIn).toHaveBeenCalledTimes(2);
});

it.each(["ordinary close", "newer toolbar focus", "same-tab replacement"] as const)("restores focus only to the reviewed Find surface (%s)", async (mode) => {
  await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, cancelable: true })); });
  const input = field();
  const more = root.querySelector<HTMLButtonElement>('button[aria-label="More"]');
  if (!input || !more) throw new Error("Missing the rendered Find or toolbar");
  input.focus();
  expect(document.activeElement === input).toBe(true);
  await act(() => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    if (mode === "newer toolbar focus") more.focus();
    if (mode === "same-tab replacement") {
      pages.value = { [source.id]: { wvId, loading: false, loadStart: 2, loadCompletion: 2 } };
    }
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(field()).toBeNull();
  expect(findIn).toHaveBeenCalledExactlyOnceWith(source.id, "");
  const expected = mode === "ordinary close" ? pageInput : mode === "newer toolbar focus" ? more : document.body;
  expect(document.activeElement === expected).toBe(true);
});

it.each(["Escape", "Close find"] as const)("asks the desktop to give a page of the built-in engine the keyboard when Find closes (%s)", async (how) => {
  surface.remove(); // that page is not in this document
  await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, cancelable: true })); });
  const input = field(), close = root.querySelector<HTMLButtonElement>('button[aria-label="Close find"]');
  if (!input || !close) throw new Error("Missing the rendered Find");
  input.focus();
  toShell.mockClear();
  await act(() => { if (how === "Escape") input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); else { close.focus(); close.click(); } });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(field()).toBeNull();
  expect(toShell).toHaveBeenCalledWith({ type: "toolbar.page", op: "focus" });
});

it("waits for Find composition and ignores a held Enter before running one fresh search", async () => {
  // Keep the loaded document fixed: first page attachment changes document identity, which correctly closes Find.
  await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, cancelable: true })); });
  const input = field();
  if (!input) throw new Error("Missing the rendered Find input");
  const count = () => root.querySelector(".find-count")?.textContent;
  findIn.mockResolvedValueOnce({ count: 2 });
  const key = async (init: KeyboardEventInit, keyCode?: number) => {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    if (keyCode !== undefined) Object.defineProperty(event, "keyCode", { value: keyCode });
    await act(() => { input.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  await act(() => {
    input.value = "composing";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.value = "確認";
    input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
  });
  expect(await key({ key: "Enter", isComposing: true })).toBe(false);
  expect(await key({ key: "Escape" }, 229)).toBe(false);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 220)); });
  expect(findIn).not.toHaveBeenCalled();
  expect(field()).toBe(input);
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe("確認");
  expect(count()).toBe("");

  await act(() => { input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "確認" })); });
  expect(await key({ key: "Enter", repeat: true })).toBe(true);
  expect(findIn).not.toHaveBeenCalled();
  expect(await key({ key: "Enter" })).toBe(true);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 220)); });
  expect(findIn).toHaveBeenCalledExactlyOnceWith(source.id, "確認", false);
  expect(count()).toBe("1 of 2");
});

it("F3 and Ctrl+G step through the matches, and find the last words again once the bar is closed", async () => {
  const press = (key: string, init: KeyboardEventInit = {}) => act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true, ...init })); });
  await press("f", { ctrlKey: true });
  findIn.mockResolvedValue({ count: 3 });
  try {
    await act(async () => {
      const input = field();
      if (!input) throw new Error("Missing the rendered Find");
      input.value = "ferry";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    const count = () => root.querySelector(".find-count")?.textContent;
    await press("F3");
    expect(count()).toBe("2 of 3");
    await press("g", { ctrlKey: true });
    expect(count()).toBe("3 of 3");
    await press("G", { ctrlKey: true, shiftKey: true });
    expect(count()).toBe("2 of 3");
    expect(findIn).toHaveBeenLastCalledWith(source.id, "ferry", true);
    await act(() => root.querySelector<HTMLButtonElement>('button[aria-label="Close find"]')?.click());
    expect(field()).toBeNull();
    await press("F3");
    expect(field()?.value).toBe("ferry");
    await vi.waitFor(() => expect(count()).toBe("1 of 3"));
  } finally { findIn.mockReset().mockResolvedValue({ count: 0 }); }
});
