// @vitest-environment happy-dom
// Start by goal from the command bar and from the choice shown after "Skip for now".
import { GOALS_IN_SIGHT, START_GOALS, goalApps } from "@mini/types";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { noteBundledApps, resetBundledAppsForTest } from "../state/bundledApps";
import { emptyLayout } from "../state/layout";
import { api } from "../api/client";
import { apps, contexts, firstRunChoice, layout, paletteOpen, skipOnboarding, toasts } from "../state/store";
import { must } from "../testSupport";
import { FirstRunChoice } from "./FirstRunChoice";
import { GOALS_GROUP_KEY, startGoalFor, startIdeaFor, withGoals } from "./goalCommands";
import { Palette } from "./Palette";

const { install, list, catalog } = vi.hoisted(() => ({ install: vi.fn(), list: { ids: [] as string[] }, catalog: vi.fn() }));
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { id, name, version: "1.0.0", category: "x", capabilities: [], actions: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"], default: "pane" }] } }) as never;
const entry = (id: string, name: string) => ({ packageId: id, version: "1.0.0", name, source: "local" }) as never;
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], catalog, install, coreSettings: async () => ({}), usage: async () => ({ enabled: false, proactive: false, windowDays: 7, apps: [] }), iconUrl: () => "" } };
});
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
let root: HTMLElement;
const type = async (q: string) => {
  const i = must(root.querySelector<HTMLInputElement>("input"));
  await act(() => { i.value = q; i.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
};
const goals = () => [...(root.querySelector(`[data-group="${GOALS_GROUP_KEY}"]`)?.querySelectorAll<HTMLElement>(".pal-item") ?? [])];
const open = () => layout.value.items.map((i) => [i.appId, i.params ?? null]);

beforeEach(() => {
  localStorage.clear();
  resetBundledAppsForTest();
  catalog.mockResolvedValue([entry("dev.mini.schedule", "Schedule")]);
  list.ids = ["dev.mini.notes", "dev.mini.reader"];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes("/api/v1/apps") ? list.ids.map((id) => app(id, id)) : []), { headers: { "Content-Type": "application/json" } })));
  apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.reader", "Reader")];
  layout.value = emptyLayout();
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; firstRunChoice.value = false; apps.value = []; layout.value = emptyLayout(); toasts.value = []; vi.unstubAllGlobals(); install.mockReset(); });

it("finds a goal by its words, opens its apps side by side, and lists none in the empty bar", async () => {
  paletteOpen.value = true;
  act(() => render(h(Palette, {}), root));
  await flush();
  expect(goals()).toHaveLength(0);
  await type("read pdf");
  expect(goals().map((r) => r.querySelector(".a")?.textContent)).toEqual(["Read a PDF and keep notes"]);
  act(() => must(goals()[0]).click());
  await flush();
  expect(paletteOpen.value).toBe(false);
  expect(open()).toEqual([["dev.mini.reader", { startWith: "sample", path: "mini:reading-in-mini.pdf" }], ["dev.mini.notes", { startWith: "note", title: "Notes from my reading" }]]);
});

it("stays silent for a goal that cannot start here, and for words that are not one", async () => {
  paletteOpen.value = true;
  act(() => render(h(Palette, {}), root));
  await flush();
  for (const q of ["sketch", "dark mode", "keep"]) { await type(q); expect(goals(), q).toHaveLength(0); }
});

it("adds the app a goal needs first, says so on the row, and says why when it cannot", async () => {
  paletteOpen.value = true;
  act(() => render(h(Palette, {}), root));
  await flush();
  await type("plan week");
  expect(must(goals()[0]).textContent).toContain("Adds Schedule first, then opens");
  install.mockRejectedValueOnce(new Error("The disk is full."));
  act(() => must(goals()[0]).click());
  await flush();
  expect(toasts.value.map((t) => t.text)).toContain("Schedule could not be added. The disk is full.");
  expect(layout.value.items).toHaveLength(0);
});

