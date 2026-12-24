// @vitest-environment happy-dom
// Sets of sidebar widgets that follow the project the person is in (state/mySets.ts, Labs: Projects), rendered: given in the same dialog
// as the set times, shown on coming in and taken back on leaving, each said once with Undo, never while presenting or while the person is
// on the widgets; and a whole set for a project made from its own menu in one press.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { api, bootstrap } from "../../api/client";
import { ProjectMenu } from "../../frame/sidebar/ProjectPanels";
import { WidgetSetDialogs } from "../../frame/sidebar/WidgetSetDialogs";
import { SidebarWidgets } from "../../frame/sidebar/Widgets";
import { presenting } from "../../state/audience";
import { labProjects, labsKnown } from "../../state/labSignals";
import { NO_SETS } from "../../state/mySets";
import { askTheClock, forgetPlace, keepShown, removeMySet, setAsk } from "../../state/mySetsStore";
import { emptyProjects } from "../../state/projects";
import { enterProject, leaveProject, newProject, projectsState } from "../../state/projectsStore";
import { apps, contexts, toasts } from "../../state/store";
import { mySets, sidebarLoaded, sidebarStack, sidebarWidgets } from "../../state/widgets";
import { must } from "../../testSupport";

const NOTE = { id: "note", label: "Note", kind: "choice", choices: [{ value: "", label: "Every note" }], from: "notes.list.v1" };
const app = (id: string, name: string, widget: string, title: string, options?: unknown[]) => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", entry: {}, views: [], capabilities: [], actions: options ? [{ id: "notes.list.v1", title: "x", sideEffect: "none", handler: "worker" }] : [],
    widgets: [{ id: widget, title, action: "x", sizes: ["s", "m"], placements: ["sidebar"], ...(options ? { options } : {}) }] },
}) as unknown as InstalledApp;
const w = (id: string, a: string, widget: string) => ({ id, app: `dev.mini.${a}`, widget });
const OWN = [w("a", "focus", "active"), w("b", "schedule", "next")];

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});
let root: HTMLDivElement;
let trip: string;
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [app("dev.mini.schedule", "Schedule", "next", "Up next"), app("dev.mini.notes", "Notes", "todos", "To-dos in notes", [NOTE]), app("dev.mini.focus", "Focus", "active", "Focus timer")];
  contexts.value = { local: [{ id: "w", name: "W" }], accounts: [], active: { workspace: "w" } } as never;
  sidebarWidgets.value = OWN; sidebarStack.value = false; mySets.value = NO_SETS; sidebarLoaded.value = true; toasts.value = []; setAsk.value = null;
  vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 });
  vi.spyOn(api, "widgetRead").mockRejectedValue(new Error("not here"));
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { choices: [{ value: "n1", label: "Lisbon packing", hint: "3 open" }] } } as never);
  projectsState.value = emptyProjects(); labProjects.value = true; labsKnown.value = true; forgetPlace();
  trip = must(newProject([], { name: "Lisbon" }));
  leaveProject();
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  apps.value = []; sidebarWidgets.value = []; mySets.value = NO_SETS; toasts.value = []; setAsk.value = null; presenting.value = false; labProjects.value = false; labsKnown.value = false; contexts.value = null;
});
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const draw = async (menu = false) => { await act(async () => { render(h("div", {}, h(SidebarWidgets, {}), h(WidgetSetDialogs, {}), menu && h(ProjectMenu, { at: { id: trip, x: 0, y: 0 }, onClose: () => undefined })), root); }); await settle(); };
const dialog = () => must(document.querySelector<HTMLElement>('[role="dialog"]'));
const press = async (label: string, el: ParentNode = document) => {
  await act(async () => { must([...el.querySelectorAll<HTMLElement>("button, [role^=menuitem]")].find((b) => (b.textContent?.trim() || b.getAttribute("aria-label")) === label)).click(); });
  await settle();
};
const keys = () => sidebarWidgets.value.map((x) => x.widget);
const go = async (f: () => void) => { await act(async () => { f(); }); await settle(); };
/** A set of one widget for the project, kept while something else shows. */
const PLAN = { sets: [{ id: "plan", name: "Plan", items: [w("t", "notes", "todos")], one: false }] };

it("is given in the dialog of the set times, says what wins, and follows the project", async () => {
  mySets.value = { sets: [...PLAN.sets, { id: "work", name: "Work", items: OWN, one: false, when: { days: [1, 2, 3, 4, 5], from: 540, to: 1080 } }], turn: "work@x" };
  await draw();
  await go(() => { setAsk.value = { kind: "when", id: "plan" }; });
  expect(dialog().textContent).toContain("It shows only when you choose it.");
  await press("Show while I am in a project", dialog());
  expect(dialog().textContent).toContain("Shows while you are in Lisbon. When you leave, the widgets from before come back. Lisbon comes first: set times wait until you leave it.");
  await press("Show at set times", dialog());
  expect(dialog().textContent).toContain("It also shows while you are in Lisbon.");
  await press("Show at set times", dialog());
  await press("Save", dialog());
  expect(mySets.value.sets[0]).toMatchObject({ id: "plan", project: trip });
  expect(mySets.value.sets[0]?.when).toBeUndefined();
  // The rule is an id and never the project's name: a set is a setting, a project is on this device only.
  expect(JSON.stringify(mySets.value)).not.toContain("Lisbon");
  // The other way round, the set with times says that the project's comes first.
  await go(() => { setAsk.value = { kind: "when", id: "work" }; });
  expect(dialog().textContent).toContain("In a project with a set of its own, that one is shown and this waits.");
});

