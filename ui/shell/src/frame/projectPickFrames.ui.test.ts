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
import { newProject, projectCarry, projectPick, projects, projectsLocked, projectsState } from "../state/projectsStore";
import { sidebarEntries } from "../state/sidebar";
import { apps, contexts, focusedId, layout, toasts } from "../state/store";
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

it("takes a page by its address from the Browser alone, as a page that is not open", () => {
  const B = "dev.mini.browser", BROWSER = frame(B), url = "https://a.test/tram";
  const page = { type: "project.pick", items: [{ id: `page:${url}`, title: "Tram", url }] };
  newProject([], { name: "Trip" });
  act(() => render(el(ProjectPickMount, {}), root));
  say(FILES, page); say(FILES, { type: "project.carry", items: page.items });
  expect(projectPick.value).toBeNull();
  expect(projectCarry.value).toEqual([]);
  say(BROWSER, page);
  act(() => row("Trip").click());
  expect(projects.value[0]?.items).toMatchObject([{ appId: B, id: `page:${url}`, kind: "tab", title: "Tram", url }]);
  // The tab that opens it is that page.
  sidebarEntries.value = [{ appId: B, id: "t9", kind: "tab", title: "Tram", url }];
  say(BROWSER, page);
  expect(row("Trip").getAttribute("aria-current")).toBe("true");
});

it("hears nothing of the Browser while a private or an agent's tab is in front, nor of an agent's or an unlisted tab", () => {
  const B = "dev.mini.browser", BROWSER = frame(B), url = "https://a.test/";
  const tab = (id: string, x: object = {}) => ({ appId: B, id, kind: "tab" as const, title: id, url: `https://${id}.test/`, ...x });
  const page = { type: "project.pick", items: [{ id: `page:${url}`, title: "A", url }] }, open = (id: string) => ({ type: "project.pick", items: [{ id, title: "x" }] });
  apps.value = [{ id: B, enabled: true, scope: { kind: "local" }, manifest: { id: B, name: "Browser", capabilities: [], views: [] } }] as never;
  layout.value = { mode: 1, items: [{ id: "v1", appId: B, viewId: "main", slot: "pane" }] } as never; focusedId.value = "v1";
  for (const f of [{ private: true, state: { active: true } }, { subtitle: "Private", url: undefined, state: { active: true } }, { state: { agent: true, active: true } }]) {
    sidebarEntries.value = [tab("f", f), tab("t")];
    say(BROWSER, page); say(BROWSER, open("t"));
    expect(projectPick.value).toBeNull();
  }
  sidebarEntries.value = [tab("t", { state: { active: true } }), tab("g", { state: { agent: true } })];
  say(BROWSER, open("g")); say(BROWSER, open("nowhere"));
  expect(projectPick.value).toBeNull();
  say(BROWSER, open("t"));
  expect(projectPick.value?.rows).toMatchObject([{ id: "t", kind: "tab" }]);
  layout.value = { mode: 1, items: [] }; focusedId.value = null;
});

it("reads an address only when it is clean, and gives the page its id itself", () => {
  const src = {}, read = (items: object[]) => parseAppMessage({ source: src, origin: "null", data: { mini: 1, type: "project.pick", items } } as never, src);
  expect(read([{ url: "https://A.test/x?q=1", title: "A" }])).toEqual({ type: "project.pick", items: [{ id: "page:https://a.test/x?q=1", title: "A", url: "https://a.test/x?q=1" }] });
  for (const url of ["https://a.test/?access_token=s", "https://v:pw@a.test/", "https://a.test/#access_token=s", "file:///etc/hosts", "data:text/html,hi", "mini://history", "javascript:alert(1)", "about:blank", `https://a.test/${"x".repeat(2100)}`, 7, null, ""]) expect(read([{ url, title: "A" }]), String(url)).toBeNull();
  expect(read([{ id: "t1", url: "https://a.test/", title: "A" }])).toBeNull();
});

it("reads only a well formed message, and never whose app it says it is", () => {
  const src = {}, read = (m: object) => parseAppMessage({ source: src, origin: "null", data: { mini: 1, ...m } } as never, src);
  const pick = (m: object) => read({ type: "project.pick", ...m });
  expect(pick({ items: [{ ...ITEM, appId: "dev.mini.vault", kind: "tab" }, ITEM], app: "x" })).toEqual({ type: "project.pick", items: [ITEM] });
  expect(pick({ items: [{ id: "a", title: `A\u202e\n${"b".repeat(200)}` }], at: { x: 3, y: 4 } })).toMatchObject({ items: [{ title: `A ${"b".repeat(117)}…` }], at: { x: 3, y: 4 } });
  expect(pick({ items: [{ id: "é".repeat(100), title: "" }] })).not.toBeNull();
  const many = Array.from({ length: 51 }, (_, i) => ({ id: `${i}`, title: "t" }));
  for (const bad of [{}, { items: [] }, { items: many }, { items: [null] }, { items: [{ id: "" , title: "t" }] }, { items: [{ id: " a", title: "t" }] }, { items: [{ id: "a\nb", title: "t" }] }, { items: [{ id: "é".repeat(101), title: "t" }] }, { items: [{ id: "a" }] }, { items: [ITEM], at: null }, { items: [ITEM], at: { x: Number.NaN, y: 1 } }]) expect(pick(bad)).toBeNull();
  expect(read({ type: "project.carry", items: [] })).toEqual({ type: "project.carry", items: [] });
  expect(read({ type: "project.carry" })).toBeNull();
});
