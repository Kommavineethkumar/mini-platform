// @vitest-environment happy-dom
// The home page while the window is in a project (labs.projects): the project in place of the greeting, its part of "Right now" and
// its things by app; each row does what its row in the sidebar does; what is started here goes in the project; and with the switch
// off, outside a project, or while someone else may be looking, the page is the one it always was.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { presenting } from "../state/audience";
import { labProjects } from "../state/labSignals";
import { emptyLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { emptyProjects } from "../state/projects";
import { currentProject, editProject, enterLoose, enterProject, leaveProject, newProject, projects, projectsLocked, projectsState, toggleProjectApp } from "../state/projectsStore";
import { now } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import { apps, contexts, layout, pendingRequests, recents, winW } from "../state/store";
import { must } from "../testSupport";
import { Panes } from "./Panes";

const sb = vi.hoisted(() => ({ entries: null as unknown as { value: SbEntry[] }, command: vi.fn(async () => undefined), create: vi.fn(async () => undefined), make: vi.fn(async () => undefined), chat: vi.fn(), terminal: vi.fn(async () => true) }));
vi.mock("../state/sidebar", async (orig) => {
  const { signal } = await import("@preact/signals");
  sb.entries = signal<SbEntry[]>([]);
  return { ...(await orig<Record<string, unknown>>()), entries: sb.entries, wireSidebar: () => undefined };
});
vi.mock("./sidebar/commands", async (orig) => ({ ...(await orig<Record<string, unknown>>()), sidebarCommand: sb.command, sidebarCreate: sb.create }));
vi.mock("./palette/makeRun", async (orig) => ({ ...(await orig<Record<string, unknown>>()), runMake: sb.make }));
vi.mock("./sidebar/projectAsk", async (orig) => ({ ...(await orig<Record<string, unknown>>()), startChat: sb.chat }));
vi.mock("./sidebar/projectSetup", async (orig) => ({ ...(await orig<Record<string, unknown>>()), startTerminal: sb.terminal }));
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));

const NOW = new Date(2026, 11, 9, 14, 0).getTime();
const A = "dev.mini.agent", N = "dev.mini.notes", B = "dev.mini.browser", T = "dev.mini.terminal";
const app = (id: string, name: string, category = "productivity") => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, category, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const tab = (id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, url: `https://${id}.test/`, lastActiveAt: NOW - 60_000, ...x });
const note = (id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId: N, id, kind: "item", title: `Note ${id}`, lastActiveAt: NOW - 5 * 60_000, ...x });
const chat = (id: string): SbEntry => ({ appId: A, id, kind: "chat", title: `Chat ${id}`, lastActiveAt: NOW });
const run = (id: string, parentId: string): SbEntry => ({ appId: A, id: `run:${id}`, kind: "run", title: "Working…", subtitle: `Task ${id}`, parentId, lastActiveAt: NOW, state: { agent: true, loading: true } });
const request = { id: "q1", kind: "action", actor: { kind: "agent", runId: "x", appId: A }, summary: "Delete the old checklist", detail: {}, risk: "low", status: "pending", limits: {}, createdAt: NOW - 60_000, expiresAt: NOW + 3_600_000, routedTo: "user" };

let root: HTMLElement;
const show = () => act(() => render(h(Panes, {}), root));
const sections = () => [...root.querySelectorAll<HTMLElement>("[data-home]")].map((s) => s.dataset.home);
const rows = (sel: string) => [...root.querySelectorAll<HTMLButtonElement>(`${sel} .home-row`)];
const titles = (sel: string) => rows(sel).map((r) => r.querySelector(".home-row-title")?.textContent);
const card = (id: string) => `.home-card[data-app="${id}"]`;
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);
const press = (el: HTMLElement | undefined | null) => act(() => { must(el, "control").click(); });

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  now.value = NOW;
  winW.value = 1600; layoutMode.value = "shell"; layout.value = emptyLayout();
  apps.value = [app(A, "Agent", "agent"), app("x.board", "Board"), app(N, "Notes"), app(B, "Browser")];
  contexts.value = null; pendingRequests.value = []; recents.value = []; sb.entries.value = [];
  projectsState.value = emptyProjects(); projectsLocked.value = false; labProjects.value = true; leaveProject();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  leaveProject(); labProjects.value = false; presenting.value = false; apps.value = []; sb.entries.value = []; contexts.value = null;
  vi.useRealTimers(); vi.clearAllMocks(); vi.unstubAllGlobals();
});

