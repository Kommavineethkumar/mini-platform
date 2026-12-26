// @vitest-environment happy-dom
// "Your sources" beside an open note, in the real App with the real `kept.items` client over fake apps: how it is reached, what
// it lists, that a press writes the quote at the caret and the keyboard stays on the list, and where it is not offered.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { createKeptClient, type KeptClient } from "../src/kept/client";
import { fakeHost, type FakeProvider } from "./kept-contract";

const QUAY = "https://en.wikipedia.org/wiki/Quay";
const NOTE = "Raising the wall\n\nBefore\n\n\n\nAfter";
const mocks = vi.hoisted(() => ({
  params: {} as Record<string, unknown>, openView: vi.fn(), client: null as KeptClient | null, settings: {} as Record<string, unknown>, width: 900,
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async (): Promise<unknown[]> => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("../src/kept/host", () => ({ keptClient: () => mocks.client }));
vi.mock("@mini/sdk", async (real) => ({
  ...(await real<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return mocks.settings; }, view: { get params() { return mocks.params; }, slot: "pane" }, request: vi.fn(async () => [{ id: "dev.mini.browser" }, { id: "dev.mini.reader" }, { id: "dev.mini.agent" }]), intents: { send: vi.fn() },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: mocks.openView },
  },
}));
import { App } from "../src/App";

globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const wide = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
const root = document.createElement("div");
document.body.append(root);

const browser = (x: Partial<FakeProvider> = {}): FakeProvider => ({
  appId: "dev.mini.browser", appName: "Browser", ns: "browser",
  list: () => ({ sources: [{ id: "highlights", label: "Highlights" }], items: [{ id: "hl-1", source: "highlights", title: "Quay", snippet: "First words", badge: "2 highlights", updatedAt: 5, open: { view: "main", params: { url: QUAY, quote: "First words" } } }] }),
  about: (raw: unknown) => ((raw as { subject: { url?: string } }).subject.url === QUAY
    ? { sections: [{ id: "highlights", label: "Highlights on this page", total: 2, items: ["First words", "Second words"].map((w, i) => ({ id: `hl-1-${i}`, source: "highlights", title: w, snippet: "Quay", updatedAt: 5 - i, open: { view: "main", params: { url: QUAY, quote: w } } })) }] } : { sections: [] }),
  ...x,
});
const agent = (): FakeProvider => ({
  appId: "dev.mini.agent", appName: "Agent", ns: "agent",
  list: () => ({ sources: [{ id: "memory", label: "Memory", private: true }], items: [{ id: "m", source: "memory", title: "The staging server is called…", updatedAt: 2, open: { view: "main", params: { memory: "m" } } }] }),
  item: () => ({ item: { id: "m", source: "memory", title: "The staging server is called…", open: { view: "main" } }, text: "The staging server is called Orion." }),
});
let host: ReturnType<typeof fakeHost>;
const use = (list: FakeProvider[]) => { host = fakeHost(list); mocks.client = createKeptClient({ ...host.deps, timeoutMs: 100 }); };

const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const wait = async (ms = 10) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(); };
const must = <T,>(v: T | null | undefined, what = "it"): T => { if (v === null || v === undefined) throw new Error(`${what} is not there`); return v; };
const start = async (x: Record<string, unknown> = {}) => {
  mocks.params = { noteId: "n_1", mode: "write", ...x };
  mocks.api.list.mockResolvedValue([{ id: "n_1", text: NOTE, title: "Raising the wall", pinned: false, createdAt: 1, updatedAt: 5 }]);
  await act(async () => { render(<App />, root); }); await tick();
};
const box = () => must(root.querySelector<HTMLTextAreaElement>("textarea.body"), "the text");
const caret = async (at: number) => { await act(async () => { box().focus(); box().setSelectionRange(at, at); }); };
const key = async (el: EventTarget, k: string, more: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }); await act(async () => { el.dispatchEvent(e); }); await wait(); return e.defaultPrevented; };
const panel = () => document.querySelector<HTMLElement>("aside.gather");
const rows = () => [...document.querySelectorAll<HTMLElement>(".gather-row .mini-lr-main")];
const byWords = (w: string) => must(rows().find((r) => r.textContent?.includes(w)), w);
const press = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await wait(); };
const shortcut = () => key(window, "(", { ctrlKey: true, shiftKey: true, code: "Digit9" });
const MIDDLE = NOTE.indexOf("\n\nAfter") - 1;

