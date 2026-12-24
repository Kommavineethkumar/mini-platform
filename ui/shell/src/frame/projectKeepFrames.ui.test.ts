// @vitest-environment happy-dom
// "Keep pages I open here" (labs.projects; docs/design/projects.md): off until the person turns it on for a project; then a page they opened
// in the Browser themselves goes in once they stayed on it, said once in a visit, never twice, and nothing of it reaches a team.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h as el, render } from "preact";
import { act } from "preact/test-utils";
import { parseAppMessage, type AppMessage } from "../state/bridgeMsg";
import { api } from "../api/client";
import { presenting } from "../state/audience";
import { labProjects } from "../state/labSignals";
import { emptyProjects } from "../state/projects";
import { addToProject, enterProject, leaveProject, newProject, passOver, projects, projectsKey, projectsState, removeFromProject, removeRow, setKeep } from "../state/projectsStore";
import { sidebarEntries } from "../state/sidebar";
import { keyOf, type SbEntry } from "../state/sidebarModel";
import { apps, contexts, focusedId, layout, toasts } from "../state/store";
import type { FrameCtx } from "./bridge";
import { ProjectMenu } from "./sidebar/ProjectPanels";
import { ProjectHead } from "./sidebar/Projects";

const h = vi.hoisted(() => ({ frames: [] as unknown[], sent: [] as { to: string; name: string; args: unknown }[], tap: undefined as undefined | ((ctx: unknown, msg: unknown) => void) }));
vi.mock("./bridge", async (o) => ({
  ...(await o<object>()), allFrames: () => h.frames, onFrameReady: vi.fn(),
  post: (ctx: { appId: string }, m: { name: string; args: unknown }) => { h.sent.push({ to: ctx.appId, name: m.name, args: m.args }); },
  tapFrameMessages: (fn: (ctx: unknown, msg: unknown) => void) => { h.tap = fn; return () => {}; },
}));
const { wireProjectKeepFrames } = await import("./projectKeepFrames");

const B = "dev.mini.browser";
const frame = (appId: string, workspace = "local:w1") => ({ appId, ready: true, context: { workspace } }) as unknown as FrameCtx;
const BROWSER = frame(B), NOTES = frame("dev.mini.notes"), AWAY = frame(B, "local:w2");
h.frames.push(BROWSER, NOTES);
const tab = (id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, url: `https://${id}.test/`, ...x });
const front = (e: SbEntry, ...rest: SbEntry[]) => act(() => { sidebarEntries.value = [{ ...e, state: { ...e.state, active: true } }, ...rest]; });
const opened = (id: string, from = BROWSER) => act(() => { h.tap?.(from, { type: "project.opened", id } as AppMessage); });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const inside = () => projects.value.find((p) => p.name === "Trip")?.items.map((i) => i.url);
const keepWords = () => h.sent.filter((s) => s.name === "labs.projects.keep");

let id: string, root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear(); sessionStorage.clear(); h.sent = [];
  root = document.body.appendChild(document.createElement("div"));
  projectsState.value = emptyProjects(); sidebarEntries.value = []; toasts.value = [];
  contexts.value = { active: { workspace: "local:w1" }, local: [{ id: "local:w1", name: "Personal" }], accounts: [] } as never;
  apps.value = [{ id: B, enabled: true, scope: { kind: "local" }, manifest: { id: B, name: "Browser", capabilities: [], views: [{ id: "main", title: "Browser", slots: ["pane"], default: "pane" }] } }] as never;
  layout.value = { mode: 1, items: [{ id: "v1", appId: B, viewId: "main", slot: "pane" }] } as never; focusedId.value = "v1";
  wireProjectKeepFrames(); labProjects.value = true;
  id = newProject([], { name: "Trip", enter: true }) ?? "";
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); leaveProject();
  labProjects.value = false; presenting.value = false; projectsState.value = emptyProjects(); sidebarEntries.value = []; contexts.value = null; toasts.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null;
  vi.useRealTimers(); vi.restoreAllMocks();
});

