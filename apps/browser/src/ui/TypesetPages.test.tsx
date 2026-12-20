// Typeset Reader, pages: the typeset article shown as pages (Reader settings › Layout › Pages). One page in a narrow pane and a
// two-page spread in a wide one, "Page 3 of 11", the arrows, the jump box and the keys; a resize keeps the reader on the same
// text, not the same page number; highlights and the length switch keep working; find lands on the match's page; and with
// reduced motion the pages turn without moving.
//
// jsdom lays nothing out, so a small stand-in lays the article out the way CSS columns would: it reads the page size the view
// sets (--ts-page-w, --ts-page-h, --ts-gap) and fills each page with as many characters as its lines hold, in order.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import type { CondenseRequest, CondenseResult } from "@mini/types";
import { DEFAULT_SETTINGS, KV, type Settings } from "../core/types";
import type { Article } from "../core/reader";
const must = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`${what} is not there`); return v; };

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
vi.mock("../state", () => ({ settings }));
vi.mock("../mini", () => ({ mini: {
  kv: {}, app: { id: "dev.mini.browser" }, context: { workspace: "w1" },
  intents: { send: async () => ({ ok: true }) }, ui: { openView: () => {} },
  on: () => () => {},
} }));
vi.mock("../live", () => ({ quietToast: () => {} }));
vi.mock("../clipboard", () => ({ copyText: async () => true }));

const { TypesetView } = await import("./Typeset");
const { DEFAULT_READER, ReaderControls } = await import("./Reader");
const S = await import("../highlights");
const { readerFinder } = await import("../typesetFind");

// Forty paragraphs, each about 300 characters, each with a word of its own ("marker7") to find.
const para = (i: number) => `Paragraph ${i} marker${i}. ${"The pond lay still beneath the winter sky, and the woods stood quiet around it. ".repeat(4)}`.trim();
const article: Article & { url: string } = {
  url: "https://example.com/long", title: "A long walk", byline: "", siteName: "Walden", minutes: 12, words: 2400, text: "", typeset: true, lang: "en",
  notes: [{ id: "n1", label: "1", text: "A note on the pond.", kind: "footnote" }],
  blocks: Array.from({ length: 40 }, (_, i) => ({ t: "p" as const, text: para(i), ...(i === 3 ? { refs: [{ at: 5, note: "n1" }] } : {}) })),
};

// ---- The pane (a ResizeObserver reports its size) and the stand-in layout.
let pane = { width: 0, height: 0 };
const observers = new Set<{ cb: ResizeObserverCallback; el: Element }>();
class FakeResizeObserver {
  constructor(private cb: ResizeObserverCallback) {}
  observe(el: Element) { observers.add({ cb: this.cb, el }); }
  disconnect() { for (const o of observers) if (o.cb === this.cb) observers.delete(o); }
  unobserve() {}
}
const resize = async (width: number, height = 600) => {
  pane = { width, height };
  await act(async () => { for (const o of observers) o.cb([{ contentRect: { width, height } } as ResizeObserverEntry], {} as ResizeObserver); });
  await settle();
};

let root: HTMLElement;
const reader = () => must(root.querySelector<HTMLElement>(".reader.typeset"), "typeset reader");
const px = (name: string) => Number.parseFloat(reader().style.getPropertyValue(name));
/** Where each block lands: its pieces, each on a page, as CSS columns would break them. */
function layout(): Map<number, { page: number; chars: number }[]> {
  const pageW = px("--ts-page-w"), pageH = px("--ts-page-h"), lh = px("--ts-lh");
  const cap = Math.floor(pageW / 8) * Math.round(pageH / lh);
  const out = new Map<number, { page: number; chars: number }[]>();
  let used = cap * 0.2; // the title and byline take the top of the first page
  for (const el of root.querySelectorAll<HTMLElement>(".ts-in [data-b]")) {
    const b = Number(el.dataset.b);
    let left = (el.textContent ?? "").length;
    const pieces: { page: number; chars: number }[] = [];
    while (left > 0) {
      const page = Math.floor(used / cap);
      const room = cap - (used - page * cap);
      const take = Math.min(room, left);
      pieces.push({ page, chars: take });
      used += take; left -= take;
    }
    out.set(b, pieces);
  }
  return out;
}
const pageCountNow = () => { let n = 0; for (const p of layout().values()) for (const x of p) n = Math.max(n, x.page + 1); return n; };
/** The first character on a page: its block and where in the block. */
function topOf(page: number): { block: number; char: number } {
  for (const [block, pieces] of layout()) {
    let char = 0;
    for (const p of pieces) { if (p.page === page) return { block, char }; char += p.chars; }
  }
  throw new Error(`nothing on page ${page}`);
}
/** The page a character is on, in the layout now. */
function pageOfChar(c: { block: number; char: number }): number {
  let seen = 0;
  for (const p of must(layout().get(c.block), `block ${c.block}`)) { if (seen + p.chars > c.char) return p.page; seen += p.chars; }
  throw new Error("past the block");
}
/** The page a block starts on, in the layout now. */
const pageOfBlock = (b: number) => must(layout().get(b)?.[0], `block ${b}`).page;

