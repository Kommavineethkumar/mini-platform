// Gathered highlights (Labs) in Reader: a selection becomes block offsets, picking a colour keeps a highlight and draws it in the
// article and in the rail, the rail copies, shares, sends to Notes, jumps and removes; with the switch off or on a private tab
// nothing is drawn or kept.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, KV, type Settings } from "../core/types";
import type { CondenseRequest, CondenseResult } from "@mini/types";
import type { Article } from "../core/reader";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
vi.mock("../state", () => ({ settings }));
type IntentReply = { ok: boolean; status?: string; error?: { message: string } };
let reply: IntentReply | Promise<IntentReply> = { ok: true };
const sent: { intent: string; data: Record<string, unknown> }[] = [];
const opened: { app: string; view: string; slot: string; params: Record<string, unknown> }[] = [];
const listeners = new Map<string, (e: unknown) => void>();
/** Notes' capture sheet as the rail opened it ("Save to Notes"). */
const sheets = () => opened.filter((o) => o.app === "dev.mini.notes" && o.view === "capture");
const sheet = (i = 0) => (sheets()[i]?.params ?? {}) as { capture?: Record<string, unknown>; kinFrom?: string; kinPage?: string };
vi.mock("../mini", () => ({ mini: {
  kv: {}, app: { id: "dev.mini.browser" }, context: { workspace: "w1" },
  intents: { send: async (i: { intent: string; data: Record<string, unknown> }) => { sent.push(i); return reply; } },
  ui: { openView: (v: (typeof opened)[number]) => { opened.push(v); } },
  on: (name: string, fn: (e: unknown) => void) => { listeners.set(name, fn); return () => { listeners.delete(name); }; },
} }));
const toasts: string[] = [];
vi.mock("../live", () => ({ quietToast: (m: string) => toasts.push(m) }));
const copied: string[] = [];
let useClipboardImplementation = false;
vi.mock("../clipboard", async actual => {
  const { copyText } = await actual<typeof import("../clipboard")>();
  return { copyText: async (text: string, current?: () => boolean) => {
    if (useClipboardImplementation) return copyText(text, current);
    copied.push(text);
    return true;
  } };
});
const posted: Record<string, unknown>[] = [];
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: (m: Record<string, unknown>) => { posted.push(m); } }));

const { ReaderView, DEFAULT_READER } = await import("./Reader");
const { selectionParts, offsetWithin } = await import("./Highlights");
const S = await import("../highlights");
const K = await import("../kinPage");

const article: Article & { url: string } = {
  url: "https://example.com/walden",
  title: "Where I Lived",
  byline: "", siteName: "", minutes: 1, words: 30,
  text: "",
  blocks: [
    { t: "p", text: "I went to the woods because I wished to live deliberately." },
    { t: "p", text: "Our life is frittered away by detail. Simplify, simplify." },
    { t: "quote", text: "Time is but the stream I go a-fishing in." },
  ],
};

function memKv() {
  const m = new Map<string, unknown>();
  return { m, async get<T>(k: string) { return m.get(k) as T | undefined; }, async set(k: string, v: unknown) { m.set(k, structuredClone(v)); } };
}

let root: HTMLElement;
let kv: ReturnType<typeof memKv>;
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const openedPages: [string, string][] = [];
const show = async (gather: { url: string; title: string; from?: { url: string; title: string } } | undefined, a: Article & { url: string } = article, tab?: { id: string; private?: boolean; agent?: boolean; url?: string }) => {
  await act(async () => { render(h(ReaderView, { article: a, prefs: DEFAULT_READER, gather, tab, onOpenPage: (u: string, id?: string) => { openedPages.push([u, id ?? ""]); } }), root); });
  await settle();
};
const block = (i: number) => root.querySelector<HTMLElement>(`[data-b="${i}"]`)!;
const select = (i: number, start: number, end: number, j = i) => {
  const a = block(i).firstChild!, b = block(j).firstChild!;
  const r = document.createRange();
  r.setStart(a, start); r.setEnd(b, end);
  const sel = document.getSelection()!;
  sel.removeAllRanges(); sel.addRange(r);
};
const mouseup = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); }); await settle(); };
const byLabel = (label: string) => root.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
const press = async (label: string) => { await act(async () => { byLabel(label)!.click(); }); await settle(); };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  kv = memKv();
  S.resetHighlightsForTests(kv);
  settings.value = { ...DEFAULT_SETTINGS, labsGathered: true };
  reply = { ok: true }; sent.length = 0; toasts.length = 0; copied.length = 0; opened.length = 0; openedPages.length = 0;
});
afterEach(() => { render(null, root); root.remove(); document.getSelection()?.removeAllRanges(); });

describe("reading a selection", () => {
  it("counts characters through marks inside a block", () => {
    const p = document.createElement("p");
    p.innerHTML = "Our <mark>life</mark> is frittered";
    expect(offsetWithin(p, p.childNodes[2]!, 4)).toBe(12);
    expect(offsetWithin(p, p.childNodes[1]!.firstChild!, 2)).toBe(6);
    expect(offsetWithin(p, p, 2)).toBe(8);
  });

  it("gives one entry per block the selection touches, and nothing outside the article", async () => {
    await show({ url: article.url, title: article.title });
    const reader = root.querySelector<HTMLElement>(".reader")!;
    select(0, 40, 4, 1);
    expect(selectionParts(reader)).toEqual([{ block: 0, start: 40, end: 58 }, { block: 1, start: 0, end: 4 }]);
    const r = document.createRange();
    const title = root.querySelector("h1")!.firstChild!;
    r.setStart(title, 0); r.setEnd(title, 4);
    document.getSelection()!.removeAllRanges(); document.getSelection()!.addRange(r);
    expect(selectionParts(reader)).toBeNull();
  });
});

