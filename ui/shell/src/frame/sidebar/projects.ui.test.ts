// @vitest-environment happy-dom
// Projects in the sidebar (labs.projects, off by default; docs/design/projects.md): off it draws and keeps nothing; on, a row
// goes into a project by drag, by P and from its menu, the sidebar becomes the project, and nothing is ever closed by it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { labProjectEvents, labProjects } from "../../state/labSignals";
import { addToProject, currentProject, enterProject, envSheet, expectMade, leaveProject, newProject, openEnvSheet, pairSheet, pairUp, projectPick, projects, projectsKey, projectsLocked, projectsState, saveEnvironment } from "../../state/projectsStore";
import { emptyProjects } from "../../state/projects";
import { presenting } from "../../state/audience";
import { apps, boot, contexts, focusedId, layout, toasts } from "../../state/store";
import { folded, sidebarEntries, sidebarLayout } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { paletteCommands, runCommand } from "../commands";
import { Sidebar } from "../Sidebar";
import { handToView, sidebarCommand, sidebarCreate } from "./commands";
import { openProjectBoard } from "./projectBoard";
import { ProjectPickMount } from "./ProjectPanels";
import { ProjectAsksMount } from "./ProjectAsks";
import { EnvironmentSheetMount } from "./ProjectEnvironment";
import { sbDrag, sbDragAll } from "./dnd";
import { api } from "../../api/client";

const runMake = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../palette/makeRun", () => ({ runMake }));
vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null), sidebarCreate: vi.fn(), handToView: vi.fn(async () => null) }));
const B = "dev.mini.browser", N = "dev.mini.notes", TERM = "dev.mini.terminal", AGENT = "dev.mini.agent";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"], default: "pane" }] } }) as never;
const tab = (id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, url: `https://${id}.test/`, ...x });
const note = (id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId: N, id, kind: "item", title: `Note ${id}`, ...x });
const tree = (active: object, team: { id: string; name: string }[] = []) => ({ active, local: [{ id: "local:w1", name: "Personal" }], accounts: [{ id: "a1", user: { name: "V" }, orgs: [{ role: "member", id: "a1/o1", name: "Acme", workspaces: [{ id: "a1/w2", name: "Design", projects: team }] }] }] }) as never;

let root: HTMLElement;
const draw = () => act(() => render(h("div", {}, h(Sidebar, {} as never), h(ProjectPickMount, {})), root));
const $ = <T extends HTMLElement>(s: string) => root.querySelector<T>(s) ?? document.querySelector<T>(s);
const press = (el: Element | null | undefined) => act(() => { if (!el) throw new Error("not there"); (el as HTMLElement).click(); });
const saved = (ws = "local:w1") => JSON.parse(localStorage.getItem(projectsKey(ws)) ?? "null") as { projects: { name: string; items: { id: string }[] }[] } | null;
const rows = (sel: string) => [...root.querySelectorAll(`${sel} .sb-r .t`)].map((e) => e.textContent);

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  root = document.createElement("div"); document.body.appendChild(root);
  boot.value = { state: "ready" } as never;
  contexts.value = tree({ workspace: "local:w1" });
  apps.value = [app(B, "Browser"), app(N, "Notes")];
  layout.value = { mode: 1, items: [] }; focusedId.value = null; folded.value = new Set(); sidebarLayout.value = "browser";
  projectsState.value = emptyProjects(); projectsLocked.value = false; leaveProject();
  sidebarEntries.value = [tab("a"), tab("b"), note("n")];
  labProjects.value = true;
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  projectPick.value = null; envSheet.value = null; pairSheet.value = null; labProjects.value = false; presenting.value = false; toasts.value = []; sbDrag.value = null; sbDragAll.value = [];
  sidebarEntries.value = []; contexts.value = null; vi.unstubAllGlobals(); vi.clearAllMocks(); vi.mocked(sidebarCommand).mockImplementation(async () => null);
});

describe("with the switch off", () => {
  it("draws nothing, offers nothing, and keeps what was saved", () => {
    newProject([tab("a")], { name: "Trip", enter: true });
    const was = localStorage.getItem(projectsKey("local:w1"));
    labProjects.value = false;
    draw();
    expect($(".pj-shelf")).toBeNull();
    expect($(".pj-head")).toBeNull();
    expect(paletteCommands().filter((c) => c.name.startsWith("projects.") && c.available())).toEqual([]);
    const row = root.querySelector<HTMLElement>(`[data-entry="${keyOf(tab("a"))}"] .sb-r`);
    act(() => { row?.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true })); });
    expect(projectPick.value).toBeNull();
    act(() => { sidebarEntries.value = [tab("a", { title: "Renamed" })]; });
    expect(localStorage.getItem(projectsKey("local:w1"))).toBe(was);
    labProjects.value = true;
    expect(projects.value.map((p) => p.name)).toEqual(["Trip"]);
  });
});

