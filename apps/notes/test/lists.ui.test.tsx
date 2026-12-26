// @vitest-environment happy-dom
// "Lists you keep" (labs) in the Notes view: off, on and flipped while open; keeping, renaming, updating and deleting a list; two
// tags; a new note that belongs; two views; a workspace switch; past the newest 200. With main's other labs: a tag renamed, joined,
// taken off and put back on the Tags page (tags/), and picking several notes (picknotes/). A shared room: collab.ui.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Row = { id: string; text: string; title: string; pinned: boolean; createdAt: number; updatedAt: number };
const mocks = vi.hoisted(() => ({
  db: [] as Row[], kv: new Map<string, unknown>(), settings: {} as Record<string, unknown>, ws: "local:ws_1",
  cbs: new Map<string, Set<(v: unknown) => void>>(),
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), search: vi.fn(), create: vi.fn(), remove: vi.fn(), restore: vi.fn(), count: undefined as unknown as () => Promise<number>, trash: vi.fn(async () => []), toTrash: vi.fn(), fromTrash: vi.fn(), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
  kvGet: vi.fn(), kvSet: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    get context() { return { workspace: mocks.ws }; }, get settings() { return mocks.settings; }, view: { params: {}, slot: "pane" },
    kv: { get: mocks.kvGet, set: mocks.kvSet, list: async (p: string) => mocks.db.map((n) => `note:${n.id}`).filter((k) => k.startsWith(p)) },
    on: (name: string, cb: (v: unknown) => void) => { const s = mocks.cbs.get(name) ?? new Set(); s.add(cb); mocks.cbs.set(name, s); return () => s.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() }, updateSettings: vi.fn(),
  },
}));
import { App } from "../src/App";
import { searchNotes } from "../src/core";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(4); };
const until = async (ok: () => unknown) => { for (let i = 0; i < 80 && !ok(); i++) await wait(25); expect(ok()).toBeTruthy(); };
const note = (id: string, text: string, updatedAt: number): Row => ({ id, text, title: (text.split("\n")[0] ?? "").replace(/^# /, "") || "Untitled", pinned: false, createdAt: 1, updatedAt });
const fire = async (name: string, v: unknown) => { await act(async () => { for (const cb of [...(mocks.cbs.get(name) ?? [])]) cb(v); }); await tick(); };
const flip = async (on: boolean) => { mocks.settings = on ? { labsKeptLists: true } : {}; await fire("settings", mocks.settings); };
const start = async (on = true, more = {}) => { mocks.settings = on ? { labsKeptLists: true, ...more } : {}; await act(async () => { render(<App />, host); }); await tick(); };
const $ = <T extends HTMLElement>(sel: string) => host.querySelector<T>(sel);
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await wait(5); };
const button = (words: string, within: ParentNode | null = host) => [...(within?.querySelectorAll("button") ?? [])].find((b) => b.textContent === words);
const item = (words: string) => [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent === words);
const chip = (tag: string) => [...host.querySelectorAll(".tags .chip")].find((b) => b.textContent?.startsWith(`#${tag}`) && /^\d+$/.test(b.textContent.slice(tag.length + 1)));
const rail = (name: string) => [...host.querySelectorAll('[data-mini-region="lists"] .rail-row')].find((b) => b.querySelector(".rail-label")?.textContent === name);
const rows = () => [...host.querySelectorAll(".list .item .title")].map((e) => e.textContent).sort();
const text = (id: string) => mocks.db.find((n) => n.id === id)?.text;
const input = async (el: HTMLInputElement | HTMLTextAreaElement | null, v: string) => { if (!el) throw new Error("no field"); el.value = v; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (el: Element | null | undefined, k: string, more = {}) => { await act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await wait(5); };
const keep = async (name?: string) => { await press(button("Keep this list")); const f = $<HTMLInputElement>(".kept-name"); if (name && f) f.value = name; await key(f, "Enter"); };
const stored = () => (mocks.kv.get(`${mocks.ws}|keptLists`) as { lists: { name: string; tags: string[] }[] } | undefined)?.lists.map((l) => l.name);
const named = (words: string | RegExp, root: ParentNode = document) => [...root.querySelectorAll("button")].find((b) => { const t = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof words === "string" ? t === words : words.test(t); });
const openTags = async () => { await press($(".tags-way button")); await until(() => $(".tag-open")); await wait(10); };
/** One change on the Tags page, from the tag's menu to the button that makes it. */
const change = async (tag: string, what: RegExp, to?: string, before = async () => {}) => {
  await press(named(`More for #${tag}`)); await press([...document.querySelectorAll('[role="menuitem"]')].find((m) => what.test(m.textContent ?? "")));
  if (to) await input(document.querySelector<HTMLInputElement>(".tags-dialog input"), to);
  const go = () => document.querySelector<HTMLButtonElement>(".tags-dialog .df .btn:last-child");
  await until(() => go() && !go()?.disabled); await before(); await press(go()); await until(() => !document.querySelector(".tags-dialog"));
};
const undoTags = async () => { await press(named(/^Undo/, $(".tags-page") ?? host)); await wait(30); };
const TAGS = { labsTags: true };
const undo = async () => { await press(button("Undo", $(".links-notice"))); await wait(30); };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.api.count = undefined as unknown as () => Promise<number>;
  mocks.kv.clear(); mocks.cbs.clear(); mocks.ws = "local:ws_1";
  mocks.kvGet.mockImplementation(async (k: string, ws = mocks.ws) => structuredClone((k.startsWith("note:") ? mocks.db.find((n) => `note:${n.id}` === k) : mocks.kv.get(`${ws}|${k}`)) ?? null));
  mocks.kvSet.mockImplementation(async (k: string, v: unknown, ws = mocks.ws) => { mocks.kv.set(`${ws}|${k}`, structuredClone(v)); });
  mocks.db = [
    note("n_plan", "# Plan\n- [ ] Call Ana #work #urgent", 50), note("n_done", "# Done\n- [x] Call #work", 40), note("n_tiles", "# Tiles\nBlue tiles from Lisbon #home", 30),
    note("n_herbs", "# Herbs\nMint #home/garden `#home`", 20), note("n_todo", "# Later\n#to-do", 10), note("n_todo2", "# Soon\n#todo", 9), note("n_todo3", "# Now\n#todo", 8),
  ];
  mocks.api.list.mockImplementation(async (_k?: unknown, limit = 200) => [...mocks.db].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit));
  mocks.api.search.mockImplementation(async (q: string) => searchNotes(mocks.db, q, 100));
  mocks.api.get.mockImplementation(async (id: string) => { const n = mocks.db.find((x) => x.id === id); if (!n) throw new Error(`No note with id ${id}`); return n; });
  mocks.api.update.mockImplementation(async (id: string, patch: { text?: string }, _ws: unknown, expected?: number) => {
    const n = mocks.db.find((x) => x.id === id);
    if (!n) throw new Error(`No note with id ${id}`);
    if (expected !== undefined && expected !== n.updatedAt) throw new Error("That note changed since, so it was left as it is.");
    const next = note(id, patch.text ?? n.text, n.updatedAt + 1000);
    mocks.db = mocks.db.map((x) => (x.id === id ? next : x));
    return next;
  });
  mocks.api.create.mockImplementation(async (t: string) => { const n = note("n_made", t, 9000); mocks.db = [...mocks.db, n]; return { id: n.id, note: n }; });
});
afterEach(() => { render(null, host); });