it("is off until it is ticked in the project's menu: the Browser is told nothing, and nothing goes in", () => {
  front(tab("a")); opened("a"); wait(60_000);
  expect(inside()).toEqual([]);
  expect(keepWords()).toEqual([]);
  act(() => render(el(ProjectMenu, { at: { id, x: 0, y: 0 }, onClose: () => {} }), root));
  const row = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((m) => m.textContent?.includes("Keep pages I open here"));
  expect(row()?.getAttribute("aria-current")).toBeNull();
  act(() => row()?.click());
  expect(row()?.getAttribute("aria-current")).toBe("true");
  expect(JSON.parse(localStorage.getItem(projectsKey("local:w1")) ?? "{}").projects[0].keep).toBe(true);
  expect(keepWords()).toEqual([{ to: B, name: "labs.projects.keep", args: { on: true } }]);
  act(() => row()?.click());
  expect(keepWords().at(-1)?.args).toEqual({ on: false });
  expect(localStorage.getItem(projectsKey("local:w1"))).not.toContain("keep");
});

it("puts a page in after ten seconds in front, says so once, and keeps the next one quietly", () => {
  setKeep(id, true);
  front(tab("a")); opened("a"); wait(9_900);
  expect(inside()).toEqual([]);
  wait(200);
  expect(inside()).toEqual(["https://a.test/"]);
  expect(toasts.value.map((t) => [t.text, t.action])).toEqual([["This page is now in Trip, and so are others you open here.", "Undo"]]);
  toasts.value = [];
  opened("b"); front(tab("b"), tab("a")); wait(10_100);
  expect(inside()).toEqual(["https://a.test/", "https://b.test/"]);
  expect(toasts.value).toHaveLength(0);
  // Another visit says it again.
  leaveProject(); enterProject(id); toasts.value = [];
  opened("c"); front(tab("c")); wait(10_100);
  expect(toasts.value).toHaveLength(1);
});

it("starts again when the person goes on to another page or tab, and waits while the window is hidden", () => {
  setKeep(id, true);
  front(tab("a")); opened("a"); wait(6_000);
  front(tab("a", { url: "https://a.test/next" })); wait(6_000);
  expect(inside()).toEqual([]);
  const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  act(() => { document.dispatchEvent(new Event("visibilitychange")); }); wait(60_000);
  expect(inside()).toEqual([]);
  hidden.mockReturnValue("visible");
  act(() => { document.dispatchEvent(new Event("visibilitychange")); }); wait(10_100);
  expect(inside()).toEqual(["https://a.test/next"]);
});

it("never puts back what was taken out, by Undo, from the list or in another window", () => {
  setKeep(id, true);
  front(tab("a")); opened("a"); wait(10_100);
  act(() => { toasts.value.at(-1)?.onAction?.(); });
  expect(inside()).toEqual([]);
  wait(60_000);
  // Not even where its tab goes next, or opened again in another tab.
  front(tab("a", { url: "https://a.test/next" })); wait(60_000);
  opened("a2"); front(tab("a2", { url: "https://a.test/" })); wait(60_000);
  expect(inside()).toEqual([]);

  opened("b"); front(tab("b")); wait(10_100);
  act(() => removeRow(id, tab("b"))); wait(60_000);
  opened("c"); front(tab("c")); act(() => passOver(tab("c"))); wait(60_000);
  // The Undo of adding it by hand is a no too.
  opened("d"); front(tab("d")); act(() => { addToProject(id, [tab("d")]); }); act(() => { toasts.value.at(-1)?.onAction?.(); }); wait(60_000);
  opened("e"); front(tab("e")); act(() => { addToProject(id, [tab("e")]); }); act(() => removeFromProject(id, new Set([keyOf(tab("e"))]))); wait(60_000);
  expect(inside()).toEqual([]);

  opened("f"); front(tab("f")); wait(10_100);
  expect(inside()).toEqual(["https://f.test/"]);
  const other = { ...projectsState.value, projects: projectsState.value.projects.map((p) => ({ ...p, items: [] })) };
  act(() => { projectsState.value = other; }); wait(60_000);
  expect(inside()).toEqual([]);
});

