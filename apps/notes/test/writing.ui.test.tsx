// @vitest-environment happy-dom
// Leaving a note and coming back to it, choosing words in it, and going from the list into its text.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const long = `Long\n${Array.from({ length: 60 }, (_, i) => `line ${i} here`).join("\n")}`;
const notes = [
  { id: "n_a", text: long, title: "Long", pinned: false, createdAt: Date.UTC(2026, 2, 3), updatedAt: Date.UTC(2026, 2, 4) },
  { id: "n_b", text: "Other\nfew words", title: "Other", pinned: false, createdAt: 1, updatedAt: 2_000 },
];
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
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
import { KeysDialog } from "../src/ui/KeysDialog";

/** Says how wide the pane is, as the browser does. */
let sayWidth = (_w: number) => {};
globalThis.ResizeObserver = class { constructor(cb: ResizeObserverCallback) { this.cb = cb; } cb: ResizeObserverCallback; observe(el: Element) { if (el.classList.contains("notes")) sayWidth = (width) => this.cb([{ contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver); } disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const frame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });
const box = () => { const ta = host.querySelector<HTMLTextAreaElement>("textarea.body"); if (!ta) throw new Error("no text box"); return ta; };
const row = (id: string) => { const r = host.querySelector<HTMLButtonElement>(`button[data-row="${id}"]`); if (!r) throw new Error(`no row ${id}`); return r; };
const pick = async (id: string) => { row(id).focus(); await act(async () => { row(id).click(); }); await tick(12); };
const key = async (el: HTMLElement, k: string) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); await act(async () => { el.dispatchEvent(e); }); return e.defaultPrevented; };
const count = () => host.querySelector(".foot .count")?.textContent;

beforeEach(async () => {
  vi.clearAllMocks();
  apiMocks.list.mockResolvedValue(notes);
  sdk.params = {}; sdk.settings = {};
  await act(async () => { render(<App />, host); }); await tick(12);
});
afterEach(() => { render(null, host); });

it("goes back to where a note was left, and opens any other at its start", async () => {
  await pick("n_a");
  expect(box().scrollTop).toBe(0);
  box().setSelectionRange(30, 34);
  box().scrollTop = 240;
  await pick("n_b");
  expect(box().scrollTop).toBe(0);
  await pick("n_a");
  expect([box().selectionStart, box().selectionEnd, box().scrollTop]).toEqual([34, 34, 240]);
});

it("keeps the place in a narrow pane, where Back takes the whole note down", async () => {
  await act(async () => { sayWidth(340); });
  await pick("n_a");
  box().setSelectionRange(12, 12);
  box().scrollTop = 100;
  await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Back to notes"]')?.click(); }); await tick(12);
  expect(host.querySelector("textarea.body")).toBeNull();
  await pick("n_a");
  expect([box().selectionStart, box().scrollTop]).toEqual([12, 100]);
});

it("counts the words that are chosen, and the whole note again after", async () => {
  await pick("n_b");
  expect(count()).toBe("3 words · 1 min read");
  box().focus();
  box().setSelectionRange(6, 15);
  await act(async () => { document.dispatchEvent(new Event("selectionchange")); }); await frame();
  expect(count()).toBe("2 of 3 words");
  await pick("n_a"); await frame();
  expect(count()).toMatch(/ words · 1 min read$/);
});

it("goes from the open note's row into its text with Right, or with Enter once it is open", async () => {
  await pick("n_b");
  // Another note's row is only a row.
  row("n_a").focus();
  expect(await key(row("n_a"), "ArrowRight")).toBe(false);
  row("n_b").focus();
  expect(await key(row("n_b"), "ArrowRight")).toBe(true);
  expect(document.activeElement).toBe(box());
  expect(box().selectionStart).toBe(box().value.length);
  row("n_b").focus();
  expect(await key(row("n_b"), "Enter")).toBe(true);
  expect(document.activeElement).toBe(box());
});

it("says in full when the note was made and changed", async () => {
  await pick("n_a");
  const title = host.querySelector<HTMLElement>(".foot .edited")?.title ?? "";
  expect(title).toMatch(/^Made .*2026.*\nChanged .*2026/);
});

it("lists the keys for a to-do, a link to a note and the way into the text", async () => {
  await act(async () => { render(<KeysDialog onClose={() => {}} />, host); });
  const does = [...document.querySelectorAll("dt")].map((n) => n.textContent);
  for (const s of ["Tick a to-do, or make one of the line", "Link to another note", "Go from the list into the open note"]) expect(does).toContain(s);
});
