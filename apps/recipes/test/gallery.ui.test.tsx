// @vitest-environment happy-dom
// The gallery by chore: headings instead of filters, three to start with until the person knows their way, one Tab stop over all
// of it, a search in plain words, and the Routines tab that offers something to schedule and says how each routine is doing.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { type Recipe, type RunRecord, KEY } from "../src/core";
import type { RoutineRow } from "../src/ui/api";
import { App } from "../src/ui/App";
import { START_KEY, forgetOpened } from "../src/ui/Gallery";

const NOTES = "dev.mini.notes", BROWSER = "dev.mini.browser", AGENT = "dev.mini.agent";
const data = vi.hoisted(() => ({ recipes: [] as unknown[], routines: [] as unknown[], actions: [] as { appId: string }[] }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: data.recipes, routines: data.routines, actions: data.actions, installed: new Set(data.actions.map((a) => a.appId)), catalogue: "checked", error: null, routineError: null, refresh: async () => {} }) };
});

const need = <T,>(x: T | null | undefined, what = "element"): T => { if (x == null) throw new Error(`no ${what}`); return x; };
const make = (id: string, title: string, o: Partial<Recipe> = {}): Recipe => ({ id, title, description: `${title} does it. And more.`, icon: "wand", category: "notes", inputs: [], prompt: "", steps: [{ action: "notes.create.v1", label: "Write" }], apps: [NOTES], actions: ["notes.create.v1"], mode: "ask", builtin: true, ...o });
const RECIPES = [
  make("tidy-folder", "Tidy a folder", { suggested: { kind: "days", days: [5], at: "17:00" } }),
  make("daily-log", "Daily log"),
  make("open-todos", "Open to-dos"),
  make("old-notes", "Old notes"),
  make("weekly-wrap-up", "Weekly wrap-up"),
  make("pages-i-read", "Pages I read", { apps: [BROWSER, NOTES], category: "browser" }),
  make("review-file", "Review a file", { prompt: "Review it", category: "developer" }),
  make("my-own", "My own thing", { builtin: false }),
];
const ACTIONS = [{ id: "notes.create.v1", appId: NOTES, title: "Create note", sideEffect: "local" }, { id: "notes.delete.v1", appId: NOTES, title: "Delete note", sideEffect: "destructive" }, { id: "agent.x.v1", appId: AGENT, title: "Ask", sideEffect: "local" }];
const run = (o: Partial<RunRecord> = {}): RunRecord => ({ id: "run-1", recipeId: "tidy-folder", routineId: "rt_a", at: Date.now() - 5 * 60_000, durationMs: 900, via: "schedule", status: "ok", summary: "1/1 steps done", steps: [{ action: "notes.create.v1", label: "Write", status: "ok", ms: 3 }], ...o });
const row = (o: Partial<RoutineRow> = {}): RoutineRow => ({ id: "rt_a", recipeId: "tidy-folder", label: "Tidy a folder", inputs: {}, schedule: { kind: "days", days: [5], at: "17:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [], ...o });

let root: HTMLElement, kv: Map<string, unknown>, oldUi: PropertyDescriptor;
beforeEach(() => {
  forgetOpened(); kv = new Map(); data.recipes = RECIPES; data.routines = []; data.actions = ACTIONS;
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => kv.get(k) ?? null) as never);
  vi.spyOn(mini.kv, "set").mockImplementation((async (k: string, v: unknown) => { kv.set(k, v); }) as never);
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  vi.spyOn(mini, "cap").mockResolvedValue({ actions: ACTIONS } as never);
  oldUi = need(Object.getOwnPropertyDescriptor(mini, "ui"));
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {}, toastError() {} } });
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); Object.defineProperty(mini, "ui", oldUi); vi.restoreAllMocks(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
async function open(tab: "recipes" | "routines" = "recipes") {
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: { tab } });
  await act(() => render(<App />, root));
  await settle();
}
const again = async () => { await act(() => render(null, root)); await open(); };
const heads = () => [...root.querySelectorAll("h2")].map((h) => h.textContent);
const under = (head: string) => [...need([...root.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === head), head).querySelectorAll(".title")].map((t) => t.textContent);
const card = (title: string) => need([...root.querySelectorAll<HTMLElement>(".rc-card")].find((c) => c.querySelector(".title")?.textContent === title), title);
const button = (name: string) => need([...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name), name);
const press = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await settle(); };
const search = async (text: string) => { const f = need(root.querySelector<HTMLInputElement>(".rc-bar input")); await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); }); };

