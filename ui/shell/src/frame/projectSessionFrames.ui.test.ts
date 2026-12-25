// @vitest-environment happy-dom
// Which project a running terminal is of (Labs: `labs.projectdesk`; docs/design/projects.md, "In Terminal"): what the shell takes from
// Terminal and what it refuses, what the sidebar then lists in each project, that nothing of it is written down or told to the Agent, and
// the variables of a project in a terminal that Terminal started.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h as el, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { presenting } from "../state/audience";
import { parseAppMessage, type AppMessage } from "../state/bridgeMsg";
import { labProjectDesk, labProjects } from "../state/labSignals";
import { setLiveFrames } from "../state/liveFrames";
import { sessionsSaid } from "../state/projectSessions";
import { emptyProjects } from "../state/projects";
import { addToProject, currentProject, enterProject, leaveProject, looseRows, newProject, projectBrief, projectPick, projects, projectsKey, projectsLocked, projectsState, saveEnvironment } from "../state/projectsStore";
import { folded, sidebarEntries, sidebarLayout } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import { apps, boot, contexts, focusedId, layout, toasts } from "../state/store";
import type { FrameCtx } from "./bridge";
import { Sidebar } from "./Sidebar";
import { projectMenuFor } from "./sidebar/projectMenu";
import { ProjectPickMount } from "./sidebar/ProjectPanels";

// For the whole file: a refresh that waits behind one test must find no host in the next.
vi.stubGlobal("fetch", () => new Promise(() => {}));
const h = vi.hoisted(() => ({ frames: [] as unknown[], sent: [] as { to: unknown; name: string; args: Record<string, unknown> }[], taps: [] as ((ctx: unknown, msg: unknown) => void)[], ready: [] as ((ctx: unknown) => void)[] }));
vi.mock("./bridge", async (o) => ({
  ...(await o<object>()), allFrames: () => h.frames, onFrameReady: (fn: (ctx: unknown) => void) => { h.ready.push(fn); return () => {}; },
  post: (ctx: unknown, m: { name: string; args: Record<string, unknown> }) => { h.sent.push({ to: ctx, name: m.name, args: m.args }); },
  tapFrameMessages: (fn: (ctx: unknown, msg: unknown) => void) => { h.taps.push(fn); return () => {}; },
}));
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn(async () => null), sidebarCreate: vi.fn() }));
const { wireProjectSessionFrames } = await import("./projectSessionFrames");

const TERM = "dev.mini.terminal", WS = "local:w1";
const frame = (appId: string, workspace = WS) => ({ appId, ready: true, context: { workspace } }) as unknown as FrameCtx;
const TERMINAL = frame(TERM), SECOND = frame(TERM), NOTES = frame("dev.mini.notes"), AWAY = frame(TERM, "local:w2");
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"], default: "pane" }] } });
const session = (id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId: TERM, id, kind: "session", title: `Shell ${id}`, openedAt: Date.now() + 5, ...x });
const tree = (workspace: string) => ({ active: { workspace }, local: [{ id: WS, name: "Personal" }, { id: "local:w2", name: "Other" }], accounts: [] }) as never;

let root: HTMLElement, shop = "", trip = "";
const say = (from: FrameCtx, m: AppMessage) => act(() => { for (const tap of h.taps) tap(from, m); });
/** As it comes from the frame: read first, then heard. */
const tell = (sessions: Record<string, string>, from = TERMINAL) => {
  const win = {}, msg = parseAppMessage({ data: { mini: 1, type: "project.sessions", sessions }, source: win, origin: "null" }, win);
  if (msg) say(from, msg);
};
const list = (sel: string) => [...root.querySelectorAll(`${sel} .sb-r .t`)].map((e) => e.textContent);
const inside = () => list(".pj-list > :not(.pj-offer)");
const offered = () => list(".pj-offer");
const frames = (...all: FrameCtx[]) => act(() => { h.frames.splice(0, h.frames.length, ...all); setLiveFrames(all.map((f, i) => [`${i}`, f.appId] as const)); });
const saved = () => localStorage.getItem(projectsKey(WS)) ?? "";
const said = () => Object.fromEntries(sessionsSaid.value);
const puts = () => h.sent.filter((m) => m.name === "labs.projectDesk.put").map((m) => m.args);

beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear();
  root = document.body.appendChild(document.createElement("div"));
  boot.value = { state: "ready" } as never;
  contexts.value = tree(WS);
  apps.value = [app(TERM, "Terminal")] as never;
  layout.value = { mode: 1, items: [] }; focusedId.value = null; folded.value = new Set(); sidebarLayout.value = "browser";
  projectsState.value = emptyProjects(); projectsLocked.value = false; sidebarEntries.value = [];
  labProjects.value = true; labProjectDesk.value = true;
  wireProjectSessionFrames();
  frames(TERMINAL, NOTES, AWAY);
  trip = newProject([], { name: "Trip" }) ?? "";
  shop = newProject([], { name: "Shop", enter: true }) ?? "";
  act(() => render(el("div", {}, el(Sidebar, {} as never), el(ProjectPickMount, {})), root));
  h.sent = [];
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  leaveProject(); labProjectDesk.value = false; labProjects.value = false; presenting.value = false; projectPick.value = null; toasts.value = [];
  sidebarEntries.value = []; contexts.value = null; vi.restoreAllMocks();
});

describe("what is taken", () => {
  it("reads a map of ids and nothing else", () => {
    const win = {}, read = (d: object) => parseAppMessage({ data: { mini: 1, ...d }, source: win, origin: "null" }, win);
    expect(read({ type: "project.sessions", sessions: { s1: "pj_1" } })).toEqual({ type: "project.sessions", sessions: [["s1", "pj_1"]] });
    const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`s${i}`, "pj_1"]));
    expect(read({ type: "project.sessions", sessions: many(200) })).not.toBeNull();
    for (const sessions of [undefined, null, "s1", ["s1"], { s1: 3 }, { s1: "" }, { s1: null }, { ["x".repeat(201)]: "pj_1" }, { s1: "x".repeat(201) }, { "a\nb": "pj_1" }, many(201)]) expect(read({ type: "project.sessions", sessions })).toBeNull();
    expect(read({ type: "project.vars", session: "s1", project: "pj_1", command: "rm" })).toEqual({ type: "project.vars", session: "s1", project: "pj_1" });
    for (const bad of [{}, { session: "s1" }, { session: 1, project: "pj_1" }, { session: "", project: "pj_1" }]) expect(read({ type: "project.vars", ...bad })).toBeNull();
  });
  it("only from a Terminal of the workspace in front, of projects the person has, with both switches on", () => {
    tell({ s1: shop }, NOTES); tell({ s1: shop }, AWAY);
    expect(said()).toEqual({});
    tell({ s1: shop, s2: "pj_gone0000" });
    expect(said()).toEqual({ s1: shop });
    act(() => { labProjectDesk.value = false; });
    expect(said()).toEqual({});
    tell({ s1: shop });
    expect(said()).toEqual({});
  });
  it("forgets it when the frame goes, starts again, or Mini is in another workspace; with two Terminals the last word counts", () => {
    frames(TERMINAL, SECOND);
    tell({ s1: shop }); tell({ s1: trip, s2: trip }, SECOND);
    expect(said()).toEqual({ s1: trip, s2: trip });
    frames(TERMINAL);
    expect(said()).toEqual({ s1: shop });
    act(() => { for (const f of h.ready) f(TERMINAL); });
    expect(said()).toEqual({});
    tell({ s1: shop });
    act(() => { contexts.value = tree("local:w2"); });
    expect(said()).toEqual({});
  });
});

