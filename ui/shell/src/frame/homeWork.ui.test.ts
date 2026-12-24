// @vitest-environment happy-dom
// "Work on these" on a project's home page: the Board's open tasks its things are on, how much is done, and a press that opens one; what is
// asked and when; and that it never comes in over the cards while the person is there.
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

const N = "dev.mini.notes", T = "dev.mini.teamboard", ASK = "teamboard.work.tasks.v1";
const app = (id: string, name: string, actions: object[] = []) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { id, name, category: "productivity", capabilities: [], actions, entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const board = () => app(T, "Board", [{ id: ASK, title: "Tasks", sideEffect: "none" }]);
const note = (id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId: N, id, kind: "item", title: `Note ${id}`, ...x });
const task = (id: string, x: object = {}) => ({ id, title: `Task ${id}`, column: "In review", done: false, ...x });

let said: Record<string, object[] | Promise<object[]>>, asked: InvokeRequest[], root: HTMLElement;
const show = () => act(() => render(h(Panes, {}), root));
const wait = (ms = 0) => act(async () => { for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(i ? 0 : ms); });
const section = () => root.querySelector<HTMLElement>('[data-home="work"]');
const rows = () => [...root.querySelectorAll<HTMLButtonElement>('[data-home="work"] .home-row')];
const pieces = () => [...root.querySelectorAll<HTMLElement>(".hw-line > i")].map((i) => i.hasAttribute("data-done"));
const ids = () => asked.map((r) => (r.input as { back: { noteId: string } }).back.noteId);
const project = (...list: SbEntry[]) => { sb.entries.value = list; newProject(list, { name: "Launch", enter: true }); };

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers();
  winW.value = 1600; layoutMode.value = "shell"; layout.value = emptyLayout();
  apps.value = [app(N, "Notes"), board()];
  contexts.value = { active: { workspace: "local:me" }, local: [{ id: "local:me", name: "Personal" }], accounts: [] } as never;
  pendingRequests.value = []; recents.value = []; sb.entries.value = [];
  projectsState.value = emptyProjects(); projectsLocked.value = false; labProjects.value = true; leaveProject(); resetHomeWorkForTests();
  said = {}; asked = [];
  vi.spyOn(api, "invoke").mockImplementation(async (r) => {
    asked.push(r);
    const tasks = await must(said[(r.input as { back: { noteId: string } }).back.noteId]);
    return { status: "ok", invocation: "i", output: { tasks, total: tasks.length, done: 0 } };
  });
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  leaveProject(); labProjects.value = false; presenting.value = false; apps.value = []; contexts.value = null; layout.value = emptyLayout();
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

it("lists the open tasks above the cards, says how much is done, and a press opens the task in Board", async () => {
  project(note("a"), note("b", { title: "Launch notes" }));
  said = { a: [task("1"), task("2", { done: true })], b: [task("1", { assignee: "Priya" })] };
  show();
  expect(section()).toBeNull();
  await wait();
  expect([...root.querySelectorAll<HTMLElement>("[data-home]")].map((s) => s.dataset.home)).toEqual(["work", "project", "apps"]);
  expect(section()?.querySelector("h3")?.textContent).toBe("Work on these");
  expect(section()?.querySelector(".hw-mark")?.textContent).toBe("1 of 2 done");
  expect(pieces()).toEqual([true, false]);
  expect(section()?.querySelector(".hw-line")?.getAttribute("aria-hidden")).toBe("true");
  expect(rows().map((r) => [...r.querySelectorAll(".home-row-text > span")].map((x) => x.textContent))).toEqual([["Task 1", "In review · Priya · for Launch notes and 1 more"]]);
  expect(asked[0]).toEqual({ action: ASK, input: { from: "notes", back: { noteId: "b" } }, context: { workspace: "local:me" } });
  act(() => { rows()[0]?.click(); });
  expect(layout.value.items).toMatchObject([{ appId: T, params: { task: "1", taskId: "1" } }]);
});

