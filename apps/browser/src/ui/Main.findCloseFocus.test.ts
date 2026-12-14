import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Tab } from "../core/types";

const findIn = vi.hoisted(() => vi.fn(async () => ({ count: 0 })));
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