describe("the switch", () => {
  it("off: draws, reads and keeps nothing; the tag filter is as it was", async () => {
    await start(false);
    await press(chip("work"));
    expect(rows()).toEqual(["Done", "Plan"]);
    expect(button("Clear filter")).toBeTruthy();
    expect(host.querySelector('.look-acts, .kept-more, .kept-head, [data-mini-region="lists"]')).toBeNull();
    expect(mocks.kvGet.mock.calls.some(([k]) => /keptLists/.test(String(k)))).toBe(false);
    expect(mocks.kvSet).not.toHaveBeenCalled();
    await press(chip("home")); expect(rows()).toEqual(["Tiles"]);
    await press(chip("home")); expect(rows()).toHaveLength(7);
  });

  it("flipped off with two tags and a list on: one tag is left, and nothing of this", async () => {
    await start(); await press(chip("work"));
    await press(button("Also tagged…")); await press(item("#urgent, 1"));
    expect(rows()).toEqual(["Plan"]);
    await keep(); await flip(false); await wait(20);
    expect(host.querySelector('.look-acts, .kept-more, .links-notice, [data-mini-region="lists"]')).toBeNull();
    expect(rows()).toEqual(["Done", "Plan"]);
  });
});

describe("a kept list", () => {
  it("is offered while something is asked for, names itself, counts, and opens in one press", async () => {
    await start();
    expect(button("Keep this list")).toBeUndefined();
    await press(chip("work")); await press([...host.querySelectorAll(".quick button")].find((b) => b.textContent?.includes("With to-dos")));
    await press(button("Keep this list"));
    const f = $<HTMLInputElement>(".kept-name");
    expect(f?.value).toBe("#work with to-dos"); expect(document.activeElement).toBe(f);
    await key(f, "Enter");
    expect(stored()).toEqual(["#work with to-dos"]); expect(document.activeElement?.getAttribute("aria-label")).toBe("More for the list #work with to-dos");
    await until(() => rail("#work with to-dos")?.querySelector(".rail-count")?.textContent === "1");
    await press([...host.querySelectorAll(".rail-row")].find((b) => b.textContent?.startsWith("All notes")));
    expect(rows()).toHaveLength(7); expect($(".kept-head")).toBeNull();
    await press(rail("#work with to-dos"));
    expect(rows()).toEqual(["Plan"]); expect(rail("#work with to-dos")?.getAttribute("aria-current")).toBe("page");
    // The same filters set by hand are the same list, so it is not offered twice.
    await press(button("Clear")); await press(chip("work")); expect(button("Keep this list")).toBeTruthy();
    await press([...host.querySelectorAll(".quick button")].find((b) => b.textContent?.includes("With to-dos")));
    expect(button("Keep this list")).toBeUndefined(); expect($(".kept-line h2")?.textContent).toBe("#work with to-dos");
  });

  it("a note that fits later shows up by itself, and a list with nothing says so", async () => {
    await start(); await input($(".list-head input"), "tiles"); await wait(200);
    await keep("Tiles"); await until(() => rail("Tiles")?.textContent === "Tiles1");
    mocks.db = mocks.db.map((n) => (n.id === "n_done" ? note(n.id, "# Done\nMore tiles", 99) : n));
    await fire("storage.changed", { key: "note:n_done" }); await wait(800);
    await until(() => rail("Tiles")?.textContent === "Tiles2"); expect(rows()).toEqual(["Done", "Tiles"]);
    mocks.db = mocks.db.filter((n) => !/tiles/i.test(n.text));
    await fire("storage.changed", { key: "note:n_done" });
    await until(() => $(".list")?.textContent?.includes("Nothing here right now"));
  });

  it("changed filters can update it or become another, and both renaming and deleting are kept, with Undo", async () => {
    await start(); await press(chip("work")); await keep("Mine");
    await press([...host.querySelectorAll(".quick button")].find((b) => b.textContent?.includes("With to-dos")));
    expect($(".kept-changed")).not.toBeNull();
    await press(button("Update list")); expect($(".kept-changed")).toBeNull(); expect(rows()).toEqual(["Plan"]); expect(stored()).toEqual(["Mine"]);
    await undo(); expect(rows()).toEqual(["Done", "Plan"]); expect($(".kept-changed")).toBeNull();
    await press($(".kept-more button")); await press(item("Rename…")); await wait(10);
    const f = $<HTMLInputElement>(".kept-name"); if (f) f.value = "Not this"; await key(f, "Escape"); expect(stored()).toEqual(["Mine"]);
    await press($(".kept-more button")); await press(item("Delete list")); await wait(10);
    expect(stored()).toEqual([]); expect(rows()).toEqual(["Done", "Plan"]); expect(document.activeElement?.closest(".look-acts")).toBeTruthy();
    await undo(); expect(stored()).toEqual(["Mine"]); expect($(".kept-line h2")?.textContent).toBe("Mine");
  });

  it("a new note there starts with its tags, and is saved only once something is typed", async () => {
    await start(); await press(chip("work")); await keep();
    await press($('[aria-label="New note tagged #work"]')); await wait(600);
    const ta = $<HTMLTextAreaElement>("textarea.body");
    expect(ta?.value).toBe("\n\n#work"); expect(mocks.api.create).not.toHaveBeenCalled();
    await input(ta, "Ring Theo\n\n#work"); await wait(900);
    expect(text("n_made")).toBe("Ring Theo\n\n#work"); expect(rows()).toContain("Ring Theo");
  });

  it("is kept for its workspace, and two views do not undo each other's lists", async () => {
    await start(); await press(chip("work")); await keep("Mine");
    const mine = mocks.kv.get("local:ws_1|keptLists") as { lists: object[] };
    mocks.kv.set("local:ws_1|keptLists", { v: 1, lists: [{ id: "l_other", name: "Theirs", query: "x", tags: [], kind: null, quick: null, at: 1 }, ...mine.lists] });
    await press(button("Clear")); await press(chip("home")); await keep("Home");
    expect(stored()?.sort()).toEqual(["Home", "Mine", "Theirs"]);
    await fire("storage.changed", { key: "keptLists" }); expect(rail("Theirs")).toBeTruthy();
    mocks.ws = "local:ws_2"; await fire("context", {}); await wait(20);
    expect(host.querySelector('[data-mini-region="lists"], .kept-more')).toBeNull();
    mocks.ws = "local:ws_1"; await fire("context", {}); await wait(20);
    expect(rail("Mine")).toBeTruthy();
  });

  it("says so when it cannot be kept, and does not pretend", async () => {
    await start(); mocks.kvSet.mockRejectedValue(new Error("full"));
    await press(chip("work")); await keep("Mine"); await wait(20);
    expect(rail("Mine")).toBeUndefined(); expect(host.textContent).toContain("could not keep that on this device");
  });
});

