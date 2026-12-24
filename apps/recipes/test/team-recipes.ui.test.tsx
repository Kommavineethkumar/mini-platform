// @vitest-environment happy-dom
// The Shared tab and what a recipe's sheet says of sharing (ui/Team.tsx): nothing of it in a personal workspace; in a team,
// nothing goes before Share is pressed, nothing is added or updated before the person presses it, and nothing here ever runs.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import type { Recipe } from "../src/core";
import { type TeamRecipes, openTeamRecipes, teamKey } from "../src/teamRecipes";
import { api } from "../src/ui/api";
import { App } from "../src/ui/App";
import { collabOf, fakeKv, ownScope, relay, teamScope } from "./teamNet";

const data = vi.hoisted(() => ({ recipes: [] as unknown[], routines: [] as unknown[], paint: () => {} }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  const { useState } = await import("preact/hooks");
  return { ...actual, useData: () => {
    const [, paint] = useState(0);
    data.paint = () => paint((n) => n + 1);
    return { recipes: data.recipes, routines: data.routines, actions: [], installed: new Set(["dev.mini.notes"]), catalogue: "checked", error: null, routineError: null, refresh: async () => { data.paint(); } };
  } };
});

const make = (over: Partial<Recipe> = {}): Recipe => ({
  id: "digest", title: "Digest", description: "Sums up a week of notes", icon: "note", category: "notes", inputs: [{ name: "q", label: "About", type: "text", default: "Plans" }], prompt: "",
  steps: [{ action: "notes.search.v1", label: "Find notes", input: { query: "{{q}}" } }], apps: ["dev.mini.notes"], actions: ["notes.search.v1", "notes.delete.v1"], mode: "ask", createdAt: 5, updatedAt: 5, ...over,
});
const ACTIONS = [{ id: "notes.search.v1", appId: "dev.mini.notes", appName: "Notes", title: "Search notes", sideEffect: "none" }, { id: "notes.delete.v1", appId: "dev.mini.notes", appName: "Notes", title: "Delete a note", sideEffect: "destructive" }];
const SAMS = teamKey("digest", "usr_sam");

let root: HTMLElement;
let net: ReturnType<typeof relay>;
let kv: ReturnType<typeof fakeKv>;
let device: ReturnType<typeof collabOf>;
let sam: TeamRecipes | null;
let calls: [string, unknown][];
let toasts: [string, string?][];
let listeners: Map<string, Set<(v: unknown) => void>>;
let cap: ReturnType<typeof vi.fn>;
const olds: [string, PropertyDescriptor | undefined][] = [];
const define = (name: string, value: unknown) => { olds.push([name, Object.getOwnPropertyDescriptor(mini, name)]); Object.defineProperty(mini, name, { configurable: true, value }); };

