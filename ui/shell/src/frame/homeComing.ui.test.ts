// @vitest-environment happy-dom
// "Coming up" on a project's home page: the next events made from its things, above the Board's tasks and in with them at once; what is
// asked; a press that opens the event; and that it never comes in over the tasks while the person is there.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { api } from "../api/client";
import { presenting } from "../state/audience";
import { AGAIN_MS, SHOW_BY_MS, resetHomeWorkForTests } from "../state/homeWorkStore";
import { labProjects } from "../state/labSignals";
import { emptyLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { emptyProjects } from "../state/projects";
import { leaveProject, newProject, projectsLocked, projectsState } from "../state/projectsStore";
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

const N = "dev.mini.notes", T = "dev.mini.teamboard", S = "dev.mini.schedule", TASKS = "teamboard.work.tasks.v1", EVENTS = "schedule.origin.events.v1";
const NOW = new Date(2026, 11, 24, 9).getTime(), HOUR = 3_600_000;
const app = (id: string, name: string, action?: string) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { id, name, category: "productivity", capabilities: [], actions: action ? [{ id: action, title: name, sideEffect: "none" }] : [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const note = (id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId: N, id, kind: "item", title: `Note ${id}`, ...x });
const event = (id: string, inHours: number, x: object = {}) => ({ id, title: `Event ${id}`, start: NOW + inHours * HOUR, end: NOW + (inHours + 1) * HOUR, ...x });

let events: Record<string, object[] | Promise<object[]>>, tasks: Record<string, object[]>, asked: InvokeRequest[], root: HTMLElement;
const show = () => act(() => render(h(Panes, {}), root));
const wait = (ms = 0) => act(async () => { for (let i = 0; i < 8; i++) await vi.advanceTimersByTimeAsync(i ? 0 : ms); });
const sections = () => [...root.querySelectorAll<HTMLElement>(".home-ahead > [data-home]")].map((s) => s.dataset.home);
const rows = () => [...root.querySelectorAll<HTMLButtonElement>('[data-home="coming"] .home-row')];
const words = (el: Element) => [...el.querySelectorAll(".home-row-text > span")].map((x) => x.textContent?.replace(/\s/g, " "));
const project = (...list: SbEntry[]) => { sb.entries.value = list; newProject(list, { name: "Launch", enter: true }); };
const again = async () => { await wait(AGAIN_MS); act(() => { window.dispatchEvent(new Event("focus")); }); await wait(); };

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers({ now: NOW });
  now.value = NOW;
  winW.value = 1600; layoutMode.value = "shell"; layout.value = emptyLayout();
  apps.value = [app(N, "Notes"), app(T, "Board", TASKS), app(S, "Schedule", EVENTS)];
  contexts.value = { active: { workspace: "local:me" }, local: [{ id: "local:me", name: "Personal" }], accounts: [] } as never;
  pendingRequests.value = []; recents.value = []; sb.entries.value = [];
  projectsState.value = emptyProjects(); projectsLocked.value = false; labProjects.value = true; leaveProject(); resetHomeWorkForTests();
  events = {}; tasks = {}; asked = [];
  vi.spyOn(api, "invoke").mockImplementation(async (r) => {
    asked.push(r);
    const i = r.input as { params?: { noteId: string }; back?: { noteId: string } };
    const output = r.action === EVENTS ? { events: await (events[i.params?.noteId ?? ""] ?? []) } : { tasks: tasks[i.back?.noteId ?? ""] ?? [], total: 1, done: 0 };
    return { status: "ok", invocation: "i", output };
  });
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  leaveProject(); labProjects.value = false; presenting.value = false; apps.value = []; contexts.value = null; layout.value = emptyLayout();
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

it("lists the next events above the tasks, each with its day, and a press opens the event in Schedule", async () => {
  project(note("a"), note("b", { title: "Spring launch plan" }));
  events = { a: [event("on", -0.5)], b: [event("next", 25), event("mine", 2, { private: true, title: undefined })] };
  tasks = { a: [{ id: "t", title: "Task", column: "Doing", done: false }] };
  show(); await wait();
  expect(sections()).toEqual(["coming", "work"]);
  expect(asked.filter((r) => r.action === EVENTS).map((r) => r.input)).toEqual([{ app: N, params: { noteId: "b" } }, { app: N, params: { noteId: "a" } }]);
  expect(rows().map(words)).toEqual([
    ["Event on", "On now, until 9:30 AM · for Note a"], ["Busy", "Today, 11:00 AM to 12:00 PM · for Spring launch plan"], ["Event next", "Tomorrow, 10:00 AM to 11:00 AM · for Spring launch plan"],
  ]);
  const marks = [...root.querySelectorAll<HTMLElement>(".hc-day")];
  expect(marks.map((m) => [...m.children].map((c) => c.textContent))).toEqual([["Thu", "24"], ["Thu", "24"], ["Fri", "25"]]);
  expect(marks.map((m) => [m.getAttribute("aria-hidden"), m.hasAttribute("data-today")])).toEqual([["true", true], ["true", true], ["true", false]]);
  act(() => rows()[2]?.click());
  expect(layout.value.items.map((i) => [i.appId, i.params])).toEqual([[S, { eventId: "next", day: "2026-12-25" }]]);
});

it("shows three, then the rest, and the arrow keys go through them to the tasks", async () => {
  project(note("a"));
  events = { a: [1, 2, 3, 4, 5].map((n) => event(`${n}`, n)) };
  tasks = { a: [{ id: "t", title: "Task", column: "Doing", done: false }] };
  show(); await wait();
  expect(rows()).toHaveLength(3);
  const more = must(root.querySelector<HTMLButtonElement>(".hc-more"));
  expect([more.textContent, more.getAttribute("aria-expanded")]).toEqual(["Show 2 more", "false"]);
  act(() => { more.focus(); more.click(); });
  expect([rows().length, document.activeElement, more.textContent]).toEqual([5, more, "Show fewer"]);
  [...root.querySelectorAll<HTMLElement>(".home-row, .home-app")].forEach((el, i) => { vi.spyOn(el, "getBoundingClientRect").mockReturnValue(new DOMRect(0, i * 30, 100, 30)); });
  const down = () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); return document.activeElement; };
  rows()[0]?.focus();
  expect(down()).toBe(rows()[1]);
  rows()[4]?.focus();
  expect(down()?.closest("[data-home]")?.getAttribute("data-home")).toBe("work");
});

