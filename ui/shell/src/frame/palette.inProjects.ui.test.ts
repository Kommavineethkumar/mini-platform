// @vitest-environment happy-dom
// Finding by project (labs.projects) through the palette as a person uses it: the group, the mark on a found row, the way to a project of
// another workspace, and nothing of it with the lab off, while presenting or locked. Someone beside the person is the same signal (`onlyYou`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { presenting } from "../state/audience";
import { labProjects } from "../state/labSignals";
import { addProject, emptyProjects, serializeProjects, type Project } from "../state/projects";
import { currentProject, leaveProject, projectsKey, projectsLocked, projectsState } from "../state/projectsStore";
import { apps, contexts, layout, paletteOpen, sidebarSheet, toasts } from "../state/store";
import { paletteSession } from "../state/desktopBridge";
import { usageInfo } from "../state/usage";
import { must } from "../testSupport";
import { Palette } from "./Palette";
import { sidebarCommand } from "./sidebar/commands";

const NOTES = "dev.mini.notes", FILES = "dev.mini.files";
const calls: string[] = [];
let notes: { id: string; title: string }[] = [];
const switched: string[] = [];
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const A = (id: string, appId: string, appName: string) => ({ id, appId, appName, title: id, sideEffect: "none", input: { type: "object", properties: {} } });
  return { ...m, api: { ...m.api, actions: async () => [A("notes.search.v1", "dev.mini.notes", "Notes"), A("files.search.v1", "dev.mini.files", "Files")], coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    setActive: async (c: { workspace: string }) => { switched.push(c.workspace); return c; }, contexts: async () => contexts.peek(), apps: async () => apps.peek(), shellApps: async () => apps.peek(), layout: async () => null, requests: async () => [], sessions: async () => [], saveLayout: async () => ({}),
    invoke: async (r: { action: string }) => { calls.push(r.action); return { status: "ok", invocation: "i", output: r.action === "notes.search.v1" ? { notes } : {} }; } } };
});

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }] } });
const project = (n: number, name: string, items: [string, string, string][], openedAt = 0): Project => ({ id: `pj_0000000${n}`, name, color: "green", apps: [], openedAt, createdAt: 0, items: items.map(([appId, id, title], i) => ({ appId, id, kind: "item", title, addedAt: i })) });
const state = (...list: Project[]) => list.reduce(addProject, emptyProjects());

vi.mock("./sidebar/commands", async (orig) => ({ ...(await orig<typeof import("./sidebar/commands")>()), sidebarCommand: vi.fn(async () => ({ opened: true })) }));

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const rows = (sel: string) => [...root.querySelectorAll<HTMLElement>(`${sel} [role="option"]`)];
const title = (el: Element | null | undefined) => el?.querySelector(".a")?.textContent ?? "";
const ours = () => rows('[data-group^="launcher:in-project:"]').map(title);
const away = () => rows('[data-group="launcher:elsewhere"]');
const all = () => [...root.querySelectorAll('[role="option"]')].map(title);
const type = async (v: string) => { const el = must(root.querySelector<HTMLInputElement>('[role="combobox"]')); el.value = v; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); for (let i = 0; i < 4; i++) await flush(100); };
const open = async (typed: string, props: { standalone?: boolean } = {}) => { act(() => render(h(Palette, props), root)); await flush(); await type(typed); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); sessionStorage.clear(); calls.length = 0; switched.length = 0; toasts.value = []; usageInfo.value = null; layout.value = { mode: 1, items: [] };
  notes = [{ id: "n9", title: "Quote of the day" }];
  contexts.value = { active: { workspace: "work" }, local: [{ id: "work", name: "Work" }, { id: "home", name: "Home" }], accounts: [] } as never;
  apps.value = [app(NOTES, "Notes"), app(FILES, "Files")] as never;
  labProjects.value = true; projectsLocked.value = false; presenting.value = false;
  projectsState.value = state(project(1, "Kitchen", [[NOTES, "n1", "Quote from Ana"], [NOTES, "n2", "Colours"], [NOTES, "n9", "Quote of the day"]], 5), project(2, "Reading", [[NOTES, "n9", "Quote of the day"]], 9));
  localStorage.setItem(projectsKey("home"), serializeProjects(state(project(3, "Garden", [[NOTES, "g1", "Quote for the fence"], [NOTES, "g2", "Fence quote"]]))));
  paletteSession.value = { shown: true, locked: false, seq: 1 }; paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); leaveProject();
  labProjects.value = false; projectsState.value = emptyProjects(); presenting.value = false; paletteOpen.value = false; sidebarSheet.value = false; apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] };
  localStorage.clear(); vi.unstubAllGlobals();
});

