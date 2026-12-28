// @vitest-environment happy-dom
// Copy a project to another workspace (docs/design/projects.md): the window says what goes and what stays, writes nothing before the
// press, and one app that fails undoes nothing.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { presenting } from "../state/audience";
import { BUILDER_APP } from "../state/builderHook";
import { labProjects } from "../state/labSignals";
import { resetOtherWorkspaceForTests } from "../state/otherWorkspace";
import { emptyProjects, type Project } from "../state/projects";
import { canCarryProject, carrySheet, currentProject, enterProject, leaveProject, projectsKey, projectsLocked, projectsState } from "../state/projectsStore";
import { apps, contexts, layout, toasts } from "../state/store";
import { CarryProjectMount } from "./CarryProject";
import { PROJECTS_COMMANDS, PROJECTS_PALETTE_COMMANDS } from "./projectsCommands";
import { ProjectMenu } from "./sidebar/ProjectPanels";

const N = "dev.mini.notes", BOARD = "dev.mini.board";
const GARDEN = { id: "acc/g", name: "Garden", role: "admin", projects: [] as object[] };
const tree = (workspaces: object[], local: object[] = [{ id: "local:home", name: "Personal" }]) => ({ local, accounts: workspaces.length ? [{ id: "acc", portalUrl: "https://p.example", user: { id: "me", name: "Asha", email: "a@x" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces }] }] : [], active: { workspace: "local:home" } }) as never;
const row = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "user" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }], actions: [] } }) as never;
const page = (id: string) => ({ appId: "dev.mini.browser", id, kind: "tab" as const, title: `Page ${id}`, url: `https://${id}.test/`, addedAt: 1, shareId: "snap_1" });
const made = (id: string, title: string) => ({ appId: BUILDER_APP, id: `app:${id}`, kind: "item" as const, title, addedAt: 1 });
const trip: Project = {
  id: "pj_aaaaaaaa", name: "Trip", color: "green", about: "Lisbon", apps: [N, BOARD], asks: ["pj_cccccccc"], openedAt: 1, createdAt: 1,
  env: { kind: "development", guide: "Say what you change.", folder: "/w/trip", vars: [{ name: "PORT", value: "3000" }], setup: ["pnpm i"] },
  items: [page("a"), page("b"), page("c"), made("p1", "Packing"), made("p2", "Costs"), made("p3", "Not built"), { appId: N, id: "n1", kind: "item", title: "Secret note", addedAt: 1 }],
};
const parcelOf = (id: string) => ({ project: id, name: id === "p1" ? "Packing" : "Costs", about: "", picture: "", header: { name: "x" }, html: `<h1>${id}</h1>`, number: 5, version: "a".repeat(64), keeps: true, uses: [], fromTeam: false, shown: false });

let root: HTMLElement, there: never[], copies: Record<string, object[]>, fail: Set<string>, taken: { input: Record<string, unknown>; context: unknown }[], lab: boolean, home: string;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); localStorage.clear(); sessionStorage.clear();
  there = [row(BUILDER_APP, "Builder"), row(N, "Notes")]; copies = {}; fail = new Set(); taken = []; lab = true; home = "local:home";
  apps.value = [row(BUILDER_APP, "Builder"), row(N, "Notes"), row(BOARD, "Board")];
  layout.value = { mode: 1, items: [] }; toasts.value = []; contexts.value = tree([GARDEN]);
  labProjects.value = true; projectsLocked.value = false; projectsState.value = { v: 1, projects: [trip] };
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(api, "shellApps").mockImplementation(async () => there);
  vi.spyOn(api, "settings").mockImplementation((async () => ({ labsCarry: lab })) as never);
  vi.spyOn(api, "invoke").mockImplementation((async (r: { action: string; input: Record<string, unknown>; context: { workspace: string } }) => {
    if (r.action === "builder.app.parcel.v1") {
      expect(r.context.workspace).toBe(home);
      return r.input.app === "p3" ? { status: "error", error: { code: "not_found", message: "There is no app to copy yet." } } : { status: "ok", output: parcelOf(String(r.input.app)) };
    }
    expect(r.context.workspace).toBe(home === "local:home" ? "acc/g" : "local:home");
    if (r.action === "builder.app.copies.v1") return { status: "ok", output: { copies: copies[String(r.input.app)] ?? [] } };
    taken.push({ input: r.input, context: r.context });
    if (fail.has(String(r.input.name))) throw new Error("The vault is locked.");
    return { status: "ok", output: { project: `new-${r.input.name}`, name: r.input.name, number: 1 } };
  }) as never);
});
afterEach(() => {
  act(() => { carrySheet.value = null; render(null, root); leaveProject(); }); root.remove(); document.body.innerHTML = "";
  presenting.value = false; projectsState.value = emptyProjects(); labProjects.value = false; resetOtherWorkspaceForTests(); vi.restoreAllMocks(); vi.unstubAllGlobals(); apps.value = []; toasts.value = []; contexts.value = null; localStorage.clear();
});

