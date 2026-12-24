// @vitest-environment happy-dom
// "Find support for this" beside an open note, in the real App with the real `kept.items` client over fake apps and a fake Reader: how
// it is reached, what it lists and says, that a passage opens at its place and goes in under the sentence, and where it is not offered.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { createKeptClient, type KeptClient } from "../src/kept/client";
import { fakeHost, type FakeProvider } from "./kept-contract";

const SAID = "The spring tide in March reached 6.4 metres.";
const NOTE = `Raising the wall\n\nIt floods. ${SAID} So raise it.\n\nCosts are another question.`;
const PDF = "The spring tide in March was the highest, at 6.4 metres.", COPY = "The spring tide of that March stands at 6.1 metres.";
const mocks = vi.hoisted(() => ({
  params: {} as Record<string, unknown>, openView: vi.fn(), toast: vi.fn(), invoke: vi.fn(), client: null as KeptClient | null, settings: {} as Record<string, unknown>, width: 900,
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async (): Promise<unknown[]> => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("../src/kept/host", () => ({ keptClient: () => mocks.client }));
vi.mock("@mini/sdk", async (real) => ({
  ...(await real<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return mocks.settings; }, view: { get params() { return mocks.params; }, slot: "pane" }, request: vi.fn(async () => [{ id: "dev.mini.browser" }, { id: "dev.mini.reader" }]), intents: { send: vi.fn() }, invoke: mocks.invoke,
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: mocks.toast, toastError: vi.fn(), openView: mocks.openView },
  },
}));
import { App } from "../src/App";

globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const wide = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
const root = document.createElement("div");
document.body.append(root);

/** An app that finds a thing only when every word is in it, as the real ones do. */
const app = (appId: string, appName: string, open: Record<string, unknown>, x: Partial<FakeProvider> = {}): FakeProvider => ({
  appId, appName, ns: appName.toLowerCase(),
  list: (raw: unknown) => ({ sources: [{ id: "later", label: "Read later" }], items: String((raw as { query?: string }).query ?? "").split(" ").every((w) => COPY.toLowerCase().includes(w)) ? [{ id: "l1", source: "later", title: "Keepers", snippet: "tides.example", match: `…tied. ${COPY}`, updatedAt: 5, open: { view: "main", params: open } }] : [] }),
  ...x,
});
const browser = (x: Partial<FakeProvider> = {}) => app("dev.mini.browser", "Browser", { url: "https://tides.example/keepers" }, x);
const use = (list: FakeProvider[]) => { const host = fakeHost(list); mocks.client = createKeptClient({ ...host.deps, timeoutMs: 100 }); return host; };
let pdfs: unknown;

const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const wait = async (ms = 10) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(); };
const must = <T,>(v: T | null | undefined, what = "it"): T => { if (v === null || v === undefined) throw new Error(`${what} is not there`); return v; };
const start = async (x: Record<string, unknown> = {}) => {
  mocks.params = { noteId: "n_1", mode: "write", ...x };
  const n = (id: string, text: string) => ({ id, text, title: text.split("\n")[0], pinned: false, createdAt: 1, updatedAt: 5 });
  mocks.api.list.mockResolvedValue([n("n_1", NOTE), n("n_2", "Harbour log\n\nThe master said the spring tide of March was the worst.")]);
  await act(async () => { render(<App />, root); }); await tick();
};
const box = () => must(root.querySelector<HTMLTextAreaElement>("textarea.body"), "the text");
const caret = async (words: string, to = 0) => { const at = NOTE.indexOf(words) + 1; await act(async () => { box().focus(); box().setSelectionRange(at, at + to); }); };
const key = async (el: EventTarget, k: string, more: KeyboardEventInit = {}) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await wait(); };
const shortcut = async () => { await key(window, "^", { ctrlKey: true, shiftKey: true, code: "Digit6" }); await wait(40); };
const panel = () => document.querySelector<HTMLElement>('aside.gather[aria-label="Find support"]');
const rows = () => [...document.querySelectorAll<HTMLElement>(".support-row")];
const texts = () => rows().map((r) => r.querySelector(".support-words")?.textContent);
const row = (w: string) => must(rows().find((r) => r.textContent?.includes(w)), w);
const press = async (el: Element | null | undefined) => { await act(async () => { (must(el) as HTMLElement).click(); }); await wait(30); };
const button = (words: string, at: ParentNode = document) => [...at.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === words);
const menu = async () => { await press(root.querySelector('.editor .bar [aria-label="More"]')); return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]; };
const type = async (words: string) => { const i = must(panel()?.querySelector("input")); await act(async () => { i.value = words; i.dispatchEvent(new Event("input", { bubbles: true })); }); await wait(320); };