describe("a project's name with other words", () => {
  it("finds what is in it, under its name, and leaves what the apps found in its place", async () => {
    await open("kitchen quote");
    // The note Notes found itself is listed there, so it is not said twice.
    expect(ours()).toEqual(["Quote from Ana"]);
    expect(root.querySelector('[data-group^="launcher:in-project:"]')?.getAttribute("aria-label")).toBe("In Kitchen");
    expect(all().filter((t) => t === "Quote of the day")).toHaveLength(1);
    expect(all()[0]).toBe("Quote from Ana");
    expect(root.querySelector(".pal-detail")?.textContent).toContain("In Kitchen. Opens in Notes.");
  });
  it("alone offers the project first, then its latest things", async () => {
    notes = [];
    await open("kitchen");
    expect(ours()).toEqual(["Open project: Kitchen", "Quote of the day", "Colours", "Quote from Ana"]);
    expect(all().filter((t) => t === "Open project: Kitchen")).toHaveLength(1);
    await act(async () => { rows('[data-group^="launcher:in-project:"]')[0]?.click(); });
    expect(currentProject.value?.name).toBe("Kitchen");
    expect(paletteOpen.value).toBe(false);
  });
  it("opens a thing through its app on Return, as its row in the sidebar does", async () => {
    await open("kitchen colours");
    await act(async () => { root.querySelector('[role="combobox"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(vi.mocked(sidebarCommand).mock.lastCall?.slice(0, 2)).toEqual([expect.objectContaining({ appId: NOTES, id: "n2" }), "activate"]);
    expect(paletteOpen.value).toBe(false);
  });
  it("asks the apps nothing it did not ask before", async () => {
    await open("kitchen quote");
    const on = [...new Set(calls)].sort();
    act(() => render(null, root)); calls.length = 0; labProjects.value = false;
    await open("kitchen quote");
    expect(on).toEqual([...new Set(calls)].sort());
  });
});

describe("the mark on a row that is in a project", () => {
  const found = () => must([...root.querySelectorAll<HTMLElement>('[role="option"]')].find((r) => title(r) === "Quote of the day"));
  it("says the project opened last, and how many more", async () => {
    await open("quote of");
    expect(found().querySelector(".pal-in")?.textContent).toBe("Reading+1");
    expect(found().querySelector(".sr-only")?.textContent).toBe(", in Reading and 1 other project");
  });
  it("is not on a row that is in none", async () => {
    notes = [{ id: "n5", title: "Quote of the day" }];
    await open("quote of");
    expect(found().querySelector(".pal-in")).toBeNull();
  });
});

describe("a project in another workspace", () => {
  it("is one row, and a press goes there and into the project", async () => {
    notes = [];
    await open("garden quote");
    expect(away().map((r) => [title(r), r.querySelector(".b")?.textContent])).toEqual([["Garden is in Home", "2 things match"]]);
    expect(root.textContent).not.toContain("Fence quote");
    await act(async () => { away()[0]?.click(); });
    await flush(50);
    expect(switched).toEqual(["home"]);
    expect(contexts.value?.active.workspace).toBe("home");
    expect(currentProject.value?.name).toBe("Garden");
  });
});

describe("in front of a team", () => {
  it("only the person's workspace is said, not what the project is called", async () => {
    notes = [];
    contexts.value = { ...contexts.value, active: { account: "acc", org: "org", workspace: "acc/ws" }, accounts: [{ id: "acc", portalUrl: "", user: { id: "me", name: "Vee", email: "v@x.test" }, status: "ok", orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Team", role: "member", projects: [] }] }] }] } as never;
    projectsState.value = emptyProjects();
    await open("garden quote");
    expect(away().map(title)).toEqual(["In your workspace Home"]);
    expect(must(root.querySelector(".pal-list")).textContent).not.toContain("Garden");
  });
});

describe("none of it", () => {
  const nothing = async (q: string, props = {}) => { await open(q, props); expect(ours()).toEqual([]); expect(away()).toEqual([]); expect(root.querySelector(".pal-in")).toBeNull(); act(() => render(null, root)); };
  it("with the lab off", async () => { labProjects.value = false; await nothing("kitchen quote"); await nothing("garden quote"); });
  it("while presenting", async () => { presenting.value = true; await nothing("kitchen quote"); await nothing("garden quote"); });
  it("while Mini is locked, or in the floating launcher", async () => {
    await nothing("kitchen quote", { standalone: true });
    paletteSession.value = { shown: true, locked: true, seq: 2 };
    await nothing("kitchen quote", { standalone: true });
  });
  it("for projects a newer Mini saved", async () => { projectsLocked.value = true; await nothing("kitchen quote"); });
});
