// @vitest-environment happy-dom
// The note toolbar's one More menu: a plain note's bar is the mode switch, Pin, History and More, and what used to sit
// beside them (change kind, copy, delete) is a row in More, reached with the keyboard as well as the mouse.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const NOTE = { id: "n_1", text: "# Plan\nnow text", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ toast: vi.fn(async () => {}) }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: sdk.toast, toastError: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
afterEach(() => { render(null, host); vi.clearAllMocks(); });
const tick = async (n = 4) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
async function mount() { apiMocks.list.mockResolvedValue([NOTE]); await act(async () => { render(<App />, host); }); await tick(); }
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };
const more = () => must(host.querySelector<HTMLButtonElement>('.editor .bar [aria-label="More"]'));
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More"] [role="menuitem"]')];
const row = (name: string) => rows().find((b) => b.querySelector(".t")?.firstChild?.textContent === name);
const open = async () => { await act(async () => { more().click(); }); await tick(); };

describe("the note editor's More menu", () => {
  it("leaves a plain note's bar with the mode switch, Pin, History and More", async () => {
    await mount();
    const bar = must(host.querySelector(".editor .bar"));
    expect(bar.querySelector('[aria-label="Editor mode"]')).toBeTruthy();
    const actions = [...bar.querySelectorAll<HTMLButtonElement>(".editor-actions button")].map((b) => b.getAttribute("aria-label"));
    expect(actions).toEqual(["Pin note", "History", "More"]);
    expect(more().getAttribute("aria-haspopup")).toBe("menu");
    expect(host.querySelector(".collaboration")).toBeNull();
  });

  it("lists Change kind…, Copy as Markdown, the note as a file and, after a separator, Delete note", async () => {
    await mount();
    await open();
    expect(more().getAttribute("aria-expanded")).toBe("true");
    expect(rows().map((b) => b.querySelector(".t")?.firstChild?.textContent)).toEqual(["Change kind…", "Copy as Markdown", "Send to…", "Export as Markdown", "Export as web page", "Import Markdown files…", "Agents can only read", "Delete note"]);
    const menu = must(document.querySelector('[role="menu"][aria-label="More"]'));
    const kids = [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((e) => e.getAttribute("role"));
    expect(kids).toEqual(["menuitem", "menuitem", "menuitem", "menuitem", "menuitem", "menuitem", "menuitem", "separator", "menuitem"]);
    // Simple first: a menu stays within about ten rows.
    expect(rows().length).toBeLessThanOrEqual(10);
  });

  it("closes on Escape and gives the keyboard back to More", async () => {
    await mount();
    more().focus();
    await open();
    expect(rows().length).toBeGreaterThan(0);
    await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await tick();
    expect(rows()).toEqual([]);
    expect(document.activeElement).toBe(more());
  });

  it("Change kind… opens the kind picker in its place, and focus comes back to More when it closes", async () => {
    await mount();
    await open();
    await act(async () => { must(row("Change kind…")).click(); });
    await tick();
    expect(rows()).toEqual([]);
    const picker = must(document.querySelector('[role="menu"][aria-label="Change kind"]'));
    const note = must([...picker.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === "Note"));
    await act(async () => { note.click(); });
    await tick();
    expect(document.querySelector('[role="menu"][aria-label="Change kind"]')).toBeNull();
    expect(document.activeElement).toBe(more());
  });

  it("Copy as Markdown writes the note's text and says so", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await mount();
    await open();
    await act(async () => { must(row("Copy as Markdown")).click(); });
    await tick();
    expect(writeText).toHaveBeenCalledWith(NOTE.text);
    expect(sdk.toast).toHaveBeenCalledWith("Copied");
  });

  it("Agents can only read marks the note, says so beside it, and the same row takes the mark off", async () => {
    apiMocks.update.mockImplementation(async (_id: string, patch: { agentAccess?: string }) => ({ ...NOTE, ...(patch.agentAccess === "read" ? { agentAccess: "read" } : {}) }));
    await mount();
    expect(host.querySelector(".agents-read")).toBeNull();
    await open();
    expect(must(row("Agents can only read")).getAttribute("aria-current")).toBeNull();
    await act(async () => { must(row("Agents can only read")).click(); });
    await tick();
    expect(apiMocks.update).toHaveBeenLastCalledWith("n_1", { agentAccess: "read" }, "local:ws_1");
    expect(must(host.querySelector(".foot .agents-read")).textContent).toContain("Agents can only read");
    expect(host.querySelector('.item [role="img"][aria-label="Agents can only read"]')).toBeTruthy();
    // The person still writes in it.
    expect(must(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]')).readOnly).toBe(false);
    await open();
    expect(must(row("Agents can only read")).getAttribute("aria-current")).toBe("true");
    await act(async () => { must(row("Agents can only read")).click(); });
    await tick();
    expect(apiMocks.update).toHaveBeenLastCalledWith("n_1", { agentAccess: "change" }, "local:ws_1");
    expect(host.querySelector(".agents-read")).toBeNull();
  });
});
