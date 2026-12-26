// @vitest-environment happy-dom
// "Your projects" on the home page (labs.projects): the projects with something new since the person was last in each. Going in, leaving,
// "Mark as seen" and closing the window set the mark; what was in front of the person is not news; and nothing shows on the first day,
// with the switch off, or while someone else may be looking. Inside, the project's cards say which things it was, for that visit.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { presenting } from "../state/audience";
import { MARKS_KEY, resetProjectsNewsForTests } from "../state/homeProjectsNewsStore";
import { labProjects } from "../state/labSignals";
import { emptyLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { emptyProjects } from "../state/projects";
import { currentProject, enterProject, leaveProject, newProject, projectsLocked, projectsState } from "../state/projectsStore";
import { now } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import { apps, contexts, layout, pendingRequests, recents, winW } from "../state/store";
import { must } from "../testSupport";
import { Panes } from "./Panes";

const sb = vi.hoisted(() => ({ entries: null as unknown as { value: SbEntry[] } }));
vi.mock("../state/sidebar", async (orig) => {
  const { signal } = await import("@preact/signals");
  sb.entries = signal<SbEntry[]>([]);
  return { ...(await orig<Record<string, unknown>>()), entries: sb.entries, wireSidebar: () => undefined };
});
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));

const START = new Date(2026, 11, 9, 14, 0).getTime(), MIN = 60_000;
const A = "dev.mini.agent", N = "dev.mini.notes";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const note = (id: string, at = START - MIN, x: Partial<SbEntry> = {}): SbEntry => ({ appId: N, id, kind: "item", title: `Note ${id}`, lastActiveAt: at, ...x });

let root: HTMLElement;
const show = () => act(() => render(h(Panes, {}), root));
const rows = () => [...root.querySelectorAll<HTMLButtonElement>("[data-home=projects] .home-row")];
const said = () => rows().map((r) => [r.querySelector(".home-row-title")?.textContent, r.querySelector(".home-row-sub")?.textContent, r.querySelector(".home-news-at")?.textContent]);
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);
const press = (el: HTMLElement | undefined | null) => act(() => { must(el, "control").click(); });
/** `min` minutes after the start, with these rows on the sidebar. */
const later = (min: number, ...list: SbEntry[]) => act(() => { vi.setSystemTime(START + min * MIN); now.value = START + min * MIN; sb.entries.value = list; });
const project = (name: string, ...list: SbEntry[]) => must(newProject(list, { name }));

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  now.value = START;
  winW.value = 1600; layoutMode.value = "shell"; layout.value = emptyLayout();
  apps.value = [app(A, "Agent"), app(N, "Notes")];
  contexts.value = null; pendingRequests.value = []; recents.value = []; sb.entries.value = [];
  projectsState.value = emptyProjects(); projectsLocked.value = false; labProjects.value = true; leaveProject(); resetProjectsNewsForTests();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  leaveProject(); labProjects.value = false; presenting.value = false; apps.value = []; sb.entries.value = []; contexts.value = null;
  vi.useRealTimers(); vi.unstubAllGlobals();
});

it("has no section on the first day, then a row for the project that moved, with its band and time, and none for the quiet one", () => {
  sb.entries.value = [note("a"), note("b")];
  project("Trip", note("a"), note("b")); project("Quiet", note("q"));
  show();
  expect(said()).toEqual([]);
  later(10, note("a", START + 5 * MIN), note("b"), note("q"));
  expect(said()).toEqual([["Trip", "1 changed: Note a", "5 min ago"]]);
  expect(rows()[0]?.querySelectorAll(".pj-layers i")).toHaveLength(1);
});

it("a press goes in, and the news is gone after; what changes while the person is inside is not news when they leave", () => {
  const id = project("Trip", note("a"));
  show();
  later(10, note("a", START + 5 * MIN));
  press(rows()[0]);
  expect(currentProject.value?.id).toBe(id);
  later(20, note("a", START + 15 * MIN));
  act(() => leaveProject());
  expect(said()).toEqual([]);
  later(30, note("a", START + 25 * MIN));
  expect(said()).toHaveLength(1);
});

