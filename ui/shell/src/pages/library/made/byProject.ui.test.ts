// @vitest-environment happy-dom
// The made apps by project: how the list is set out, who may change it and how, what a teammate changes, and the app's own page.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MiniEvent } from "@mini/types";
import { HostError, api } from "../../../api/client";
import { resetProjectAppsForTests } from "../../../state/projectApps";
import { apps, connection, contexts, eventTaps, toasts } from "../../../state/store";
import type { RichEntry } from "../logic";
import { LibraryPage } from "..";

const go = vi.hoisted(() => ({ to: vi.fn(async () => {}) }));
vi.mock("../../../state/store", async (actual) => ({ ...(await actual<object>()), switchContext: go.to }));
vi.mock("../../../state/builderHook", async (actual) => ({ ...(await actual<object>()), builderInstalled: () => false }));
const room = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn(), has: new Set<string>() }));
vi.mock("../../../state/coreRooms", async (actual) => ({ ...(await actual<object>()), readTeamRoom: vi.fn(async () => []), readCoreRoom: room.read, writeCoreRoom: room.write }));

const entry = (id: string, name: string, o: object = {}) => ({ packageId: id, version: "1.0.0", name, publisher: "Asha", description: `${name} helps`, category: "productivity", scopeKind: "workspace", scopeId: "ws_1", availability: "available", installed: false, updateAvailable: false, source: "portal:acc", ...o }) as unknown as RichEntry;
const PROJECTS = [{ id: "prj_2", name: "Launch", role: "member" }, { id: "prj_1", name: "Autumn fair", role: "member" }];
const tree = (o: { role?: string; project?: string; projects?: object[] } = {}) => ({ active: { account: "acc", org: "org_1", workspace: "ws_1", ...(o.project ? { project: o.project } : {}) }, local: [{ id: "home", name: "Home", projects: [] }], accounts: [{ id: "acc", portalUrl: "http://127.0.0.1:9", status: "online", user: { id: "me", name: "Ravi", email: "" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "ws_1", name: "Sales", role: o.role ?? "member", projects: o.projects ?? PROJECTS }] }] }] }) as never;

let root: HTMLElement, params: Record<string, unknown>, catalog: RichEntry[];
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
const navigate = vi.fn((_: string, to?: Record<string, unknown>) => { params = to ?? {}; draw(); });
const draw = () => render(h(LibraryPage, { params, navigate, openApp: vi.fn(), toast: vi.fn() }), root);
const open = async (to: Record<string, unknown> = { made: "all" }) => { params = to; await act(async () => draw()); await settle(); };
const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent)?.trim() === name);
const press = async (name: string) => { const b = named(name); if (!b) throw new Error(`no ${name}`); await act(async () => b.click()); await settle(); };
const tick = async (name: string) => { const box = [...document.querySelectorAll<HTMLElement>('[role="dialog"] .mini-check')].find((l) => l.querySelector("b")?.textContent === name)?.querySelector("input"); if (!box) throw new Error(`no box ${name}`); await act(async () => box.click()); await settle(); };
const groups = () => [...root.querySelectorAll(".made-group")].map((g) => [g.querySelector("h2")?.textContent, ...[...g.querySelectorAll(".made-card-n")].map((n) => n.textContent)]);
const said = () => toasts.value.at(-1);
const teammate = async () => { const ev = { type: "portal.collab.ops", account: "acc", orgId: "org_1", scope: { kind: "workspace", workspaceId: "ws_1" }, target: { id: "core/projectapps" }, data: {} } as unknown as MiniEvent; await act(async () => { for (const t of eventTaps) t(ev); }); await settle(); };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  resetProjectAppsForTests(); toasts.value = []; contexts.value = tree(); connection.value = "online"; apps.value = [];
  catalog = [entry("com.a.lunch", "Lunch picker"), entry("com.a.rota", "Rota"), entry("com.a.stock", "Stock list")];
  room.has = new Set(["in~prj_2~com.a.lunch"]);
  room.read.mockReset().mockImplementation(async (_: unknown, name: string) => ({ head: 1, gone: [], whole: true, entries: name === "projectapps" ? [...room.has].map((id) => ({ id, value: { v: 1 }, seq: 1, by: "u1", at: 1 })) : [] }));
  room.write.mockReset().mockImplementation(async (_: unknown, __: string, ___: string, ops: { op: string; id: string }[]) => { for (const o of ops) if (o.op === "set") room.has.add(o.id); else room.has.delete(o.id); return { applied: ops.map((_o, i) => ({ i, seq: 2 + i })), rejected: [] }; });
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  vi.spyOn(api, "contexts").mockImplementation(async () => contexts.peek() as never);
  vi.spyOn(api, "apps").mockImplementation(async () => apps.peek() as never);
  vi.spyOn(api, "listedSource").mockResolvedValue({ source: null });
  vi.spyOn(api, "catalogWithStatus").mockImplementation(async () => ({ entries: catalog, uncheckedUpdates: [] }) as never);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; contexts.value = null; vi.restoreAllMocks(); vi.unstubAllGlobals(); go.to.mockClear(); });

