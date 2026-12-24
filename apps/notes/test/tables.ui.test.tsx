// @vitest-environment happy-dom
// "Tables that are easy to fill in" (labs) in the Notes view: off, on and flipped while open, the bar, Tab, Escape, and the
// times the text is not the person's to change.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, cbs: new Set<(s: Record<string, unknown>) => void>(),
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return mocks.settings; }, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: (name: string, cb: (s: Record<string, unknown>) => void) => { if (name !== "settings") return () => {}; mocks.cbs.add(cb); return () => mocks.cbs.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";
import { TableBar } from "../src/tables/TableBar";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const NOTE = "# Costs\n\n| Item | Who |\n| --- | --- |\n| Bread | Theo |\n\nAfter";
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const start = async (on = true) => {
  mocks.settings = on ? { labsNoteTables: true } : {};
  mocks.api.list.mockResolvedValue([{ id: "n_1", text: NOTE, title: "Costs", pinned: false, createdAt: 1, updatedAt: 5 }]);
  await act(async () => { render(<App />, host); }); await tick();
};
const flip = async (on: boolean) => { mocks.settings = { labsNoteTables: on }; await act(async () => { for (const cb of [...mocks.cbs]) cb(mocks.settings); }); await tick(); };
const box = (): HTMLTextAreaElement => { const ta = host.querySelector("textarea"); if (!ta) throw new Error("no note is open"); return ta; };
const put = async (words: string, end = false) => { const ta = box(), i = ta.value.indexOf(words) + (end ? words.length : 0); await act(async () => { ta.focus(); ta.setSelectionRange(i, i); document.dispatchEvent(new Event("selectionchange")); }); await tick(); };
const key = async (k: string, more: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }); await act(async () => { box().dispatchEvent(e); }); await tick(); return e.defaultPrevented; };
const bar = () => document.querySelector<HTMLElement>(".table-bar");
const press = async (name: string) => { const b = [...(document.querySelectorAll<HTMLElement>(".table-bar button, [role=menuitem]"))].find((x) => (x.getAttribute("aria-label") ?? x.querySelector(".t")?.textContent ?? x.textContent) === name); if (!b) throw new Error(`no ${name}`); await act(async () => { b.click(); }); await tick(); };
const chosen = () => { const ta = box(); return ta.value.slice(ta.selectionStart, ta.selectionEnd); };
const said = () => [...host.querySelectorAll('.panes [role="status"]')].map((e) => e.textContent).join("");

beforeEach(() => { vi.clearAllMocks(); mocks.api.update.mockImplementation(async (id: string, p: object) => ({ id, text: NOTE, title: "Costs", pinned: false, createdAt: 1, updatedAt: 9, ...p })); });
afterEach(() => { render(null, host); });

describe("the switch", () => {
  it("off: no bar, and Tab is left alone", async () => {
    await start(false); await put("Bread");
    expect(bar()).toBeNull();
    expect(await key("Tab")).toBe(false);
  });
  it("flipped while the caret is in a table: the bar comes and goes, words and caret stay", async () => {
    await start(false); await put("Bread");
    const ta = box(), at = ta.selectionStart;
    await flip(true);
    expect(bar()).not.toBeNull();
    await flip(false);
    expect(bar()).toBeNull();
    expect(await key("Tab")).toBe(false);
    expect(box()).toBe(ta);
    expect([ta.value, ta.selectionStart]).toEqual([NOTE, at]);
  });
});

describe("in a table", () => {
  it("the bar shows only there, and its buttons change the text", async () => {
    await start(); await put("After");
    expect(bar()).toBeNull();
    await put("Bread");
    expect(bar()?.getAttribute("role")).toBe("toolbar");
    await press("Add row");
    expect(box().value).toContain("| Bread | Theo |\n|  |  |\n");
    await press("Add column");
    expect(chosen()).toBe("Column 3");
    await press("More for this table"); await press("Delete column");
    await put("Bread");
    await press("More for this table"); await press("Delete row");
    expect(box().value).toBe("# Costs\n\n| Item | Who |\n| --- | --- |\n|  |  |\n\nAfter");
    await press("Line up columns");
    expect(box().value).toContain("| Item | Who |\n| ---- | --- |");
  });
  it("Tab selects the next cell and adds a row after the last; Shift+Tab goes back and leaves at the first", async () => {
    await start(); await put("Item");
    expect(await key("Tab")).toBe(true); expect(chosen()).toBe("Who");
    await key("Tab"); expect(chosen()).toBe("Bread");
    expect(said()).toBe("Item, row 1: Bread");
    await key("Tab"); expect(chosen()).toBe("Theo");
    await key("Tab");
    expect(box().value).toContain("| Theo |\n|  |  |\n");
    await key("Tab", { shiftKey: true }); expect(chosen()).toBe("Theo");
    await put("Item");
    expect(await key("Tab", { shiftKey: true })).toBe(false);
    expect(await key("Tab", { ctrlKey: true })).toBe(false);
  });
  it("Escape puts the bar away and gives Tab back, also after leaving the table; Escape again brings it back", async () => {
    await start(); await put("Bread");
    expect(said()).toContain("Escape gives Tab its usual meaning back");
    expect(await key("Escape")).toBe(true);
    expect(bar()).toBeNull();
    expect(said()).toContain("Tab leaves the text again");
    expect(await key("Tab")).toBe(false);
    await put("After"); await put("Theo");
    expect(bar()).toBeNull();
    await key("Escape");
    expect(bar()).not.toBeNull();
    expect(await key("Tab")).toBe(true);
  });
  it("leaves the keys to a menu at the caret, and to an input method", async () => {
    await start(); await put("Bread");
    box().setAttribute("aria-activedescendant", "x");
    expect(await key("Tab")).toBe(false);
    box().removeAttribute("aria-activedescendant");
    await act(async () => { box().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    expect(bar()).toBeNull();
    expect(await key("Tab")).toBe(false);
  });
  it("Alt+F10 goes to the buttons, arrows move between them, Escape goes back to the cell", async () => {
    await start(); await put("Bread");
    await key("F10", { altKey: true });
    expect(document.activeElement?.textContent).toBe("Add row");
    const on = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await tick(); };
    await on("ArrowRight"); expect(document.activeElement?.textContent).toBe("Add column");
    await on("Escape"); expect(document.activeElement).toBe(box());
    expect(bar()).not.toBeNull();
  });
});

it("blocked (view only, being deleted, two versions): no bar and Tab is left alone", async () => {
  const ref = { current: null as HTMLTextAreaElement | null };
  await act(async () => { render(<><textarea ref={ref} value={NOTE} /><div class="panes"><TableBar taRef={ref} text={NOTE} noteId="n_1" blocked /></div></>, host); });
  await put("Bread");
  expect(bar()).toBeNull();
  expect(await key("Tab")).toBe(false);
});
