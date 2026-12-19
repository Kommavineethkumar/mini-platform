// Typeset Reader (Labs): the article set as a typeset page. Notes sit beside the paragraph that references them, references
// light their note, figures are kept (or described when the page would not give the picture up), a margin note is written from
// the selection bar and kept with the highlight, hovering it lights the passage, and a private tab is typeset but never marked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, KV, type Settings } from "../core/types";
import { extractFromHtml, type Article } from "../core/reader";
const must = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`${what} is not there`); return v; };

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
vi.mock("../state", () => ({ settings }));
vi.mock("../mini", () => ({ mini: {
  kv: {}, app: { id: "dev.mini.browser" }, context: { workspace: "w1" },
  intents: { send: async () => ({ ok: true }) }, ui: { openView: () => {} },
  on: () => () => {},
} }));
const toasts: string[] = [];
vi.mock("../live", () => ({ quietToast: (m: string) => toasts.push(m) }));
vi.mock("../clipboard", () => ({ copyText: async () => true }));

const { TypesetView } = await import("./Typeset");
const { DEFAULT_READER } = await import("./Reader");
const S = await import("../highlights");

const first = "I went to the woods because I wished to live deliberately, to front only the essential facts of life, and see.";
const article: Article & { url: string } = {
  url: "https://example.com/walden", title: "Where I Lived", byline: "H. D. Thoreau", siteName: "Walden", minutes: 3, words: 400,
  text: "", typeset: true, lang: "en",
  notes: [
    { id: "n1", label: "1", text: "Written at Walden Pond, 1845.", kind: "footnote" },
    { id: "n2", label: "", text: "A margin aside.", kind: "margin" },
  ],
  blocks: [
    { t: "p", text: first, refs: [{ at: 18, note: "n1" }] },
    { t: "p", text: "Our life is frittered away by detail. Simplify, simplify.", refs: [{ at: 10, note: "n2" }, { at: 20, note: "n1" }] },
    { t: "figure", text: "The pond in winter.", alt: "A frozen pond", img: 2, w: 1800, h: 900, src: "data:image/jpeg;base64,AAAA" },
    { t: "figure", text: "", alt: "A cabin", img: 3 },
    { t: "li", text: "Simplicity", ordered: false },
    { t: "li", text: "Solitude", ordered: false },
    { t: "h", level: 2, text: "Economy" },
    { t: "p", text: "Most of the luxuries are not only not indispensable, but positive hindrances." },
  ],
};

function memKv() {
  const m = new Map<string, unknown>();
  return { m, async get<T>(k: string) { return m.get(k) as T | undefined; }, async set(k: string, v: unknown) { m.set(k, structuredClone(v)); } };
}
let root: HTMLElement;
let kv: ReturnType<typeof memKv>;
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const page = { url: article.url, title: article.title };
const show = async (props: Partial<Parameters<typeof TypesetView>[0]> = {}) => {
  await act(async () => { render(h(TypesetView, { article, prefs: DEFAULT_READER, page, ...props }), root); });
  await settle();
};
const block = (i: number) => root.querySelector<HTMLElement>(`[data-b="${i}"]`)!;
const byLabel = (label: string) => root.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
const press = async (label: string) => { await act(async () => { byLabel(label)!.click(); }); await settle(); };
const select = (i: number, start: number, end: number) => {
  const textNodes: Text[] = [];
  const w = document.createTreeWalker(block(i), NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) textNodes.push(n as Text);
  const at = (off: number): [Text, number] => { let left = off; for (const t of textNodes) { if (left <= t.length) return [t, left]; left -= t.length; } return [textNodes.at(-1)!, textNodes.at(-1)!.length]; };
  const r = document.createRange();
  r.setStart(...at(start)); r.setEnd(...at(end));
  const sel = document.getSelection()!;
  sel.removeAllRanges(); sel.addRange(r);
};
const mouseup = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); }); await settle(); };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  kv = memKv();
  S.resetHighlightsForTests(kv);
  settings.value = { ...DEFAULT_SETTINGS, labsTypeset: true };
  toasts.length = 0;
});
afterEach(() => { render(null, root); root.remove(); document.getSelection()?.removeAllRanges(); });

