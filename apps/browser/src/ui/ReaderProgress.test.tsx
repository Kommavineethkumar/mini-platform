// Reader: a reading-progress line that follows the scroll, and the word count under the title.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { applyMotion } from "@mini/kit";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";
import type { Article } from "../core/reader";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
vi.mock("../state", () => ({ settings }));
vi.mock("../mini", () => ({ mini: { kv: {}, intents: { send: async () => ({ ok: true }) } } }));
vi.mock("../live", () => ({ quietToast: () => undefined }));
vi.mock("../clipboard", () => ({ copyText: async () => true }));

const { ReaderView, DEFAULT_READER } = await import("./Reader");

const article: Article & { url: string } = {
  url: "https://example.com/mill", title: "The mill", byline: "Ann", siteName: "", minutes: 6, words: 1240, text: "",
  blocks: [{ t: "p", text: "The river ran past the mill all summer." }],
};

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

it("shows the word count beside the reading time", async () => {
  await act(async () => { render(h(ReaderView, { article, prefs: DEFAULT_READER }), root); });
  expect(root.querySelector(".rm")?.textContent).toBe("Ann · 6 min read · 1,240 words");
});

it("fills the progress line as the article scrolls", async () => {
  await act(async () => { render(h(ReaderView, { article, prefs: DEFAULT_READER }), root); });
  const bar = root.querySelector('[role="progressbar"]') as HTMLElement;
  expect(bar.getAttribute("aria-label")).toBe("Reading progress");
  const el = root.querySelector(".reader") as HTMLElement;
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: 2000 });
  Object.defineProperty(el, "clientHeight", { configurable: true, value: 500 });
  el.scrollTop = 750;
  await act(async () => { el.dispatchEvent(new Event("scroll")); await new Promise((r) => setTimeout(r, 40)); });
  expect(bar.getAttribute("aria-valuenow")).toBe("50");
  expect(bar.getAttribute("aria-valuetext")).toBe("50% read, 3 min left");
  expect(bar.querySelector<HTMLElement>(".reader-progress-fill")?.style.transform).toBe("scaleX(0.5)");
});

it("offers Back to top once the reader is more than a screen down", async () => {
  await act(async () => { render(h(ReaderView, { article, prefs: DEFAULT_READER }), root); });
  const el = root.querySelector(".reader") as HTMLElement;
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: 3000 });
  Object.defineProperty(el, "clientHeight", { configurable: true, value: 500 });
  const top = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Back to top");
  expect(top()).toBeUndefined();
  const scrollTo = vi.fn((o: ScrollToOptions) => { el.scrollTop = o.top ?? 0; });
  el.scrollTo = scrollTo as unknown as HTMLElement["scrollTo"];
  el.scrollTop = 900;
  await act(async () => { el.dispatchEvent(new Event("scroll")); await new Promise((r) => setTimeout(r, 40)); });
  expect(top()?.getAttribute("type")).toBe("button");
  expect(root.querySelector(".reader-left")?.textContent).toBe("4 min left");
  await act(async () => { top()?.click(); });
  await act(async () => { el.dispatchEvent(new Event("scroll")); await new Promise((r) => setTimeout(r, 40)); });
  expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));
  expect(top()).toBeUndefined();
});

it("gives the pill a lane of its own width, a strip of the paper where the article leaves no margin", async () => {
  await act(async () => { render(h(ReaderView, { article, prefs: DEFAULT_READER }), root); });
  const el = root.querySelector(".reader") as HTMLElement;
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: 3000 });
  Object.defineProperty(el, "clientHeight", { configurable: true, value: 500 });
  el.scrollTop = 900;
  await act(async () => { el.dispatchEvent(new Event("scroll")); await new Promise((r) => setTimeout(r, 40)); });
  expect(root.querySelector(".reader-progress > .reader-top-lane > .reader-top-row > .reader-top")).not.toBeNull();
  const css = readFileSync(join(process.cwd(), "src/ui/ReaderProgress.css"), "utf8");
  expect(css).toMatch(/\.reader-top-lane \{[^}]*container: reader-top \/ inline-size/);
  expect(css).toMatch(/@container reader-top \(max-width: 1040px\) \{\s*\.reader-top-row \{ top: 0; left: 0; right: 0;[^}]*background: inherit/);
});