describe("with the Tags page (labsTags)", () => {
  it("a tag renamed everywhere: the lists and what is showing follow, and Undo puts both back", async () => {
    await start(true, TAGS); await press(chip("home")); await keep(); await press(button("Clear")); await press(chip("work")); await keep("Mine"); await press(rail("#home"));
    await openTags(); await change("home", /^Rename/, "House");
    expect([text("n_tiles"), text("n_herbs")]).toEqual(["# Tiles\nBlue tiles from Lisbon #House", "# Herbs\nMint #House/garden `#home`"]);
    expect(rail("#house")?.getAttribute("aria-current")).toBe("page"); expect(rail("#home")).toBeUndefined(); expect(rows()).toEqual(["Tiles"]);
    expect(stored()?.sort()).toEqual(["#house", "Mine"]);
    await undoTags();
    expect(text("n_tiles")).toBe("# Tiles\nBlue tiles from Lisbon #home");
    expect(rail("#home")).toBeTruthy(); expect(rows()).toEqual(["Tiles"]); expect(stored()?.sort()).toEqual(["#home", "Mine"]);
  });

  it("a tag joined into another: a list for both asks for one, and one with a name of its own keeps it", async () => {
    await start(true, TAGS); await press(chip("to-do")); await keep("Some day"); await openTags();
    await change("to-do", /^Rename/, "todo");
    const kept = () => (mocks.kv.get("local:ws_1|keptLists") as { lists: { name: string; tags: string[] }[] }).lists.map((l) => [l.name, l.tags]);
    expect(kept()).toEqual([["Some day", ["todo"]]]); expect(rows()).toEqual(["Later", "Now", "Soon"]);
    await undoTags(); expect(kept()).toEqual([["Some day", ["to-do"]]]); expect(rows()).toEqual(["Later"]);
  });

  it("while a note still has the old tag, its lists stay; once none has, they follow", async () => {
    await start(true, TAGS); await press(chip("work")); await keep(); await openTags();
    await change("work", /^Rename/, "job", async () => { mocks.db = mocks.db.map((n) => (n.id === "n_done" ? note(n.id, "# Done\nNew words #work", 9999) : n)); });
    expect(text("n_plan")).toContain("#job"); expect(text("n_done")).toContain("#work");
    expect(rail("#work")).toBeTruthy(); expect(stored()).toEqual(["#work"]);
    await change("work", /^Rename/, "job");
    expect(stored()).toEqual(["#job"]); expect(rows()).toEqual(["Done", "Plan"]);
  });

  it("a tag taken off everywhere: its list keeps asking for it, says that no note has it, and is right again after Undo", async () => {
    await start(true, TAGS); await press(chip("home")); await keep("Around the house"); await openTags();
    await change("home", /^Take it off/);
    expect(stored()).toEqual(["Around the house"]); expect($(".list")?.textContent).toContain("No note has #home. Notes that fit “Around the house” show up here by themselves.");
    await undoTags(); expect(rows()).toEqual(["Tiles"]);
  });

  it("Show in the notes list leaves the list that was on, with all it asked for", async () => {
    await start(true, TAGS); await input($(".list-head input"), "lisbon"); await wait(200); await keep("Lisbon"); await openTags();
    await press(named("More for #work")); await press(item("Show in the notes list")); await wait(20);
    expect($(".tags-page")).toBeNull(); expect(rows()).toEqual(["Done", "Plan"]); expect($<HTMLInputElement>(".list-head input")?.value).toBe(""); expect($(".kept-more")).toBeNull();
  });
});

