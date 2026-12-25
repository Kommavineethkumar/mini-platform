// @vitest-environment happy-dom
// Kinds in the Notes view: the kind filter over the list (with the #tag filter and the `kind` view param), the marker on a
// row, and the editor's "Change kind" menu.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Row = { id: string; text: string; title: string; pinned: boolean; kind?: string; createdAt: number; updatedAt: number };
const note = (id: string, text: string, updatedAt: number, kind?: string): Row => ({ id, text, title: must(text.split("\n")[0]), pinned: false, ...(kind ? { kind } : {}), createdAt: 1, updatedAt });
const PLAN = note("n_1", "Plan\n#work the plan", 5_000, "note");
const IDEA = note("n_2", "Idea\n#home an idea", 4_000);
const CLIP_WORK = note("n_3", "Article\n#work saved from the web", 3_000, "clip");
const CLIP_HOME = note("n_4", "Essay\n#home also saved", 2_000, "clip");
const RECIPE = note("n_5", "Weekly report\n#work steps", 1_000, "recipe");
const PLAIN = [PLAN, IDEA];
const MIXED = [PLAN, IDEA, CLIP_WORK, CLIP_HOME, RECIPE];

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]),
  search: vi.fn(async (_query: string, _kind?: string) => [] as unknown[]),
  create: vi.fn(),
  update: vi.fn(async (_id: string, _patch: { text?: string; pinned?: boolean; kind?: string }, _ws?: string) => ({}) as unknown),
  remove: vi.fn(),
  restore: vi.fn(),
  trash: vi.fn(async () => [] as unknown[]),
  revisions: vi.fn(async () => [] as unknown[]),
  restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ listeners: new Map<string, (a: unknown) => void>(), params: {} as Record<string, unknown> }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    on: (name: string, cb: (a: unknown) => void) => { sdk.listeners.set(name, cb); return () => {}; }, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";

/** The value, or the test fails here saying it was missing. */
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("expected a value");
  return v;
}

// A pane 700 px wide: room for the list and the editor, not for the sources rail, so the kind filters are the list's chips
// (at a rail's width the rail holds them: test/shelf.ui.test.tsx).
globalThis.ResizeObserver = class { constructor(private cb: (e: unknown[]) => void) {} observe() { this.cb([{ contentRect: { width: 700 } }]); } disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
let library: Row[] = [];
beforeEach(() => {
  vi.clearAllMocks(); sdk.listeners.clear(); sdk.params = {};
  library = MIXED;
  apiMocks.list.mockImplementation(async () => library);
  apiMocks.trash.mockResolvedValue([]); apiMocks.search.mockResolvedValue([]);
  // As the worker answers: the note with the new kind ("note" for a plain one), and the library holds it from then on.
  apiMocks.update.mockImplementation(async (id, patch) => {
    const next = { ...must(library.find((n) => n.id === id)), ...(patch.kind ? { kind: patch.kind } : {}) };
    library = library.map((n) => (n.id === id ? next : n));
    return next;
  });
});
afterEach(() => render(null, host));
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const titles = () => [...host.querySelectorAll(".list .item .title")].map((t) => t.textContent);
const row = (title: string) => must([...host.querySelectorAll<HTMLElement>(".list .item")].find((r) => r.querySelector(".title")?.textContent === title));
const kindGroup = () => host.querySelector('[role="group"][aria-label="Filter by kind"]');
const kindChips = () => [...(kindGroup()?.querySelectorAll("button") ?? [])];
/** A chip's words without its count. */
const chipName = (b: Element) => (b.textContent ?? "").replace(/\d+$/, "").trim();
const kindChip = (name: string) => kindChips().find((b) => chipName(b) === name);
const pressed = () => kindChips().filter((b) => b.getAttribute("aria-pressed") === "true").map(chipName);
const tagChip = (name: string) => [...host.querySelectorAll('[role="group"][aria-label="Filter by tag"] button')].find((b) => (b.textContent ?? "").startsWith(name));
const kindButton = () => [...host.querySelectorAll<HTMLButtonElement>(".editor .bar button")].find((b) => /Change kind/.test(b.getAttribute("aria-label") ?? ""));
const menuItems = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="Change kind"] [role="menuitem"]')];
/** The toolbar's More button, and a row of the menu it opens (portalled, so looked up in `document`). */
const more = () => host.querySelector<HTMLButtonElement>('.editor .bar [aria-label="More"]');
const moreRow = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More"] [role="menuitem"]')].find((b) => b.querySelector(".t")?.firstChild?.textContent === name);

