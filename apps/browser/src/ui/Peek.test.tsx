import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { activeTab, boot, dispatch, flushTabs, history, tabs } from "../state";
import { buildEntries } from "../core/sidebar";
import { cover, owners, pages, visible } from "../pages";
import { wv, type WebviewEvent } from "../webview";
import { StartPage, startersHidden } from "./Pages";
import * as actions from "../tabActions";
import { peekFromIntent, peekLink } from "../peekLink";
import { loadReadLater, readLater } from "../readLater";
import { mini } from "../mini";
import { KV } from "../core/types";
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

it("saves a link for later from the page's own menu, only for the page in front, without opening it", async () => {
  await mini.kv.delete(KV.readLater); await loadReadLater();
  const request = { type: "webview.event", id: "origin", event: "linkLater", url } as const;
  emit({ ...request, id: "other" });
  visible.value = false;
  emit(request);
  visible.value = true;
  emit({ ...request, url: undefined });
  await new Promise((r) => setTimeout(r, 60));
  expect(readLater.peek().items).toEqual([]);
  emit(request);
  await vi.waitFor(() => { expect(readLater.peek().items.map((i) => i.url)).toEqual([url]); });
  expect(current().id).toBe(source);
  expect(tabs.peek().tabs.some((t) => t.url === url)).toBe(false);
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
  const bar = root.querySelector('[aria-label="Temporary link tab"]');
  expect(bar?.querySelector("strong")?.textContent).toBe("Temporary tab");
  expect(bar?.querySelector(".br-peek-host")?.textContent).toBe("fixture.example");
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

// A link sent by another app (Agent chat, Shift-click): a preview over the page in front, only when that is safe and plain.
const personal = async (page = "https://personal.example/") => {
  const id = await actions.openTab(page);
  pages.value = { [id]: { loading: false, wvId: "personal-page" } };
  return id;
};
const openedBy = { appId: "dev.mini.agent", id: "chat-1" };

it("peekFromIntent opens a preview over a visible personal web tab, parented to it, personal profile, with openedBy", async () => {
  const front = await personal();
  expect(await peekFromIntent(url, openedBy)).toBe(true);
  expect(current()).toMatchObject({ peek: true, parentId: front, url, openedBy });
  expect(current().profile).toBeUndefined();
  expect(current().private).toBeFalsy();
});

it("a kept preview keeps openedBy, a dismissed one leaves no tab", async () => {
  await personal();
  await peekFromIntent(url, openedBy);
  const preview = current();
  await keepPeek(preview, false);
  expect(current()).toMatchObject({ id: preview.id, openedBy });
  expect(current().peek).toBeUndefined();
  const front = await personal("https://again.example/");
  await peekFromIntent("https://fixture.example/other", openedBy);
  const second = current();
  pages.value = { ...pages.peek(), [second.id]: { loading: false, wvId: "second-preview" } };
  await dismissPeek();
  expect(tabs.peek().tabs.some(t => t.id === second.id)).toBe(false);
  expect(current().id).toBe(front);
});

it("peekFromIntent over a preview replaces it", async () => {
  const front = await personal();
  await peekFromIntent(url, openedBy);
  const first = current();
  pages.value = { ...pages.peek(), [first.id]: { loading: false, wvId: "first-preview" } };
  expect(await peekFromIntent("https://fixture.example/next", openedBy)).toBe(true);
  expect(current()).toMatchObject({ peek: true, parentId: front, url: "https://fixture.example/next" });
  expect(tabs.peek().tabs.filter(t => t.peek)).toHaveLength(1);
});

describe("peekFromIntent returns false and opens nothing", () => {
  const cases: Array<[string, () => Promise<unknown>, string?]> = [
    ["Browser not visible", async () => { await personal(); visible.value = false; }],
    ["cover on", async () => { await personal(); cover.value = true; }],
    ["page not live", async () => { const id = await personal(); pages.value = { [id]: { loading: true } }; }],
    ["private source", async () => { const id = await actions.openTab("https://private.example/", { private: true }); pages.value = { [id]: { loading: false, wvId: "p" } }; }],
    ["project-profile source", async () => { pages.value = { [source]: { loading: false, wvId: "origin" } }; }],
    ["agent source", async () => { const id = "agent-tab"; await dispatch({ type: "open", id, url: "https://agent.example/", private: false, agent: true, activate: true, now: Date.now() }); pages.value = { [id]: { loading: false, wvId: "a" } }; }],
    ["start page source", async () => { const id = await actions.openTab("mini://newtab"); pages.value = { [id]: { loading: false, wvId: "n" } }; }],
    ["another view holds the tab", async () => { const id = await personal(); owners.value = { [id]: { at: Date.now(), instance: "other-fixture-pane" } }; }],
    ["url with credentials", async () => { await personal(); return "https://user:pw@fixture.example/"; }],
    ["url over 8192", async () => { await personal(); return `https://fixture.example/${"a".repeat(8200)}`; }],
    ["not a web address", async () => { await personal(); return "javascript:void(0)"; }],
  ];
  it.each(cases)("%s", async (_name, arrange) => {
    const before = owners.peek();
    try {
      const target = (await arrange()) as string | undefined;
      const front = current().id;
      const count = tabs.peek().tabs.length;
      expect(await peekFromIntent(target || url, openedBy)).toBe(false);
      expect(tabs.peek().tabs).toHaveLength(count);
      expect(current().id).toBe(front);
    } finally { owners.value = before; cover.value = false; visible.value = true; }
  });

  it("snoozed source", async () => {
    const id = await personal();
    await dispatch({ type: "snooze", id, until: Date.now() + 60_000, now: Date.now() } as never);
    const count = tabs.peek().tabs.length;
    expect(await peekFromIntent(url, openedBy)).toBe(false);
    expect(tabs.peek().tabs).toHaveLength(count);
  });
});
