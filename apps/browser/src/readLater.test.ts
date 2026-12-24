// Read later, from the press to the stored list: the shortcut, More, the band's item, the sidebar's row and a link. What is saved,
// what is refused (private tabs, pages that are not on the web), what happens to the tab, and that no agent action reads the list.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const posted: Record<string, unknown>[] = [];
const fetchArticle = vi.hoisted(() => vi.fn());
vi.mock("./shell", async (orig) => ({ ...(await orig<typeof import("./shell")>()), postShell: (m: Record<string, unknown>) => { posted.push(m); } }));
vi.mock("./mini", async (orig) => ({ ...(await orig<typeof import("./mini")>()), standalone: false }));
const keepCopy = vi.hoisted(() => vi.fn<(id: string) => Promise<{ cut: boolean; pictures: Promise<void> } | null>>());
vi.mock("./articles", async (orig) => ({ ...(await orig<typeof import("./articles")>()), keepCopy }));
vi.mock("./pages", async (orig) => ({ ...(await orig<typeof import("./pages")>()), fetchArticle }));

import { Main } from "./ui/Main";
import { ready as init, mini } from "./mini";
import { activeTab, boot, bookmarks, dispatch, tabs } from "./state";
import { owners, pages } from "./pages";
import { closedList, loadClosed } from "./tabActions";
import { handleSidebarCommand } from "./sidebar";
import { LATER_MAX, type LaterList } from "./core/readLater";
import { KV } from "./core/types";
import { BUTTONS, PRIVATE_REFUSED, laterPrefs, learnMinutes, loadReadLater, readLater, readLaterStatus, saveLinkForLater, saveTabForLater, setLaterPrefs, waitingRow } from "./readLater";

const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const settle = (ms = 100) => act(async () => { await wait(ms); });
const need = <T>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`Expected ${what} to exist.`); return v; };
type Handler = Parameters<typeof mini.handle>[1];
const handlers = new Map<string, Handler>();
const originalUi = mini.ui;
let root: HTMLElement;
let spies: { mockRestore(): void }[] = [];
let toast: ReturnType<typeof vi.fn>, toastError: ReturnType<typeof vi.fn>;

const open = (id: string, extra: Record<string, unknown> = {}) =>
  dispatch({ type: "open", id, url: `https://${id}.example/story`, title: `Story ${id}`, now: Date.now(), ...extra } as Parameters<typeof dispatch>[0]);
const stored = () => mini.kv.get<LaterList>(KV.readLater);
const words = () => toast.mock.calls.map((c) => String(c[0]));
const commands = new Set<(c: { name: string; args?: unknown }) => void>();
/** Press a toast's button: the shell sends its words back. */
const pressToast = async (label: string) => {
  expect(toast.mock.calls.map((c) => c[1])).toContain(label);
  await act(async () => { for (const hear of [...commands]) hear({ name: "toast.action", args: { action: label } }); await wait(150); });
};
const isOpen = (id: string) => tabs.peek().tabs.some((t) => t.id === id);
const item = async (id: string) => { await act(async () => { await need(handlers.get("toolbar.item"), "the band's handler")({ id } as never, {} as never); await wait(); }); };
const band = () => {
  const m = [...posted].reverse().find((x) => x.type === "toolbar.state" && x.state);
  const s = need(m, "a toolbar state").state as { items: { id: string; title: string; disabled?: boolean }[]; menu: { id: string; label?: string }[] };
  return { item: s.items.find((i) => i.id === "readLater"), row: s.menu.find((e) => e.id === "menu:readLater") };
};
const rows = () => [...document.querySelectorAll<HTMLElement>('[aria-label="More"] [role="menuitem"]')].map((el) => el.querySelector(".t")?.textContent ?? el.textContent?.trim());
const article = (minutes: number, words = 900) => ({ url: "https://a.example/story", minutes, words, title: "", text: "", blocks: [{ t: "p" }, { t: "p" }, { t: "p" }] });

