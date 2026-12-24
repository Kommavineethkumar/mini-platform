// @vitest-environment happy-dom
// Something an app made for a project goes in it (labs.projects; docs/design/projects.md, "In the apps"): the sender's own thing, once it is
// listed, only with the lab on and nobody else looking, and never from a frame of another workspace.
import { h as el, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { presenting } from "../state/audience";
import { type AppMessage, parseAppMessage } from "../state/bridgeMsg";
import { builderInstallRequest } from "../state/builderHook";
import { labProjects } from "../state/labSignals";
import { emptyProjects } from "../state/projects";
import { enterProject, joinInstalled, leaveProject, projects, projectsLocked, projectsState } from "../state/projectsStore";
import { sidebarEntries } from "../state/sidebar";
import { apps, contexts } from "../state/store";
import type { FrameCtx } from "./bridge";

const h = vi.hoisted(() => ({ tap: undefined as undefined | ((ctx: unknown, msg: unknown) => void), review: undefined as undefined | { onDone: (app: unknown) => void; onClose: () => void } }));
vi.mock("../pages/library/InstallFlow", () => ({ InstallFlow: (p: { onDone: (app: unknown) => void; onClose: () => void }) => { h.review = p; return null; } }));
vi.mock("./bridge", async (o) => ({ ...(await o<object>()), tapFrameMessages: (fn: (ctx: unknown, msg: unknown) => void) => { h.tap = fn; return () => {}; } }));
const { BuilderDialog } = await import("./BuilderDialog");
const { wireProjectKeepFrames } = await import("./projectKeepFrames");

const BUILDER = "dev.mini.builder", TRIP = "pj_aaaaaaaa", WORK = "pj_bbbbbbbb";
const from = (appId: string, workspace = "local:w1") => ({ appId, ready: true, context: { workspace } }) as unknown as FrameCtx;
const keep = (ctx: FrameCtx, project?: string, id = "app:1") => h.tap?.(ctx, { type: "project.keep", id, ...(project ? { project } : {}) } as AppMessage);
const list = (...ids: string[]) => { sidebarEntries.value = ids.map((id) => ({ appId: BUILDER, id, kind: "item", title: `App ${id}` })); };
const inside = (id: string) => projects.value.find((p) => p.id === id)?.items.map((i) => `${i.appId} ${i.id}`);

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  contexts.value = { active: { workspace: "local:w1" }, local: [{ id: "local:w1", name: "Personal" }, { id: "local:w2", name: "Other" }], accounts: [] } as never;
  apps.value = [[BUILDER, "Builder"], ["dev.mini.notes", "Notes"]].map(([id, name]) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [] } })) as never;
  projectsLocked.value = false; sidebarEntries.value = [];
  projectsState.value = { ...emptyProjects(), projects: [[TRIP, "Trip"], [WORK, "Work"]].map(([id = "", name = ""]) => ({ id, name, color: "blue", apps: [], items: [], openedAt: 1, createdAt: 1 })) };
  labProjects.value = true; wireProjectKeepFrames();
});
afterEach(() => { leaveProject(); labProjects.value = false; presenting.value = false; projectsState.value = emptyProjects(); sidebarEntries.value = []; contexts.value = null; apps.value = []; vi.unstubAllGlobals(); });

it("puts it in the project it names, once it is listed", () => {
  keep(from(BUILDER), TRIP);
  expect(inside(TRIP)).toEqual([]);
  list("app:0", "app:1");
  expect(inside(TRIP)).toEqual([`${BUILDER} app:1`]);
  expect(inside(WORK)).toEqual([]);
});

it("without a name, in the one the window is in, and in none when it is in none", () => {
  keep(from(BUILDER)); list("app:1");
  expect([inside(TRIP), inside(WORK)]).toEqual([[], []]);
  enterProject(WORK); keep(from(BUILDER));
  expect(inside(WORK)).toEqual([`${BUILDER} app:1`]);
});

it("takes only the sender's own things, from this workspace, for a project that is there", () => {
  list("app:1");
  keep(from("dev.mini.notes"), TRIP);
  keep(from(BUILDER, "local:w2"), TRIP);
  keep(from(BUILDER), "pj_cccccccc");
  expect([inside(TRIP), inside(WORK)]).toEqual([[], []]);
});

it("does nothing while presenting, with a file from a newer Mini, or with the lab off", () => {
  list("app:1");
  presenting.value = true; keep(from(BUILDER), TRIP); presenting.value = false;
  projectsLocked.value = true; keep(from(BUILDER), TRIP); projectsLocked.value = false;
  labProjects.value = false; keep(from(BUILDER), TRIP); labProjects.value = true;
  expect(inside(TRIP)).toEqual([]);
});

it("reads only a well formed message", () => {
  const frame = {}, read = (m: object) => parseAppMessage({ source: frame, origin: "null", data: { mini: 1, type: "project.keep", ...m } } as never, frame);
  expect(read({ id: "app:1", project: TRIP, appId: "dev.mini.notes" })).toEqual({ type: "project.keep", id: "app:1", project: TRIP });
  expect(read({ id: "app:1" })).toEqual({ type: "project.keep", id: "app:1" });
  for (const bad of [{}, { id: "" }, { id: 4 }, { id: "x".repeat(2049) }, { id: "app:1", project: "team:p1" }, { id: "app:1", project: 4 }]) expect(read(bad)).toBeNull();
});

it("an app added to Mini joins every project that holds it in Builder, once, and no other", () => {
  keep(from(BUILDER), TRIP); list("app:1");
  const apps = (id: string) => projects.value.find((p) => p.id === id)?.apps;
  joinInstalled("app:1", "com.acme.tally"); joinInstalled("app:1", "com.acme.tally");
  expect([apps(TRIP), apps(WORK)]).toEqual([["com.acme.tally"], []]);
  labProjects.value = false; joinInstalled("app:1", "com.acme.other"); labProjects.value = true;
  projectsLocked.value = true; joinInstalled("app:1", "com.acme.other"); projectsLocked.value = false;
  projectsState.value = { ...projectsState.value, projects: projectsState.value.projects.map((p) => ({ ...p, apps: Array.from({ length: 24 }, (_, i) => `com.acme.a${i}`) })) };
  joinInstalled("app:1", "com.acme.other");
  expect(apps(TRIP)).not.toContain("com.acme.other");
});

it("joins when the install review ends with the app installed, and not when it is closed", async () => {
  keep(from(BUILDER), TRIP); list("app:1");
  const root = document.createElement("div");
  const review = async () => { builderInstallRequest.value = { name: "Tally", base64: "QQ==", row: "app:1" }; await act(async () => { render(el(BuilderDialog, {}), root); }); };
  const apps = () => projects.value.find((p) => p.id === TRIP)?.apps;
  await review();
  await act(async () => { h.review?.onClose(); });
  expect([builderInstallRequest.value, apps()]).toEqual([null, []]);
  await review();
  await act(async () => { h.review?.onDone({ id: "com.acme.tally" }); });
  expect([builderInstallRequest.value, apps()]).toEqual([null, ["com.acme.tally"]]);
  render(null, root);
});