it("the menu key opens the row's menu, and Mark as seen puts the row away and keeps the mark", () => {
  project("Trip", note("a"));
  show();
  later(10, note("a", START + 5 * MIN));
  // The menu key arrives as a contextmenu event with no place of its own.
  act(() => { rows()[0]?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  press(button("Mark as seen"));
  expect(said()).toEqual([]);
  expect(currentProject.value).toBeNull();
  expect(localStorage.getItem(MARKS_KEY)).toContain(String(START + 10 * MIN));
});

it("Shift+F10 opens the row's menu, where the system sends no contextmenu for it", () => {
  project("Trip", note("a"));
  show();
  later(10, note("a", START + 5 * MIN));
  act(() => { rows()[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true })); });
  press(button("Mark as seen"));
  expect(said()).toEqual([]);
});

it("what the person did in a thing in front of them is not news, also when its app says so after they left it", () => {
  project("Trip", note("a"));
  show();
  later(10, note("a", START + 9 * MIN, { selected: true }));
  expect(said()).toEqual([]);
  later(12, note("a", START + 9 * MIN));
  later(13, note("a", START + 12 * MIN));
  expect(said()).toEqual([]);
  later(20, note("a", START + 19 * MIN));
  expect(said()).toHaveLength(1);
});

it("closing the window inside a project is leaving it", () => {
  const id = project("Trip", note("a"));
  act(() => enterProject(id));
  later(10, note("a", START + 9 * MIN));
  act(() => { window.dispatchEvent(new Event("pagehide")); });
  expect(JSON.parse(localStorage.getItem(MARKS_KEY) ?? "{}")[id].from).toBe(START + 10 * MIN);
});

it("four projects, then the rest in place", () => {
  const ids = ["a", "b", "c", "d", "e", "f"];
  for (const i of ids) project(`Project ${i}`, note(i));
  show();
  later(10, ...ids.map((i, n) => note(i, START + n * MIN)));
  expect(rows()).toHaveLength(4);
  press(button("Show 1 more"));
  expect(rows()).toHaveLength(5);
});

it("says nothing with the switch off, while presenting, or of a thing that is hidden now", () => {
  project("Trip", note("a"));
  show();
  later(10, note("a", START + 5 * MIN));
  act(() => { presenting.value = true; });
  expect(root.textContent).not.toMatch(/Trip|Note a/);
  act(() => { presenting.value = false; });
  expect(said()).toHaveLength(1);
  act(() => { labProjects.value = false; });
  expect(said()).toEqual([]);
  act(() => { labProjects.value = true; });
  later(11, note("a", START + 5 * MIN, { redacted: true }));
  expect(said()).toEqual([]);
});

it("inside a project one line names the others, and its press goes to the newest", () => {
  const trip = project("Trip", note("t")), pricing = project("Pricing", note("p"));
  project("Launch", note("l"));
  act(() => enterProject(trip));
  show();
  later(10, note("t"), note("p", START + 8 * MIN), note("l", START + 5 * MIN));
  expect(root.querySelector(".home-elsewhere")?.textContent).toBe("New in Pricing and 1 other project");
  press(root.querySelector<HTMLElement>(".home-elsewhere"));
  expect(currentProject.value?.id).toBe(pricing);
  expect(root.querySelector(".home-elsewhere")?.textContent).toBe("New in Launch");
});

const inCards = () => [...root.querySelectorAll<HTMLButtonElement>(".home-card .home-row")].map((r) => [r.querySelector(".home-row-title")?.textContent, r.querySelector(".home-changed")?.textContent ?? null]);
const heads = () => [...root.querySelectorAll(".home-card-n")].map((n) => n.textContent);
const hour = (h: number) => START + h * 60 * MIN;

it("going in, the cards say what had changed, first and in sight, until each was opened, and the next visit starts over", () => {
  const ids = ["a", "b", "c", "d", "e", "f", "g"], quiet = ids.map((i) => note(i));
  const id = project("Trip", ...quiet);
  show();
  const moved = quiet.map((n) => (n.id === "f" ? note("f", hour(2)) : n.id === "g" ? note("g", hour(1)) : n));
  later(240, ...moved);
  press(rows()[0]);
  expect(inCards()).toEqual([["Note f", "Changed 2 h ago"], ["Note g", "Changed 3 h ago"], ["Note a", null], ["Note b", null], ["Note c", null]]);
  expect(heads()).toEqual(["7 things · 2 changed"]);
  // Opened: it stops saying it, and no row moves.
  later(241, ...moved.map((n) => (n.id === "f" ? { ...n, selected: true } : n)));
  later(242, ...moved);
  expect(inCards().slice(0, 3)).toEqual([["Note f", null], ["Note g", "Changed 3 h ago"], ["Note a", null]]);
  expect(heads()).toEqual(["7 things · 1 changed"]);
  // Another change while the person is here is no news.
  later(243, ...moved.map((n) => (n.id === "a" ? note("a", START + 242 * MIN) : n)));
  expect(heads()).toEqual(["7 things · 1 changed"]);
  act(() => leaveProject());
  act(() => enterProject(id));
  expect(heads()).toEqual(["7 things"]);
  expect(inCards()[0]).toEqual(["Note a", null]);
});

