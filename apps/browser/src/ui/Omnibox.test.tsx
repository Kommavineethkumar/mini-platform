import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { computed, signal } from "@preact/signals";
import type { Tab } from "../core/types";
import { PASTE_MAX } from "../core/omnibox";
import { parseInput } from "../core/url";
import { formatShortcut } from "@mini/kit";

// Only the address bar is real; state, tab actions and the site tile are stubs.
const tabs = signal<unknown>({ tabs: [], groups: [] });
const history = signal<unknown>([]);
const bookmarks = signal<unknown>({ items: [], folders: [] });
const settings = signal<{ searchEngine: string; customSearch?: { name: string; template: string } | null }>({ searchEngine: "web" });
// Same rule as state.ts searchChoice: the person's own engine wins over the built-in one.
const searchChoice = computed(() => settings.value.customSearch ?? settings.value.searchEngine);
vi.mock("../state", () => ({ tabs, history, bookmarks, settings, searchChoice }));
vi.mock("../tabActions", () => ({ useOcclusion: vi.fn() }));
vi.mock("./common", async () => {
  const { Popover } = await import("@mini/kit");
  const { h } = await import("preact");
  // The real kit Popover: where focus goes when the menu opens and closes is the point of the Paste and go tests.
  return { SiteTile: () => null, Popup: (p: { onClose: () => void; children: unknown; x: number; y: number; width?: number; label: string }) => h(Popover, { x: p.x, y: p.y, width: p.width, onClose: p.onClose, label: p.label }, p.children as never) };
});
const suggestCalls: string[] = [];
vi.mock("../core/suggest", async (orig) => {
  const real = await orig<typeof import("../core/suggest")>();
  return { ...real, suggest: (q: string, inp: Parameters<typeof real.suggest>[1]) => { suggestCalls.push(q); return real.suggest(q, inp); } };
});
const { Omnibox } = await import("./Omnibox");
const { pageLinksIndex } = await import("../pageLinks");
const { buildPageLinks } = await import("../core/pageLinks");

let root: HTMLDivElement;
const input = () => {
  const el = root.querySelector<HTMLInputElement>('input[aria-label="Address and search"]');
  if (!el) throw new Error("the address field is not rendered");
  return el;
};
const noop = () => {};
const show = async (url: string, onGo: (url: string) => void = noop, id = "a") => {
  await act(async () => render(h(Omnibox, { tab: { id, url, title: "A", lastActive: 1 } as unknown as Tab, onGo, onBeside: noop, onAsk: noop, onSwitch: noop, onSite: noop }), root));
};
const type = async (text: string) => { await act(async () => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); };
const shownRows = () => [...root.querySelectorAll('[role="option"] .mini-lr-title > span:first-child')].map((e) => e.textContent);

beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

describe("Omnibox focus", () => {
  it("selects the whole address after focus swaps the short display text for the full URL, so typing replaces it", async () => {
    await show("https://example.com/path");
    expect(input().value).toBe("example.com");
    await act(async () => { input().focus(); });
    expect(input().value).toBe("https://example.com/path");
    expect(input().selectionStart).toBe(0);
    expect(input().selectionEnd).toBe("https://example.com/path".length);
  });

  it("tracks a redirect while the same focused tab's address is still untouched", async () => {
    const go = vi.fn();
    const next = "https://fixture.invalid/after";
    await show("https://fixture.invalid/before", go);
    await act(() => input().focus());
    await show(next, go);
    expect(input().value).toBe(next);
    expect(input().selectionStart).toBe(0);
    expect(input().selectionEnd).toBe(next.length);
    await act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(go).toHaveBeenCalledExactlyOnceWith(next);
  });

  it("keeps the person's own address draft when that tab redirects", async () => {
    const go = vi.fn();
    const draft = "https://fixture.invalid/unsent";
    await show("https://fixture.invalid/before", go);
    await act(() => input().focus());
    await type(draft);
    await show("https://fixture.invalid/after", go);
    expect(input().value).toBe(draft);
    expect(document.activeElement).toBe(input());
    expect(go).not.toHaveBeenCalled();
  });
});

