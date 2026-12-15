import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { activeTab, boot, dispatch, flushTabs, history, tabs } from "../state";
import * as browserState from "../state";
import { buildEntries } from "../core/sidebar";
import { owners, pages, visible } from "../pages";
import { wv, type WebviewEvent } from "../webview";
import { StartPage, startersHidden } from "./Pages";
import * as actions from "../tabActions";
import { peekLink } from "../peekLink";
import { dismissPeek, keepPeek, PeekBar, startPeek } from "./Peek";

let source: string;
let stop: () => void;
let emit: (e: WebviewEvent) => void;
const url = "https://fixture.example/article";
const current = () => {
  const t = activeTab.peek();
  if (!t) throw new Error("No active tab");
  return t;
};
beforeEach(async () => {
  await boot({ wipePrivate: true });
  source = await actions.openTab("https://source.example/", { profile: "project-test" });
  pages.value = { [source]: { loading: false, wvId: "origin" } };
  visible.value = true;
  vi.spyOn(wv, "onEvent").mockImplementation(fn => { emit = fn; return () => {}; });
  stop = startPeek();
});
afterEach(async () => {
  stop();
  await flushTabs();
  pages.value = {};
  vi.restoreAllMocks();
});

it("accepts only the active visible page, hides Peek from sidebar, and returns on Escape", async () => {
  const request = { type: "webview.event", id: "origin", event: "peekLink", url } as const;
  emit({ ...request, id: "other" });
  visible.value = false;
  emit(request);
  visible.value = true;
  emit({ ...request, url: "javascript:void(0)" });
  expect(current().id).toBe(source);
  emit(request);
  const preview = current();
  expect(preview).toMatchObject({ peek: true, profile: "project-test", parentId: source, url });
  const rows = buildEntries(tabs.peek(), { now: Date.now(), activeId: preview.id });
  expect(rows.some(row => row.id === preview.id)).toBe(false);
  expect(rows.find(row => row.id === source)?.state?.active).toBe(true);
  pages.value = { [preview.id]: { loading: false, wvId: "preview" } };
  emit({ ...request, event: "peekDismiss" });
  expect(current().id).toBe(preview.id);
  emit({ ...request, event: "peekDismiss", id: "preview" });
  expect(current().id).toBe(source);
  expect(tabs.peek().tabs.some(t => t.peek)).toBe(false);
});

it.each(["local tab remains", "all other tabs moved"] as const)("dismisses Peek without activating its moved opener when %s", async scenario => {
  const local = await actions.openTab("mini://bookmarks", { activate: false });
  await peekLink(source, url);
  const preview = current();
  const opened = new Set(tabs.peek().tabs.map(t => t.id));
  const previous = owners.peek();
  try {
    owners.value = Object.fromEntries(tabs.peek().tabs
      .filter(t => t.id !== preview.id && (scenario !== "local tab remains" || t.id !== local))
      .map(t => [t.id, { at: Date.now(), instance: "other-fixture-pane" }]));
    await dismissPeek();
    expect(tabs.peek().tabs.some(t => t.id === preview.id)).toBe(false);
    expect(tabs.peek().tabs.some(t => t.id === source)).toBe(true);
    if (scenario === "local tab remains") expect(current().id).toBe(local);
    else {
      expect(current()).toMatchObject({ url: "mini://newtab", profile: preview.profile });
      expect(opened.has(current().id)).toBe(false);
    }
  } finally { owners.value = previous; }
});

it("keeps the same live page on promotion and returns to the source for a split", async () => {
  const split = vi.spyOn(actions, "splitTab").mockResolvedValue();
  await peekLink(source, url);
  const id = current().id;
  const root = document.createElement("div");
  act(() => render(h(PeekBar, { tab: current() }), root));
  expect(root.textContent).toContain("fixture.example");
  act(() => { root.querySelector<HTMLButtonElement>('[aria-label="Open preview in split pane"]')?.click(); });
  await vi.waitFor(() => expect(split).toHaveBeenCalledWith(id));
  expect(current().id).toBe(source);
  expect(tabs.peek().tabs.find(t => t.id === id)?.peek).toBeUndefined();
  act(() => render(null, root));
  await peekLink(source, url);
  const live = current();
  await keepPeek(live, false);
  expect(current().id).toBe(live.id);
  expect(current().peek).toBeUndefined();
});

it.each([false, true])("keeps only the address from the rendered preview (split: %s)", async (split) => {
  const splitCall = vi.spyOn(actions, "splitTab").mockResolvedValue();
  await peekLink(source, url);
  const previous = current();
  const next = "https://another.fixture.invalid/result";
  const root = document.createElement("div");
  try {
    act(() => render(h(PeekBar, { tab: previous }), root));
    const title = split ? "Open preview in split pane" : "Keep tab";
    const stale = [...root.querySelectorAll("button")].find(button => button.getAttribute("aria-label") === title || button.textContent?.trim() === title);
    if (!stale) throw new Error("Missing preview action");
    await act(async () => {
      const updated = dispatch({ type: "update", id: previous.id, patch: { url: next } });
      stale.click();
      await updated;
    });
    expect(current()).toMatchObject({ id: previous.id, url: next, peek: true });
    expect(splitCall).not.toHaveBeenCalled();
    await keepPeek(current(), split);
    expect(tabs.peek().tabs.find(t => t.id === previous.id)?.peek).toBeUndefined();
    expect(splitCall).toHaveBeenCalledTimes(split ? 1 : 0);
  } finally { act(() => render(null, root)); }
});