beforeEach(async () => {
  posted.length = 0; handlers.clear(); keepCopy.mockReset().mockResolvedValue(null); fetchArticle.mockReset().mockRejectedValue(new Error("no text"));
  await init(); await boot({ wipePrivate: false });
  await dispatch(...tabs.peek().tabs.map((t) => ({ type: "close", id: t.id }) as const));
  await mini.kv.set(KV.closed, []); await loadClosed();
  await mini.kv.delete(KV.readLater); await mini.kv.delete(KV.readLaterPrefs);
  owners.value = {}; pages.value = {};
  toast = vi.fn(); toastError = vi.fn();
  const handle = mini.handle.bind(mini);
  const on = mini.on.bind(mini) as (ev: string, fn: (c: never) => void) => () => void;
  spies = [vi.spyOn(mini, "on").mockImplementation(((ev: string, fn: (c: never) => void) => {
    if (ev !== "command") return on(ev, fn);
    commands.add(fn as never);
    return () => { commands.delete(fn as never); };
  }) as never), vi.spyOn(mini, "handle").mockImplementation((name: string, fn: Handler) => { handlers.set(name, fn); return handle(name, fn); })];
  Object.defineProperty(mini, "ui", { value: new Proxy(originalUi, { get: (t, f) => (f === "toast" ? toast : f === "toastError" ? toastError : Reflect.get(t, f)) }) });
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(Main, {}), root); await wait(); });
  await open("a");
  await settle();
});
afterEach(() => { render(null, root); root.remove(); for (const s of spies) s.mockRestore(); Object.defineProperty(mini, "ui", { value: originalUi }); document.body.innerHTML = ""; pages.value = {}; });