describe("Omnibox typing", () => {
  const visits = Array.from({ length: 50 }, (_, i) => ({ url: `https://github.com/org/repo${i}`, title: `Repo ${i}`, visitedAt: 1000 + i, by: "you" }));
  beforeEach(() => { history.value = visits; suggestCalls.length = 0; vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); history.value = []; });

  it.each(["", "   "])("keeps a cleared in-pane address editable after Enter with %j", async (draft) => {
    const go = vi.fn();
    await show("https://current.fixture.invalid/page", go);
    await act(() => input().focus());
    await type(draft);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(shownRows().length).toBeGreaterThan(0);
    const enter = () => input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await act(() => { enter(); });
    expect(go).not.toHaveBeenCalled();
    expect(document.activeElement === input()).toBe(true);
    expect(input().value).toBe(draft);

    const exact = "https://next.fixture.invalid/path";
    await type(exact);
    await act(() => { enter(); });
    expect(go).toHaveBeenCalledExactlyOnceWith(exact);
  });

  it("keeps a local tab search editable when no tabs match", async () => {
    const go = vi.fn();
    await show("https://example.com", go);
    await act(() => input().focus());
    await type("@tabs missing");
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("No matching tabs");
    await act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(go).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input());
    expect(input().value).toBe("@tabs missing");
  });

  it("dismisses a no-matches status before Escape leaves the editable tab search", async () => {
    const go = vi.fn();
    await show("https://example.com", go);
    await act(() => input().focus());
    await type("@tabs missing");
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    const status = () => root.querySelector('[role="status"]')?.textContent;
    expect(status()).toBe("No matching tabs");

    const pressEscape = (repeat = false) => input().dispatchEvent(new KeyboardEvent("keydown", {
      key: "Escape", bubbles: true, cancelable: true, repeat,
    }));
    await act(() => { pressEscape(); pressEscape(true); });
    expect(status()).toBeUndefined();
    expect(document.activeElement).toBe(input());
    expect(input().value).toBe("@tabs missing");
    expect(go).not.toHaveBeenCalled();

    await act(() => { pressEscape(); });
    expect(document.activeElement).not.toBe(input());
  });

  it.each(["Enter", "ArrowDown", "ArrowUp", "click"])("offers recent visits on focus while preserving the URL for %s", async action => {
    const onGo = vi.fn();
    const current = "https://github.com/org/repo49";
    await show(current, onGo);
    await act(() => input().focus());
    expect(shownRows()).toEqual(["Repo 48", "Repo 47", "Repo 46", "Repo 45", "Repo 44", "Repo 43"]);
    expect(input().value).toBe(current);
    expect(input().hasAttribute("aria-activedescendant")).toBe(false);
    const key = (key: string) => input().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    await act(() => {
      if (action === "click") root.querySelector<HTMLElement>('[role="option"]')?.click();
      else {
        if (action !== "Enter") key(action);
        key("Enter");
      }
    });
    expect(onGo).toHaveBeenCalledExactlyOnceWith(action === "Enter" ? current : action === "ArrowUp" ? visits[43]?.url : visits[48]?.url);
  });

  it("references the suggestion list only while it is mounted", async () => {
    const go = vi.fn();
    await show("https://current.fixture.invalid/page", go);
    const list = () => root.querySelector('[role="listbox"]');
    expect(input().getAttribute("aria-expanded")).toBe("false");
    expect(input().hasAttribute("aria-controls")).toBe(false);
    expect(list()).toBeNull();

    await act(() => input().focus());
    expect(input().getAttribute("aria-expanded")).toBe("true");
    expect(input().getAttribute("aria-controls")).toBe(list()?.id);
    const draft = input().value;
    await act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(list()).toBeNull();
    expect(input().hasAttribute("aria-controls")).toBe(false);
    expect(input().value).toBe(draft);
    expect(document.activeElement).toBe(input());

    await type("@tabs missing");
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("No matching tabs");
    expect(input().getAttribute("aria-expanded")).toBe("false");
    expect(input().hasAttribute("aria-controls")).toBe(false);
    expect(go).not.toHaveBeenCalled();
  });

  it("drops a stale active-option reference when recent suggestions shrink without changing the draft", async () => {
    const go = vi.fn();
    await show("https://current.fixture.invalid/page", go);
    await act(() => input().focus());
    const hovered = [...root.querySelectorAll<HTMLElement>('[role="option"]')].at(-1);
    if (!hovered) throw new Error("Missing recent suggestions");
    await act(() => { hovered.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
    const previous = input().getAttribute("aria-activedescendant");
    expect(previous).toBe("sug-5");

    const draft = input().value;
    await act(() => { history.value = visits.slice(-1); });
    expect(root.querySelectorAll('[role="option"]')).toHaveLength(1);
    expect(input().getAttribute("aria-expanded")).toBe("true");
    expect(input().hasAttribute("aria-activedescendant")).toBe(false);
    expect(input().value).toBe(draft);
    expect(document.activeElement).toBe(input());
    expect(go).not.toHaveBeenCalled();

    await act(() => { history.value = visits; });
    expect(input().getAttribute("aria-activedescendant")).toBe(previous);
    expect(root.querySelector(`#${previous}`)?.getAttribute("role")).toBe("option");
    await act(() => { history.value = visits.slice(-1); });
    expect(input().hasAttribute("aria-activedescendant")).toBe(false);
    await act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(input().getAttribute("aria-activedescendant")).toBe(root.querySelector('[role="option"]')?.id);
    await act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(go).toHaveBeenCalledExactlyOnceWith(visits.at(-1)?.url);
  });

  it("does not reopen recent visits when Escape dismisses the initial list", async () => {
    await show("https://example.com/");
    await act(() => input().focus());
    expect(shownRows().length).toBeGreaterThan(0);
    await act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(shownRows()).toEqual([]);
    expect(document.activeElement).toBe(input());
    await type("repo");
    expect(shownRows().length).toBeGreaterThan(0);
  });

  it("searches a burst of keystrokes at its first and last key, and ends on what was typed", async () => {
    await show("https://example.com/path");
    await act(async () => { input().focus(); });
    for (const t of ["g", "gi", "git", "gith", "githu", "github", "github.com/org/repo4"]) { await type(t); await act(async () => { vi.advanceTimersByTime(15); }); }
    await act(async () => { vi.advanceTimersByTime(500); });
    console.log(`[measure] suggest() runs for 7 keys typed 15 ms apart: ${suggestCalls.length}`);
    expect(suggestCalls.length).toBeLessThanOrEqual(3);
    expect(suggestCalls.at(-1)).toBe("github.com/org/repo4");
    expect(shownRows()[0]).toBe("Repo 4");
  });

  it.each(["Enter", "Tab"] as const)("honours rapid arrow selection on %s before repaint", async (action) => {
    const onGo = vi.fn();
    await show("https://example.com/path", onGo);
    await act(() => input().focus());
    await type("github.com/org/repo");
    await act(() => { vi.advanceTimersByTime(100); });
    const target = visits.find(v => v.title === shownRows()[2]) as (typeof visits)[number];
    expect(target).toBeDefined();
    expect(shownRows()[2]).not.toBe(shownRows()[0]);
    const key = (name: string, repeat = false) => input().dispatchEvent(new KeyboardEvent("keydown",
      { key: name, bubbles: true, cancelable: true, repeat }));
    await act(() => { key("ArrowDown"); key("ArrowDown", true); key(action); });
    if (action === "Enter") expect(onGo).toHaveBeenCalledExactlyOnceWith(target.url);
    else {
      expect(input().value).toBe(target.url.replace("https://", ""));
      expect(onGo).not.toHaveBeenCalled();
    }
  });

  it("shows two hints in the footer at rest and keeps Tab and Alt+Enter working from the full list in its title", async () => {
    const onBeside = vi.fn();
    await act(async () => render(h(Omnibox, { tab: { id: "a", url: "https://example.com/", title: "A", lastActive: 1 } as unknown as Tab, onGo: noop, onBeside, onAsk: noop, onSwitch: noop, onSite: noop }), root));
    await act(() => input().focus());
    await type("github.com/org/repo");
    await act(() => { vi.advanceTimersByTime(100); });
    const foot = root.querySelector<HTMLElement>(".sug-foot");
    expect(foot?.children.length).toBe(2);
    expect(foot?.textContent).toContain("ask the agent");
    expect(foot?.textContent).not.toContain("complete");
    expect(foot?.textContent).not.toContain("open beside");
    expect(foot?.title).toContain("complete");
    expect(foot?.title).toContain("open beside");
    const key = (init: KeyboardEventInit) => act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });
    await key({ key: "Tab" });
    expect(input().value).not.toBe("github.com/org/repo");
    await key({ key: "Enter", altKey: true });
    expect(onBeside).toHaveBeenCalledTimes(1);
  });

  it.each([
    { label: "Shift+Up", key: "ArrowUp", shiftKey: true },
    { label: "Option+Down", key: "ArrowDown", altKey: true },
    { label: "Control+Up", key: "ArrowUp", ctrlKey: true },
    { label: "Command+Down", key: "ArrowDown", metaKey: true },
  ])("leaves $label to the address field instead of changing the highlighted suggestion", async ({ key, ...modifiers }) => {
    const go = vi.fn();
    const draft = "github.com/org/repo";
    await show("https://fixture.invalid/", go);
    await act(() => input().focus());
    await type(draft);
    await act(() => { vi.advanceTimersByTime(100); });
    expect(shownRows().length).toBeGreaterThan(1);
    const active = input().getAttribute("aria-activedescendant");
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers });
    await act(() => { input().dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(false);
    expect(input().getAttribute("aria-activedescendant")).toBe(active);
    expect(input().value).toBe(draft);
    expect(document.activeElement).toBe(input());
    expect(go).not.toHaveBeenCalled();
  });

  it("leaves plain up and down to the address field when a local tab search has no options", async () => {
    const go = vi.fn();
    await show("https://fixture.invalid/", go);
    await act(() => input().focus());
    await type("@tabs fixture-missing");
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("No matching tabs");
    for (const key of ["ArrowUp", "ArrowDown"]) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      await act(() => { input().dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(false);
    }
    expect(input().value).toBe("@tabs fixture-missing");
    expect(document.activeElement).toBe(input());
    expect(go).not.toHaveBeenCalled();
  });

  it("keeps the typed address for modified Tab shortcuts", async () => {
    await show("https://example.com/path", vi.fn());
    await act(() => input().focus());
    await type("github.com/org/repo");
    await act(() => { vi.advanceTimersByTime(100); });
    expect(shownRows().length).toBeGreaterThan(0);
    for (const mods of [{ ctrlKey: true }, { ctrlKey: true, shiftKey: true }, { metaKey: true }, { altKey: true }]) {
      const e = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true, ...mods });
      await act(() => { input().dispatchEvent(e); });
      expect(e.defaultPrevented).toBe(false);
      expect(input().value).toBe("github.com/org/repo");
    }
  });

  it.each([
    ["Tab", "field"], ["Enter", "field"], ["Escape", "field"], ["Escape", "suggestion"],
  ] as const)("leaves a handled %s alone in the %s but accepts a fresh press", async (key, from) => {
    const go = vi.fn();
    const draft = "github.com/org/repo";
    await show("https://fixture.invalid/", go);
    await act(() => input().focus());
    await type(draft);
    await act(() => { vi.advanceTimersByTime(100); });
    const field = input();
    const source = from === "field" ? field : root.querySelector<HTMLElement>('[role="option"]');
    if (!source) throw new Error("Missing source for address shortcut");
    await act(() => source.focus());
    expect(field.getAttribute("aria-expanded")).toBe("true");
    const press = () => source.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    // Simulate the outer UI using the key without stopping event propagation.
    root.addEventListener("keydown", e => e.preventDefault(), { capture: true, once: true });
    await act(() => { press(); });
    expect(go).not.toHaveBeenCalled();
    expect(field.value).toBe(draft);
    expect(field.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(source);

    await act(() => { press(); });
    if (key === "Enter") expect(go).toHaveBeenCalledOnce();
    else if (key === "Tab") expect(field.value).not.toBe(draft);
    else {
      expect(field.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(field);
    }
  });

  it("completes the current query when Tab and Enter arrive before repaint", async () => {
    const onGo = vi.fn();
    const target = "https://example.org/docs/getting-started";
    history.value = [...visits, { url: target, title: "Example docs", visitedAt: 2000, by: "you" }];
    await show("https://example.com/path", onGo);
    await act(() => input().focus());
    await type("github.com/org/repo");
    await act(() => { vi.advanceTimersByTime(100); });
    const field = input();
    let completed = "";
    await act(() => {
      field.value = "example.org/docs";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
      completed = field.value;
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(completed).toBe("example.org/docs/getting-started");
    expect(onGo).toHaveBeenCalledExactlyOnceWith(target);
  });

  it("goes to the pick for the text typed last, even before the list catches up", async () => {
    const onGo = vi.fn();
    await show("https://example.com/path", onGo);
    await act(async () => { input().focus(); });
    await type("r");
    await type("repo 49");
    await act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(onGo).toHaveBeenCalledWith("https://github.com/org/repo49");
  });
});

it("keeps typing after immediately returning focus to the address bar", async () => {
  vi.useFakeTimers();
  try {
    await show("https://example.com/path");
    await act(async () => { input().focus(); input().blur(); input().focus(); });
    await type("A new search");
    await act(async () => { vi.advanceTimersByTime(150); });
    expect(document.activeElement).toBe(input());
    expect(input().value).toBe("A new search");
    expect(input().getAttribute("aria-expanded")).toBe("true");
  } finally {
    vi.useRealTimers();
  }
});

it("commits only the new address after a fast refocus, and still closes normally on blur", async () => {
  vi.useFakeTimers();
  try {
    const onGo = vi.fn();
    await show("https://example.com/old", onGo);
    await act(async () => { input().focus(); input().blur(); input().focus(); });
    await type("https://example.org/new");
    await act(async () => { vi.advanceTimersByTime(150); });
    await act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(onGo.mock.calls).toEqual([["https://example.org/new"]]);
    await act(async () => { vi.advanceTimersByTime(150); });
    expect(input().value).toBe("example.com");
    expect(input().getAttribute("aria-expanded")).toBe("false");
  } finally {
    vi.useRealTimers();
  }
});

it("does not navigate when Enter confirms a character combination", async () => {
  const onGo = vi.fn();
  await show("https://example.com/current", onGo);
  await act(async () => { input().focus(); });
  await type("https://example.org/composed");
  const enter = (options: KeyboardEventInit) => new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...options });
  for (const event of [enter({ isComposing: true }), enter({ keyCode: 229 })]) {
    await act(async () => { input().dispatchEvent(event); });
    expect(onGo).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(input());
  }
  await act(async () => { input().dispatchEvent(enter({})); });
  expect(onGo.mock.calls).toEqual([["https://example.org/composed"]]);
});