describe("the typeset page", () => {
  it("sets the article on the scale, in the page's language, justified, with a drop cap and book indents", async () => {
    await show();
    const r = root.querySelector<HTMLElement>(".reader.typeset")!;
    expect(r.getAttribute("lang")).toBe("en");
    expect(r.style.getPropertyValue("--ts-base")).toBe("19px");
    expect(r.style.getPropertyValue("--ts-lh")).toBe("28.5px");
    expect(root.querySelector(".ts-in")!.classList.contains("ts-justify")).toBe(true);
    expect(root.querySelector("h1.ts-title")!.textContent).toBe("Where I Lived");
    expect(root.querySelector(".ts-meta")!.textContent).toBe("H. D. Thoreau · Walden · 3 min read");
    expect(block(0).classList.contains("ts-drop")).toBe(true);
    expect(block(1).classList.contains("ts-indent")).toBe(true);
    expect(block(7).classList.contains("ts-indent")).toBe(false);
  });

  it("stays ragged when the language is unknown or justify is off", async () => {
    await show({ article: { ...article, lang: undefined } });
    expect(root.querySelector(".ts-in")!.classList.contains("ts-justify")).toBe(false);
    await show({ prefs: { ...DEFAULT_READER, justify: false } });
    expect(root.querySelector(".ts-in")!.classList.contains("ts-justify")).toBe(false);
  });

  it("puts each note beside the paragraph that first references it, and keeps the text exact", async () => {
    await show();
    const asides = root.querySelectorAll(".ts-side");
    expect(asides.length).toBe(2);
    expect(asides[0]!.textContent).toContain("Written at Walden Pond, 1845.");
    expect(asides[1]!.textContent).toContain("A margin aside.");
    expect(asides[1]!.textContent).not.toContain("Walden Pond");
    // The labels are drawn by CSS, so a block's text is the article's text and selections line up.
    expect(block(0).textContent).toBe(first);
    const refs = block(1).querySelectorAll<HTMLButtonElement>("button.ts-ref");
    expect([...refs].map((b) => b.getAttribute("aria-label"))).toEqual(["Margin note", "Note 1"]);
    expect(refs[1]!.dataset.n).toBe("1");
    expect(refs[1]!.getAttribute("aria-describedby")).toBe("ts-note-n1");
  });

  it("lights a note when its reference is pressed", async () => {
    await show();
    await act(async () => { block(1).querySelectorAll<HTMLButtonElement>("button.ts-ref")[1]!.click(); });
    const note = root.querySelector("#ts-note-n1")!;
    expect(note.classList.contains("ts-lit")).toBe(true);
    expect(document.activeElement).toBe(note);
  });

  it("keeps figures, wide when landscape, and describes a picture the page would not give up", async () => {
    await show();
    const img = root.querySelector<HTMLImageElement>(".ts-fig img")!;
    expect(img.getAttribute("src")).toBe("data:image/jpeg;base64,AAAA");
    expect(img.alt).toBe("A frozen pond");
    expect(img.closest(".ts-fig")!.classList.contains("wide")).toBe(true);
    expect(block(2).tagName).toBe("FIGCAPTION");
    const missing = root.querySelector(".ts-fig-missing")!;
    expect(missing.getAttribute("aria-label")).toBe("A cabin");
    expect(missing.textContent).toBe("Picture on the page: A cabin");
    // Only data: pictures drawn on this device are ever shown.
    expect([...root.querySelectorAll("img")].every((i) => i.getAttribute("src")!.startsWith("data:"))).toBe(true);
  });

  it("sets consecutive list items as one list", async () => {
    await show();
    const lists = root.querySelectorAll(".ts-in ul");
    expect(lists.length).toBe(1);
    expect([...lists[0]!.children].map((li) => li.textContent)).toEqual(["Simplicity", "Solitude"]);
  });

  it.each(["ol", "ul"] as const)("preserves two adjacent source %s lists and their text anchors", async (tag) => {
    const extracted = extractFromHtml(`<!doctype html><html lang="en"><head><title>Setup and checks</title></head>
      <body><article><h1>Setup and checks</h1><p>${first}</p>
      <${tag}><li>Collect the fittings</li><li>Set up the frame</li></${tag}>
      <${tag}><li>Check the finished frame</li><li>Put away the fittings</li></${tag}>
      </article></body></html>`, { typeset: true });
    const items = extracted.blocks.flatMap((b, i) => b.t === "li" ? [{ b, i }] : []);
    expect(items.map(({ b }) => !!b.listStart)).toEqual([true, false, true, false]);
    await show({ article: { ...extracted, url: article.url } });
    const lists = [...root.querySelectorAll(`.ts-in ${tag}`)];
    expect(lists.map(list => [...list.children].map(li => li.textContent))).toEqual([
      ["Collect the fittings", "Set up the frame"],
      ["Check the finished frame", "Put away the fittings"],
    ]);
    expect(lists.flatMap(list => [...list.children].map(li => li.getAttribute("data-b")))).toEqual(items.map(({ i }) => String(i)));
  });

  it("preserves the deeper source headings beneath one Typeset article title", async () => {
    const extracted = extractFromHtml(`<!doctype html><html lang="en"><head><title>Assembly guide</title></head>
      <body><article><h1>Assembly guide</h1><p>${first}</p><h2>Assembly</h2><h3>Install the frame</h3>
      <h4>Fasteners</h4><h5>Long screws</h5><h6>Final check</h6></article></body></html>`, { typeset: true });
    const sourceHeadings = extracted.blocks.flatMap((b, i) => b.t === "h" ? [{ b, i }] : []);
    expect(sourceHeadings.map(({ b }) => b.level)).toEqual([2, 3, 4, 5, 6]);
    await show({ article: { ...extracted, url: article.url } });
    expect([...root.querySelectorAll(".ts-in h1")].map(el => el.textContent)).toEqual(["Assembly guide"]);
    const subsections = [...root.querySelectorAll(".ts-in :is(h2, h3, h4, h5, h6)[data-b]")];
    expect(subsections.map(el => [el.tagName, el.getAttribute("data-b"), el.textContent])).toEqual(
      sourceHeadings.map(({ b, i }) => [`H${b.level}`, String(i), b.text]),
    );
  });

  it("typesets an article read the old way (no notes, no language)", async () => {
    await show({ article: { ...article, typeset: undefined, notes: undefined, lang: undefined, blocks: [{ t: "p", text: first }, { t: "p", text: "Second." }] } });
    expect(root.querySelectorAll(".ts-side").length).toBe(0);
    expect(block(1).textContent).toBe("Second.");
  });
});

