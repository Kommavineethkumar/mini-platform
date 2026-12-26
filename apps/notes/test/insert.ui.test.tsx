// @vitest-environment happy-dom
// "Type / to add" (labs) in the note editor: nothing at all with the switch off; with it on, the menu at the caret, its
// keys, note titles after "[[", the two pastes, and the states in which it stays away.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const note = (id: string, text: string, updatedAt: number) => ({ id, text, title: text.split("\n")[0], pinned: false, createdAt: 1, updatedAt });
const NOTES = [note("n_a", "Weekly plan\n", 3_000), note("n_b", "Launch plan\n", 2_000), note("n_c", "Packing list\n", 1_000)];

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>() }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return sdk.settings; }, view: { params: { noteId: "n_a" }, slot: "pane" },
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
const mount = async (on: boolean) => { sdk.settings = on ? { labsQuickInsert: true } : {}; await act(async () => { render(<App />, host); }); await tick(12); };
const flip = async (on: boolean) => { sdk.settings = { labsQuickInsert: on }; await act(async () => { for (const fn of sdk.on.get("settings") ?? []) fn(sdk.settings); }); await tick(); };
const box = () => { const ta = host.querySelector<HTMLTextAreaElement>("textarea.body"); if (!ta) throw new Error("no text box"); return ta; };
const menu = () => document.querySelector<HTMLElement>(".insert-menu");
const rows = () => [...(menu()?.querySelectorAll('[role="option"] .t') ?? [])].map((r) => r.textContent);
const lit = () => menu()?.querySelector('[aria-selected="true"] .t')?.textContent;
/** Type into the box one character at a time, as the browser reports it. */
const type = async (chars: string) => {
  const ta = box();
  for (const c of chars) {
    await act(async () => {
      const s = ta.selectionStart;
      ta.value = ta.value.slice(0, s) + c + ta.value.slice(ta.selectionEnd);
      ta.setSelectionRange(s + 1, s + 1);
      ta.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: c }));
    });
  }
  await tick(2);
};
const press = async (key: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  await act(async () => { box().dispatchEvent(e); });
  await tick(2);
  return e.defaultPrevented;
};
const paste = async (text: string) => {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { getData: (t: string) => (t === "text/plain" ? text : ""), types: ["text/plain"], items: [], files: [] } });
  await act(async () => { box().dispatchEvent(e); });
  await tick(2);
  return e.defaultPrevented;
};
const toEnd = () => { const ta = box(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); };

beforeEach(() => {
  vi.clearAllMocks(); sdk.on.clear();
  apiMocks.list.mockResolvedValue(NOTES);
  apiMocks.update.mockImplementation(async (id: string, p: { text?: string }) => ({ ...NOTES.find((n) => n.id === id), ...p, updatedAt: 9_000 }));
});
afterEach(() => { render(null, host); });

describe("with the switch off", () => {
  it("typing / or [[ and pasting cells do what they always did", async () => {
    await mount(false);
    toEnd();
    await type("/he");
    expect(menu()).toBeNull();
    expect(await press("Enter")).toBe(false);
    expect(box().getAttributeNames().filter((a) => /activedescendant|autocomplete|controls/.test(a))).toEqual([]);
    expect(await paste("a\tb\nc\td")).toBe(false);
    expect(box().value).toBe("Weekly plan\n/he");
  });
});

