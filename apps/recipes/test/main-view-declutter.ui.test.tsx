// @vitest-environment happy-dom
// The main view at rest: a header with one primary and one More menu, category filters only for categories that hold a
// recipe, calm cards that open on their own, and routine rows whose words open the history. Everything that moved is
// still reachable: the chat routine from header More, Edit from the row's More, the failed action id under Technical details.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, type Recipe, type RunRecord } from "../src/core";
import type { RoutineRow } from "../src/ui/api";
import { App } from "../src/ui/App";

const data = vi.hoisted(() => ({ recipes: [] as unknown[], routines: [] as unknown[] }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: data.recipes, routines: data.routines, actions: [], installed: new Set(), error: null, routineError: null, refresh: async () => {} }) };
});

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("Missing"); return x; };
const base = must(BUILTIN.find((r) => r.id === "daily-standup"));
const recipeId = base.id;
const own = (o: Partial<Recipe>): Recipe => ({ ...base, id: "own-1", title: "My own recipe", builtin: false, ...o });
const rec = (o: Partial<RunRecord> = {}): RunRecord => ({ id: "run1", recipeId, routineId: "rt_a", at: 1_700_000_000_000, durationMs: 900, via: "schedule", status: "ok", summary: "2/2 steps done", steps: [], ...o });
const row = (id: string, label: string, history: RunRecord[] = [], o: Partial<RoutineRow> = {}): RoutineRow => ({
  id, recipeId, label, inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history, ...o,
} as RoutineRow);

afterEach(() => { vi.restoreAllMocks(); data.recipes = []; data.routines = []; });

async function open(tab: "recipes" | "routines", recipes: Recipe[] = BUILTIN, routines: RoutineRow[] = []) {
  data.recipes = recipes;
  data.routines = routines;
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: { tab } });
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  const oldUi = must(Object.getOwnPropertyDescriptor(mini, "ui"));
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {} } });
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<App />, root));
  return {
    root,
    rerender: () => act(() => render(<App />, root)),
    close: async () => { await act(() => render(null, root)); root.remove(); Object.defineProperty(mini, "ui", oldUi); },
  };
}
const byLabel = (label: string, scope: ParentNode = document) => scope.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const click = async (b: HTMLElement | null | undefined) => { if (!b) throw new Error("Nothing to click"); await act(async () => { b.click(); await new Promise((r) => setTimeout(r, 0)); }); };
const menuItem = (menu: string, text: string) => [...document.querySelectorAll<HTMLButtonElement>(`[role="menu"][aria-label="${menu}"] [role="menuitem"]`)].find((b) => b.textContent?.trim() === text);
const segments = (root: ParentNode) => [...root.querySelectorAll('[role="tablist"][aria-label="Category"] button')].map((b) => b.firstChild?.textContent?.trim());

describe("header", () => {
  it("has the tabs, one primary and More; More opens the chat routine sheet", async () => {
    const v = await open("recipes");
    try {
      const tabs = [...v.root.querySelectorAll('[role="tab"]')].map((t) => t.textContent?.trim()).filter((t) => t?.startsWith("Recipes") || t?.startsWith("Routines"));
      expect(tabs).toHaveLength(2);
      expect([...v.root.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "New")).toHaveLength(1);
      const more = must(byLabel("More", v.root));
      expect(more.getAttribute("aria-haspopup")).toBe("menu");
      await click(more);
      await click(menuItem("More", "Continue a chat on a schedule…"));
      const dialog = [...document.querySelectorAll('[role="dialog"]')].find((d) => d.textContent?.includes("Continue a chat on a schedule"));
      expect(dialog).toBeTruthy();
    } finally { await v.close(); }
  });
});

describe("recipes tab", () => {
  it("offers only the categories that hold a recipe, Yours and Other only when used", async () => {
    const v = await open("recipes");
    try {
      expect(segments(v.root)).toEqual(["All", "Notes", "Browser", "Developer", "Team"]);
      data.recipes = [...BUILTIN, own({ category: "notes" }), own({ id: "own-2", title: "Odd one", category: "other" })];
      await v.rerender();
      expect(segments(v.root)).toEqual(["All", "Notes", "Browser", "Developer", "Team", "Other", "Yours"]);
    } finally { await v.close(); }
  });

  it("keeps the selected category after it empties, and hides a choice with one category", async () => {
    const v = await open("recipes", [...BUILTIN, own({ category: "other" })]);
    try {
      await click([...v.root.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Category"] button')].find((b) => b.firstChild?.textContent?.trim() === "Other"));
      data.recipes = [...BUILTIN];
      await v.rerender();
      expect(segments(v.root)).toContain("Other");
    } finally { await v.close(); }
    const one = await open("recipes", BUILTIN.filter((r) => r.category === "browser"));
    try { expect(one.root.querySelector('[role="tablist"][aria-label="Category"]')).toBeNull(); expect(segments(one.root)).toEqual([]); }
    finally { await one.close(); }
  });

  it("cards hold no buttons and open on Enter", async () => {
    const v = await open("recipes");
    try {
      const cards = [...v.root.querySelectorAll<HTMLElement>(".rc-card")];
      expect(cards.length).toBe(BUILTIN.length);
      expect(cards.some((c) => c.querySelector("button"))).toBe(false);
      expect(v.root.textContent).not.toContain("Sample");
      await act(async () => { must(cards[0]).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      expect(document.querySelector('[role="dialog"][aria-label^="Recipe "]')).toBeTruthy();
    } finally { await v.close(); }
  });
});

describe("search", () => {
  it("with no match offers Clear search, and / puts the cursor in the search", async () => {
    const v = await open("recipes");
    try {
      const input = must(v.root.querySelector<HTMLInputElement>('.rc-bar input'));
      await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true })); });
      expect(document.activeElement).toBe(input);
      await act(async () => { input.value = "zzzz no such recipe"; input.dispatchEvent(new Event("input", { bubbles: true })); });
      expect(v.root.textContent).toContain("No matches");
      const clear = [...v.root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Clear search");
      await click(clear);
      expect(v.root.textContent).not.toContain("No matches");
    } finally { await v.close(); }
  });
});