beforeEach(() => {
  net = relay(); kv = fakeKv(); sam = null; calls = []; toasts = []; listeners = new Map();
  data.recipes = []; data.routines = [];
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "t", slot: "full-page", params: {} } as never);
  vi.spyOn(mini, "visible", "get").mockReturnValue(true);
  vi.spyOn(mini, "on").mockImplementation(((ev: string, cb: (v: unknown) => void) => { const s = listeners.get(ev) ?? new Set(); s.add(cb); listeners.set(ev, s); return () => { s.delete(cb); }; }) as never);
  cap = vi.fn(async () => ({ actions: ACTIONS }));
  vi.spyOn(mini, "cap").mockImplementation(cap as never);
  const saved = (recipe: Recipe) => {
    calls.push(["save", recipe]);
    const before = (data.recipes as Recipe[]).find((r) => r.id === recipe.id);
    const r = { ...recipe, createdAt: before?.createdAt ?? 100, updatedAt: 101 };
    data.recipes = [...(data.recipes as Recipe[]).filter((x) => x.id !== r.id), r];
    return { r, before };
  };
  vi.spyOn(api, "save").mockImplementation(async (recipe) => saved(recipe).r);
  vi.spyOn(api, "replace").mockImplementation(async (recipe) => { const { r, before } = saved(recipe); return { recipe: r, back: async () => { data.recipes = [...(data.recipes as Recipe[]).filter((x) => x.id !== r.id), before]; } }; });
  vi.spyOn(api, "run").mockImplementation(async (id) => { calls.push(["run", id]); return { id: "run1", recipeId: id, via: "manual", status: "ok", summary: "Done", at: Date.now(), steps: [] } as never; });
  define("kv", kv);
  define("ui", { setTitle() {}, openView() {}, toast: (t: string, a?: string) => toasts.push([t, a]), toastError: (t: string) => toasts.push([`! ${t}`]) });
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  sam?.close();
  for (const [name, old] of olds.splice(0).reverse()) { if (old) Object.defineProperty(mini, name, old); else delete (mini as unknown as Record<string, unknown>)[name]; }
  vi.restoreAllMocks();
});
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const open = async (scope: CollabScope = teamScope("usr_kim", "Kim")) => { device = collabOf(scope, net); define("collab", device.collab); await act(() => render(<App />, root)); await settle(); };
/** Sam's own device, in the same workspace. */
const samShares = async (r = make()) => { sam ??= await openTeamRecipes(collabOf(teamScope("usr_sam", "Sam"), net).collab); await sam?.share(r, { defaults: true }); await settle(); };
const words = (e: Element | null | undefined) => (e?.textContent ?? "").replace(/\s+/g, " ");
const buttons = (scope: ParentNode | null = document) => [...(scope ?? document).querySelectorAll<HTMLElement>("button, [role=menuitem], [role=tab]")];
const button = (text: string, scope?: ParentNode | null) => buttons(scope).find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) as HTMLButtonElement | undefined;
/** The rows of the menu that is open. */
const menu = () => [...document.querySelectorAll("[role=menuitem]")].map((m) => m.textContent?.trim());
const press = async (text: string, scope?: ParentNode | null) => { const b = button(text, scope); if (!b) throw new Error(`No button ${text} in ${buttons(scope).map((x) => x.textContent || x.getAttribute("aria-label")).join(" | ")}`); await act(() => { b.click(); }); await settle(); };
const tab = () => press(buttons(root).find((b) => b.textContent?.startsWith("Shared"))?.textContent?.trim() ?? "Shared");
const card = async (title: string) => { const c = [...root.querySelectorAll<HTMLElement>(".rc-card")].find((x) => x.querySelector(".title")?.textContent === title); if (!c) throw new Error(`No card ${title}`); await act(() => { c.click(); }); await settle(); };
const sheet = () => document.querySelector<HTMLElement>(".mini-sheet");
const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
const primary = (e: ParentNode | null) => [...(e?.querySelectorAll(".btn.primary") ?? [])].map((b) => b.textContent);
const live = () => [...net.entries].filter(([, e]) => !e.tomb).map(([id]) => id);

it("in a personal workspace nothing is new, and no room is opened", async () => {
  data.recipes = [make()];
  await open(ownScope());
  expect(buttons(root).some((b) => b.textContent?.startsWith("Shared"))).toBe(false);
  await card("Digest");
  await press("More for this recipe");
  expect(menu()).toEqual(["Edit", "Keep in Notes", "Copy steps"]);
  await press("More for this recipe");
  expect(words(sheet())).not.toMatch(/shared|team/i);
  expect(net.members.size).toBe(0);
});

it("shares only after Share is pressed, with what goes on screen first and the name left out", async () => {
  data.recipes = [make({ mode: "full" })];
  await open();
  await card("Digest");
  await press("More for this recipe");
  await press("Share with Garden…");
  expect(words(dialog())).toContain("Everyone in Garden can see it with your name and add a copy. Your routines, past runs and what you typed are not shared.");
  expect(words(dialog())).toContain("AboutPlans");
  expect(words(dialog())).toContain("Search notesOnly reads.");
  expect(net.log).toEqual([]);
  await press("Share recipe", dialog());
  expect(live()).toEqual(["recipe~digest~usr_kim"]);
  expect(JSON.stringify(net.log)).not.toContain("Plans");
  expect(words(sheet())).toContain("Shared with Garden.");
  await press("Run", sheet());
  expect(calls).toEqual([["run", "digest"]]);
  expect(live()).toEqual(["recipe~digest~usr_kim"]);
});