it("gives the highlights the article's width when they gather under it", () => {
  const css = readFileSync(join(process.cwd(), "src/ui/styles.css"), "utf8");
  expect(css).toMatch(/@container \(max-width: 900px\) \{[^@]*\.hl-rail \{ grid-column: 1; width: 100%;[^}]*max-width: 680px/);
});

it("uses Mini's current motion preference for Back to top, falling back to the system", async () => {
  const doc = root.ownerDocument;
  const motion = doc.documentElement.getAttribute("data-motion");
  const before = motion === "full" ? "full" : motion === "reduced" ? (doc.documentElement.hasAttribute("data-motion-off") ? "off" : "reduced") : "system";
  const media = vi.spyOn(globalThis, "matchMedia");
  try {
    await act(async () => { render(h(ReaderView, { article, prefs: DEFAULT_READER }), root); });
    const scroller = root.querySelector<HTMLElement>(".reader");
    if (!scroller) throw new Error("Expected the Reader.");
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 3000 });
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 500 });
    scroller.scrollTop = 900;
    await act(async () => { scroller.dispatchEvent(new Event("scroll")); await new Promise((r) => setTimeout(r, 40)); });
    const button = root.querySelector<HTMLButtonElement>(".reader-top");
    if (!button) throw new Error("Expected Back to top.");
    const top = vi.fn();
    Object.defineProperty(scroller, "scrollTo", { configurable: true, value: top });

    const cases = [
      ["reduced", false, "auto"],
      ["off", false, "auto"],
      ["full", true, "smooth"],
      ["system", true, "auto"],
      ["system", false, "smooth"],
    ] as const;
    for (const [pref, systemReduced, behavior] of cases) {
      media.mockReturnValue({ matches: systemReduced } as MediaQueryList);
      applyMotion(pref, doc);
      await act(() => { button.click(); });
      expect(top).toHaveBeenLastCalledWith({ top: 0, behavior });
    }
    expect(top).toHaveBeenCalledTimes(cases.length);
  } finally {
    media.mockRestore();
    applyMotion(before, doc);
  }
});

it.each([
  { detail: 0, viewportFocused: true, movesFocus: true },
  { detail: 1, viewportFocused: true, movesFocus: false },
  { detail: 0, viewportFocused: false, movesFocus: false },
])("only returns focus to the original Reader heading for a foreground keyboard activation (%j)", async ({ detail, viewportFocused, movesFocus }) => {
  const focused = vi.spyOn(root.ownerDocument, "hasFocus").mockReturnValue(viewportFocused);
  try {
    await act(async () => { render(h(ReaderView, { article, prefs: DEFAULT_READER }), root); });
    const scroller = root.querySelector<HTMLElement>(".reader");
    const title = root.querySelector("h1");
    if (!scroller || !title) throw new Error("Expected the Reader and its title.");
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 3000 });
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 500 });
    scroller.scrollTop = 900;
    await act(async () => { scroller.dispatchEvent(new Event("scroll")); await new Promise((r) => setTimeout(r, 40)); });
    const button = root.querySelector<HTMLButtonElement>(".reader-top");
    if (!button) throw new Error("Expected Back to top.");
    button.focus();
    const top = vi.fn((opts: ScrollToOptions) => { scroller.scrollTop = opts.top ?? 0; });
    Object.defineProperty(scroller, "scrollTo", { configurable: true, value: top });
    act(() => { button.dispatchEvent(new MouseEvent("click", { detail, bubbles: true, cancelable: true })); });
    expect(top).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ top: 0 }));
    expect(root.ownerDocument.activeElement).toBe(movesFocus ? title : button);
  } finally { focused.mockRestore(); }
});