describe("in the sidebar", () => {
  it("lists a project's own among its things while they run, offers no other project's, and writes nothing down", () => {
    const was = saved();
    act(() => { sidebarEntries.value = [session("s1"), session("t1"), session("n1"), session("p1", { private: true })]; });
    expect(offered().sort()).toEqual(["Shell n1", "Shell s1", "Shell t1"]);
    tell({ s1: shop, t1: trip, p1: shop });
    expect([inside(), offered()]).toEqual([["Shell s1"], ["Shell n1"]]);
    expect(looseRows.value.map((e) => e.id)).toEqual(expect.arrayContaining(["n1"]));
    expect(looseRows.value.map((e) => e.id)).not.toEqual(expect.arrayContaining(["s1"]));
    act(() => enterProject(trip));
    expect([inside(), offered()]).toEqual([["Shell t1"], []]);
    act(() => leaveProject());
    expect(root.querySelector(`[data-project="${trip}"] .sb-r`)?.getAttribute("aria-label")).toBe("Trip, 1 session");
    // Neither kept, nor in what the Agent is told.
    expect(saved()).not.toMatch(/"(?:s1|t1)"/);
    expect(JSON.parse(was).projects).toHaveLength(2);
    act(() => enterProject(shop));
    expect(projectBrief({ ...projects.value[0], items: [{ appId: TERM, id: "s1", kind: "session", title: "Shell s1", addedAt: 0 }] } as never)).not.toContain("Shell s1");
    // It ended: nothing stays.
    act(() => { sidebarEntries.value = [session("n1")]; });
    expect([inside(), offered()]).toEqual([[], []]);
  });
  it("one put in by hand is there once, and stays there when Terminal says it is of another project too", () => {
    act(() => { sidebarEntries.value = [session("s1")]; });
    act(() => { addToProject(shop, [session("s1")]); });
    tell({ s1: shop });
    expect(inside()).toEqual(["Shell s1"]);
    tell({ s1: trip });
    expect([inside(), offered()]).toEqual([["Shell s1"], []]);
    act(() => enterProject(trip));
    expect(inside()).toEqual(["Shell s1"]);
    // Adding one that is there already writes nothing.
    act(() => { addToProject(trip, [session("s1")]); });
    expect(projects.value.find((p) => p.id === trip)?.items).toEqual([]);
    expect(toasts.value.at(-1)?.text).toBe("Already in Trip.");
  });
  it("taking one out says so to Terminal, by its menu and by the picker, and Undo puts it back", () => {
    act(() => { sidebarEntries.value = [session("s1"), session("s2")]; });
    act(() => { addToProject(shop, [session("s2")]); });
    tell({ s1: shop, s2: shop });
    const menu = projectMenuFor([session("s1")], { x: 0, y: 0 });
    expect(menu?.words).toBe("Take out of Shop");
    act(() => menu?.run());
    expect(puts()).toEqual([{ workspace: WS, project: shop, sessions: ["s1"], in: false }]);
    expect(h.sent.every((m) => m.to === TERMINAL)).toBe(true);
    expect(inside()).toEqual(["Shell s2"]);
    expect(toasts.value.at(-1)).toMatchObject({ text: "Taken out of Shop. Nothing was closed.", action: "Undo" });
    act(() => { toasts.value.at(-1)?.onAction?.(); });
    expect(puts().at(-1)).toEqual({ workspace: WS, project: shop, sessions: ["s1"], in: true });
    expect(inside().sort()).toEqual(["Shell s1", "Shell s2"]);
    // One that is there by hand as well leaves both ways.
    act(() => { projectPick.value = { rows: [session("s2")], x: 0, y: 0 }; });
    const row = [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((m) => m.textContent?.includes("Shop"));
    expect(row?.getAttribute("aria-checked") ?? row?.getAttribute("aria-current")).toBe("true");
    act(() => row?.click());
    expect(inside()).toEqual(["Shell s1"]);
    expect(puts().at(-1)).toEqual({ workspace: WS, project: shop, sessions: ["s2"], in: false });
    expect(saved()).not.toContain("s2");
    act(() => { toasts.value.at(-1)?.onAction?.(); });
    expect(saved()).toContain("s2");
    expect(currentProject.value?.items.map((i) => i.id)).toEqual(["s2"]);
  });
});

describe("a project's variables in a terminal that Terminal started", () => {
  const ENV = { kind: "development" as const, folder: "shop", vars: [{ name: "PORT", value: "30'0" }], setup: ["npm ci"] };
  const ask = async (sessionId: string, project: string, from = TERMINAL) => { await act(async () => { for (const tap of h.taps) tap(from, { type: "project.vars", session: sessionId, project }); }); };
  const answers = () => h.sent.filter((m) => m.name === "labs.projectDesk.vars").map((m) => m.args);
  it("types the line the sidebar's New terminal types, once, in a session it was told is of that project", async () => {
    const invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: {} } as never);
    act(() => { saveEnvironment(shop, ENV); });
    await ask("s1", shop);
    await ask("s1", shop, NOTES); await ask("s1", shop, AWAY);
    expect([invoke.mock.calls, answers()]).toEqual([[], [{ session: "s1", set: false }]]);
    tell({ s1: shop, t1: trip });
    await ask("t1", shop); await ask("t1", trip);
    expect(invoke).not.toHaveBeenCalled();
    await ask("s1", shop);
    expect(invoke.mock.calls).toEqual([[{ action: "terminal.run.v1", input: { sessionId: "s1", command: "export PORT='30'\\''0'", waitSeconds: 1 } }]]);
    expect(answers().at(-1)).toEqual({ session: "s1", set: true });
    await ask("s1", shop);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(h.sent)).not.toMatch(/PORT|npm/);
  });
  it("says no when a rule blocks it, it fails, or someone else may be looking", async () => {
    const invoke = vi.spyOn(api, "invoke").mockResolvedValueOnce({ status: "denied", error: { code: "denied_by_rule", message: "A rule blocks it." } } as never).mockRejectedValueOnce(new Error("no host"));
    act(() => { saveEnvironment(shop, ENV); });
    tell({ s1: shop, s2: shop, s3: shop });
    await ask("s1", shop); await ask("s2", shop);
    act(() => { presenting.value = true; });
    await ask("s3", shop);
    expect(answers()).toEqual(["s1", "s2", "s3"].map((s) => ({ session: s, set: false })));
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});
