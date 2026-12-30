// @vitest-environment happy-dom
// "Add to project…" from inside an app (labs.projects; docs/design/projects.md, "From inside an app"): the shell's own picker opens for
// the app's own things, nothing is added without a press there, and the app hears only whether it may offer the command.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h as el, render } from "preact";
import { act } from "preact/test-utils";
import { CARRY_MARK } from "@mini/types/projectPick";
import { presenting } from "../state/audience";
import type { AppMessage } from "../state/bridgeMsg";
import { parseAppMessage } from "../state/bridgeMsg";
import { labProjects } from "../state/labSignals";
import { emptyProjects } from "../state/projects";
import { leaveProject, newProject, projectCarry, projectPick, projects, projectsLocked, projectsState } from "../state/projectsStore";
import { sidebarEntries } from "../state/sidebar";
import { apps, contexts, toasts } from "../state/store";
import type { FrameCtx } from "./bridge";
import { ProjectPickMount } from "./sidebar/ProjectPanels";
import { ProjectsShelf } from "./sidebar/Projects";

const h = vi.hoisted(() => ({ frames: [] as unknown[], sent: [] as { to: string; name: string; args: unknown }[], tap: undefined as undefined | ((ctx: unknown, msg: unknown) => void), keyboard: true }));
vi.mock("./bridge", async (o) => ({
  ...(await o<object>()), allFrames: () => h.frames, onFrameReady: vi.fn(),
  post: (ctx: { appId: string }, m: { name: string; args: unknown }) => { h.sent.push({ to: ctx.appId, name: m.name, args: m.args }); },
  tapFrameMessages: (fn: (ctx: unknown, msg: unknown) => void) => { h.tap = fn; return () => {}; },
}));
vi.mock("./runKeys", async (o) => ({ ...(await o<object>()), frameHasKeyboard: () => h.keyboard }));
const { wireProjectPickFrames } = await import("./projectPickFrames");

