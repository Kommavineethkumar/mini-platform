// Gathered highlights (Labs) in Reader: a selection becomes block offsets, picking a colour keeps a highlight and draws it in the
// article and in the rail, the rail copies, shares, sends to Notes, jumps and removes; with the switch off or on a private tab
// nothing is drawn or kept.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, KV, type Settings } from "../core/types";
import type { Article } from "../core/reader";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
vi.mock("../state", () => ({ settings }));
const sent: { intent: string; data: Record<string, unknown> }[] = [];
vi.mock("../mini", () => ({ mini: { kv: {}, intents: { send: async (i: { intent: string; data: Record<string, unknown> }) => { sent.push(i); return { ok: true }; } } } }));
const toasts: string[] = [];
vi.mock("../live", () => ({ quietToast: (m: string) => toasts.push(m) }));
const copied: string[] = [];
vi.mock("../clipboard", () => ({ copyText: async (t: string) => { copied.push(t); return true; } }));

const { ReaderView, DEFAULT_READER } = await import("./Reader");
const { selectionParts, offsetWithin } = await import("./Highlights");
const S = await import("../highlights");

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
const show = async (gather: { url: string; title: string } | undefined) => {
  await act(async () => { render(h(ReaderView, { article, prefs: DEFAULT_READER, gather }), root); });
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
  sent.length = 0; toasts.length = 0; copied.length = 0;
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

  it("comes back when the article is read again", async () => {
    await show({ url: article.url, title: article.title });
    select(2, 0, 4); await mouseup(block(2)); await press("Highlight pink");
    render(null, root);
    S.resetHighlightsForTests(kv);
    await show({ url: article.url + "#later", title: article.title });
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
    expect(sent[1]!.intent).toBe("create.note");
    expect(sent[1]!.data).toMatchObject({ title: "Highlights: Where I Lived", text: "> live deliberately.\n\n> Time", url: article.url });
    await press("Copy all highlights");
    expect(copied[1]).toBe("> live deliberately.\n\n> Time");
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
