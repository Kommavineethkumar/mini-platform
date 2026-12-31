// @vitest-environment happy-dom
// To-dos in one place (labs) in the Notes view: off, on and flipped while open; ticking through the real save, Undo, and
// what it says when the note changed or the space is view only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { Note } from "../src/core";

type Row = Note & { title: string };
const mocks = vi.hoisted(() => ({
  db: [] as { id: string; text: string; title: string; pinned: boolean; createdAt: number; updatedAt: number }[],
  settings: {} as Record<string, unknown>,
  settingsCbs: new Set<(s: Record<string, unknown>) => void>(),
  collab: undefined as unknown,
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), search: vi.fn(async () => []), create: vi.fn(), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), addTodo: vi.fn(), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return mocks.settings; }, view: { params: {}, slot: "pane" },
    get collab() { return mocks.collab; }, kv: { get: async () => null, set: async () => {}, list: async () => [] },
    on: (name: string, cb: (s: Record<string, unknown>) => void) => { if (name !== "settings") return () => {}; mocks.settingsCbs.add(cb); return () => mocks.settingsCbs.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() }, updateSettings: vi.fn(),
  },
}));
import { App } from "../src/App";
import { UNDO_MS, dayWords } from "../src/todos/TodoPage";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const note = (id: string, text: string, updatedAt: number): Row => ({ id, text, title: text.split("\n")[0] ?? "", pinned: false, createdAt: 1, updatedAt });
const flip = async (on: boolean) => { mocks.settings = { labsTodos: on }; await act(async () => { for (const cb of [...mocks.settingsCbs]) cb(mocks.settings); }); await tick(); };
const start = async (on = true) => { mocks.settings = on ? { labsTodos: true } : {}; await act(async () => { render(<App />, host); }); await tick(); };
const way = () => host.querySelector<HTMLButtonElement>(".todo-way button");
const rows = () => [...host.querySelectorAll<HTMLElement>(".todo-row")];
const row = (words: string) => rows().find((r) => r.querySelector(".todo-words")?.textContent === words);
const box = (): HTMLTextAreaElement => { const ta = host.querySelector<HTMLTextAreaElement>("textarea.body"); if (!ta) throw new Error("no note is open"); return ta; };
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.collab = undefined;
  mocks.db = [note("n_1", "Shop\n- [ ] Milk\n- [ ] Bread", 10), note("n_2", "Plan\nwords\n- [ ] Call Ana", 9)];
  mocks.api.list.mockImplementation(async () => [...mocks.db].sort((a, b) => b.updatedAt - a.updatedAt));
  mocks.api.get.mockImplementation(async (id: string) => { const n = mocks.db.find((x) => x.id === id); if (!n) throw new Error(`No note with id ${id}`); return n; });
  mocks.api.update.mockImplementation(async (id: string, patch: { text?: string }, _ws: unknown, expected?: number) => {
    const n = mocks.db.find((x) => x.id === id);
    if (!n) throw new Error(`No note with id ${id}`);
    if (expected !== undefined && expected !== n.updatedAt) throw new Error("That note changed since, so it was left as it is.");
    const next = { ...n, ...patch, updatedAt: n.updatedAt + 100 };
    mocks.db = mocks.db.map((x) => (x.id === id ? next : x));
    return next;
  });
});
afterEach(() => { vi.useRealTimers(); render(null, host); });