const frame = (appId: string, workspace = "local:w1") => ({ appId, ready: true, context: { workspace } }) as unknown as FrameCtx;
const FILES = frame("dev.mini.files"), NOTES = frame("dev.mini.notes"), AWAY = frame("dev.mini.files", "local:w2");
h.frames.push(FILES, NOTES);
const ITEM = { id: "open:Trip/map.pdf", title: "map.pdf" };
const say = (from: FrameCtx, m: Record<string, unknown>) => act(() => { h.tap?.(from, m as AppMessage); });
const ask = (from: FrameCtx) => say(from, { type: "project.pick", items: [ITEM] });
let root: HTMLElement;
const menu = () => [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")];
const row = (words: string) => { const r = menu().find((m) => m.textContent?.includes(words)); if (!r) throw new Error(`no ${words}`); return r; };

beforeEach(() => {
  localStorage.clear();
  root = document.body.appendChild(document.createElement("div"));
  h.sent = []; h.keyboard = true; projectsLocked.value = false; projectsState.value = emptyProjects(); sidebarEntries.value = []; toasts.value = [];
  contexts.value = { active: { workspace: "local:w1" }, local: [{ id: "local:w1", name: "Personal" }], accounts: [] } as never;
  apps.value = [{ id: "dev.mini.files", enabled: true, scope: { kind: "local" }, manifest: { id: "dev.mini.files", name: "Files", capabilities: [], views: [] } }] as never;
  wireProjectPickFrames(); labProjects.value = true;
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  projectPick.value = null; labProjects.value = false; presenting.value = false; projectsState.value = emptyProjects(); contexts.value = null; toasts.value = [];
});

it("tells the apps on its list only that they may offer it, and takes it back", () => {
  newProject([], { name: "Secret trip" });
  expect(h.sent).toEqual([{ to: "dev.mini.files", name: "labs.projects.pick", args: { on: true } }]);
  presenting.value = true;
  expect(h.sent.at(-1)?.args).toEqual({ on: false });
  presenting.value = false; projectsLocked.value = true;
  expect(h.sent.at(-1)?.args).toEqual({ on: false });
  projectsLocked.value = false; labProjects.value = false;
  expect(h.sent.at(-1)?.args).toEqual({ on: false });
  expect(JSON.stringify(h.sent)).not.toContain("Secret");
});

it("adds only on a press in the shell's picker, marks where it is already, and has an Undo", () => {
  const id = newProject([], { name: "Trip" });
  act(() => render(el(ProjectPickMount, {}), root));
  ask(FILES);
  expect(projects.value[0]?.items).toEqual([]);
  h.sent = [];
  act(() => row("Trip").click());
  expect(projects.value.find((p) => p.id === id)?.items).toMatchObject([{ appId: "dev.mini.files", id: ITEM.id, kind: "item", title: "map.pdf" }]);
  expect(projectPick.value).toBeNull();
  expect(h.sent).toEqual([]);
  expect(toasts.value.at(-1)).toMatchObject({ text: "Added to Trip.", action: "Undo" });
  ask(FILES);
  expect(row("Trip").getAttribute("aria-checked") ?? row("Trip").getAttribute("aria-current")).toBe("true");
  act(() => { toasts.value.at(-1)?.onAction?.(); });
  expect(projects.value[0]?.items).toEqual([]);
});

it("starts a new project with it", () => {
  act(() => render(el(ProjectPickMount, {}), root));
  ask(FILES);
  act(() => row("New project").click());
  expect(projects.value[0]?.items.map((i) => i.id)).toEqual([ITEM.id]);
});

it("takes the row's own word where the sidebar lists it, and never a hidden one", () => {
  sidebarEntries.value = [{ appId: "dev.mini.files", id: ITEM.id, kind: "item", title: "The map", private: true }];
  ask(FILES);
  expect(projectPick.value?.rows[0]).toMatchObject({ title: "The map", private: true });
  newProject([], { name: "Trip" });
  act(() => render(el(ProjectPickMount, {}), root));
  expect(document.body.textContent).toContain("This can't go in a project");
});

it("opens for no other app, another workspace, a frame without the keyboard, or while it is not offered", () => {
  ask(NOTES); ask(AWAY);
  h.keyboard = false; ask(FILES); h.keyboard = true;
  presenting.value = true; ask(FILES); presenting.value = false;
  projectsLocked.value = true; ask(FILES); projectsLocked.value = false;
  labProjects.value = false; ask(FILES);
  expect(projectPick.value).toBeNull();
});

it.each(["off", "presenting", "locked"] as const)("retires an open picker across a %s visit and requires a fresh request", async (why) => {
  act(() => render(el(ProjectPickMount, {}), root));
  ask(FILES);
  expect(projectPick.value?.rows[0]?.id).toBe(ITEM.id);
  expect(document.body.textContent).toContain("Add to project");
  const set = (retire: boolean) => act(() => {
    if (why === "off") labProjects.value = !retire;
    else if (why === "presenting") presenting.value = retire;
    else projectsLocked.value = retire;
  });
  await set(true);
  expect(projectPick.value).toBeNull();
  expect(document.body.textContent).not.toContain("Add to project");
  await set(false);
  expect(projectPick.value).toBeNull();
  expect(document.body.textContent).not.toContain("Add to project");
  ask(FILES);
  expect(projectPick.value?.rows[0]?.id).toBe(ITEM.id);
  expect(document.body.textContent).toContain("Add to project");
  expect(projects.value).toEqual([]);
});

it("adds nothing without a press for Files or Reader, whatever they say", () => {
  const id = newProject([], { name: "Trip", enter: true });
  say(FILES, { type: "project.pick", items: [ITEM], here: true });
  expect(projects.value.find((p) => p.id === id)?.items).toEqual([]);
  expect(projectPick.value).toBeNull();
  leaveProject();
});

it("takes a drag from the app's list on a project, only with its mark and until it is over", () => {
  newProject([], { name: "Trip" });
  act(() => render(el(ProjectsShelf, { compact: false }), root));
  const drop = (types: string[]) => act(() => {
    const e = Object.assign(new Event("ondrop" in root ? "drop" : "Drop", { bubbles: true, cancelable: true }), { dataTransfer: { types, dropEffect: "none" } });
    root.querySelector(".pj-row")?.dispatchEvent(e);
  });
  const inside = () => projects.value[0]?.items.map((i) => i.id);
  say(AWAY, { type: "project.carry", items: [ITEM] });
  say(NOTES, { type: "project.carry", items: [ITEM] });
  drop([CARRY_MARK]);
  expect(inside()).toEqual([]);
  say(FILES, { type: "project.carry", items: [ITEM] });
  expect(root.textContent).toContain("New project with this");
  drop(["Files"]);
  expect(inside()).toEqual([]);
  say(FILES, { type: "project.carry", items: [] });
  drop([CARRY_MARK]);
  expect(inside()).toEqual([]);
  say(FILES, { type: "project.carry", items: [ITEM] });
  drop([CARRY_MARK]);
  expect(inside()).toEqual([ITEM.id]);
  expect(projectCarry.value).toEqual([]);
  // A frame that went away mid-drag: the pointer moving here says that drag is over.
  say(FILES, { type: "project.carry", items: [ITEM] });
  window.dispatchEvent(new Event("pointermove"));
  expect(projectCarry.value).toEqual([]);
});

it("reads only a well formed message, and never whose app it says it is", () => {
  const src = {}, read = (m: object) => parseAppMessage({ source: src, origin: "null", data: { mini: 1, ...m } } as never, src);
  const pick = (m: object) => read({ type: "project.pick", ...m });
  expect(pick({ items: [{ ...ITEM, appId: "dev.mini.vault", kind: "tab" }, ITEM], app: "x" })).toEqual({ type: "project.pick", items: [ITEM] });
  expect(pick({ items: [{ id: "a", title: `A\u202e\n${"b".repeat(200)}` }], at: { x: 3, y: 4 } })).toMatchObject({ items: [{ title: `A ${"b".repeat(117)}…` }], at: { x: 3, y: 4 } });
  expect(pick({ items: [{ id: "é".repeat(100), title: "" }] })).not.toBeNull();
  const many = Array.from({ length: 51 }, (_, i) => ({ id: `${i}`, title: "t" }));
  for (const bad of [{}, { items: [] }, { items: many }, { items: [null] }, { items: [{ id: "" , title: "t" }] }, { items: [{ id: " a", title: "t" }] }, { items: [{ id: "a\nb", title: "t" }] }, { items: [{ id: "é".repeat(101), title: "t" }] }, { items: [{ id: "a" }] }, { items: [ITEM], at: null }, { items: [ITEM], at: { x: Number.NaN, y: 1 } }]) expect(pick(bad)).toBeNull();
  expect(pick({ items: [ITEM], here: true, at: { x: 1, y: 2 } })).toEqual({ type: "project.pick", items: [ITEM], here: true });
  for (const here of [false, "yes", 1, null]) expect(pick({ items: [ITEM], here })).toBeNull();
  expect(read({ type: "project.carry", items: [] })).toEqual({ type: "project.carry", items: [] });
  expect(read({ type: "project.carry" })).toBeNull();
});
