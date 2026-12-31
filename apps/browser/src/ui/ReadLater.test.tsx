// The Read later page: what waits, in the order chosen, marked as read or removed with an Undo, walked with the arrow keys; and its
// few rows on the new tab page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { ready as init, mini } from "../mini";
import { boot, history } from "../state";
import { KV } from "../core/types";
import type { LaterItem, LaterList } from "../core/readLater";
import { laterPrefs, laterReading, loadReadLater, readLater, setLaterPrefs } from "../readLater";
import { ReadLaterPage } from "./ReadLater";
import { StartPage } from "./Pages";

const need = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`Expected ${what} to exist.`); return v; };
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const DAY = 86_400_000;
const item = (n: number, extra: Partial<LaterItem> = {}): LaterItem => ({ id: `l${n}`, url: `https://harbour.example/${n}`, title: `Story ${n}`, addedAt: Date.now() - n * DAY, ...extra });
const seed = async (...items: LaterItem[]) => { await mini.kv.set(KV.readLater, { v: 1, items }); await act(async () => { await loadReadLater(); }); };
const stored = async () => need(await mini.kv.get<LaterList>(KV.readLater), "the stored list").items;
let root: HTMLElement;
const onOpen = vi.fn(), onOpenBackground = vi.fn(), onOpenBeside = vi.fn(), onOpenTeam = vi.fn();
const show = () => act(async () => { render(h(ReadLaterPage, { viewerId: "v", onOpen, onOpenBackground, onOpenBeside, onOpenTeam }), root); await wait(20); });
const titles = () => [...root.querySelectorAll(".rl-row .ti")].map((el) => el.textContent);
const button = (label: string) => need([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label), label);
const press = async (label: string) => { await act(async () => { const b = button(label); b.focus(); b.click(); await wait(); }); };
/** The list's own menu, and one of its lines. */
const line = (label: string) => need([...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((x) => x.textContent?.startsWith(label)), label);
const choose = async (label: string) => { await press("More for Read later"); await act(async () => { line(label).click(); await wait(); }); };
const search = () => root.querySelector<HTMLInputElement>('[aria-label="Search Read later"]');

beforeEach(async () => {
  await init(); await boot({ wipePrivate: false });
  await mini.kv.delete(KV.readLater); await mini.kv.delete(KV.readLaterPrefs);
  await act(async () => { await loadReadLater(); });
  laterPrefs.value = { closeTab: false, order: "newest" }; history.value = [];
  onOpen.mockClear(); onOpenBackground.mockClear(); onOpenBeside.mockClear();
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

describe("the way into a saved copy and back", () => {
  it("settles what was opened, and the list that took its place, only when a press asked for it", async () => {
    const proto = HTMLElement.prototype as unknown as { animate?: unknown };
    const played: string[] = [];
    proto.animate = function (this: HTMLElement) { played.push(this.className); return { cancel() {}, finish() {}, addEventListener() {} }; };
    try {
      const reader = { prefs: { theme: "auto", size: 18, width: "normal", font: "serif" }, onPrefs() {} } as never;
      await seed(item(1, { copyAt: Date.now() }));
      await act(async () => { render(h(ReadLaterPage, { viewerId: "v", reader, onOpen, onOpenTeam }), root); await wait(20); });
      expect(played).toEqual([]);
      await act(async () => { need(root.querySelector<HTMLElement>(".rl-row .lnk")).click(); await wait(); });
      expect(played.filter((c) => c === "rl-read")).toHaveLength(1);
      played.length = 0;
      await press("Back to Read later");
      expect(played).toEqual(["int"]);
    } finally { delete proto.animate; laterReading.value = {}; }
  });
});

describe("the page", () => {
  it("says how to fill an empty list, with no choices that do not apply", async () => {
    await show();
    expect(root.textContent).toContain("Nothing to read later yet");
    expect(root.textContent).toContain("Shift+B");
    expect(root.querySelector('[role="radiogroup"]')).toBeNull();
    expect(search()).toBeNull();
  });

  it("lists what waits with its site, its length when known and when it was saved", async () => {
    await seed(item(0, { minutes: 4 }), item(1), item(5, { title: "" }));
    await show();
    expect(titles()).toEqual(["Story 0", "Story 1", "harbour.example/5"]);
    const lines = [...root.querySelectorAll(".rl-row .ho")].map((el) => el.textContent);
    expect(lines.slice(0, 2)).toEqual(["harbour.example · 4 min read · Saved today", "harbour.example · Saved yesterday"]);
    expect(lines[2]).toContain("Saved 5 days ago");
    // Nothing has been read, so there is nothing to choose between.
    expect(root.querySelector('[role="radiogroup"]')).toBeNull();
  });

  it("names a link that was saved without a title once the person has been there", async () => {
    await seed(item(1, { title: "" }));
    history.value = [{ url: "https://harbour.example/1", title: "Tide tables", visitedAt: 5, by: "you" }];
    await show();
    expect(titles()).toEqual(["Tide tables"]);
  });

  it("turns the order around and remembers it", async () => {
    await seed(item(0), item(1));
    await show();
    await choose("Oldest first");
    expect(titles()).toEqual(["Story 1", "Story 0"]);
    expect(await mini.kv.get(KV.readLaterPrefs)).toEqual({ closeTab: false, order: "oldest" });
    await choose("Oldest first");
    expect(titles()).toEqual(["Story 0", "Story 1"]);
  });

  it("marks a page as read, moves focus to the next one, and takes it back with Undo", async () => {
    await seed(item(0), item(1), item(2));
    await show();
    await press("Mark as read: Story 0");
    expect(titles()).toEqual(["Story 1", "Story 2"]);
    expect(need(root.querySelector('.rl-said[role="status"]')).textContent).toContain("Marked “Story 0” as read.");
    expect((await stored())[0]?.readAt).toBeGreaterThan(0);
    // Both kinds now, so the choice is there.
    expect([...root.querySelectorAll('[role="radiogroup"][aria-label="Show"] [role="radio"]')].map((t) => t.textContent)).toEqual(["Unread", "All"]);
    await press("All");
    expect(titles()).toEqual(["Story 0", "Story 1", "Story 2"]);
    expect(root.textContent).toContain("Read today");
    await press("Undo");
    expect((await stored())[0]).not.toHaveProperty("readAt");
    expect(root.querySelector('[role="radiogroup"]')).toBeNull();
  });

  it("says when nothing waits, and still shows what was read", async () => {
    await seed(item(0));
    await show();
    await press("Mark as read: Story 0");
    expect(root.textContent).toContain("Nothing is waiting. These are the pages you have read.");
    expect(titles()).toEqual(["Story 0"]);
    await press("Mark as unread: Story 0");
    expect((await stored())[0]).not.toHaveProperty("readAt");
  });

  it("removes a page and puts it back where it was", async () => {
    await seed(item(0), item(1), item(2));
    await show();
    await press("Remove Story 1");
    expect((await stored()).map((x) => x.id)).toEqual(["l0", "l2"]);
    await press("Undo");
    expect((await stored()).map((x) => x.id)).toEqual(["l0", "l1", "l2"]);
  });

  it("opens a page in its own profile, behind this one with Ctrl or a middle click, and leaves it waiting", async () => {
    await seed(item(0, { profile: "project-harbour-1" }));
    await show();
    const link = need(root.querySelector<HTMLButtonElement>(".rl-row .lnk"));
    act(() => link.click());
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ url: "https://harbour.example/0", profile: "project-harbour-1" }));
    act(() => { link.dispatchEvent(new MouseEvent("click", { ctrlKey: true, bubbles: true })); });
    act(() => { link.dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true })); });
    expect(onOpenBackground).toHaveBeenCalledTimes(2);
    expect((await stored())[0]).not.toHaveProperty("readAt");
  });

  it("walks the pages with Up and Down", async () => {
    await seed(item(0), item(1));
    await show();
    const links = [...root.querySelectorAll<HTMLButtonElement>(".rl-row .lnk")];
    need(links[0]).focus();
    const key = (k: string) => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    key("ArrowDown");
    expect(document.activeElement).toBe(links[1]);
    key("ArrowUp");
    expect(document.activeElement).toBe(links[0]);
  });

  it("goes on at the first page that Show more brought", async () => {
    await seed(...Array.from({ length: 130 }, (_, n) => item(n)));
    await show();
    const before = titles().length;
    await press(`Show more (${130 - before} remaining)`);
    expect([titles().length, [...root.querySelectorAll(".rl-row .lnk")].indexOf(document.activeElement as Element)]).toEqual([130, before]);
  });

  it("has a search only once the list is long, and offers all pages when the unread ones hold no match", async () => {
    await seed(...Array.from({ length: 10 }, (_, n) => item(n, n === 9 ? { title: "Lighthouse keepers", readAt: Date.now() } : {})));
    await show();
    const field = need(search(), "the search");
    await act(async () => { field.value = "lighthouse"; field.dispatchEvent(new Event("input", { bubbles: true })); await wait(20); });
    expect(root.textContent).toContain("Only pages you haven’t read were searched.");
    await press("Search all pages");
    expect(titles()).toEqual(["Lighthouse keepers"]);
  });

  it("holds the choice to close the tab in its menu, off until it is ticked", async () => {
    await show();
    await press("More for Read later");
    expect(line("Close the tab").getAttribute("aria-current")).toBeNull();
    await act(async () => { line("Close the tab").click(); await wait(); });
    expect(laterPrefs.value.closeTab).toBe(true);
    expect(await mini.kv.get(KV.readLaterPrefs)).toEqual({ closeTab: true, order: "newest" });
  });

  it("offers to try again when the list cannot be read", async () => {
    await mini.kv.set(KV.readLater, "broken");
    await act(async () => { await loadReadLater(); });
    await show();
    expect(need(root.querySelector('[role="alert"]')).textContent).toBe("Couldn’t load your Read later list.");
    await mini.kv.set(KV.readLater, { v: 1, items: [item(0)] });
    await press("Try again");
    expect(titles()).toEqual(["Story 0"]);
  });
});