describe("margin notes", () => {
  it("writes a margin note from the selection bar, keeps it with the highlight, and shows it beside the passage", async () => {
    await show();
    select(1, 0, 8);
    await mouseup(block(1));
    await press("Add a margin note");
    const box = root.querySelector<HTMLTextAreaElement>(".ts-mine textarea")!;
    expect(box).not.toBeNull();
    expect(box.getAttribute("aria-label")).toBe("Your margin note on “Our life”");
    await act(async () => { box.value = "Thoreau's whole argument"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Save note")!.click(); });
    await settle();
    const kept = (kv.m.get(KV.highlights) as Record<string, { items: { color: string; note?: string; parts: { text: string }[] }[] }>)["https://example.com/walden"]!;
    expect(kept.items).toEqual([expect.objectContaining({ color: "yellow", note: "Thoreau's whole argument", parts: [expect.objectContaining({ text: "Our life" })] })]);
    const mine = root.querySelector(".ts-mine")!;
    expect(mine.closest(".ts-blk")!.querySelector("[data-b]")).toBe(block(1));
    expect(mine.textContent).toBe("Thoreau's whole argument");
  });

  it("keeps a Typeset margin note editable when storage refuses its save", async () => {
    await show();
    select(1, 0, 8); await mouseup(block(1)); await press("Add a margin note");
    const box = must(root.querySelector<HTMLTextAreaElement>(".ts-mine textarea"), "margin note editor");
    await act(() => { box.value = "My unsaved margin note."; box.dispatchEvent(new Event("input", { bubbles: true })); });
    const save = () => must([...root.querySelectorAll("button")].find(b => b.textContent === "Save note"), "save margin note");
    const write = vi.spyOn(kv, "set").mockRejectedValueOnce(new Error("Storage did not save the margin note"));
    try {
      await act(() => save().click()); await settle();
      expect(root.querySelector<HTMLTextAreaElement>(".ts-mine textarea")?.value).toBe("My unsaved margin note.");
      expect(root.textContent).toContain("Couldn’t save this note");
      await act(() => save().click()); await settle();
      expect(write).toHaveBeenCalledTimes(2);
      expect(root.querySelector(".ts-mine textarea")).toBeNull();
      expect(root.querySelector(".ts-mine")?.textContent).toBe("My unsaved margin note.");
    } finally { write.mockRestore(); }
  });

  it("keeps the margin draft when a second pane clears the original note", async () => {
    const item = { id: "h1", color: "green", at: 1, parts: [{ block: 7, start: 0, end: 20, text: "Most of the luxuries" }] };
    kv.m.set(KV.highlights, { [article.url]: { ...page, updatedAt: 1, items: [{ ...item, note: "Original" }] } });
    await show();
    await press("Your note on “Most of the luxuries”: Original. Press to edit.");
    const box = must(root.querySelector<HTMLTextAreaElement>(".ts-mine textarea"), "margin note editor");
    await act(() => { box.value = "Local revision"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    const cleared = { [article.url]: { ...page, updatedAt: 2, items: [item] } };
    kv.m.set(KV.highlights, cleared);
    await act(() => must([...root.querySelectorAll("button")].find(b => b.textContent === "Save note"), "save").click());
    await settle();
    expect(root.querySelector<HTMLTextAreaElement>(".ts-mine textarea")?.value).toBe("Local revision");
    expect(root.textContent).toContain("changed in another view");
    expect(kv.m.get(KV.highlights)).toEqual(cleared);
  });

  it("lights the passage while a margin note is hovered, and edits it when pressed", async () => {
    kv.m.set(KV.highlights, { "https://example.com/walden": { url: article.url, title: article.title, updatedAt: 1, items: [
      { id: "h1", color: "green", at: 1, note: "The thesis.", parts: [{ block: 7, start: 0, end: 20, text: "Most of the luxuries" }] },
    ] } });
    await show();
    await vi.waitFor(() => expect(root.querySelector(".ts-mine")).not.toBeNull());
    const mine = root.querySelector<HTMLElement>(".ts-mine")!;
    await act(async () => { mine.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); mine.dispatchEvent(new MouseEvent("mouseenter")); });
    expect(root.querySelector('mark[data-hl="h1"]')!.classList.contains("ts-lit")).toBe(true);
    await act(async () => { mine.dispatchEvent(new MouseEvent("mouseleave")); });
    expect(root.querySelector('mark[data-hl="h1"]')!.classList.contains("ts-lit")).toBe(false);
    await press("Your note on “Most of the luxuries”: The thesis.. Press to edit.");
    expect(root.querySelector(".ts-mine textarea")).not.toBeNull();
  });

  it.each(["Escape", "Cancel", "focus moved"] as const)(
    "keeps the right keyboard place after cancelling a saved margin note (%s)", async path => {
      const saved = { [article.url]: { ...page, updatedAt: 1, items: [
        { id: "h1", color: "green", at: 1, note: "The original note.", parts: [{ block: 7, start: 0, end: 20, text: "Most of the luxuries" }] },
        { id: "h2", color: "pink", at: 2, note: "The other note.", parts: [{ block: 1, start: 0, end: 8, text: "Our life" }] },
      ] } };
      kv.m.set(KV.highlights, saved);
      await show();
      const note = (text: string) => must([...root.querySelectorAll<HTMLButtonElement>(".ts-mine-text")].find(b => b.textContent === text), text);
      const original = note("The original note.");
      const other = note("The other note.");
      original.focus();
      await act(() => original.click());
      const box = must(root.querySelector<HTMLTextAreaElement>(".ts-mine textarea"), "margin note editor");
      await act(() => { box.value = "Unsaved draft"; box.dispatchEvent(new Event("input", { bubbles: true })); });
      const cancel = must([...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Cancel"), "cancel");
      const write = vi.spyOn(kv, "set");
      try {
        await act(() => {
          if (path === "Escape") {
            box.focus();
            box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
          } else { cancel.focus(); cancel.click(); }
          if (path === "focus moved") other.focus();
        });
        expect(root.querySelector(".ts-mine textarea")).toBeNull();
        expect(document.activeElement).toBe(path === "focus moved" ? other : note("The original note."));
        expect(kv.m.get(KV.highlights)).toEqual(saved);
        expect(write).not.toHaveBeenCalled();
      } finally { write.mockRestore(); }
    },
  );

  it("works with Gathered highlights off, and opens the rail from the corner when it is on", async () => {
    await show();
    expect(byLabel("Show highlights")).toBeNull();
    settings.value = { ...settings.peek(), labsGathered: true };
    await show({ gathered: true });
    await press("Show highlights");
    expect(root.querySelector(".hl-rail")).not.toBeNull();
    expect(root.querySelector(".reader.typeset")!.classList.contains("gathered")).toBe(true);
  });

  it("on a private tab the page is typeset but nothing is marked or kept", async () => {
    await show({ page: undefined, gathered: true });
    select(1, 0, 8);
    await mouseup(block(1));
    expect(root.querySelector(".hl-bar")).toBeNull();
    expect(byLabel("Show highlights")).toBeNull();
    expect(await S.highlight({ ...page, private: true }, [{ block: 1, start: 0, end: 8, text: "Our life" }], "yellow")).toBeNull();
    expect(kv.m.size).toBe(0);
  });

  it("keeps nothing with both switches off", async () => {
    settings.value = { ...DEFAULT_SETTINGS };
    expect(await S.highlight(page, [{ block: 1, start: 0, end: 8, text: "Our life" }], "yellow")).toBeNull();
    settings.value = { ...DEFAULT_SETTINGS, labsTypeset: true };
    expect(await S.highlight(page, [{ block: 1, start: 0, end: 8, text: "Our life" }], "yellow")).not.toBeNull();
  });
});

describe("zoom", () => {
  // The pane's width, as a ResizeObserver would report it.
  let width = 0;
  const observers = new Set<{ cb: ResizeObserverCallback; el: Element }>();
  class FakeResizeObserver {
    constructor(private cb: ResizeObserverCallback) {}
    observe(el: Element) { observers.add({ cb: this.cb, el }); }
    disconnect() { for (const o of observers) if (o.cb === this.cb) observers.delete(o); }
    unobserve() {}
  }
  const resize = async (w: number) => {
    width = w;
    await act(async () => { for (const o of observers) o.cb([{ contentRect: { width: w } } as ResizeObserverEntry], {} as ResizeObserver); });
  };
  beforeEach(() => { width = 0; observers.clear(); vi.stubGlobal("ResizeObserver", FakeResizeObserver); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const pageEl = () => must(root.querySelector<HTMLElement>(".ts-page"), "typeset page");
  const vars = () => must(root.querySelector<HTMLElement>(".reader.typeset"), "typeset reader").style;

  it("scales the whole type scale with the tab's zoom and keeps the measure in characters", async () => {
    await show({ pageZoom: 1.5 });
    expect(vars().getPropertyValue("--ts-base")).toBe("28.5px");
    expect(vars().getPropertyValue("--ts-lh")).toBe("42.75px");
    expect(vars().getPropertyValue("--ts-measure")).toBe("66ch");
    await show({ pageZoom: 1 });
    expect(vars().getPropertyValue("--ts-base")).toBe("19px");
  });

  it("opens the margin in a wide pane, and folds it away when zooming in leaves too little room", async () => {
    await show();
    expect(width).toBe(0);
    expect(pageEl().classList.contains("ts-wide")).toBe(false);
    await resize(1000);
    expect(pageEl().classList.contains("ts-wide")).toBe(true);
    await show({ pageZoom: 1.5 });
    expect(pageEl().classList.contains("ts-wide")).toBe(false);
    // The notes are still there, under their paragraph.
    expect(must(root.querySelector(".ts-blk .ts-side"), "note under its paragraph").textContent).toContain("Written at Walden Pond, 1845.");
    await resize(1400);
    expect(pageEl().classList.contains("ts-wide")).toBe(true);
    await show({ pageZoom: 0.8 });
    await resize(700);
    expect(pageEl().classList.contains("ts-wide")).toBe(true);
  });

  it("keeps your margin notes with their passage at any zoom", async () => {
    await show({ pageZoom: 2 });
    select(1, 0, 8);
    await mouseup(block(1));
    await press("Add a margin note");
    const box = root.querySelector<HTMLTextAreaElement>(".ts-mine textarea");
    expect(box).not.toBeNull();
    expect(must(must(box, "margin note box").closest(".ts-blk"), "margin note's block").querySelector('[data-b="1"]')).not.toBeNull();
  });

  it("with Pinch to shorten on, offers the article's length and shortens it; the full page keeps its notes", async () => {
    const asked: string[] = [];
    const condenser = { text: async (req: { text: string; level: "short" | "line" }) => { asked.push(req.level); return { text: "Simplify the essential facts of life.", level: req.level, words: 6, sourceWords: 80, unchanged: false }; } };
    await show({ zoom: { condenser, private: false } });
    expect(root.querySelector(".ts-zoom")).not.toBeNull();
    expect(root.querySelector(".ts-side")).not.toBeNull();
    const short = must([...root.querySelectorAll<HTMLButtonElement>(".ts-zoom button")].find((b) => b.textContent === "Short"), "Short button");
    await act(async () => { short.click(); });
    await settle();
    expect(asked).toEqual(["short"]);
    expect(root.querySelector(".zoom-text .zoom-sr")?.textContent).toBe("Simplify the essential facts of life.");
    const full = must([...root.querySelectorAll<HTMLButtonElement>(".ts-zoom button")].find((b) => b.textContent === "Full"), "Full button");
    await act(async () => { full.click(); });
    await settle();
    expect(root.querySelector(".zoom-text")).toBeNull();
    expect(must(root.querySelector(".ts-side"), "margin notes").textContent).toContain("Written at Walden Pond, 1845.");
  });

  it("jumps from Short to the original Scroll highlight without losing its passage", async () => {
    const id = "fixture-retained";
    const quote = "The blue fixture tag marks the inner hinge.";
    const intro = "These invented parts only demonstrate the positions of two painted tabs. ".repeat(5).trim();
    const detail = `${quote} The temporary labels in this sample have no other purpose.`;
    const text = `${intro}\n\n${detail}`;
    const typedArticle: Article & { url: string } = {
      byline: "", siteName: "", minutes: 1, words: text.split(/\s+/).length, typeset: true,
      url: "https://reading-fixture.invalid/typeset-scroll",
      title: "Fixture assembly notes",
      notes: [],
      text,
      blocks: [{ t: "p", text: intro }, { t: "p", text: detail }],
    };
    const page = { url: typedArticle.url, title: typedArticle.title };
    const saved = { [page.url]: { ...page, updatedAt: 1, items: [{ id, color: "green", at: 1, parts: [{ block: 1, start: 0, end: quote.length, text: quote }] }] } };
    kv.m.set(KV.highlights, saved);
    settings.value = { ...settings.peek(), labsGathered: true, labsZoom: true };
    const shortened = `A brief fixture outline. ${quote}`;
    const condense = vi.fn(async () => ({ text: shortened, level: "short" as const, words: 12, sourceWords: typedArticle.words, unchanged: false }));
    const blocked = () => { throw new Error("No external request or write expected"); };
    const open = vi.fn(blocked);
    const write = vi.spyOn(kv, "set").mockImplementation(blocked);
    const request = vi.spyOn(globalThis, "fetch").mockImplementation(blocked);
    const { mini } = await import("../mini");
    const send = vi.spyOn(mini.intents, "send").mockImplementation(blocked);
    const openView = vi.spyOn(mini.ui, "openView").mockImplementation(blocked);
    const visits: HTMLElement[] = [];
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) {
      if (this.tagName === "MARK") visits.push(this);
    });
    const railJump = `Jump to “${quote}”`;
    const mark = () => root.querySelector<HTMLElement>(`.ts-in [data-b="1"] mark[data-hl="${id}"]`);

    try {
      await show({ article: typedArticle, page, gathered: true, prefs: { ...DEFAULT_READER, paged: false }, zoom: { condenser: { text: condense }, private: false }, onOpenPage: open });
      expect(root.querySelector(".ts-pager")).toBeNull();
      const original = must(mark(), "full Scroll fixture highlight");
      expect(original.textContent).toBe(quote);
      await press("Show highlights");
      expect(byLabel(railJump)?.disabled).toBe(false);
      await press(railJump);
      expect(visits).toEqual([original]);
      expect(original.classList.contains("hl-flash")).toBe(true);
      visits.length = 0;

      const short = must([...root.querySelectorAll<HTMLButtonElement>(".ts-zoom button")].find((button) => button.textContent === "Short"), "Scroll Short control");
      await act(async () => { short.click(); });
      await settle();
      expect(condense).toHaveBeenCalledExactlyOnceWith({ text, level: "short", kind: "article", keep: [quote] });
      expect(root.querySelector(".zoom-text .zoom-sr")?.textContent).toBe(shortened);
      expect([...root.querySelectorAll(".zoom-text .zoom-keep")].map((node) => node.textContent).join("")).toBe(quote);
      expect(mark()).toBeNull();
      expect(byLabel(railJump)?.disabled).toBe(false);

      await press(railJump);
      expect(condense).toHaveBeenCalledTimes(1);
      expect(kv.m.get(KV.highlights)).toEqual(saved);
      expect(write).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
      expect(openView).not.toHaveBeenCalled();
      expect(toasts).not.toContain("That passage isn't on the page any more.");
      const restored = must(mark(), "original Scroll mark restored after Short Jump");
      expect(restored.textContent).toBe(quote);
      expect(visits).toEqual([restored]);
      expect(restored.classList.contains("hl-flash")).toBe(true);
    } finally {
      scroll.mockRestore();
      write.mockRestore();
      request.mockRestore();
      send.mockRestore();
      openView.mockRestore();
    }
  });

  it.each([false, true])("does not shorten the next typeset article without asking (paged: %s)", async (paged) => {
    const requested: string[] = [];
    const condenser = { text: async (req: { text: string; level: "short" | "line" }) => {
      requested.push(req.text);
      return { text: "A shorter article.", level: req.level, words: 3, sourceWords: 80, unchanged: false };
    } };
    const zoom = { condenser, private: false };
    const prefs = { ...DEFAULT_READER, paged };
    const shorten = async () => {
      const short = must([...root.querySelectorAll<HTMLButtonElement>(".ts-zoom button")].find((b) => b.textContent === "Short"), "Short button");
      await act(async () => { short.click(); });
      await settle();
    };
    await show({ prefs, zoom });
    await shorten();
    expect(requested).toHaveLength(1);
    const next = { ...article, url: "https://example.com/new", title: "A new article",
      blocks: [{ t: "p" as const, text: `The next reading. ${first} ${first} ${first}` }] };
    await show({ article: next, prefs, zoom });
    expect(requested).toHaveLength(1);
    expect(block(0).textContent).toBe(next.blocks[0]?.text);
    await shorten();
    expect(requested).toHaveLength(2);
    expect(requested[1]).toBe(next.blocks[0]?.text);
  });

  it("without Pinch to shorten there is no length switch", async () => {
    await show();
    expect(root.querySelector(".ts-zoom")).toBeNull();
    expect(root.querySelector(".zoom-region")).toBeNull();
  });

  it("asks before shortening a private tab", async () => {
    const asked: string[] = [];
    const condenser = { text: async (req: { text: string; level: "short" | "line" }) => { asked.push(req.level); return { text: "x", level: req.level, words: 1, sourceWords: 80, unchanged: false }; } };
    await show({ page: undefined, zoom: { condenser, private: true } });
    const short = must([...root.querySelectorAll<HTMLButtonElement>(".ts-zoom button")].find((b) => b.textContent === "Short"), "Short button");
    await act(async () => { short.click(); });
    await settle();
    expect(asked).toEqual([]);
    expect(root.textContent).toContain("This is a private tab. Shorten it with your model anyway?");
  });
});

it("reopens a conflicted margin note with the stored text without a storage notification", async () => {
  const item = { id: "h1", color: "green", at: 1, note: "Original", parts: [{ block: 7, start: 0, end: 20, text: "Most of the luxuries" }] };
  kv.m.set(KV.highlights, { [article.url]: { ...page, updatedAt: 1, items: [item] } });
  await show();
  await press("Your note on “Most of the luxuries”: Original. Press to edit.");
  const box = must(root.querySelector<HTMLTextAreaElement>(".ts-mine textarea"), "margin editor");
  await act(() => { box.value = "Private draft"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  const saved = { [article.url]: { ...page, updatedAt: 2, items: [{ ...item, note: "Other pane's version" }] } };
  kv.m.set(KV.highlights, saved);
  const write = vi.spyOn(kv, "set");
  await act(() => must([...root.querySelectorAll("button")].find(b => b.textContent === "Save note"), "Save note").click());
  await settle();
  expect(box.value).toBe("Private draft");
  expect(root.textContent).toContain("changed in another view");
  await act(() => must([...root.querySelectorAll("button")].find(b => b.textContent === "Cancel"), "Cancel editor").click());
  await settle();
  const note = must(root.querySelector<HTMLButtonElement>(".ts-mine button"), "margin note");
  await act(() => note.click());
  await settle();
  expect(root.querySelector("textarea")?.value).toBe("Other pane's version");
  expect(write).not.toHaveBeenCalled();
  expect(kv.m.get(KV.highlights)).toEqual(saved);
});