describe("making and filling a project", () => {
  it("starts from the shelf, goes in at once and asks for its name", () => {
    draw();
    press($(".pj-first .sb-r"));
    expect(currentProject.value?.name).toBe("Untitled project");
    const field = $<HTMLInputElement>(".pj-rename");
    if (!field) throw new Error("no name field");
    act(() => { field.value = "  Lisbon   in March "; field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect($(".pj-name")?.textContent).toBe("Lisbon in March");
    expect(saved()?.projects[0]?.name).toBe("Lisbon in March");
  });

  it("P on a row asks which project, and a press puts it in with an Undo", () => {
    newProject([], { name: "Trip" });
    draw();
    act(() => { root.querySelector(`[data-entry="${keyOf(note("n"))}"] .sb-r`)?.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true })); });
    press([...document.querySelectorAll("[role=menuitem]")].find((e) => e.textContent?.includes("Trip")));
    expect(saved()?.projects[0]?.items.map((i) => i.id)).toEqual(["n"]);
    expect(projectPick.value).toBeNull();
    act(() => { toasts.value.at(-1)?.onAction?.(); });
    expect(saved()?.projects[0]?.items).toEqual([]);
  });

  it("a row dropped on a project goes in, and a private one is not even taken", () => {
    newProject([], { name: "Trip" });
    draw();
    const drop = () => act(() => { $(".pj-row")?.dispatchEvent(new Event("ondrop" in root ? "drop" : "Drop", { bubbles: true, cancelable: true })); });
    act(() => { sbDrag.value = tab("p", { private: true }); sbDragAll.value = [tab("p", { private: true }), { appId: B, id: "q", kind: "tab", title: "Private tab", subtitle: "Private" }]; });
    drop();
    expect(saved()?.projects[0]?.items).toEqual([]);
    act(() => { sbDrag.value = tab("a"); sbDragAll.value = [tab("a"), tab("b")]; });
    drop();
    expect(saved()?.projects[0]?.items.map((i) => i.id)).toEqual(["a", "b"]);
    expect(localStorage.getItem(projectsKey("local:w1"))).not.toContain("Private");
  });
});

describe("in a project", () => {
  it("the sidebar is the project: its things by app, open or not, and the way back", () => {
    newProject([tab("a"), note("n")], { name: "Trip", enter: true });
    sidebarEntries.value = [tab("a"), tab("b")];
    draw();
    expect($(".pj-shelf")).toBeNull();
    expect(rows(".pj-list")).toEqual(["Page a", "Note n"]);
    expect($(".pj-kept .sb-r")?.getAttribute("aria-label")).toBe("Note n, not open");
    press($(".pj-kept .sb-r"));
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ appId: N, id: "n" }), "activate");
    press($(".pj-back"));
    expect(currentProject.value).toBeNull();
    expect(rows(".pj-row:not(.pj-loose)")).toEqual(["Trip"]);
  });

  it("offers what is in front and what was opened since, and adds it only on a press", () => {
    newProject([tab("a")], { name: "Trip", enter: true });
    draw();
    act(() => { sidebarEntries.value = [tab("a"), tab("b"), tab("c", { openedAt: Date.now() + 5 })]; });
    expect(rows(".pj-offer")).toEqual(["Page c"]);
    expect(saved()?.projects[0]?.items.map((i) => i.id)).toEqual(["a"]);
    press($(".pj-offer .pj-put"));
    expect(saved()?.projects[0]?.items.map((i) => i.id)).toEqual(["a", "c"]);
    expect($(".pj-offer")).toBeNull();
  });

  it("an offered row's menu opens with Shift+F10", () => {
    newProject([tab("a")], { name: "Trip", enter: true });
    draw();
    act(() => { sidebarEntries.value = [tab("a"), tab("c", { openedAt: Date.now() + 5 })]; });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    act(() => { $(".pj-offer .sb-r")?.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true })); });
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
  });

  it("something made from inside it goes in once it has a page", () => {
    const id = newProject([tab("a")], { name: "Trip", enter: true });
    if (!id) throw new Error("no project");
    expectMade(id, B);
    act(() => { sidebarEntries.value = [tab("a"), { appId: B, id: "new", kind: "tab", title: "New tab" }]; });
    expect(saved()?.projects[0]?.items).toHaveLength(1);
    act(() => { sidebarEntries.value = [tab("a"), tab("new")]; });
    expect(saved()?.projects[0]?.items.map((i) => i.id)).toEqual(["a", "new"]);
    act(() => { sidebarEntries.value = [tab("a"), tab("new"), tab("later")]; });
    expect(saved()?.projects[0]?.items).toHaveLength(2);
  });

  it("does not say the names of closed things while presenting", () => {
    newProject([note("n")], { name: "Trip", enter: true });
    sidebarEntries.value = [];
    presenting.value = true;
    draw();
    expect(rows(".pj-list")).toEqual(["An item"]);
    expect(root.querySelector(".pj-list")?.innerHTML).not.toContain("Note n");
  });

  it("lists the projects it may ask, and takes a yes back", () => {
    newProject([note("n")], { name: "Budget" });
    newProject([tab("a")], { name: "Trip", enter: true });
    act(() => render(h("div", {}, h(Sidebar, {} as never), h(ProjectAsksMount, {})), root));
    const item = () => [...document.querySelectorAll("[role=menuitem]")].find((e) => e.textContent?.startsWith("Can ask"));
    press($('[aria-label="More for Trip"]'));
    expect(item()).toBeUndefined();
    const id = (name: string) => projects.value.find((p) => p.name === name)?.id ?? "";
    act(() => { pairUp(id("Trip"), id("Budget"), true); });
    expect(item()?.textContent).toBe("Can ask 1 project…");
    press(item());
    act(() => { presenting.value = true; });
    expect($(".pj-pairs")).toBeNull();
    act(() => { presenting.value = false; });
    press($('[aria-label="Stop Trip and Budget asking each other"]'));
    expect($(".pj-pairs")).toBeNull();
    expect(localStorage.getItem(projectsKey("local:w1"))).not.toContain("asks");
    expect(projects.value).toHaveLength(2);
  });

  it("taking out and deleting close nothing, and can be undone", () => {
    newProject([tab("a"), note("n")], { name: "Trip", enter: true });
    draw();
    press($('[aria-label="More for Trip"]'));
    press([...document.querySelectorAll("[role=menuitem]")].find((e) => e.textContent?.includes("Delete project")));
    expect(projects.value).toEqual([]);
    expect(sidebarCommand).not.toHaveBeenCalled();
    act(() => { toasts.value.at(-1)?.onAction?.(); });
    expect(saved()?.projects.map((p) => [p.name, p.items.length])).toEqual([["Trip", 2]]);
  });
});