describe("with the switch on", () => {
  it("highlights a selection in the colour picked, draws it and gathers it beside the article", async () => {
    await show({ url: article.url, title: article.title });
    expect(root.querySelector(".hl-rail")!.textContent).toContain("Your highlights gather here");
    select(1, 0, 37);
    await mouseup(block(1));
    expect(root.querySelector(".hl-bar")).not.toBeNull();
    await press("Highlight blue");
    expect(root.querySelector(".hl-bar")).toBeNull();
    const mark = root.querySelector("mark.hl")!;
    expect(mark.textContent).toBe("Our life is frittered away by detail.");
    expect(mark.className).toContain("hl-blue");
    const cards = root.querySelectorAll(".hl-card");
    expect(cards).toHaveLength(1);
    expect(cards[0]!.textContent).toContain("Our life is frittered away by detail.");
    expect(root.querySelector(".hl-head")!.textContent).toContain("Highlights · 1");
    // Kept on this device, under the page's address.
    const stored = kv.m.get(KV.highlights) as Record<string, { items: unknown[] }>;
    expect(stored["https://example.com/walden"]!.items).toHaveLength(1);
  });

  it("keeps one highlight when colour buttons are clicked before the toolbar closes", async () => {
    await show({ url: article.url, title: article.title });
    select(1, 0, 8);
    await mouseup(block(1));
    const blue = byLabel("Highlight blue"), pink = byLabel("Highlight pink");
    if (!blue || !pink) throw new Error("Missing highlight colour controls");
    await act(() => { blue.click(); blue.click(); pink.click(); });
    await settle();
    const colors = () => (kv.m.get(KV.highlights) as Record<string, { items: { color: string }[] }>)[article.url]?.items.map(item => item.color);
    expect(colors()).toEqual(["blue"]);
    select(2, 0, 4);
    await mouseup(block(2));
    await press("Highlight pink");
    expect(colors()).toEqual(["blue", "pink"]);
  });

  it("keeps the newer selection and its toolbar when an older highlight finishes saving", async () => {
    await show({ url: article.url, title: article.title });
    const save = kv.set;
    let release!: () => void;
    const paused = new Promise<void>((resolve) => { release = resolve; });
    kv.set = async (key, value) => { await paused; await save(key, value); };
    try {
      select(1, 0, 8);
      await mouseup(block(1));
      await press("Highlight blue");
      select(2, 0, 4);
      await mouseup(block(2));
      expect(document.getSelection()?.toString()).toBe("Time");
      expect(byLabel("Highlight pink")).not.toBeNull();
    } finally {
      release();
      await settle();
    }
    expect(document.getSelection()?.toString()).toBe("Time");
    expect(byLabel("Highlight pink")).not.toBeNull();
    await press("Highlight pink");
    const stored = kv.m.get(KV.highlights) as Record<string, { items: { color: string }[] }>;
    expect(stored[article.url]?.items.map(item => item.color)).toEqual(["blue", "pink"]);
  });

  it("comes back when the article is read again", async () => {
    await show({ url: article.url, title: article.title });
    select(2, 0, 4); await mouseup(block(2)); await press("Highlight pink");
    render(null, root);
    S.resetHighlightsForTests(kv);
    await show({ url: `${article.url}#later`, title: article.title });
    expect(root.querySelector("mark.hl-pink")!.textContent).toBe("Time");
  });

  it("pressing a mark recolours or removes it", async () => {
    await show({ url: article.url, title: article.title });
    select(0, 0, 6); await mouseup(block(0)); await press("Highlight yellow");
    document.getSelection()!.removeAllRanges();
    await mouseup(root.querySelector("mark.hl")!);
    expect(byLabel("Make it yellow")!.getAttribute("aria-pressed")).toBe("true");
    await press("Make it green");
    expect(root.querySelector("mark.hl")!.className).toContain("hl-green");
    await mouseup(root.querySelector("mark.hl")!);
    await press("Remove highlight");
    expect(root.querySelector("mark.hl")).toBeNull();
    expect(root.querySelectorAll(".hl-card")).toHaveLength(0);
  });

  it("copies, shares and sends to Notes with the page as the source", async () => {
    await show({ url: article.url, title: article.title });
    select(0, 40, 58); await mouseup(block(0)); await press("Highlight yellow");
    select(2, 0, 4); await mouseup(block(2)); await press("Highlight green");
    const card = root.querySelector(".hl-card")!;
    await act(async () => { card.querySelector<HTMLButtonElement>('[aria-label="Copy"]')!.click(); }); await settle();
    expect(copied).toEqual(["> live deliberately."]);
    await act(async () => { card.querySelector<HTMLButtonElement>('[aria-label="Share…"]')!.click(); }); await settle();
    expect(sent[0]).toEqual({ intent: "share.text", data: { title: "Where I Lived", text: "live deliberately.", url: article.url, sourceTitle: "Where I Lived", app: "Browser" } });
    await press("Send all highlights to Notes");
    expect(sent).toHaveLength(1);
    expect(sheets()).toHaveLength(1);
    expect(sheets()[0]).toMatchObject({ slot: "pane" });
    expect(sheet().capture).toEqual({ url: article.url, title: "Where I Lived", selection: "> \u{1F7E1} live deliberately.\n\n> \u{1F7E2} Time\n\n#highlights", quoted: true, kind: "clip", app: "Browser", prefer: "clip" });
    // One highlight on its own, from its card.
    await act(async () => { card.querySelector<HTMLButtonElement>('[aria-label="Save to Notes"]')!.click(); }); await settle();
    expect(sheet(1).capture).toMatchObject({ url: article.url, title: "Where I Lived", selection: "> \u{1F7E1} live deliberately.\n\n#highlights", quoted: true, kind: "clip" });
    await press("Copy all highlights");
    expect(copied[1]).toBe("> live deliberately.\n\n> Time");
  });

  it.each(["current rail", "closed rail", "replaced page"] as const)("scopes a deferred highlight copy fallback to its original rail (%s)", async (scope) => {
    await show({ url: article.url, title: article.title });
    select(0, 40, 58); await mouseup(block(0)); await press("Highlight yellow");
    let refuse!: (reason: Error) => void;
    const platform = new Promise<void>((_resolve, reject) => { refuse = reject; });
    void platform.catch(() => {});
    const writeText = vi.fn().mockReturnValueOnce(platform);
    const fallback = vi.fn(() => true);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const command = Object.getOwnPropertyDescriptor(document, "execCommand");
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    Object.defineProperty(document, "execCommand", { value: fallback, configurable: true });
    useClipboardImplementation = true;
    try {
      await press("Copy");
      expect(writeText).toHaveBeenCalledExactlyOnceWith("> live deliberately.");
      if (scope === "closed rail") await show(undefined);
      if (scope === "replaced page") {
        const other = { ...article, title: "Replacement", url: "https://other.invalid/" };
        await show({ url: other.url, title: other.title }, other);
      }
      await act(async () => { refuse(new Error("Fixture clipboard denied")); await platform.catch(() => {}); });
      expect(fallback).toHaveBeenCalledTimes(scope === "current rail" ? 1 : 0);
      expect(toasts).toEqual(scope === "current rail" ? ["Highlight copied"] : []);
    } finally {
      useClipboardImplementation = false;
      refuse(new Error("Fixture cleanup"));
      if (command) Object.defineProperty(document, "execCommand", command); else Reflect.deleteProperty(document, "execCommand");
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard); else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("hands Notes only whole highlights, up to what its sheet keeps, and says how many did not fit", async () => {
    const { fitForSheet, NOTES_SHEET_MAX } = await import("./Highlights");
    const long = (i: number) => ({ id: `h${i}`, color: "yellow" as const, parts: [{ block: i, start: 0, end: 1, text: "x".repeat(1200) }], found: true, note: "y".repeat(500) });
    const fit = fitForSheet(Array.from({ length: 30 }, (_, i) => long(i)));
    expect(fit.count + fit.cut).toBe(30);
    expect(fit.cut).toBeGreaterThan(0);
    expect(fit.markdown.length).toBeLessThanOrEqual(NOTES_SHEET_MAX);
    expect(fit.markdown.endsWith("y".repeat(500))).toBe(true);
    expect(fitForSheet([long(0)])).toMatchObject({ count: 1, cut: 0 });
  });

  it("jumps to a highlight from its card", async () => {
    await show({ url: article.url, title: article.title });
    select(1, 0, 8); await mouseup(block(1)); await press("Highlight yellow");
    const scrolled = vi.fn();
    (root.querySelector("mark.hl") as HTMLElement).scrollIntoView = scrolled;
    await act(async () => { root.querySelector<HTMLButtonElement>(".hl-quote")!.click(); });
    expect(scrolled).toHaveBeenCalled();
    expect(root.querySelector("mark.hl")!.classList.contains("hl-flash")).toBe(true);
  });

  it.each(["kept", "another highlight arrived"] as const)("does not remove highlights after %s", async action => {
    const page = { url: article.url, title: article.title };
    await show(page);
    const add = async (block: number, text: string) => {
      await act(async () => { await S.highlight(page, [{ block, start: 0, end: text.length, text }], "yellow"); });
      await settle();
    };
    await add(0, "I went"); await add(1, "Our life");
    const button = (text: string) => must([...root.querySelectorAll("button")].find(b => b.textContent === text), `The ${text} button`);
    await act(() => button("Remove all").click());
    if (action === "kept") {
      await act(() => { const stale = button("Remove all"); button("Keep").click(); stale.click(); });
    } else {
      await add(2, "Time");
      await act(() => button("Remove all").click());
    }
    await settle();
    const expected = action === "kept" ? 2 : 3;
    expect(root.querySelectorAll(".hl-card")).toHaveLength(expected);
    expect((kv.m.get(KV.highlights) as Record<string, { items: unknown[] }>)[article.url]?.items).toHaveLength(expected);

    await act(() => button("Remove all").click()); await settle();
    await act(() => button("Remove all").click()); await settle();
    expect(root.querySelectorAll(".hl-card")).toHaveLength(0);
  });

  it("removes every highlight of the page only after asking", async () => {
    await show({ url: article.url, title: article.title });
    select(0, 0, 6); await mouseup(block(0)); await press("Highlight yellow");
    select(2, 0, 4); await mouseup(block(2)); await press("Highlight yellow");
    const btn = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Remove all");
    await act(async () => { btn()!.click(); }); await settle();
    expect(root.querySelectorAll(".hl-card")).toHaveLength(2);
    await act(async () => { btn()!.click(); }); await settle();
    expect(root.querySelectorAll(".hl-card")).toHaveLength(0);
    expect(kv.m.get(KV.highlights)).toEqual({});
  });
});

// ---------------------------------------------------------------- what this round adds

/** A stored highlight on another page, as the store keeps it. */
const kept = (url: string, title: string, items: { id: string; text: string; note?: string; color?: string }[], updatedAt = 1) => ({
  url, title, updatedAt,
  items: items.map((x, i) => ({ id: x.id, color: x.color ?? "yellow", parts: [{ block: i, start: 0, end: x.text.length, text: x.text }], at: updatedAt, ...(x.note ? { note: x.note } : {}) })),
});
const card = (i = 0) => root.querySelectorAll<HTMLElement>(".hl-card")[i];
const tab = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === name);
const must = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
const typeInto = async (el: HTMLInputElement | HTMLTextAreaElement | null, value: string) => {
  const field = must(el, "The field");
  await act(async () => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); }); await settle();
};
const key = async (el: Element | null, k: string, shiftKey = false) => {
  const target = must(el, "The field");
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true })); }); await settle();
};

it("jumps to a verbatim Gathered highlight while the Reader is shortened", async () => {
  const quote = "I went to the woods";
  const blocks = [...article.blocks, ...article.blocks.slice(1)];
  const sourceText = blocks.map(b => b.text).join("\n\n");
  const reading = { ...article, blocks, words: sourceText.split(/\s+/).length };
  const page = { url: reading.url, title: reading.title };
  const saved = { [page.url]: kept(page.url, page.title, [{ id: "keep-me", text: quote }], 5) };
  kv.m.set(KV.highlights, saved);
  const write = vi.spyOn(kv, "set");
  const short = `${quote} because I wanted to live deliberately.`;
  const condense = vi.fn(async (_req: CondenseRequest): Promise<CondenseResult> => ({
    text: short, level: "short", words: short.split(/\s+/).length, sourceWords: reading.words, unchanged: false,
  }));
  await act(() => render(h(ReaderView, {
    article: reading, prefs: DEFAULT_READER, gather: page, zoom: { condenser: { text: condense }, private: false },
  }), root));
  await settle();
  expect(root.querySelector('mark[data-hl="keep-me"]')?.textContent).toBe(quote);
  expect(condense).not.toHaveBeenCalled();

  const shortButton = must([...root.querySelectorAll<HTMLButtonElement>(".reader-zoom button")]
    .find(b => b.textContent?.trim() === "Short"), "Short button");
  await act(() => shortButton.click());
  await settle();
  expect(condense).toHaveBeenCalledExactlyOnceWith({ text: sourceText, kind: "article", level: "short", keep: [quote] });
  expect(root.querySelector(".zoom-text .zoom-sr")?.textContent).toBe(short);
  expect([...root.querySelectorAll(".zoom-keep")].map(el => el.textContent).join("")).toBe(quote);
  const jump = must(byLabel(`Jump to “${quote}”`), "jump to the kept passage");
  expect(jump.disabled).toBe(false);
  await act(() => jump.click());
  await settle();

  expect(toasts).not.toContain("That passage isn't on the page any more.");
  expect([...root.querySelectorAll(".hl-flash")].map(el => el.textContent).join("")).toBe(quote);
  expect(condense).toHaveBeenCalledTimes(1);
  expect(write).not.toHaveBeenCalled();
  expect(kv.m.get(KV.highlights)).toEqual(saved);
  expect(sent).toEqual([]);
  expect(opened).toEqual([]);
  expect(openedPages).toEqual([]);
});