it("keeps a row the words name above the goals", () => {
  const g = (title: string, items: string[]) => ({ kind: "app" as const, title, items: items.map((t) => ({ id: t, kind: "app" as const, title: t })) });
  const goal = { id: "goal.focus", kind: "view" as const, title: "Get an hour of quiet work" };
  expect(withGoals([g("Apps", ["Focus"]), g("Other", ["Something"])], [goal], "focus").map((x) => x.title)).toEqual(["Apps", "Get something done", "Other"]);
  expect(withGoals([g("Apps", ["Canvas"])], [goal], "quiet hour").map((x) => x.title)).toEqual(["Get something done", "Apps"]);
});

it("keeps six in sight after Skip for now, and the rest one press away in two groups", async () => {
  apps.value = [];
  catalog.mockResolvedValue(START_GOALS.flatMap(goalApps).map((id) => entry(id, id)));
  act(() => { render(h(FirstRunChoice, {}), root); });
  act(() => { skipOnboarding(); });
  await flush();
  const seen = () => [...root.querySelectorAll<HTMLElement>("[data-goal]")];
  expect(seen()).toHaveLength(GOALS_IN_SIGHT);
  expect(root.textContent).toContain("Press 1 to 6");
  act(() => must([...root.querySelectorAll("button")].find((b) => b.textContent === "More things to do")).click());
  await flush();
  expect(seen()).toHaveLength(START_GOALS.length);
  expect([...root.querySelectorAll("h3")].map((x) => x.textContent)).toEqual(["At work", "At home"]);
  expect(document.activeElement).toBe(seen()[GOALS_IN_SIGHT]);
  act(() => must([...root.querySelectorAll("button")].find((b) => b.textContent === "Show fewer")).click());
  await flush();
  expect(seen()).toHaveLength(GOALS_IN_SIGHT);
  expect(document.activeElement?.textContent).toBe("More things to do");
});

it("opens the goal although another read of the app list overtakes its own", async () => {
  act(() => { render(h(FirstRunChoice, {}), root); });
  act(() => { skipOnboarding(); });
  await flush();
  install.mockImplementation(async () => { setTimeout(() => { list.ids = ["dev.mini.schedule"]; }, 60); return { status: "installed", app: { id: "dev.mini.schedule" } }; });
  await act(() => { must(root.querySelector<HTMLElement>('[data-goal="week"]')).click(); });
  await vi.waitFor(() => expect(open()).toEqual([["dev.mini.schedule", { startWith: "week" }]]));
});

it("opens both apps of a goal for the Dashboard's first card, the first one in front", async () => {
  expect(startGoalFor("dev.mini.dashboard", "library", { goal: "read" })).toBe(true);
  await flush();
  expect(install).not.toHaveBeenCalled();
  expect(open().map(([id]) => id)).toEqual(["dev.mini.reader", "dev.mini.notes"]);
});

it("adds and opens a goal for the Dashboard's first card, and for nobody else", async () => {
  expect(startGoalFor("dev.mini.dashboard", "library", { goal: "week" })).toBe(true);
  expect(startGoalFor("dev.mini.notes", "library", { goal: "week" })).toBe(false);
  expect(startGoalFor("dev.mini.dashboard", "settings", { goal: "week" })).toBe(false);
  expect(startGoalFor("dev.mini.dashboard", "library", { goal: "nope" })).toBe(false);
  expect(startGoalFor("dev.mini.dashboard", "library", { goal: "write" })).toBe(false); // its app is here: nothing to add
  install.mockImplementation(async () => { list.ids = ["dev.mini.schedule"]; return { status: "installed", app: { id: "dev.mini.schedule" } }; });
  await flush();
  expect(install).toHaveBeenCalledTimes(1);
  expect(open()).toEqual([["dev.mini.schedule", { startWith: "week" }]]);
  // One that does not come with this Mini: the Library, as asked.
  expect(startGoalFor("dev.mini.dashboard", "library", { goal: "idea" })).toBe(true);
  await flush();
  expect(layout.value.items.some((i) => i.appId === "core" && i.viewId === "library")).toBe(true);
});

