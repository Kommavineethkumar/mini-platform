// @vitest-environment happy-dom
// The way back from a link, a search whose words have accents, and Split's two panes going down together.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const note = (id: string, text: string, updatedAt: number) => ({ id, text, title: text.split("\n")[0], pinned: false, createdAt: 1, updatedAt });
const notes = [
  note("n_plan", "Plan\nSee [[Budget]] first", 5_000), note("n_budget", "Budget\nRent, food, and the [[Trip]]", 4_000), note("n_trip", "Trip\nSão Paulo in May", 3_000),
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
import { across, followTop } from "../src/ui/useSplitScroll";

/** Says how wide the pane is, as the browser does. */
let sayWidth = (_w: number) => {};
globalThis.ResizeObserver = class { constructor(cb: ResizeObserverCallback) { this.cb = cb; } cb: ResizeObserverCallback; observe(el: Element) { if (el.classList.contains("notes")) sayWidth = (width) => this.cb([{ contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver); } disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const box = () => { const ta = host.querySelector<HTMLTextAreaElement>("textarea.body"); if (!ta) throw new Error("no text box"); return ta; };
const row = (id: string) => { const r = host.querySelector<HTMLButtonElement>(`button[data-row="${id}"]`); if (!r) throw new Error(`no row ${id}`); return r; };
const pick = async (id: string) => { row(id).focus(); await act(async () => { row(id).click(); }); await tick(12); };
const key = async (el: HTMLElement, k: string) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); await act(async () => { el.dispatchEvent(e); }); return e.defaultPrevented; };

beforeEach(async () => {
  vi.clearAllMocks();
  apiMocks.list.mockResolvedValue(notes);
  sdk.params = {}; sdk.settings = {};
  await act(async () => { render(<App />, host); }); await tick(12);
});
afterEach(() => { render(null, host); });

const mode = async (name: string) => { const b = [...host.querySelectorAll<HTMLElement>('[aria-label="Editor mode"] button, [aria-label="Editor mode"] [role="radio"]')].find((x) => x.textContent === name); if (!b) throw new Error(`no ${name}`); await act(async () => { b.click(); }); await tick(12); };
const follow = async (title: string) => { const a = [...host.querySelectorAll<HTMLElement>(".preview .md-wiki, .preview [data-wiki], .preview button, .preview a")].find((x) => x.textContent === title); if (!a) throw new Error(`no link ${title}`); await act(async () => { a.click(); }); await tick(12); };
const back = () => host.querySelector<HTMLButtonElement>(".bar .way-back");
const open = () => host.querySelector(".preview h1")?.textContent;

it("goes back along the links that were followed, one note at a time", async () => {
  await pick("n_plan"); await mode("Preview");
  expect(back()).toBeNull();
  await follow("Budget"); await follow("Trip");
  expect([open(), back()?.textContent]).toEqual(["Trip", "Budget"]);
  await act(async () => { back()?.click(); }); await tick(12);
  expect([open(), back()?.textContent]).toEqual(["Budget", "Plan"]);
  const e = new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true, cancelable: true });
  await act(async () => { host.querySelector(".preview")?.dispatchEvent(e); }); await tick(12);
  expect([e.defaultPrevented, open(), back()]).toEqual([true, "Plan", null]);
  const again = new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true, cancelable: true });
  await act(async () => { host.querySelector(".preview")?.dispatchEvent(again); });
  expect(again.defaultPrevented).toBe(false);
});

it("has a way back from a note under Linked from, and none once a note is picked from the list", async () => {
  await pick("n_trip"); await mode("Preview");
  await act(async () => { host.querySelector<HTMLElement>(".backlink")?.click(); }); await tick(12);
  expect([open(), back()?.textContent]).toEqual(["Budget", "Trip"]);
  await pick("n_plan");
  expect(back()).toBeNull();
});

it("finds a listed note by a word without its accents, and marks it", async () => {
  const field = host.querySelector<HTMLInputElement>('input[placeholder="Search notes"]');
  if (!field) throw new Error("no search");
  await act(async () => { field.value = "sao"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 220)); }); await tick(12);
  expect([...host.querySelectorAll("button[data-row]")].map((r) => r.getAttribute("data-row"))).toEqual(["n_trip"]);
  expect(host.querySelector("button[data-row] mark")?.textContent).toBe("São");
});

it("goes as far along in one pane of Split as in the other, and both reach their ends", () => {
  const a = [0, 100, 500, 1000], b = [0, 300, 700, 3000];
  expect([across(a, b, 0), across(a, b, 50), across(a, b, 300), across(a, b, 1000)]).toEqual([0, 150, 500, 3000]);
  const text = (top: number) => ({ top, seen: 200, high: 1000 }), page = { seen: 200, high: 3000 };
  expect([followTop(text(0), page, a, b), followTop(text(800), page, a, b)]).toEqual([0, 2800]);
  // The line a third of the way down one pane is a third of the way down the other.
  const top = 240, to = followTop(text(top), page, a, b);
  expect(across(a, b, top + (top / 800) * 200)).toBeCloseTo(to + (to / 2800) * 200, 5);
  // Nothing to go down in one of them.
  expect(followTop({ top: 0, seen: 200, high: 200 }, page, [0, 200], [0, 3000])).toBe(0);
});

it("moves the pane the person is not at", async () => {
  await pick("n_plan"); await mode("Split");
  const ta = box(), page = host.querySelector<HTMLElement>(".preview");
  if (!page) throw new Error("no preview");
  for (const [el, high] of [[ta, 1000], [page, 2000]] as const) { Object.defineProperty(el, "clientHeight", { value: 100, configurable: true }); Object.defineProperty(el, "scrollHeight", { value: high, configurable: true }); }
  const scroll = async (el: HTMLElement, to: number) => { el.scrollTop = to; el.dispatchEvent(new Event("scroll")); await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); }); };
  // Nobody is at either yet: what moves the text by itself moves nothing else.
  await scroll(ta, 900);
  expect(page.scrollTop).toBe(0);
  ta.dispatchEvent(new Event("wheel"));
  await scroll(ta, 899); await scroll(ta, 900);
  expect(page.scrollTop).toBe(1900);
  // The page moving after it does not send the text back.
  await scroll(page, 1800);
  expect(ta.scrollTop).toBe(900);
  page.dispatchEvent(new Event("pointermove"));
  await scroll(page, 0);
  expect(ta.scrollTop).toBe(0);
});