describe("on a board", () => {
  const C = "dev.mini.canvas", BOARD = "canvas.copy.b1";
  const rowsNow = () => [...document.querySelectorAll("[role=menuitem]")].map((e) => e.textContent ?? "");
  const openMenu = () => press($('[aria-label="More for Trip"]'));
  const closeMenu = () => act(() => { document.querySelector("[role=menu]")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  const has = async (words: string) => { openMenu(); const r = rowsNow().some((t) => t.startsWith(words)); closeMenu(); await act(async () => { await new Promise((ok) => setTimeout(ok, 0)); }); return r; };
  /** Canvas answers with this board; what it was handed is kept. */
  const canvasMakes = (board: unknown) => { const handed: unknown[] = []; vi.mocked(handToView).mockImplementation(async (_app, _name, args) => { const a = args({} as never); handed.push(a); return a ? { board } : null; }); return handed; };
  beforeEach(() => { apps.value = [app(B, "Browser"), app(N, "Notes"), app(C, "Canvas")]; vi.mocked(sidebarCommand).mockResolvedValue(null); });

  it("is offered only with Canvas here, something in the project, and nobody else looking", async () => {
    newProject([tab("a")], { name: "Trip", enter: true });
    draw();
    const palette = () => paletteCommands().filter((c) => c.name === "projects.board" && c.available()).map((c) => c.title);
    expect(await has("Lay out on a board")).toBe(true);
    expect(palette()).toEqual(["Lay out Trip on a board"]);
    openMenu();
    expect(rowsNow().length).toBeLessThanOrEqual(10);
    closeMenu();
    for (const [off, on] of [
      [() => { presenting.value = true; }, () => { presenting.value = false; }],
      [() => { apps.value = [app(B, "Browser"), app(N, "Notes")]; }, () => { apps.value = [app(B, "Browser"), app(N, "Notes"), app(C, "Canvas")]; }],
      [() => { apps.value = [app(B, "Browser"), { ...(app(C, "Canvas") as object), enabled: false } as never]; }, () => { apps.value = [app(B, "Browser"), app(N, "Notes"), app(C, "Canvas")]; }],
      [() => { projectsState.value = { ...projectsState.value, projects: projectsState.value.projects.map((p) => ({ ...p, items: [{ appId: C, id: BOARD, kind: "item", title: "Trip", addedAt: 1 }], board: BOARD })) }; }, () => {}],
    ] as const) {
      act(off);
      expect(await has("Lay out") || await has("Open its board")).toBe(false);
      expect(palette()).toEqual([]);
      await openProjectBoard(projectsState.value.projects[0]?.id ?? "");
      act(on);
    }
    expect(handToView).not.toHaveBeenCalled();
    expect(sidebarCommand).not.toHaveBeenCalled();
  });

  it("hands Canvas the names and addresses on the press, keeps the board it made and puts it in the project", async () => {
    const id = newProject([tab("a"), note("n")], { name: "Trip", enter: true });
    if (!id) throw new Error("no project");
    act(() => { projectsState.value = { ...projectsState.value, projects: projectsState.value.projects.map((p) => ({ ...p, about: "Four days", env: { kind: "research", guide: "Guide words", vars: [], setup: [] } as never })) }; });
    draw();
    const handed = canvasMakes(BOARD);
    openMenu();
    press([...document.querySelectorAll("[role=menuitem]")].find((e) => e.textContent?.startsWith("Lay out on a board")));
    await act(async () => { await Promise.resolve(); });
    expect(vi.mocked(handToView).mock.calls[0]?.slice(0, 2)).toEqual([C, "project.board.lay"]);
    expect(handed).toEqual([{ name: "Trip", about: "Four days", things: [{ app: B, appName: "Browser", kind: "tab", id: "a", title: "Page a", url: "https://a.test/" }, { app: N, appName: "Notes", kind: "item", id: "n", title: "Note n" }] }]);
    expect(projects.value[0]).toMatchObject({ board: BOARD, items: [{ id: "a" }, { id: "n" }, { appId: C, id: BOARD, title: "Trip" }] });
    expect(JSON.parse(localStorage.getItem(projectsKey("local:w1")) ?? "null").projects[0].board).toBe(BOARD);
    expect(await has("Open its board")).toBe(true);
    // From then on a press opens it, and nothing more is handed over.
    vi.mocked(sidebarCommand).mockResolvedValue({ opened: true });
    await act(() => openProjectBoard(id));
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ appId: C, id: BOARD }), "activate");
    expect(handed).toHaveLength(1);
  });

  it("makes it again only when Canvas says it is gone, in place of the old one, and once for two presses", async () => {
    const id = newProject([tab("a")], { name: "Trip", enter: true });
    if (!id) throw new Error("no project");
    const handed = canvasMakes(BOARD);
    await act(async () => { await Promise.all([openProjectBoard(id), openProjectBoard(id)]); });
    expect(handed).toHaveLength(1);
    await act(() => openProjectBoard(id)); // nobody answered: it may still be there
    expect(handed).toHaveLength(1);
    vi.mocked(sidebarCommand).mockResolvedValue({ opened: false });
    const again = canvasMakes("canvas.copy.b2");
    await act(() => openProjectBoard(id));
    expect(again).toHaveLength(1);
    expect(projects.value[0]).toMatchObject({ board: "canvas.copy.b2" });
    expect(projects.value[0]?.items.map((i) => i.id)).toEqual(["a", "canvas.copy.b2"]);
  });

  it("says nothing when the person starts presenting while Canvas opens, and takes only a board of their own for an answer", async () => {
    const id = newProject([tab("a")], { name: "Trip", enter: true });
    if (!id) throw new Error("no project");
    vi.mocked(handToView).mockImplementation(async (_app, _name, args) => { presenting.value = true; expect(args({} as never)).toBeNull(); return null; });
    await act(() => openProjectBoard(id));
    presenting.value = false;
    for (const bad of ["canvas", "canvas.session.abcdef", 4, undefined]) { canvasMakes(bad); await act(() => openProjectBoard(id)); }
    expect(projects.value[0]).not.toHaveProperty("board");
    expect(projects.value[0]?.items).toHaveLength(1);
  });
});