describe("the switch", () => {
  it("off: draws nothing new and reads no note", async () => {
    await start(false);
    expect(way()).toBeNull();
    expect(mocks.api.get).not.toHaveBeenCalled();
    expect(mocks.api.list.mock.calls.every((c) => c.length === 0)).toBe(true);
  });

  it("flipped while a note is open: the way in comes and goes, the words and the caret stay", async () => {
    await start(false);
    await press(host.querySelector(".item"));
    const ta = box();
    ta.value = "Shop\n- [ ] Milk\n- [ ] Bread and jam"; ta.setSelectionRange(3, 6);
    await act(async () => { ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await flip(true);
    expect(way()).not.toBeNull();
    await flip(false);
    expect(way()).toBeNull();
    expect(host.querySelector("textarea.body")).toBe(ta);
    expect([ta.value, ta.selectionStart, ta.selectionEnd]).toEqual(["Shop\n- [ ] Milk\n- [ ] Bread and jam", 3, 6]);
  });

  it("flipped off with the page open: the editor side is as it was", async () => {
    await start();
    await press(way());
    expect(host.querySelector(".todo-page")).not.toBeNull();
    await flip(false);
    expect(host.querySelector(".todo-page")).toBeNull();
    expect(host.textContent).toContain("Capture a thought");
  });
});

describe("the page", () => {
  it("lists every open box, ticks one through the guarded save, and lets it settle away", async () => {
    await start();
    expect(way()?.textContent).toBe("To-dos, open: 3");
    await press(way());
    expect(rows().map((r) => r.querySelector(".todo-words")?.textContent)).toEqual(["Milk", "Bread", "Call Ana"]);
    vi.useFakeTimers();
    await press(row("Call Ana")?.querySelector("input"));
    expect(mocks.api.update).toHaveBeenCalledWith("n_2", { text: "Plan\nwords\n- [x] Call Ana" }, "local:ws_1", 9);
    // It is the newest note now, and nothing jumped.
    expect(rows().map((r) => r.querySelector(".todo-words")?.textContent)).toEqual(["Milk", "Bread", "Call Ana"]);
    expect(row("Call Ana")?.classList.contains("done")).toBe(true);
    expect(way()?.textContent).toBe("To-dos, open: 2");
    await act(async () => { vi.advanceTimersByTime(UNDO_MS); }); await act(async () => { vi.advanceTimersByTime(300); });
    expect(row("Call Ana")).toBeUndefined();
  });

  it("Undo puts the note back exactly", async () => {
    await start(); await press(way());
    await press(row("Milk")?.querySelector("input"));
    await press(row("Milk")?.querySelector(".todo-undo"));
    expect(mocks.db.find((n) => n.id === "n_1")?.text).toBe("Shop\n- [ ] Milk\n- [ ] Bread");
    expect(row("Milk")?.classList.contains("done")).toBe(false);
  });

  it("follows the words when the note changed, keeping the other change", async () => {
    await start(); await press(way());
    mocks.db = mocks.db.map((n) => (n.id === "n_1" ? { ...n, text: "Shop\nfor Friday\n- [ ] Bread\n- [ ] Milk", updatedAt: 50 } : n));
    await press(row("Milk")?.querySelector("input"));
    expect(mocks.db.find((n) => n.id === "n_1")?.text).toBe("Shop\nfor Friday\n- [ ] Bread\n- [x] Milk");
  });

  it("reads again once when the note is written between the read and the save", async () => {
    await start(); await press(way());
    mocks.api.get.mockImplementationOnce(async (id: string) => { const n = mocks.db.find((x) => x.id === id); mocks.db = mocks.db.map((x) => (x.id === id ? { ...x, text: `${x.text}\nmore`, updatedAt: 60 } : x)); return n; });
    await press(row("Milk")?.querySelector("input"));
    expect(mocks.db.find((n) => n.id === "n_1")?.text).toBe("Shop\n- [x] Milk\n- [ ] Bread\nmore");
  });

  it("says so when the line is gone, and when the save fails, and leaves the box open", async () => {
    await start(); await press(way());
    mocks.db = mocks.db.map((n) => (n.id === "n_1" ? { ...n, text: "Shop\n- [ ] Oat milk\n- [ ] Bread", updatedAt: 50 } : n));
    await press(row("Milk")?.querySelector("input"));
    expect(host.querySelector(".mini-banner")?.textContent).toContain("is different now");
    expect(row("Oat milk")).toBeTruthy();
    mocks.api.update.mockRejectedValueOnce(new Error("Disk full"));
    await press(row("Bread")?.querySelector("input"));
    expect(host.querySelector(".mini-banner")?.textContent).toContain("Disk full");
    expect(row("Bread")?.classList.contains("done")).toBe(false);
  });

  it("Show all to-dos goes with its press, and leaves the keyboard on the page", async () => {
    const drawn = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    mocks.db = [note("n_1", `Shop\n${Array.from({ length: 9 }, (_, i) => `- [ ] Thing ${i}`).join("\n")}`, 1)];
    await start(); await press(way());
    const filter = host.querySelector<HTMLInputElement>('input[aria-label="Filter to-dos"]');
    if (!filter) throw new Error("no filter");
    await act(async () => { filter.value = "zebra"; filter.dispatchEvent(new Event("input", { bubbles: true })); }); await tick();
    const all = [...host.querySelectorAll<HTMLElement>(".todo-page button")].find((b) => b.textContent === "Show all to-dos");
    all?.focus(); await press(all);
    expect(rows()).toHaveLength(9);
    expect(document.activeElement?.closest(".todo-page")).toBeTruthy();
    drawn.mockRestore();
  });

  it("saves what is being typed in the open note first, and stays with it when that cannot be saved", async () => {
    await start();
    await press(host.querySelector(".item"));
    const ta = box();
    ta.value = "Shop\n- [ ] Milk\n- [ ] Eggs";
    await act(async () => { ta.dispatchEvent(new Event("input", { bubbles: true })); });
    mocks.api.update.mockRejectedValueOnce(new Error("Disk full"));
    await press(way());
    expect(host.querySelector(".todo-page")).toBeNull();
    expect(host.querySelector<HTMLTextAreaElement>("textarea.body")?.value).toBe("Shop\n- [ ] Milk\n- [ ] Eggs");
    await press(way());
    expect(row("Eggs")).toBeTruthy();
  });

  it("opens the note from its words, and picking another note closes the page", async () => {
    await start(); await press(way());
    await press(row("Call Ana")?.querySelector(".todo-open"));
    expect(host.querySelector<HTMLTextAreaElement>("textarea.body")?.value).toContain("Call Ana");
    expect(host.querySelector(".todo-page")).toBeNull();
    await press(way());
    expect(host.querySelector(".todo-page")).not.toBeNull();
    await press(host.querySelector(".item"));
    expect(host.querySelector(".todo-page")).toBeNull();
    expect(way()?.getAttribute("aria-pressed")).toBe("false");
  });

  it("says when nothing is left, and offers the filter only for a long list", async () => {
    mocks.db = [note("n_1", "Shop\n- [x] Milk", 1)];
    await start(); await press(way());
    expect(host.querySelector(".todo-page")?.textContent).toContain("Nothing left to do");
    render(null, host);
    mocks.db = [note("n_1", `Shop\n${Array.from({ length: 9 }, (_, i) => `- [ ] Thing ${i}`).join("\n")}`, 1)];
    await start(); await press(way());
    expect(host.querySelector('input[aria-label="Filter to-dos"]')).not.toBeNull();
  });

  it("reads the older notes of a large library once, so their to-dos are here too", async () => {
    mocks.db = Array.from({ length: 200 }, (_, i) => note(`n_${i}`, `Note ${i}`, 1000 - i));
    const old = note("n_old", "Old\n- [ ] From long ago", 1);
    mocks.api.list.mockImplementation(async (_kind?: string, limit?: number) => (limit ? [...mocks.db, old] : mocks.db));
    await start(); await press(way());
    expect(row("From long ago")).toBeTruthy();
  });
});

describe("another day, and one more", () => {
  const button = (words: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.startsWith(words));
  const group = (words: string) => row(words)?.closest(".todo-group")?.querySelector(".todo-when")?.textContent;
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 31, 20)); });

  it("puts one that is due off to tomorrow, over the new year, and Undo writes its own day back", async () => {
    mocks.db = [note("n_1", "Home\n- [ ] Pay rent, due 31 Dec\n- [ ] Pack 4 Jan\n- [ ] Milk", 10)];
    await start(); await press(way());
    // What is still ahead, or has no day, is offered no other one.
    expect(host.querySelectorAll(".todo-later")).toHaveLength(1);
    await press(row("Pay rent, due 31 Dec")?.querySelector(".todo-later"));
    expect([...document.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent)).toEqual([expect.stringContaining("Tomorrow"), expect.stringContaining("Next week")]);
    await press(button("Tomorrow"));
    expect(mocks.db[0]?.text).toBe("Home\n- [ ] Pay rent, due 1 Jan\n- [ ] Pack 4 Jan\n- [ ] Milk");
    expect(group("Pay rent, due 1 Jan")).toBe("This week");
    await press(button("Undo"));
    expect(mocks.db[0]?.text).toBe("Home\n- [ ] Pay rent, due 31 Dec\n- [ ] Pack 4 Jan\n- [ ] Milk");
    expect(group("Pay rent, due 31 Dec")).toBe("Today");
  });

  it("says so when the line was changed meanwhile, and leaves the note alone", async () => {
    mocks.db = [note("n_1", "Home\n- [ ] Pay rent 31 Dec", 10)];
    await start(); await press(way());
    await press(row("Pay rent 31 Dec")?.querySelector(".todo-later"));
    mocks.db = [note("n_1", "Home\n- [ ] Pay the rent 31 Dec", 20)];
    await press(button("Tomorrow"));
    expect(host.querySelector(".mini-banner")?.textContent).toContain("is different now");
    expect(mocks.db[0]?.text).toBe("Home\n- [ ] Pay the rent 31 Dec");
  });

  it("adds one from the page, also when nothing is left, and keeps the words when that fails", async () => {
    mocks.db = [note("n_1", "Shop\n- [x] Milk", 1)];
    await start(); await press(way());
    const field = () => host.querySelector<HTMLInputElement>('input[aria-label="Add a to-do"]');
    const write = async (words: string) => { const f = field(); if (!f) throw new Error("no box"); await act(async () => { f.value = words; f.dispatchEvent(new Event("input", { bubbles: true })); }); await tick(); };
    mocks.api.addTodo.mockRejectedValueOnce(new Error("Disk full"));
    await write("Call Ana 2 Jan"); await press(button("Add"));
    expect([field()?.value, host.querySelector(".todo-add")?.textContent]).toEqual(["Call Ana 2 Jan", expect.stringContaining("Disk full")]);
    mocks.api.addTodo.mockImplementationOnce(async (words: string) => { const made = note("n_t", `To-dos\n\n- [ ] ${words}`, 90); mocks.db = [made, ...mocks.db]; return made; });
    await press(button("Add"));
    expect(mocks.api.addTodo).toHaveBeenLastCalledWith("Call Ana 2 Jan", "local:ws_1");
    expect([field()?.value, group("Call Ana 2 Jan")]).toEqual(["", "This week"]);
  });
});

describe("dates in words", () => {
  it("names the near days", () => {
    expect([dayWords("2026-12-25", "2026-12-24"), dayWords("2026-12-23", "2026-12-24")]).toEqual(["Tomorrow", "Yesterday"]);
    expect(dayWords("2028-01-02", "2026-12-24")).toContain("2028");
  });
});