it("releases the in-pane address field on an outside pointer even when the surface does not transfer focus", async () => {
  const onGo = vi.fn();
  await show("https://example.com/current", onGo);
  await act(() => { input().focus(); });
  await type("unsent fixture draft");
  expect(input().getAttribute("aria-expanded")).toBe("true");
  const suggestion = root.querySelector('[role="option"]')!;
  await act(() => { suggestion.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
  expect(document.activeElement).toBe(input());
  await act(() => { root.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true })); });
  expect(document.activeElement).not.toBe(input());
  expect(input().getAttribute("aria-expanded")).toBe("false");
  expect(input().value).toBe("example.com");
  expect(onGo).not.toHaveBeenCalled();
});

it("does not open a stale address suggestion or navigate again after the field blurs", async () => {
  const onGo = vi.fn();
  await show("https://example.com/current", onGo);
  await act(async () => { input().focus(); });
  await type("https://old.example.test/old");
  const old = root.querySelector<HTMLElement>('[role="option"]');
  if (!old) throw new Error("Expected the old suggestion to be rendered");
  const enter = () => input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await act(async () => {
    input().value = "https://new.example.test/latest";
    input().dispatchEvent(new Event("input", { bubbles: true }));
    old.click();
    enter();
    enter();
  });
  expect(onGo).toHaveBeenCalledExactlyOnceWith("https://new.example.test/latest");
  expect(document.activeElement).not.toBe(input());
});