describe("workspaces", () => {
  it("keeps the panel open while the first things go into a team's project", () => {
    contexts.value = tree({ account: "a1", org: "a1/o1", workspace: "a1/w2" }, [{ id: "p1", name: "Website" }]);
    draw();
    act(() => { sidebarEntries.value = [tab("a"), note("m")]; });
    act(() => enterProject("team:p1"));
    press($('.pj-title [aria-label^="Add to"]'));
    press(document.querySelectorAll(".pj-pick")[0]);
    press(document.querySelectorAll(".pj-pick")[1]);
    expect(document.querySelectorAll('.pj-pick[aria-pressed="true"]').length).toBe(2);
    expect(currentProject.value?.items.map((i) => i.id)).toEqual(["a", "m"]);
    expect(saved("a1/w2")?.projects.length).toBe(1);
  });

  it("each has its own, and a team's projects are there without being made", () => {
    newProject([tab("a")], { name: "Trip", enter: true });
    act(() => { contexts.value = tree({ account: "a1", org: "a1/o1", workspace: "a1/w2" }, [{ id: "p1", name: "Website" }]); });
    draw();
    expect(currentProject.value).toBeNull();
    expect(rows(".pj-row:not(.pj-loose)")).toEqual(["Website"]);
    // Looking at it keeps nothing; putting something in does, on this device only.
    act(() => enterProject("team:p1"));
    expect(saved("a1/w2")).toBeNull();
    act(() => { sidebarEntries.value = [tab("a"), note("m", { openedAt: Date.now() + 5 })]; });
    press($(".pj-offer .pj-put"));
    expect(saved("a1/w2")?.projects).toMatchObject([{ name: "Website", team: "p1", items: [{ id: "m" }] }]);
    expect(currentProject.value).toMatchObject({ name: "Website", team: "p1" });
    act(() => { contexts.value = tree({ workspace: "local:w1" }); });
    expect(projects.value.map((p) => p.name)).toEqual(["Trip"]);
  });

  it("leaves alone what a newer Mini saved", () => {
    const raw = '{"v":9,"projects":[{"x":1}]}';
    localStorage.setItem(projectsKey("a1/w2"), raw);
    act(() => { contexts.value = tree({ account: "a1", org: "a1/o1", workspace: "a1/w2" }); });
    draw();
    expect($(".pj-note")?.textContent).toContain("newer Mini");
    expect(newProject([], { name: "No" })).toBeNull();
    expect(localStorage.getItem(projectsKey("a1/w2"))).toBe(raw);
  });
});

it("the palette opens a project by name and leaves it", () => {
  newProject([tab("a")], { name: "Trip" });
  const open = paletteCommands().find((c) => c.title === "Open project: Trip");
  if (!open) throw new Error("no command");
  expect(open.sub).toBe("1 page");
  act(() => { runCommand(open.name); });
  expect(currentProject.value?.name).toBe("Trip");
  expect(paletteCommands().find((c) => c.name === "projects.leave")?.title).toBe("Leave Trip");
  act(() => { runCommand("projects.leave"); });
  expect(currentProject.value).toBeNull();
});