describe("the recipes, by chore", () => {
  it("shows what a search finds, and another tab, from the top when the page was scrolled down", async () => {
    await open();
    const page = need(root.querySelector<HTMLElement>(".rc-scroll"));
    page.scrollTop = 900;
    await search("folder");
    expect(page.scrollTop).toBe(0);
    page.scrollTop = 300;
    await press(need([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith("Routines"))));
    expect(page.scrollTop).toBe(0);
    // Nothing else moves the page.
    page.scrollTop = 200;
    await settle();
    expect(page.scrollTop).toBe(200);
  });

  it("shows three to start with, then a heading for each chore, every recipe once, and no filters", async () => {
    await open();
    expect(heads()[0]).toBe("Start here");
    expect(heads()[1]).toBe("Yours");
    expect(under("Start here")).toHaveLength(3);
    // The ones that work without the Agent, and never one's own or one that lacks its app.
    for (const t of under("Start here")) expect(["Tidy a folder", "Daily log", "Open to-dos", "Old notes", "Weekly wrap-up"]).toContain(t);
    await press(button("1 needs Browser"));
    expect([...root.querySelectorAll(".title")].map((t) => t.textContent).sort()).toEqual(RECIPES.map((r) => r.title).sort());
    expect(root.querySelector('[aria-label="Category"]')).toBeNull();
  });

  it("says in words what a card needs, and leaves steps and modes to the sheet", async () => {
    data.recipes = [...RECIPES, make("weekly-reading-digest", "Weekly reading digest", { category: "browser" }), make("everything", "Everything", { mode: "full", builtin: false })];
    await open();
    expect(card("Review a file").textContent).toContain("Uses the Agent");
    expect(card("Daily log").textContent).not.toContain("Agent");
    // One whose app is not here is a press away, and says which app.
    expect(under("Reading and web")).toEqual([]);
    await press(button("1 needs Browser"));
    expect(card("Pages I read").textContent).toContain("Needs Browser");
    expect(under("Reading and web").at(-1)).toBe("Pages I read");
    expect(card("Review a file").querySelector(".rc-tile.agent")).toBeNull();
    expect(root.textContent).not.toMatch(/\d steps?\b|Full mode|Run every step/);
    expect(card("Daily log").querySelector(".desc")?.textContent).toBe("Daily log does it.");
    expect(card("Daily log").getAttribute("aria-label")).toBe("Daily log. Daily log does it. And more.");
  });

  it("says when a recipe runs by itself", async () => {
    data.routines = [row({ host: { nextAt: Date.now() + 86_400_000, runs: 0, id: "rt_a", describe: "", enabled: true } })];
    await open();
    expect(card("Tidy a folder").textContent).toMatch(/Runs by itself, next tomorrow \d\d:\d\d/);
    expect(under("Start here")).not.toContain("Tidy a folder");
  });

  it("Hide puts Start here away for good, and its recipes back with their chores", async () => {
    await open();
    await press(button("Hide Start here"));
    expect(heads()).not.toContain("Start here");
    expect(root.querySelectorAll(".rc-card")).toHaveLength(RECIPES.length - 1); // and one that needs Browser, folded
    expect(under("Keep things tidy")).toEqual(["Tidy a folder", "Old notes"]);
    expect(kv.get(START_KEY)).toEqual({ hidden: true });
    await again();
    expect(heads()).not.toContain("Start here");
  });

  it("goes by itself once three recipes were run, and does not come back when old runs are forgotten", async () => {
    kv.set(KEY.recent, [{ recipeId: "a", status: "ok" }, { recipeId: "b", status: "ok" }]);
    await open();
    expect(heads()).toContain("Start here");
    kv.set(KEY.recent, [{ recipeId: "a", status: "ok" }, { recipeId: "b", status: "ok" }, { recipeId: "c", status: "ok" }]);
    await again();
    expect(heads()).not.toContain("Start here");
    kv.delete(KEY.recent);
    await again();
    expect(heads()).not.toContain("Start here");
  });

  it("offers nothing to start with while it is not known what is installed", async () => {
    data.actions = [];
    await open();
    expect(heads()).not.toContain("Start here");
  });

  it("keeps a long list of one's own short until asked", async () => {
    data.recipes = [...RECIPES.slice(0, 7), ...Array.from({ length: 12 }, (_, i) => make(`own-${i}`, `Own ${i}`, { builtin: false }))];
    await open();
    expect(under("Yours")).toHaveLength(6);
    await press(button("Show all 12 in Yours"));
    expect(under("Yours")).toHaveLength(12);
  });

  it("shows the first few of a long chore; Show all goes on in the next card, is kept while the view is open, and is put away again", async () => {
    data.recipes = Array.from({ length: 9 }, (_, i) => make(`tidy-${i}`, `Tidy ${i}`, { category: "other" }));
    kv.set(START_KEY, { hidden: true });
    await open();
    expect(under("Keep things tidy")).toHaveLength(4);
    const all = button("Show all 9 in Keep things tidy");
    expect([all.getAttribute("aria-expanded"), all.textContent]).toEqual(["false", "Show all 9"]);
    await press(all);
    expect(under("Keep things tidy")).toHaveLength(9);
    expect(document.activeElement).toBe(card("Tidy 4"));
    await again();
    expect(under("Keep things tidy")).toHaveLength(9);
    await press(button("Show fewer in Keep things tidy"));
    expect(under("Keep things tidy")).toHaveLength(4);
    expect(document.activeElement?.textContent).toBe("Show all 9");
  });

  it("has what the person runs most near the top, under their own, in place of Start here, and each recipe still once", async () => {
    kv.set(KEY.recent, [{ recipeId: "old-notes", status: "ok" }, { recipeId: "daily-log", status: "ok" }, { recipeId: "daily-log", status: "ok" }]);
    await open();
    expect(heads().slice(0, 3)).toEqual(["Yours", "You run these most", "Keep things tidy"]);
    expect(under("You run these most")).toEqual(["Daily log"]);
    expect([...root.querySelectorAll(".title")].filter((t) => t.textContent === "Daily log")).toHaveLength(1);
  });

  it("Groups goes to a group from a menu, and is there only with many recipes and no search", async () => {
    await open();
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Groups")).toBe(false);
    data.recipes = [...RECIPES, ...Array.from({ length: 9 }, (_, i) => make(`tidy-${i}`, `Tidy ${i}`, { category: "other" }))];
    await again();
    await press(button("Groups"));
    const rows = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(rows.map((r) => r.textContent)).toContain("Reading and web, 1");
    await press(need(rows.find((r) => r.textContent?.startsWith("Reading and web")), "row"));
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    expect(document.activeElement?.textContent).toBe("1 needs Browser");
    await search("tidy");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Groups")).toBe(false);
  });

  it("is one Tab stop: the arrow keys go through all groups, and Enter opens", async () => {
    await open();
    const cards = [...root.querySelectorAll<HTMLElement>(".rc-card")], first = root.querySelector<HTMLElement>(".sw-open");
    expect([...root.querySelectorAll<HTMLElement>(".rc-gal [data-grid-focus]")].filter((c) => c.tabIndex === 0)).toHaveLength(1);
    // Every section starts a line of its own, two cards wide.
    let y = 0;
    if (first) vi.spyOn(first, "getBoundingClientRect").mockReturnValue({ left: 0, top: -70, width: 280, height: 60, right: 280, bottom: -10, x: 0, y: -70, toJSON() {} } as DOMRect);
    for (const s of root.querySelectorAll("section")) {
      const own = [...s.querySelectorAll<HTMLElement>(".rc-card")];
      own.forEach((c, i) => { const left = (i % 2) * 300, top = y + Math.floor(i / 2) * 70; vi.spyOn(c, "getBoundingClientRect").mockReturnValue({ left, top, width: 280, height: 60, right: left + 280, bottom: top + 60, x: left, y: top, toJSON() {} } as DOMRect); });
      const foot = y + Math.ceil(own.length / 2) * 70;
      for (const b of s.querySelectorAll<HTMLElement>(".rc-foldb")) vi.spyOn(b, "getBoundingClientRect").mockReturnValue({ left: 0, top: foot, width: 80, height: 28, right: 80, bottom: foot + 28, x: 0, y: foot, toJSON() {} } as DOMRect);
      y = foot + 40;
    }
    expect(first?.tabIndex).toBe(0); // "Set up my week" stands before them
    const key = (k: string) => act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    first?.focus();
    await key("ArrowDown");
    expect(document.activeElement).toBe(cards[0]);
    await key("ArrowDown"); // the third one to start with
    await key("ArrowDown"); // the first of the next group
    expect(document.activeElement).toBe(cards[3]);
    expect(cards.filter((c) => c.tabIndex === 0)).toEqual([cards[3]]);
    await key("Enter");
    expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe(`Recipe ${cards[3]?.querySelector(".title")?.textContent}`);
  });
});