describe("on the new tab page", () => {
  const start = (props: Partial<Parameters<typeof StartPage>[0]> = {}) => act(async () => { render(h(StartPage, { privateTab: false, onOpen, ...props } as Parameters<typeof StartPage>[0]), root); await wait(20); });
  const names = () => [...root.querySelectorAll(".start-later-row .n")].map((el) => el.textContent);
  it("shows at most three waiting pages, only when there are some, and the way to all of them", async () => {
    await start();
    expect(root.querySelector(".start-later")).toBeNull();
    await seed(item(0, { readAt: 5 }), item(1), item(2), item(3), item(4));
    expect(names()).toEqual(["Story 1", "Story 2", "Story 3"]);
    act(() => button("See all of Read later, 4 waiting").click());
    expect(onOpen).toHaveBeenCalledWith("mini://readlater");
    act(() => setLaterPrefs({ order: "oldest" }));
    expect(names()).toEqual(["Story 4", "Story 3", "Story 2"]);
  });
  it("opens a saved copy in the same tab, and a page without one on the web", async () => {
    laterReading.value = {};
    await seed(item(1, { copyAt: 5, minutes: 8, place: { block: 2, into: 0, done: 0.5 } }), item(2));
    await start({ viewer: { id: "w", private: false, agent: false } as never });
    expect(root.querySelector(".start-later-row .d")?.textContent).toBe("harbour.example · 4 min left");
    const rows = root.querySelectorAll<HTMLElement>(".start-later-row");
    act(() => need(rows[0]).click());
    expect(onOpen).toHaveBeenLastCalledWith("mini://readlater");
    expect(laterReading.value).toEqual({ w: "l1" });
    act(() => need(rows[1]).click());
    expect(onOpen).toHaveBeenLastCalledWith("https://harbour.example/2");
  });
  it("shows none in a private or an agent's tab, nor one saved from another profile", async () => {
    await seed(item(1), item(2, { profile: "project-harbour-1" }));
    await start();
    expect(names()).toEqual(["Story 1"]);
    await start({ privateTab: true });
    expect(names()).toEqual([]);
    await start({ privateTab: false, viewer: { id: "g", private: false, agent: true } as never });
    expect(names()).toEqual([]);
    await start({ viewer: { id: "w", private: false, agent: false, profile: "project-harbour-1" } as never });
    expect(names()).toEqual(["Story 2"]);
    expect(readLater.value.items).toHaveLength(2);
  });
});