it("the keyboard: the arrows reach the tasks, and Show more opens the rest and keeps the focus", async () => {
  project(note("a"));
  said = { a: Array.from({ length: 7 }, (_, i) => task(`${i}`)) };
  show(); await wait();
  expect(rows()).toHaveLength(4);
  const more = must(section()?.querySelector<HTMLButtonElement>(".hw-more"));
  expect([more.textContent, more.getAttribute("aria-expanded")]).toEqual(["Show 3 more", "false"]);
  act(() => { more.focus(); more.click(); });
  expect([rows().length, document.activeElement, more.textContent]).toEqual([7, more, "Show fewer"]);
  const all = [...root.querySelectorAll<HTMLElement>(".home-row, .home-app")];
  all.forEach((el, i) => { vi.spyOn(el, "getBoundingClientRect").mockReturnValue(new DOMRect(0, i * 30, 100, 30)); });
  rows()[0]?.focus();
  const key = (k: string) => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); return document.activeElement; };
  expect(key("ArrowDown")).toBe(rows()[1]);
  rows()[6]?.focus();
  expect(key("ArrowDown")?.closest("[data-home]")?.getAttribute("data-home")).toBe("project");
});

it("only the head when all is done, one bar for a lot of tasks, and nothing when nothing is linked", async () => {
  project(note("a"));
  said = { a: [task("1", { done: true }), task("2", { done: true })] };
  show(); await wait();
  expect(section()?.textContent).toBe("All 2 tasks done");
  expect([rows().length, pieces()]).toEqual([0, [true, true]]);
  said = { a: Array.from({ length: 25 }, (_, i) => task(`${i}`, { done: i < 5 })) };
  await wait(AGAIN_MS); act(() => { window.dispatchEvent(new Event("focus")); }); await wait();
  expect([pieces().length, section()?.querySelector<HTMLElement>(".hw-line")?.style.getPropertyValue("--done")]).toEqual([1, "20%"]);
  said = { a: [] };
  await wait(AGAIN_MS); act(() => { window.dispatchEvent(new Event("focus")); }); await wait();
  expect(section()).toBeNull();
});

it("asks four at a time, again only after a minute or for something new, and never about a private thing", async () => {
  const list = ["a", "b", "c", "d", "e", "f"].map((i) => note(i));
  project(...list);
  let answer: (t: object[]) => void = () => {};
  said = Object.fromEntries(list.map((n) => [n.id, new Promise<object[]>((ok) => { const was = answer; answer = (t) => { was(t); ok(t); }; })]));
  act(() => { sb.entries.value = list.map((n) => (n.id === "f" ? { ...n, private: true } : n)); });
  show(); await wait();
  expect(ids()).toEqual(["e", "d", "c", "b"]);
  answer([task("1")]); await wait();
  expect(ids()).toEqual(["e", "d", "c", "b", "a"]);
  await wait(AGAIN_MS - 1); act(() => { window.dispatchEvent(new Event("focus")); }); await wait();
  expect(asked).toHaveLength(5);
  await wait(1); act(() => { window.dispatchEvent(new Event("focus")); }); await wait();
  expect(asked).toHaveLength(10);
  act(() => { sb.entries.value = list; }); await wait();
  expect(ids()).toContain("f");
});

it("shows what has answered after 1.2 seconds, and a refusal or silence only adds nothing", async () => {
  project(note("slow"), note("no"), note("a"));
  said = { a: [task("1")], slow: new Promise(() => {}), no: Promise.reject(new Error("no")) };
  show(); await wait(SHOW_BY_MS - 1);
  expect(section()).toBeNull();
  await wait(1);
  expect(rows()).toHaveLength(1);
  await wait(3000);
  expect(rows()).toHaveLength(1);
  expect(root.querySelector("[role=alert]")).toBeNull();
});

it("does not come in while the focus is in the cards; it is there on the next visit", async () => {
  project(note("a"));
  said = { a: [task("1")] };
  show();
  must(root.querySelector<HTMLButtonElement>('[data-home="project"] .home-row')).focus();
  await wait();
  expect([asked.length, section()]).toEqual([1, null]);
  act(() => render(null, root));
  show();
  expect(rows()).toHaveLength(1);
});

it("asks and shows nothing without Board, or while presenting", async () => {
  said = { a: [task("1")] };
  apps.value = [app(N, "Notes"), app(T, "Board")];
  project(note("a"));
  show(); await wait();
  act(() => { presenting.value = true; apps.value = [app(N, "Notes"), board()]; }); await wait();
  expect([asked.length, section()]).toEqual([0, null]);
  act(() => { presenting.value = false; }); await wait();
  expect(section()).not.toBeNull();
  act(() => { presenting.value = true; });
  expect(root.textContent).not.toContain("Task 1");
});