it("goes when the event is over, and is not there with nothing to come", async () => {
  project(note("a"));
  events = { a: [event("1", 0)] };
  show(); await wait();
  expect(rows()).toHaveLength(1);
  act(() => { now.value = NOW + HOUR; });
  expect(root.querySelector(".home-ahead")).toBeNull();
});

it("asks about 24 things in all for both sections, four questions at a time, never about a private one", async () => {
  const list = Array.from({ length: 30 }, (_, i) => note(`n${i}`));
  project(...list);
  sb.entries.value = list.map((n) => (n.id === "n29" ? { ...n, private: true } : n));
  let open: (v: object[]) => void = () => {};
  events = Object.fromEntries(list.map((n) => [n.id, new Promise<object[]>((ok) => { const was = open; open = (v) => { was(v); ok(v); }; })]));
  show(); await wait();
  expect(asked.length - asked.filter((r) => r.action === TASKS).length).toBe(4);
  open([]); await wait();
  const about = new Set(asked.map((r) => { const i = r.input as { params?: { noteId: string }; back?: { noteId: string } }; return (i.params ?? i.back)?.noteId; }));
  expect([about.size, about.has("n28"), about.has("n29"), about.has("n0")]).toEqual([24, true, false, false]);
});

it("does not come in above the tasks while the focus is in them; it is there on the next answer", async () => {
  project(note("a"));
  let answer: (v: object[]) => void = () => {};
  events = { a: new Promise((ok) => { answer = ok; }) };
  tasks = { a: [{ id: "t", title: "Task", column: "Doing", done: false }] };
  show(); await wait(SHOW_BY_MS);
  expect(sections()).toEqual(["work"]);
  const task = must(root.querySelector<HTMLButtonElement>('[data-home="work"] .home-row'));
  task.focus();
  answer([event("1", 1)]); await wait();
  expect(sections()).toEqual(["work"]);
  task.blur(); await again();
  expect(sections()).toEqual(["coming", "work"]);
});

it("asks and shows nothing without Schedule, or while presenting", async () => {
  project(note("a"));
  events = { a: [event("1", 1)] };
  apps.value = [app(N, "Notes"), app(S, "Schedule")];
  show(); await wait();
  act(() => { presenting.value = true; apps.value = [app(N, "Notes"), app(S, "Schedule", EVENTS)]; }); await wait();
  expect(asked).toHaveLength(0);
  act(() => { presenting.value = false; }); await wait();
  expect(rows()).toHaveLength(1);
  act(() => { presenting.value = true; });
  expect(root.textContent).not.toContain("Event 1");
});