const text = () => document.body.textContent ?? "";
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0)); });
const open = async () => { act(() => { carrySheet.value = trip.id; render(h(CarryProjectMount, {}), root); }); await settle(); };
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);
const press = async (label: string) => { const b = button(label); if (!b) throw new Error(`no "${label}" in ${text()}`); act(() => b.click()); await settle(); };
const box = (label: string) => [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))?.querySelector("input");
const pick = async (label: string) => { const i = box(label); if (!i) throw new Error(`no "${label}" in ${text()}`); act(() => i.click()); await settle(); };
const saved = (ws = "acc/g") => JSON.parse(localStorage.getItem(projectsKey(ws)) ?? "null") as { projects: Project[] } | null;
const file = (over: Partial<Project> = {}, head = {}) => JSON.stringify({ v: 1, projects: [{ id: "pj_bbbbbbbb", name: "Trip", color: "red", apps: [], items: [], openedAt: 1, createdAt: 1, ...over }], ...head });

describe("the window", () => {
  it("says what goes and what stays, and copies the project with its pages and apps in one press", async () => {
    await open();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Copy Trip to another workspace");
    for (const words of ["Garden", "Acme", "Its name, colour and what it is for", "Its app Notes", "3 pages, as links", "2 apps made in Builder", "How the Agent should work in it", "Its folder, variables and setup commands",
      "1 app in Builder and 1 note stay in Personal. They belong to that workspace.", "Only you see it in Garden. The team sees only what you press Share on.", "Board is not on in Garden, so it is left out."]) expect(text()).toContain(words);
    expect(box("Its folder")?.checked).toBe(false);
    expect([saved(), taken]).toEqual([null, []]);
    await press("Copy to Garden");
    const [p] = saved()?.projects ?? [];
    expect(p).toMatchObject({ name: "Trip", color: "green", about: "Lisbon", apps: [N], env: { kind: "development", guide: "Say what you change.", vars: [], setup: [] } });
    expect(p?.items.map((i) => i.id)).toEqual(["page:https://a.test/", "page:https://b.test/", "page:https://c.test/", "app:new-Packing", "app:new-Costs"]);
    for (const secret of ["snap_1", "pj_cccccccc", "/w/trip", "PORT", "Secret note", "Lab"]) expect(localStorage.getItem(projectsKey("acc/g"))).not.toContain(secret);
    expect(taken).toMatchObject([{ context: { account: "acc", org: "org_1", workspace: "acc/g" }, input: { name: "Packing", from: { workspace: "local:home", app: "p1", number: 5 } } }, { input: { name: "Costs" } }]);
    expect(carrySheet.value).toBeNull();
    expect(toasts.value.at(-1)).toMatchObject({ text: "Trip is in Garden too.", action: "Open it there" });
    expect(projectsState.value.projects).toEqual([trip]);
  });
  it("leaves out what is unticked", async () => {
    await open();
    await pick("3 pages"); await pick("2 apps made"); await pick("How the Agent");
    await press("Copy to Garden");
    expect(saved()?.projects[0]?.items).toEqual([]);
    expect(saved()?.projects[0]).not.toHaveProperty("env");
    expect(taken).toEqual([]);
  });
  it("takes the folder, variables and commands along to a personal workspace", async () => {
    contexts.value = tree([], [{ id: "local:home", name: "Personal" }, { id: "acc/g", name: "Garden" }]);
    await open();
    expect(text()).not.toContain("Only you see it");
    expect(box("Its folder")?.checked).toBe(true);
    await press("Copy to Garden");
    expect(saved()?.projects[0]?.env).toEqual(trip.env);
  });
  it("names no apps as going while copying apps is off, and says that they stay", async () => {
    lab = false;
    await open();
    expect(text()).not.toContain("made in Builder");
    expect(text()).toContain("3 apps in Builder and 1 note stay in Personal.");
    expect(api.invoke).not.toHaveBeenCalled();
    await press("Copy to Garden");
    expect(saved()?.projects[0]?.items).toHaveLength(3);
  });
  it("says that the apps stay when Builder is off there, and copies the rest", async () => {
    there = [row(BUILDER_APP, "Builder", false), row(N, "Notes")];
    await open();
    expect(box("2 apps made")).toBeUndefined();
    expect(text()).toContain("Builder is off in Garden, so the apps made in Builder stay here.");
    await press("Copy to Garden");
    expect(taken).toEqual([]);
    expect(saved()?.projects).toHaveLength(1);
  });
});

