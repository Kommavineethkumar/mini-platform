// @vitest-environment happy-dom
// A project's Contents page (labs.projects; docs/design/projects.md, "Contents"): chapters, facts as they come, a press and a menu that
// do what the sidebar's do, and nothing drawn, asked or named that the sidebar would not.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { paletteCommands, runCommand } from "../../frame/commands";
import { sidebarCommand } from "../../frame/sidebar/commands";
import { ProjectHead } from "../../frame/sidebar/Projects";
import { ProjectMenu } from "../../frame/sidebar/ProjectPanels";
import { presenting } from "../../state/audience";
import { labProjects } from "../../state/labSignals";
import { emptyProjects, type ProjectItem } from "../../state/projects";
import { teamShares } from "../../state/projectShareStore";
import { addFound, enterProject, leaveProject, newProject, projects, projectsLocked, projectsState } from "../../state/projectsStore";
import { sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, boot, contexts, focusedId, layout, toasts } from "../../state/store";
import { ContentsPage } from "./index";

vi.mock("../../frame/sidebar/commands", () => ({ sidebarCommand: vi.fn(async () => null), sidebarCreate: vi.fn() }));
const B = "dev.mini.browser", N = "dev.mini.notes", R = "dev.mini.reader", F = "dev.mini.files";
const app = (id: string, name: string, create?: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: create ? [{ id: "shell.sidebar", create }] : [], views: [{ id: "main", title: name, slots: ["pane"], default: "pane" }] } }) as never;
const thing = (appId: string, id: string, title: string, x: Partial<ProjectItem> = {}): ProjectItem => ({ appId, id, kind: "item", title, addedAt: ++n, ...x });
const tab: SbEntry = { appId: B, id: "a", kind: "tab", title: "Fares", url: "https://fares.test/" };
let n = 0, root: HTMLElement, trip = "";
const ACTIONS = ["reader.library.list.v1", "files.list.v1", "teamboard.tasks.list.v1"].map((id) => ({ id, sideEffect: "none" }));
const navigate = vi.fn();
const draw = async (sub = trip) => { await act(async () => { render(h(ContentsPage, { params: { sub }, navigate, openApp: () => {}, toast: () => {} }), root); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const names = () => [...root.querySelectorAll(".pc-title")].map((e) => e.textContent);
const line = (name: string) => { const el = [...root.querySelectorAll<HTMLElement>(".pc-line")].find((e) => e.querySelector(".pc-title")?.textContent === name); if (!el) throw new Error(`no line ${name}`); return el; };
const button = (words: string, at: ParentNode = document) => { const el = [...at.querySelectorAll<HTMLElement>("button")].find((e) => (e.getAttribute("aria-label") ?? e.textContent)?.trim() === words || e.textContent?.trim() === words); if (!el) throw new Error(`no button ${words}`); return el; };
const row = (words: string) => { const el = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes(words)); if (!el) throw new Error(`no row ${words}`); return el; };
const press = (el: HTMLElement) => act(async () => { el.click(); });
const key = (k: string) => act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(api, "actions").mockResolvedValue(ACTIONS as never);
  vi.spyOn(api, "invoke").mockImplementation((async (r: { action: string }) => ({ status: "ok", invocation: "i", output: r.action === "files.list.v1" ? { entries: [{ path: "trips/list.txt", kind: "file", mtime: Date.now() }] } : { documents: [{ path: "trips/guide.pdf", page: 12, pages: 80 }] } })) as never);
  root = document.createElement("div"); document.body.appendChild(root);
  boot.value = { state: "ready" } as never;
  contexts.value = { active: { workspace: "local:w1" }, local: [{ id: "local:w1", name: "Personal" }], accounts: [] } as never;
  apps.value = [app(B, "Browser"), app(N, "Notes", "New note"), app(R, "Reader"), app(F, "Files")];
  layout.value = { mode: 1, items: [] }; focusedId.value = null;
  projectsState.value = emptyProjects(); projectsLocked.value = false; leaveProject();
  labProjects.value = true;
  sidebarEntries.value = [tab];
  trip = newProject([tab], { name: "Trip" }) ?? "";
  addFound(trip, [thing(R, "open:trips/guide.pdf", "guide.pdf"), thing(F, "open:trips/list.txt", "list.txt"), thing(N, "n1", "Packing")]);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  labProjects.value = false; presenting.value = false; toasts.value = []; sidebarEntries.value = []; contexts.value = null;
  vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.mocked(sidebarCommand).mockReset(); vi.mocked(sidebarCommand).mockResolvedValue(null as never);
});