describe("saving the page in front", () => {
  it("saves with the shortcut, leaves the tab open, and offers to close it with a way back", async () => {
    await act(async () => { dispatchEvent(new KeyboardEvent("keydown", { key: "B", code: "KeyB", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); await wait(120); });
    expect(await stored()).toMatchObject({ v: 1, items: [{ url: "https://a.example/story", title: "Story a" }] });
    expect(words()).toEqual(["Saved to Read later."]);
    expect(isOpen("a")).toBe(true);
    await pressToast(BUTTONS.close());
    expect(isOpen("a")).toBe(false);
    expect(words().at(-1)).toBe("Closed “Story a”.");
    await pressToast(BUTTONS.reopen());
    expect(isOpen("a")).toBe(true);
    expect((await stored())?.items).toHaveLength(1);
  });

  it("ignores a held key and a second press while the first is still saving", async () => {
    await act(async () => { await Promise.all([saveTabForLater("a"), saveTabForLater("a")]); });
    expect(words()).toEqual(["Saved to Read later."]);
    const held = new KeyboardEvent("keydown", { key: "B", code: "KeyB", ctrlKey: true, shiftKey: true, repeat: true, bubbles: true, cancelable: true });
    await act(async () => { dispatchEvent(held); await wait(); });
    expect(held.defaultPrevented).toBe(true);
    expect(words()).toHaveLength(1);
  });

  it("does not add a bookmark, and bookmarks are left as they are", async () => {
    await act(async () => { await saveTabForLater("a"); });
    expect(bookmarks.value.items).toEqual([]);
  });

  it("closes the tab too once the person chose that, and Undo takes the whole press back", async () => {
    setLaterPrefs({ closeTab: true });
    await act(async () => { await saveTabForLater("a"); await wait(); });
    expect(isOpen("a")).toBe(false);
    expect(closedList.value.map((e) => e.tabId)).toEqual(["a"]);
    expect(words()).toEqual(["Saved to Read later and closed the tab."]);
    await pressToast(BUTTONS.reopen());
    expect(isOpen("a")).toBe(true);
    expect((await stored())?.items).toEqual([]);
  });

  it("never closes a pinned tab by itself", async () => {
    setLaterPrefs({ closeTab: true });
    await dispatch({ type: "pin", id: "a", pinned: true });
    await act(async () => { await saveTabForLater("a"); });
    expect(isOpen("a")).toBe(true);
    expect(toast).toHaveBeenLastCalledWith("Saved to Read later.");
  });

  it("does not close a tab that has gone to another page since", async () => {
    await act(async () => { await saveTabForLater("a"); });
    await dispatch({ type: "update", id: "a", patch: { url: "https://a.example/other" } });
    await pressToast(BUTTONS.close());
    expect(isOpen("a")).toBe(true);
    expect(words().at(-1)).toBe("That tab shows another page now, so it stays open.");
  });

  it("counts how long the page takes from its own text, and keeps only the number", async () => {
    pages.value = { a: { wvId: "wv1", loading: false } } as never;
    fetchArticle.mockResolvedValue({ ...article(7), text: "Harbour secrets" });
    await act(async () => { await saveTabForLater("a"); await wait(); });
    expect((await stored())?.items[0]?.minutes).toBe(7);
    expect(JSON.stringify(await stored())).not.toContain("Harbour secrets");
  });

  it("says nothing of a page that is no article, and does not ask an agent's page for its text", async () => {
    pages.value = { a: { wvId: "wv1", loading: false }, g: { wvId: "wv2", loading: false } } as never;
    fetchArticle.mockResolvedValue(article(1, 12));
    await act(async () => { await saveTabForLater("a"); await wait(); });
    expect((await stored())?.items[0]).not.toHaveProperty("minutes");
    fetchArticle.mockClear();
    await open("g", { agent: true });
    await act(async () => { await saveTabForLater("g"); });
    expect(fetchArticle).not.toHaveBeenCalled();
    expect(isOpen("g")).toBe(true);
  });

  it("refuses a private tab in a plain sentence, and stores nothing", async () => {
    await open("p", { private: true });
    await settle();
    await act(async () => { await saveTabForLater("p"); });
    expect(words()).toEqual([PRIVATE_REFUSED]);
    expect(await stored()).toBeUndefined();
    expect(waitingRow(activeTab.value)).toBeUndefined();
    learnMinutes(need(tabs.peek().tabs.find((t) => t.id === "p")), 4);
    await settle();
    expect(await stored()).toBeUndefined();
    expect(band().item?.disabled).toBe(true);
  });

  it("asks for a web page on a built-in one", async () => {
    await open("h", { url: "mini://history" });
    await act(async () => { await saveTabForLater("h"); });
    expect(words()).toEqual(["Open a web page first."]);
  });

  it("does not write over a list it cannot read, and says so", async () => {
    await mini.kv.set(KV.readLater, { v: 9, pages: ["kept"] });
    await act(async () => { await loadReadLater(); });
    expect(readLaterStatus.value).toBe("unavailable");
    await act(async () => { await saveTabForLater("a"); });
    expect(toastError).toHaveBeenCalledWith("Couldn’t save that to Read later. Check the list before trying again.");
    expect(await mini.kv.get(KV.readLater)).toEqual({ v: 9, pages: ["kept"] });
  });

  it("says when the list is full of pages still waiting", async () => {
    await mini.kv.set(KV.readLater, { v: 1, items: Array.from({ length: LATER_MAX }, (_, n) => ({ id: `l${n}`, url: `https://x.example/${n}`, title: "", addedAt: n + 1 })) });
    await act(async () => { await saveTabForLater("a"); });
    expect(String(toastError.mock.calls[0]?.[0])).toContain("Read later is full (500 pages).");
    expect((await stored())?.items).toHaveLength(LATER_MAX);
  });
});

it("names the page on a second toast with the same button, so a press never means another page", async () => {
  await open("b"); await open("c");
  for (const id of ["a", "b"]) await act(async () => { await saveTabForLater(id); });
  expect(toast.mock.calls.map((c) => c[1])).toEqual(["Close tab", "Close “Story b”"]);
  await pressToast("Close tab");
  expect([isOpen("a"), isOpen("b"), isOpen("c")]).toEqual([false, true, true]);
  await pressToast("Close “Story b”");
  expect(isOpen("b")).toBe(false);
  expect(toast.mock.calls.slice(2).map((c) => c[1])).toEqual(["Reopen tab", "Reopen “Story b”"]);
  await pressToast("Reopen tab");
  expect([isOpen("a"), isOpen("b")]).toEqual([true, false]);
});

describe("where it is offered", () => {
  it("in More: the list beside Bookmarks and the save among the page's rows, inside the budget; a page that waits offers Mark as read", async () => {
    const more = () => act(() => { need(root.querySelector<HTMLButtonElement>('.br-bar button[aria-label="More"]'), "More").click(); });
    const press = async (text: string) => { await act(async () => { need([...document.querySelectorAll<HTMLElement>('[aria-label="More"] [role="menuitem"]')].find((el) => el.textContent?.includes(text)), text).click(); await wait(); }); };
    await more();
    const at = rows();
    expect(at.indexOf("Read later")).toBe(at.indexOf("Bookmarks") + 1);
    expect(at).toContain("Read page later");
    // The zoom strip is a row of its own small buttons; the rows with words keep to about ten.
    expect(at.filter((l) => l && !["Zoom out", "Zoom in", "", "100%"].includes(l)).length).toBeLessThanOrEqual(10);
    await press("Read page later");
    expect((await stored())?.items).toHaveLength(1);
    await more();
    expect(rows()).not.toContain("Read page later");
    await press("Mark as read");
    expect((await stored())?.items[0]?.readAt).toBeGreaterThan(0);
    expect(words().at(-1)).toBe("Marked “Story a” as read.");
    await pressToast(BUTTONS.unread());
    expect((await stored())?.items[0]).not.toHaveProperty("readAt");
  });

  it("in the band's menu, which also opens the list as a page of the Browser", async () => {
    expect(band()).toMatchObject({ item: { title: "Read page later" }, row: { label: "Read later" } });
    await item("readLater");
    await settle();
    expect((await stored())?.items).toHaveLength(1);
    expect(band().item?.title).toBe("Mark as read");
    await item("menu:readLater");
    await settle(250);
    expect(activeTab.value?.url).toBe("mini://readlater");
    expect(root.querySelector("h1")?.textContent).toBe("Read later");
    expect(root.textContent).toContain("Story a");
  });

  it("in a tab's own menu, for a tab that is not in front", async () => {
    await open("b");
    setLaterPrefs({ closeTab: true });
    await act(async () => { await handleSidebarCommand("sidebar.action", { id: "a", action: "readLater" }); await wait(); });
    expect((await stored())?.items[0]?.url).toBe("https://a.example/story");
    expect(isOpen("a")).toBe(false);
    expect(toast).toHaveBeenCalledWith("Saved to Read later and closed the tab.", BUTTONS.reopen());
    expect(activeTab.value?.id).toBe("b");
    await open("p", { private: true });
    await expect(handleSidebarCommand("sidebar.action", { id: "p", action: "readLater" })).rejects.toThrow("Pages in private tabs are not saved to Read later.");
  });

  it("on a link, without opening it, and never on one in a private tab", async () => {
    const from = need(tabs.peek().tabs.find((t) => t.id === "a"));
    await act(async () => { await saveLinkForLater("https://harbour.example/tides", from); });
    expect(tabs.peek().tabs.filter((t) => t.url.includes("harbour"))).toEqual([]);
    expect(words()).toEqual(["Saved the link to Read later."]);
    await pressToast(BUTTONS.unsave());
    expect((await stored())?.items).toEqual([]);
    expect(await saveLinkForLater("https://harbour.example/tides", { ...from, private: true })).toBe(false);
    expect(await saveLinkForLater("mailto:ada@harbour.example", from)).toBe(false);
    expect((await stored())?.items).toEqual([]);
  });
});

it("is read by nothing an agent or another app can call", () => {
  // The worker answers agents, other apps, the launcher and the widgets; the agent files answer its tools. None knows the key.
  for (const file of ["worker.ts", "agent.ts", "agentActions.ts", "agentSearch.ts", "launcherScreen.ts", "widgets.ts", "core/kept.ts", "core/tabsMarkdown.ts"]) {
    expect(readFileSync(`src/${file}`, "utf8"), file).not.toMatch(/readLater/i);
  }
});

it("follows a change another Browser view made", async () => {
  await mini.kv.set(KV.readLater, { v: 1, items: [{ id: "l1", url: "https://x.example/", title: "Elsewhere", addedAt: 5 }] });
  await act(async () => { await loadReadLater(); });
  expect(readLater.value.items.map((x) => x.title)).toEqual(["Elsewhere"]);
  expect(laterPrefs.value).toEqual({ closeTab: false, order: "newest" });
});

it("with Articles on, the page is kept as well, before its tab closes, and the toast says so", async () => {
  await open("tide");
  keepCopy.mockResolvedValue({ cut: false, pictures: Promise.resolve() });
  await saveTabForLater("tide");
  expect(keepCopy).toHaveBeenCalledExactlyOnceWith("tide");
  expect(words().at(-1)).toBe("Saved to Read later. Articles keeps a copy to read without a connection.");
  setLaterPrefs({ closeTab: true });
  keepCopy.mockImplementation(async () => { await wait(40); expect(isOpen("tide")).toBe(true); return { cut: true, pictures: Promise.resolve() }; });
  await saveTabForLater("tide");
  expect(keepCopy).toHaveBeenCalledTimes(2);
  expect(isOpen("tide")).toBe(false);
});
it("an agent's tab is not copied", async () => {
  await open("tide", { agent: true });
  await saveTabForLater("tide");
  expect(keepCopy).not.toHaveBeenCalled();
});
