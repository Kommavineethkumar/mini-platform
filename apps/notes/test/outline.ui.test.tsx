// @vitest-environment happy-dom
// "Outline of a long note" (labs) in the note editor: nothing with the switch off or in a short note; with it on, a column
// where there is room and a menu from one button where there is not, the heading you are under, the counts and the keys.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const LONG = "# Open studio\n\nWelcome.\n\n## To arrange\n- [x] Bread\n- [ ] Chairs\n\n```\n# not a heading\n```\n\n## On the day\nDoors at ten.\n\n### Music\nQuiet.\n";
const note = (id: string, text: string, updatedAt: number) => ({ id, text, title: text.split("\n")[0], pinned: false, createdAt: 1, updatedAt });
const NOTES = [note("n_long", LONG, 3_000), note("n_short", "# Short\n\n## One\n", 2_000)];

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
let width = 800;
const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
beforeEach(() => {
  vi.clearAllMocks(); sdk.on.clear(); width = 800;
  apiMocks.list.mockResolvedValue(NOTES);
  apiMocks.update.mockImplementation(async (id: string, p: { text?: string }) => ({ ...NOTES.find((n) => n.id === id), ...p, updatedAt: 9_000 }));
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return width; } });
});
afterEach(() => { render(null, host); if (clientWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", clientWidth); });
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async (on: boolean, id = "n_long", params: Record<string, unknown> = {}) => {
  sdk.settings = on ? { labsOutline: true } : {}; sdk.params = { noteId: id, ...params };
  await act(async () => { render(<App />, host); }); await tick(14);
};
const flip = async (on: boolean) => { sdk.settings = { labsOutline: on }; await act(async () => { for (const fn of sdk.on.get("settings") ?? []) fn(sdk.settings); }); await tick(); };
const box = () => { const ta = host.querySelector<HTMLTextAreaElement>("textarea.body"); if (!ta) throw new Error("no text box"); return ta; };
const column = () => host.querySelector<HTMLElement>('nav[aria-label="Outline"]');
const rows = () => [...(column()?.querySelectorAll<HTMLButtonElement>(".outline-row") ?? [])];
const button = () => host.querySelector<HTMLButtonElement>('.editor-actions button[aria-label="Outline"]');
const here = () => column()?.querySelector('[aria-current="location"] .outline-title')?.textContent;
const caretAt = async (pos: number) => { await act(async () => { box().focus(); box().setSelectionRange(pos, pos); document.dispatchEvent(new Event("selectionchange")); }); await tick(2); };

describe("the outline", () => {
  it("is not there with the switch off, or in a note with fewer than three headings", async () => {
    await mount(false);
    expect(column()).toBeNull(); expect(button()).toBeNull();
    render(null, host);
    await mount(true, "n_short");
    expect(box().value).toContain("Short");
    expect(column()).toBeNull(); expect(button()).toBeNull();
  });

  it("lists the headings with the to-dos done under each, and marks the one the caret is under", async () => {
    await mount(true);
    expect(rows().map((r) => [r.querySelector(".outline-title")?.textContent, r.querySelector(".sr-only")?.textContent])).toEqual([
      ["Open studio", "1 of 2 done"], ["To arrange", "1 of 2 done"], ["On the day", undefined], ["Music", undefined]]);
    await caretAt(LONG.indexOf("Chairs"));
    expect(here()).toBe("To arrange");
    await caretAt(LONG.length);
    expect(here()).toBe("Music");
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, -1, -1, 0]);
  });

  it("goes to a heading: the caret waits at the end of its line, and the text is as it was", async () => {
    await mount(true);
    rows()[0]?.focus();
    const key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
    await key("ArrowDown"); await key("ArrowDown");
    expect(document.activeElement).toBe(rows()[2]);
    await key("End"); await key("ArrowDown");
    expect(document.activeElement).toBe(rows()[3]);
    await key("ArrowUp");
    await act(async () => { (document.activeElement as HTMLElement).click(); });
    expect(document.activeElement).toBe(box());
    expect(box().selectionStart).toBe(LONG.indexOf("## On the day") + "## On the day".length);
    expect(box().selectionEnd).toBe(box().selectionStart);
    expect(here()).toBe("On the day");
    expect(box().value).toBe(LONG);
    expect(apiMocks.update).not.toHaveBeenCalled();
  });

  it("follows typing a moment later, and leaves when too few headings are left", async () => {
    await mount(true);
    const type = async (text: string) => {
      await act(async () => { box().value = text; box().dispatchEvent(new InputEvent("input", { bubbles: true })); });
      await act(async () => { await new Promise((r) => setTimeout(r, 160)); });
    };
    await type(LONG.replace("### Music", "### Music and light").replace("- [ ] Chairs", "- [x] Chairs"));
    expect(rows()[3]?.textContent).toContain("Music and light");
    expect(rows()[1]?.querySelector(".outline-count")?.textContent).toContain("2/2");
    await type("# Open studio\n\n## One");
    expect(column()).toBeNull();
  });

  it("is a menu from one button where there is no room for a column", async () => {
    width = 480;
    await mount(true);
    expect(column()).toBeNull();
    await act(async () => { button()?.click(); });
    await tick();
    const items = [...document.querySelectorAll<HTMLElement>('[role="menu"][aria-label="Outline"] [role="menuitem"]')];
    expect(items.map((i) => i.querySelector(".t")?.textContent)).toEqual(["Open studio", "To arrange", "On the day", "Music"]);
    await act(async () => { items[2]?.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(box().selectionStart).toBe(LONG.indexOf("## On the day") + "## On the day".length);
  });

  it("works from Preview, where there is no text box", async () => {
    await mount(true, "n_long", { mode: "preview" });
    expect(host.querySelector("textarea.body")).toBeNull();
    await act(async () => { rows()[2]?.click(); });
    expect(document.activeElement).toBe(host.querySelector(".preview"));
    expect(here()).toBe("On the day");
  });

  it("a flip while the note is open keeps the text and the caret, both ways", async () => {
    await mount(false);
    const ta = box();
    ta.focus(); ta.setSelectionRange(5, 9);
    await flip(true);
    expect(rows()).toHaveLength(4);
    expect(box()).toBe(ta);
    expect([ta.value, ta.selectionStart, ta.selectionEnd]).toEqual([LONG, 5, 9]);
    await flip(false);
    expect(column()).toBeNull(); expect(button()).toBeNull();
    expect([ta.value, ta.selectionStart, ta.selectionEnd]).toEqual([LONG, 5, 9]);
  });
});