it("more changed things than a card shows are all in sight, and a changed row is pressed from the keyboard like any other", () => {
  const ids = ["a", "b", "c", "d", "e", "f", "g"];
  const id = project("Trip", ...ids.map((i) => note(i)));
  show();
  later(60, ...ids.map((i) => note(i, i === "a" ? START - MIN : START + 50 * MIN)));
  act(() => enterProject(id));
  expect(inCards()).toHaveLength(6);
  expect(button("Show 1 more")).toBeDefined();
  const [first, second] = [...root.querySelectorAll<HTMLButtonElement>(".home-card .home-row")];
  const at = (el: Element | null | undefined, top: number) => vi.spyOn(must(el), "getBoundingClientRect").mockReturnValue(new DOMRect(0, top, 100, 30));
  for (const el of root.querySelectorAll(".home-ask-input, .home-row, .home-app")) at(el, 900);
  at(first, 100); at(second, 130);
  first?.focus();
  act(() => { first?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(document.activeElement).toBe(second);
  // Read where it stands, the row keeps the focus.
  later(61, ...ids.map((i) => note(i, i === "a" ? START - MIN : START + 50 * MIN, { selected: i === "c" })));
  expect(document.activeElement).toBe(second);
  expect(inCards()[1]).toEqual(["Note c", null]);
  vi.restoreAllMocks();
});

it("inside, nothing is marked after Mark as seen, on a first visit, from a hidden thing, or when the person came in while presenting", () => {
  const id = project("Trip", note("a"), note("b"));
  show();
  act(() => enterProject(id));
  expect(heads()).toEqual(["2 things"]);
  const again = (min: number, x: Partial<SbEntry> = {}) => { act(() => leaveProject()); later(min, note("a", START + (min - 5) * MIN, x), note("b")); };
  again(10);
  act(() => { rows()[0]?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  press(button("Mark as seen"));
  act(() => enterProject(id));
  expect(heads()).toEqual(["2 things"]);
  for (const x of [{ private: true }, { redacted: true }]) {
    again(20, x);
    act(() => enterProject(id));
    expect(root.querySelector(".home-changed")).toBeNull();
  }
  again(40);
  act(() => { presenting.value = true; });
  act(() => enterProject(id));
  expect(root.textContent).not.toMatch(/Trip|changed/i);
  act(() => { presenting.value = false; });
  expect(heads()).toEqual(["2 things"]);
  again(60);
  act(() => enterProject(id));
  expect(heads()).toEqual(["2 things · 1 changed"]);
  act(() => { presenting.value = true; });
  expect(root.querySelector(".home-changed")).toBeNull();
});

it("a window that finds itself in a project again, as after a reload, has not come in", () => {
  const id = project("Trip", note("a"));
  show();
  act(() => enterProject(id));
  act(() => { labProjects.value = false; });
  later(10, note("a", START + 5 * MIN));
  act(() => { labProjects.value = true; });
  expect(currentProject.value?.id).toBe(id);
  expect(heads()).toEqual(["1 thing"]);
});

it("the arrow keys reach the rows from the question", () => {
  project("Trip", note("a"));
  show();
  later(10, note("a", START + 5 * MIN));
  const at = (el: Element | null | undefined, top: number) => vi.spyOn(must(el), "getBoundingClientRect").mockReturnValue(new DOMRect(0, top, 100, 30));
  const box = must(root.querySelector<HTMLTextAreaElement>(".home-ask-input"));
  for (const el of root.querySelectorAll(".home-row, .home-app")) at(el, 400);
  at(box, 0); at(rows()[0], 100);
  box.focus();
  act(() => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(document.activeElement).toBe(rows()[0]);
  vi.restoreAllMocks();
});
