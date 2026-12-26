// @vitest-environment happy-dom
// A note's quotes in the Notes view: the chip in the preview, the button by the quote in the write view, and "Sources in this
// note" with its list, Undo and copy; in a view-only note, and where the app that opens a source is missing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const URL_A = "https://docs.example/ring", CITE = `> — Source: [Ring buffers](${URL_A}) · via Browser`;
const PDF = "> — Source: Attention · papers/attention.pdf, page 3 · via Reader";
const NOTE = `Reading\n\n> one\n\n> two\n\n${CITE}\n\nmine\n\n> the passage\n\n${PDF}\n\nAfter`;

const mocks = vi.hoisted(() => ({
  params: {} as Record<string, unknown>, openView: vi.fn(), send: vi.fn(async () => ({ ok: true, status: "ok" })), toastError: vi.fn(),
  request: vi.fn(async (): Promise<unknown> => [{ id: "dev.mini.browser" }, { id: "dev.mini.reader" }]),
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async (): Promise<unknown[]> => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (real) => ({
  ...(await real<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return mocks.params; }, slot: "pane" }, request: mocks.request, intents: { send: mocks.send },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: mocks.toastError, openView: mocks.openView },
  },
}));
import { App } from "../src/App";
import { Markdown } from "../src/markdown";
import { kinLab } from "../src/kinLinks";
import { useSourcesPanel } from "../src/sources/useSourcesPanel";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const writeText = vi.fn(async (_t: string) => {});
Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const wait = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); await tick(); };
const start = async (mode: "write" | "preview" = "write", text = NOTE, pinned = false) => {
  mocks.params = { noteId: "n_1", mode };
  mocks.api.list.mockResolvedValue([{ id: "n_1", text, title: "Reading", pinned, createdAt: 1, updatedAt: 5 }]);
  await act(async () => { render(<App />, host); }); await tick();
};
const must = <T,>(v: T | null | undefined, what = "it"): T => { if (v === null || v === undefined) throw new Error(`${what} is not there`); return v; };
const box = () => must(host.querySelector<HTMLTextAreaElement>("textarea.body"), "the text");
const put = async (words: string) => { const ta = box(), i = ta.value.indexOf(words); await act(async () => { ta.focus(); ta.setSelectionRange(i, i); document.dispatchEvent(new Event("selectionchange")); }); await tick(); };
const press = async (el: Element | null | undefined) => { await act(async () => { (must(el, "what to press") as HTMLElement).click(); }); await wait(); };
const key = async (el: Element, k: string, more: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }); await act(async () => { el.dispatchEvent(e); }); await tick(); return e.defaultPrevented; };
const bar = () => document.querySelector<HTMLElement>(".source-bar button");
const opened = () => mocks.openView.mock.calls.map(([o]) => [o.app, o.params]);
const sheet = () => document.querySelector<HTMLElement>('.mini-sheet');
const button = (name: string) => [...(sheet()?.querySelectorAll("button") ?? [])].find((b) => (b.textContent ?? "").trim() === name);
const menuRow = async () => { await press(host.querySelector('.editor .bar [aria-label="More"]')); return [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent === "Sources in this note"); };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.request.mockResolvedValue([{ id: "dev.mini.browser" }, { id: "dev.mini.reader" }]);
  mocks.api.update.mockImplementation(async (id: string, p: object) => ({ id, text: NOTE, title: "Reading", pinned: false, createdAt: 1, updatedAt: 9, ...p }));
});
afterEach(() => { render(null, host); kinLab.set(false); });

describe("in the preview", () => {
  it("a source line says where it is from and has one chip that opens it; quotes that share a line each open at their words", async () => {
    await start("preview");
    const chips = [...host.querySelectorAll<HTMLElement>(".md-source")];
    expect(chips.map((c) => c.textContent)).toEqual(["Open docs.example", "Open in Reader · p. 3"]);
    expect(chips[0]?.closest("p")?.textContent).toBe("— Source: Ring buffers · via Browser Open docs.example");
    expect(chips[0]?.getAttribute("href")).toBe(URL_A);
    await press(chips[0]); await press(chips[1]);
    const each = [...host.querySelectorAll<HTMLElement>(".md-quote-open")];
    expect(each.map((b) => b.getAttribute("aria-label"))).toEqual(["Open docs.example, at this quote", "Open docs.example, at this quote"]);
    await press(each[0]);
    expect(opened()).toEqual([["dev.mini.browser", { url: URL_A }], ["dev.mini.reader", { path: "papers/attention.pdf", page: 3, quote: "the passage" }], ["dev.mini.browser", { url: URL_A, quote: "one" }]]);
  });
  it("without the Reader it is said, and nothing opens", async () => {
    mocks.request.mockResolvedValue([{ id: "dev.mini.browser" }]);
    await start("preview");
    await press(host.querySelectorAll(".md-source")[1]);
    expect(mocks.openView).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith("The Reader is not installed here. Install it from the Library, then try again.");
  });
  it("Kin: from a pinned note the tab is named as opened from it, with a quote or without", async () => {
    kinLab.set(true);
    await start("preview", NOTE, true);
    await press(host.querySelector(".md-source")); await press(host.querySelector(".md-quote-open"));
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith({ intent: "open.url", data: { url: URL_A, kinFrom: "n_1" } });
    expect(opened()).toEqual([["dev.mini.browser", { url: URL_A, quote: "one", kinFrom: "n_1" }]]);
  });
  it("where nothing can be opened from (Trash, an earlier version) the line is drawn as any other text", async () => {
    await act(async () => { render(<Markdown note text={NOTE} readOnly />, host); });
    expect(host.querySelector(".md-source, .md-quote-open")).toBeNull();
    expect(host.querySelector(`a[href="${URL_A}"]`)?.textContent).toBe("Ring buffers");
  });
});

