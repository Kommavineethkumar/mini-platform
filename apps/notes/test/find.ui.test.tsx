// @vitest-environment happy-dom
// "Find and replace in a note" (labs) in the note editor: nothing with the switch off; with it on, the bar from the key and
// from More, the count and the steps, replacing through the text box, Preview, view only, and a flip while it is open.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const TEXT = "Tea list\n\nBuy tea and more tea.\nTEA pot";
const note = (id: string, text: string, updatedAt: number) => ({ id, text, title: text.split("\n")[0], pinned: false, createdAt: 1, updatedAt });
const NOTES = [note("n_a", TEXT, 3_000), note("n_b", "Launch plan\n", 2_000)];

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
const later = async (ms = 150) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(2); };
const mount = async (on: boolean, params: Record<string, unknown> = {}) => {
  sdk.settings = on ? { labsFindInNote: true } : {}; sdk.params = { noteId: "n_a", ...params };
  await act(async () => { render(<App />, host); }); await tick(12); await later();
};
const flip = async (on: boolean) => { sdk.settings = { labsFindInNote: on }; await act(async () => { for (const fn of sdk.on.get("settings") ?? []) fn(sdk.settings); }); await tick(); };
const box = () => { const ta = host.querySelector<HTMLTextAreaElement>("textarea.body"); if (!ta) throw new Error("no text box"); return ta; };
const bar = () => host.querySelector<HTMLElement>(".find-bar");
const layer = () => host.querySelector<HTMLElement>(".find-layer");
const field = (label = "Find in this note") => { const f = bar()?.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`); if (!f) throw new Error(`no field ${label}`); return f; };
const count = () => bar()?.querySelector(".find-count")?.textContent;
const press = async (el: Element, key: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  await act(async () => { el.dispatchEvent(e); }); await tick(2);
  return e.defaultPrevented;
};
const fill = async (f: HTMLInputElement, words: string) => { await act(async () => { f.value = words; f.dispatchEvent(new InputEvent("input", { bubbles: true })); }); await tick(2); };
const button = (name: string) => [...(bar()?.querySelectorAll("button") ?? [])].filter((b) => (b.getAttribute("aria-label") ?? b.textContent) === name).at(-1);
const click = async (name: string) => { await act(async () => { button(name)?.click(); }); await later(); };
const ctrl = { ctrlKey: true };

beforeEach(() => {
  vi.clearAllMocks(); sdk.on.clear();
  apiMocks.list.mockResolvedValue(NOTES);
  apiMocks.update.mockImplementation(async (id: string, p: { text?: string }) => ({ ...NOTES.find((n) => n.id === id), ...p, updatedAt: 9_000 }));
});
afterEach(() => { render(null, host); });

const rows = async () => {
  await act(async () => { host.querySelector<HTMLButtonElement>('.editor-actions button[aria-label="More"]')?.click(); }); await tick(2);
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
};

describe("find in a note", () => {
  it("letters typed before the bar is there go to the bar, not over the words in the note", async () => {
    await mount(true);
    const key = (k: string, init: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }); box().dispatchEvent(e); return e.defaultPrevented; };
    let taken: boolean[] = [];
    await act(async () => { box().setSelectionRange(0, 3); key("f", ctrl); taken = ["p", "o", "x", "Backspace", "t"].map((k) => key(k)); });
    await tick(4);
    expect(taken).toEqual([true, true, true, true, true]);
    expect(field().value).toBe("pot");
    expect(count()).toBe("1 of 1");
    expect([field().selectionStart, field().selectionEnd]).toEqual([3, 3]);
    await flip(false); await flip(true);
    await act(async () => { box().focus(); box().setSelectionRange(0, 0); key("f", ctrl); for (const k of ["t", "e", "a", "Enter", "Enter"]) key(k); });
    await later();
    expect(count()).toBe("3 of 4");
    // The note has the keys back as soon as the bar is there.
    expect(key("a")).toBe(false);
    expect(box().value).toBe(TEXT);
  });
  it("off: the key goes to the search over the notes, and More has no row for it", async () => {
    await mount(false);
    expect(await press(box(), "f", ctrl)).toBe(true);
    expect(document.activeElement).toBe(host.querySelector(".list-head input"));
    expect(bar()).toBeNull(); expect(layer()).toBeNull();
    expect((await rows()).some((r) => r.textContent?.includes("Find in this note"))).toBe(false);
  });

  it("opens from the key with the chosen words, counts, steps both ways and leaves the caret at the match", async () => {
    await mount(true);
    box().focus(); box().setSelectionRange(14, 17);
    expect(await press(box(), "f", ctrl)).toBe(true);
    expect(document.activeElement).toBe(field());
    expect(field().value).toBe("tea");
    expect(count()).toBe("2 of 4");
    expect(layer()?.textContent).toBe(TEXT);
    expect(layer()?.getAttribute("aria-hidden")).toBe("true");
    await press(field(), "Enter"); expect(count()).toBe("3 of 4");
    await press(field(), "Enter"); await press(field(), "Enter"); expect(count()).toBe("1 of 4");
    await press(field(), "Enter", { shiftKey: true }); expect(count()).toBe("4 of 4");
    await press(field(), "g", ctrl); expect(count()).toBe("1 of 4");
    await press(field(), "G", { ...ctrl, shiftKey: true }); expect(count()).toBe("4 of 4");
    await click("Match case"); expect(button("Match case")?.getAttribute("aria-pressed")).toBe("true");
    expect(count()).toMatch(/ of 2$/);
    await fill(field(), "zebra"); expect(count()).toBe("No matches"); expect(button("Next match")?.disabled).toBe(true);
    await fill(field(), "TEA");
    expect(await press(field(), "Escape")).toBe(true);
    expect(bar()).toBeNull(); expect(layer()).toBeNull();
    expect(document.activeElement).toBe(box());
    expect(box().selectionStart).toBe(TEXT.indexOf("TEA") + 3);
    expect(box().selectionEnd).toBe(box().selectionStart);
    expect(apiMocks.update).not.toHaveBeenCalled();
  });

  it("opens from More, and keeps the last words", async () => {
    await mount(true);
    const all = await rows();
    await act(async () => { all.find((r) => r.textContent?.includes("Find in this note"))?.click(); }); await later(20);
    await fill(field(), "tea"); await press(field(), "Escape");
    await press(box(), "f", ctrl);
    expect(field().value).toBe("tea");
    // Asked for again with other words chosen in the note.
    box().focus(); box().setSelectionRange(10, 13);
    await press(box(), "f", ctrl);
    expect(field().value).toBe("Buy"); expect(count()).toBe("1 of 1");
  });

  it("replaces one, then all, and the note is saved as typing is", async () => {
    await mount(true);
    await press(box(), "f", ctrl);
    await fill(field(), "tea");
    expect(bar()?.querySelector('input[aria-label="Replace with"]')).toBeNull();
    await click("Replace");
    await fill(field("Replace with"), "coffee");
    field("Replace with").focus();
    await press(field("Replace with"), "Enter"); await later();
    expect(box().value).toBe(TEXT.replace("Tea", "coffee"));
    expect(document.activeElement).toBe(field("Replace with"));
    expect(count()).toBe("1 of 3");
    await click("Replace all");
    expect(box().value).toBe("coffee list\n\nBuy coffee and more coffee.\ncoffee pot");
    expect(bar()?.querySelector(".find-field[data-said] .find-count")?.textContent).toBe("Replaced 3");
    expect(count()).toBe("No matches");
    expect(document.activeElement).toBe(field());
    await vi.waitFor(() => expect(apiMocks.update).toHaveBeenLastCalledWith("n_a", { text: box().value }, "local:ws_1", expect.any(Number)), { timeout: 2_000 });
  });

  it("in Preview it finds in the page, across bold words, and offers no Replace", async () => {
    apiMocks.list.mockResolvedValue([note("n_a", "# Tea\n\nGreen **tea** pot and tea\n\n- tea", 3_000)]);
    await mount(true, { mode: "preview" });
    const page = host.querySelector(".preview");
    if (!page) throw new Error("no preview");
    await press(page, "f", ctrl);
    await fill(field(), "green tea pot"); expect(count()).toBe("1 of 1");
    await fill(field(), "tea"); expect(count()).toBe("1 of 4");
    expect(button("Replace")).toBeUndefined();
    expect(layer()).toBeNull();
    await press(field(), "Escape");
    expect(document.activeElement).toBe(page);
  });

  it("a composition's keys are its own", async () => {
    await mount(true);
    await press(box(), "f", ctrl); await fill(field(), "tea");
    const was = count();
    await press(field(), "Enter", { isComposing: true }); await press(field(), "Escape", { isComposing: true });
    expect(count()).toBe(was); expect(bar()).not.toBeNull();
  });

  it("a flip while the note is open keeps the text and the caret, both ways, and another note closes it", async () => {
    await mount(false);
    const ta = box(); ta.focus(); ta.setSelectionRange(3, 5);
    await flip(true);
    expect(box()).toBe(ta); expect([ta.selectionStart, ta.selectionEnd]).toEqual([3, 5]);
    await press(ta, "f", ctrl); expect(bar()).not.toBeNull();
    await flip(false);
    expect(bar()).toBeNull(); expect(layer()).toBeNull(); expect(box()).toBe(ta); expect(ta.value).toBe(TEXT);
    await press(ta, "f", ctrl); expect(bar()).toBeNull();
    await flip(true); expect(bar()).toBeNull();
    await press(ta, "f", ctrl); expect(bar()).not.toBeNull();
    await act(async () => { [...host.querySelectorAll<HTMLElement>(".item")].find((r) => r.textContent?.includes("Launch plan"))?.click(); }); await later();
    expect(box().value).toContain("Launch"); expect(bar()).toBeNull();
  });
});