describe("with Pick several notes (labsPickNotes)", () => {
  const box = (title: string) => $(`[data-pick-box][aria-label="Pick “${title}”"]`);
  it("picks what the list shows, and what leaves it is let go", async () => {
    await start(true, { labsPickNotes: true }); await press(chip("work")); await keep();
    await press(box("Plan")); await key($('button.item[data-row="n_plan"]'), "a", { ctrlKey: true });
    expect($(".pick-bar")?.textContent).toContain("2");
    mocks.db = mocks.db.map((n) => (n.id === "n_done" ? note(n.id, "# Done\nNo tag now", 99) : n));
    await fire("storage.changed", { key: "note:n_done" }); await wait(600);
    expect(rows()).toEqual(["Plan"]); expect($(".pick-bar")?.textContent).toContain("left this list");
    await press(rail("#work")); await press(button("Clear")); expect($(".pick-bar")).toBeNull();
  });

  it("past the newest 200 too: an older note goes to Trash and leaves the list", async () => {
    mocks.db = Array.from({ length: 260 }, (_, i) => note(`n_${i}`, `# Note ${i}\n${i % 100 === 10 ? "#rare" : "#common"}`, 10_000 - i));
    mocks.api.toTrash.mockImplementation(async (id: string) => { mocks.db = mocks.db.filter((n) => n.id !== id); for (const cb of [...(mocks.cbs.get("storage.changed") ?? [])]) cb({ key: `note:${id}` }); return { deleted: true, trashedAt: 5 }; });
    await start(true, { labsPickNotes: true }); await press(chip("rare")); await keep(); await until(() => rows().length === 3);
    await press(box("Note 210")); await key($('button.item[data-row="n_210"]'), "a", { ctrlKey: true });
    expect($(".pick-bar")?.textContent).not.toContain("newest 200");
    await key($('button.item[data-row="n_210"]'), "Escape"); await press(box("Note 210"));
    await press(named(/Trash/, $(".pick-bar") ?? host)); await wait(20); await until(() => rows().length === 2);
    expect(rows()).toEqual(["Note 10", "Note 110"]);
  });
});