describe("in the write view", () => {
  it("the button is there in a quote and on its source line, and nowhere else", async () => {
    await start(); await put("After");
    expect(bar()).toBeNull();
    await put("two");
    expect(bar()?.textContent).toBe("Open docs.example");
    await press(bar());
    await put("the passage");
    expect(bar()?.textContent).toBe("Open in Reader · p. 3");
    await put("— Source: Attention");
    await press(bar());
    expect(opened()).toEqual([["dev.mini.browser", { url: URL_A, quote: "two" }], ["dev.mini.reader", { path: "papers/attention.pdf", page: 3, quote: "the passage" }]]);
    await put("mine");
    expect(bar()).toBeNull();
  });
  it("Alt+F10 goes to it and Escape comes back; Escape in the text puts it away until the caret leaves", async () => {
    await start(); await put("the passage");
    expect(host.textContent).toContain("Alt+F10 goes to the button that opens it.");
    expect(await key(box(), "F10", { altKey: true })).toBe(true);
    expect(document.activeElement).toBe(bar());
    await key(must(bar()), "Escape");
    expect(document.activeElement).toBe(box());
    expect(bar()).not.toBeNull();
    expect(await key(box(), "Escape")).toBe(true);
    expect(bar()).toBeNull();
    expect(await key(box(), "Escape")).toBe(false);
    await put("After"); await put("the passage");
    expect(bar()).not.toBeNull();
  });
  it("a Cmd- or Ctrl-click on the source line opens it; a plain click and one in the quote's words do not", async () => {
    await start();
    const click = async (words: string, more: MouseEventInit) => { await put(words); await act(async () => { box().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...more })); }); await wait(); };
    await click("— Source: Attention", {}); await click("the passage", { metaKey: true });
    expect(mocks.openView).not.toHaveBeenCalled();
    await click("— Source: Attention", { ctrlKey: true });
    expect(opened()).toEqual([["dev.mini.reader", { path: "papers/attention.pdf", page: 3, quote: "the passage" }]]);
  });
});

describe("Sources in this note", () => {
  it("is in More from two sources on, and for one web page, which can have a copy kept; not for one PDF", async () => {
    await start("write", `Reading\n\n> the passage\n\n${PDF}`);
    expect(await menuRow()).toBeUndefined();
    render(null, host);
    await start("write", `Reading\n\n> one\n\n${CITE}`);
    expect(await menuRow()).toBeTruthy();
    render(null, host);
    await start();
    expect(await menuRow()).toBeTruthy();
  });
  it("lists each once, opens one, and goes to a quote in the note", async () => {
    await start(); await press(await menuRow());
    expect([...(sheet()?.querySelectorAll(".sources-list > li") ?? [])].map((l) => [l.querySelector(".mini-lr")?.textContent, l.querySelectorAll(".sources-quote").length])).toEqual([[expect.stringContaining("Ring buffers"), 2], [expect.stringContaining("attention.pdf · page 3 · 1 quote"), 1]]);
    await press(sheet()?.querySelectorAll(".mini-lr button, button.mini-lr, .mini-lr[role=button]")[1]);
    expect(opened()).toEqual([["dev.mini.reader", { path: "papers/attention.pdf", page: 3 }]]);
    await press(sheet()?.querySelectorAll(".sources-quote")[2]);
    await wait();
    expect(document.querySelector(".sources-list")).toBeNull();
    const ta = box();
    expect(ta.value.slice(ta.selectionStart, ta.selectionEnd)).toBe("> the passage");
  });
  it("adds the list once, saves it as typing does, and Undo puts the note back", async () => {
    await start(); await press(await menuRow());
    await press(button("Add a source list at the end"));
    const made = `${NOTE}\n\n## Sources\n\n1. [Ring buffers](${URL_A}) · docs.example\n2. Attention · attention.pdf, page 3`;
    expect(box().value).toBe(made);
    expect(sheet()?.textContent).toContain("Added at the end of the note.");
    expect(button("Add a source list at the end") ?? button("Update the source list")).toBeUndefined();
    await press(button("Undo"));
    expect(box().value).toBe(NOTE);
    expect(button("Add a source list at the end")).toBeTruthy();
  });
  it("adds it in Preview too, where there is no text box", async () => {
    await start("preview"); await press(await menuRow());
    await press(button("Add a source list at the end"));
    expect([...host.querySelectorAll(".preview h2")].map((h) => h.textContent)).toEqual(["Sources"]);
    await press(button("Undo"));
    expect(host.querySelector(".preview h2")).toBeNull();
  });
  it("copies the list, with a PDF by its file and never its folder", async () => {
    await start(); await press(await menuRow());
    await press(button("Copy sources"));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(`1. [Ring buffers](${URL_A}) · docs.example\n2. Attention · attention.pdf, page 3`);
  });
  it("in a note that is view only, sources open and copy, and nothing offers to write", async () => {
    const onInput = vi.fn();
    const ref = { current: null };
    let go: (() => void) | undefined;
    const View = () => { const p = useSourcesPanel({ sel: { kind: "note", id: "n_1" }, draft: NOTE, text: NOTE, taRef: ref, previewRef: ref, composition: ref, fixed: true, previewing: false, onInput, onOpen: vi.fn() }); go = p.start; return <>{p.sheet}</>; };
    await act(async () => { render(<View />, host); });
    await act(async () => { go?.(); });
    expect(button("Copy sources")).toBeTruthy();
    expect(button("Add a source list at the end")).toBeUndefined();
  });
});
