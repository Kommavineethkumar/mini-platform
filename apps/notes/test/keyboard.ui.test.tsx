// @vitest-environment happy-dom
// Notes by keyboard: the list is one Tab stop worked with the arrows, and opening, leaving, deleting and restoring a note
// (or clearing a filter) hands the keyboard on instead of dropping it on the page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Row = { id: string; text: string; title: string; pinned: boolean; createdAt: number; updatedAt: number; trashedAt?: number };
const note = (id: string, title: string, updatedAt: number): Row => ({ id, text: `${title}\n#work body`, title, pinned: false, createdAt: 1, updatedAt });
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => [] as unknown[]), create: vi.fn(), update: vi.fn(), remove: vi.fn(async () => true), restore: vi.fn(),
  trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: {}, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";

/** How wide the pane is, as the app's own observer hears it. */
let width = 1000;
globalThis.ResizeObserver = class {
  constructor(private cb: ResizeObserverCallback) {}
  observe() { this.cb([{ contentRect: { width, height: 600 } } as ResizeObserverEntry], this as unknown as ResizeObserver); }
  disconnect() {} unobserve() {}
} as unknown as typeof ResizeObserver;

let host: HTMLElement;
let library: Row[], trashed: Row[];
beforeEach(() => {
  vi.clearAllMocks();
  width = 1000;
  library = [note("n_1", "One", 40), note("n_2", "Two", 30), note("n_3", "Three", 20), note("n_4", "Four", 10)];
  trashed = [];
  apiMocks.list.mockImplementation(async () => library);
  apiMocks.trash.mockImplementation(async () => trashed);
  apiMocks.restore.mockImplementation(async (id: string) => note(id, "Back again", 50));
  host = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { act(() => render(null, host)); host.remove(); });
const tick = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); };
const at = () => document.activeElement as HTMLElement;
const press = (key: string) => act(async () => { at().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const push = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).focus(); (el as HTMLElement).click(); }); await tick(); };
const rows = () => [...host.querySelectorAll<HTMLElement>(".list .item")];
const row = (title: string) => rows().find((r) => r.querySelector(".title")?.textContent === title);
const button = (text: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => b.textContent?.trim().startsWith(text));
const titleAt = () => at().querySelector(".title")?.textContent;

describe("the notes list", () => {
  it("is one Tab stop; the arrows, Home and End walk it across its sections", async () => {
    await mount();
    expect(rows().map((r) => r.tabIndex)).toEqual([0, -1, -1, -1]);
    act(() => rows()[0]?.focus());
    await press("ArrowDown");
    expect(titleAt()).toBe("Two");
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, 0, -1, -1]);
    await press("End");
    expect(titleAt()).toBe("Four");
    await press("Home");
    expect(titleAt()).toBe("One");
  });

  it("keeps the stop on the open note", async () => {
    await mount();
    await push(row("Three"));
    expect(rows().filter((r) => r.tabIndex === 0)).toEqual([row("Three")]);
  });
});

describe("in a narrow pane, where the note takes the list's place", () => {
  it("opening goes to the note's toolbar, and Back to the same row", async () => {
    width = 320;
    await mount();
    await push(row("Three"));
    expect(rows()).toHaveLength(0);
    expect(at().getAttribute("aria-label")).toBe("Back to notes");
    await push(at());
    expect(titleAt()).toBe("Three");
  });
});

describe("a note or a control that goes away hands the keyboard on", () => {
  it("deleting the open note goes to the row that took its place", async () => {
    await mount();
    await push(row("Two"));
    await push(host.querySelector('.editor-actions [aria-label="More"]'));
    await push(button("Delete note"));
    await push(document.querySelector('[role="dialog"] .btn.danger'));
    await vi.waitFor(() => expect(row("Two")).toBeUndefined());
    await tick();
    expect(titleAt()).toBe("Three");
  });

  it("opening Trash goes to its first note, restoring one to the note's text", async () => {
    trashed = [{ ...note("n_9", "Old", 5), trashedAt: 6 }];
    await mount();
    await push(host.querySelector(".trash-open"));
    expect(titleAt()).toBe("Old");
    await push(at());
    await push(button("Restore"));
    expect(at()).toBe(host.querySelector("textarea.body"));
  });

  it("clearing a tag filter goes back to the list", async () => {
    await mount();
    await push(host.querySelector('[aria-label="Filter by tag"] button'));
    await push(button("Clear filter"));
    expect(button("Clear filter")).toBeUndefined();
    expect(rows()).toContain(at());
  });
});

it("goes from the search down to its rows, and up again from the first one", async () => {
  await mount();
  const search = host.querySelector<HTMLInputElement>(".list-head input");
  search?.focus();
  await press("ArrowDown");
  expect(titleAt()).toBe("One");
  await press("ArrowDown");
  expect(titleAt()).toBe("Two");
  await press("ArrowUp"); await press("ArrowUp");
  expect(at()).toBe(search);
  // With nothing under it, it stays where it is.
  library = [];
  act(() => render(null, host));
  await mount();
  const empty = host.querySelector<HTMLInputElement>(".list-head input");
  empty?.focus();
  await press("ArrowDown");
  expect(at()).toBe(empty);
});

it("says in a narrow pane why a note in Trash was not restored or deleted, where the list is not on screen", async () => {
  width = 320;
  trashed = [{ ...note("n_9", "Gone", 5), trashedAt: 6 }];
  await mount();
  await push(button("Trash"));
  await push(row("Gone"));
  expect(host.querySelector(".list")).toBeNull();
  apiMocks.restore.mockRejectedValueOnce(new Error("Storage is full."));
  await push(button("Restore"));
  expect(host.querySelector(".editor [role=alert]")?.textContent).toContain("Storage is full.");
  await push(button("Dismiss"));
  expect(host.querySelector(".editor [role=alert]")).toBeNull();
  apiMocks.remove.mockRejectedValueOnce(new Error("Storage is full."));
  await push(button("Delete permanently"));
  await push([...document.querySelectorAll("[role=dialog] button, [role=alertdialog] button")].find((b) => b.textContent === "Delete permanently" || b.textContent?.startsWith("Delete")));
  expect(host.querySelector(".editor")?.textContent).toContain("Storage is full.");
  await push(button("Open Trash again"));
  expect(host.querySelector(".editor")?.textContent).not.toContain("Storage is full.");
});