it("offers the changes when the recipe changes, and stopping takes everything of it back", async () => {
  data.recipes = [make()];
  await open();
  await card("Digest");
  await press("More for this recipe");
  await press("Share with Garden…");
  await press("Share recipe", dialog());
  data.recipes = [make({ description: "Now with more" })];
  await act(() => { data.paint(); });
  await settle();
  expect(words(sheet())).toContain("Shared with Garden, without your latest changes.");
  await press("Share the changes…");
  await press("Share the changes", dialog());
  expect(JSON.stringify(net.entries.get("recipe~digest~usr_kim")?.value)).toContain("Now with more");
  await press("More for this recipe");
  await press("Stop sharing…");
  expect(words(dialog())).toContain("Copies people already added stay theirs");
  await press("Stop sharing", dialog());
  expect(live()).toEqual([]);
  expect(words(sheet())).not.toContain("Garden");
});

it("a teammate’s recipe is looked over, and one press adds a copy; nothing runs and no name goes", async () => {
  await samShares(make({ mode: "full" }));
  await open();
  await tab();
  expect(words(root.querySelector(".rc-card"))).toContain("DigestSums up a week of notesShared by Sam");
  await card("Digest");
  expect(words(sheet())).toContain("Shared by Sam just now");
  expect(words(sheet())).toContain("Nothing is kept or run until you add it.");
  expect(words(sheet())).toContain("The shared recipe asked for Full mode.");
  expect(primary(sheet())).toEqual(["Add to my recipes"]);
  await press("Add to my recipes");
  expect(calls.map((c) => c[0])).toEqual(["save"]);
  const mine = (data.recipes as Recipe[])[0] as Recipe;
  expect(mine).toMatchObject({ title: "Digest", mode: "ask" });
  expect(mine.id).not.toBe("digest~usr_sam");
  expect(words(sheet())).toContain("Added from Sam’s shared recipe.");
  await press("Run", sheet());
  expect(live()).toEqual([`recipe~${SAMS}`]);
  await press("See what is shared");
  expect(words(sheet())).toContain("You have this in your recipes.");
  expect(primary(sheet())).toEqual(["Open my copy"]);
});

it("a newer version waits for the person, says what changes, and can be undone", async () => {
  await samShares();
  await open();
  await tab();
  await card("Digest");
  await press("Add to my recipes");
  const before = (data.recipes as Recipe[])[0] as Recipe;
  data.routines = [{ id: "r1", recipeId: before.id, label: "Weekly", enabled: true, history: [], schedule: { kind: "every", minutes: 60 } }];
  await samShares(make({ steps: [{ action: "notes.delete.v1", label: "Tidy", input: { noteId: "n1" } }] }));
  expect((data.recipes as Recipe[])[0]).toEqual(before);
  expect(words(sheet())).toContain("Sam shared a newer version of this.");
  await press("See what changed");
  expect(words(sheet())).toContain("Step “Tidy” is new");
  expect(words(sheet())).toContain("Step “Find notes” is gone");
  expect(words(sheet())).toContain("A routine runs your copy");
  expect(words(sheet())).toContain("Delete a noteDeletes or replaces something.");
  expect(primary(sheet())).toEqual(["Update my copy"]);
  await press("Update my copy");
  expect((data.recipes as Recipe[])).toHaveLength(1);
  expect((data.recipes as Recipe[])[0]).toMatchObject({ id: before.id, steps: [{ label: "Tidy" }] });
  expect(toasts.at(-1)).toEqual(["Updated “Digest”", "Undo"]);
  expect(words(sheet())).toContain("Added from Sam’s shared recipe.");
  await act(() => { for (const cb of [...(listeners.get("command") ?? [])]) cb({ name: "toast.action", args: { action: "Undo" } }); });
  await settle();
  expect((data.recipes as Recipe[])[0]).toEqual(before);
  expect(words(sheet())).toContain("Sam shared a newer version of this.");
});

