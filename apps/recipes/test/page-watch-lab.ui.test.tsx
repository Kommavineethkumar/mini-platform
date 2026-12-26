// @vitest-environment happy-dom
// Labs "Check a web page by itself" (`labsPageWatch`): with it off, a recipe that watches a page is run by hand and says where
// the switch is; with it on, it can be made a routine like any other.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, type Recipe } from "../src/core";
import { Detail } from "../src/ui/Detail";
import { RoutineOffers } from "../src/ui/RoutineOffers";
import { didOf } from "../src/runDid";
import { watchesPage } from "../src/watchPage";

const WATCH = BUILTIN.find((r) => r.id === "watch-page") as Recipe;
const OTHER = BUILTIN.find((r) => r.id === "read-later-digest") as Recipe;
const actions = [...WATCH.actions, ...OTHER.actions].map((id) => ({ id, title: id, appId: id.startsWith("notes") ? "dev.mini.notes" : id.startsWith("platform") ? "dev.mini.platform" : "dev.mini.browser", sideEffect: "local" }));
let root: HTMLElement, settings: Record<string, unknown>;

beforeEach(() => {
  settings = {};
  vi.spyOn(mini, "settings", "get").mockImplementation(() => settings);
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(mini, "cap").mockResolvedValue({ actions } as never);
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const names = () => [...document.querySelectorAll("button")].map((b) => b.textContent?.trim());
const open = async (recipe: Recipe) => { await act(() => render(<Detail recipe={recipe} installed={new Set(actions.map((a) => a.appId))} catalogue="checked" actions={actions as never} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root)); };
const offers = async () => { await act(() => render(<RoutineOffers recipes={[WATCH, OTHER]} actions={actions as never} onOffer={() => {}} onBrowse={() => {}} />, root)); return root.textContent ?? ""; };

it("is off by default: the recipe runs by hand and says how to turn it on", async () => {
  await open(WATCH);
  expect(names()).toContain("Run");
  expect(names()).not.toContain("Make it a routine");
  expect(document.body.textContent).toContain("turn on “Check a web page by itself” in Settings › Advanced › Labs");
});

it("offers the routine with it on, and never touches another recipe", async () => {
  settings = { labsPageWatch: true };
  await open(WATCH);
  expect(names()).toContain("Make it a routine");
  expect(document.body.textContent).not.toContain("Settings › Advanced › Labs");
  settings = {};
  await open(OTHER);
  expect(names()).toContain("Make it a routine");
  expect(watchesPage(OTHER)).toBe(false);
});

it("leaves it out of what suits a schedule while it is off", async () => {
  expect(await offers()).not.toContain(WATCH.title);
  settings = { labsPageWatch: true };
  await act(() => render(null, root));
  expect(await offers()).toContain(WATCH.title);
});

it("a check of a page is not said to have changed things, and a step somebody added to it still is", () => {
  const step = (action: string) => ({ action, label: action, status: "ok" as const, ms: 1 });
  const run = { id: "r", recipeId: WATCH.id, at: 1, durationMs: 1, via: "schedule" as const, status: "ok" as const, summary: "Page unchanged.", steps: WATCH.steps.map((s) => step(s.action)) };
  expect(didOf(run, actions as never, 2)?.changed).toEqual([]);
  expect(didOf({ ...run, steps: [...run.steps, step("notes.create.v1")] }, actions as never, 2)?.changed.map((c) => c.step)).toEqual([3]);
});