describe("the kind filter", () => {
  it("is not shown for a library of plain notes", async () => {
    library = PLAIN;
    await mount();
    expect(titles()).toEqual(["Plan", "Idea"]);
    expect(kindGroup()).toBeNull();
    expect(host.querySelector(".list .item .kind")).toBeNull();
    // the tag chips are as they were
    expect(tagChip("#work")).toBeTruthy();
  });

  it("appears once the library holds a clip, offering All, Notes and only the kinds that exist", async () => {
    library = [...PLAIN, CLIP_WORK];
    await mount();
    expect(kindChips().map(chipName)).toEqual(["All", "Notes", "Clips"]);
    expect(kindChips().every((b) => b.hasAttribute("aria-pressed") && b.tabIndex >= 0 && !b.disabled)).toBe(true);
    expect(pressed()).toEqual(["All"]);
    expect(titles()).toEqual(["Plan", "Idea", "Article"]);
  });

  it("narrows the list to one kind, and back", async () => {
    await mount();
    expect(kindChips().map(chipName)).toEqual(["All", "Notes", "Clips", "Recipes"]);
    await click(kindChip("Clips"));
    expect(pressed()).toEqual(["Clips"]);
    expect(titles()).toEqual(["Article", "Essay"]);
    await click(kindChip("Notes"));
    expect(titles()).toEqual(["Plan", "Idea"]);
    await click(kindChip("Recipes"));
    expect(titles()).toEqual(["Weekly report"]);
    await click(kindChip("All"));
    expect(pressed()).toEqual(["All"]);
    expect(titles()).toEqual(["Plan", "Idea", "Article", "Essay", "Weekly report"]);
    // no new reads: the loaded list is filtered here
    expect(apiMocks.list).toHaveBeenCalledTimes(1);
  });

  it("applies together with a #tag", async () => {
    await mount();
    await click(tagChip("#work"));
    expect(titles()).toEqual(["Plan", "Article", "Weekly report"]);
    await click(kindChip("Clips"));
    expect(titles()).toEqual(["Article"]);
    await click(tagChip("#home"));
    expect(titles()).toEqual(["Essay"]);
    await click(kindChip("Recipes"));
    expect(titles()).toEqual([]);
    expect(host.querySelector(".list")?.textContent).toContain("No recipes tagged #home");
    await click([...host.querySelectorAll(".list button")].find((b) => b.textContent === "Show all notes"));
    expect(titles()).toHaveLength(5);
    expect(pressed()).toEqual(["All"]);
  });

  it("applies to a search's answer too", async () => {
    apiMocks.search.mockResolvedValue([{ ...PLAN, snippet: "the plan" }, { ...CLIP_WORK, snippet: "saved from the web" }]);
    sdk.params = { query: "saved", kind: "clip" };
    vi.useFakeTimers();
    try {
      await mount();
      await act(async () => { vi.advanceTimersByTime(200); });
      await tick();
    } finally { vi.useRealTimers(); }
    expect(apiMocks.search).toHaveBeenCalledWith("saved", "clip");
    expect(titles()).toEqual(["Article"]);
  });

  /** A search as the stores answer it: the matches of the kind asked for (every kind when none is), best first, 100 at most. */
  const searchLike = (ranked: Row[]) => async (_query: string, kind?: string) =>
    ranked.filter((n) => !kind || (n.kind ?? "note") === kind).slice(0, 100).map((n) => ({ ...n, snippet: n.text }));
  const search = async () => { await act(async () => { vi.advanceTimersByTime(200); }); await tick(); };

  it("asks the search for the kind, so a clip ranked behind 150 matching plain notes is still found", async () => {
    const plain = Array.from({ length: 150 }, (_, i) => note(`p_${i}`, `Plain ${i}\nsaved`, 9_000 - i));
    library = [...plain, CLIP_WORK];
    apiMocks.search.mockImplementation(searchLike(library));
    sdk.params = { query: "saved", kind: "clip" };
    vi.useFakeTimers();
    try {
      await mount();
      await search();
      expect(apiMocks.search.mock.calls).toEqual([["saved", "clip"]]);
      expect(titles()).toEqual(["Article"]);

      // Another kind is another question: it is asked again, and the earlier kind's answer is not shown for it meanwhile.
      await click(kindChip("Notes"));
      expect(titles()).toEqual([]);
      await search();
      expect(apiMocks.search).toHaveBeenLastCalledWith("saved", "note");
      expect(titles()).toHaveLength(100);

      // Every kind: asked with no kind at all.
      await click(kindChip("All"));
      await search();
      expect(apiMocks.search.mock.calls.at(-1)).toEqual(["saved"]);
      expect(titles()).toHaveLength(100);
    } finally { vi.useRealTimers(); }
  });
});