describe("the list", () => {
  it("has a section for each project with apps in it, then the others, and opens the project", async () => {
    await open();
    expect(groups()).toEqual([["Launch", "Lunch picker"], ["Not in a project", "Rota", "Stock list"]]);
    await press("Open the project Launch");
    expect(go.to).toHaveBeenCalledWith(expect.objectContaining({ account: "acc", org: "org_1", workspace: "ws_1", project: "prj_2" }));
  });
  it("is as it was while nothing is in a project, and says nothing of projects where there are none", async () => {
    room.has.clear();
    await open();
    expect(groups()).toEqual([["Ready to use", "Lunch picker", "Rota", "Stock list"]]);
    expect(named("Group by project")).toBeDefined();
    act(() => render(null, root)); contexts.value = tree({ projects: [] }); room.read.mockClear();
    await open();
    expect(named("Group by project")).toBeUndefined();
    expect(room.read.mock.calls.filter(([, name]) => name === "projectapps")).toEqual([]);
  });
  it("does not name a project that this person's account does not list", async () => {
    room.has.add("in~prj_9~com.a.rota");
    await open();
    expect(groups()[1]).toEqual(["Not in a project", "Rota", "Stock list"]);
    expect(root.textContent).not.toContain("prj_9");
  });
  it("offers no project that another workspace shares with some people here, in front or not", async () => {
    const projects = [...PROJECTS, { id: "prj_7", name: "Joint stand", role: "member", sharedFrom: "Events" }];
    contexts.value = tree({ projects });
    await open();
    await press("Group by project");
    expect([...document.querySelectorAll('[role="dialog"] option')].map((o) => o.textContent)).toEqual(["Autumn fair", "Launch"]);
    act(() => render(null, root)); contexts.value = tree({ projects, project: "prj_7" });
    await open();
    expect(groups()).toEqual([["Ready to use", "Lunch picker", "Rota", "Stock list"]]);
    expect(named("Choose apps")).toBeUndefined();
  });
  it("puts apps into a project for everyone, only what was ticked, with Undo", async () => {
    await open();
    await press("Group by project");
    // The first project by name is ready to be filled.
    expect(document.querySelector<HTMLSelectElement>('[role="dialog"] select')?.value).toBe("prj_1");
    await tick("Rota"); await tick("Stock list");
    await press("Save");
    expect(room.write.mock.calls.at(-1)?.slice(1)).toEqual(["projectapps", expect.any(String), [{ op: "set", id: "in~prj_1~com.a.rota", value: { v: 1 } }, { op: "set", id: "in~prj_1~com.a.stock", value: { v: 1 } }]]);
    expect(groups()).toEqual([["Autumn fair", "Rota", "Stock list"], ["Launch", "Lunch picker"]]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(said()?.text).toBe("The apps for Autumn fair are saved for everyone in Sales.");
    await act(async () => said()?.onAction?.()); await settle();
    expect([...room.has]).toEqual(["in~prj_2~com.a.lunch"]);
    expect(groups()[0]).toEqual(["Launch", "Lunch picker"]);
  });
  it("keeps what was ticked for one project while looking at another, and saves both", async () => {
    await open();
    await press("Group by project"); await tick("Rota");
    const pick = document.querySelector<HTMLSelectElement>('[role="dialog"] select');
    await act(async () => { if (pick) { pick.value = "prj_2"; pick.dispatchEvent(new Event("change", { bubbles: true })); } }); await settle();
    await tick("Lunch picker"); await tick("Stock list"); await press("Save");
    expect([...room.has].sort()).toEqual(["in~prj_1~com.a.rota", "in~prj_2~com.a.stock"]);
    expect(said()?.text).toBe("The apps for Autumn fair and Launch are saved for everyone in Sales.");
  });
  it("keeps the window and what was ticked when it does not go through, and says why", async () => {
    room.write.mockRejectedValueOnce(new HostError(502, { code: "upstream_error", message: "away" } as never));
    await open();
    await press("Group by project"); await tick("Rota"); await press("Save");
    expect(said()?.text).toBe("Not saved. Mini cannot reach your team right now. Try again when you are connected.");
    await press("Save");
    expect(room.has.has("in~prj_1~com.a.rota")).toBe(true);
  });
  it("follows a teammate's change, and what one does while the window is open stays", async () => {
    await open();
    await press("Group by project"); await tick("Rota");
    room.has.add("in~prj_1~com.a.stock"); await teammate();
    await press("Save");
    expect(groups()[0]).toEqual(["Autumn fair", "Rota", "Stock list"]);
  });
  it("shows someone who only looks the same sections, and no way to change them", async () => {
    contexts.value = tree({ role: "viewer" });
    await open();
    expect(groups()[0]).toEqual(["Launch", "Lunch picker"]);
    expect(named("Group by project")).toBeUndefined();
  });
  it("where the workspace is not this person's to read, or the Portal is away, is one list with no way to change it", async () => {
    room.read.mockRejectedValue(new HostError(403, { code: "forbidden", message: "no" }));
    await open();
    expect(groups()).toEqual([["Ready to use", "Lunch picker", "Rota", "Stock list"]]);
    expect(named("Group by project")).toBeUndefined();
  });
  it("finds an app by its project once the list is long enough to search", async () => {
    catalog = [...catalog, ...Array.from({ length: 7 }, (_, i) => entry(`com.b.x${i}`, `Tool ${i}`))];
    await open();
    const box = root.querySelector<HTMLInputElement>('input[aria-label="Search the apps made in Sales"]');
    await act(async () => { if (box) { box.value = "launch"; box.dispatchEvent(new Event("input", { bubbles: true })); } }); await settle();
    expect(groups()).toEqual([["Launch", "Lunch picker"]]);
  });
});

describe("with a project in front", () => {
  it("has the project's apps first, with what is shared with it alone, and chooses for that project", async () => {
    contexts.value = tree({ project: "prj_2" });
    catalog = [...catalog, entry("com.a.plan", "Launch plan", { scopeKind: "project", scopeId: "prj_2" })];
    await open();
    expect(groups()).toEqual([["For Launch", "Launch plan", "Lunch picker"], ["Others in Sales", "Rota", "Stock list"]]);
    await press("Choose apps");
    expect(document.querySelector('[role="dialog"] select')).toBeNull();
    expect([...document.querySelectorAll('[role="dialog"] .mini-check b')].map((b) => b.textContent)).toEqual(["Lunch picker", "Rota", "Stock list"]);
    await tick("Lunch picker"); await press("Save");
    // The room is the workspace's, also from here.
    expect(room.write.mock.calls.at(-1)?.[0]).toMatchObject({ kind: "workspace", workspaceId: "ws_1" });
    expect(groups()[0]).toEqual(["For Launch", "Launch plan"]);
  });
});

describe("an app's page", () => {
  const part = () => root.querySelector('[aria-labelledby="made-projects-h"]')?.textContent;
  it("says which projects it is in, and changes that", async () => {
    await open({ made: "com.a.lunch" });
    expect(part()).toContain("Used for Launch.");
    await press("Choose the projects Lunch picker is in"); await tick("Autumn fair"); await press("Save");
    expect(part()).toContain("Used for Autumn fair and Launch.");
  });
  it("says nothing to someone who only looks at an app in no project, and nothing of one for chosen people", async () => {
    contexts.value = tree({ role: "viewer" });
    await open({ made: "com.a.rota" });
    expect(part()).toBeUndefined();
    act(() => render(null, root)); contexts.value = tree();
    catalog = [entry("com.a.rota", "Rota", { forPeople: true })];
    await open({ made: "com.a.rota" });
    expect(root.querySelector("h1")?.textContent).toBe("Rota");
    expect(part()).toBeUndefined();
  });
});