beforeEach(() => {
  vi.clearAllMocks(); mocks.settings = {}; mocks.width = 900;
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return mocks.width; } });
  mocks.api.update.mockImplementation(async (id: string, p: object) => ({ id, text: NOTE, title: "Raising the wall", pinned: false, createdAt: 1, updatedAt: 9, ...p }));
  use([browser(), agent()]);
});
afterEach(() => { render(null, root); if (wide) Object.defineProperty(HTMLElement.prototype, "clientWidth", wide); });

describe("Your sources", () => {
  it("asks no app until it is opened, from More or by its shortcut, and the keyboard goes to its search", async () => {
    await start(); await caret(MIDDLE);
    const asked = () => host.calls.filter((c) => c.action === "browser.kept.about.v1").length;
    expect(asked()).toBe(0);
    await act(async () => { must(root.querySelector<HTMLElement>('.editor .bar [aria-label="More"]')).click(); }); await wait();
    await act(async () => { must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.startsWith("Add from your sources"))).click(); }); await wait(); await wait(); await wait();
    expect(document.activeElement).toBe(must(panel()).querySelector("input"));
    // The page's one row became its two highlights.
    expect(rows().map((r) => r.querySelector(".gather-words")?.textContent)).toEqual(["First words", "Second words", "The staging server is called…"]);
    expect(asked()).toBeGreaterThan(0);
  });
  it("a press writes at the caret and stays on the list; two from one page share a source line; Escape goes back to the text", async () => {
    await start(); await caret(MIDDLE); await shortcut(); await wait(30);
    await press(byWords("First words"));
    expect(document.activeElement).toBe(byWords("First words"));
    await press(byWords("Second words"));
    const want = `Raising the wall\n\nBefore\n\n> First words\n\n> Second words\n\n> — Source: [Quay](${QUAY}) · via Browser\n\nAfter`;
    expect(box().value).toBe(want);
    await wait(300); await wait();
    expect(byWords("First words").textContent).toContain("In this note");
    // Pressed again it is shown there, not written twice.
    await press(byWords("First words"));
    expect(box().value).toBe(want);
    await act(async () => { box().setSelectionRange(want.indexOf("After"), want.indexOf("After")); byWords("Second words").focus(); });
    await key(document.activeElement as Element, "Escape");
    expect([document.activeElement === box(), box().selectionStart, !!panel()]).toEqual([true, want.indexOf("After"), true]);
  });
  it("words an app cut short are asked for in full before they are written", async () => {
    await start(); await caret(MIDDLE); await shortcut(); await wait(30);
    await press(byWords("staging server"));
    expect(box().value).toContain("> The staging server is called Orion.\n\n> — Source: Memory · via Agent\n\nAfter");
  });
  it("several ticked under their page go in together, whole, over its one source line, and the ticks are gone", async () => {
    const LONG = "First words and many more of them";
    use([browser({ item: (raw: unknown) => { const { id } = raw as { id: string }, i = Number(id.at(-1)); return { item: { id, source: "highlights", title: i ? "Second words" : "First words", open: { view: "main" } }, text: i ? "Second words" : LONG }; },
      about: () => ({ sections: [{ id: "highlights", label: "Highlights", total: 2, items: ["First words…", "Second words"].map((w, i) => ({ id: `hl-1-${i}`, source: "highlights", title: w, snippet: "Quay", updatedAt: 5 - i, open: { view: "main", params: { url: QUAY, quote: w.replace("…", "") } } })) }] }) })]);
    await start(); await caret(MIDDLE); await shortcut(); await wait(30);
    expect(document.querySelector(".gather-name")?.textContent).toBe("Quayen.wikipedia.org");
    const boxes = () => [...document.querySelectorAll<HTMLElement>('.gather [role="checkbox"]')];
    expect(boxes().map((b) => b.getAttribute("aria-label"))).toEqual(["Choose all from Quay", "Choose: First words…", "Choose: Second words"]);
    await press(must(boxes()[1])); expect(must(boxes()[0]).getAttribute("aria-checked")).toBe("mixed");
    await press(must([...document.querySelectorAll<HTMLElement>(".gather-chosen button")].find((b) => b.textContent === "Clear")));
    expect(rows()).toContain(document.activeElement);
    await press(must(boxes()[0])); expect(document.querySelector(".gather-chosen")?.textContent).toContain("2 chosen");
    // The same rows can be asked about instead: whole, to the Agent, with nothing written.
    await press(must([...document.querySelectorAll<HTMLElement>(".gather-chosen button")].find((b) => b.textContent === "Ask about these"))); await wait(20);
    expect(mocks.openView.mock.lastCall?.[0]).toMatchObject({ app: "dev.mini.agent", view: "panel", params: { askedIn: { app: "notes", id: "n_1" }, attachments: [{ title: "Quay", text: `“${LONG}”\n\n“Second words”`, part: "quotes" }] } });
    expect([box().value, document.querySelector(".gather-chosen")?.textContent?.startsWith("2 chosen")]).toEqual([NOTE, true]);
    await press(must([...document.querySelectorAll<HTMLElement>(".gather-chosen button")].find((b) => b.textContent === "Add to note")));
    expect(box().value).toBe(`Raising the wall\n\nBefore\n\n> ${LONG}\n\n> Second words\n\n> — Source: [Quay](${QUAY}) · via Browser\n\nAfter`);
    expect(document.querySelector(".gather-chosen")).toBeNull();
    expect(panel()?.textContent).toContain("Added 2 to the note.");
    await wait(300); await wait();
    expect(boxes().every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
  });
  it("Clear and Show more go with their own press, and the keyboard stays on the list", async () => {
    use([browser({ about: () => ({ sections: [] }), list: () => ({ sources: [{ id: "highlights", label: "Highlights" }], items: Array.from({ length: 45 }, (_, i) => ({ id: `h${i}`, source: "highlights", title: `Words ${i}`, updatedAt: 100 - i, open: { view: "main", params: { url: `https://e.example/${i}`, quote: `Words ${i}` } } })) }) })]);
    await start(); await caret(MIDDLE); await shortcut(); await wait(30);
    const before = rows().length, more = must([...document.querySelectorAll<HTMLElement>(".gather button")].find((b) => b.textContent === "Show more"));
    await press(more);
    expect(rows().length).toBeGreaterThan(before);
    expect(more.isConnected).toBe(false);
    expect(document.activeElement).toBe(rows()[before]);
  });
  it("a search asks the apps, and marks where the words stand", async () => {
    const found = { id: "hl-1-1", source: "highlights", title: "Second words", snippet: "Quay", match: "Your note: ask Mira", open: { view: "main", params: { url: QUAY, quote: "Second words" } } };
    use([browser({ list: (raw: unknown) => ({ sources: [{ id: "highlights", label: "Highlights" }], items: (raw as { query?: string }).query === "mira" ? [found] : [] }) })]);
    await start(); await shortcut(); await wait(30);
    const input = must(panel()?.querySelector("input"));
    await act(async () => { input.value = "mira"; input.dispatchEvent(new Event("input", { bubbles: true })); }); await wait(500); await wait();
    expect(rows()).toHaveLength(1);
    expect(document.querySelector(".gather-line")?.textContent).toBe("Your note: ask Mira");
    expect(document.querySelector(".gather-line mark")?.textContent).toBe("Mira");
  });
  it("a saved article opens in Articles, not at its address in the Browser", async () => {
    use([{ appId: "dev.mini.articles", appName: "Articles", ns: "articles", list: () => ({ sources: [{ id: "highlights", label: "Article highlights", private: true }], items: [{ id: "a", source: "highlights", title: "The tide", snippet: "Limpets", open: { view: "main", params: { article: "p1", highlight: "h1", url: QUAY, quote: "The tide" } } }] }) }]);
    await start(); await shortcut(); await wait(30);
    await key(byWords("The tide"), "Enter", { shiftKey: true });
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.articles", view: "main", params: { article: "p1", highlight: "h1", url: QUAY, quote: "The tide" } });
    await press(byWords("The tide"));
    expect(box().value).toContain(`> The tide\n\n> — Source: [Limpets](${QUAY}) · via Articles`);
  });
  it("arrows and Enter work from the search, and Shift+Enter opens the place instead", async () => {
    await start(); await shortcut(); await wait(30);
    const input = must(panel()?.querySelector("input"));
    await key(input, "ArrowDown"); expect(document.activeElement).toBe(rows()[0]);
    await key(document.activeElement as Element, "ArrowDown"); expect(document.activeElement).toBe(rows()[1]);
    await key(document.activeElement as Element, "Enter", { shiftKey: true });
    expect(mocks.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.browser", params: { url: QUAY, quote: "Second words" } }));
    expect(box().value).toBe(NOTE);
    await key(rows()[1] as Element, "ArrowUp"); await key(rows()[0] as Element, "ArrowUp"); expect(document.activeElement).toBe(input);
  });
  it("with the caret never put in the text it goes to the end of the note", async () => {
    await start(); box().blur(); await shortcut(); await wait(30);
    await press(byWords("Second words"));
    expect(box().value.startsWith(`${NOTE}\n\n> Second words`)).toBe(true);
  });
  it("where there is no room beside the text it is a sheet", async () => {
    mocks.width = 420;
    await start(); await caret(MIDDLE); await shortcut(); await wait(30);
    expect(panel()).toBeNull();
    expect(document.querySelector('.mini-sheet [aria-label="Search your sources"]')).not.toBeNull();
  });
  it("an app that does not answer is named, and the rest are there", async () => {
    use([browser({ list: () => new Promise(() => {}) }), agent()]);
    await start(); await shortcut(); await wait(180);
    expect(rows()).toHaveLength(1);
    expect(panel()?.textContent).toContain("Browser did not answer in time. Try again");
  });
  it("from the / menu the slash goes and the list opens", async () => {
    mocks.settings = { labsQuickInsert: true };
    await start(); await caret(MIDDLE);
    await act(async () => { const ta = box(); ta.value = `${NOTE.slice(0, MIDDLE)}/${NOTE.slice(MIDDLE)}`; ta.setSelectionRange(MIDDLE + 1, MIDDLE + 1); ta.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "/" })); }); await tick();
    const choose = (words: string) => act(async () => { must([...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === words), words).click(); });
    await choose("More…"); await choose("Quote from a source"); await wait(30); await wait();
    expect(box().value).toBe(NOTE);
    expect(panel()).not.toBeNull();
  });
  it("is not there while reading, and its shortcut brings the text back with it", async () => {
    await start({ mode: "preview" });
    expect(panel()).toBeNull();
    await shortcut(); await wait(30);
    expect(box()).toBeTruthy(); expect(panel()).not.toBeNull();
  });
});

