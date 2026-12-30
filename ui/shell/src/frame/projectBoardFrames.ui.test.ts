// @vitest-environment happy-dom
// What Canvas hears of a project (labs.projects; docs/design/projects.md, "On a board"): nothing unless that project's own board is the one
// open in that very view, only the person is looking and the lab is on; and what is in that one project then. And what it may say: a board the
// person made in it goes in the project the window is in, once.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { BOARD_ASK, BOARD_ASKED, BOARD_MADE, BOARD_TOLD } from "@mini/types/projectBoard";
import { parseAppMessage, type AppMessage } from "../state/bridgeMsg";
import { presenting, shieldFromGlance } from "../state/audience";
import { labProjects } from "../state/labSignals";
import { setLiveFrames } from "../state/liveFrames";
import { emptyProjects, type ProjectsState } from "../state/projects";
import { enterProject, expectMade, leaveProject, projectsLocked, projectsState } from "../state/projectsStore";
import { sidebarEntries } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import { apps, contexts, toasts } from "../state/store";
import { viewForgot, viewSaid } from "../state/viewRows";
import { protection } from "../state/lock";
import type { FrameCtx } from "./bridge";

type Sent = { to: string; name: string; args: Record<string, unknown> };
const h = vi.hoisted(() => ({ frames: [] as unknown[], sent: [] as Sent[], laid: [] as string[], taps: [] as ((ctx: unknown, msg: unknown) => void)[], ready: undefined as undefined | ((ctx: unknown) => void) }));
vi.mock("./bridge", async (o) => ({
  ...(await o<object>()), allFrames: () => h.frames, onFrameReady: (fn: (ctx: unknown) => void) => { h.ready = fn; },
  post: (ctx: { itemId: string }, m: { name: string; args: Record<string, unknown> }) => { h.sent.push({ to: ctx.itemId, name: m.name, args: m.args }); },
  tapFrameMessages: (fn: (ctx: unknown, msg: unknown) => void) => { h.taps.push(fn); return () => {}; },
}));
vi.mock("./sidebar/projectBoard", async (o) => ({ ...(await o<object>()), openProjectBoard: async (id: string) => void h.laid.push(id) }));
const { wireProjectBoardFrames } = await import("./projectBoardFrames");

const C = "dev.mini.canvas", B = "dev.mini.browser", E = "dev.mini.editor";
const frame = (itemId: string, appId = C, x: object = {}) => ({ itemId, appId, ready: true, ...x }) as unknown as FrameCtx;
const here = { workspace: "local:w1" };
const ONE = frame("c1", C, { context: here }), TWO = frame("c2"), AWAY = frame("c3", C, { context: { workspace: "local:w2" } }), AGENT = frame("a1", "dev.mini.agent"), NOTES = frame("n1", "dev.mini.notes");
h.frames.push(ONE, TWO, AWAY, AGENT, NOTES);
const open = protection.peek();
const lock = (on: boolean) => { protection.value = on ? ({ state: "locked" } as never) : open; };
const TRIP = "canvas.copy.trip", TAX = "canvas.copy.tax";
const start = (): ProjectsState => ({ ...emptyProjects(), projects: [
  { id: "pj_aaaaaaaa", name: "Trip", color: "blue", about: "Words only for me", board: TRIP, apps: [], openedAt: 2, createdAt: 1, env: { kind: "research", guide: "Guide words", folder: "/home/me/trip", vars: [{ name: "PORT", value: "3000" }], setup: ["npm test"] }, items: [
    { appId: B, id: "t1", kind: "tab", title: "Tram 28", url: "https://tram.test/28", addedAt: 1, shareId: "share_9" },
    { appId: B, id: "t2", kind: "tab", title: "Clinic", url: "https://clinic.test/", addedAt: 1 },
    { appId: C, id: TRIP, kind: "item", title: "Trip", addedAt: 1 },
  ] },
  { id: "pj_bbbbbbbb", name: "Taxes", color: "red", board: TAX, apps: [], openedAt: 1, createdAt: 1, items: [{ appId: E, id: "/home/me/tax.csv", kind: "item", title: "tax.csv", addedAt: 1 }] },
] });
const things = [{ app: B, appName: "Browser", kind: "tab", id: "t1", title: "Tram 28", url: "https://tram.test/28" }, { app: B, appName: "Browser", kind: "tab", id: "t2", title: "Clinic", url: "https://clinic.test/" }];
const last = (to: string) => h.sent.filter((s) => s.to === to).at(-1)?.args;
const board = (id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId: C, id, kind: "item", title: "Board 2", ...x });
const inTrip = () => projectsState.value.projects[0]?.items.map((i) => i.id);

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  contexts.value = { active: here, local: [{ id: "local:w1", name: "Personal" }, { id: "local:w2", name: "Other" }], accounts: [] } as never;
  apps.value = [[B, "Browser"], [E, "Editor"], [C, "Canvas"]].map(([id, name]) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [] } })) as never;
  projectsLocked.value = false; projectsState.value = start(); sidebarEntries.value = []; toasts.value = [];
  labProjects.value = true; wireProjectBoardFrames();
  setLiveFrames([["c1", C]]);
  viewSaid("c1", TRIP);
});
afterEach(() => {
  labProjects.value = false; presenting.value = false; lock(false); shieldFromGlance.value = false; leaveProject();
  for (const id of ["c1", "c2", "c3", "a1", "n1"]) viewForgot(id);
  projectsState.value = emptyProjects(); sidebarEntries.value = []; contexts.value = null; h.sent = []; h.laid = []; vi.unstubAllGlobals();
});