it("dismisses a draft on window blur even if the address field already lost DOM focus", async () => {
  const onGo = vi.fn();
  await show("https://example.com/current", onGo);
  await act(() => input().focus());
  await type("https://new.example.test/draft");
  await vi.waitFor(() => expect(input().getAttribute("aria-expanded")).toBe("true"));
  vi.useFakeTimers();
  try {
    await act(() => {
      input().blur();
      window.dispatchEvent(new Event("blur"));
    });
    expect(document.activeElement).not.toBe(input());
    expect(input().getAttribute("aria-expanded")).toBe("false");
    expect(input().value).toBe("example.com");
    expect(onGo).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it("still accepts a current suggestion when its row rather than the field has focus", async () => {
  const onGo = vi.fn();
  await show("https://example.com/current", onGo);
  await act(async () => { input().focus(); });
  await type("https://new.example.test/latest");
  await vi.waitFor(() => expect(shownRows().join(" ")).toContain("new.example.test"));
  const row = root.querySelector<HTMLElement>('[role="option"]');
  if (!row) throw new Error("Expected a suggestion");
  await act(() => { row.focus(); expect(document.activeElement).toBe(row); row.click(); });
  expect(onGo).toHaveBeenCalledExactlyOnceWith("https://new.example.test/latest");
});

it("keeps address suggestions focused until focus actually leaves the address controls", async () => {
  vi.useFakeTimers();
  try {
    const onGo = vi.fn();
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      await show("https://example.com/current", onGo);
      await act(() => { input().focus(); });
      await type("https://new.example.test/draft");
      await act(() => { vi.advanceTimersByTime(80); });
      expect(shownRows()[0]).toBe("new.example.test/draft");
      const row = root.querySelector<HTMLElement>('[role="option"]');
      if (!row) throw new Error("Expected a suggestion");
      await act(() => { row.focus(); });
      await act(() => { vi.advanceTimersByTime(150); });
      expect(document.activeElement).toBe(row);
      expect(input().getAttribute("aria-expanded")).toBe("true");
      await act(() => { outside.focus(); row.click(); });
      expect(document.activeElement).toBe(outside);
      expect(input().getAttribute("aria-expanded")).toBe("false");
      expect(input().value).toBe("example.com");
      expect(onGo).not.toHaveBeenCalled();
    } finally { outside.remove(); }
  } finally { vi.useRealTimers(); }
});

it("returns from a focused suggestion to the unsent address on Escape", async () => {
  vi.useFakeTimers();
  try {
    const onGo = vi.fn();
    const draft = "https://example.org/draft";
    await show("https://example.com/current", onGo);
    await act(() => { input().focus(); });
    await type(draft);
    await act(() => { vi.advanceTimersByTime(80); });
    const row = root.querySelector<HTMLElement>('[role="option"]');
    if (!row) throw new Error("Expected a suggestion");
    await act(() => { row.focus(); });
    expect(document.activeElement).toBe(row);
    const esc = (repeat = false) => new KeyboardEvent("keydown", { key: "Escape", repeat, bubbles: true, cancelable: true });
    await act(() => { row.dispatchEvent(esc()); });
    expect(document.activeElement).toBe(input());
    expect(input().value).toBe(draft);
    expect(input().getAttribute("aria-expanded")).toBe("false");
    await act(() => { input().dispatchEvent(esc(true)); });
    expect(document.activeElement).toBe(input());
    expect(onGo).not.toHaveBeenCalled();
    await act(() => { input().dispatchEvent(esc()); });
    await act(() => { vi.advanceTimersByTime(150); });
    expect(document.activeElement).not.toBe(input());
    expect(input().value).toBe("example.com");
  } finally { vi.useRealTimers(); }
});

it.each(["field", "suggestion"] as const)("blocks a stale address suggestion immediately after Escape from the %s", async (from) => {
  vi.useFakeTimers();
  try {
    const onGo = vi.fn();
    await show("https://example.com/current", onGo);
    await act(() => { input().focus(); });
    await type("https://example.org/draft");
    await act(() => { vi.advanceTimersByTime(80); });
    const row = root.querySelector<HTMLElement>('[role="option"]');
    if (!row) throw new Error("Expected a suggestion");
    await act(() => { if (from === "suggestion") row.focus(); });
    const key = (el: HTMLElement, key: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await act(() => {
      key(from === "suggestion" ? row : input(), "Escape");
      row.click();
    });
    expect(onGo).not.toHaveBeenCalled();
    expect(input().value).toBe("https://example.org/draft");
    expect(document.activeElement).toBe(input());
    expect(input().getAttribute("aria-expanded")).toBe("false");

    await type("https://example.org/fresh");
    await act(() => { vi.advanceTimersByTime(80); });
    const fresh = root.querySelector<HTMLElement>('[role="option"]');
    if (!fresh) throw new Error("Expected a fresh suggestion");
    await act(() => { fresh.click(); });
    expect(onGo).toHaveBeenCalledExactlyOnceWith("https://example.org/fresh");
  } finally { vi.useRealTimers(); }
});

it.each(["field", "suggestion"] as const)("retires the in-pane address draft when its window blurs with focus on the %s", async (focus) => {
  const onGo = vi.fn();
  await show("https://example.com/current", onGo);
  await act(() => { input().focus(); });
  await type("https://old.example.test/abandoned");
  expect(document.activeElement).toBe(input());
  expect(input().getAttribute("aria-expanded")).toBe("true");
  const oldSuggestion = root.querySelector<HTMLElement>('[role="option"]');
  if (!oldSuggestion) throw new Error("Expected a suggestion for the draft");
  await act(() => {
    if (focus === "suggestion") oldSuggestion.focus();
    window.dispatchEvent(new Event("blur"));
    oldSuggestion.click();
  });
  expect(document.activeElement).not.toBe(input());
  expect(input().getAttribute("aria-expanded")).toBe("false");
  expect(input().value).toBe("example.com");
  expect(onGo).not.toHaveBeenCalled();
  await act(() => { input().focus(); });
  await type("https://new.example.test/chosen");
  await act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(onGo).toHaveBeenCalledExactlyOnceWith("https://new.example.test/chosen");
});

it("does not carry an in-pane address draft to another tab with the same URL", async () => {
  const url = "https://example.com/current";
  const onGo = vi.fn();
  await show(url, onGo);
  await act(() => { input().focus(); });
  await type("https://example.org/abandoned");
  const old = root.querySelector<HTMLElement>('[role="option"]');
  if (!old) throw new Error("Expected a suggestion before switching tabs");
  await show(url, onGo, "b");
  expect(input().value).toBe("example.com");
  expect(input().getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).not.toBe(input());
  await act(() => { old.click(); });
  expect(onGo).not.toHaveBeenCalled();
  await act(() => { input().focus(); });
  await type("https://example.org/chosen");
  await act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(onGo).toHaveBeenCalledExactlyOnceWith("https://example.org/chosen");
});

it("does not suggest or navigate from in-pane address text while an input method is composing", async () => {
  const navigate = vi.fn();
  await show("https://example.com/path", navigate);
  const field = input();
  await act(() => field.focus());
  await type("https://example.test/previous");
  await vi.waitFor(() => expect(shownRows().length).toBeGreaterThan(0));
  const stale = root.querySelector<HTMLElement>('[role="option"]');
  if (!stale) throw new Error("Missing suggestion before composition");
  const enter = () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  suggestCalls.length = 0;
  await act(() => {
    field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    stale.click();
    enter();
  });
  await type("https://example.test/unfinished");
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
  expect(navigate).not.toHaveBeenCalled();
  expect(suggestCalls).toEqual([]);
  expect(shownRows()).toEqual([]);

  await act(() => {
    field.value = "https://example.test/completed";
    field.dispatchEvent(new Event("compositionend", { bubbles: true }));
    enter();
  });
  expect(navigate).toHaveBeenCalledExactlyOnceWith("https://example.test/completed");
});

it("keeps an in-pane address focused when Escape is held after dismissing suggestions", async () => {
  const navigate = vi.fn();
  await show("https://example.com/path", navigate);
  const field = input();
  await act(() => field.focus());
  await type("unfinished");
  await vi.waitFor(() => expect(shownRows().length).toBeGreaterThan(0));
  const pressEscape = (repeat: boolean) => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", repeat, bubbles: true, cancelable: true }));
  await act(() => { pressEscape(false); });
  expect(shownRows()).toEqual([]);
  await act(() => { pressEscape(true); pressEscape(true); });
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe("unfinished");
  await act(() => { pressEscape(false); });
  expect(document.activeElement).not.toBe(field);
  expect(navigate).not.toHaveBeenCalled();
});

it.each(["reranked", "replaced", "hovered", "closed before paint", "clicked after close"] as const)("does not switch to the wrong @tabs result when a picked row is %s", async change => {
  const mk = (id: string, lastActive: number): Tab => ({
    id, lastActive, title: `Fixture ${id}`, url: `https://fixture.example/${id}`,
    pinned: false, private: false, agent: false,
  });
  const here = mk("here", 4), first = mk("first", 3), second = mk("second", 2);
  const previous = tabs.peek();
  const onSwitch = vi.fn();
  const key = (name: string) => input().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
  try {
    tabs.value = { tabs: [here, first, second], groups: [] };
    await act(async () => render(h(Omnibox, { tab: here, onGo: noop, onBeside: noop, onAsk: noop, onSwitch, onSite: noop }), root));
    await act(() => input().focus());
    await type("@tabs Fixture");
    const option = root.querySelectorAll<HTMLElement>('[role="option"]')[1];
    if (!option) throw new Error("Expected two tab results");
    await act(() => {
      if (change === "hovered") option.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
      else key("ArrowDown");
    });
    expect(root.querySelector('[aria-selected="true"]')?.textContent).toContain("Fixture second");
    await act(() => {
      if (change !== "hovered") tabs.value = { tabs: [here, first, change === "reranked" ? { ...second, lastActive: 5 } : mk("new", 1)], groups: [] };
      if (change === "closed before paint") key("Enter");
      if (change === "clicked after close") option.click();
    });
    if (change !== "closed before paint" && change !== "clicked after close") await act(() => { key("Enter"); });
    if (change === "reranked" || change === "hovered") expect(onSwitch).toHaveBeenCalledExactlyOnceWith("second");
    else {
      expect(onSwitch).not.toHaveBeenCalled();
      expect(input().value).toBe("@tabs Fixture");
    }
  } finally { tabs.value = previous; }
});

describe("Omnibox paste and go", () => {
  const rows = (id = "a") => ({ id, url: "https://example.com/here", title: "A", lastActive: 1 }) as unknown as Tab;
  const spies = () => ({ onGo: vi.fn(), onBeside: vi.fn(), onAsk: vi.fn(), onSwitch: vi.fn() });
  const mount = async (s: ReturnType<typeof spies>, tab: Tab = rows()) => {
    await act(async () => render(h(Omnibox, { tab, ...s, onSite: noop }), root));
  };
  const focusField = () => act(async () => { input().focus(); });
  const clip = (readText: () => Promise<string>) => { Object.defineProperty(navigator, "clipboard", { value: { readText }, configurable: true }); };
  const rightClick = async () => {
    const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    await act(async () => { input().dispatchEvent(e); });
    return e;
  };
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const pasteItem = () => items().find((i) => i.textContent?.includes("Paste and go"));
  const press = async () => {
    const item = pasteItem();
    if (!item) throw new Error("the Paste and go item is not shown");
    await act(async () => { item.click(); await Promise.resolve(); await Promise.resolve(); });
  };
  const status = () => root.querySelector('[role="status"]')?.textContent;
  const key = (target: Element, k: string) => act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
  const SORRY = "Mini could not read the clipboard. Paste into the address field yourself.";

  afterEach(() => { vi.useRealTimers(); Reflect.deleteProperty(navigator, "clipboard"); });

  it("opens a one-item menu on right-click in the focused field and cancels the native menu", async () => {
    const s = spies();
    await mount(s);
    await focusField();
    const e = await rightClick();
    expect(e.defaultPrevented).toBe(true);
    expect(items().map((i) => i.textContent?.trim())).toEqual(["Paste and go"]); // no way to copy is given, so no Copy link
  });

  it("opens the same menu with Shift+F10, which a Mac turns into no right-click", async () => {
    await mount(spies());
    await focusField();
    const e = new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true });
    await act(async () => { input().dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(true);
    expect(items().map((i) => i.textContent?.trim())).toEqual(["Paste and go"]);
  });

  it("leaves a right-click on an unfocused field alone", async () => {
    await mount(spies());
    const e = await rightClick();
    expect(e.defaultPrevented).toBe(false);
    expect(items()).toEqual([]);
  });

  it("reads the clipboard once, only when the item is pressed, and goes to the pasted address", async () => {
    const s = spies();
    const read = vi.fn(async () => "  https://example.org/page \n");
    clip(read);
    await mount(s);
    await focusField();
    await rightClick();
    expect(read).not.toHaveBeenCalled();
    await press();
    expect(read).toHaveBeenCalledTimes(1);
    expect(s.onGo).toHaveBeenCalledExactlyOnceWith("https://example.org/page");
    expect(s.onBeside).not.toHaveBeenCalled();
    expect(s.onAsk).not.toHaveBeenCalled();
    expect(s.onSwitch).not.toHaveBeenCalled();
    expect(items()).toEqual([]);
  });

  it("searches pasted words on the chosen engine, and reads @tabs as words that cannot switch a tab", async () => {
    for (const words of ["what is rust", "@tabs x"]) {
      const s = spies();
      clip(async () => words);
      await mount(s);
      await focusField();
      await rightClick();
      await press();
      const p = parseInput(words, "web" as never);
      expect(p.kind).toBe("search");
      expect(s.onGo).toHaveBeenCalledExactlyOnceWith(p.kind === "search" ? p.url : "");
      expect(s.onSwitch).not.toHaveBeenCalled();
      expect(s.onAsk).not.toHaveBeenCalled();
      await act(async () => render(null, root));
    }
  });

  it("says so in plain words when the read is refused or there is no clipboard, and does nothing else", async () => {
    for (const refuse of [true, false]) {
      const s = spies();
      if (refuse) clip(async () => { throw new Error("NotAllowedError"); }); else Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }); // the test DOM has its own clipboard, so say "none" outright
      await mount(s);
      await focusField();
      await rightClick();
      await press();
      expect(status()).toBe(SORRY);
      expect(s.onGo).not.toHaveBeenCalled();
      expect(s.onBeside).not.toHaveBeenCalled();
      expect(s.onAsk).not.toHaveBeenCalled();
      expect(s.onSwitch).not.toHaveBeenCalled();
      await act(async () => render(null, root));
    }
  });

  it("says an empty clipboard has nothing to open, and a huge one is too much", async () => {
    for (const [text, said] of [["  \n", "The clipboard has no text to open."], ["x".repeat(PASTE_MAX + 1), "The clipboard has too much text to open or search."]] as const) {
      const s = spies();
      clip(async () => text);
      await mount(s);
      await focusField();
      await rightClick();
      await press();
      expect(status()).toBe(said);
      expect(s.onGo).not.toHaveBeenCalled();
      await act(async () => render(null, root));
    }
  });

  it("keeps the typed draft and the focus when the menu is closed with Escape", async () => {
    const s = spies();
    await mount(s);
    await focusField();
    await type("edited");
    await rightClick();
    expect(input().value).toBe("edited");
    expect(root.querySelector(".omni-field.focused")).not.toBeNull();
    const item = pasteItem();
    if (!item) throw new Error("the Paste and go item is not shown");
    await key(item, "Escape");
    expect(items()).toEqual([]);
    expect(document.activeElement).toBe(input());
    expect(input().value).toBe("edited");
    expect(root.querySelector(".omni-field.focused")).not.toBeNull();
  });

  it("resets on a genuine blur and refocus after the menu, so the held guard does not stick", async () => {
    vi.useFakeTimers();
    await mount(spies());
    await focusField();
    await type("edited");
    await rightClick();
    const item = pasteItem();
    if (!item) throw new Error("the Paste and go item is not shown");
    await key(item, "Escape");
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(input().value).toBe("edited");
    await act(async () => { input().blur(); await vi.advanceTimersByTimeAsync(200); });
    expect(root.querySelector(".omni-field.focused")).toBeNull();
    await focusField();
    expect(input().value).toBe("https://example.com/here");
  });

  it("leaves the field as it would have when the menu closes and focus went somewhere else", async () => {
    vi.useFakeTimers();
    await mount(spies());
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    try {
      await focusField();
      await type("edited");
      await rightClick();
      expect(items().length).toBe(1);
      await act(async () => { elsewhere.focus(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(300); });
      expect(items()).toEqual([]);
      expect(root.querySelector(".omni-field.focused")).toBeNull();
      expect(input().value).toBe("example.com");
    } finally { elsewhere.remove(); }
  });

  it.each(["typing", "composing", "committing", "typing after refusal"] as const)("retires an older Paste and go after %s in the same field", async newer => {
    const s = spies();
    let resolve!: (text: string) => void, reject!: (error: Error) => void;
    const pending = new Promise<string>((ok, no) => { resolve = ok; reject = no; });
    const read = vi.fn(() => pending);
    clip(read);
    const address = "https://newer.example/notes";
    await mount(s);
    await focusField();
    if (newer === "committing") await type(address);
    await rightClick();
    await press();
    expect(document.activeElement).toBe(input());
    try {
      if (newer === "committing") await key(input(), "Enter");
      else if (newer === "composing") await act(() => { input().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
      else await type(address);

      await act(async () => {
        if (newer === "typing after refusal") reject(new Error("Fixture clipboard read refused"));
        else resolve("https://older.example/article");
        await pending.catch(() => undefined);
      });
      expect(read).toHaveBeenCalledTimes(1);
      expect(status()).toBeUndefined();
      if (newer !== "committing") {
        expect(s.onGo).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(input());
        if (newer === "composing") await act(() => {
          input().value = address;
          input().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
        });
        expect(input().value).toBe(address);
        await key(input(), "Enter");
      }
      expect(s.onGo).toHaveBeenCalledExactlyOnceWith(address);
    } finally { resolve(""); }
  });

  it.each([true, false])("leaves another Browser control alone after a delayed Paste and go (read succeeds=%s)", async ok => {
    vi.useFakeTimers();
    const s = spies();
    let resolve!: (text: string) => void, reject!: (error: Error) => void;
    const waiting = new Promise<string>((yes, no) => { resolve = yes; reject = no; });
    clip(() => waiting);
    const other = document.body.appendChild(document.createElement("input"));
    try {
      await mount(s);
      await focusField();
      await rightClick();
      await press();
      await act(async () => { await vi.advanceTimersByTimeAsync(5); });
      await act(() => { other.focus(); });
      await act(async () => {
        if (ok) resolve("https://example.org/old");
        else reject(new Error("Fixture clipboard unavailable"));
        await waiting.catch(() => undefined);
      });
      expect(s.onGo).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(other);
      expect(status()).toBeUndefined();
    } finally { resolve(""); other.remove(); }
  });

  it("does nothing when the tab changes while the read is pending", async () => {
    const s = spies();
    let resolve!: (t: string) => void;
    clip(() => new Promise<string>((r) => { resolve = r; }));
    await mount(s);
    await focusField();
    await rightClick();
    await press();
    await mount(s, rows("b"));
    await act(async () => { resolve("https://example.org/"); await Promise.resolve(); await Promise.resolve(); });
    expect(s.onGo).not.toHaveBeenCalled();
    expect(status()).toBeUndefined();
  });

  it("does nothing when the field is gone before the read comes back", async () => {
    vi.useFakeTimers();
    const s = spies();
    let resolve!: (t: string) => void;
    clip(() => new Promise<string>((r) => { resolve = r; }));
    await mount(s);
    await focusField();
    await rightClick();
    await press();
    await act(async () => render(null, root));
    await act(async () => { resolve("https://example.org/"); await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
    expect(s.onGo).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("blurs the field after a paste like Enter does, and a following Enter goes nowhere", async () => {
    const s = spies();
    clip(async () => "https://example.org/");
    await mount(s);
    await focusField();
    await rightClick();
    await press();
    expect(root.querySelector(".omni-field.focused")).toBeNull();
    expect(document.activeElement).not.toBe(input());
    await act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(s.onGo).toHaveBeenCalledTimes(1);
  });

  it("shows no status line on an untouched field", async () => {
    await mount(spies());
    await focusField();
    expect(root.querySelector('[role="status"]')).toBeNull();
  });
});

describe("Omnibox with a custom search engine", () => {
  beforeEach(() => { settings.value = { searchEngine: "duckduckgo", customSearch: { name: "Kagi", template: "https://kagi.com/search?q=%s" } }; vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); settings.value = { searchEngine: "web" }; });

  it("names the person's engine on the search row and searches there on Enter", async () => {
    const go = vi.fn();
    await show("https://example.com/", go);
    await act(() => input().focus());
    await type("rust lifetimes");
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(root.textContent).toContain("Search Kagi");
    expect(root.textContent).not.toContain("DuckDuckGo");
    await act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(go).toHaveBeenCalledExactlyOnceWith("https://kagi.com/search?q=rust%20lifetimes");
  });
});

describe("Omnibox middle-click", () => {
  const rowsOf = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
  const titled = (title: string) => {
    const row = rowsOf().find((r) => r.querySelector(".mini-lr-title > span:first-child")?.textContent === title);
    if (!row) throw new Error(`no suggestion titled ${title}`);
    return row;
  };
  const middle = async (row: HTMLElement) => {
    const ev = new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true });
    await act(() => { row.dispatchEvent(ev); });
    return ev;
  };
  const mount = async (onGo: (url: string) => void, onBackground: (url: string) => void, canCommit?: () => boolean) => {
    await act(async () => render(h(Omnibox, { tab: { id: "a", url: "https://example.com/", title: "A", lastActive: 1 } as unknown as Tab, onGo, onBeside: noop, onAsk: noop, onSwitch: noop, onSite: noop, onBackground, canCommit }), root));
    await act(() => input().focus());
  };
  afterEach(() => { history.value = []; });

  it("opens a history suggestion behind the current tab and leaves the tab and the list alone", async () => {
    history.value = [{ url: "https://example.org/a", title: "Page A", visitedAt: 2000, by: "you" }, { url: "https://example.org/b", title: "Page B", visitedAt: 1000, by: "you" }];
    const go = vi.fn(), behind = vi.fn();
    await mount(go, behind);
    const ev = await middle(titled("Page A"));
    expect(ev.defaultPrevented).toBe(true);
    expect(behind).toHaveBeenCalledExactlyOnceWith("https://example.org/a");
    await middle(titled("Page B"));
    expect(behind).toHaveBeenLastCalledWith("https://example.org/b");
    expect(go).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input());
    expect(rowsOf().length).toBeGreaterThan(0);
  });

  it("does not middle-click a painted row after the parent address surface has retired", async () => {
    history.value = [{ url: "https://fictional.invalid/a", title: "Fictional page", visitedAt: 1000, by: "you" }];
    const go = vi.fn(), behind = vi.fn();
    let current = true;
    await mount(go, behind, () => current);
    const row = titled("Fictional page");
    current = false;
    expect((await middle(row)).defaultPrevented).toBe(true);
    expect(behind).not.toHaveBeenCalled();
    current = true;
    await middle(titled("Fictional page"));
    expect(behind).toHaveBeenCalledExactlyOnceWith("https://fictional.invalid/a");
    expect(go).not.toHaveBeenCalled();
  });

  it("does not middle-click an old suggestion when the field has already received another draft", async () => {
    history.value = [{ url: "https://fictional.invalid/a", title: "Fictional page", visitedAt: 1000, by: "you" }];
    const go = vi.fn(), behind = vi.fn();
    await mount(go, behind);
    const row = titled("Fictional page");
    await act(() => {
      // The native editing event and press can reach JS before the suggested rows repaint.
      input().value = "different draft";
      input().dispatchEvent(new Event("input", { bubbles: true }));
      row.dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true }));
    });
    expect(behind).not.toHaveBeenCalled();
    expect(go).not.toHaveBeenCalled();
  });

  it("opens a search row's search behind the current tab", async () => {
    settings.value = { searchEngine: "duckduckgo" };
    const go = vi.fn(), behind = vi.fn();
    try {
    await mount(go, behind);
    await type("rust lifetimes");
    const search = rowsOf().find((r) => r.querySelector('[data-icon="search"], svg') && /rust lifetimes/.test(r.textContent ?? "") && !/Ask/.test(r.textContent ?? ""));
    if (!search) throw new Error("no search row");
    await middle(search);
    expect(behind).toHaveBeenCalledExactlyOnceWith("https://duckduckgo.com/?q=rust+lifetimes");
    expect(go).not.toHaveBeenCalled();
    } finally { settings.value = { searchEngine: "web" }; }
  });

  it("ignores a left button and Ask rows", async () => {
    const go = vi.fn(), behind = vi.fn();
    await mount(go, behind);
    await type("rust lifetimes");
    for (const row of rowsOf()) await act(() => { row.dispatchEvent(new MouseEvent("auxclick", { button: 2, bubbles: true })); });
    const ask = rowsOf().find((r) => /Ask/.test(r.textContent ?? ""));
    if (ask) await middle(ask);
    expect(behind).not.toHaveBeenCalled();
    expect(go).not.toHaveBeenCalled();
  });
});

describe("Omnibox Shift+Enter and Copy link", () => {
  const tabOf = (url: string) => ({ id: "a", url, title: "A", lastActive: 1 }) as unknown as Tab;
  const spies = () => ({ onGo: vi.fn(), onBeside: vi.fn(), onAsk: vi.fn(), onSwitch: vi.fn() });
  const mount = async (s: ReturnType<typeof spies>, url = "https://example.com/here", extra: Record<string, unknown> = {}) => {
    await act(async () => render(h(Omnibox, { tab: tabOf(url), ...s, onSite: noop, ...extra }), root));
    await act(async () => { input().focus(); });
  };
  const press = (init: KeyboardEventInit) => act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const rightClick = async () => { await act(async () => { input().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); }); };
  const labels = () => items().map((i) => i.textContent?.trim());
  const SEARCH = "https://duckduckgo.com/?q=";
  beforeEach(() => { settings.value = { searchEngine: "duckduckgo" }; history.value = []; });
  afterEach(() => { settings.value = { searchEngine: "web" }; history.value = []; });

  it("searches address-like text on Shift+Enter", async () => {
    const s = spies();
    await mount(s);
    await type("github.com");
    await press({ key: "Enter", shiftKey: true });
    expect(s.onGo).toHaveBeenCalledExactlyOnceWith(`${SEARCH}github.com`);
  });

  it("goes to the address on plain Enter for the same text", async () => {
    const s = spies();
    await mount(s);
    await type("github.com");
    await press({ key: "Enter" });
    expect(s.onGo).toHaveBeenCalledExactlyOnceWith("https://github.com/");
  });

  it("ignores the highlighted suggestion on Shift+Enter", async () => {
    history.value = [{ url: "https://github.com/org/repo", title: "A repo", visitedAt: 2000, by: "you" }];
    const s = spies();
    await mount(s);
    await type("github");
    expect(shownRows()).toContain("A repo");
    await press({ key: "ArrowDown" });
    await press({ key: "Enter", shiftKey: true });
    expect(s.onGo).toHaveBeenCalledExactlyOnceWith(`${SEARCH}github`);
  });

  it("opens the search beside on Alt+Shift+Enter", async () => {
    const s = spies();
    await mount(s);
    await type("github.com");
    await press({ key: "Enter", shiftKey: true, altKey: true });
    expect(s.onBeside).toHaveBeenCalledExactlyOnceWith(`${SEARCH}github.com`);
    expect(s.onGo).not.toHaveBeenCalled();
  });

  it("asks Mini on Command+Enter, and gives it a job in the background on Command+Shift+Enter", async () => {
    const s = spies(), onJob = vi.fn();
    await mount(s, undefined, { onJob });
    await type("what is this");
    await press({ key: "Enter", shiftKey: true, metaKey: true });
    expect(onJob).toHaveBeenCalledExactlyOnceWith("what is this");
    expect(s.onAsk).not.toHaveBeenCalled();
    await act(async () => { input().focus(); });
    await type("what is that");
    await press({ key: "Enter", metaKey: true });
    expect(s.onAsk).toHaveBeenCalledExactlyOnceWith("what is that");
    expect(s.onGo).not.toHaveBeenCalled();
  });

  it("offers a job as a row under the search, and starts it from there", async () => {
    const s = spies(), onJob = vi.fn();
    await mount(s, undefined, { onJob });
    await type("find the ferry times for Sunday");
    expect(shownRows().at(-1)).toBe("Let Mini do it: find the ferry times for Sunday");
    for (let i = 1; i < shownRows().length; i++) await press({ key: "ArrowDown" });
    await press({ key: "Enter" });
    expect(onJob).toHaveBeenCalledExactlyOnceWith("find the ferry times for Sunday");
    expect(s.onGo).not.toHaveBeenCalled();
  });

  it("starts none where it may not, and keeps the words in the field", async () => {
    const s = spies();
    await mount(s);
    await type("find the ferry times for Sunday");
    expect(shownRows().join()).not.toContain("Let Mini do it");
    await press({ key: "Enter", shiftKey: true, metaKey: true });
    expect(s.onAsk).not.toHaveBeenCalled();
    expect(s.onGo).not.toHaveBeenCalled();
    expect(input().value).toBe("find the ferry times for Sunday");
  });

  it("does nothing on Shift+Enter in an empty field", async () => {
    const s = spies();
    await mount(s, "mini://newtab");
    await press({ key: "Enter", shiftKey: true });
    expect(s.onGo).not.toHaveBeenCalled();
    expect(s.onBeside).not.toHaveBeenCalled();
  });

  it("lists Shift+Enter in the footer's tooltip only", async () => {
    await mount(spies());
    await type("github.com/org/repo");
    const foot = root.querySelector<HTMLElement>(".sug-foot");
    expect(foot?.title).toContain(`${formatShortcut("Shift+Enter")} search`);
    expect(foot?.textContent).not.toContain("search");
  });

  it("offers Copy link under Paste and go while the field shows the page's own address", async () => {
    const copy = vi.fn();
    await mount(spies(), "https://example.com/here", { onCopyLink: copy });
    await rightClick();
    expect(labels()).toEqual(["Paste and go", "Copy link"]);
    await act(async () => { items()[1]?.click(); });
    expect(copy).toHaveBeenCalledTimes(1);
    expect(items()).toEqual([]);
  });

  it.each([
    ["after typing", "https://example.com/here", true],
    ["on a page that is not on the web", "mini://newtab", false],
    ["on an internal page", "mini://history", false],
  ])("does not offer Copy link %s", async (_name, url, typed) => {
    await mount(spies(), url, { onCopyLink: vi.fn() });
    if (typed) await type("something");
    await rightClick();
    expect(labels()).toEqual(["Paste and go"]);
  });

  it("does not offer Copy link when the parent gives no way to copy", async () => {
    await mount(spies());
    await rightClick();
    expect(labels()).toEqual(["Paste and go"]);
  });
});