it.each(["another tab selected", "preview navigated"] as const)("does not open a split after the preview promotion changes underneath (%s)", async (change) => {
  const split = vi.spyOn(actions, "splitTab").mockResolvedValue();
  const other = await actions.openTab("https://other.invalid/", { activate: false });
  await peekLink(source, url);
  const preview = current();
  const replacement = "https://replacement.invalid/";
  const root = document.createElement("div");
  try {
    act(() => render(h(PeekBar, { tab: preview }), root));
    const button = root.querySelector<HTMLButtonElement>('[aria-label="Open preview in split pane"]');
    if (!button) throw new Error("Missing Split button");
    await act(async () => {
      button.click();
      expect(current().id).toBe(source);
      const completed = change === "another tab selected"
        ? dispatch({ type: "activate", id: other, now: Date.now() })
        : dispatch({ type: "update", id: preview.id, patch: { url: replacement } });
      await flushTabs();
      await completed;
    });
    expect(split).not.toHaveBeenCalled();
    expect(current().id).toBe(change === "another tab selected" ? other : source);
    const kept = tabs.peek().tabs.find(t => t.id === preview.id);
    expect(kept?.peek).toBeUndefined();
    expect(kept?.url).toBe(change === "preview navigated" ? replacement : url);
  } finally { act(() => render(null, root)); }
});

it.each(["unchanged", "navigated", "round trip", "new document"] as const)(
  "records only the reviewed Keep Preview visit while promotion saves (%s)", async (next) => {
    const visits = vi.spyOn(browserState, "noteVisit").mockImplementation(() => {});
    await peekLink(source, url);
    const preview = current();
    pages.value = { ...pages.value, [preview.id]: { wvId: "fixture-peek", loading: false, loadStart: 1, loadCompletion: 1 } };
    const keeping = keepPeek(preview, false);
    const changed = [];
    const replacement = "https://replacement.fixture.invalid/after";
    if (next === "navigated" || next === "round trip") {
      changed.push(dispatch({ type: "update", id: preview.id, patch: { url: replacement } }));
    }
    if (next === "round trip") changed.push(dispatch({ type: "update", id: preview.id, patch: { url } }));
    if (next === "new document") pages.value = { ...pages.value, [preview.id]: { ...pages.peek()[preview.id]!, loadStart: 2, loadCompletion: 2 } };
    await flushTabs();
    await Promise.all([keeping, ...changed]);
    expect(current()).toMatchObject({ id: preview.id, url: next === "navigated" ? replacement : url });
    expect(current().peek).toBeUndefined();
    if (next === "unchanged") expect(visits).toHaveBeenCalledExactlyOnceWith(current(), url, current().title);
    else expect(visits).not.toHaveBeenCalled();
  },
);

it.each(["same visit", "same-address reload", "address round trip"] as const)(
  "splits only the exact reviewed visit after the optimistic peek promotion (%s)", async change => {
    const split = vi.spyOn(actions, "splitTab").mockResolvedValue();
    const visits = vi.spyOn(browserState, "noteVisit").mockImplementation(() => {});
    await peekLink(source, url);
    const preview = current();
    pages.value = { ...pages.value, [preview.id]: { wvId: "fixture-peek", loading: false, loadStart: 1, loadCompletion: 1 } };
    const promotion = keepPeek(preview, true);
    expect(current().id).toBe(source);
    expect(split).not.toHaveBeenCalled();
    const updates = [];
    if (change === "same-address reload") {
      pages.value = { ...pages.value, [preview.id]: { ...pages.peek()[preview.id]!, loadStart: 2, loadCompletion: 2 } };
    } else if (change === "address round trip") {
      updates.push(dispatch({ type: "update", id: preview.id, patch: { url: "https://fixture.example/elsewhere" } }));
      updates.push(dispatch({ type: "update", id: preview.id, patch: { url } }));
    }
    await flushTabs();
    await Promise.all([promotion, ...updates]);
    const kept = tabs.peek().tabs.find(t => t.id === preview.id);
    expect(kept).toMatchObject({ id: preview.id, url, parentId: source, profile: preview.profile });
    expect(kept?.peek).toBeUndefined();
    expect(current().id).toBe(source);
    if (change === "same visit") {
      expect(split).toHaveBeenCalledExactlyOnceWith(preview.id);
      expect(visits).toHaveBeenCalledExactlyOnceWith(kept, url, kept?.title);
    } else {
      expect(split).not.toHaveBeenCalled();
      expect(visits).not.toHaveBeenCalled();
    }
  },
);