it("retires the unsaved Gathered toolbar when Pinch replaces the selected source blocks", async () => {
  const blocks = [...article.blocks, ...article.blocks.slice(1)];
  const sourceText = blocks.map(b => b.text).join("\n\n");
  const reading = { ...article, blocks, words: sourceText.split(/\s+/).length };
  const page = { url: reading.url, title: reading.title };
  const result: CondenseResult = {
    text: "The writer chose to live deliberately.", level: "short", words: 6, sourceWords: reading.words, unchanged: false,
  };
  let finish!: (value: CondenseResult) => void;
  const held = new Promise<CondenseResult>(resolve => { finish = resolve; });
  const condense = vi.fn((_req: CondenseRequest) => held);
  const write = vi.spyOn(kv, "set");
  const toolbar = () => root.querySelector('[aria-label="Highlight the selection"]');
  await act(() => render(h(ReaderView, {
    article: reading, prefs: DEFAULT_READER, gather: page, zoom: { condenser: { text: condense }, private: false },
  }), root));
  await settle();
  select(0, 0, 6);
  await mouseup(block(0));
  expect(document.getSelection()?.toString()).toBe("I went");
  expect(toolbar()).not.toBeNull();
  expect(condense).not.toHaveBeenCalled();

  const pinch = new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
  Object.defineProperty(pinch, "ctrlKey", { value: true });
  await act(() => { must(root.querySelector(".reader"), "Reader").dispatchEvent(pinch); });
  await settle();
  expect(pinch.defaultPrevented).toBe(true);
  expect(condense).toHaveBeenCalledExactlyOnceWith({ text: sourceText, kind: "article", level: "short" });
  expect(root.querySelector(".zoom-pending")).not.toBeNull();
  expect(root.querySelector("[data-b]")).not.toBeNull();
  expect(toolbar()).not.toBeNull();
  await act(async () => { finish(result); await held; });
  await settle();

  expect(root.querySelector(".zoom-shrunk .zoom-sr")?.textContent).toBe(result.text);
  expect(root.querySelector("[data-b]")).toBeNull();
  const retiredToolbar = toolbar();
  const full = must([...root.querySelectorAll<HTMLButtonElement>(".reader-zoom button")]
    .find(b => b.textContent?.trim() === "Full"), "Full button");
  await act(() => full.click());
  await settle();
  select(1, 0, 8);
  await mouseup(block(1));
  expect(document.getSelection()?.toString()).toBe("Our life");
  expect(toolbar()).not.toBeNull();
  expect(condense).toHaveBeenCalledTimes(1);
  expect(write).not.toHaveBeenCalled();
  expect(kv.m.size).toBe(0);
  expect(sent).toEqual([]);
  expect(opened).toEqual([]);
  expect(openedPages).toEqual([]);
  expect(retiredToolbar).toBeNull();
});