describe("a project's pages, the Agent, and things that are not open", () => {
  const opens = () => vi.mocked(sidebarCommand).mock.calls.filter((c) => c[1] === "action").map((c) => c[2] as { action: string; workspace: string; pages: { id: string }[]; front?: string; left: number });
  const more = () => { press($('.pj-title button[aria-haspopup="menu"]') ?? $('.pj-title [aria-label^="More"]')); return [...document.querySelectorAll<HTMLElement>("[role=menuitem]")]; };

  it("closes its open pages together and keeps them in it, but not a pinned one", async () => {
    newProject([tab("a"), tab("b"), tab("c", { pinned: true }), note("n")], { name: "Trip", enter: true });
    sidebarEntries.value = [tab("a"), tab("b"), tab("c", { pinned: true }), note("n")];
    draw();
    const item = more().find((e) => e.textContent?.includes("Close its 2 pages"));
    press(item);
    await act(async () => { await Promise.resolve(); });
    expect(vi.mocked(sidebarCommand).mock.calls.filter((c) => c[1] === "close").map((c) => c[0].id).sort()).toEqual(["a", "b"]);
    expect(saved()?.projects[0]?.items.map((i) => i.id)).toEqual(["a", "b", "c", "n"]);
  });

  it("offers its closed pages back in one press", () => {
    newProject([tab("a"), tab("b")], { name: "Trip", enter: true });
    sidebarEntries.value = [tab("b")];
    draw();
    expect(more().some((e) => e.textContent?.includes("Open its closed page"))).toBe(true);
    press([...document.querySelectorAll("[role=menuitem]")].find((e) => e.textContent?.includes("Open its closed page")));
    expect(opens()[0]?.pages.map((x) => x.id)).toEqual(["a"]);
  });

  const pick = () => $<HTMLButtonElement>(".pj-pickup");

  it("asks the Browser once for all its closed pages, from the line at the top of its pages, which goes once they are open", async () => {
    vi.mocked(sidebarCommand).mockResolvedValue({ ok: true, done: true });
    newProject([tab("a"), tab("b"), tab("c")], { name: "Trip", enter: true });
    sidebarEntries.value = [];
    draw();
    expect(pick()?.textContent).toBe("Open its 3 pages");
    await act(async () => { pick()?.click(); });
    expect(opens()).toEqual([{ action: "pages:open", workspace: "local:w1", left: 0, pages: ["a", "b", "c"].map((id) => ({ id, url: `https://${id}.test/`, title: `Page ${id}` })) }]);
    expect(layout.value.items.map((i) => i.appId)).toEqual([B]); // no Browser was open: it is, before it is asked
    expect(toasts.value).toEqual([]);
    act(() => { sidebarEntries.value = [tab("c")]; });
    expect(pick()?.textContent).toBe("Open its 2 closed pages");
    act(() => { sidebarEntries.value = [tab("b"), tab("c")]; });
    expect(pick()).toBeNull();
    act(() => { sidebarEntries.value = [tab("a"), tab("b"), tab("c")]; });
    expect(pick()).toBeNull();
  });

  it("opens one page as it was and in front, never by its address alone", async () => {
    vi.mocked(sidebarCommand).mockResolvedValue({ ok: true, done: true });
    newProject([tab("a"), note("n")], { name: "Trip", enter: true });
    sidebarEntries.value = [];
    draw();
    expect(pick()).toBeNull();
    await act(async () => { $<HTMLButtonElement>(".pj-kept .sb-r")?.click(); });
    expect(opens()).toMatchObject([{ front: "a", pages: [{ id: "a" }] }]);
    expect(layout.value.items.some((i) => (i as { params?: unknown }).params)).toBe(false);
  });

  it("asks again when the Browser was still starting, says so when it never answers, and stops at another workspace", async () => {
    newProject([tab("a"), tab("b")], { name: "Trip", enter: true });
    sidebarEntries.value = [];
    draw();
    vi.mocked(sidebarCommand).mockResolvedValue(null);
    await act(async () => { pick()?.click(); });
    expect(opens()).toHaveLength(2);
    expect(toasts.value.at(-1)?.text).toBe("Browser could not open those pages. Try again.");
    vi.mocked(sidebarCommand).mockClear(); toasts.value = [];
    vi.mocked(sidebarCommand).mockImplementation(async () => { contexts.value = tree({ account: "a1", org: "a1/o1", workspace: "a1/w2" }); return null; });
    await act(async () => { pick()?.click(); });
    expect(opens()).toHaveLength(1);
    expect(opens()[0]?.workspace).toBe("local:w1");
    expect(toasts.value).toEqual([]);
  });

  it("asks for sixty at most and says how many are left", async () => {
    vi.mocked(sidebarCommand).mockResolvedValue({ ok: true, done: true });
    newProject(Array.from({ length: 63 }, (_, i) => tab(`p${i}`)), { name: "Big", enter: true });
    sidebarEntries.value = [];
    draw();
    await act(async () => { pick()?.click(); });
    expect(opens()[0]?.pages).toHaveLength(60);
    expect(opens()[0]?.left).toBe(3);
  });

  it("is in the palette while there is a closed page, and not with the switch off", async () => {
    vi.mocked(sidebarCommand).mockResolvedValue({ ok: true, done: true });
    newProject([tab("a"), tab("b")], { name: "Trip", enter: true });
    const cmd = () => paletteCommands().find((c) => c.name === "projects.pages" && c.available());
    sidebarEntries.value = [tab("a"), tab("b")];
    expect(cmd()).toBeUndefined();
    sidebarEntries.value = [tab("b")];
    expect(cmd()?.title).toBe("Open the pages of Trip");
    await act(async () => { runCommand("projects.pages"); });
    expect(opens()[0]?.pages.map((x) => x.id)).toEqual(["a"]);
    labProjects.value = false;
    expect(cmd()).toBeUndefined();
  });

  it("offers the Agent only while nobody else may be looking", () => {
    newProject([tab("a")], { name: "Trip", enter: true });
    draw();
    const ask = () => { const on = more().some((e) => e.textContent?.includes("Ask the Agent")); act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); return on; };
    expect(ask()).toBe(false); // no Agent here
    act(() => { apps.value = [app(B, "Browser"), app(N, "Notes"), app("dev.mini.agent", "Agent")]; });
    expect(ask()).toBe(true);
    act(() => { presenting.value = true; });
    expect(ask()).toBe(false);
  });

  it("finds a note that is not open, adds it, and takes it out again", async () => {
    vi.spyOn(api, "actions").mockResolvedValue([]);
    const search = await import("../../state/crossSearch");
    const spy = vi.spyOn(search, "searchWorkspace").mockResolvedValue({ hits: [{ id: "note:z", kind: "note", title: "Ferry times", sub: "Notes", appId: N, ref: "z", hay: "" }], failed: [] } as never);
    newProject([tab("a")], { name: "Trip", enter: true });
    draw();
    press($('.pj-title button[aria-label^="Add"]'));
    const field = document.querySelector<HTMLInputElement>('[placeholder="Find a page, note, file or app"]');
    if (!field) throw new Error("no field");
    act(() => { field.value = "ferry"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    const hit = () => [...document.querySelectorAll<HTMLElement>(".pj-pick")].find((e) => e.textContent?.includes("Ferry times"));
    await vi.waitFor(() => { expect(hit()).toBeTruthy(); });
    press(hit());
    expect(saved()?.projects[0]?.items.map((i) => i.id)).toEqual(["a", "z"]);
    expect(hit()?.getAttribute("aria-pressed")).toBe("true");
    press(hit());
    expect(saved()?.projects[0]?.items.map((i) => i.id)).toEqual(["a"]);
    spy.mockRestore();
  });

  it("finds an event only with Events in projects on, says when it is, and drops it when someone may be looking", async () => {
    vi.spyOn(api, "actions").mockResolvedValue([]);
    const search = await import("../../state/crossSearch"), S = "dev.mini.schedule";
    const spy = vi.spyOn(search, "searchWorkspace").mockResolvedValue({ hits: [{ id: "event:e", kind: "event", title: "Ferry talk", sub: "Tomorrow at 9:30", appId: S, ref: "e1", hay: "" }], failed: [] } as never);
    newProject([], { name: "Trip", enter: true });
    draw();
    press($('.pj-title button[aria-label^="Add"]'));
    const field = document.querySelector<HTMLInputElement>('[placeholder="Find a page, note, file or app"]');
    if (!field) throw new Error("no field");
    act(() => { field.value = "ferry"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    const hit = () => [...document.querySelectorAll<HTMLElement>(".pj-pick")].find((e) => e.textContent?.includes("Ferry talk"));
    await vi.waitFor(() => { expect(spy).toHaveBeenCalledOnce(); });
    expect(spy.mock.calls[0]?.[4]?.has("event")).toBe(false);
    expect(hit()).toBeUndefined();
    act(() => { labProjectEvents.value = true; });
    await vi.waitFor(() => { expect(hit()?.textContent).toContain("Tomorrow at 9:30"); });
    await vi.waitFor(() => { expect(spy.mock.calls.at(-1)?.[4]?.has("event")).toBe(true); });
    press(hit());
    expect(saved()?.projects[0]?.items).toMatchObject([{ appId: S, id: "e1", title: "Ferry talk" }]);
    act(() => { presenting.value = true; });
    expect(hit()).toBeUndefined();
    act(() => { labProjectEvents.value = false; });
    spy.mockRestore();
  });

  it("finds a file once, under the app that opens it, and not when it is open above", async () => {
    vi.spyOn(api, "actions").mockResolvedValue([]);
    const F = "dev.mini.files", E = "dev.mini.editor";
    apps.value = [app(B, "Browser"), app(F, "Files"), app(E, "Editor")];
    sidebarEntries.value = [tab("a"), { appId: E, id: "docs/ferry-open.md", kind: "item", title: "ferry-open.md" }];
    const search = await import("../../state/crossSearch");
    const at = (kind: string, appId: string, ref: string) => ({ id: `${kind}:${ref}`, kind, title: ref.split("/").pop(), appId, ref });
    const spy = vi.spyOn(search, "searchWorkspace").mockResolvedValue({ hits: [at("recent", E, "docs/ferry.md"), at("file", F, "docs/ferry.md"), at("file", F, "docs/ferry-open.md")], failed: [] } as never);
    newProject([tab("a")], { name: "Trip", enter: true });
    draw();
    press($('.pj-title button[aria-label^="Add"]'));
    const field = document.querySelector<HTMLInputElement>('[placeholder="Find a page, note, file or app"]');
    if (!field) throw new Error("no field");
    act(() => { field.value = "ferry"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    const found = () => [...document.querySelectorAll<HTMLElement>(".pj-pick")].filter((e) => e.querySelector(".pj-where"));
    await vi.waitFor(() => { expect(found()).toHaveLength(1); });
    expect(found()[0]?.querySelector(".pj-where")?.textContent).toBe("docs · Files");
    press(found()[0]);
    expect(saved()?.projects[0]?.items.map((i) => i.id)).toEqual(["a", "open:docs/ferry.md"]);
    spy.mockRestore();
  });
});

describe("what is in no project", () => {
  it("is a place of its own, with or without projects, and a thing leaves it when it is put in one", () => {
    draw();
    expect($(".pj-loose .num")?.textContent).toBe("3"); // no project yet: everything is loose
    act(() => { newProject([tab("a")], { name: "Trip" }); });
    press($(".pj-loose .sb-r"));
    expect(currentProject.value).toBeNull();
    expect(rows(".pj-list")).toEqual(["Page b", "Note n"]);
    act(() => { sbDrag.value = note("n"); sbDragAll.value = [note("n")]; });
    act(() => { $(".pj-chip")?.dispatchEvent(new Event("ondrop" in root ? "drop" : "Drop", { bubbles: true, cancelable: true })); });
    expect(rows(".pj-list")).toEqual(["Page b"]);
    act(() => { addToProject(projects.value[0]?.id ?? "", [tab("b")]); });
    expect($(".pj-list")?.textContent).toContain("Everything is in a project.");
    press($(".pj-back"));
    expect($(".pj-shelf")).not.toBeNull();
  });
});

describe("the environment of a project", () => {
  const button = (words: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === words);
  const drawAll = () => act(() => render(h("div", {}, h(Sidebar, {} as never), h(EnvironmentSheetMount, {})), root));
  it("is asked for once there is something in it, never of a team's project, and Not now ends it", () => {
    newProject([], { name: "Trip", enter: true });
    drawAll();
    expect($(".pj-ask")).toBeNull();
    act(() => { addToProject(currentProject.value?.id ?? "", [tab("a")]); });
    expect($(".pj-ask")).not.toBeNull();
    press(button("Not now"));
    expect($(".pj-ask")).toBeNull();
    expect(currentProject.value?.envAsked).toBe(true);
  });
  it("starts from words to change, is kept on Save, and brings the apps it leans on", () => {
    newProject([tab("a")], { name: "Trip", enter: true });
    drawAll();
    press(button("Research"));
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Environment for Trip");
    expect(currentProject.value?.env).toBeUndefined();
    press(button("Save"));
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(currentProject.value?.env).toMatchObject({ kind: "research", setup: [] });
    expect(currentProject.value?.apps).toEqual([B, N]);
    expect($(".pj-env")?.textContent).toContain("Research");
  });
  it("opens with what the Agent proposed, and nothing is saved until the person saves", () => {
    const id = newProject([tab("a")], { name: "Site", enter: true }) ?? "";
    drawAll();
    act(() => openEnvSheet(id, { kind: "development", vars: [], setup: ["npm ci"] }, true));
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("The Agent proposed this");
    expect(currentProject.value?.env).toBeUndefined();
    press(button("Save"));
    expect(currentProject.value?.env?.setup).toEqual(["npm ci"]);
  });
  it("starts a terminal in its folder with its variables set, runs no setup, and puts it in the project", async () => {
    apps.value = [app(B, "Browser"), app(N, "Notes"), app(TERM, "Terminal")];
    const id = newProject([tab("a")], { name: "Site", enter: true }) ?? "";
    act(() => { saveEnvironment(id, { kind: "development", folder: "~/site", vars: [{ name: "PORT", value: "3000" }], setup: ["npm ci"] }); });
    const invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { sessionId: "s2" } } as never);
    drawAll();
    await act(async () => { button("New terminal")?.click(); });
    expect(invoke.mock.calls.map(([c]) => [c.action, c.input])).toEqual([
      ["terminal.start.v1", { name: "Site", cwd: "~/site" }],
      ["terminal.run.v1", { sessionId: "s2", command: "export PORT='3000'", waitSeconds: 1 }],
    ]);
    // The view's own first shell comes too: only the one that was started goes in, whichever is listed first.
    const shell = (sid: string): SbEntry => ({ appId: TERM, id: sid, kind: "session", title: sid });
    act(() => { sidebarEntries.value = [tab("a"), shell("s1")]; });
    expect(currentProject.value?.items.map((i) => i.id)).toEqual(["a"]);
    act(() => { sidebarEntries.value = [tab("a"), shell("s1"), shell("s2")]; });
    expect(currentProject.value?.items.map((i) => i.id).sort()).toEqual(["a", "s2"]);
    invoke.mockRestore();
  });
  it("starts a chat with the project attached, and the chat goes in it", () => {
    apps.value = [app(B, "Browser"), app(N, "Notes"), app(AGENT, "Agent")];
    const id = newProject([tab("a")], { name: "Trip", enter: true }) ?? "";
    act(() => { saveEnvironment(id, { kind: "research", guide: "Name the source.", vars: [], setup: [] }); });
    drawAll();
    expect(button("New terminal")).toBeUndefined();
    expect(button("New note")).toBeDefined();
    press(button("New chat"));
    const view = layout.value.items.find((i) => i.appId === AGENT) as { params?: { attachments?: { title: string; text: string }[]; prefill?: string; source?: string } } | undefined;
    expect(view?.params?.source).toBe("project");
    expect(view?.params?.attachments).toHaveLength(1);
    expect(view?.params?.attachments?.[0]?.text).toContain("How to work here: Name the source.");
    expect(view?.params?.prefill).toBeUndefined();
    act(() => { sidebarEntries.value = [tab("a"), { appId: AGENT, id: "c1", kind: "chat", title: "Where to stay" }]; });
    expect(currentProject.value?.items.map((i) => i.id).sort()).toEqual(["a", "c1"]);
  });
  it("offers no chat while someone else may be looking", () => {
    apps.value = [app(B, "Browser"), app(AGENT, "Agent")];
    const id = newProject([tab("a")], { name: "Trip", enter: true }) ?? "";
    act(() => { saveEnvironment(id, { kind: "research", vars: [], setup: [] }); presenting.value = true; });
    drawAll();
    expect(button("New chat")).toBeUndefined();
  });
});

describe("making something from inside a project", () => {
  const maker = (id: string, name: string, create?: string, enabled = true) => ({ ...(app(id, name) as object), enabled, manifest: { id, name, entry: { ui: "index.html" }, capabilities: create ? [{ id: "shell.sidebar", create }] : [], views: [{ id: "main", title: name, slots: ["pane"], default: "pane" }] } }) as never;
  const BUILDER = "dev.mini.builder", CANVAS = "dev.mini.canvas";
  const makes = () => [...document.querySelectorAll(".pj-make button")].map((b) => b.textContent);
  const make = (label: string) => press([...document.querySelectorAll(".pj-make button")].find((b) => b.textContent === label));
  const add = () => press($('[aria-label="Add to Trip"]'));
  const find = (q: string) => act(() => { const i = $<HTMLInputElement>(".pj-find input"); if (i) { i.value = q; i.dispatchEvent(new Event("input", { bubbles: true })); } });
  const builder = () => layout.value.items.find((i) => i.appId === BUILDER) as { params?: unknown } | undefined;
  beforeEach(() => {
    apps.value = [maker(B, "Browser"), maker(AGENT, "Agent"), maker(TERM, "Terminal", "New session"), maker("dev.mini.recipes", "Recipes", "New recipe"), maker(CANVAS, "Canvas", "New board"), maker("dev.mini.tables", "Tables", "Open a table"), maker("dev.mini.moldable", "Pages", "New page", false), maker(BUILDER, "Builder", "New app"), maker(N, "Notes", "New note")];
  });

  it("an empty project offers four things, and what is made goes in it", () => {
    newProject([], { name: "Trip", enter: true });
    draw();
    expect(makes()).toEqual(["New note", "New app", "New chat", "New board"]);
    make("New board");
    expect(sidebarCreate).toHaveBeenCalledWith(CANVAS);
    act(() => { sidebarEntries.value = [tab("a"), { appId: CANVAS, id: "b1", kind: "item", title: "Map" }]; });
    expect(currentProject.value?.items.map((i) => i.id)).toEqual(["b1"]);
  });
  it("the plus offers its own apps first, six at most, the rest on More, and none of an app that is off", () => {
    newProject([{ appId: "dev.mini.recipes", id: "r1", kind: "item", title: "Stew" }], { name: "Trip", enter: true });
    draw(); add();
    expect(makes()).toEqual(["New recipe", "New note", "New app", "New chat", "New board", "New tab", "More…"]);
    make("More…");
    expect(makes().slice(6)).toEqual(["New session", "Open a table"]);
    find("app");
    expect(makes()).toEqual(["New app"]);
    find("zebra");
    expect(makes()).toEqual([]);
  });
  it("a new tab is made as the palette makes it, and goes in once it has a page", async () => {
    newProject([note("n")], { name: "Trip", enter: true });
    draw(); add(); make("New tab");
    expect($(".pj-find")).toBeNull();
    await vi.waitFor(() => { expect(runMake).toHaveBeenCalledWith({ make: "tab" }); });
    act(() => { sidebarEntries.value = [tab("a"), tab("b"), note("n"), tab("new")]; });
    expect(currentProject.value?.items.map((i) => i.id)).toEqual(["n", "new"]);
  });
  it("a new app opens Builder on Start with the project, from the row and from the palette", () => {
    const id = newProject([], { name: "Trip", enter: true }) ?? "";
    draw(); make("New app");
    const sent = builder()?.params as { start: boolean; forProject: Record<string, unknown> };
    expect(sent).toEqual({ start: true, forProject: { id, name: "Trip", color: expect.stringMatching(/^#[0-9a-f]{6}$/i) } });
    // The next app listed is not taken by itself: Builder says which one was made for it.
    act(() => { sidebarEntries.value = [{ appId: BUILDER, id: "app:x", kind: "item", title: "Other" }]; });
    expect(currentProject.value?.items).toEqual([]);
    act(() => { projectsState.value = { ...projectsState.value, projects: projectsState.value.projects.map((p) => ({ ...p, about: "Two weeks in Lisbon" })) }; });
    expect(paletteCommands().find((c) => c.name === "projects.app")?.title).toBe("New app for Trip");
    act(() => { runCommand("projects.app"); });
    expect(builder()?.params).toMatchObject({ forProject: { id, about: "Two weeks in Lisbon" } });
  });
  it("Builder is told nothing of the project while someone else may be looking", () => {
    newProject([], { name: "Trip", enter: true });
    presenting.value = true;
    draw(); make("New app");
    expect(builder()).toBeUndefined();
    expect(sidebarCreate).toHaveBeenCalledWith(BUILDER);
  });
  it("in a team's project with nothing in it yet, what is made still has somewhere to go", () => {
    contexts.value = tree({ account: "a1", org: "a1/o1", workspace: "a1/w2" }, [{ id: "p1", name: "Launch" }]);
    enterProject("team:p1");
    draw(); make("New note");
    act(() => { sidebarEntries.value = [note("made")]; });
    expect(currentProject.value?.items.map((i) => i.id)).toEqual(["made"]);
    expect(currentProject.value?.team).toBe("p1");
  });
  it("offers no app in the palette without Builder, or outside a project", () => {
    const offered = () => paletteCommands().find((c) => c.name === "projects.app")?.available();
    expect(offered()).toBe(false);
    newProject([], { name: "Trip", enter: true });
    expect(offered()).toBe(true);
    apps.value = [app(N, "Notes")];
    expect(offered()).toBe(false);
  });
});