describe("the `kind` view param", () => {
  it("restores the filter on a deep link, with a tag", async () => {
    sdk.params = { kind: "clip", tag: "home" };
    await mount();
    expect(pressed()).toEqual(["Clips"]);
    expect(titles()).toEqual(["Essay"]);
  });

  it("follows a later view.params command, and anything that is not a kind shows every kind", async () => {
    await mount();
    await act(async () => { sdk.listeners.get("command")?.({ name: "view.params", args: { kind: "recipe" } }); });
    expect(pressed()).toEqual(["Recipes"]);
    expect(titles()).toEqual(["Weekly report"]);
    await act(async () => { sdk.listeners.get("command")?.({ name: "view.params", args: { kind: "all" } }); });
    expect(pressed()).toEqual(["All"]);
    expect(titles()).toHaveLength(5);
  });

  it("offers a kind the library does not hold while it is the filter, so it can be switched off", async () => {
    library = PLAIN;
    sdk.params = { kind: "bookmark" };
    await mount();
    expect(kindChips().map(chipName)).toEqual(["All", "Notes", "Bookmarks"]);
    expect(pressed()).toEqual(["Bookmarks"]);
    expect(titles()).toEqual([]);
    await click(kindChip("All"));
    expect(titles()).toEqual(["Plan", "Idea"]);
    expect(kindGroup()).toBeNull();
  });
});

describe("a row's kind marker", () => {
  it("names the kind of a note that is not plain, and adds nothing to a plain one", async () => {
    await mount();
    const marker = (title: string) => row(title).querySelector(".kind");
    expect(marker("Plan")).toBeNull();
    expect(marker("Idea")).toBeNull();
    expect([marker("Article")?.getAttribute("role"), marker("Article")?.getAttribute("aria-label")]).toEqual(["img", "Clip"]);
    expect(marker("Article")?.querySelector("svg")).toBeTruthy();
    expect(marker("Weekly report")?.getAttribute("aria-label")).toBe("Recipe");
  });
});

describe("the editor's Change kind", () => {
  it("names the kind of an open clip and saves the kind picked from its menu", async () => {
    sdk.params = { noteId: "n_3" };
    await mount();
    const button = must(kindButton());
    expect(button.textContent).toBe("Clip");
    expect([button.getAttribute("aria-haspopup"), button.getAttribute("aria-expanded")]).toEqual(["menu", "false"]);
    await click(button);
    expect(kindButton()?.getAttribute("aria-expanded")).toBe("true");
    expect(menuItems().map((m) => m.textContent)).toEqual(["Note", "Clip", "Bookmark", "Transcript", "Recipe", "Notebook"]);
    expect(menuItems().filter((m) => m.getAttribute("aria-current") === "true").map((m) => m.textContent)).toEqual(["Clip"]);
    await click(menuItems().find((m) => m.textContent === "Bookmark"));
    expect(apiMocks.update).toHaveBeenCalledTimes(1);
    expect(apiMocks.update).toHaveBeenCalledWith("n_3", { kind: "bookmark" }, "local:ws_1");
    expect(menuItems()).toEqual([]);
    expect(kindButton()?.textContent).toBe("Bookmark");
    expect(row("Article").querySelector(".kind")?.getAttribute("aria-label")).toBe("Bookmark");
    expect(kindChips().map(chipName)).toEqual(["All", "Notes", "Clips", "Bookmarks", "Recipes"]);
  });

  it("turns a plain note into a clip, which brings the filter in", async () => {
    library = PLAIN;
    sdk.params = { noteId: "n_2" };
    await mount();
    expect(kindGroup()).toBeNull();
    // A plain note names no kind in the bar: its kind is changed from More.
    expect(kindButton()).toBeUndefined();
    await click(more());
    if (moreRow("More…")) await click(moreRow("More…"));
    await click(moreRow("Change kind…"));
    await click(menuItems().find((m) => m.textContent === "Clip"));
    expect(apiMocks.update).toHaveBeenCalledWith("n_2", { kind: "clip" }, "local:ws_1");
    expect(kindButton()?.textContent).toBe("Clip");
    expect(kindChips().map(chipName)).toEqual(["All", "Notes", "Clips"]);
    expect(row("Idea").querySelector(".kind")?.getAttribute("aria-label")).toBe("Clip");
  });

  it("turning a clip back into a plain note takes the named kind away and leaves the keyboard on More", async () => {
    sdk.params = { noteId: "n_3" };
    await mount();
    await click(kindButton());
    await click(menuItems().find((m) => m.textContent === "Note"));
    expect(apiMocks.update).toHaveBeenCalledWith("n_3", { kind: "note" }, "local:ws_1");
    expect(kindButton()).toBeUndefined();
    expect(document.activeElement).toBe(more());
  });

  it("picking the kind the note already has saves nothing", async () => {
    sdk.params = { noteId: "n_3" };
    await mount();
    await click(kindButton());
    await click(menuItems().find((m) => m.textContent === "Clip"));
    expect(apiMocks.update).not.toHaveBeenCalled();
    expect(menuItems()).toEqual([]);
  });
});