describe("a view of Canvas is told", () => {
  it("nothing while someone else may be looking, the window is locked, or the lab is off, and says so once", () => {
    expect(last("c1")).toEqual({ board: TRIP, name: "Trip", things });
    for (const [off, on] of [[() => { presenting.value = true; }, () => { presenting.value = false; }], [() => { lock(true); }, () => { lock(false); }], [() => { shieldFromGlance.value = true; }, () => { shieldFromGlance.value = false; }], [() => { labProjects.value = false; }, () => { labProjects.value = true; }], [() => { projectsLocked.value = true; }, () => { projectsLocked.value = false; }]] as const) {
      h.sent = [];
      off();
      expect(h.sent).toEqual([{ to: "c1", name: BOARD_TOLD, args: {} }]);
      projectsState.value = { ...projectsState.value };
      expect(h.sent).toHaveLength(1);
      on();
      expect(last("c1")).toMatchObject({ name: "Trip" });
    }
  });

  it("what its project holds, also when the view was not ready yet as it was put on screen", () => {
    const late = frame("late", C, { context: here, ready: false }) as FrameCtx & { ready: boolean };
    const others = h.frames.splice(0, h.frames.length, late);
    try {
      setLiveFrames([["late", C]]);
      late.ready = true; h.ready?.(late);
      expect(last("late")).toBeUndefined();
      viewSaid("late", TRIP);
      expect(last("late")).toEqual({ board: TRIP, name: "Trip", things });
    } finally { h.frames.splice(0, h.frames.length, ...others); viewForgot("late"); }
  });

  it("nothing of a board that is no project's, in a view on the shared board, or in one of another workspace", () => {
    h.sent = [];
    viewSaid("c1", "canvas.copy.other");
    expect(h.sent).toEqual([{ to: "c1", name: BOARD_TOLD, args: {} }]);
    viewSaid("c2", "personal:local:w1"); viewSaid("c2", null);
    viewSaid("c3", TRIP);
    expect(h.sent).toHaveLength(1);
  });

  it("only of the project whose board it has open, and nobody else hears a thing", () => {
    viewSaid("a1", TRIP); viewSaid("n1", TRIP);
    viewSaid("c2", TAX);
    expect(last("c2")).toEqual({ board: TAX, name: "Taxes", things: [{ app: E, appName: "Editor", kind: "item", id: "/home/me/tax.csv", title: "tax.csv" }] });
    expect(JSON.stringify(last("c1"))).not.toMatch(/tax/i);
    expect(JSON.stringify(last("c2"))).not.toMatch(/tram|trip/i);
    expect(new Set(h.sent.map((s) => s.to))).toEqual(new Set(["c1", "c2"]));
  });

  it("names and addresses: no environment, no purpose, nothing the team was given, and not the board itself", () => {
    expect(JSON.stringify(last("c1"))).not.toMatch(/share_9|Guide|PORT|npm|Words only|pj_|\/home/);
    expect(((last("c1")?.things ?? []) as { id: string }[]).map((t) => t.id)).toEqual(["t1", "t2"]);
  });

  it("nothing of a row that is private or hidden now", () => {
    sidebarEntries.value = [{ appId: B, id: "t2", kind: "tab", title: "Clinic", url: "https://clinic.test/", private: true }];
    expect(JSON.stringify(last("c1"))).not.toMatch(/Clinic|clinic/);
  });

  it("what joins the project, and nothing after a project that is gone", () => {
    const s = start();
    s.projects[0]?.items.push({ appId: E, id: "/p/a.md", kind: "item", title: "a.md", addedAt: 3 });
    projectsState.value = s;
    expect(last("c1")?.things).toHaveLength(3);
    projectsState.value = { ...s, projects: s.projects.slice(1) };
    expect(last("c1")).toEqual({});
  });

  it("nothing when its document starts over, until that says which board it has open", () => {
    h.sent = [];
    h.ready?.(ONE); h.ready?.(NOTES);
    expect(h.sent).toEqual([]);
    viewSaid("c1", TRIP);
    expect(h.sent).toEqual([{ to: "c1", name: BOARD_TOLD, args: { board: TRIP, name: "Trip", things } }]);
  });
});