it("is the project's page: its name, what is in it, and its things by app in place of where to pick up", () => {
  sb.entries.value = [tab("a"), tab("b"), note("n"), note("other")];
  newProject([tab("a"), tab("b"), note("n")], { name: "Trip", enter: true });
  show();
  expect(root.querySelector("h2")?.textContent).toBe("Trip");
  expect(root.querySelector(".home-about")?.textContent).toBe("2 pages, 1 in Notes");
  expect(sections()).toEqual(["project", "apps"]);
  expect([...root.querySelectorAll<HTMLElement>(".home-card")].map((c) => [c.dataset.app, c.style.getPropertyValue("--share"), c.hasAttribute("data-wide")])).toEqual([[B, "67%", true], [N, "33%", false]]);
  expect(titles(card(N))).toEqual(["Note n"]);
  expect(rows(card(B))[0]?.querySelector(".home-row-sub")?.textContent).toBe("Open");
  expect(rows(card(N))[0]?.querySelector(".home-row-sub")?.textContent).toBe("5 min ago");
  // The project's own apps come first; what it is for takes the line once it is written.
  expect([...root.querySelectorAll(".home-app-name")].map((e) => e.textContent)).toEqual(["Browser", "Notes", "Agent", "Board", "Library"]);
  act(() => { editProject(must(currentProject.value).id, { about: "A week in Lisbon" }); });
  expect(root.querySelector(".home-about")?.getAttribute("title")).toBe("A week in Lisbon");
});

it("stays the home page it was with the switch off, outside a project, in Not in a project, and while presenting", () => {
  sb.entries.value = [note("n")];
  const id = must(newProject([note("n")], { name: "Trip", enter: true }));
  show();
  const usual = () => { expect(root.querySelector("h2")?.textContent).toBe("Good afternoon"); expect(root.querySelector(".home-project, .home-start, .home-card")).toBeNull(); };
  act(() => { presenting.value = true; }); usual();
  expect(root.textContent).not.toMatch(/Trip|Note n/);
  act(() => { presenting.value = false; });
  expect(root.querySelector("h2")?.textContent).toBe("Trip");
  act(() => { labProjects.value = false; }); usual();
  expect(sections()).toEqual(["recent", "apps"]);
  act(() => { labProjects.value = true; enterLoose(); }); usual();
  act(() => { enterProject(id); });
  expect(root.querySelector("h2")?.textContent).toBe("Trip");
});

it("Right now is the project's, with every request, and says how many are elsewhere; that press leaves the project", () => {
  sb.entries.value = [chat("c1"), run("r1", "c1"), run("r2", "c2"), run("r3", "c3")];
  pendingRequests.value = [request as never];
  newProject([chat("c1")], { name: "Trip", enter: true });
  show();
  expect(titles("[data-home=now]")).toEqual(["Delete the old checklist", "Task r1"]);
  press(button("2 more outside this project"));
  expect(currentProject.value).toBeNull();
  expect(titles("[data-home=now]")).toHaveLength(4);
});

it("a row does what its row in the sidebar does, open or not, and an open one has its menu", () => {
  sb.entries.value = [note("n", { actions: [{ id: "pin", label: "Pin note" }] })];
  newProject([note("n"), note("gone")], { name: "Trip", enter: true });
  show();
  expect(titles(card(N))).toEqual(["Note n", "Note gone"]);
  for (const r of rows(card(N))) press(r);
  expect(sb.command.mock.calls).toEqual([[expect.objectContaining({ id: "n", lastActiveAt: NOW - 300_000 }), "activate"], [expect.objectContaining({ id: "gone" }), "activate"]]);
  act(() => { rows(card(N))[0]?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })); });
  expect(document.body.textContent).toContain("Pin note");
});

it("a long card shows its first things and opens the rest in place", () => {
  const all = ["a", "b", "c", "d", "e", "f", "g"].map((i) => tab(i));
  sb.entries.value = all;
  newProject(all, { name: "Trip", enter: true });
  show();
  expect(rows(card(B))).toHaveLength(5);
  const more = button("Show 2 more");
  press(more);
  expect(rows(card(B))).toHaveLength(7);
  expect(more?.getAttribute("aria-expanded")).toBe("true");
});

it("an empty project says what to do, and starts only what is here; a note made from it goes in", () => {
  apps.value = [app(N, "Notes")];
  newProject([], { name: "Trip", enter: true });
  show();
  expect(root.querySelector(".home-none")?.textContent).toMatch(/^Nothing in it yet/);
  expect(sections()).toEqual(["apps"]);
  expect([...root.querySelectorAll(".home-start button")].map((b) => b.textContent)).toEqual(["New note"]);
  press(button("New note"));
  expect(sb.create).toHaveBeenCalledWith(N);
  act(() => { sb.entries.value = [note("made")]; });
  expect(titles(card(N))).toEqual(["Note made"]);
});