describe("search", () => {
  it("shows one list without headings, finds other words and the old filters, and says how many", async () => {
    await open();
    await search("clean up");
    expect(heads()).toEqual([]);
    expect(root.querySelector(".rc-card .title")?.textContent).toBe("Tidy a folder");
    await search("browser");
    expect([...root.querySelectorAll(".rc-card .title")].map((t) => t.textContent)).toEqual(["Pages I read"]);
    await act(async () => { root.querySelector(".rc-bar input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(document.querySelector('[role="dialog"][aria-label="Recipe Pages I read"]')).toBeTruthy();
  });
});

describe("a search that finds nothing", () => {
  it("shows what comes close, and a new recipe that starts with the words", async () => {
    await open();
    await search("weekly wrap-up for the garden");
    expect(heads()).toEqual(["No matches, but these come close"]);
    expect([...root.querySelectorAll(".rc-card .title")][0]?.textContent).toBe("Weekly wrap-up");
    await press(button("New recipe"));
    expect([...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input')].map((i) => i.value)).toContain("Weekly wrap-up for the garden");
  });

  it("with nothing close, says so with the same ways on, and still searches what is folded away", async () => {
    await open();
    await search("zebra");
    expect(root.querySelector(".rc-card")).toBeNull();
    expect(root.textContent).toContain("No recipe mentions “zebra”.");
    button("New recipe");
    await search("pages i read");
    expect([...root.querySelectorAll(".rc-card .title")].map((t) => t.textContent)).toEqual(["Pages I read"]);
  });
});

describe("routines", () => {
  it("with none, offers what suits a schedule and opens its routine with the days and time filled in", async () => {
    await open("routines");
    const offer = need(root.querySelector<HTMLElement>(".pk-row"));
    expect(offer.textContent).toBe("Tidy a folderEvery Friday at 17:00");
    expect(root.querySelectorAll(".pk-row")).toHaveLength(1);
    await press(offer);
    const sheet = need(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Routine"]'));
    expect([...sheet.querySelectorAll("input")].map((i) => i.value)).toEqual(expect.arrayContaining(["Tidy a folder", "17:00"]));
    expect([...sheet.querySelectorAll('.rc-day[aria-pressed="true"]')].map((b) => b.getAttribute("aria-label"))).toEqual(["Friday"]);
  });

  it("says what a routine does next and how the last run went, and More leads to Undo this run", async () => {
    const undo = { action: "notes.delete.v1", input: { id: "n1" }, title: "Move the note to Trash" };
    data.routines = [row({ host: { nextAt: Date.now() + 86_400_000, runs: 1, id: "rt_a", describe: "Fri 17:00", enabled: true }, history: [run({ steps: [{ action: "notes.create.v1", label: "Write", status: "ok", ms: 3, undo } as never] })] })];
    await open("routines");
    const line = need(root.querySelector("#routine-rt_a-when")).textContent;
    expect(line).toMatch(/^Every Friday at 17:00Next run tomorrow \d\d:\d\dLast run 5 min ago, worked$/);
    await press(button("More for Tidy a folder"));
    await press(button("Undo last run…"));
    expect(root.querySelector(".rdid")?.textContent).toContain("What this run did");
  });

  it("leaves it to the mark to say that the last run failed", async () => {
    data.routines = [row({ history: [run({ status: "error", error: "No folder", steps: [] })] })];
    await open("routines");
    expect(need(root.querySelector("#routine-rt_a-when")).textContent).toMatch(/Last run 5 min ago$/);
    expect(need(root.querySelector(".rc-row")).textContent).toContain("Failed");
    await press(button("More for Tidy a folder"));
    expect([...document.querySelectorAll('[role="menuitem"]')].some((m) => m.textContent?.includes("last run"))).toBe(false);
  });
});