it("what is read is what is added: a version that arrives meanwhile is offered, and one taken back can’t be added", async () => {
  await samShares();
  await open();
  await tab();
  await card("Digest");
  await samShares(make({ description: "Something else" }));
  expect(words(sheet())).toContain("Sums up a week of notes");
  expect(words(sheet())).toContain("Sam shared a newer version while you were looking.");
  await press("Show it");
  expect(words(sheet())).toContain("Something else");
  await act(async () => { await sam?.stop(SAMS); });
  await settle();
  expect(words(sheet())).toContain("Sam stopped sharing this.");
  expect(button("Add to my recipes")?.disabled).toBe(true);
  expect(calls).toEqual([]);
});

it("a viewer can look and add a copy, and is offered nothing that would share", async () => {
  data.recipes = [make({ id: "own", title: "Own" })];
  await samShares();
  await open(teamScope("usr_lee", "Lee", "viewer"));
  await card("Own");
  await press("More for this recipe");
  expect(menu()).toEqual(["Edit", "Keep in Notes", "Copy steps"]);
  await press("More for this recipe");
  await press("Close", sheet());
  await tab();
  await card("Digest");
  await press("Add to my recipes");
  await press("Run", sheet());
  expect(live()).toEqual([`recipe~${SAMS}`]);
});

it("offline, a share waits and says so", async () => {
  data.recipes = [make()];
  await open();
  net.offline("usr_kim", true);
  await settle();
  await card("Digest");
  await press("More for this recipe");
  await press("Share with Garden…");
  await press("Share recipe", dialog());
  expect(live()).toEqual([]);
  expect(toasts.at(-1)?.[0]).toBe("“Digest” will be shared with Garden once you are back online");
  expect(words(sheet())).toContain("Shared with Garden once you are back online.");
  await press("Close", sheet());
  await tab();
  expect(words(root)).toContain("You are offline, so the latest changes may be missing.");
  expect(words(root.querySelector(".rc-card"))).toContain("Waiting for a connection");
});