beforeEach(() => {
  vi.clearAllMocks(); mocks.settings = {}; mocks.width = 900;
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return mocks.width; } });
  mocks.api.update.mockImplementation(async (id: string, p: object) => ({ id, text: NOTE, title: "Raising the wall", pinned: false, createdAt: 1, updatedAt: 9, ...p }));
  pdfs = { status: "ok", output: { passages: [{ path: "papers/tides.pdf", title: "Tides", page: 2, text: PDF, at: 3 }], pdfs: 2 } };
  mocks.invoke.mockImplementation(async (action: string) => (action === "reader.passages.find.v1" ? pdfs : { status: "denied", error: { code: "not_found" } }));
  use([browser()]);
});
afterEach(() => { render(null, root); if (wide) Object.defineProperty(HTMLElement.prototype, "clientWidth", wide); });

describe("Find support for this", () => {
  it("is in More while the caret is in a sentence, and lists PDFs, pages and notes, the closest first", async () => {
    await start();
    expect((await menu()).some((m) => m.textContent?.startsWith("Find support"))).toBe(false);
    await key(document.activeElement ?? document.body, "Escape");
    await caret("spring");
    const item = (await menu()).find((m) => m.textContent?.startsWith("Find support for this"));
    expect(mocks.invoke.mock.calls.some(([a]) => a === "reader.passages.find.v1")).toBe(false);
    await press(item); await wait(40);
    expect(panel()?.querySelector(".support-of")?.textContent).toBe(`Your sentence: ${SAID}`);
    expect(panel()?.querySelector("input")?.value).toBe("spring tide March reached 6.4 metres");
    expect(texts()).toEqual([PDF, COPY, "The master said the spring tide of March was the worst."]);
    expect([...row("6.4").querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["spring", "tide", "March", "6.4", "metres"]);
    expect(row("6.4").textContent).toContain("Tides · page 2");
    expect(panel()?.textContent).toContain("Looked in the 2 PDFs that Reader has read.");
    expect(mocks.invoke).toHaveBeenCalledWith("reader.passages.find.v1", { words: "spring tide March reached 6.4 metres" }, { waitMs: 0 });
  });
  it("adds under the paragraph with its source line, leaves the caret, and takes it back", async () => {
    await start(); await caret("spring"); const at = box().selectionStart; await shortcut();
    await press(button("Add under the sentence", row("6.4")));
    expect(box().value).toBe(NOTE.replace("\n\nCosts", `\n\n> ${PDF}\n\n> — Source: Tides · papers/tides.pdf, page 2 · via Reader\n\nCosts`));
    expect(box().selectionStart).toBe(at);
    await wait(300);
    expect(row("6.4").textContent).toContain("In this note");
    await press(button("Undo", must(panel())));
    expect(box().value).toBe(NOTE);
  });
  it("opens a passage at its place: the PDF at the page, the web page at the words, the other note", async () => {
    await start(); await caret("spring"); await shortcut();
    await press(row("6.4").querySelector(".mini-lr"));
    expect(mocks.openView.mock.lastCall?.[0]).toMatchObject({ app: "dev.mini.reader", view: "main", params: { path: "papers/tides.pdf", page: 2, quote: PDF } });
    await press(row("6.1").querySelector(".mini-lr"));
    expect(mocks.openView.mock.lastCall?.[0]).toMatchObject({ app: "dev.mini.browser", view: "main", params: { url: "https://tides.example/keepers", quote: COPY } });
    await press(row("the worst").querySelector(".mini-lr")); await wait(100);
    expect(box().value.slice(box().selectionStart, box().selectionEnd)).toBe("The master said the spring tide of March was the worst.");
    expect(panel()).toBeNull();
  });
  it("opens a saved copy in the app that keeps it, at the words", async () => {
    use([app("dev.mini.articles", "Articles", { saved: "p1", url: "https://tides.example/keepers" })]);
    await start(); await caret("spring"); await shortcut();
    await press(row("6.1").querySelector(".mini-lr"));
    expect(mocks.openView.mock.lastCall?.[0]).toEqual({ app: "dev.mini.articles", view: "main", params: { saved: "p1", url: "https://tides.example/keepers", quote: "spring tide of that March stands at 6.1 metres" } });
  });
  it("looks for the chosen words, and for others the person types; says plainly when nothing is close", async () => {
    await start(); await caret(" Costs are".slice(1), "Costs are another question".length); await shortcut();
    expect(panel()?.querySelector("input")?.value).toBe("osts question");
    expect(panel()?.textContent).toContain("Nothing close was found");
    await type("tide March");
    expect(texts()).toContain(PDF);
    await type("");
    expect(panel()?.textContent).toContain("Type the words to look for");
  });
  it("says that no PDF was looked in yet, names an app that is slow, and says nothing of a Reader that is not here", async () => {
    pdfs = { status: "ok", output: { passages: [], pdfs: 0 } };
    use([browser({ delayMs: 400 })]);
    await start(); await caret("spring"); await shortcut(); await wait(150);
    expect(panel()?.textContent).toContain("None of your PDFs was looked in yet.");
    expect(panel()?.textContent).toContain("Browser did not answer in time");
    await key(must(panel()), "Escape");
    render(null, root); pdfs = { status: "denied", error: { code: "not_found" } }; use([browser()]);
    await start(); await caret("spring"); await shortcut();
    expect(rows()).toHaveLength(2);
    expect(panel()?.textContent).not.toContain("PDF");
  });
  it("is the last button at chosen words where Reword is, and brings up no bar without it", async () => {
    const drag = async () => { await act(async () => { box().focus(); box().dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })); const at = NOTE.indexOf(SAID); box().setSelectionRange(at, at + SAID.length); window.dispatchEvent(new Event("pointerup")); document.dispatchEvent(new Event("selectionchange")); }); await wait(260); };
    await start(); await drag();
    expect(document.querySelector(".format-bar")).toBeNull();
    render(null, root); mocks.settings = { labsReword: true };
    await start(); await drag();
    const last = [...document.querySelectorAll<HTMLElement>(".format-bar button")].at(-1);
    expect(last?.textContent).toBe("Find support for this");
    await press(last); await wait(40);
    expect(panel()?.querySelector(".support-of")?.textContent).toContain(SAID);
  });
  it("takes the place of Your sources, and gives it back", async () => {
    await start(); await caret("spring"); await shortcut();
    await key(window, "(", { ctrlKey: true, shiftKey: true, code: "Digit9" });
    expect([!!panel(), document.querySelectorAll("aside.gather").length]).toEqual([false, 1]);
    await caret("spring"); await shortcut();
    expect([!!panel(), document.querySelectorAll("aside.gather").length]).toEqual([true, 1]);
  });
  it("is a sheet where there is no room, and is not offered in Preview or on an empty line", async () => {
    mocks.width = 500;
    await start(); await caret("spring"); await shortcut();
    expect([!!panel(), !!document.querySelector(".mini-sheet .support")]).toEqual([false, true]);
    await press(button("Done"));
    await act(async () => { box().focus(); box().setSelectionRange(17, 17); }); await shortcut();
    expect(document.querySelector(".support")).toBeNull();
    expect(mocks.toast).toHaveBeenCalledWith("Choose some words, or put the cursor in a sentence, then try again.");
    render(null, root); await start({ mode: "preview" }); await shortcut();
    expect(document.querySelector(".support")).toBeNull();
  });
});