it("shows on coming in and goes on leaving, with one Undo each time", async () => {
  mySets.value = { sets: [{ ...must(PLAN.sets[0]), project: trip }] };
  await draw();
  expect(toasts.value).toHaveLength(0);
  await go(() => enterProject(trip));
  expect(keys()).toEqual(["todos"]);
  expect(toasts.value.at(-1)).toMatchObject({ text: "Your Plan widgets are in the sidebar while you are in Lisbon.", action: "Undo" });
  await go(() => leaveProject());
  expect(keys()).toEqual(["active", "next"]);
  // One notice, not a pile.
  expect(toasts.value.map((t) => t.text)).toEqual(["Your sidebar is back to the widgets from before."]);
  await go(() => enterProject(trip));
  await go(() => toasts.value.at(-1)?.onAction?.());
  expect(keys()).toEqual(["active", "next"]);
  // Undone, it holds: neither the clock nor leaving moves it again.
  await go(() => askTheClock());
  const said = toasts.value.length;
  await go(() => leaveProject());
  expect([keys(), toasts.value.length]).toEqual([["active", "next"], said]);
});

it("waits while presenting and while the person is on the widgets, and another window's project does not count", async () => {
  mySets.value = { sets: [{ ...must(PLAN.sets[0]), project: trip }] };
  await draw();
  await go(() => { presenting.value = true; enterProject(trip); });
  expect(keys()).toEqual(["active", "next"]);
  await go(() => { presenting.value = false; });
  expect(keys()).toEqual(["todos"]);
  must(root.querySelector<HTMLElement>(".sw-title")).focus();
  await go(() => leaveProject());
  expect(keys()).toEqual(["todos"]);
  (document.activeElement as HTMLElement).blur();
  await go(() => askTheClock());
  expect(keys()).toEqual(["active", "next"]);
  // Another window came into a project: its set is in the settings now, and this window, which did not move, leaves it.
  await go(() => { mySets.value = { ...mySets.value, on: "plan", place: `plan@${trip}`, placeBack: "-" }; sidebarWidgets.value = must(PLAN.sets[0]).items; });
  await go(() => askTheClock());
  expect(keys()).toEqual(["todos"]);
});

it("makes a set from the project's menu in one press, set to what is the project's", async () => {
  await draw(true);
  await press("Widgets for this project…");
  const rows = [...dialog().querySelectorAll("li")].map((li) => li.textContent);
  expect(rows).toEqual(["To-dos in notesNotes: Lisbon packing", "Up nextSchedule"]);
  expect(mySets.value.sets).toEqual([]);
  await press("Keep these", dialog());
  expect(mySets.value.sets).toMatchObject([{ name: "Lisbon", project: trip, items: [{ widget: "todos", input: { note: "n1" } }, { widget: "next" }] }]);
  expect(keys()).toEqual(["active", "next"]);
  expect(toasts.value.at(-1)?.text).toBe("Your Lisbon widgets are kept. They show while you are in Lisbon.");
  await go(() => toasts.value.at(-1)?.onAction?.());
  expect(mySets.value.sets).toEqual([]);
  await go(() => enterProject(trip));
  await go(() => { setAsk.value = { kind: "project", project: trip }; });
  await press("Keep these", dialog());
  expect(keys()).toEqual(["todos", "next"]);
  await go(() => leaveProject());
  expect(keys()).toEqual(["active", "next"]);
});

it("shows nothing of projects to someone without one, and names no note while presenting", async () => {
  await draw(true);
  expect(document.body.textContent).toContain("Widgets for this project…");
  await go(() => { presenting.value = true; });
  expect(document.body.textContent).not.toContain("Widgets for this project…");
  await go(() => { presenting.value = false; labProjects.value = false; keepShown("Mine"); });
  await go(() => { setAsk.value = { kind: "when", id: must(mySets.value.sets[0]).id }; });
  expect(dialog().textContent).not.toContain("project");
  expect(dialog().querySelectorAll('[role="switch"]')).toHaveLength(0);
});

it("a removed set put back by Undo still ends with its project, and one that waits to come back still does", async () => {
  mySets.value = { sets: [{ id: "own", name: "Own", items: OWN, one: false }, { ...must(PLAN.sets[0]), project: trip }], on: "own" };
  await draw();
  await go(() => enterProject(trip));
  expect(keys()).toEqual(["todos"]);
  const undo = () => go(() => { must(toasts.value.at(-1)).onAction?.(); });
  await go(() => removeMySet("plan")); await undo();
  await go(() => removeMySet("own")); await undo();
  await go(leaveProject);
  expect(keys()).toEqual(["active", "next"]);
});