describe("apps that do not go as planned", () => {
  it("one that fails undoes nothing, and Try again copies only that one", async () => {
    fail.add("Packing");
    await open();
    await press("Copy to Garden");
    expect(text()).toContain("Trip is in Garden too.");
    expect(text()).toContain("Packing. The vault is locked.");
    expect(document.querySelector('[role="dialog"]')?.contains(document.activeElement)).toBe(true);
    expect(toasts.value).toEqual([]);
    expect(saved()?.projects[0]?.items.map((i) => i.id)).toContain("app:new-Costs");
    fail.clear(); taken = [];
    await press("Try again");
    expect(taken.map((t) => t.input.name)).toEqual(["Packing"]);
    expect(saved()?.projects).toHaveLength(1);
    expect(saved()?.projects[0]?.items.map((i) => i.id)).toContain("app:new-Packing");
    expect(carrySheet.value).toBeNull();
    expect(toasts.value.at(-1)?.text).toBe("Trip is in Garden too.");
  });
  it("brings a copy that is there to this version, and leaves one that was changed there", async () => {
    copies = { p1: [{ project: "c1", name: "Packing", number: 3, version: "b".repeat(64), changed: false }], p2: [{ project: "c2", name: "Our costs", number: 3, version: "b".repeat(64), changed: true }] };
    await open();
    await press("Copy to Garden");
    expect(taken).toMatchObject([{ input: { name: "Packing", onto: "c1" } }]);
    expect(text()).toContain("Packing, brought to version 5");
    expect(text()).toContain("Our costs was changed in Garden since an earlier copy. That copy stays as it is, and is in Trip there.");
    expect(saved()?.projects[0]?.items.map((i) => i.id)).toContain("app:c2");
  });
  it("makes no empty change to a copy that has this version", async () => {
    copies = { p1: [{ project: "c1", name: "Packing", number: 5, version: "a".repeat(64), changed: false }] };
    await open();
    await press("Copy to Garden");
    expect(taken.map((t) => t.input.name)).toEqual(["Costs"]);
    expect(saved()?.projects[0]?.items.map((i) => i.id)).toContain("app:c1");
  });
});

describe("a team's workspace that keeps its apps", () => {
  let policy: () => Promise<unknown>;
  const from = (role: string) => {
    home = "acc/g"; there = [row(BUILDER_APP, "Builder"), row(N, "Notes")];
    contexts.value = { ...(tree([{ ...GARDEN, role }]) as object), active: { account: "acc", org: "org_1", workspace: "acc/g" } } as never;
    projectsState.value = { v: 1, projects: [trip] };
    vi.spyOn(api, "policyIn").mockImplementation((() => policy()) as never);
  };
  it("says why, leaves them there and copies the rest", async () => {
    for (const [role, rules, words] of [
      ["viewer", async () => ({ policy: null }), "Only people who can change things in this workspace can take an app out of it."],
      ["admin", async () => ({ policy: { data: { allowExport: false } } }), "Acme doesn’t let work be taken out of a workspace."],
      ["admin", async () => { throw new Error("offline"); }, "Mini couldn’t check what Acme allows. Close this and try again."],
    ] as const) {
      localStorage.clear(); policy = rules; from(role);
      await open();
      expect(text()).toContain(`${words} The apps made in Builder stay here.`);
      expect(text()).toContain("3 apps in Builder and 1 note stay in Garden.");
      expect(box("2 apps made")).toBeUndefined();
      await press("Copy to Personal");
      expect(taken).toEqual([]);
      expect(saved("local:home")?.projects[0]?.items).toHaveLength(3);
    }
  });
  it("takes them along for who can change things there, and asks again at the press", async () => {
    policy = async () => ({ policy: { data: { allowExport: true } } }); from("admin");
    await open();
    expect(box("2 apps made")?.checked).toBe(true);
    policy = async () => ({ policy: { data: { allowExport: false } } });
    await press("Copy to Personal");
    expect([taken, saved("local:home")]).toEqual([[], null]);
    expect(text()).toContain("Nothing was copied yet.");
    expect(box("2 apps made")).toBeUndefined();
    await press("Copy to Personal");
    expect([taken, saved("local:home")?.projects[0]?.items.length]).toEqual([[], 3]);
  });
  it("asks again before Try again", async () => {
    policy = async () => ({ policy: null }); from("admin"); fail.add("Packing");
    await open();
    await press("Copy to Personal");
    expect(taken.map((t) => t.input.name)).toEqual(["Packing", "Costs"]);
    policy = async () => ({ policy: { data: { allowExport: false } } }); fail.clear(); taken = [];
    await press("Try again");
    expect(taken).toEqual([]);
    expect(text()).toContain("Packing. Acme doesn’t let work be taken out of a workspace.");
  });
});