describe("the page", () => {
  it("draws the project's things in chapters, with a fact where an app has one", async () => {
    await draw();
    expect(root.querySelector("h1")?.textContent).toBe("Trip");
    expect([...root.querySelectorAll("h2")].map((e) => e.textContent)).toEqual(["Documents", "Notes", "Pages"]);
    const fact = (name: string) => line(name).querySelector(".pc-fact")?.textContent;
    expect([fact("guide.pdf"), fact("list.txt"), fact("Packing"), fact("Fares")]).toEqual(["page 12 of 80", "changed today", undefined, "open"]);
    expect(line("guide.pdf").querySelector<HTMLElement>(".pc-dots > i")?.style.width).toBe("15%");
    expect(line("guide.pdf").querySelector(".pc-dots")?.getAttribute("aria-hidden")).toBe("true");
    expect(root.querySelector(".pc-filter")).toBeNull();
    expect(vi.mocked(api.invoke).mock.calls.map(([r]) => r.action).sort()).toEqual(["files.list.v1", "reader.library.list.v1"]);
  });

  it("a press opens the thing as the sidebar does, and one that is gone can be taken out", async () => {
    await draw();
    await press(button("Fares, open", line("Fares")));
    expect(vi.mocked(sidebarCommand)).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a" }), "activate");
    vi.mocked(sidebarCommand).mockResolvedValue({ found: false } as never);
    await press(line("Packing").querySelector(".pc-open") as HTMLElement);
    const said = toasts.value.at(-1);
    expect(said?.text).toMatch(/can't find this any more/);
    expect(said?.action).toBe("Take it out");
    await act(async () => { said?.onAction?.(); });
    expect(names()).not.toContain("Packing");
  });

  it("a line's menu takes it out of this project, though the sidebar shows no project", async () => {
    await draw();
    await press(button("More for Fares"));
    await press(row("Take out of Trip"));
    expect(names()).not.toContain("Fares");
    await press(button("More for list.txt"));
    await press(row("Take out of Trip"));
    expect(names()).toEqual(["guide.pdf", "Packing"]);
  });

  it("is one Tab stop: the arrows walk the lines across chapters", async () => {
    await draw();
    expect(root.querySelectorAll('.pc-open[tabindex="0"]')).toHaveLength(1);
    act(() => (line("guide.pdf").querySelector(".pc-open") as HTMLElement).focus());
    await key("ArrowDown"); await key("ArrowDown");
    expect(document.activeElement).toBe(line("Packing").querySelector(".pc-open"));
    expect(root.querySelector('.pc-open[tabindex="0"]')).toBe(document.activeElement);
    await key("End");
    expect(document.activeElement).toBe(line("Fares").querySelector(".pc-open"));
    await key("ArrowDown");
    expect(document.activeElement).toBe(line("Fares").querySelector(".pc-open"));
  });

  it("shows the filter only for a long project, and turns to the latest first", async () => {
    addFound(trip, Array.from({ length: 10 }, (_, i) => thing(N, `m${i}`, `Note ${i}`, { addedAt: Date.now() + 1000 + i })));
    await draw();
    await press(button("Latest first"));
    expect(names().filter((x) => x?.startsWith("Note"))[0]).toBe("Note 9");
    const field = root.querySelector<HTMLInputElement>(".pc-filter input");
    if (!field) throw new Error("no filter");
    await act(async () => { field.value = "note 3"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(names()).toEqual(["Note 3"]);
    expect([...root.querySelectorAll("h2")].map((e) => e.textContent)).toEqual(["Notes"]);
    await act(async () => { field.value = "zebra"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.querySelector("[role=status]")?.textContent).toBe("Nothing in this project has those words.");
  });

  it("copies the list", async () => {
    const writeText = vi.fn(async (_: string) => {});
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(writeText);
    await draw();
    await press(button("More"));
    await press(button("Copy as a list"));
    expect(writeText.mock.calls[0]?.[0]).toContain("- [Fares](https://fares.test/)");
  });

  it("an empty project offers something to begin with", async () => {
    await draw(newProject([], { name: "New one" }) ?? "");
    expect(root.textContent).toContain("Nothing in New one yet.");
    expect(button("New note", root)).toBeTruthy();
    expect(root.querySelectorAll("h2")).toHaveLength(0);
  });

  it("lists what the team shared only when the sidebar has read it", async () => {
    const team = { active: { account: "a1", org: "a1/o1", workspace: "a1/w2" }, local: [], accounts: [{ id: "a1", user: { id: "a1/me", name: "V" }, orgs: [{ id: "a1/o1", name: "Acme", workspaces: [{ id: "a1/w2", name: "Design", projects: [{ id: "a1/p1", name: "Launch" }] }] }] }] };
    vi.spyOn(api, "portal").mockResolvedValue({ snapshots: [] } as never);
    contexts.value = team as never;
    const launch = projects.value.find((p) => p.name === "Launch")?.id ?? "";
    const list = [{ id: "s1", title: "Budget", by: "Sara Lind", mine: false, at: 1, bytes: 10 }];
    teamShares.value = { key: "k", state: "ready", list };
    await draw(launch);
    expect(names()).not.toContain("Budget"); // the sidebar is not in it
    expect(api.portal).not.toHaveBeenCalled();
    enterProject(launch);
    await draw(launch);
    teamShares.value = { key: "k", state: "ready", list };
    await draw(launch);
    expect(line("Budget").textContent).toContain("from Sara");
    presenting.value = true;
    await draw(launch);
    expect(root.textContent).not.toContain("Budget");
    teamShares.value = { key: "", state: "off", list: [] };
  });
});

describe("what it keeps to itself", () => {
  it("masks names, asks nothing and copies nothing while presenting", async () => {
    presenting.value = true;
    await draw();
    expect(names()).toEqual(["An item", "An item", "An item", "Fares"]); // the open one as the sidebar lists it
    expect(root.innerHTML).not.toMatch(/guide|Packing|trips/);
    expect(api.invoke).not.toHaveBeenCalled();
    await press(button("More"));
    expect(document.body.textContent).not.toContain("Copy as a list");
  });

  it("with the lab off draws no project, asks nothing and has no way in", async () => {
    enterProject(trip);
    labProjects.value = false;
    await draw();
    expect(root.textContent).toContain("Projects is a lab");
    expect(root.textContent).not.toContain("Trip");
    expect(api.invoke).not.toHaveBeenCalled();
    expect(paletteCommands().find((c) => c.name === "projects.contents")?.available()).toBe(false);
    runCommand("projects.contents");
    expect(layout.value.items).toEqual([]);
  });

  it("says so when the project is not in this workspace", async () => {
    await draw("pj_00000000");
    expect(root.textContent).toContain("This project is not here");
  });
});

describe("the ways in", () => {
  const opened = () => layout.value.items.map((i) => [i.viewId, (i.params as { sub?: string } | undefined)?.sub]);
  it("the sidebar's head, a project's menu and the palette open it", async () => {
    enterProject(trip);
    const p = projects.value.find((x) => x.id === trip);
    if (!p) throw new Error("no project");
    const all = () => paletteCommands().find((c) => c.name === "projects.contents");
    expect(all()?.title).toBe("Contents of Trip");
    for (const go of [
      () => runCommand("projects.contents"),
      async () => { await act(async () => { render(h(ProjectHead, { p }), root); }); await press(button("Contents of Trip")); },
      async () => { await act(async () => { render(h(ProjectMenu, { at: { id: trip, x: 0, y: 0 }, onClose: () => {} }), root); }); await press(button("Contents")); },
    ]) {
      layout.value = { mode: 1, items: [] };
      await go();
      expect(opened()).toEqual([["contents", trip]]);
    }
  });
});