it("starts a chat and a tab, and a terminal in place of the note where the project has a folder", async () => {
  apps.value = [app(A, "Agent", "agent"), app(N, "Notes"), app(B, "Browser"), app(T, "Terminal")];
  const id = must(newProject([], { name: "Trip", enter: true }));
  show();
  const starts = () => [...root.querySelectorAll(".home-start button")].map((b) => b.textContent);
  expect(starts()).toEqual(["New chat", "New note", "New tab"]);
  press(button("New tab"));
  await vi.waitFor(() => expect(sb.make).toHaveBeenCalledWith({ make: "tab" }), { timeout: 4000 }); // its code loads on the press
  act(() => { sb.entries.value = [tab("made")]; });
  expect(currentProject.value?.items.map((i) => i.id)).toEqual(["made"]);
  act(() => { editProject(id, { env: { kind: "development", folder: "/work/trip", vars: [], setup: [] } }); });
  expect(starts()).toEqual(["New chat", "New terminal", "New tab"]);
  press(button("New chat"));
  expect(sb.chat).toHaveBeenCalledWith(expect.objectContaining({ id }));
  press(button("New terminal"));
  expect(sb.terminal).toHaveBeenCalledWith(expect.objectContaining({ id }), expect.objectContaining({ folder: "/work/trip" }));
});

it("a team's project nothing was put in yet takes what is made from its page", () => {
  contexts.value = { active: { account: "a1", org: "a1/o1", workspace: "a1/w2" }, local: [], accounts: [{ id: "a1", user: { id: "u", name: "V" }, orgs: [{ id: "a1/o1", name: "Acme", role: "member", workspaces: [{ id: "a1/w2", name: "Design", projects: [{ id: "a1/p1", name: "Launch" }] }] }] }] } as never;
  enterProject(must(projects.value[0]).id);
  show();
  expect(root.querySelector("h2")?.textContent).toBe("Launch");
  press(button("New note"));
  act(() => { sb.entries.value = [note("made")]; });
  expect(currentProject.value).toMatchObject({ name: "Launch", items: [{ id: "made" }] });
});

it("the page follows to another project and keeps the question being typed, with its focus", () => {
  newProject([note("n")], { name: "Trip", enter: true });
  const work = must(newProject([note("w")], { name: "Work" }));
  show();
  const input = must(root.querySelector<HTMLTextAreaElement>(".home-ask-input"));
  input.focus();
  act(() => { input.value = "Plan"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  act(() => { enterProject(work); });
  expect(root.querySelector("h2")?.textContent).toBe("Work");
  expect(titles(card(N))).toEqual(["Note w"]);
  expect(document.activeElement).toBe(input);
  expect(root.querySelector<HTMLTextAreaElement>(".home-ask-input")?.value).toBe("Plan");
});

it("coming into a project leaves the focus in the sidebar, and Show everything hands it to the page", async () => {
  const id = must(newProject([note("n")], { name: "Trip" }));
  show();
  // happy-dom has no layout, and only what is drawn can take the focus.
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([new DOMRect(0, 0, 10, 10)] as never);
  const side = document.body.appendChild(document.createElement("button"));
  side.focus();
  act(() => { enterProject(id); });
  expect(document.activeElement).toBe(side);
  side.remove();
  const out = must(button("Show everything"));
  out.focus();
  press(out);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(root.querySelector("h2")?.textContent).toBe("Good afternoon");
  expect(root.querySelector(".home")?.contains(document.activeElement)).toBe(true);
  vi.restoreAllMocks();
});

it("the arrow keys walk the cards", () => {
  sb.entries.value = [tab("a"), tab("b"), note("n")];
  newProject([tab("a"), tab("b"), note("n")], { name: "Trip", enter: true });
  show();
  const at = (el: Element | undefined, left: number, top: number) => vi.spyOn(must(el), "getBoundingClientRect").mockReturnValue(new DOMRect(left, top, 100, 30));
  const [a, b] = rows(card(B)), [n] = rows(card(N));
  at(root.querySelector(".home-ask-input") ?? undefined, 0, 0);
  root.querySelectorAll(".home-app").forEach((el, i) => { at(el, i * 100, 300); });
  at(a, 0, 100); at(b, 0, 130); at(n, 200, 130);
  const key = (k: string) => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); return document.activeElement; };
  a?.focus();
  expect(key("ArrowDown")).toBe(b);
  expect(key("ArrowRight")).toBe(n);
  expect(key("ArrowLeft")).toBe(b);
  expect(key("ArrowUp")).toBe(a);
  n?.focus();
  expect(key("ArrowDown")?.className).toBe("home-app");
});

it("apps put in by hand come first too", () => {
  const id = must(newProject([], { name: "Trip", enter: true }));
  act(() => { toggleProjectApp(id, "x.board"); });
  show();
  expect(root.querySelector(".home-app-name")?.textContent).toBe("Board");
});