it("takes the word only of the Browser in this workspace, for a tab the person may keep", () => {
  setKeep(id, true);
  front(tab("a")); opened("a", NOTES); opened("a", AWAY); wait(20_000);
  for (const x of [{ private: true }, { subtitle: "Private", url: undefined }, { state: { agent: true } }, { url: "file:///a" }, { from: [{ rel: "opened", id: "s", appId: "dev.mini.terminal" }] }] as Partial<SbEntry>[]) { opened("p"); front(tab("p", x)); wait(20_000); }
  // Opened before the choice was made, or not by the person: the Browser said nothing of it.
  front(tab("z")); wait(20_000);
  expect(inside()).toEqual([]);
  expect(JSON.stringify(keepWords())).not.toContain("Trip");
});

it("stops while presenting, on leaving the project and with the switch off", () => {
  setKeep(id, true);
  front(tab("a")); opened("a"); wait(5_000);
  act(() => { presenting.value = true; });
  expect(keepWords().at(-1)?.args).toEqual({ on: false });
  wait(20_000);
  act(() => { presenting.value = false; }); opened("a"); wait(5_000);
  act(() => leaveProject()); opened("a"); wait(20_000);
  act(() => enterProject(id)); opened("a"); wait(5_000);
  act(() => { labProjects.value = false; }); wait(20_000);
  act(() => { labProjects.value = true; });
  expect(inside()).toEqual([]);
});

it("in a team's project stays on this device: nothing is asked of the team's Portal", () => {
  const portal = vi.spyOn(api, "portal").mockResolvedValue({ snapshots: [] });
  contexts.value = { active: { workspace: "a1/w2", account: "a1", org: "a1/o1" }, local: [], accounts: [{ id: "a1", user: { id: "u1", name: "V" }, orgs: [{ id: "a1/o1", name: "Acme", workspaces: [{ id: "a1/w2", name: "Design", projects: [{ id: "a1/p1", name: "Launch" }] }] }] }] } as never;
  const team = projects.value.find((p) => p.team);
  if (!team) throw new Error("no team project");
  enterProject(team.id); setKeep(team.id, true);
  const mine = projects.value.find((p) => p.team);
  expect(mine?.keep).toBe(true);
  h.tap?.({ ...BROWSER, context: { workspace: "a1/w2" } }, { type: "project.opened", id: "a" });
  front(tab("a")); wait(10_100);
  expect(projects.value.find((p) => p.team)?.items.map((i) => [i.url, i.shareId])).toEqual([["https://a.test/", undefined]]);
  expect(portal.mock.calls.every(([, method]) => method === "GET")).toBe(true);
});

it("says on the band that it is on, before the first page too", () => {
  const p = () => { const x = projects.value.find((y) => y.id === id); if (!x) throw new Error("no project"); return x; };
  act(() => render(el(ProjectHead, { p: p() }), root));
  expect(root.querySelector(".pj-band")).toBeNull();
  act(() => { setKeep(id, true); });
  act(() => render(el(ProjectHead, { p: p() }), root));
  expect(root.querySelector(".pj-app")?.getAttribute("aria-label")).toBe("Open Browser. Pages you open here are kept");
  expect(root.querySelector(".pj-keeps")).not.toBeNull();
});

it("reads only a tab's id from the Browser", () => {
  const src = {}, read = (m: object) => parseAppMessage({ source: src, origin: "null", data: { mini: 1, type: "project.opened", ...m } } as never, src);
  expect(read({ id: "t1", url: "https://a.test/?token=x", project: "pj" })).toEqual({ type: "project.opened", id: "t1" });
  for (const bad of [{}, { id: "" }, { id: 1 }, { id: "a\nb" }, { id: "x".repeat(201) }]) expect(read(bad)).toBeNull();
});