describe("routines tab", () => {
  const failed = rec({ status: "partial", summary: "Read folder failed", steps: [{ action: "notes.list.v1", label: "List notes", status: "ok", ms: 3 }, { action: "files.read.v1", label: "Read folder", status: "error", error: "Folder not found", ms: 4 }] });

  it("the row's words open its history; Pause and Run now stay in the row; Edit is in More", async () => {
    const v = await open("routines", BUILTIN, [row("rt_a", "Daily build", [rec()]), row("rt_b", "Weekly check", [failed], { createdBy: "agent" })]);
    try {
      const first = must(v.root.querySelector(".rc-row"));
      expect(first.querySelector('[aria-label="Run Daily build on its schedule"]')).toBeTruthy();
      expect(first.querySelector('[aria-label="Run now: Daily build"]')).toBeTruthy();
      expect(byLabel("Edit Daily build", v.root)).toBeNull();
      expect(first.textContent).not.toContain("Done");
      expect(first.textContent).not.toContain("Not run yet");
      expect(v.root.textContent).not.toContain("0 runs");
      const second = must(v.root.querySelectorAll(".rc-row").item(1));
      expect(second.textContent).toContain("Partly done");
      expect(second.textContent).not.toContain("Created by");

      const toggle = must(byLabel("Show history of Weekly check", v.root));
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      await click(toggle);
      expect(v.root.querySelector('[aria-label="History of Weekly check"]')?.textContent).toContain("1 run · Created by the agent");
      expect(byLabel("Hide history of Weekly check", v.root)?.getAttribute("aria-expanded")).toBe("true");
      const fail = must(v.root.querySelector('[aria-label="Why Weekly check did not finish"]'));
      expect(fail.querySelector("details.rc-more")?.textContent).toContain("files.read.v1");

      await click(byLabel("More for Daily build", v.root));
      await click(menuItem("More for Daily build", "Edit"));
      expect(document.querySelector('[role="dialog"][aria-label="Routine"]')).toBeTruthy();
    } finally { await v.close(); }
  });

  it("a chat routine with no saved title says A chat, not its id", async () => {
    const v = await open("routines", BUILTIN, [row("rt_c", "Chat check", [], { kind: "heartbeat", recipeId: "", heartbeat: { conversationId: "conv-123456", prompt: "Any news?" } })]);
    try {
      const line = must(v.root.querySelector(".rc-row .s"));
      expect(line.textContent).toContain("A chat: Any news?");
      expect(line.textContent).not.toContain("conv-123456");
      expect(line.querySelector('[title="conv-123456"]')).toBeTruthy();
    } finally { await v.close(); }
  });

  it("the empty state has one button, Browse recipes", async () => {
    const v = await open("routines", BUILTIN, []);
    try {
      const page = must(v.root.querySelector(".rc-page"));
      const empty = [...page.querySelectorAll("button")].filter((b) => !b.closest('[role="tablist"]') && b.getAttribute("aria-label") !== "More" && b.textContent?.trim() !== "New");
      expect(empty.map((b) => b.textContent?.trim())).toEqual(["Browse recipes"]);
    } finally { await v.close(); }
  });
});

describe("category counts", () => {
  it("shows how many recipes each category chip holds", async () => {
    const v = await open("recipes", [...BUILTIN, own({ category: "notes" })]);
    try {
      const chip = (name: string) => [...v.root.querySelectorAll('[role="tablist"][aria-label="Category"] button')].find((b) => b.firstChild?.textContent?.trim() === name);
      expect(chip("All")?.querySelector(".rc-n")?.textContent?.trim()).toBe(String(BUILTIN.length + 1));
      expect(chip("Yours")?.querySelector(".rc-n")?.textContent?.trim()).toBe("1");
      expect(chip("Notes")?.querySelector(".rc-n")?.textContent?.trim()).toBe(String(BUILTIN.filter((r) => r.category === "notes").length + 1));
    } finally { await v.close(); }
  });
});