describe("a large library", () => {
  it("a list looks past the newest 200, and says when there may be more", async () => {
    mocks.db = Array.from({ length: 620 }, (_, i) => note(`n_${i}`, `# Note ${i}\n${i % 100 === 10 ? "#rare" : "#common"}`, 10_000 - i));
    await start(); await press(chip("rare"));
    expect(rows()).toHaveLength(2);
    await keep(); await until(() => rows().length === 5); await until(() => rail("#rare")?.textContent === "#rare5+");
  });

  it("says once how many notes it looked through: the line under the rows goes by the kept list", async () => {
    const line = () => $(".list-more p")?.textContent ?? "";
    mocks.api.count = vi.fn(async () => mocks.db.length);
    mocks.db = Array.from({ length: 620 }, (_, i) => note(`n_${i}`, `# Note ${i}\n${i % 100 === 10 ? "#rare" : "#common"}`, 10_000 - i));
    await start(); expect(line()).toContain("Showing 200 of 620 notes."); await press(named("#rare")); await keep(); await until(() => rows().length === 5);
    expect(line()).toBe("Looked in the 500 newest notes, of 620. Search looks through all of them.");
    // The rest is brought in: every note was looked in, and nothing says otherwise.
    await press(button("Look in more notes")); await until(() => rows().length === 7);
    expect($(".list-more")).toBeNull(); await until(() => rail("#rare")?.textContent === "#rare7");
    expect(document.activeElement?.className).toContain("item");
  });

  it("a kept list that looked in all of them has no line, also while the list holds 200", async () => {
    mocks.api.count = vi.fn(async () => mocks.db.length);
    mocks.db = Array.from({ length: 260 }, (_, i) => note(`n_${i}`, `# Note ${i}\n${i % 100 === 10 ? "#rare" : "#common"}`, 10_000 - i));
    await start(); await press(named("#rare")); expect($(".list-more")?.textContent).toContain("200 notes listed here, of 260");
    await keep(); await until(() => rows().length === 3); expect($(".list-more")).toBeNull();
    await press(button("Clear")); await until(() => rows().length === 200); expect($(".list-more")?.textContent).toContain("Showing 200 of 260 notes.");
  });
});