it("shows an empty library, a search only when there is much to search, and a way to try again", async () => {
  await open();
  await tab();
  expect(words(root)).toContain("Nothing shared yet");
  expect(button("Show my recipes")).toBeDefined();
  for (let i = 0; i < 9; i++) await samShares(make({ id: `r${i}`, title: `Recipe ${i}` }));
  const field = root.querySelector('input[placeholder="Search shared recipes"]') as HTMLInputElement;
  await act(() => { field.value = "recipe 7"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect([...root.querySelectorAll(".rc-card .title")].map((t) => t.textContent)).toEqual(["Recipe 7"]);
  await card("Recipe 7");
  expect(sheet()).not.toBeNull();
  await act(() => { for (const m of net.members) if (m.user === "usr_kim") m.deliver({ k: "status", status: "access-removed" }); });
  await settle();
  expect(sheet()).toBeNull();
  expect(words(root)).toContain("Couldn’t open what Garden shares.");
  await press("Try again");
  expect(root.querySelectorAll(".rc-card")).toHaveLength(1);
  await press("Clear search");
  expect(root.querySelectorAll(".rc-card")).toHaveLength(9);
});

it("a failed share keeps the dialog and says why; the room closes with the view and the workspace", async () => {
  data.recipes = [make()];
  await open();
  net.refuse = true;
  await card("Digest");
  await press("More for this recipe");
  await press("Share with Garden…");
  await press("Share recipe", dialog());
  expect(words(dialog()?.querySelector('[role="alert"]'))).toContain("could not be changed");
  net.refuse = false;
  await act(() => { device.setScope(ownScope()); });
  await settle();
  expect(net.members.size).toBe(0);
  expect(buttons(root).some((b) => b.textContent?.startsWith("Shared"))).toBe(false);
});

it("opening Recipes writes nothing, and what is shared is only what the dialog showed", async () => {
  data.recipes = [make({
    title: "Weekly digest", mode: "read", prompt: "Sum it up in five lines", category: "notes",
    inputs: [{ name: "q", label: "About", type: "text", default: "Quarterly plans", placeholder: "A topic" }, { name: "tone", label: "Tone", type: "choice", options: ["Short", "Long"] }],
    steps: [{ action: "notes.search.v1", label: "Find notes", input: { query: "{{q}}", folder: "Work log", token: "sk-live-abcdefghijklmnop" } }],
  })];
  data.routines = [{ id: "r1", recipeId: "digest", label: "Every private Monday", enabled: true, history: [{ id: "h", recipeId: "digest", at: 1, status: "ok", text: "A private answer", steps: [] }], schedule: { kind: "every", minutes: 60 } }];
  await open();
  await tab();
  await press("Show my recipes");
  expect(net.log).toEqual([]);
  await card("Weekly digest");
  await press("More for this recipe");
  await press("Share with Garden…");
  const showed = words(dialog());
  await press("Share recipe", dialog());
  expect(net.log).toHaveLength(1);
  const texts: string[] = [];
  const walk = (v: unknown): void => { if (typeof v === "string") texts.push(v); else if (v && typeof v === "object") Object.values(v).forEach(walk); };
  walk((net.log[0] as { value: unknown }).value);
  // Not words anyone wrote: which kind of entry and file it is, and names only Mini uses for what the dialog says in its own.
  const code = new Set(["recipe", "mini.recipe", "note", "notes", "read", "text", "choice", "q", "tone", "dev.mini.notes", "notes.search.v1", "notes.delete.v1"]);
  expect(texts.filter((t) => t && !code.has(t) && !showed.includes(t))).toEqual(["Kim"]);
  expect(showed).toContain("with your name");
  expect(JSON.stringify(net.log)).not.toMatch(/Quarterly|sk-live|private/);
});

it("what is on screen of one team never carries over to another", async () => {
  data.recipes = [make({ id: "own", title: "Own" })];
  await samShares();
  await open();
  await tab();
  await card("Digest");
  const other: CollabScope = { ...teamScope("usr_kim", "Kim"), key: "w:acc_1/org_1/ws_2", workspaceId: "ws_2", label: { workspace: "Orchard" } };
  await act(() => { device.setScope(other); });
  await settle();
  expect(sheet()).toBeNull();
  await press("Recipes", root);
  await card("Own");
  await press("More for this recipe");
  await press("Share with Orchard…");
  expect(words(dialog())).toContain("with Orchard");
  const sent = net.log.length;
  await act(() => { device.setScope(teamScope("usr_kim", "Kim")); });
  await settle();
  expect(dialog()).toBeNull();
  expect(net.log).toHaveLength(sent);
});

it("a recipe that changes while the dialog is open is shown again before it can be shared", async () => {
  data.recipes = [make()];
  await open();
  await card("Digest");
  await press("More for this recipe");
  await press("Share with Garden…");
  expect(words(dialog())).toContain("Only reads");
  let answer = (_: unknown) => {};
  cap.mockImplementation(() => new Promise((r) => { answer = r; }));
  data.recipes = [make({ steps: [{ action: "notes.delete.v1", label: "Tidy", input: { noteId: "n1" } }] })];
  await act(() => { data.paint(); });
  await settle();
  expect(button("Share recipe", dialog())?.disabled).toBe(true);
  await act(async () => { answer({ actions: ACTIONS }); });
  await settle();
  expect(words(dialog())).toContain("Deletes or replaces something");
  expect(button("Share recipe", dialog())?.disabled).toBe(false);
});

it("while a recipe runs for a list, nothing on sharing leads away from it", async () => {
  data.recipes = [make()];
  await open();
  await card("Digest");
  await press("More for this recipe");
  await press("Share with Garden…");
  await press("Share recipe", dialog());
  expect(button("See what is shared", sheet())).toBeDefined();
  await press("Run for a list…", sheet());
  expect(button("See what is shared", sheet())).toBeUndefined();
  expect(button("More for this recipe", sheet())).toBeUndefined();
});

// ---------------------------------------------------------------- the shared recipe on screen, as Mini knows it

/** What Mini hears, in order, and a way to say what it answers and to open a teammate's link. */
const shell = () => {
  const said: (string | null)[] = [], openers = new Set<(key: string) => unknown>(), hears = new Set<(i: unknown) => void>();
  let info = { available: false, comments: 0, unread: 0, resolved: false };
  const discuss = vi.fn();
  define("shared", {
    show: (i: { key: string; title: string } | null) => { const now = i && `${i.key} ${i.title}`; if (said.at(-1) !== now) said.push(now); },
    onOpen: (fn: (key: string) => unknown) => { openers.add(fn); return () => openers.delete(fn); },
    info: () => info, onInfo: (cb: (i: unknown) => void) => { hears.add(cb); cb(info); return () => hears.delete(cb); }, discuss,
  });
  return {
    said, discuss,
    answer: async (comments: number) => { info = { ...info, available: true, comments }; await act(() => { for (const h of hears) h(info); }); },
    link: async (key: string) => { await act(() => { for (const o of openers) o(key); }); await settle(); },
  };
};

it("names a recipe to Mini only while it is shared, by the title the team sees", async () => {
  const m = shell();
  data.recipes = [make()];
  await open();
  await card("Digest");
  expect(m.said).toEqual([null]);
  await press("More for this recipe");
  await press("Share with Garden…");
  await press("Share recipe", dialog());
  expect(m.said).toEqual([null, "digest~usr_kim Digest"]);
  data.recipes = [make({ title: "Digest of my private plans" })];
  await act(() => { data.paint(); });
  await settle();
  await press("More for this recipe");
  await press("Stop sharing…");
  await press("Stop sharing", dialog());
  expect(m.said).toEqual([null, "digest~usr_kim Digest", null]);
});

it("names a teammate’s recipe, never the copy of it, and offers its discussion", async () => {
  const m = shell();
  await samShares();
  await open();
  await tab();
  await card("Digest");
  expect(m.said.at(-1)).toBe(`${SAMS} Digest`);
  expect(button("Discuss", sheet())).toBeUndefined();
  await m.answer(2);
  await press("Discuss, 2 messages", sheet());
  expect(m.discuss).toHaveBeenCalledOnce();
  await press("Add to my recipes");
  expect(words(sheet())).toContain("Added from Sam’s shared recipe.");
  expect(m.said.at(-1)).toBeNull();
  await press("See what is shared");
  expect(m.said.at(-1)).toBe(`${SAMS} Digest`);
  await act(async () => { await sam?.stop(SAMS); });
  await settle();
  expect(m.said.at(-1)).toBeNull();
});

it("one that still waits for a connection is not named", async () => {
  const m = shell();
  data.recipes = [make()];
  await open();
  net.offline("usr_kim", true);
  await card("Digest");
  await press("More for this recipe");
  await press("Share with Garden…");
  await press("Share recipe", dialog());
  expect(m.said).toEqual([null]);
});

it("a teammate’s link opens the recipe, also one that comes first, and says so when it is gone", async () => {
  const m = shell();
  await samShares();
  data.recipes = null as never; // not loaded yet
  await open();
  await m.link(SAMS);
  expect(sheet()).toBeNull();
  expect(root.querySelector('[aria-label="Loading shared recipes"]')).not.toBeNull();
  data.recipes = [];
  await act(() => { data.paint(); });
  await settle();
  expect(words(sheet())).toContain("Shared by Sam");
  await press("Close", sheet());
  await m.link("gone~usr_sam");
  expect(sheet()).toBeNull();
  expect(toasts.at(-1)?.[0]).toBe("! That recipe is not shared any more.");
});

it("a teammate’s link leaves unsaved work where it is, and says where to go from a personal workspace", async () => {
  const m = shell();
  const openView = vi.fn();
  (mini.ui as unknown as { openView: unknown }).openView = openView;
  await samShares();
  await open();
  await press("New", root);
  const title = document.querySelector<HTMLInputElement>(".mini-sheet input") as HTMLInputElement;
  await act(() => { title.value = "Half a recipe"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  await m.link(SAMS);
  expect(openView).toHaveBeenCalledWith({ view: "main", params: { sharedItem: SAMS }, newInstance: true });
  expect(document.querySelector<HTMLInputElement>(".mini-sheet input")?.value).toBe("Half a recipe");
  await act(() => render(null, root));
  await open(ownScope());
  await m.link(SAMS);
  expect(toasts.at(-1)?.[0]).toBe("! That recipe is shared with a team. Switch to that workspace, then open it again.");
});