describe("with the switch on", () => {
  it("opens at a slash, filters, moves with the arrows and adds with Enter, saved as typing is", async () => {
    await mount(true);
    toEnd();
    await type("/");
    expect(rows().slice(0, 3)).toEqual(["Heading", "To-do", "Bulleted list"]);
    expect(lit()).toBe("Heading");
    expect(box().getAttribute("aria-activedescendant")).toBe(menu()?.querySelector('[aria-selected="true"]')?.id);
    expect(box().getAttribute("aria-controls")).toBe(menu()?.querySelector('[role="listbox"]')?.id);
    expect(host.querySelector('.panes [role="status"]')?.textContent).toMatch(/^\d+ choices\./);
    // Ten rows at most; the rest open in place, with the keyboard on the first of them.
    expect(rows().length).toBeLessThanOrEqual(10);
    expect(rows()).not.toContain("Divider");
    await press("ArrowDown");
    expect(lit()).toBe("To-do");
    await press("ArrowUp"); await press("ArrowUp");
    expect(lit()).toBe("More…");
    await press("Enter");
    expect(lit()).toBe("Small heading");
    expect(rows()).toEqual(expect.arrayContaining(["Heading", "Divider", "Part of another note"]));
    expect(rows()).not.toContain("More…");
    await type("to");
    expect(rows()[0]).toBe("To-do");
    expect(lit()).toBe("To-do");
    expect(await press("Enter")).toBe(true);
    expect(box().value).toBe("Weekly plan\n- [ ] ");
    expect(menu()).toBeNull();
    expect(box().hasAttribute("aria-activedescendant")).toBe(false);
    expect(document.activeElement).toBe(box());
    await vi.waitFor(() => expect(apiMocks.update).toHaveBeenLastCalledWith("n_a", { text: "Weekly plan\n- [ ] " }, "local:ws_1", expect.any(Number)), { timeout: 2_000 });
  });

  it("Escape closes it and leaves the slash, and it stays closed for that word", async () => {
    await mount(true);
    toEnd();
    await type("/");
    expect(await press("Escape")).toBe(true);
    expect(menu()).toBeNull();
    expect(box().value).toBe("Weekly plan\n/");
    await type("he");
    expect(menu()).toBeNull();
    expect(await press("Enter")).toBe(false);
  });

  it("takes no key once nothing matches", async () => {
    await mount(true);
    toEnd();
    await type("/xyz");
    expect(menu()).toBeNull();
    expect(await press("Enter")).toBe(false);
    expect(await press("ArrowDown")).toBe(false);
  });

  it("links to a note by its title, from [[ or from the menu, never to itself", async () => {
    await mount(true);
    toEnd();
    await type("See [[");
    expect(rows()).toEqual(["Launch plan", "Packing list"]);
    await type("pack");
    expect(rows()).toEqual(["Packing list"]);
    await press("Tab");
    expect(box().value).toBe("Weekly plan\nSee [[Packing list]]");
    await type(" /link");
    await press("Enter");
    expect(rows()).toEqual(["Launch plan", "Packing list"]);
    await act(async () => { menu()?.querySelector<HTMLElement>('[role="option"]')?.click(); });
    expect(box().value).toBe("Weekly plan\nSee [[Packing list]] [[Launch plan]]");
  });

  it("pasted cells become a table, and an address over words becomes a link", async () => {
    await mount(true);
    toEnd();
    expect(await paste("Item\tCost\nDesk\t120")).toBe(true);
    expect(box().value).toBe("Weekly plan\n\n| Item | Cost |\n| --- | --- |\n| Desk | 120 |");
    box().setSelectionRange(0, 6);
    expect(await paste("https://example.com/week")).toBe(true);
    expect(box().value.split("\n")[0]).toBe("[Weekly](https://example.com/week) plan");
    // Paste as plain text stays plain.
    toEnd();
    await press("v", { metaKey: true, shiftKey: true });
    expect(await paste("a\tb\nc\td")).toBe(false);
    expect(await paste("just words")).toBe(false);
  });

  it("leaves a composition alone", async () => {
    await mount(true);
    toEnd();
    await act(async () => { box().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    await type("/");
    expect(menu()).toBeNull();
    await act(async () => { box().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "か" })); });
    expect(menu()).toBeNull();
  });

  it("a flip while the note is open keeps the text and the caret, both ways", async () => {
    await mount(false);
    toEnd();
    await type("Buy milk");
    box().setSelectionRange(3, 5);
    const ta = box();
    await flip(true);
    expect(box()).toBe(ta);
    expect([ta.value, ta.selectionStart, ta.selectionEnd]).toEqual(["Weekly plan\nBuy milk", 3, 5]);
    toEnd();
    await type(" /");
    expect(rows().slice(0, 3)).toEqual(["Heading", "To-do", "Bulleted list"]);
    await flip(false);
    expect(menu()).toBeNull();
    expect(ta.hasAttribute("aria-activedescendant")).toBe(false);
    expect(ta.value).toBe("Weekly plan\nBuy milk /");
    expect(await press("Enter")).toBe(false);
  });
});