describe("another app's thing, opened from the sources list", () => {
  const openRow = async (source: string, words: string) => { await act(async () => { render(null, root); }); mocks.params = { source }; mocks.api.list.mockResolvedValue([]); await act(async () => { render(<App />, root); }); await wait(30); await press(must([...root.querySelectorAll<HTMLElement>(".item")].find((i) => i.textContent?.includes(words)), words)); await wait(20); };
  const button = (t: string) => [...root.querySelectorAll<HTMLButtonElement>(".shelf-detail button")].find((b) => b.textContent === t);
  it("can start a note, or go into one the person picks", async () => {
    await openRow("dev.mini.browser/highlights", "Quay");
    await press(must(button("Insert into a note…")));
    expect(mocks.openView).toHaveBeenCalledWith({ view: "capture", slot: "pane", params: { capture: { title: "Quay", selection: "First words", app: "Browser", url: QUAY, prefer: "clip", into: "existing" } } });
    await press(must(button("New note from this"))); await wait(20);
    expect(box().value).toBe(`Quay\n\n> First words\n\n> — Source: [Quay](${QUAY}) · via Browser\n\n`);
  });
  it("offers neither for something with nothing to quote", async () => {
    use([{ appId: "dev.mini.agent", appName: "Agent", ns: "agent", list: () => ({ sources: [{ id: "skills", label: "Skills" }], items: [{ id: "s", source: "skills", title: "review", open: { view: "main", params: { prefill: "/review " } } }] }) }]);
    await openRow("dev.mini.agent/skills", "review");
    expect(root.querySelector(".shelf-detail")).not.toBeNull();
    expect(button("New note from this")).toBeUndefined();
  });
});