let realScrollWidth: PropertyDescriptor | undefined;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  S.resetHighlightsForTests({ async get() { return undefined; }, async set() {} });
  settings.value = { ...DEFAULT_SETTINGS, labsTypeset: true };
  pane = { width: 0, height: 0 };
  observers.clear();
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
    const b = (this as HTMLElement).dataset?.b;
    if (b === undefined || !this.closest(".ts-pages")) return [] as unknown as DOMRectList;
    const pitch = px("--ts-page-w") + px("--ts-gap");
    return (layout().get(Number(b)) ?? []).map((p) => ({ left: p.page * pitch, top: 0, width: px("--ts-page-w"), height: p.chars, right: 0, bottom: 0, x: 0, y: 0, toJSON() {} })) as unknown as DOMRectList;
  });
  realScrollWidth = Object.getOwnPropertyDescriptor(Element.prototype, "scrollWidth");
  Object.defineProperty(Element.prototype, "scrollWidth", { configurable: true, get(this: Element) {
    if (!this.classList.contains("ts-in") || !this.closest(".ts-pages")) return 0;
    const pitch = px("--ts-page-w") + px("--ts-gap");
    return pageCountNow() * pitch - px("--ts-gap");
  } });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get(this: HTMLElement) { return this.classList.contains("reader") ? pane.width : 0; } });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get(this: HTMLElement) { return this.classList.contains("reader") ? pane.height : 0; } });
});
afterEach(() => {
  render(null, root); root.remove(); document.getSelection()?.removeAllRanges();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
  if (realScrollWidth) Object.defineProperty(Element.prototype, "scrollWidth", realScrollWidth);
  // jsdom's own clientWidth and clientHeight are 0; put plain zero getters back on the prototype.
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return 0; } });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get() { return 0; } });
  document.documentElement.removeAttribute("data-motion");
});

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const page = { url: article.url, title: article.title };
const paged = { ...DEFAULT_READER, paged: true };
const show = async (props: Partial<Parameters<typeof TypesetView>[0]> = {}, width = 800) => {
  pane = { width, height: 600 };
  await act(async () => { render(h(TypesetView, { article, prefs: paged, page, ...props }), root); });
  await settle();
};
const label = () => must(root.querySelector(".ts-pager .ts-count"), "page count").textContent;
const key = async (k: string, shift = false, target: Element = reader()) => {
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey: shift, bubbles: true, cancelable: true })); });
  await settle();
};
const button = (name: string) => must(root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`), name);
/** The first page of the view shown, from the shift the view sets (0 for the first page). */
const shownAt = () => Math.round(-px("--ts-shift") / (px("--ts-page-w") + px("--ts-gap")));

describe("pages", () => {
  it("scrolls by default, with no page bar", async () => {
    await show({ prefs: DEFAULT_READER });
    expect(reader().classList.contains("paged")).toBe(false);
    expect(root.querySelector(".ts-pager")).toBeNull();
    expect(root.querySelector(".ts-pages")).toBeNull();
    expect(reader().getAttribute("tabindex")).toBeNull();
  });

  it("lays the article out as pages a whole number of lines tall and says which page of how many", async () => {
    await show();
    expect(reader().classList.contains("paged")).toBe(true);
    expect(must(root.querySelector(".ts-page"), "page").classList.contains("ts-pages")).toBe(true);
    expect(px("--ts-page-w")).toBe(752);
    expect(px("--ts-page-h") % px("--ts-lh")).toBeCloseTo(0, 5);
    expect(reader().style.getPropertyValue("--ts-cols")).toBe("1");
    const n = pageCountNow();
    expect(n).toBeGreaterThan(5);
    expect(label()).toBe(`Page 1 of ${n}`);
    expect(button("Previous page").disabled).toBe(true);
    expect(button("Next page").disabled).toBe(false);
    // A page this wide keeps its own margin for the notes.
    expect(must(root.querySelector(".ts-page"), "page").classList.contains("ts-pmargin")).toBe(true);
  });

  it("turns pages with the arrows, Page Up and Down, Space, and goes to the ends with Home and End", async () => {
    await show();
    const n = pageCountNow();
    await key("ArrowRight");
    expect(label()).toBe(`Page 2 of ${n}`);
    expect(shownAt()).toBe(1);
    await key("PageDown");
    await key(" ");
    expect(label()).toBe(`Page 4 of ${n}`);
    await key(" ", true);
    await key("ArrowUp");
    expect(label()).toBe(`Page 2 of ${n}`);
    await key("PageUp");
    await key("ArrowLeft");
    expect(label()).toBe(`Page 1 of ${n}`);
    await key("End");
    expect(label()).toBe(`Page ${n} of ${n}`);
    expect(button("Next page").disabled).toBe(true);
    await key("Home");
    expect(label()).toBe(`Page 1 of ${n}`);
  });

  it("keeps distinct pager presses that arrive before the current view repaints", async () => {
    await show();
    const n = pageCountNow();
    const next = button("Next page");
    await act(() => { next.click(); next.click(); });
    expect(label()).toBe(`Page 3 of ${n}`);
    expect(shownAt()).toBe(2);
    const previous = button("Previous page");
    await act(() => {
      reader().dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true, cancelable: true }));
      previous.click();
    });
    expect(label()).toBe(`Page 1 of ${n}`);
    expect(Math.abs(shownAt())).toBe(0);
    expect(button("Previous page").disabled).toBe(true);
  });

  it("leaves keys alone in the jump box and with a modifier held", async () => {
    await show();
    const n = pageCountNow();
    await key("ArrowRight", false, must(root.querySelector(".ts-jump"), "jump box"));
    expect(label()).toBe(`Page 1 of ${n}`);
    await act(async () => { reader().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", metaKey: true, bubbles: true })); });
    expect(label()).toBe(`Page 1 of ${n}`);
  });

  it("leaves horizontal arrow scrolling to an overflowing code block with focus", async () => {
    await show({
      article: { ...article, blocks: [
        { t: "code", text: "long_word_".repeat(40) },
        { t: "code", text: "Short code" },
        ...article.blocks,
      ] },
      page: undefined,
    });
    const n = pageCountNow();
    expect(n).toBeGreaterThan(2);
    const code = must(root.querySelector<HTMLElement>('pre[data-b="0"][aria-label="Code"]'), "overflowing Code block");
    const short = must(root.querySelector<HTMLElement>('pre[data-b="1"][aria-label="Code"]'), "non-overflowing Code block");
    Object.defineProperties(code, { clientWidth: { value: 320 }, scrollWidth: { value: 960 } });
    Object.defineProperties(short, { clientWidth: { value: 320 }, scrollWidth: { value: 320 } });
    await act(() => { code.focus(); });
    expect(document.activeElement).toBe(code);
    expect(label()).toBe(`Page 1 of ${n}`);

    const arrow = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
    await act(() => { code.dispatchEvent(arrow); });
    await settle();
    const whileInCode = { prevented: arrow.defaultPrevented, label: label(), at: shownAt(), focus: document.activeElement };

    await act(() => { reader().focus(); });
    await key("Home");
    await key("ArrowRight");
    expect(document.activeElement).toBe(reader());
    expect(label()).toBe(`Page 2 of ${n}`);
    expect(shownAt()).toBe(1);

    await key("Home");
    await act(() => { short.focus(); });
    expect(document.activeElement).toBe(short);
    expect(label()).toBe(`Page 1 of ${n}`);
    await key("ArrowRight", false, short);
    expect(label()).toBe(`Page 2 of ${n}`);
    expect(shownAt()).toBe(1);

    expect(whileInCode.prevented).toBe(false);
    expect(whileInCode.label).toBe(`Page 1 of ${n}`);
    expect(Math.abs(whileInCode.at)).toBe(0);
    expect(whileInCode.focus).toBe(code);
  });

  it("leaves the page in place while its jump field is composing a number", async () => {
    await show();
    const n = pageCountNow();
    const box = must(root.querySelector<HTMLInputElement>(".ts-jump"), "jump box");
    const enter = (isComposing = false) => new KeyboardEvent("keydown", { key: "Enter", isComposing, bubbles: true, cancelable: true });
    await act(async () => {
      box.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      box.value = "5";
      box.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
    });
    const candidate = enter(true);
    await act(async () => { box.dispatchEvent(candidate); });
    expect(label()).toBe(`Page 1 of ${n}`);
    expect(candidate.defaultPrevented).toBe(false);
    expect(box.value).toBe("5");

    await act(async () => {
      box.value = "6";
      box.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      box.dispatchEvent(enter());
    });
    expect(label()).toBe(`Page 6 of ${n}`);
  });

  it.each([
    ["Arabic-Indic", "٥"],
    ["Persian", "۵"],
    ["Devanagari", "५"],
    ["fullwidth", "５"],
  ])("goes to a page typed with %s digits", async (_script, digit) => {
    await show();
    const n = pageCountNow();
    const box = must(root.querySelector<HTMLInputElement>(".ts-jump"), "jump box");
    await act(() => {
      box.value = digit;
      box.dispatchEvent(new InputEvent("input", { bubbles: true }));
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await settle();
    expect(label()).toBe(`Page 5 of ${n}`);
  });

  it("keeps invalid jump text visible until corrected or dismissed", async () => {
    await show();
    const n = pageCountNow();
    const box = must(root.querySelector<HTMLInputElement>(".ts-jump"), "jump box");
    const type = (value: string) => {
      box.value = value;
      box.dispatchEvent(new InputEvent("input", { bubbles: true }));
    };
    const press = (key: string) => box.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    box.focus();
    await act(() => { type("3.5"); });
    await act(() => { press("Enter"); });
    expect(box.value).toBe("3.5");
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(label()).toBe("Enter a whole page number.");
    expect(document.getElementById(box.getAttribute("aria-describedby") ?? "")?.textContent).toBe(label());
    expect(Math.abs(shownAt())).toBe(0);
    expect(document.activeElement).toBe(box);

    await act(() => { type("5"); press("Enter"); });
    expect(label()).toBe(`Page 5 of ${n}`);
    expect(box.getAttribute("aria-invalid")).not.toBe("true");
    expect(box.value).toBe("");

    await act(() => { type("5!"); press("Enter"); });
    expect(box.value).toBe("5!");
    await act(() => { press("Escape"); });
    expect(box.value).toBe("");
    expect(box.getAttribute("aria-invalid")).not.toBe("true");
    expect(label()).toBe(`Page 5 of ${n}`);
  });

  it("turns with the arrows under the page and jumps to a page typed in", async () => {
    await show();
    const n = pageCountNow();
    await act(async () => { button("Next page").click(); });
    expect(label()).toBe(`Page 2 of ${n}`);
    await act(async () => { button("Previous page").click(); });
    expect(label()).toBe(`Page 1 of ${n}`);
    const box = must(root.querySelector<HTMLInputElement>(".ts-jump"), "jump box");
    expect(box.getAttribute("aria-label")).toBe(`Go to page, 1 to ${n}`);
    await act(async () => { box.value = "5"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await settle();
    expect(label()).toBe(`Page 5 of ${n}`);
    await act(async () => { box.value = "999"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await settle();
    expect(label()).toBe(`Page ${n} of ${n}`);
  });
});

describe("the book spread", () => {
  it("shows two pages side by side in a wide pane and turns two at a time; one page when narrow", async () => {
    await show({}, 1400);
    expect(reader().style.getPropertyValue("--ts-cols")).toBe("2");
    expect(must(root.querySelector(".ts-page"), "page").classList.contains("ts-spread")).toBe(true);
    const n = pageCountNow();
    expect(label()).toBe(`Pages 1–2 of ${n}`);
    await key("ArrowRight");
    expect(label()).toBe(`Pages 3–4 of ${n}`);
    expect(shownAt()).toBe(2);
    expect(button("Previous pages")).toBeTruthy();
    await resize(800);
    expect(reader().style.getPropertyValue("--ts-cols")).toBe("1");
    expect(must(root.querySelector(".ts-page"), "page").classList.contains("ts-spread")).toBe(false);
    expect(label()).toMatch(/^Page \d+ of \d+$/);
  });

  it("keeps the reader on the same text, not the same page number, as the pane is resized", async () => {
    await show({}, 800);
    // Turn to the page where paragraph 20 starts, and note the first character on it (it may be the end of paragraph 19).
    const target = pageOfBlock(20);
    for (let i = 0; i < target; i++) await key("ArrowRight");
    expect(shownAt()).toBe(target);
    const top = topOf(target);
    const onScreen = (c: { block: number; char: number }) => { const p = pageOfChar(c); const at = shownAt(); const per = Number(reader().style.getPropertyValue("--ts-cols")); return p >= at && p < at + per; };
    expect(onScreen(top)).toBe(true);
    // Wider: a spread of two narrower pages; the same text is on another page number, and in view.
    await resize(1100);
    expect(reader().style.getPropertyValue("--ts-cols")).toBe("2");
    expect(pageOfChar(top)).not.toBe(target);
    expect(onScreen(top)).toBe(true);
    // Narrower still: one small page; the same text again.
    await resize(480);
    expect(pageOfChar(top)).not.toBe(target);
    expect(onScreen(top)).toBe(true);
    // And back: the same page as before, not one that drifted.
    await resize(800);
    expect(shownAt()).toBe(target);
  });

  it("returns to the same full reading place after viewing cached Short and choosing Show all", async () => {
    const displayArticle = { ...article, url: "https://typeset-pages.fixture.invalid/reading-place" };
    const source = displayArticle.blocks.map(b => b.text).join("\n\n");
    const shortText = "The pond lay still.";
    const cached: CondenseResult = { text: shortText, level: "short", words: 4, sourceWords: displayArticle.words, unchanged: false };
    const peek = vi.fn((text: string, level: CondenseRequest["level"], kind?: CondenseRequest["kind"]) =>
      text === source && level === "short" && kind === "article" ? cached : undefined);
    const generate = vi.fn(async (_request: CondenseRequest): Promise<CondenseResult> => {
      throw new Error("This fixture only reads cached Short text.");
    });
    const { mini } = await import("../mini");
    const send = vi.spyOn(mini.intents, "send").mockRejectedValue(new Error("No host send in this fixture."));
    const open = vi.spyOn(mini.ui, "openView").mockImplementation(() => { throw new Error("No host open in this fixture."); });
    const navigate = vi.fn(() => { throw new Error("No external navigation in this fixture."); });
    await show({ article: displayArticle, page: undefined, onOpenPage: navigate, zoom: { condenser: { peek, text: generate }, private: false } }, 560);

    await key("ArrowRight");
    await key("ArrowRight");
    const fullAt = shownAt();
    expect(fullAt).toBe(2);
    const fullTop = topOf(fullAt);
    const fullLabel = label();
    expect(peek).not.toHaveBeenCalled();
    const localButton = (area: string, name: string) =>
      must([...root.querySelectorAll<HTMLButtonElement>(area)].find(b => b.textContent?.trim() === name), name);
    await act(() => { localButton(".ts-pager .ts-zoom button", "Short").click(); });
    await settle();
    expect(root.querySelector(".zoom-shrunk .zoom-text .zoom-sr")?.textContent).toBe(shortText);
    expect(root.querySelector(".ts-in [data-b]")).toBeNull();

    // Do not press any pager key while Short is in front: this is a return from a preview, not a request to move.
    await act(() => { localButton(".ts-in .zoom-meta button", "Show all").click(); });
    await settle();
    expect(root.querySelector(".zoom-shrunk")).toBeNull();
    expect(root.querySelectorAll(".ts-in [data-b]")).toHaveLength(displayArticle.blocks.length);
    expect(localButton(".ts-in .zoom-meta button", "Shorten again")).toBeTruthy();
    expect(shownAt()).toBe(fullAt);
    expect(topOf(shownAt())).toEqual(fullTop);
    expect(label()).toBe(fullLabel);
    expect(peek).toHaveBeenCalledExactlyOnceWith(source, "short", "article", []);
    expect(generate).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("keeps the full reading place after End does not move the only cached Short page", async () => {
    const displayArticle = { ...article, url: "https://typeset-pages.fixture.invalid/reading-place-after-end" };
    const source = displayArticle.blocks.map(b => b.text).join("\n\n");
    const shortText = "The pond lay still.";
    const cached: CondenseResult = { text: shortText, level: "short", words: 4, sourceWords: displayArticle.words, unchanged: false };
    const peek = vi.fn((text: string, level: CondenseRequest["level"], kind?: CondenseRequest["kind"]) =>
      text === source && level === "short" && kind === "article" ? cached : undefined);
    const generate = vi.fn(async (_request: CondenseRequest): Promise<CondenseResult> => {
      throw new Error("This fixture only reads cached Short text.");
    });
    const { mini } = await import("../mini");
    const send = vi.spyOn(mini.intents, "send").mockRejectedValue(new Error("No host send in this fixture."));
    const open = vi.spyOn(mini.ui, "openView").mockImplementation(() => { throw new Error("No host open in this fixture."); });
    const navigate = vi.fn(() => { throw new Error("No external navigation in this fixture."); });
    await show({ article: displayArticle, page: undefined, onOpenPage: navigate, zoom: { condenser: { peek, text: generate }, private: false } }, 560);

    await key("ArrowRight");
    await key("ArrowRight");
    const fullAt = shownAt();
    expect(fullAt).toBe(2);
    const fullTop = topOf(fullAt);
    const fullLabel = label();
    expect(peek).not.toHaveBeenCalled();
    const localButton = (area: string, name: string) =>
      must([...root.querySelectorAll<HTMLButtonElement>(area)].find(b => b.textContent?.trim() === name), name);
    await act(() => { localButton(".ts-pager .ts-zoom button", "Short").click(); });
    await settle();
    expect(root.querySelector(".zoom-shrunk .zoom-text .zoom-sr")?.textContent).toBe(shortText);
    expect(root.querySelector(".ts-in [data-b]")).toBeNull();

    // End is a pager no-op: Short is already on its only page, and no original block is rendered.
    const onlyShortPage = () => ({ at: Math.abs(shownAt()), label: label() });
    expect(onlyShortPage()).toEqual({ at: 0, label: "Page 1 of 1" });
    await act(() => { reader().focus(); });
    expect(document.activeElement).toBe(reader());
    await key("End");
    expect(onlyShortPage()).toEqual({ at: 0, label: "Page 1 of 1" });
    await act(() => { localButton(".ts-in .zoom-meta button", "Show all").click(); });
    await settle();
    expect(root.querySelector(".zoom-shrunk")).toBeNull();
    expect(root.querySelectorAll(".ts-in [data-b]")).toHaveLength(displayArticle.blocks.length);
    expect(localButton(".ts-in .zoom-meta button", "Shorten again")).toBeTruthy();
    expect(peek).toHaveBeenCalledExactlyOnceWith(source, "short", "article", []);
    expect(generate).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect({ at: shownAt(), top: topOf(shownAt()), label: label() }).toEqual({ at: fullAt, top: fullTop, label: fullLabel });
  });

  it("keeps the place when the text size changes (the tab's zoom)", async () => {
    await show({}, 800);
    const target = pageOfBlock(30);
    const box = must(root.querySelector<HTMLInputElement>(".ts-jump"), "jump box");
    await act(async () => { box.value = String(target + 1); box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await settle();
    expect(shownAt()).toBe(target);
    const top = topOf(target);
    await show({ pageZoom: 1.5 }, 800);
    expect(px("--ts-base")).toBe(28.5);
    const p = pageOfChar(top);
    expect(p).toBeGreaterThan(target);
    expect(shownAt()).toBe(p);
  });
});

describe("motion", () => {
  it("animates a page turn the reader asks for, but never a relayout", async () => {
    await show();
    const turn = () => must(root.querySelector<HTMLElement>(".ts-in"), "pages").dataset.turn;
    expect(turn()).toBe("still");
    await key("ArrowRight");
    expect(turn()).toBe("move");
    await resize(1400);
    expect(turn()).toBe("still");
  });

  it("turns without moving under reduced motion", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    await show();
    await key("ArrowRight");
    expect(must(root.querySelector<HTMLElement>(".ts-in"), "pages").dataset.turn).toBe("still");
    expect(label()).toMatch(/^Page 2 of/);
  });
});

describe("in pages, the rest keeps working", () => {
  it("marks a passage and writes a margin note", async () => {
    await show();
    const el = must(root.querySelector<HTMLElement>('[data-b="1"]'), "paragraph 1");
    const text = must(el.firstChild as Text | null, "text");
    const r = document.createRange(); r.setStart(text, 0); r.setEnd(text, 11);
    const sel = must(document.getSelection(), "selection");
    sel.removeAllRanges(); sel.addRange(r);
    await act(async () => { el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); });
    await settle();
    await act(async () => { button("Add a margin note").click(); });
    await settle();
    expect(root.querySelector(".ts-mine textarea")).not.toBeNull();
    expect(root.querySelector('mark[data-hl]')?.textContent).toBe("Paragraph 1");
  });

  it("remeasures narrow Pages after the text of the same received margin note grows or shrinks", async () => {
    const write = vi.fn(async (_key: string, _value: unknown) => { throw new Error("No write for a received fixture note."); });
    S.resetHighlightsForTests({ async get() { return undefined; }, set: write });
    await show({}, 560);
    expect(must(root.querySelector(".ts-page"), "page").classList.contains("ts-pmargin")).toBe(false);

    const columns = must(root.querySelector<HTMLElement>(".ts-in"), "columns");
    const measuredWidth = must(Object.getOwnPropertyDescriptor(Element.prototype, "scrollWidth")?.get, "fixture column measurement");
    const noteText = () => columns.querySelector(".ts-mine-text")?.textContent;
    const long = Array.from({ length: 16 }, () => "A longer fixture line.").join("\n");
    // Keep the existing synthetic column width, plus one supplied column only while the expanded in-flow note is drawn.
    Object.defineProperty(columns, "scrollWidth", { configurable: true, get() {
      const pitch = px("--ts-page-w") + px("--ts-gap");
      return measuredWidth.call(this) + (noteText() === long ? pitch : 0);
    } });
    const quote = "Paragraph 0 marker0";
    const id = "same-fixture-margin-note";
    let updatedAt = 0;
    const receive = async (note: string) => {
      await act(() => {
        S.highlightStore.value = { [page.url]: { ...page, updatedAt: ++updatedAt, items: [
          { id, color: "yellow", at: 1, note, parts: [{ block: 0, start: 0, end: quote.length, text: quote }] },
        ] } };
      });
      await settle();
      expect(noteText()).toBe(note);
      expect(columns.querySelectorAll(".ts-mine-text")).toHaveLength(1);
      expect(columns.querySelector("mark[data-hl]")?.getAttribute("data-hl")).toBe(id);
    };
    await receive("Short thought");
    const base = pageCountNow();
    expect(base).toBeGreaterThan(1);
    expect(label()).toBe(`Page 1 of ${base}`);

    await receive("Other thought");
    expect(label()).toBe(`Page 1 of ${base}`);
    const box = must(root.querySelector<HTMLInputElement>(".ts-jump"), "page number field");
    expect(box.getAttribute("aria-label")).toBe(`Go to page, 1 to ${base}`);

    await receive(long);
    const grown = { label: label(), range: box.getAttribute("aria-label") };
    await key("End");
    const grownEnd = { at: shownAt(), label: label() };

    await key("Home");
    await receive("Short again");
    expect(label()).toBe(`Page 1 of ${base}`);
    expect(box.getAttribute("aria-label")).toBe(`Go to page, 1 to ${base}`);
    await key("End");
    expect(label()).toBe(`Page ${base} of ${base}`);
    expect(write).not.toHaveBeenCalled();

    expect(grown).toEqual({ label: `Page 1 of ${base + 1}`, range: `Go to page, 1 to ${base + 1}` });
    expect(grownEnd).toEqual({ at: base, label: `Page ${base + 1} of ${base + 1}` });
  });

  it("puts the length switch under the pages, where it can be reached from any page", async () => {
    const asked: string[] = [];
    const condenser = { text: async (req: { text: string; level: "short" | "line" }) => { asked.push(req.level); return { text: "A short walk.", level: req.level, words: 3, sourceWords: 2400, unchanged: false }; } };
    await show({ zoom: { condenser, private: false } });
    expect(root.querySelector(".ts-in .ts-zoom")).toBeNull();
    await key("End");
    const short = must([...root.querySelectorAll<HTMLButtonElement>(".ts-pager .ts-zoom button")].find((b) => b.textContent === "Short"), "Short");
    await act(async () => { short.click(); });
    await settle();
    expect(asked).toEqual(["short"]);
  });

  it("announces the actual cached Short outcome once in Typeset Pages", async () => {
    const { mini } = await import("../mini");
    const send = vi.spyOn(mini.intents, "send").mockRejectedValue(new Error("No host send in this fixture."));
    const open = vi.spyOn(mini.ui, "openView").mockImplementation(() => { throw new Error("No host open in this fixture."); });
    const navigate = vi.fn(() => { throw new Error("No external navigation in this fixture."); });
    const generate = vi.fn(async (_request: CondenseRequest): Promise<CondenseResult> => {
      throw new Error("This fixture only reads cached Short text.");
    });
    const press = async (area: string, name: string) => {
      const control = must([...root.querySelectorAll<HTMLButtonElement>(area)].find(b => b.textContent?.trim() === name), name);
      await act(() => { control.click(); });
      await settle();
    };
    const outcome = () => {
      const nodes = root.querySelectorAll('.ts-in .zoom-region [role="status"]');
      expect(nodes).toHaveLength(1);
      return nodes[0];
    };

    for (const unchanged of [true, false]) {
      const displayArticle = { ...article, url: `https://typeset-pages.fixture.invalid/outcome-${unchanged}` };
      const source = displayArticle.blocks.map(b => b.text).join("\n\n");
      const shortText = "The pond lay still.";
      const cached: CondenseResult = { text: unchanged ? source : shortText, level: "short",
        words: unchanged ? displayArticle.words : 4, sourceWords: displayArticle.words, unchanged };
      const peek = vi.fn((text: string, level: CondenseRequest["level"], kind?: CondenseRequest["kind"]) =>
        text === source && level === "short" && kind === "article" ? cached : undefined);
      await show({ article: displayArticle, page: undefined, onOpenPage: navigate, zoom: { condenser: { peek, text: generate }, private: false } }, 560);
      const live = outcome();
      expect(live.textContent).toBe("");
      expect(peek).not.toHaveBeenCalled();

      await press(".ts-pager .ts-zoom button", "Short");
      expect(outcome()).toBe(live);
      expect(live.textContent).toBe(unchanged ? "Article: full text unchanged" : "Article: shortened");
      expect(root.querySelector(".ts-in .zoom-shrunk .zoom-text .zoom-sr")?.textContent ?? null).toBe(unchanged ? null : shortText);
      expect(root.querySelectorAll(".ts-in .zoom-region [data-b]")).toHaveLength(unchanged ? displayArticle.blocks.length : 0);
      expect(peek).toHaveBeenCalledExactlyOnceWith(source, "short", "article", []);

      if (!unchanged) {
        await press(".ts-in .zoom-meta button", "Show all");
        expect(outcome()).toBe(live);
        expect(live.textContent).toBe("");
        expect(root.querySelectorAll(".ts-in .zoom-region [data-b]")).toHaveLength(displayArticle.blocks.length);
      }
    }
    expect(generate).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("recounts Typeset Pages when cached Short text replaces the full columns", async () => {
    const displayArticle = { ...article, url: "https://typeset-pages.fixture.invalid/cached-length" };
    const source = displayArticle.blocks.map(b => b.text).join("\n\n");
    const shortText = "The pond lay still.";
    const cached: CondenseResult = { text: shortText, level: "short", words: 4, sourceWords: displayArticle.words, unchanged: false };
    const peek = vi.fn((text: string, level: CondenseRequest["level"], kind?: CondenseRequest["kind"]) =>
      text === source && level === "short" && kind === "article" ? cached : undefined);
    const generate = vi.fn(async (_request: CondenseRequest): Promise<CondenseResult> => {
      throw new Error("This fixture only reads cached Short text.");
    });
    const { mini } = await import("../mini");
    const send = vi.spyOn(mini.intents, "send").mockRejectedValue(new Error("No host send in this fixture."));
    const open = vi.spyOn(mini.ui, "openView").mockImplementation(() => { throw new Error("No host open in this fixture."); });
    const navigate = vi.fn(() => { throw new Error("No external navigation in this fixture."); });
    await show({ article: displayArticle, page: undefined, onOpenPage: navigate, zoom: { condenser: { peek, text: generate }, private: false } }, 560);

    const columns = must(root.querySelector<HTMLElement>(".ts-in"), "columns");
    const normalWidth = must(Object.getOwnPropertyDescriptor(Element.prototype, "scrollWidth")?.get, "fixture column measurement");
    const shortColumns = () => {
      const result = columns.querySelector(".zoom-shrunk .zoom-text");
      if (!result) return null;
      const cap = Math.floor(px("--ts-page-w") / 8) * Math.round(px("--ts-page-h") / px("--ts-lh"));
      // Use the existing character/line approximation; reserve its same top fifth for the title and byline.
      return Math.ceil(0.2 + (result.querySelector(".zoom-sr")?.textContent?.length ?? 0) / cap);
    };
    Object.defineProperty(columns, "scrollWidth", { configurable: true, get() {
      const n = shortColumns();
      if (n === null) return normalWidth.call(this);
      const pitch = px("--ts-page-w") + px("--ts-gap");
      return n * pitch - px("--ts-gap");
    } });

    const fullCount = pageCountNow();
    expect(fullCount).toBeGreaterThan(1);
    expect(label()).toBe(`Page 1 of ${fullCount}`);
    expect(peek).not.toHaveBeenCalled();
    const short = must([...root.querySelectorAll<HTMLButtonElement>(".ts-pager .ts-zoom button")]
      .find(b => b.textContent?.trim() === "Short"), "Short");
    await act(() => { short.click(); });
    await settle();
    expect(columns.querySelector(".zoom-shrunk .zoom-text .zoom-sr")?.textContent).toBe(shortText);
    expect(columns.querySelector("[data-b]")).toBeNull();
    expect(shortColumns()).toBe(1);
    expect(columns.scrollWidth).toBe(px("--ts-page-w"));

    const shortened = { label: label(), range: root.querySelector(".ts-jump")?.getAttribute("aria-label") };
    await key("End");
    expect(peek).toHaveBeenCalledExactlyOnceWith(source, "short", "article", []);
    expect(generate).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect({ shortened, end: { at: Math.abs(shownAt()), label: label() } }).toEqual({
      shortened: { label: "Page 1 of 1", range: "Go to page, 1 to 1" },
      end: { at: 0, label: "Page 1 of 1" },
    });

    const showAll = must([...columns.querySelectorAll<HTMLButtonElement>(".zoom-meta button")]
      .find(b => b.textContent?.trim() === "Show all"), "Show all");
    await act(() => { showAll.click(); });
    await settle();
    expect(columns.querySelector(".zoom-shrunk")).toBeNull();
    expect(columns.querySelector("[data-b]")).not.toBeNull();
    expect(label()).toBe(`Page 1 of ${fullCount}`);
    expect(generate).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("lands on the exact original highlight page after shortening in Typeset Reader", async () => {
    const targetBlock = 25;
    const quote = "Paragraph 25 marker25";
    const id = "typeset-short-kept-25";
    const saved = { [page.url]: { ...page, updatedAt: 1, items: [
      { id, color: "yellow", at: 1, parts: [{ block: targetBlock, start: 0, end: quote.length, text: quote }] },
    ] } };
    const write = vi.fn(async (_key: string, _value: unknown) => { throw new Error("Jump must not write a highlight."); });
    S.resetHighlightsForTests({
      async get<T>(key: string) { return key === KV.highlights ? saved as T : undefined; },
      set: write,
    });
    settings.value = { ...settings.peek(), labsGathered: true, labsZoom: true };
    const shortText = `${quote} stands out in these notes.`;
    const sourceText = article.blocks.map(b => b.text).join("\n\n");
    const condense = vi.fn(async (_req: CondenseRequest): Promise<CondenseResult> => ({
      text: shortText, level: "short", words: shortText.split(/\s+/).length, sourceWords: article.words, unchanged: false,
    }));
    const notify = vi.spyOn(await import("../live"), "quietToast");
    const { mini } = await import("../mini");
    const send = vi.spyOn(mini.intents, "send").mockRejectedValue(new Error("No app intent in this fixture."));
    const open = vi.spyOn(mini.ui, "openView").mockImplementation(() => { throw new Error("No app hand-off in this fixture."); });
    const openPage = vi.fn();
    const rects = vi.mocked(Element.prototype.getClientRects);
    const originalRects = must(rects.getMockImplementation(), "synthetic block geometry");
    const markSelector = `mark[data-hl="${id}"]`;
    // In this fixture the saved range starts at character zero of its block. Give only that exact mark the block's geometry.
    rects.mockImplementation(function (this: Element) {
      const owner = this.matches(markSelector) ? this.closest("[data-b]") ?? this : this;
      return originalRects.call(owner);
    });

    await show({ gathered: true, onOpenPage: openPage, zoom: { condenser: { text: condense }, private: false } }, 560);
    const wantedPage = pageOfBlock(targetBlock);
    expect(wantedPage).toBeGreaterThan(0);
    expect(Math.abs(shownAt())).toBe(0);
    expect(root.querySelector(markSelector)?.textContent).toBe(quote);
    expect(root.querySelector(".hl-rail")).toBeNull();
    await act(() => button("Show highlights").click());
    await settle();
    const jump = () => button(`Jump to “${quote}”`);

    // Control: the actual Full jump and synthetic column geometry reach the wanted page before Short replaces the marks.
    await act(() => jump().click());
    await settle();
    expect(shownAt()).toBe(wantedPage);
    expect(root.querySelector(markSelector)?.classList.contains("hl-flash")).toBe(true);
    await key("Home");
    expect(Math.abs(shownAt())).toBe(0);
    expect(condense).not.toHaveBeenCalled();
    notify.mockClear();

    const short = must([...root.querySelectorAll<HTMLButtonElement>(".ts-pager .ts-zoom button")]
      .find(b => b.textContent?.trim() === "Short"), "Short");
    await act(() => short.click());
    await settle();
    expect(condense).toHaveBeenCalledExactlyOnceWith({ text: sourceText, kind: "article", level: "short", keep: [quote] });
    expect(root.querySelector(".zoom-text .zoom-sr")?.textContent).toBe(shortText);
    expect([...root.querySelectorAll(".zoom-keep")].map(el => el.textContent).join("")).toBe(quote);
    expect(root.querySelector(markSelector)).toBeNull();
    expect(jump().disabled).toBe(false);
    expect(Math.abs(shownAt())).toBe(0);

    await act(() => jump().click());
    await settle();
    expect(notify).not.toHaveBeenCalledWith("That passage isn't on the page any more.");
    expect(root.querySelector(markSelector)?.classList.contains("hl-flash")).toBe(true);
    expect(shownAt()).toBe(wantedPage);
    expect(label()).toBe(`Page ${wantedPage + 1} of ${pageCountNow()}`);
    expect(condense).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
    expect(openPage).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("opens a note's page when its reference is pressed", async () => {
    await show({}, 560);
    expect(must(root.querySelector(".ts-page"), "page").classList.contains("ts-pmargin")).toBe(false);
    const ref = must(root.querySelector<HTMLButtonElement>('[data-b="3"] button.ts-ref'), "reference");
    await act(async () => { ref.click(); });
    expect(document.activeElement?.id).toBe("ts-note-n1");
  });
});

describe("find in page", () => {
  it("searches the article shown and lands on the match's page", async () => {
    await show();
    const find = must(readerFinder.value, "finder");
    let r!: ReturnType<typeof find>;
    await act(async () => { r = find("marker25", false); });
    await settle();
    expect(r).toEqual({ found: true, count: 1, index: 1 });
    expect(shownAt()).toBe(pageOfBlock(25));
    expect(label()).toBe(`Page ${pageOfBlock(25) + 1} of ${pageCountNow()}`);
    await act(async () => { r = find("walden pond", false); });
    expect(r).toEqual({ found: false, count: 0 });
  });

  it("finds only the text shown when cached Short replaces the Typeset article", async () => {
    const local = { ...article, url: "https://typeset-find.fixture.invalid/visible-text" };
    const originalOnly = "marker25";
    const shortOnly = "silver today";
    const shortText = "The pond looked silver today.";
    const source = local.blocks.map(block => block.text).join("\n\n");
    const cached: CondenseResult = { text: shortText, level: "short", words: 5, sourceWords: local.words, unchanged: false };
    const peek = vi.fn((text: string, level: CondenseRequest["level"], kind?: CondenseRequest["kind"]) =>
      text === source && level === "short" && kind === "article" ? cached : undefined);
    const generate = vi.fn(async (_request: CondenseRequest): Promise<CondenseResult> => {
      throw new Error("Find fixture only reads cached Short text.");
    });
    const marks = new Map<string, { ranges: Range[] }>();
    vi.stubGlobal("CSS", Object.assign(Object.create(globalThis.CSS ?? null), { highlights: marks }));
    vi.stubGlobal("Highlight", class {
      ranges: Range[];
      constructor(...ranges: Range[]) { this.ranges = ranges; }
    });
    const { mini } = await import("../mini");
    const send = vi.spyOn(mini.intents, "send").mockRejectedValue(new Error("No host send in this fixture."));
    const open = vi.spyOn(mini.ui, "openView").mockImplementation(() => { throw new Error("No host open in this fixture."); });
    const navigate = vi.fn(() => { throw new Error("No navigation in this fixture."); });
    await show({ article: local, page: undefined, onOpenPage: navigate, zoom: { condenser: { peek, text: generate }, private: false } }, 560);

    const find = must(readerFinder.value, "local Typeset finder");
    const query = async (text: string) => {
      let result!: ReturnType<typeof find>;
      await act(() => { result = find(text, false); });
      await settle();
      return result;
    };
    const columns = must(root.querySelector<HTMLElement>(".ts-in"), "Typeset columns");
    expect(columns.textContent).toContain(originalOnly);
    expect(columns.textContent).not.toContain(shortOnly);
    expect(await query(shortOnly)).toEqual({ found: false, count: 0 });
    expect(await query(originalOnly)).toEqual({ found: true, count: 1, index: 1 });
    expect(shownAt()).toBe(pageOfBlock(25));
    expect(peek).not.toHaveBeenCalled();

    const short = must([...root.querySelectorAll<HTMLButtonElement>(".ts-pager .ts-zoom button")]
      .find(button => button.textContent?.trim() === "Short"), "Short");
    await act(() => { short.click(); });
    await settle();
    const visibleText = () => [...columns.querySelectorAll('.zoom-shrunk .zoom-text span[aria-hidden="true"]')]
      .map(token => token.textContent).join("");
    expect(columns.querySelector(".zoom-shrunk .zoom-text .zoom-sr")?.textContent).toBe(shortText);
    expect(visibleText()).toBe(shortText);
    expect(columns.textContent).not.toContain(originalOnly);
    expect(columns.querySelector("[data-b]")).toBeNull();
    const pager = must(root.querySelector<HTMLInputElement>(".ts-jump"), "surviving local page control");
    await act(() => { pager.focus(); });
    expect(document.activeElement).toBe(pager);
    const hiddenQuery = await query(originalOnly);
    expect(visibleText()).toBe(shortText);
    expect(marks.has("ts-find")).toBe(false);
    const visibleQuery = await query(shortOnly);
    expect(visibleText()).toBe(shortText);
    expect(document.activeElement).toBe(pager);
    const hit = marks.get("ts-find")?.ranges;
    const paintedTarget = (node: Node) => {
      const token = node.parentElement?.closest('.zoom-shrunk .zoom-text span[aria-hidden="true"]');
      return !!token && columns.contains(token);
    };
    const shortRange = hit?.[0] ? {
      count: hit.length, text: hit[0].toString(),
      drawn: paintedTarget(hit[0].startContainer) && paintedTarget(hit[0].endContainer),
    } : undefined;

    const showAll = must([...columns.querySelectorAll<HTMLButtonElement>(".zoom-meta button")]
      .find(button => button.textContent?.trim() === "Show all"), "local Show all");
    await act(() => { showAll.click(); });
    await settle();
    expect(columns.querySelector(".zoom-shrunk")).toBeNull();
    expect(columns.textContent).toContain(originalOnly);
    // The child restored Full without changing the outer Short choice; the same prior query must not reuse Short matches.
    expect(await query(shortOnly)).toEqual({ found: false, count: 0 });
    expect(marks.has("ts-find")).toBe(false);
    expect(await query(originalOnly)).toEqual({ found: true, count: 1, index: 1 });
    expect(peek).toHaveBeenCalledExactlyOnceWith(source, "short", "article", []);
    expect(generate).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect({ hiddenQuery, visibleQuery, shortRange }).toEqual({
      hiddenQuery: { found: false, count: 0 },
      visibleQuery: { found: true, count: 1, index: 1 },
      shortRange: { count: 1, text: shortOnly, drawn: true },
    });
  });

  it("recounts the same query when article text is replaced at the same address", async () => {
    await show();
    const find = must(readerFinder.value, "finder");
    let r!: ReturnType<typeof find>;
    await act(() => { r = find("marker25", false); });
    expect(r).toMatchObject({ found: true, count: 1 });
    const blocks = article.blocks.map((b) => ({ ...b, text: b.text.replace("marker25", "revised") }));
    await show({ article: { ...article, blocks } });
    await act(() => { r = find("marker25", false); });
    expect(r).toEqual({ found: false, count: 0 });
  });

  it("steps through matches from where the reader is, and lands in the spread that holds each", async () => {
    await show({}, 1400);
    const find = must(readerFinder.value, "finder");
    await key("End");
    let r!: ReturnType<typeof find>;
    // "Paragraph 3" also matches 30 to 39; a fresh search starts at the reader's place, near the end.
    await act(async () => { r = find("paragraph 3", false); });
    await settle();
    expect(r.count).toBe(11);
    expect(r.index).toBeGreaterThan(1);
    await act(async () => { r = find("paragraph 3", false); });
    await settle();
    const per = 2;
    const index = must(r.index, "match index");
    const want = pageOfBlock(index === 1 ? 3 : 28 + index);
    expect(shownAt()).toBe(want - (want % per));
  });

  it("is there only while the typeset page is shown", async () => {
    await show();
    expect(readerFinder.value).not.toBeNull();
    await act(async () => { render(null, root); });
    expect(readerFinder.value).toBeNull();
  });
});

describe("Reader settings", () => {
  it("offers Scroll or Pages with Typeset Reader on, and remembers the choice with the other Reader settings", async () => {
    const changes: unknown[] = [];
    await act(async () => { render(h(ReaderControls, { prefs: DEFAULT_READER, typeset: true, onChange: (p) => changes.push(p), onAsk: () => {} }), root); });
    const pages = must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Pages"), "Pages");
    await act(async () => { pages.click(); });
    expect(changes).toEqual([expect.objectContaining({ paged: true })]);
    await act(async () => { render(h(ReaderControls, { prefs: DEFAULT_READER, typeset: false, onChange: () => {}, onAsk: () => {} }), root); });
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Pages")).toBe(false);
  });
});

it("keeps horizontal wheel over overflowing Typeset code out of Pages and its cooldown", async () => {
  const fixtureArticle: typeof article = { ...article, blocks: [
    { t: "code", text: "long_word_".repeat(40) },
    { t: "code", text: "Short code" },
    ...article.blocks,
  ] };
  const fresh = async () => {
    await act(() => { render(null, root); });
    await show({ article: fixtureArticle, page: undefined });
    const n = pageCountNow();
    expect(n).toBeGreaterThan(2);
    expect(label()).toBe(`Page 1 of ${n}`);
    const code = must(root.querySelector<HTMLElement>('pre[data-b="0"]'), "overflowing Code block");
    const short = must(root.querySelector<HTMLElement>('pre[data-b="1"]'), "non-overflowing Code block");
    const passage = must(root.querySelector<HTMLElement>('p[data-b="2"]'), "article passage");
    Object.defineProperties(code, {
      clientWidth: { value: 320 }, scrollWidth: { value: 960 }, scrollLeft: { value: 300, writable: true },
    });
    Object.defineProperties(short, { clientWidth: { value: 320 }, scrollWidth: { value: 320 } });
    return { n, code, short, passage };
  };
  let now = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const wheelAt = async (target: Element, init: WheelEventInit) => {
    const event = new WheelEvent("wheel", { ...init, bubbles: true, cancelable: true });
    // Happy DOM models WheelEvent on UIEvent and does not retain MouseEvent modifiers.
    Object.defineProperty(event, "ctrlKey", { value: init.ctrlKey ?? false });
    await act(() => { target.dispatchEvent(event); });
    return { page: label(), prevented: event.defaultPrevented };
  };

  const first = await fresh();
  const nested = document.createElement("span");
  first.code.append(nested);
  const inside = await wheelAt(nested, { deltaX: 100, deltaY: 20 });
  nested.remove();

  now += 450;
  const second = await fresh();
  second.code.scrollLeft = 640;
  const edge = await wheelAt(second.code, { deltaX: 100, deltaY: 20 });
  const afterEdge = shownAt();
  // An independent vertical wheel at the same clock time must not be blocked by an outer page cooldown.
  await wheelAt(second.code, { deltaX: 20, deltaY: 100 });
  const verticalAdvance = shownAt() - afterEdge;

  now += 450;
  const controls = await fresh();
  expect(await wheelAt(controls.passage, { deltaX: 100, ctrlKey: true })).toEqual({ page: `Page 1 of ${controls.n}`, prevented: false });
  expect((await wheelAt(controls.short, { deltaX: 100 })).page).toBe(`Page 2 of ${controls.n}`);
  now += 450;
  const background = await fresh();
  expect((await wheelAt(background.passage, { deltaX: 100 })).page).toBe(`Page 2 of ${background.n}`);

  expect({ inside, edge, verticalAdvance }).toEqual({
    inside: { page: `Page 1 of ${first.n}`, prevented: false },
    edge: { page: `Page 1 of ${second.n}`, prevented: false },
    verticalAdvance: 1,
  });
});

it("scrolling the Highlights rail does not turn the underlying article page", async () => {
  await show({ gathered: true });
  await act(async () => { button("Show highlights").click(); });
  const rail = must(root.querySelector(".hl-rail"), "highlights rail");
  const wheel = async (target: Element) => {
    await act(async () => { target.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 80 })); });
    await settle();
  };
  expect(Math.abs(shownAt())).toBe(0);
  await wheel(rail);
  expect(Math.abs(shownAt())).toBe(0);
  await wheel(must(root.querySelector(".ts-in p"), "article paragraph"));
  expect(shownAt()).toBe(1);
});

it("lets a note editor scroll without turning the underlying article page", async () => {
  await show();
  const n = pageCountNow();
  const note = document.createElement("textarea");
  note.value = Array.from({ length: 20 }, (_, i) => `Note line ${i}`).join("\n");
  must(root.querySelector(".ts-in"), "article").append(note);
  try {
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 80 });
    await act(() => { note.dispatchEvent(event); });
    expect(label()).toBe(`Page 1 of ${n}`);
    expect(event.defaultPrevented).toBe(false);
  } finally { note.remove(); }
});

it.each([
  { mode: 1, amount: 3 },
  { mode: 2, amount: 1 },
])("turns a page on ordinary wheel movement reported in unit $mode", async ({ mode, amount }) => {
  await show();
  const n = pageCountNow();
  expect(label()).toBe(`Page 1 of ${n}`);
  const paragraph = must(root.querySelector(".ts-in p"), "article paragraph");
  await act(async () => { paragraph.dispatchEvent(new WheelEvent("wheel", { deltaMode: mode, deltaY: amount, bubbles: true })); });
  expect(label()).toBe(`Page 2 of ${n}`);
});
