// A saved copy on the Read later page: a row opens it without the page, it comes back to where reading stopped, offers "Mark as
// read" at the end without doing it, and copes with a copy that is gone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { ready as init, mini } from "../mini";
import { boot } from "../state";
import { KV } from "../core/types";
import { laterCopyKey } from "../core/laterCopy";
import type { LaterItem, LaterList } from "../core/readLater";
import { laterPageOf, laterReading, loadReadLater } from "../readLater";
import { ReadLaterPage } from "./ReadLater";
import { DEFAULT_READER } from "./Reader";

const need = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`Expected ${what} to exist.`); return v; };
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
// One moment for every row: rows saved at different ones are listed newest first.
const SAVED = Date.now();
const row = (id: string, extra: Partial<LaterItem> = {}): LaterItem => ({ id, url: `https://harbour.example/${id}`, title: `Story ${id}`, addedAt: SAVED, minutes: 10, copyAt: 5, ...extra });
const stored = async (id: string) => need((await mini.kv.get<LaterList>(KV.readLater))?.items.find((x) => x.id === id));
const onOpen = vi.fn(), onPrefs = vi.fn();
let root: HTMLElement;
const show = (viewerPrivate = false) => act(async () => { render(h(ReadLaterPage, { viewerId: "v", viewerPrivate, reader: { prefs: DEFAULT_READER, onPrefs }, onOpenTeam: vi.fn(), onOpen }), root); await wait(20); });
const press = async (label: string) => { await act(async () => { const b = need([...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.getAttribute("aria-label") === label || x.textContent?.trim() === label), label); b.focus(); b.click(); await wait(); }); };
const openRow = (id: string) => act(async () => { need([...root.querySelectorAll<HTMLElement>(".rl-row")].find((x) => x.dataset.flipKey === id)?.querySelector<HTMLElement>(".lnk")).click(); await wait(); }).then(() => act(async () => { await wait(); }));
const reader = () => need(root.querySelector<HTMLElement>(".reader"), "the article");
/** Ten blocks of 100 px in a window of 200. */
const layOut = () => {
  const box = (el: HTMLElement, top: () => number, height: number) => { el.getBoundingClientRect = () => ({ top: top(), bottom: top() + height, height, left: 0, right: 0, width: 0, x: 0, y: top() }) as DOMRect; };
  const el = reader();
  Object.defineProperty(el, "clientHeight", { value: 200, configurable: true });
  Object.defineProperty(el, "scrollHeight", { value: 1000, configurable: true });
  box(el, () => 0, 200);
  for (const b of el.querySelectorAll<HTMLElement>("[data-b]")) box(b, () => Number(b.dataset.b) * 100 - el.scrollTop, 100);
  return el;
};
const scrollTo = (el: HTMLElement, top: number, ms = 60) => act(async () => { el.scrollTop = top; el.dispatchEvent(new Event("scroll")); await wait(ms); });

beforeEach(async () => {
  await init(); await boot({ wipePrivate: false });
  await mini.kv.delete(KV.readLaterPrefs);
  await mini.kv.set(KV.readLater, { v: 1, items: [row("a"), row("b", { copyAt: undefined }), row("c", { place: { block: 5, into: 0.5, done: 0.7 } })] });
  for (const id of ["a", "c"]) await mini.kv.set(laterCopyKey(id), { v: 1, url: `https://harbour.example/${id}`, title: `Story ${id}`, byline: "Ada", siteName: "Harbour", savedAt: Date.now(), blocks: Array.from({ length: 10 }, (_, n) => ({ t: "p", text: `Paragraph ${n}` })) });
  await act(async () => { await loadReadLater(); });
  laterReading.value = {}; onOpen.mockClear();
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

describe("reading a saved copy", () => {
  it("opens a row's copy in place, opens a row without one on the web, and says which is which", async () => {
    await show();
    const about = [...root.querySelectorAll(".rl-row .ho")].map((el) => el.textContent);
    expect(about).toEqual(["harbour.example · 10 min read · Saved today", "harbour.example · 10 min read · Saved today · Online only", "harbour.example · 3 min left · Saved today"]);
    await openRow("b");
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }));
    onOpen.mockClear();
    await openRow("a");
    expect(onOpen).not.toHaveBeenCalled();
    expect(reader().textContent).toContain("Paragraph 9");
    expect(root.textContent).toContain("Saved copy from today");
    expect(document.activeElement).toBe(reader());
    await press("Open the page");
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ url: "https://harbour.example/a" }));
    await press("Back to Read later");
    expect(root.querySelector(".reader")).toBeNull();
    expect((document.activeElement as HTMLElement).closest<HTMLElement>("[data-flip-key]")?.dataset.flipKey).toBe("a");
  });

  it("keeps the place when the person rests or leaves, and not from a private tab", async () => {
    await show();
    await openRow("a");
    await scrollTo(layOut(), 250);
    await press("Back to Read later");
    await wait(100);
    expect((await stored("a")).place).toEqual({ block: 2, into: 0.5, done: 0.313 });
    render(null, root);
    await show(true);
    await openRow("a");
    await scrollTo(layOut(), 400);
    await press("Back to Read later");
    expect((await stored("a")).place?.block).toBe(2);
  });

  it("offers Mark as read at the end, and does it only when asked", async () => {
    await show();
    await openRow("a");
    const el = layOut();
    await scrollTo(el, 300);
    expect(root.textContent).not.toContain("You reached the end.");
    await scrollTo(el, 800);
    expect(root.textContent).toContain("You reached the end.");
    expect((await stored("a")).readAt).toBeUndefined();
    await act(async () => { need(root.querySelector<HTMLButtonElement>(".rl-end-card button")).click(); await wait(100); });
    expect((await stored("a")).readAt).toBeGreaterThan(0);
    expect(root.querySelector(".rl-end")?.textContent).toBe("Marked as read.Undo");
    await press("Undo");
    expect((await stored("a")).readAt).toBeUndefined();
  });

  it("says so when the copy is gone, and stops promising it", async () => {
    await mini.kv.delete(laterCopyKey("a"));
    await show();
    await openRow("a");
    expect(root.textContent).toContain("This page has no saved copy");
    expect(await stored("a")).not.toHaveProperty("copyAt");
  });

  it("counts text picked in a copy as the saved page's, only while the copy is open", () => {
    const tab = { id: "v", url: "mini://readlater", title: "Read later" };
    expect(laterPageOf(tab)).toBe(tab);
    laterReading.value = { v: "a" };
    expect(laterPageOf(tab)).toEqual({ id: "v", url: "https://harbour.example/a", title: "Story a" });
    expect(laterPageOf({ ...tab, url: "https://x.example/" })?.url).toBe("https://x.example/");
  });

  it("marks a row as read with E from the list", async () => {
    await show();
    const link = need(root.querySelector<HTMLElement>('[data-flip-key="a"] .lnk'));
    await act(async () => { link.focus(); link.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true, cancelable: true })); await wait(); });
    expect((await stored("a")).readAt).toBeGreaterThan(0);
  });
});
