// @vitest-environment happy-dom
// "Notes that belong together" (labs) in the note editor: nothing with the switch off or with nothing clearly related; with
// it on, the lines with their reason, opening one, linking one and taking it back, view only, Preview and a flip.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const TILES = "# Tile supplier\n\nThe supplier we met in Lisbon can send forty square metres by ship.\n";
const note = (id: string, text: string, updatedAt: number) => ({ id, text, title: text.split("\n")[0]?.replace(/^# /, ""), pinned: false, createdAt: 1, updatedAt });
const NOTES = [note("n_tiles", TILES, 3_000), note("n_trip", "# Lisbon trip\n\nTwo days in Lisbon. See the supplier, then the tile museum.", 2_000),
  note("n_menu", "# Supper menu\n\nSoup, bread, plums.", 1_000), note("n_books", "# Books\n\nGardens and bridges.", 900)];

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, params: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>() }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return sdk.settings; }, view: { get params() { return sdk.params; }, slot: "pane" },
    on: (name: string, fn: (v: unknown) => void) => { const s = sdk.on.get(name) ?? new Set(); s.add(fn); sdk.on.set(name, s); return () => s.delete(fn); },
    handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() }, actions: { did: vi.fn(() => true) },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const later = async (ms = 1_150) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(3); };
const mount = async (on: boolean, params: Record<string, unknown> = {}) => {
  sdk.settings = on ? { labsRelated: true } : {}; sdk.params = { noteId: "n_tiles", ...params };
  await act(async () => { render(<App />, host); }); await tick(12); await later();
};
const flip = async (on: boolean) => { sdk.settings = { labsRelated: on }; await act(async () => { for (const fn of sdk.on.get("settings") ?? []) fn(sdk.settings); }); await later(); };
const box = () => { const ta = host.querySelector<HTMLTextAreaElement>("textarea.body"); if (!ta) throw new Error("no text box"); return ta; };
const foot = () => host.querySelector<HTMLElement>('nav[aria-label="Related notes"]');
const lines = () => [...(foot()?.querySelectorAll("li") ?? [])].map((li) => [...li.children].map((c) => c.textContent));
const press = async (name: string) => { await act(async () => { [...(foot()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === name)?.click(); }); await tick(3); };

beforeEach(() => {
  vi.clearAllMocks(); sdk.on.clear();
  apiMocks.list.mockResolvedValue(NOTES);
  apiMocks.update.mockImplementation(async (id: string, p: { text?: string }) => ({ ...NOTES.find((n) => n.id === id), ...p, updatedAt: 9_000 }));
});
afterEach(() => { render(null, host); });

describe("related notes", () => {
  it("off: nothing; on with nothing clearly related: nothing", async () => {
    await mount(false);
    expect(foot()).toBeNull(); expect(host.querySelector(".related")).toBeNull();
    render(null, host);
    await mount(true, { noteId: "n_menu" });
    expect(box().value).toContain("Supper"); expect(foot()).toBeNull();
  });

  it("says why, opens the note, and shows this one from there", async () => {
    await mount(true);
    expect(lines()).toEqual([["Lisbon trip", expect.stringMatching(/^Both mention: /), "Link"]]);
    expect(lines()[0]?.[1]).toContain("Lisbon");
    await press("Lisbon trip"); await later();
    expect(box().value).toContain("Two days in Lisbon");
    expect(lines()[0]?.[0]).toBe("Tile supplier");
    expect(apiMocks.update).not.toHaveBeenCalled();
  });

  it("Link writes the link at the end, saved as typing is, and Undo takes it back", async () => {
    await mount(true);
    box().focus(); box().setSelectionRange(4, 6);
    await press("Link");
    const made = `${TILES}\n[[Lisbon trip]]`;
    expect(box().value).toBe(made);
    expect([box().selectionStart, box().selectionEnd]).toEqual([4, 6]);
    expect(lines()).toEqual([["Linked to Lisbon trip", "Undo"]]);
    await vi.waitFor(() => expect(apiMocks.update).toHaveBeenLastCalledWith("n_tiles", { text: made }, "local:ws_1", expect.any(Number)), { timeout: 2_000 });
    await press("Undo");
    expect(box().value).toBe(TILES);
    expect(lines()[0]?.[2]).toBe("Link");
    await vi.waitFor(() => expect(apiMocks.update).toHaveBeenLastCalledWith("n_tiles", { text: TILES }, "local:ws_1", expect.any(Number)), { timeout: 2_000 });
  });

  it("Undo is gone once something else is typed, so it takes back nothing but the link", async () => {
    await mount(true);
    await press("Link");
    await act(async () => { box().value += " and more"; box().dispatchEvent(new InputEvent("input", { bubbles: true })); }); await tick(3);
    expect(foot()).toBeNull();
    await later();
    expect(foot()).toBeNull();
    expect(box().value).toMatch(/\[\[Lisbon trip\]\] and more$/);
  });

  it("works in Preview, where there is no text box", async () => {
    await mount(true, { mode: "preview" });
    await press("Link");
    expect(host.querySelector(".preview")?.textContent).toContain("ship.Lisbon trip");
    await press("Undo"); await later(50);
    expect(host.querySelector(".preview")?.textContent).not.toContain("Lisbon trip");
    await vi.waitFor(() => expect(apiMocks.update).toHaveBeenLastCalledWith("n_tiles", { text: TILES }, "local:ws_1", expect.any(Number)), { timeout: 2_000 });
  });

  it("a flip while the note is open keeps the text and the caret, both ways", async () => {
    await mount(false);
    const ta = box(); ta.focus(); ta.setSelectionRange(3, 5);
    await flip(true);
    expect(foot()).not.toBeNull(); expect(box()).toBe(ta); expect([ta.selectionStart, ta.selectionEnd]).toEqual([3, 5]);
    await flip(false);
    expect(foot()).toBeNull(); expect(box()).toBe(ta); expect(ta.value).toBe(TILES);
  });
});