describe("a project Canvas asks the window to lay out", () => {
  const ask = (from: FrameCtx, name?: string) => { h.sent = []; h.laid = []; act(() => { for (const t of h.taps) t(from, { type: BOARD_ASK, ...(name ? { name } : {}) } as AppMessage); }); return { laid: h.laid, said: h.sent }; };
  const yes = (to: string, ok: boolean) => [{ to, name: BOARD_ASKED, args: { ok } }];

  it("is the one it names, or the one the window is in, and it hears only whether it could", () => {
    expect(ask(TWO, "trip")).toEqual({ laid: ["pj_aaaaaaaa"], said: yes("c2", true) });
    expect(ask(TWO, "Nothing like it")).toEqual({ laid: [], said: yes("c2", false) });
    expect(ask(TWO)).toEqual({ laid: [], said: yes("c2", false) });
    enterProject("pj_bbbbbbbb");
    expect(ask(TWO)).toEqual({ laid: ["pj_bbbbbbbb"], said: yes("c2", true) });
  });
  it("is none for another app, another workspace's view, with the lab off or while someone else may be looking", () => {
    expect(ask(NOTES, "Trip")).toEqual({ laid: [], said: [] });
    expect(ask(AWAY, "Trip")).toEqual({ laid: [], said: [] });
    presenting.value = true;
    expect(ask(TWO, "Trip")).toEqual({ laid: [], said: yes("c2", false) });
    presenting.value = false; labProjects.value = false;
    expect(ask(TWO, "Trip")).toEqual({ laid: [], said: yes("c2", false) });
  });
  it("is read from Canvas's words strictly", () => {
    const win = {}, read = (m: object) => parseAppMessage({ source: win, origin: "null", data: { mini: 1, type: BOARD_ASK, ...m } } as never, win);
    expect(read({ name: " Trip ", id: "pj_bbbbbbbb" })).toEqual({ type: BOARD_ASK, name: "Trip" });
    expect(read({ name: 7 })).toEqual({ type: BOARD_ASK });
  });
});

describe("a board the person made in Canvas", () => {
  const made = (from: FrameCtx, id: string) => act(() => { for (const t of h.taps) t(from, { type: BOARD_MADE, board: id } as AppMessage); });

  it("reads only as one of the person's own", () => {
    const win = {}, read = (m: object) => parseAppMessage({ source: win, origin: "null", data: { mini: 1, type: BOARD_MADE, ...m } } as never, win);
    for (const bad of [{}, { board: 4 }, { board: "canvas" }, { board: "canvas.session.abcdef" }, { board: "canvas.copy.a b" }]) expect(read(bad)).toBeNull();
    expect(read({ board: "canvas.copy.new", project: "pj_bbbbbbbb" })).toEqual({ type: BOARD_MADE, board: "canvas.copy.new" });
  });

  it("goes nowhere with the lab off, out of a project, from another app or from another workspace's view", () => {
    sidebarEntries.value = [board("canvas.copy.new")];
    made(ONE, "canvas.copy.new");
    enterProject("pj_aaaaaaaa");
    made(NOTES, "canvas.copy.new"); made(AWAY, "canvas.copy.new");
    labProjects.value = false;
    made(ONE, "canvas.copy.new");
    labProjects.value = true;
    expect(inTrip()).toEqual(["t1", "t2", TRIP]);
    expect(toasts.value).toEqual([]);
  });

  it("goes in the project the window is in once Canvas lists it, says so once, and Undo takes it out", () => {
    enterProject("pj_aaaaaaaa");
    made(ONE, "canvas.copy.new");
    expect(inTrip()).toEqual(["t1", "t2", TRIP]);
    act(() => { sidebarEntries.value = [board("canvas.copy.old"), board("canvas.copy.new")]; });
    expect(inTrip()).toEqual(["t1", "t2", TRIP, "canvas.copy.new"]);
    expect(toasts.value.map((t) => t.text)).toEqual(["Added to Trip."]);
    made(ONE, "canvas.copy.new");
    act(() => { sidebarEntries.value = [board("canvas.copy.new", { title: "Ideas" })]; });
    expect(inTrip()).toEqual(["t1", "t2", TRIP, "canvas.copy.new"]);
    expect(toasts.value).toHaveLength(1);
    act(() => { toasts.value[0]?.onAction?.(); });
    expect(inTrip()).toEqual(["t1", "t2", TRIP]);
  });

  it("is not put in twice when the project's own plus asked for it, whichever is heard first", () => {
    enterProject("pj_aaaaaaaa");
    expectMade("pj_aaaaaaaa", C);
    act(() => { sidebarEntries.value = [board("canvas.copy.new")]; });
    made(ONE, "canvas.copy.new");
    expect(inTrip()).toEqual(["t1", "t2", TRIP, "canvas.copy.new"]);
    expect(toasts.value).toEqual([]);
  });

  it("two made one after the other both go in", () => {
    enterProject("pj_aaaaaaaa");
    made(ONE, "canvas.copy.one"); made(ONE, "canvas.copy.two");
    act(() => { sidebarEntries.value = [board("canvas.copy.one"), board("canvas.copy.two")]; });
    expect(inTrip()?.slice(3)).toEqual(["canvas.copy.one", "canvas.copy.two"]);
  });
});
