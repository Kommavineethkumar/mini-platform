// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const NOTE = { id: "n_1", text: "# Plan\nnow text", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ setTitle: vi.fn() }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: sdk.setTitle, toast: vi.fn() },
  },
}));
import { App, notesTitle } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;
const host = document.createElement("div");
document.body.append(host);
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
const hostInShell = (on: boolean) => Object.defineProperty(window, "parent", { configurable: true, get: () => (on ? ({} as Window) : window) });
afterEach(() => { render(null, host); vi.clearAllMocks(); if (realParent) Object.defineProperty(window, "parent", realParent); else hostInShell(false); });
const tick = async (n = 4) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
async function mount() { apiMocks.list.mockResolvedValue([NOTE]); await act(async () => { render(<App />, host); }); await tick(); }

describe("Notes chrome in and out of Mini's shell", () => {
  it("titles the open note with the app name as subtitle, or the note count when nothing is open", () => {
    expect(notesTitle("none", "", undefined)).toEqual(["Notes", undefined]);
    expect(notesTitle("none", "", 1)).toEqual(["Notes", "1 note"]);
    expect(notesTitle("new", "", 3)).toEqual(["New note", "Notes"]);
    expect(notesTitle("note", "## Groceries\nmilk", 3)).toEqual(["Groceries", "Notes"]);
  });

  it("standalone keeps the note title in the editor bar and names the note for the shell", async () => {
    hostInShell(false);
    await mount();
    expect(host.querySelector(".bar .grow")?.textContent).toBe("Plan");
    expect(sdk.setTitle).toHaveBeenLastCalledWith("Plan", "Notes");
  });

  it("hosted leaves the title to the shell and keeps only the editor actions", async () => {
    hostInShell(true);
    await mount();
    expect(host.querySelector(".notes.in-shell")).toBeTruthy();
    expect(host.querySelector(".bar .grow")?.textContent).toBe("");
    expect(host.querySelector('.bar [aria-label="Editor mode"]')).toBeTruthy();
    expect(host.querySelector('.bar [aria-label="More"]')).toBeTruthy();
    expect(sdk.setTitle).toHaveBeenLastCalledWith("Plan", "Notes");
  });
});