describe("The team's pages", () => {
  it("come after the search, say who added them, and open only when picked", async () => {
    const { teamPages } = await import("../teamPages");
    const go = vi.fn(), ben = { id: "u_ben", name: "Ben" };
    teamPages.value = [{ v: 1, id: "p:1", url: "https://tides.example/tables", title: "Tide tables", why: "For Friday", at: 1, by: ben, mine: false, read: false, readers: [], pending: false }];
    try {
      await show("https://fixture.invalid/", go);
      await act(() => input().focus());
      await type("tide tables");
      const rows = [...root.querySelectorAll('[role="option"]')];
      expect(rows.at(-1)?.textContent).toContain("Tide tables");
      expect(rows.at(-1)?.textContent).toContain("tides.example · Ben: For Friday");
      expect(rows.at(-1)?.textContent).toContain("From the team");
      await act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      expect(go).toHaveBeenCalledOnce();
      expect(go.mock.calls[0]?.[0]).not.toContain("tides.example/tables");
      go.mockClear();
      // A field of its own: this one is on its way to the search.
      await act(() => { render(null, root); });
      await show("https://fixture.invalid/", go);
      await act(() => input().focus());
      await type("tide tables");
      await act(async () => { ([...root.querySelectorAll('[role="option"]')].at(-1) as HTMLElement).click(); });
      expect(go.mock.calls[0]?.[0]).toBe("https://tides.example/tables");
    } finally { teamPages.value = []; }
  });
});

describe("Omnibox: a page found by what links to it", () => {
  afterEach(() => { pageLinksIndex.value = null; });
  it("says under the page where it is linked, also for one the Browser never opened, and opens it on a press", async () => {
    pageLinksIndex.value = buildPageLinks([{ appId: "dev.mini.notes", appName: "Notes", items: [{ id: "n1", title: "Harbor walk", kind: "Note", open: { view: "main" }, pages: ["https://pier.invalid/times"] }] }]);
    const go = vi.fn();
    await show("https://example.com/path", go);
    await act(async () => { input().focus(); });
    await type("harbor");
    const row = [...root.querySelectorAll<HTMLElement>('[role="option"]')].at(-1);
    expect(shownRows()).toEqual(["harbor", "pier.invalid/times"]);
    expect(row?.textContent).toContain("Linked in Harbor walk · Note");
    await act(async () => { row?.click(); });
    expect(go).toHaveBeenCalledExactlyOnceWith("https://pier.invalid/times");
  });
});