describe("a thought beside a highlight", () => {
  it.each(["Escape", "Cancel", "Enter"] as const)("returns %s to the thought action on the exact highlight row", async (action) => {
    await show({ url: article.url, title: article.title });
    select(0, 0, 6); await mouseup(block(0)); await press("Highlight yellow");
    select(1, 0, 8); await mouseup(block(1)); await press("Highlight blue");
    const involved = must(card(1), "The second highlight");
    const opener = must(involved.querySelector<HTMLButtonElement>('[aria-label="Add a thought"]'), "Its Add a thought action");
    opener.focus();
    await act(() => opener.click()); await settle();
    const box = must(involved.querySelector("textarea"), "The thought field");
    expect(document.activeElement).toBe(box);
    await typeInto(box, "A synthetic second thought");
    if (action === "Cancel") {
      const cancel = must([...involved.querySelectorAll("button")].find(b => b.textContent === "Cancel"), "Cancel");
      cancel.focus();
      await act(() => cancel.click()); await settle();
    } else {
      await key(box, action);
    }
    expect(involved.querySelector("textarea")).toBeNull();
    const label = action === "Enter" ? "Edit thought" : "Add a thought";
    const next = must(involved.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`), label);
    expect(document.activeElement === next).toBe(true);
    expect(involved.querySelector(".hl-note")?.textContent).toBe(action === "Enter" ? "A synthetic second thought" : undefined);
  });

  it.each(["typed draft", "same-turn composition"] as const)("does not replace the current highlight thought with another row (%s)", async (kind) => {
    await show({ url: article.url, title: article.title });
    select(0, 0, 6); await mouseup(block(0)); await press("Highlight yellow");
    select(1, 0, 8); await mouseup(block(1)); await press("Highlight blue");
    const first = must(card(0), "first highlight");
    const second = must(card(1), "second highlight");
    const firstAdd = must(first.querySelector<HTMLButtonElement>('[aria-label="Add a thought"]'), "first Add");
    const secondAdd = must(second.querySelector<HTMLButtonElement>('[aria-label="Add a thought"]'), "second Add");
    await act(() => { firstAdd.click(); }); await settle();
    const draft = must(first.querySelector("textarea"), "first thought draft");
    const words = kind === "typed draft" ? "An unsaved first thought." : "中";
    const saved = structuredClone(kv.m.get(KV.highlights));
    const write = vi.spyOn(kv, "set");
    try {
      if (kind === "typed draft") {
        await typeInto(draft, words);
        await act(() => { secondAdd.focus(); secondAdd.click(); });
      } else {
        await act(() => {
          draft.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
          secondAdd.click();
          draft.value = words;
          draft.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
        });
      }
      await settle();
      expect(first.querySelector("textarea") === draft).toBe(true);
      expect(draft.value).toBe(words);
      expect(second.querySelector("textarea")).toBeNull();
      expect(root.querySelector(".hl-thought-blocked")?.textContent).toContain("Save or cancel your thought before editing another.");
      expect(document.activeElement === (kind === "typed draft" ? secondAdd : draft)).toBe(true);
      expect(kv.m.get(KV.highlights)).toEqual(saved);
      expect(write).not.toHaveBeenCalled();
      expect(openedPages).toEqual([]);
      expect(sent).toEqual([]);

      if (kind === "typed draft") {
        await key(draft, "Enter");
        expect(first.querySelector(".hl-note")?.textContent).toBe(words);
        expect(write).toHaveBeenCalledOnce();
        const edit = must(first.querySelector<HTMLButtonElement>('[aria-label="Edit thought"]'), "Edit saved first thought");
        await act(() => { edit.click(); }); await settle();
        expect(first.querySelector("textarea")?.value).toBe(words);
      } else {
        await act(() => { draft.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });
      }
      const cancel = must([...first.querySelectorAll("button")].find(b => b.textContent === "Cancel"), "Cancel thought");
      await act(() => { cancel.click(); }); await settle();
      expect(first.querySelector("textarea")).toBeNull();
      expect(root.textContent).not.toContain("Save or cancel your thought before editing another.");
      await act(() => { secondAdd.click(); }); await settle();
      expect(second.querySelector("textarea")?.value).toBe("");
      expect(write).toHaveBeenCalledTimes(kind === "typed draft" ? 1 : 0);
    } finally { write.mockRestore(); }
  });

  it("keeps deliberate newer focus when a thought save finishes", async () => {
    await show({ url: article.url, title: article.title });
    select(0, 0, 6); await mouseup(block(0)); await press("Highlight yellow");
    await press("Add a thought");
    const box = must(root.querySelector("textarea"), "The thought field");
    await typeInto(box, "A synthetic thought");
    let release!: () => void;
    const paused = new Promise<void>(resolve => { release = resolve; });
    const write = kv.set;
    kv.set = async (k, v) => { await paused; await write(k, v); };
    try {
      await key(box, "Enter");
      expect(box.readOnly).toBe(true);
      const elsewhere = must(byLabel("Copy all highlights"), "A different rail control");
      elsewhere.focus();
      release();
      await settle();
      expect(root.querySelector("textarea")).toBeNull();
      expect(card()?.querySelector(".hl-note")?.textContent).toBe("A synthetic thought");
      expect(document.activeElement === elsewhere).toBe(true);
    } finally { release(); }
  });

  it("is written in place, kept, and goes to Notes under its passage", async () => {
    await show({ url: article.url, title: article.title });
    select(0, 40, 58); await mouseup(block(0)); await press("Highlight yellow");
    await act(async () => { card()?.querySelector<HTMLButtonElement>('[aria-label="Add a thought"]')?.click(); }); await settle();
    const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your thought on this passage"]');
    await typeInto(box, "The whole book in three words. #walden");
    await key(box, "Enter");
    expect(root.querySelector("textarea")).toBeNull();
    expect(card()?.querySelector(".hl-note")?.textContent).toBe("The whole book in three words. #walden");
    const stored = kv.m.get(KV.highlights) as Record<string, { items: { note?: string }[] }>;
    expect(stored["https://example.com/walden"]?.items[0]?.note).toBe("The whole book in three words. #walden");
    await press("Send all highlights to Notes");
    expect(sheet().capture?.selection).toBe("> \u{1F7E1} live deliberately.\n\nThe whole book in three words. #walden\n\n#highlights");
  });

  it("preserves both versions when another pane edits the same thought", async () => {
    await show({ url: article.url, title: article.title });
    select(0, 40, 58); await mouseup(block(0)); await press("Highlight yellow");
    await press("Add a thought");
    const box = root.querySelector<HTMLTextAreaElement>("textarea");
    await typeInto(box, "Local draft");
    const stored = structuredClone(kv.m.get(KV.highlights)) as Record<string, { items: { note?: string }[] }>;
    stored[article.url].items[0].note = "Other pane";
    kv.m.set(KV.highlights, stored);
    await key(box, "Enter");
    expect(root.querySelector("textarea")?.value).toBe("Local draft");
    expect(kv.m.get(KV.highlights)).toEqual(stored);
    expect(root.textContent).toContain("changed in another view");
  });

  it("keeps a Browser highlight thought after storage rejects a save", async () => {
    await show({ url: article.url, title: article.title });
    select(0, 40, 58); await mouseup(block(0)); await press("Highlight yellow");
    await press("Add a thought");
    const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your thought on this passage"]');
    if (!box) throw new Error("Missing Browser thought field");
    await typeInto(box, "Keep these exact unsaved words.");
    const write = vi.spyOn(kv, "set").mockRejectedValueOnce(new Error("Synthetic storage refused the thought"));
    try {
      await key(box, "Enter");
      const retained = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your thought on this passage"]');
      expect(retained?.value).toBe("Keep these exact unsaved words.");
      expect(root.textContent).toContain("Couldn’t save this note");
      expect(write).toHaveBeenCalledTimes(1);
      await key(retained ?? null, "Enter");
      expect(write).toHaveBeenCalledTimes(2);
      expect(root.querySelector("textarea")).toBeNull();
      expect(card()?.querySelector(".hl-note")?.textContent).toBe("Keep these exact unsaved words.");
    } finally { write.mockRestore(); }
  });

  it("leaves a thought open through composing or held keys and saves the completed text", async () => {
    await show({ url: article.url, title: article.title });
    select(0, 40, 58); await mouseup(block(0)); await press("Highlight yellow");
    await press("Add a thought");
    const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your thought on this passage"]') as HTMLTextAreaElement;
    const pressKey = (name: string, init: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init });
      box.dispatchEvent(e);
      return e;
    };
    await typeInto(box, "入力中");
    await act(() => {
      box.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      expect(pressKey("Escape", { isComposing: true }).defaultPrevented).toBe(false);
      expect(pressKey("Enter").defaultPrevented).toBe(false);
      const cancel = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Cancel");
      if (!cancel) throw new Error("Missing Cancel control");
      cancel.click();
      box.dispatchEvent(new Event("compositionend", { bubbles: true }));
      pressKey("Enter", { repeat: true });
    });
    expect(root.querySelector("textarea")).toBe(box);
    expect(document.activeElement).toBe(box);
    expect(card()?.querySelector(".hl-note")).toBeNull();
    await act(() => {
      box.value = "考えがまとまった";
      box.dispatchEvent(new Event("input", { bubbles: true }));
      expect(pressKey("Enter").defaultPrevented).toBe(true);
    });
    await settle();
    expect(root.querySelector("textarea")).toBeNull();
    expect(card()?.querySelector(".hl-note")?.textContent).toBe("考えがまとまった");
    const stored = kv.m.get(KV.highlights) as Record<string, { items: { note?: string }[] }>;
    expect(stored[article.url]?.items[0]?.note).toBe("考えがまとまった");
  });

  it.each(["Cancel button", "Escape"])("keeps the saved thought when a stale save follows %s", async dismissal => {
    await show({ url: article.url, title: article.title });
    select(0, 0, 6); await mouseup(block(0)); await press("Highlight yellow");
    await press("Add a thought");
    await typeInto(root.querySelector("textarea"), "Original thought");
    await key(root.querySelector("textarea"), "Enter");
    await press("Edit thought");
    const box = root.querySelector("textarea");
    if (!box) throw new Error("Missing thought editor");
    await typeInto(box, "Discarded thought");
    const control = (label: string) => {
      const button = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
      if (!button) throw new Error(`Missing control: ${label}`);
      return button;
    };
    const save = control("Save thought");
    await act(() => {
      if (dismissal === "Cancel button") control("Cancel").click();
      else box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      save.click();
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await settle();
    expect(card()?.querySelector(".hl-note")?.textContent).toBe("Original thought");
    await press("Edit thought");
    await typeInto(root.querySelector("textarea"), "Kept thought");
    await act(() => control("Save thought").click());
    await settle();
    expect(card()?.querySelector(".hl-note")?.textContent).toBe("Kept thought");
  });

  it("Escape leaves it as it was, and an empty thought clears it", async () => {
    await show({ url: article.url, title: article.title });
    select(0, 0, 6); await mouseup(block(0)); await press("Highlight yellow");
    await act(async () => { card()?.querySelector<HTMLButtonElement>('[aria-label="Add a thought"]')?.click(); }); await settle();
    await typeInto(root.querySelector("textarea"), "first");
    await key(root.querySelector("textarea"), "Enter");
    await act(async () => { card()?.querySelector<HTMLButtonElement>('[aria-label="Edit thought"]')?.click(); }); await settle();
    expect(root.querySelector("textarea")?.value).toBe("first");
    await typeInto(root.querySelector("textarea"), "changed my mind");
    await key(root.querySelector("textarea"), "Escape");
    expect(card()?.querySelector(".hl-note")?.textContent).toBe("first");
    await act(async () => { card()?.querySelector<HTMLButtonElement>('[aria-label="Edit thought"]')?.click(); }); await settle();
    await typeInto(root.querySelector("textarea"), "  ");
    await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Save thought")?.click(); }); await settle();
    expect(card()?.querySelector(".hl-note")).toBeNull();
    expect(byLabel("Add a thought")).not.toBeNull();
  });
});

describe("asking the agent about what you gathered", () => {
  it("opens the Agent with the highlights and the article attached and the question waiting, not sent", async () => {
    await show({ url: article.url, title: article.title });
    select(1, 0, 37); await mouseup(block(1)); await press("Highlight blue");
    await press("Ask the agent about your highlights");
    expect(opened).toHaveLength(1);
    const v = must(opened[0], "The Agent view");
    expect([v.app, v.view, v.slot]).toEqual(["dev.mini.agent", "panel", "pane"]);
    expect(v.params.prompt).toBe("What ties together the passages I highlighted in “Where I Lived”?");
    expect(v.params.send).toBeUndefined();
    expect(v.params.attachments).toEqual([{ kind: "text", title: "My highlights", text: "> Our life is frittered away by detail.", url: article.url }]);
    expect(v.params.page).toEqual({ url: article.url, title: "Where I Lived", text: article.text });
  });

  it("never hands a private page over", async () => {
    const { askAgent } = await import("./Highlights");
    expect(askAgent({ prompt: "q", highlights: "> x", title: "t", private: true })).toBe(false);
    expect(opened).toHaveLength(0);
    expect(toasts).toContain("Private pages are not shared with other apps.");
  });
});

describe("gathered across your reading", () => {
  const other = "https://example.org/queues";
  beforeEach(() => {
    kv.m.set(KV.highlights, {
      [other]: kept(other, "Durable queues", [
        { id: "q1", text: "A ring buffer keeps latency flat under bursts.", note: "For the audit writer #queue" },
        { id: "q2", text: "Back pressure tells the writer to slow down." },
      ], 50),
    });
  });

  it.each(["pointer", "keyboard"] as const)("keeps a current thought when All reading is requested by %s", async (method) => {
    await show({ url: article.url, title: article.title });
    select(2, 0, 4); await mouseup(block(2)); await press("Highlight pink");
    await press("Add a thought");
    const box = must(root.querySelector("textarea"), "The thought field");
    await typeInto(box, "Keep this exact unsaved thought.");
    if (method === "pointer") await act(() => { box.dispatchEvent(new Event("compositionstart", { bubbles: true })); });
    const write = vi.spyOn(kv, "set");
    const stored = structuredClone(kv.m.get(KV.highlights));
    const requestAll = async () => {
      if (method === "pointer") {
        await act(() => must(tab("All reading"), "All reading").click());
        await settle();
      } else {
        const selected = must(tab("This page"), "This page");
        selected.focus();
        await key(selected, "ArrowRight");
      }
    };
    await requestAll();
    expect(root.querySelector("textarea")).toBe(box);
    expect(box.value).toBe("Keep this exact unsaved thought.");
    expect(tab("This page")?.getAttribute("aria-selected")).toBe("true");
    expect(root.querySelector('.hl-views [aria-live="polite"]')?.textContent).toContain("Save or cancel your thought before switching views.");
    expect(root.querySelector('input[aria-label="Search highlights"]')).toBeNull();
    if (method === "pointer") await act(() => { box.dispatchEvent(new Event("compositionend", { bubbles: true })); });
    const cancel = must([...root.querySelectorAll<HTMLButtonElement>(".hl-note-edit button")].find(b => b.textContent === "Cancel"), "Cancel");
    await act(() => cancel.click()); await settle();
    expect(root.querySelector("textarea")).toBeNull();
    expect(root.textContent).not.toContain("Save or cancel your thought before switching views.");
    await requestAll();
    expect(tab("All reading")?.getAttribute("aria-selected")).toBe("true");
    expect(root.querySelector('input[aria-label="Search highlights"]')).not.toBeNull();
    expect(write).not.toHaveBeenCalled();
    expect(kv.m.get(KV.highlights)).toEqual(stored);
    expect(sent).toEqual([]);
    expect(opened).toEqual([]);
    expect(openedPages).toEqual([]);
  });

  it("lists every page's highlights with a search, and opens another page's passage in Reader", async () => {
    await show({ url: article.url, title: article.title });
    select(2, 0, 4); await mouseup(block(2)); await press("Highlight pink");
    await act(async () => { tab("All reading")?.click(); }); await settle();
    expect(root.querySelector(".hl-rail")?.getAttribute("aria-label")).toBe("Highlights from your reading");
    const titles = [...root.querySelectorAll(".hl-page-title")].map((t) => t.textContent);
    expect(titles).toEqual(["Where I Lived", "Durable queues"]);
    expect(root.querySelector(".hl-head")?.textContent).toContain("Highlights · 3");
    await typeInto(root.querySelector<HTMLInputElement>('input[aria-label="Search highlights"]'), "#queue");
    expect([...root.querySelectorAll(".hl-page-title")].map((t) => t.textContent)).toEqual(["Durable queues"]);
    expect(root.querySelector(".hl-head")?.textContent).toContain("Highlights · 1");
    await act(async () => { byLabel("Open “A ring buffer keeps latency flat under bursts.” in Durable queues")?.click(); }); await settle();
    expect(openedPages).toEqual([[other, "q1"]]);
  });

  it("site chips with counts narrow the gathered list to one site, and press again to show every site", async () => {
    await show({ url: article.url, title: article.title });
    select(2, 0, 4); await mouseup(block(2)); await press("Highlight pink");
    await act(async () => { tab("All reading")?.click(); }); await settle();
    const chip = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find((b) => b.textContent?.startsWith(label));
    expect(chip("All sites")?.getAttribute("aria-pressed")).toBe("true");
    expect(chip("example.org")?.textContent).toContain("2");
    expect(root.querySelector(".lff-count")?.textContent).toBe("3 highlights");
    await act(async () => { chip("example.org")?.click(); }); await settle();
    expect(chip("example.org")?.getAttribute("aria-pressed")).toBe("true");
    expect([...root.querySelectorAll(".hl-page-title")].map((t) => t.textContent)).toEqual(["Durable queues"]);
    expect(root.querySelector(".lff-count")?.textContent).toBe("2 highlights");
    await act(async () => { chip("example.org")?.click(); }); await settle();
    expect(root.querySelectorAll(".hl-page-title")).toHaveLength(2);
  });


  it.each([
    ["Time", true], ["no matching phrase", true], ["no matching phrase", false],
  ] as const)("keeps the selected site through a search for %s until All sites is chosen (focused document: %s)", async (search, focused) => {
    await show({ url: article.url, title: article.title });
    select(2, 0, 4); await mouseup(block(2)); await press("Highlight pink");
    const store = structuredClone(kv.m.get(KV.highlights));
    await act(async () => { must(tab("All reading"), "All reading tab").click(); }); await settle();
    const chip = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find(b => b.textContent?.startsWith(label));
    await act(async () => { must(chip("example.org"), "example.org chip").click(); }); await settle();
    expect(chip("example.org")?.getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector(".hl-head")?.textContent).toContain("Highlights · 2");
    const box = must(root.querySelector<HTMLInputElement>('input[aria-label="Search highlights"]'), "search field");
    await typeInto(box, "writer");
    expect([...root.querySelectorAll(".hl-page-title")].map(t => t.textContent)).toEqual(["Durable queues"]);
    await press("Send these highlights to Notes");
    expect(sheets()).toHaveLength(1);
    expect(sheet().capture?.title).toBe("Highlights from example.org: writer");
    expect(sheet().capture?.selection).toContain("https://example.org");
    expect(sheet().capture?.selection).not.toContain("Where I Lived");
    opened.length = 0;

    await typeInto(box, search);
    expect(chip("example.org")?.getAttribute("aria-pressed")).toBe("true");
    expect(chip("example.org")?.querySelector(".mini-chip-n")?.textContent).toBe("0");
    expect(root.querySelector(".hl-head")?.textContent).toContain("Highlights · 0");
    expect(root.querySelector(".hl-empty")?.textContent).toContain("Choose All sites");
    expect(root.querySelector(".hl-page-title")).toBeNull();
    expect(byLabel("Send these highlights to Notes")).toBeNull();
    expect(byLabel("Ask the agent about these highlights")).toBeNull();
    expect(sheets()).toHaveLength(0);

    const all = must(chip("All sites"), "All sites while filtering");
    all.focus();
    const docFocus = focused ? null : vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try {
      await act(() => { all.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })); }); await settle();
    } finally { docFocus?.mockRestore(); }
    expect(box.value).toBe(search);
    expect(document.activeElement).toBe(focused ? box : document.body);
    if (search === "Time") {
      expect([...root.querySelectorAll(".hl-page-title")].map(t => t.textContent)).toEqual(["Where I Lived"]);
      await press("Send these highlights to Notes");
      expect(sheets()).toHaveLength(1);
      expect(sheet().capture?.title).toBe("Highlights: Time");
      expect(sheet().capture?.selection).toContain("Where I Lived");
      expect(sheet().capture?.selection).not.toContain("Durable queues");
    } else {
      expect(root.querySelector(".hl-page-title")).toBeNull();
      expect(byLabel("Send these highlights to Notes")).toBeNull();
    }
    expect(kv.m.get(KV.highlights)).toEqual(store);
    expect(sent).toEqual([]);
  });

  it("reports the full match count when All reading shows only its page cap", async () => {
    const allMatches = Array.from({ length: 41 }, (_, i) => {
      const n = i + 1;
      const url = `https://reading.invalid/${n}`;
      const title = n === 1 ? "Oldest fixture" : `Fixture ${n}`;
      return [url, kept(url, title, [{ id: `passage-${n}`, text: "A shared phrase in this passage." }], n)] as const;
    });
    const unrelated = "https://reading.invalid/unrelated";
    const snapshot = Object.fromEntries([
      ...allMatches,
      [unrelated, kept(unrelated, "Unrelated fixture", [{ id: "unrelated", text: "Something different." }], 42)],
    ]);
    kv.m.set(KV.highlights, snapshot);
    const write = vi.spyOn(kv, "set");
    const postedBefore = posted.length;
    const titles = () => [...root.querySelectorAll(".hl-page-title")].map(node => node.textContent);
    const overflow = () => root.querySelector(".hl-page + .hl-empty")?.textContent ?? null;

    await show({ url: article.url, title: article.title });
    await act(() => must(tab("All reading"), "All reading").click());
    await settle();
    expect(titles()).toHaveLength(40);
    expect(titles()[0]).toBe("Unrelated fixture");
    expect(root.querySelector(".hl-head")?.textContent).toContain("Highlights · 42");
    expect(overflow()).toBe("Showing the 40 pages marked most recently. Search to find the others.");
    const queries = () => root.querySelector<HTMLInputElement>('input[aria-label="Search highlights"]');

    await typeInto(queries(), "shared phrase");
    expect(titles()).toEqual(Array.from({ length: 40 }, (_, i) => `Fixture ${41 - i}`));
    expect(root.querySelectorAll(".hl-page .hl-card")).toHaveLength(40);
    const cappedMatchSummary = overflow();

    await typeInto(queries(), "shared phrase oldest");
    expect(titles()).toEqual(["Oldest fixture"]);
    expect(overflow()).toBeNull();
    expect(root.querySelector(".hl-head")?.textContent).toContain("Highlights · 1");
    expect(write).not.toHaveBeenCalled();
    expect(kv.m.get(KV.highlights)).toBe(snapshot);
    expect([copied.length, sent.length, opened.length, openedPages.length, posted.length - postedBefore]).toEqual([0, 0, 0, 0, 0]);
    expect(cappedMatchSummary, "distinguishes the display cap from the number of pages found").toMatch(/\b40 of 41 matching pages\b/);
  });

  it("a passage on the page you are reading glows in place instead", async () => {
    await show({ url: article.url, title: article.title });
    select(2, 0, 4); await mouseup(block(2)); await press("Highlight pink");
    await act(async () => { tab("All reading")?.click(); }); await settle();
    await act(async () => { byLabel("Jump to “Time”")?.click(); }); await settle();
    expect(root.querySelector("mark.hl")?.classList.contains("hl-flash")).toBe(true);
    expect(openedPages).toEqual([]);
  });

  it("keeps a lost quote readable without offering a dead jump from All reading", async () => {
    const local = { ...article, url: "https://gathered.fixture.invalid/current", title: "Current fixture reading" };
    const remote = "https://gathered.fixture.invalid/elsewhere";
    const lostQuote = "These words are no longer in the original.";
    const lostThought = "Keep this thought with the original quote.";
    const liveQuote = "I went to the woods";
    const remoteQuote = "An unread fixture page's saved quote";
    const snapshot = {
      [local.url]: kept(local.url, local.title, [
        { id: "live", text: liveQuote }, { id: "lost", text: lostQuote, note: lostThought },
      ], 60),
      [remote]: kept(remote, "Elsewhere fixture", [{ id: "elsewhere", text: remoteQuote }], 50),
    };
    kv.m.set(KV.highlights, snapshot);
    const read = vi.spyOn(kv, "get");
    const write = vi.spyOn(kv, "set").mockImplementation(async () => { throw new Error("No highlight writes in this fixture."); });
    const postedBefore = posted.length;
    const row = (quote: string) => must([...root.querySelectorAll<HTMLElement>(".hl-card")]
      .find(item => item.querySelector(".hl-quote")?.textContent === quote), quote);
    try {
      await show({ url: local.url, title: local.title }, local);
      // The real Reader has anchored one saved item and failed to anchor the other against the original article.
      expect(root.querySelector('mark[data-hl="live"]')?.textContent).toBe(liveQuote);
      expect(root.querySelector('mark[data-hl="lost"]')).toBeNull();
      const lostHere = row(lostQuote);
      expect(lostHere.querySelector<HTMLButtonElement>("button.hl-quote")?.disabled).toBe(true);
      expect(lostHere.querySelector(".hl-lost")?.textContent).toBe("No longer on this page");
      expect(lostHere.querySelector(".hl-note")?.textContent).toBe(lostThought);

      const all = must(tab("All reading"), "All reading");
      await act(() => { all.click(); });
      await settle();
      expect(all.getAttribute("aria-selected")).toBe("true");
      const lostThere = row(lostQuote);
      expect(lostThere.querySelector(".hl-quote")?.textContent).toBe(lostQuote);
      expect(lostThere.querySelector(".hl-note")?.textContent).toBe(lostThought);
      const liveJump = must(byLabel("Jump to “I went to the woods”"), "live jump");
      const remoteOpen = must(byLabel("Open “An unread fixture page's saved quote” in Elsewhere fixture"), "other page link");
      expect(liveJump.isConnected && !liveJump.disabled).toBe(true);
      expect(remoteOpen.isConnected && !remoteOpen.disabled).toBe(true);

      expect(read).toHaveBeenCalledWith(KV.highlights);
      expect(kv.m.get(KV.highlights)).toBe(snapshot);
      expect(write).not.toHaveBeenCalled();
      expect([openedPages.length, sent.length, opened.length, copied.length, toasts.length, posted.length - postedBefore]).toEqual([0, 0, 0, 0, 0, 0]);
      const lostJump = lostThere.querySelector<HTMLButtonElement>("button.hl-quote");
      expect({
        enabled: !!lostJump && !lostJump.disabled && lostJump.getAttribute("aria-disabled") !== "true",
        promisesJump: [lostJump?.getAttribute("aria-label"), lostJump?.title].some(label => /^Jump to\b/i.test(label ?? "")),
      }).toEqual({ enabled: false, promisesJump: false });
    } finally {
      read.mockRestore();
      write.mockRestore();
    }
  });

  it("sends what the search found to Notes as one note that keeps each source, and to the Agent", async () => {
    await show({ url: article.url, title: article.title });
    await act(async () => { tab("All reading")?.click(); }); await settle();
    await typeInto(root.querySelector<HTMLInputElement>('input[aria-label="Search highlights"]'), "writer");
    await press("Send these highlights to Notes");
    expect(sent).toHaveLength(0);
    expect(sheet().capture?.title).toBe("Highlights: writer");
    expect(sheet().capture).not.toHaveProperty("url");
    expect(sheet().capture?.selection).toBe([
      "## Durable queues", other, "",
      "> \u{1F7E1} A ring buffer keeps latency flat under bursts.", "", "For the audit writer #queue", "",
      "> \u{1F7E1} Back pressure tells the writer to slow down.", "", "#highlights",
    ].join("\n"));
    opened.length = 0;
    await press("Ask the agent about these highlights");
    expect(opened[0]?.params.prompt).toBe("What do the passages I gathered about “writer” say, and where do they disagree?");
    expect((opened[0]?.params.attachments as { title: string }[] | undefined)?.[0]?.title).toBe("My highlights from 1 page");
    expect(opened[0]?.params.page).toBeUndefined();
  });

  it("brings back passages from other pages that this article touches", async () => {
    const queues: Article & { url: string } = {
      ...article, url: "https://news.example/audit", title: "An audit queue that never drops a write",
      blocks: [
        { t: "p", text: "Put a ring buffer in front of the disk so latency stays flat." },
        { t: "p", text: "When the buffer fills, back pressure slows the writer instead of dropping entries." },
      ],
    };
    await show({ url: queues.url, title: queues.title }, queues);
    const echoes = must(root.querySelector('[aria-label="From your other reading"]'), "From your other reading");
    expect(echoes.textContent).toContain("A ring buffer keeps latency flat under bursts.");
    expect(echoes.textContent).toContain("Durable queues · Shares");
    await act(async () => { echoes.querySelector<HTMLButtonElement>(".hl-quote")?.click(); }); await settle();
    expect(openedPages[0]?.[0]).toBe(other);
  });

  it("shows nothing from other reading on an article about something else", async () => {
    await show({ url: article.url, title: article.title });
    expect(root.querySelector('[aria-label="From your other reading"]')).toBeNull();
  });

  it("scrolls to the passage once Reader opens on the page it was opened for", async () => {
    kv.m.set(KV.highlights, { [article.url]: kept(article.url, article.title, [{ id: "t1", text: "I went to the woods" }], 5) });
    S.requestJump(`${article.url}#frag`, "t1");
    await show({ url: article.url, title: article.title });
    expect(root.querySelector('mark[data-hl="t1"]')?.classList.contains("hl-flash")).toBe(true);
    expect(S.pendingJump.value).toBeNull();
  });

  it("says so when that passage is no longer in the article", async () => {
    kv.m.set(KV.highlights, { [article.url]: kept(article.url, article.title, [{ id: "gone", text: "Words the article lost" }], 5) });
    S.requestJump(article.url, "gone");
    await show({ url: article.url, title: article.title });
    expect(toasts).toContain("That passage isn't on the page any more.");
  });

  it.each(["opening Reader", "another view’s earlier save"] as const)(
    "keeps the newer cross-view highlight after a slow read from %s", async why => {
      const earlier = { [article.url]: kept(article.url, article.title, [{ id: "older-snapshot", text: "I went to the woods" }], 1) };
      const newer = { [article.url]: kept(article.url, article.title, [{ id: "latest-saved", text: "Our life is frittered", note: "Keep the newer thought" }], 2) };
      let release!: (value: typeof earlier) => void;
      const held = new Promise<typeof earlier>(resolve => { release = resolve; });
      const notify = () => must(listeners.get("storage.changed"), "The storage listener")({
        appId: "dev.mini.browser", workspace: "w1", key: KV.highlights,
      });
      if (why !== "opening Reader") await show({ url: article.url, title: article.title });
      const read = vi.spyOn(kv, "get").mockReturnValueOnce(held);
      try {
        if (why === "opening Reader") await show({ url: article.url, title: article.title });
        else await act(notify);
        expect(read).toHaveBeenCalledWith(KV.highlights);
        kv.m.set(KV.highlights, newer);
        await act(notify); await settle();
        expect(root.querySelector('mark[data-hl="latest-saved"]')).not.toBeNull();
        expect(root.textContent).toContain("Keep the newer thought");

        await act(async () => { release(earlier); await held; });
        expect(root.querySelector('mark[data-hl="latest-saved"]')).not.toBeNull();
        expect(root.querySelector('mark[data-hl="older-snapshot"]')).toBeNull();
        expect(root.textContent).toContain("Keep the newer thought");
        expect(kv.m.get(KV.highlights)).toEqual(newer);
      } finally { release(earlier); read.mockRestore(); }
    },
  );

  it("keeps a freshly saved local thought when the earlier sync read arrives late", async () => {
    const page = { url: article.url, title: article.title };
    const previous = { [page.url]: kept(page.url, page.title, [{ id: "original-mark", text: "I went to the woods", note: "Earlier copy" }], 1) };
    kv.m.set(KV.highlights, previous);
    await show(page);
    const thought = () => root.querySelector(".hl-note")?.textContent;
    expect(thought()).toBe("Earlier copy");

    let release!: (value: typeof previous) => void;
    const held = new Promise<typeof previous>(resolve => { release = resolve; });
    const get = vi.spyOn(kv, "get").mockReturnValueOnce(held);
    const notify = () => must(listeners.get("storage.changed"), "The storage listener")({
      appId: "dev.mini.browser", workspace: "w1", key: KV.highlights,
    });
    try {
      await act(notify);
      expect(get).toHaveBeenCalledWith(KV.highlights);
      await press("Edit thought");
      const box = must(root.querySelector("textarea"), "The thought field");
      await typeInto(box, "Confirmed new local thought");
      await key(box, "Enter"); await settle();
      expect(thought()).toBe("Confirmed new local thought");
      const confirmed = kv.m.get(KV.highlights);
      expect(JSON.stringify(confirmed)).toContain("Confirmed new local thought");

      await act(async () => { release(previous); await held; });
      expect(thought()).toBe("Confirmed new local thought");
      expect(kv.m.get(KV.highlights)).toEqual(confirmed);

      // A genuinely later independent sync still updates the visible thought.
      kv.m.set(KV.highlights, { [page.url]: kept(page.url, page.title, [{ id: "original-mark", text: "I went to the woods", note: "Confirmed in the other pane next" }], 3) });
      await act(notify); await settle();
      expect(thought()).toBe("Confirmed in the other pane next");
    } finally { release(previous); get.mockRestore(); }
  });

  it("shows marks another Browser view made, without reopening Reader", async () => {
    await show({ url: article.url, title: article.title });
    kv.m.set(KV.highlights, { ...(kv.m.get(KV.highlights) as object), [article.url]: kept(article.url, article.title, [{ id: "x1", text: "I went to the woods" }], 60) });
    await act(async () => { must(listeners.get("storage.changed"), "The storage listener")({ appId: "dev.mini.browser", workspace: "w1", key: KV.highlights }); }); await settle();
    expect(root.querySelector('mark[data-hl="x1"]')).not.toBeNull();
    kv.m.set(KV.highlights, {});
    await act(async () => { must(listeners.get("storage.changed"), "The storage listener")({ appId: "dev.mini.other", workspace: "w1", key: KV.highlights }); }); await settle();
    expect(root.querySelector('mark[data-hl="x1"]')).not.toBeNull();
  });
});