describe("a project with that name is there", () => {
  it("adds only what is missing to it, unless another is asked for", async () => {
    localStorage.setItem(projectsKey("acc/g"), file({ about: "Ours", items: [{ ...page("a"), shareId: undefined }] }));
    await open();
    expect(text()).toContain("Garden has a project called Trip.");
    expect(text()).toContain("2 pages, as links");
    await press("Copy to Garden");
    expect(saved()?.projects).toHaveLength(1);
    expect(saved()?.projects[0]).toMatchObject({ id: "pj_bbbbbbbb", color: "red", about: "Ours" });
    expect(saved()?.projects[0]?.items).toHaveLength(5);
    await open();
    await pick("Make another");
    expect(text()).toContain("It is called Trip 2.");
    await press("Copy to Garden");
    expect(saved()?.projects.map((p) => p.name)).toEqual(["Trip", "Trip 2"]);
  });
  it("finds the team's own project too, and makes the person's side of it", async () => {
    contexts.value = tree([{ ...GARDEN, projects: [{ id: "t1", name: "Trip" }] }]);
    await open();
    expect(text()).toContain("Garden has a project called Trip.");
    await press("Copy to Garden");
    expect(saved()?.projects).toMatchObject([{ team: "t1", name: "Trip" }]);
    expect(saved()?.projects[0]?.items).toHaveLength(5);
  });
  it("has nothing to press when all of it is there already", async () => {
    projectsState.value = { v: 1, projects: [{ ...trip, apps: [], items: [page("a")] }] };
    localStorage.setItem(projectsKey("acc/g"), file({ about: "Ours", items: [page("a")], ...(trip.env ? { env: trip.env } : {}) }));
    await open();
    expect(text()).toContain("All of it is in Garden already.");
    expect(button("Copy to Garden")?.disabled).toBe(true);
    await pick("Make another");
    expect(button("Copy to Garden")?.disabled).toBe(false);
  });
  it("never writes over what a newer Mini saved", async () => {
    const newer = file({}, { v: 9 });
    localStorage.setItem(projectsKey("acc/g"), newer);
    await open();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("saved by a newer Mini");
    expect(button("Copy to Garden")).toBeUndefined();
    expect(localStorage.getItem(projectsKey("acc/g"))).toBe(newer);
  });
});

describe("where it is offered", () => {
  const menu = () => { act(() => render(h(ProjectMenu, { at: { id: trip.id, x: 0, y: 0 }, onClose: () => {}, onAbout: () => {}, onAsk: () => {}, pages: { open: 2, closed: 1, putAway: () => {}, bringBack: () => {} } }), root)); return [...document.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent ?? ""); };
  const command = () => PROJECTS_PALETTE_COMMANDS.find((c) => c.name === "projects.carry");
  it("in the project's menu, within ten rows, and in the palette, with another workspace and nobody else looking", () => {
    projectsState.value = { v: 1, projects: [trip, { ...trip, id: "pj_cccccccc", name: "Budget", asks: [trip.id] }] };
    enterProject(trip.id);
    const rows = menu();
    expect(rows).toContain("Copy to another workspace…");
    expect(rows.length + document.querySelectorAll(".pj-colors").length).toBeLessThanOrEqual(10);
    expect(command()).toMatchObject({ title: "Copy Trip to another workspace…" });
    expect(command()?.available()).toBe(true);
    PROJECTS_COMMANDS["projects.carry"]?.();
    expect(carrySheet.value).toBe(currentProject.value?.id);
    for (const change of [() => { contexts.value = tree([]); }, () => { contexts.value = tree([GARDEN]); presenting.value = true; }]) {
      act(change);
      expect(canCarryProject.value).toBe(false);
      expect(command()?.available()).toBe(false);
      expect(menu()).not.toContain("Copy to another workspace…");
    }
  });
  it("goes away while someone else may be looking, and when the window goes to another workspace", async () => {
    await open();
    act(() => { presenting.value = true; });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    act(() => { presenting.value = false; });
    await open();
    await act(async () => { contexts.value = { ...(tree([GARDEN]) as object), active: { account: "acc", org: "org_1", workspace: "acc/g" } } as never; });
    expect(carrySheet.value).toBeNull();
  });
});