it("adds the app an idea needs for the Agent alone, then goes back to the Agent with it", async () => {
  catalog.mockResolvedValue([entry("dev.mini.trips", "Trips")]);
  list.ids = ["dev.mini.agent"];
  apps.value = [app("dev.mini.agent", "Agent")];
  for (const [from, view, params] of [["dev.mini.notes", "library", { idea: "set-up-trip" }], ["dev.mini.agent", "settings", { idea: "set-up-trip" }], ["dev.mini.agent", "library", { idea: "dev.mini.trips" }], ["dev.mini.agent", "library", null]] as const) expect(startIdeaFor(from, view, params)).toBe(false);
  install.mockImplementation(async () => { list.ids = ["dev.mini.agent", "dev.mini.trips"]; return { status: "installed", app: { id: "dev.mini.trips" } }; });
  expect(startIdeaFor("dev.mini.agent", "library", { idea: "set-up-trip" })).toBe(true);
  await vi.waitFor(() => expect(open()).toEqual([["dev.mini.agent", { idea: "set-up-trip" }]]));
  expect(install).toHaveBeenCalledTimes(1);
  // Its app is here now: nothing to add, so the Library opens as asked.
  expect(startIdeaFor("dev.mini.agent", "library", { idea: "set-up-trip" })).toBe(false);
});

it("after Skip for now offers goals in place of a blank page, and adds what one needs", async () => {
  apps.value = [];
  noteBundledApps([entry("dev.mini.schedule", "Schedule"), entry("dev.mini.notes", "Notes")]);
  act(() => { render(h(FirstRunChoice, {}), root); });
  act(() => { skipOnboarding(); });
  await flush();
  const rows = [...root.querySelectorAll<HTMLButtonElement>("[data-goal]")];
  expect(rows.map((r) => r.dataset.goal)).toEqual(["week"]); // the catalogue as the host answers it now: Schedule alone
  expect(document.activeElement).toBe(rows[0]);
  install.mockImplementation(async () => { list.ids = ["dev.mini.schedule"]; return { status: "installed", app: { id: "dev.mini.schedule" } }; });
  await act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true })); });
  await flush();
  expect(install).toHaveBeenCalledExactlyOnceWith({ kind: "catalog", from: "local", packageId: "dev.mini.schedule", version: "1.0.0" }, { kind: "user", trustFirstParty: true });
  expect(open()).toEqual([["dev.mini.schedule", { startWith: "week" }]]);
  expect(firstRunChoice.value).toBe(false);
});

it("gives a workspace with no folder one, for a goal that works on files, and says so in its row", async () => {
  apps.value = [app("dev.mini.editor", "Editor"), app("dev.mini.terminal", "Terminal")];
  list.ids = ["dev.mini.editor", "dev.mini.terminal"];
  const has = (folder?: string) => ({ local: [{ id: "local:ws_1", name: "Personal", ...(folder ? { folder } : {}) }], accounts: [], active: { workspace: "local:ws_1" } }) as never;
  contexts.value = has();
  const seed = vi.spyOn(api, "seedWorkspace").mockImplementation(async () => { expect(open()).toEqual([]); return { id: "local:ws_1", name: "Personal", folder: "/home/pat/.mini/workspaces/personal" }; });
  vi.spyOn(api, "contexts").mockResolvedValue(has("/home/pat/.mini/workspaces/personal"));
  try {
    paletteOpen.value = true;
    act(() => render(h(Palette, {}), root));
    await flush();
    await type("coding");
    expect(goals()[0]?.textContent).toContain("Makes a folder for your files first.");
    expect(seed).not.toHaveBeenCalled();
    act(() => must(goals()[0]).click());
    await vi.waitFor(() => expect(open().map(([id]) => id)).toEqual(["dev.mini.editor", "dev.mini.terminal"]));
    expect(seed).toHaveBeenCalledExactlyOnceWith("local:ws_1");
    expect(toasts.value.at(-1)?.text).toBe("Your files go in ~/.mini/workspaces/personal");
  } finally { contexts.value = null; vi.restoreAllMocks(); }
});