it("keeps the preview when its source closes before a stale split click", async () => {
  const split = vi.spyOn(actions, "splitTab").mockResolvedValue();
  await peekLink(source, url);
  const preview = current();
  const root = document.createElement("div");
  try {
    act(() => render(h(PeekBar, { tab: preview }), root));
    const button = root.querySelector<HTMLButtonElement>('[aria-label="Open preview in split pane"]');
    if (!button) throw new Error("Missing Split button");
    await act(async () => {
      const closed = dispatch({ type: "close", id: source });
      button.click();
      await closed;
    });
    expect(current()).toMatchObject({ id: preview.id, peek: true });
    expect(split).not.toHaveBeenCalled();
  } finally { act(() => render(null, root)); }
});

it("leaves Peek open when another pane takes its source before a retained Split click", async () => {
  const split = vi.spyOn(actions, "splitTab").mockResolvedValue();
  await peekLink(source, url);
  const preview = current();
  const root = document.createElement("div");
  const original = owners.peek();
  try {
    await act(() => render(h(PeekBar, { tab: preview }), root));
    const splitButton = root.querySelector<HTMLButtonElement>('[aria-label="Open preview in split pane"]');
    if (!splitButton) throw new Error("Missing Split button");
    expect(splitButton.disabled).toBe(false);
    await act(async () => {
      owners.value = { ...original, [source]: { instance: "other-fixture-pane", at: Date.now() } };
      splitButton.click();
      await flushTabs();
    });
    expect(current()).toMatchObject({ id: preview.id, peek: true });
    expect(split).not.toHaveBeenCalled();
    expect(splitButton.disabled).toBe(true);
    const keep = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Keep tab");
    if (!keep) throw new Error("Missing Keep tab");
    await act(async () => { keep.click(); await flushTabs(); });
    expect(current().id).toBe(preview.id);
    expect(current().peek).toBeUndefined();
  } finally { owners.value = original; act(() => render(null, root)); }
});

it("does not launch a Peek split when its source moves while promotion saves", async () => {
  const split = vi.spyOn(actions, "splitTab").mockResolvedValue();
  await peekLink(source, url);
  const preview = current();
  const original = owners.peek();
  try {
    const promotion = keepPeek(preview, true);
    expect(current().id).toBe(source);
    owners.value = { ...original, [source]: { instance: "other-fixture-pane", at: Date.now() } };
    await promotion;
    expect(tabs.peek().tabs.find(tab => tab.id === preview.id)?.peek).toBeUndefined();
    expect(split).not.toHaveBeenCalled();
  } finally { owners.value = original; }
});

it("previews a starter on Shift-click and leaves ordinary clicks alone", async () => {
  const root = document.createElement("div");
  history.value = [];
  startersHidden.value = false;
  const onOpen = vi.fn();
  act(() => render(h(StartPage, { onOpen, privateTab: false }), root));
  const starter = root.querySelector<HTMLButtonElement>(".starter-open");
  if (!starter) throw new Error("Missing starter");
  starter.click();
  expect(onOpen).toHaveBeenCalledTimes(1);
  act(() => { starter.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true })); });
  expect(current()).toMatchObject({ peek: true, parentId: source, profile: "project-test" });
  expect(onOpen).toHaveBeenCalledTimes(1);
  act(() => render(null, root));
  await dismissPeek();
});

it("replaces nested previews, keeps private identity and releases on tab switch", async () => {
  const privateId = await actions.newTab({ private: true });
  await peekLink(privateId, url);
  await peekLink(current().id, "https://second.example/");
  expect(current()).toMatchObject({ private: true, parentId: privateId });
  expect(tabs.peek().tabs.filter(t => t.peek)).toHaveLength(1);
  await dismissPeek();
  expect(current().id).toBe(privateId);
  await peekLink(privateId, url);
  await actions.activate(source);
  expect(current().id).toBe(source);
  expect(tabs.peek().tabs.some(t => t.peek)).toBe(false);
});

it("does not close a replacement Peek when an earlier preview's Close button is pressed", async () => {
  await peekLink(source, url);
  const first = current();
  const root = document.createElement("div");
  try {
    act(() => render(h(PeekBar, { tab: first }), root));
    const close = root.querySelector<HTMLButtonElement>('[aria-label="Close preview (Esc)"]');
    if (!close) throw new Error("Missing Close preview button");
    let replacementId = "";
    await act(async () => {
      const open = peekLink(first.id, "https://fixture.example/second");
      replacementId = current().id;
      close.click();
      await open;
    });
    expect(replacementId).not.toBe(first.id);
    expect(current()).toMatchObject({ id: replacementId, peek: true, url: "https://fixture.example/second" });
    act(() => render(h(PeekBar, { tab: current() }), root));
    const currentClose = root.querySelector<HTMLButtonElement>('[aria-label="Close preview (Esc)"]');
    if (!currentClose) throw new Error("Missing replacement Close preview button");
    await act(async () => { currentClose.click(); });
    expect(current().id).toBe(source);
  } finally { act(() => render(null, root)); }
});
