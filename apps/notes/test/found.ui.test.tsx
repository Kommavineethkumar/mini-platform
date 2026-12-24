// @vitest-environment happy-dom
// Opening a note from a search: it opens where the words are, with them marked, and never with a word chosen to be typed over.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const TEXT = "House\n\nCall the plumber\nPaint\nThe boiler man is Piet\nboiler again";
const note = (id: string, text: string, updatedAt: number) => ({ id, text, title: text.split("\n")[0], kind: "note", pinned: false, createdAt: 1, updatedAt });
const NOTES = [note("n_a", TEXT, 3_000), note("n_b", "Launch plan\nno heating here", 2_000)];
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async (_q: string) => [] as unknown[]), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, params: {} as Record<string, unknown> }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return sdk.settings; }, view: { get params() { return sdk.params; }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() }, actions: { did: vi.fn(() => true) },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const later = async (ms = 220) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(4); };
const box = () => { const ta = host.querySelector<HTMLTextAreaElement>("textarea.body"); if (!ta) throw new Error("no text box"); return ta; };
const layer = () => host.querySelector<HTMLElement>(".find-layer");
const open = async (id: string) => { await act(async () => { host.querySelector<HTMLButtonElement>(`[data-row="${id}"]`)?.click(); }); await tick(); };
const search = async (words: string) => {
  const f = host.querySelector<HTMLInputElement>(".list-head input");
  if (!f) throw new Error("no search box");
  await act(async () => { f.value = words; f.dispatchEvent(new Event("input", { bubbles: true })); });
  await later();
};

beforeEach(() => {
  vi.clearAllMocks();
  sdk.settings = {}; sdk.params = {};
  apiMocks.list.mockResolvedValue(NOTES);
  apiMocks.search.mockImplementation(async (q: string) => NOTES.filter((n) => n.text.toLowerCase().includes(q)).map((n) => ({ ...n, snippet: n.text })));
  apiMocks.update.mockImplementation(async (id: string, p: { text?: string }) => ({ ...NOTES[0], id, ...p, updatedAt: 9_000 }));
  // Drawn twice in this page, which paints no ranges of its own: a small box for each match.
  Range.prototype.getClientRects = function (this: Range) { return [{ left: 0, top: this.startOffset, width: 5, height: 10, bottom: this.startOffset + 10 }] as unknown as DOMRectList; };
});
afterEach(() => { render(null, host); });
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); };

it("opens at the words, marked, with the caret before them and the keyboard left where it was", async () => {
  await mount();
  await search("boiler");
  await open("n_a");
  expect(layer()?.textContent).toBe(TEXT);
  expect(layer()?.querySelectorAll("i")).toHaveLength(2);
  expect(layer()?.querySelectorAll("i.here")).toHaveLength(1);
  expect([box().selectionStart, box().selectionEnd]).toEqual([TEXT.indexOf("boiler"), TEXT.indexOf("boiler")]);
  expect(document.activeElement).not.toBe(box());
});

it("leaves a note opened without a search as it is", async () => {
  await mount();
  await open("n_a");
  expect(layer()).toBeNull();
});

it("marks the words in Preview too, and stops when the search is cleared", async () => {
  const painted = new Map<string, unknown>();
  vi.stubGlobal("Highlight", class { ranges: Range[]; constructor(...ranges: Range[]) { this.ranges = ranges; } });
  vi.stubGlobal("CSS", { highlights: painted, escape: (s: string) => s });
  try {
    sdk.params = { mode: "preview" };
    await mount();
    await search("boiler");
    await open("n_a");
    expect([...painted.keys()].sort()).toEqual(["note-find", "note-find-here"]);
    expect((painted.get("note-find-here") as { ranges: Range[] }).ranges.map(String)).toEqual(["boiler"]);
    await search("");
    expect(painted.size).toBe(0);
  } finally { vi.unstubAllGlobals(); }
});

it("takes the marks away at the first change to the note, and does not bring them back", async () => {
  await mount();
  await search("boiler");
  await open("n_a");
  const type = (text: string) => act(async () => { box().value = text; box().dispatchEvent(new InputEvent("input", { bubbles: true })); });
  await type(`${TEXT} now`); await tick(2);
  expect(layer()).toBeNull();
  await type(TEXT); await tick(2);
  expect(layer()).toBeNull();
  // Pressing the result again goes back to the words.
  await open("n_a");
  expect(layer()).not.toBeNull();
});

it("takes them away with the search, and shows none in another note", async () => {
  await mount();
  await search("boiler");
  await open("n_a");
  await search("");
  expect(layer()).toBeNull();
  await open("n_b");
  expect(layer()).toBeNull();
});

it("hands over to the find bar when that is opened", async () => {
  sdk.settings = { labsFindInNote: true };
  await mount();
  await search("boiler");
  await open("n_a");
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, cancelable: true })); }); await tick();
  expect(host.querySelector(".find-bar")).not.toBeNull();
  expect(host.querySelectorAll(".find-layer")).toHaveLength(1);
});