describe("with the switch off, or a private tab", () => {
  it("draws no rail or marks and keeps nothing", async () => {
    await show(undefined);
    expect(root.querySelector(".hl-rail")).toBeNull();
    select(1, 0, 8); await mouseup(block(1));
    expect(root.querySelector(".hl-bar")).toBeNull();
    expect(kv.m.size).toBe(0);
  });

  it("the store refuses a highlight while the switch is off or the page is private", async () => {
    const parts = [{ block: 0, start: 0, end: 6, text: "I went" }];
    expect(await S.highlight({ url: article.url, title: "", private: true }, parts, "yellow")).toBeNull();
    settings.value = { ...DEFAULT_SETTINGS };
    expect(await S.highlight({ url: article.url, title: "" }, parts, "yellow")).toBeNull();
    expect(kv.m.size).toBe(0);
  });
});

// ---------------------------------------------------------------- recolouring from the keyboard, and where a page came from

describe("recolouring a highlight from the keyboard", () => {
  const status = () => root.querySelector('.hl-rail [role="status"]')?.textContent;
  const quote = () => must(card()?.querySelector<HTMLButtonElement>(".hl-quote"), "The passage in the rail");

  it.each(["replaced article", "different tab with the same article", "current rail"] as const)(
    "keeps deferred recolor feedback in its original rail (%s)", async (target) => {
      const first = { id: "first-tab", url: article.url };
      await show({ url: article.url, title: article.title }, article, first);
      select(1, 0, 8); await mouseup(block(1)); await press("Highlight yellow");
      toasts.length = 0;
      const originalSet = kv.set;
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const refused = target !== "replaced article";
      const save = vi.spyOn(kv, "set").mockImplementationOnce(async (key, value) => {
        await gate;
        if (refused) throw new Error("Fixture color save refused");
        await originalSet(key, value);
      });
      try {
        quote().focus();
        await key(quote(), "2");
        expect(save).toHaveBeenCalledOnce();
        if (target === "replaced article") {
          const other = { ...article, title: "Other article", url: "https://other.invalid/" };
          await show({ url: other.url, title: other.title }, other, { id: "other-tab", url: other.url });
        } else if (target !== "current rail") {
          await show({ url: article.url, title: article.title }, article, { ...first, id: "other-tab" });
        }
        release();
        await settle();

        const color = (kv.m.get(KV.highlights) as Record<string, { items: { color: string }[] }>)[article.url]?.items[0]?.color;
        expect(color).toBe(refused ? "yellow" : "blue");
        expect(save).toHaveBeenCalledOnce();
        expect(status()).toBe(target === "current rail" ? "Couldn't change the colour" : "");
        expect(toasts).toEqual(target === "current rail" ? ["Fixture color save refused"] : []);
      } finally {
        release();
        save.mockRestore();
      }
    },
  );

  it("focus a passage in the rail, then 1 to 4 pick a colour and C steps on; the new colour is said out loud", async () => {
    await show({ url: article.url, title: article.title });
    select(1, 0, 8); await mouseup(block(1)); await press("Highlight yellow");
    expect(quote().getAttribute("aria-keyshortcuts")).toBe("1 2 3 4 C Shift+C");
    const hint = must(root.querySelector(`[id="${quote().getAttribute("aria-describedby")}"]`), "The keyboard hint");
    expect(hint.textContent).toBe("Press 1 to 4 for yellow, blue, pink or green, or C for the next colour.");
    quote().focus();
    await key(quote(), "3");
    expect(root.querySelector("mark.hl")?.className).toContain("hl-pink");
    expect(card()?.className).toContain("hl-pink");
    expect(status()).toBe("Pink highlight");
    expect((kv.m.get(KV.highlights) as Record<string, { items: { color: string }[] }>)[article.url]?.items[0]?.color).toBe("pink");
    await key(quote(), "c");
    expect(root.querySelector("mark.hl")?.className).toContain("hl-green");
    expect(status()).toBe("Green highlight");
    await key(quote(), "C", true);
    expect(root.querySelector("mark.hl")?.className).toContain("hl-pink");
    // The same colour again is said, not saved; focus stays on the passage the whole time.
    await key(quote(), "3");
    expect(status()).toBe("Already pink");
    expect(document.activeElement).toBe(quote());
  });

  it.each([
    [["c", "c"], "pink", "Pink highlight"],
    [["3", "1"], "yellow", "Yellow highlight"],
  ] as const)("saves rapid colour shortcuts %j in order", async (keys, color, announcement) => {
    await show({ url: article.url, title: article.title });
    select(1, 0, 8); await mouseup(block(1)); await press("Highlight yellow");
    const passage = quote();
    passage.focus();
    await act(() => {
      for (const key of keys) passage.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
    await settle();
    expect(root.querySelector("mark.hl")?.className).toContain(`hl-${color}`);
    expect(status()).toBe(announcement);
    expect((kv.m.get(KV.highlights) as Record<string, { items: { color: string }[] }>)[article.url]?.items[0]?.color).toBe(color);
    expect(document.activeElement).toBe(quote());
  });

  it("steps colour once for a held shortcut and once for a fresh press", async () => {
    await show({ url: article.url, title: article.title });
    select(1, 0, 8); await mouseup(block(1)); await press("Highlight yellow");
    const passage = quote();
    passage.focus();
    await act(() => {
      for (const repeat of [false, true, true]) {
        const event = new KeyboardEvent("keydown", { key: "c", repeat, bubbles: true, cancelable: true });
        passage.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
      }
    });
    await settle();
    const savedColor = () => (kv.m.get(KV.highlights) as Record<string, { items: { color: string }[] }>)[article.url]?.items[0]?.color;
    expect(savedColor()).toBe("blue");
    expect(status()).toBe("Blue highlight");
    expect(document.activeElement).toBe(passage);

    await key(quote(), "c");
    expect(savedColor()).toBe("pink");
    expect(status()).toBe("Pink highlight");
  });

  it("other keys do nothing, and Enter still jumps to the passage", async () => {
    await show({ url: article.url, title: article.title });
    select(1, 0, 8); await mouseup(block(1)); await press("Highlight blue");
    await key(quote(), "x");
    await key(quote(), "7");
    await act(async () => { quote().dispatchEvent(new KeyboardEvent("keydown", { key: "2", ctrlKey: true, bubbles: true })); }); await settle();
    expect(root.querySelector("mark.hl")?.className).toContain("hl-blue");
    expect(status()).toBe("");
  });

  it("recolours a passage kept on another page from All reading", async () => {
    const other = "https://example.org/queues";
    kv.m.set(KV.highlights, { [other]: kept(other, "Durable queues", [{ id: "q1", text: "A ring buffer keeps latency flat." }], 50) });
    await show({ url: article.url, title: article.title });
    await act(async () => { tab("All reading")?.click(); }); await settle();
    await key(byLabel("Open “A ring buffer keeps latency flat.” in Durable queues"), "2");
    expect((kv.m.get(KV.highlights) as Record<string, { items: { color: string }[] }>)[other]?.items[0]?.color).toBe("blue");
    expect(root.querySelector(".hl-card")?.className).toContain("hl-blue");
    expect(status()).toBe("Blue highlight");
    expect(openedPages).toEqual([]);
  });
});

describe("where a gathered page came from", () => {
  const from = { url: "https://example.org/ring-buffers", title: "Ring buffers" };
  const source = () => root.querySelector(".hl-from");

  it("is kept with the page's first highlight and shown on it, a press opening that page", async () => {
    await show({ url: article.url, title: article.title, from });
    expect(source()).toBeNull(); // nothing marked yet, nothing kept
    select(2, 0, 4); await mouseup(block(2)); await press("Highlight green");
    expect(source()?.textContent).toBe("Opened from Ring buffers");
    expect((kv.m.get(KV.highlights) as Record<string, { from?: unknown }>)[article.url]?.from).toEqual(from);
    await press("Open Ring buffers, the page this one was opened from");
    expect(openedPages).toEqual([[from.url, ""]]);
  });

  it("is shown on the page in All reading, and stays after the tab that opened it is gone", async () => {
    const other = "https://example.org/queues";
    kv.m.set(KV.highlights, { [other]: { ...kept(other, "Durable queues", [{ id: "q1", text: "Back pressure." }], 50), from: { url: "https://news.example/", title: "" } } });
    await show({ url: article.url, title: article.title });
    await act(async () => { tab("All reading")?.click(); }); await settle();
    const page = must(root.querySelector('[aria-label="Durable queues"]'), "The kept page");
    expect(page.querySelector(".hl-from")?.textContent).toBe("Opened from news.example");
    await act(async () => { page.querySelector<HTMLButtonElement>("button.hl-from-link")?.click(); }); await settle();
    expect(openedPages).toEqual([["https://news.example/", ""]]);
  });

  it("is not kept when unknown, nor from a private tab", async () => {
    await show({ url: article.url, title: article.title });
    select(2, 0, 4); await mouseup(block(2)); await press("Highlight green");
    expect(source()).toBeNull();
    expect(await S.highlight({ url: "https://example.com/p", title: "", private: true, from }, [{ block: 0, start: 0, end: 6, text: "I went" }], "yellow")).toBeNull();
    expect(Object.keys(kv.m.get(KV.highlights) as object)).toEqual([article.url]);
  });
});

describe("what Kin knows about the page (Found in, Cited in)", () => {
  const lines = () => [...root.querySelectorAll<HTMLElement>(".hl-kin")].map((el) => el.textContent);
  const said = { tabId: "t1", rows: [{ ref: "k1", rel: "found", title: "Ring buffers" }, { ref: "k2", rel: "cites", title: "Queue notes" }] };
  beforeEach(() => { posted.length = 0; K.kinPage.value = K.parseKinPage(said); });
  afterEach(() => { K.kinPage.value = { tabId: null, rows: [] }; });

  it("shows the shell's lines for the tab in front, and a press asks the shell to open that chat or note", async () => {
    await show({ url: article.url, title: article.title }, article, { id: "t1" });
    expect(lines()).toEqual(["Found in Ring buffers", "Cited in Queue notes"]);
    await press("Open Ring buffers, the chat that found this page");
    await press("Open Queue notes, the note that cites this page");
    expect(posted).toEqual([{ type: "kin.open", tabId: "t1", ref: "k1" }, { type: "kin.open", tabId: "t1", ref: "k2" }]);
    expect(kv.m.get(KV.highlights)).toBeUndefined(); // nothing of it is kept
  });

  it("is shown on this page only, not on the other pages in All reading", async () => {
    const other = "https://example.org/queues";
    kv.m.set(KV.highlights, { [other]: kept(other, "Durable queues", [{ id: "q1", text: "Back pressure." }], 50) });
    await show({ url: article.url, title: article.title }, article, { id: "t1" });
    expect(lines()).toHaveLength(2);
    await act(async () => { must(tab("All reading"), "All reading").click(); }); await settle();
    must(root.querySelector('[aria-label="Durable queues"]'), "The kept page");
    expect(lines()).toEqual([]);
  });

  it("shows nothing for another tab, a private or agent-driven tab, or without a tab", async () => {
    for (const t of [{ id: "t2" }, { id: "t1", private: true }, { id: "t1", agent: true }, undefined]) {
      await show({ url: article.url, title: article.title }, article, t);
      expect(lines()).toEqual([]);
    }
    await show({ url: article.url, title: article.title, private: true } as never, article, { id: "t1" });
    expect(lines()).toEqual([]);
    expect(posted).toEqual([]);
  });

  // Kin `cites`: "Send all highlights to Notes" names the tab in front and its page, as "Save page to Notes" does
  // (core/kinCited.ts `citedHighlightsOf`), only while that tab still shows this page.
  const seed = () => kv.m.set(KV.highlights, { [article.url]: kept(article.url, article.title, [{ id: "h1", text: "I went" }], 5) });
  const stored = () => JSON.stringify(kv.m.get(KV.highlights));

  it("a note of this page's highlights cites the tab in front and its page", async () => {
    seed();
    const before = stored();
    await show({ url: article.url, title: article.title }, article, { id: "t1", url: article.url });
    await press("Send all highlights to Notes");
    expect(sheets()).toHaveLength(1);
    expect(sheet()).toMatchObject({
      capture: { title: "Where I Lived", selection: "> \u{1F7E1} I went\n\n#highlights", url: article.url },
      kinFrom: "t1", kinPage: "https://example.com/walden",
    });
    expect(stored()).toBe(before); // nothing is added to the stored highlights
  });

  it("names no tab or page for an agent-driven or private tab, a tab on another page, or no tab, and sends nothing for a private page", async () => {
    seed();
    const cases: [{ url: string; title: string; private?: boolean }, { id: string; private?: boolean; agent?: boolean; url?: string } | undefined][] = [
      [{ url: article.url, title: article.title }, { id: "t1", agent: true, url: article.url }],
      [{ url: article.url, title: article.title }, { id: "t1", private: true, url: article.url }],
      [{ url: article.url, title: article.title }, { id: "t1", url: "https://example.com/elsewhere" }],
      [{ url: article.url, title: article.title }, undefined],
      [{ url: article.url, title: article.title }, { id: "t1" }],
    ];
    for (const [page, t] of cases) {
      opened.length = 0;
      await show(page as never, article, t);
      await press("Send all highlights to Notes");
      expect(sheets()).toHaveLength(1);
      expect(sheet().capture).toMatchObject({ title: "Where I Lived", url: article.url });
      expect(sheet()).not.toHaveProperty("kinFrom");
      expect(sheet()).not.toHaveProperty("kinPage");
    }
    // A private page's highlights are not sent to Notes at all (main's send guard, fix(browser) 32bf3663b).
    opened.length = 0;
    await show({ url: article.url, title: article.title, private: true } as never, article, { id: "t1", url: article.url });
    await press("Send all highlights to Notes");
    expect(sheets()).toHaveLength(0);
  });

  it("All reading's send names no tab: many pages, no one tab", async () => {
    const other = "https://example.org/queues";
    kv.m.set(KV.highlights, {
      [article.url]: kept(article.url, article.title, [{ id: "h1", text: "I went" }], 5),
      [other]: kept(other, "Durable queues", [{ id: "q1", text: "Back pressure." }], 50),
    });
    const before = stored();
    await show({ url: article.url, title: article.title }, article, { id: "t1", url: article.url });
    await act(async () => { must(tab("All reading"), "All reading").click(); }); await settle();
    await press("Send these highlights to Notes");
    expect(sheets()).toHaveLength(1);
    expect(sheet()).not.toHaveProperty("kinFrom");
    expect(sheet()).not.toHaveProperty("kinPage");
    expect(stored()).toBe(before);
  });
});

it("keeps an unsaved thought recoverable when an accepted refresh removes its highlight", async () => {
  const page = { url: article.url, title: article.title };
  const originalQuote = "I went to the woods";
  const siblingQuote = "Our life is frittered";
  const siblingNote = "Existing sibling thought";
  const draft = "Keep these exact unsaved words.";
  const original = kept(page.url, page.title, [
    { id: "retired-fixture", text: originalQuote },
    { id: "sibling-fixture", text: siblingQuote, note: siblingNote },
  ], 1);
  const newer = { ...original, updatedAt: 2, items: original.items.filter(item => item.id !== "retired-fixture") };
  const read = vi.spyOn(kv, "get").mockResolvedValueOnce({ [page.url]: original }).mockResolvedValueOnce({ [page.url]: newer });
  const write = vi.spyOn(kv, "set");
  const postedBefore = posted.length;
  const outside = document.body.appendChild(document.createElement("button"));
  const rowFor = (quote: string) => [...root.querySelectorAll(".hl-card")].find(node =>
    node.querySelector(".hl-quote")?.textContent === quote);
  const hasDraft = (el: Element) => el.textContent?.includes(draft) === true ||
    [...el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input:not([type="hidden"])')].some(field => field.value === draft);
  try {
    await show(page);
    expect(root.querySelector('mark[data-hl="retired-fixture"]')).not.toBeNull();
    const owner = must(rowFor(originalQuote), "The original highlight");
    const add = must(owner.querySelector<HTMLButtonElement>('button[aria-label="Add a thought"]'), "The original thought editor opener");
    await act(() => { add.click(); });
    await settle();
    const input = must(owner.querySelector("textarea"), "The original thought editor");
    await typeInto(input, draft);
    expect(input.value).toBe(draft);
    expect(hasDraft(must(rowFor(siblingQuote), "The other highlight"))).toBe(false);

    outside.focus();
    const notify = must(listeners.get("storage.changed"), "The in-memory storage listener");
    await act(() => { notify({ appId: "dev.mini.browser", workspace: "w1", key: KV.highlights }); });
    await settle();

    expect(S.highlightStore.peek()[page.url]?.items.map(item => item.id)).toEqual(["sibling-fixture"]);
    expect(root.querySelector('mark[data-hl="retired-fixture"]')).toBeNull();
    const sibling = must(rowFor(siblingQuote), "The accepted surviving highlight");
    expect(sibling.textContent).toContain(siblingNote);
    expect(hasDraft(sibling)).toBe(false);
    expect(document.activeElement).toBe(outside);
    expect(read.mock.calls).toEqual([[KV.highlights], [KV.highlights]]);
    expect(write).not.toHaveBeenCalled();
    expect([copied.length, sent.length, opened.length, openedPages.length, posted.length - postedBefore]).toEqual([0, 0, 0, 0, 0]);
    expect(hasDraft(root), "keep the original unsaved text recoverable without moving it to the other highlight").toBe(true);
    const recovery = must(root.querySelector('section[aria-label="Unsaved thought from a removed highlight"]'), "The local draft recovery");
    expect(recovery.textContent).toContain(originalQuote);
    expect(recovery.textContent).toContain(draft);
    expect([...recovery.querySelectorAll("button")].map(button => button.textContent)).toEqual(["Discard draft"]);

    const another = { ...article, url: "https://other.fixture.invalid/local-reader", title: "Another fixture" };
    await show({ url: another.url, title: another.title }, another, { id: "another-fixture" });
    expect(hasDraft(root)).toBe(false);
    await show(page);
    expect(hasDraft(root)).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect([copied.length, sent.length, opened.length, openedPages.length, posted.length - postedBefore]).toEqual([0, 0, 0, 0, 0]);
  } finally {
    outside.remove();
    read.mockRestore();
    write.mockRestore();
  }
});

describe("reopening a conflicted highlight note", () => {
  it.each(["changed", "removed", "changed with a failed refresh"] as const)("refreshes storage after cancelling an editor for a %s highlight", async (remote) => {
    await show({ url: article.url, title: article.title });
    select(0, 40, 58); await mouseup(block(0)); await press("Highlight yellow");
    await press("Add a thought");
    await typeInto(root.querySelector("textarea"), "A local draft to copy");
    const saved = structuredClone(kv.m.get(KV.highlights)) as Record<string, { items: { note?: string }[] }>;
    if (remote !== "removed") saved[article.url].items[0].note = "Other pane's version";
    else delete saved[article.url];
    kv.m.set(KV.highlights, saved); // No storage.changed event arrives in this pane.
    const write = vi.spyOn(kv, "set");
    await key(root.querySelector("textarea"), "Enter");
    expect(root.querySelector("textarea")?.value).toBe("A local draft to copy");
    expect(root.textContent).toContain("changed in another view");
    if (remote === "changed with a failed refresh") {
      const read = vi.spyOn(kv, "get").mockRejectedValueOnce(new Error("Temporary read refusal"));
      await key(root.querySelector("textarea"), "Escape");
      expect(root.querySelector("textarea")?.value).toBe("A local draft to copy");
      expect(root.textContent).toContain("Couldn’t reload the saved note.");
      read.mockRestore();
    }
    await key(root.querySelector("textarea"), "Escape");
    expect(root.querySelector("textarea")).toBeNull();
    if (remote === "removed") {
      expect(card()).toBeUndefined();
      expect(root.querySelector('section[aria-label="Unsaved thought from a removed highlight"]')).toBeNull();
    } else {
      const edit = must(card()?.querySelector<HTMLButtonElement>('button[aria-label="Edit thought"]'), "Edit refreshed thought");
      await act(() => edit.click());
      await settle();
      expect(root.querySelector("textarea")?.value).toBe("Other pane's version");
    }
    expect(write).not.toHaveBeenCalled();
    expect(kv.m.get(KV.highlights)).toEqual(saved);
  });
});

describe("topSites", () => {
  it("ranks sites by highlight count, keeps a chosen site's chip, and offers none for one site", async () => {
    const { topSites, countWords } = await import("./highlightSites");
    const p = (url: string, n: number) => ({ url, items: Array.from({ length: n }) });
    expect(topSites([p("https://a.example/1", 1), p("https://b.example/", 3), p("https://a.example/2", 1)])).toEqual([{ host: "b.example", count: 3 }, { host: "a.example", count: 2 }]);
    expect(topSites([p("https://a.example/1", 1), p("https://b.example/", 3), p("https://c.example/", 1)], 1, "c.example").map((x) => x.host)).toEqual(["b.example", "c.example"]);
    expect(topSites([p("https://a.example/1", 1), p("https://a.example/2", 4)])).toEqual([]);
    expect(topSites([], 4, "a.example")).toEqual([{ host: "a.example", count: 0 }]);
    expect(countWords(1)).toBe("1 highlight");
  });
});

describe("readingNoteTitle", () => {
  it("names the chosen site in the note title, with the search words when there are any", async () => {
    const { readingNoteTitle } = await import("./highlightSites");
    expect(readingNoteTitle("", "example.com")).toBe("Highlights from example.com");
    expect(readingNoteTitle(" rust ", "example.com")).toBe("Highlights from example.com: rust");
    expect(readingNoteTitle("rust")).toBe("Highlights: rust");
    expect(readingNoteTitle("  ")).toBe("Highlights from my reading");
  });
});
