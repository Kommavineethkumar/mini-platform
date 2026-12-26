// @vitest-environment happy-dom
// Events in projects, the shell's side (labs.projectEvents; docs/design/projects.md, "Events"): who may add one, the shelf with its times, what
// a press opens, what is asked and when, and that nothing of it is there with the switch off or while someone else may be looking.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h as el, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { presenting } from "../state/audience";
import type { AppMessage } from "../state/bridgeMsg";
import { labProjectEvents, labProjects } from "../state/labSignals";
import { EVENTS_AT_ONCE } from "../state/projectEventsStore";
import { emptyProjects, SCHEDULE_APP } from "../state/projects";
import { addFound, currentProject, enterProject, leaveProject, newProject, projectPick, projects, projectsKey, projectsLocked, projectsState } from "../state/projectsStore";
import { canShare } from "../state/projectShareStore";
import { now, sidebarEntries } from "../state/sidebar";
import { apps, contexts, toasts } from "../state/store";
import type { FrameCtx } from "./bridge";
import { ProjectList, ProjectsShelf } from "./sidebar/Projects";

const h = vi.hoisted(() => ({ frames: [] as unknown[], sent: [] as { to: string; name: string; args: Record<string, unknown> }[], tap: undefined as undefined | ((ctx: unknown, msg: unknown) => void), keyboard: true, open: vi.fn() }));
vi.mock("./bridge", async (o) => ({
  ...(await o<object>()), allFrames: () => h.frames, onFrameReady: vi.fn(),
  post: (ctx: { appId: string }, m: { name: string; args: Record<string, unknown> }) => { h.sent.push({ to: ctx.appId, name: m.name, args: m.args }); },
  tapFrameMessages: (fn: (ctx: unknown, msg: unknown) => void) => { h.tap = fn; return () => {}; },
}));
vi.mock("./runKeys", async (o) => ({ ...(await o<object>()), frameHasKeyboard: () => h.keyboard }));
vi.mock("../state/store", async (o) => ({ ...(await o<object>()), openView: h.open }));
const { wireProjectPickFrames } = await import("./projectPickFrames");

// Thursday 24 December 2026, 9:05.
const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
const NOW = new Date(2026, 11, 24, 9, 5).getTime();
const TEAM = { account: "a1", org: "a1/o1", workspace: "a1/w2" };
const frame = (appId: string, context: object = TEAM) => ({ appId, ready: true, context }) as unknown as FrameCtx;
const SCHEDULE = frame(SCHEDULE_APP), WEB = frame(SCHEDULE_APP, { ...TEAM, project: "web" }), FILES = frame("dev.mini.files");
const say = (from: FrameCtx, m: Record<string, unknown>) => act(() => { h.tap?.(from, { type: "project.pick", ...m } as AppMessage); });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"], default: "pane" }] } });

let root: HTMLElement;
let answers: Record<string, unknown>;
let invoke: ReturnType<typeof vi.fn>;
const settle = () => act(async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); });
const Shown = () => { const p = currentProject.value; return p ? el(ProjectList, { p, onMenu: () => {} }) : null; };
const draw = () => act(() => render(el(Shown, {}), root));
const put = (...ids: string[]) => {
  const id = newProject([], { name: "Trip" }) ?? "";
  addFound(id, ids.map((e, n) => ({ appId: SCHEDULE_APP, id: e, kind: "item" as const, title: `Event ${e}`, addedAt: n + 1, ...(e === "kick" ? { place: "web" } : {}) })));
  enterProject(id);
  return id;
};
const rows = () => [...root.querySelectorAll(".pj-kept .sb-r")].map((r) => [...r.querySelectorAll(".t, .sb-sub")].map((x) => x.textContent?.replace(/\s/g, " ")).join(" | "));
const row = (words: string) => { const r = [...root.querySelectorAll<HTMLElement>(".pj-kept .sb-r")].find((x) => x.textContent?.includes(words)); if (!r) throw new Error(`no ${words}`); return r; };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
  now.value = NOW;
  localStorage.clear(); sessionStorage.clear();
  root = document.body.appendChild(document.createElement("div"));
  h.frames.length = 0; h.frames.push(SCHEDULE, FILES);
  h.sent = []; h.keyboard = true; h.open.mockReset(); projectsLocked.value = false; projectsState.value = emptyProjects(); sidebarEntries.value = []; toasts.value = [];
  contexts.value = { active: TEAM, local: [{ id: "local:w1", name: "Personal" }], accounts: [{ id: "a1", user: { name: "V" }, orgs: [{ id: "a1/o1", name: "Acme", workspaces: [{ id: "a1/w2", name: "Design", projects: [] }] }] }] } as never;
  apps.value = [app(SCHEDULE_APP, "Schedule"), app("dev.mini.files", "Files")] as never;
  answers = { late: { found: true, start: at(31, 9), end: at(31, 10) }, soon: { found: true, start: at(28, 14), end: at(28, 15), title: "Launch review" }, past: { found: true, start: at(22, 9), end: at(22, 10) } };
  invoke = vi.fn(async (r: { input: { id: string } }) => ({ status: "ok", output: answers[r.input.id] }));
  vi.spyOn(api, "invoke").mockImplementation(invoke as never);
  wireProjectPickFrames();
  labProjects.value = true; labProjectEvents.value = true;
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); leaveProject();
  projectPick.value = null; presenting.value = false; labProjects.value = false; labProjectEvents.value = false; projectsState.value = emptyProjects(); contexts.value = null; toasts.value = [];
  vi.restoreAllMocks(); vi.useRealTimers();
});

describe("adding one from Schedule", () => {
  it("is offered to Schedule only while both switches are on", () => {
    const told = () => h.sent.filter((s) => s.to === SCHEDULE_APP && s.name === "labs.projects.pick").at(-1)?.args;
    expect(told()).toEqual({ on: true });
    labProjectEvents.value = false;
    expect(told()).toEqual({ on: false });
    expect(h.sent.filter((s) => s.to === "dev.mini.files").at(-1)?.args).toEqual({ on: true });
    say(SCHEDULE, { items: [{ id: "e1", title: "Launch" }] });
    expect(projectPick.value).toBeNull();
    labProjectEvents.value = true; labProjects.value = false;
    expect(told()).toEqual({ on: false });
  });
  it("opens the picker with the event, and which team project's schedule it is on, but not for an Only me one", () => {
    say(SCHEDULE, { items: [{ id: "e1", title: "Launch" }] });
    expect(projectPick.value?.rows).toEqual([{ appId: SCHEDULE_APP, id: "e1", kind: "item", title: "Launch" }]);
    say(WEB, { items: [{ id: "e2", title: "Kickoff" }] });
    expect(projectPick.value?.rows[0]).toMatchObject({ id: "e2", place: "web" });
    say(WEB, { items: [{ id: "me:e3", title: "Dentist" }] });
    expect(projectPick.value?.rows[0]).not.toHaveProperty("place");
  });
  it("puts one made there in the project the window is in, with the usual Undo, and nowhere without one", () => {
    const id = put();
    h.keyboard = false;
    say(SCHEDULE, { items: [{ id: "e1", title: "Launch" }], here: true });
    expect(projectPick.value).toBeNull();
    expect(projects.value.find((p) => p.id === id)?.items).toMatchObject([{ appId: SCHEDULE_APP, id: "e1", title: "Launch" }]);
    expect(toasts.value.at(-1)).toMatchObject({ text: "Added to Trip.", action: "Undo" });
    say(FILES, { items: [{ id: "open:a", title: "a" }], here: true });
    leaveProject();
    say(SCHEDULE, { items: [{ id: "e2", title: "Other" }], here: true });
    expect(projects.value[0]?.items).toHaveLength(1);
  });
});

describe("the shelf", () => {
  it("lists the soonest first with when it is, follows a new name, and asks for one event at a time by its id", async () => {
    put("past", "late", "soon");
    draw();
    expect(rows()).toHaveLength(3);
    await settle();
    expect(rows()).toEqual(["Launch review | Mon 2 PM", "Event late | Dec 31", "Event past | Was Dec 22"]);
    expect(row("Launch review").getAttribute("aria-label")).toMatch(/^Launch review, Mon 2\sPM$/);
    expect(invoke.mock.calls.map(([r]) => r)).toEqual(expect.arrayContaining([{ action: "schedule.event.when.v1", input: { id: "soon" }, context: { ...TEAM, project: undefined } }]));
    expect(localStorage.getItem(projectsKey(TEAM.workspace))).toContain("Launch review");
    expect(localStorage.getItem(projectsKey(TEAM.workspace))).not.toMatch(/start/);
  });
  it("asks again after a minute, when Mini comes back into view, and never more often", async () => {
    put("soon");
    draw(); await settle();
    window.dispatchEvent(new Event("focus")); await settle();
    expect(invoke).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(60_000); }); await settle();
    expect(invoke).toHaveBeenCalledTimes(2);
    vi.setSystemTime(Date.now() + 58_000);
    window.dispatchEvent(new Event("focus")); await settle();
    expect(invoke).toHaveBeenCalledTimes(3);
    act(() => render(null, root));
    await act(async () => { vi.advanceTimersByTime(300_000); });
    expect(invoke).toHaveBeenCalledTimes(3);
  });
  it("has four questions out at a time", async () => {
    const waiting: (() => void)[] = [];
    invoke.mockImplementation(() => new Promise((done) => { waiting.push(() => done({ status: "ok", output: { found: false } })); }));
    put(..."abcdefg");
    draw(); await settle();
    expect(waiting).toHaveLength(EVENTS_AT_ONCE);
    waiting[0]?.(); await settle();
    expect(waiting).toHaveLength(EVENTS_AT_ONCE + 1);
  });
  it("says nothing of a time when Schedule does not answer", async () => {
    invoke.mockRejectedValue(new Error("no"));
    put("soon");
    draw(); await settle();
    expect(rows()).toEqual(["Event soon"]);
    expect(row("Event soon").getAttribute("aria-label")).toBe("Event soon");
  });
});

describe("a press", () => {
  it("opens the event on the schedule it is on, with no day", async () => {
    put("soon", "kick", "me:dentist");
    draw(); await settle();
    act(() => row("Launch review").click()); await settle();
    expect(h.open).toHaveBeenLastCalledWith({ appId: SCHEDULE_APP, viewId: "main", params: { eventId: "soon", next: true }, context: { ...TEAM, project: undefined } });
    act(() => row("Event kick").click()); await settle();
    expect(h.open).toHaveBeenLastCalledWith(expect.objectContaining({ params: { eventId: "kick", next: true }, context: { ...TEAM, project: "web" } }));
    act(() => row("Event me:dentist").click()); await settle();
    expect(h.open).toHaveBeenLastCalledWith(expect.objectContaining({ params: { eventId: "me:dentist", next: true }, context: TEAM }));
  });
  it("offers to take out one that is gone, unless it is back", async () => {
    const id = put("lost");
    answers.lost = { found: false };
    draw(); await settle();
    expect(rows()).toEqual(["Event lost | Gone"]);
    act(() => row("Event lost").click()); await settle();
    expect(h.open).not.toHaveBeenCalled();
    expect(toasts.value.at(-1)).toMatchObject({ text: "Schedule can't find this any more.", action: "Take it out" });
    answers.lost = { found: true, start: at(28, 9), end: at(28, 10) };
    act(() => row("Event lost").click()); await settle();
    expect(h.open).toHaveBeenCalledOnce();
    act(() => { toasts.value.at(-1)?.onAction?.(); });
    expect(projects.value.find((p) => p.id === id)?.items).toEqual([]);
  });
});

it("while someone else may be looking it shows no name and no time, and asks nothing", async () => {
  put("soon");
  presenting.value = true;
  draw(); await settle();
  expect(rows()).toEqual(["An item"]);
  expect(invoke).not.toHaveBeenCalled();
  act(() => { presenting.value = false; }); await settle();
  expect(rows()).toEqual(["Launch review | Mon 2 PM"]);
  act(() => { presenting.value = true; });
  expect(root.textContent).not.toMatch(/Launch|PM/);
});

it("with the switch off an event is kept, and neither shown, counted nor asked about", async () => {
  const id = put("soon"), was = localStorage.getItem(projectsKey(TEAM.workspace));
  act(() => { labProjectEvents.value = false; });
  draw(); await settle();
  expect(rows()).toEqual([]);
  expect(root.textContent).toContain("Nothing in Trip yet.");
  act(() => render(el(ProjectsShelf, { compact: false }), root));
  expect(root.querySelector(".pj-row .sb-r")?.getAttribute("aria-label")).toBe("Trip, empty");
  expect(invoke).not.toHaveBeenCalled();
  expect(localStorage.getItem(projectsKey(TEAM.workspace))).toBe(was);
  act(() => { labProjectEvents.value = true; });
  expect(projects.value.find((p) => p.id === id)?.items).toHaveLength(1);
});

it("is not offered to a team", () => {
  put("soon");
  const p = projects.value[0];
  if (!p?.items[0]) throw new Error("no event");
  expect(canShare({ ...p, team: "web" }, p.items[0])).toBeFalsy();
});

describe("Coming up, for a team's project", () => {
  const listed = (id: string, day: number, x: object = {}) => ({ id, title: `Team ${id}`, day: `2026-12-${day}`, start: `2026-12-${day}T14:00`, end: `2026-12-${day}T15:00`, ...x });
  const web = (events: object[]) => {
    contexts.value = { active: TEAM, local: [], accounts: [{ id: "a1", user: { name: "V" }, orgs: [{ id: "a1/o1", name: "Acme", workspaces: [{ id: "a1/w2", name: "Design", projects: [{ id: "web", name: "Website" }] }] }] }] } as never;
    invoke.mockImplementation(async (r: { action: string }) => ({ status: "ok", output: r.action === "schedule.events.list.v1" ? { events } : { found: false } }));
    enterProject("team:web");
  };
  const soon = () => [...root.querySelectorAll('[aria-label="Coming up"] .sb-item .sb-r')].map((r) => [...r.querySelectorAll(".t, .sb-sub")].map((x) => x.textContent?.replace(/\s/g, " ")).join(" | "));

  it("lists the next three of its own schedule, and a press opens one in the team's space", async () => {
    web([listed("d", 30), listed("a", 25), listed("mine", 25, { private: true }), listed("b", 28), listed("c", 29)]);
    draw(); await settle();
    expect(invoke.mock.calls.map(([r]) => r)).toEqual([{ action: "schedule.events.list.v1", input: { from: "2026-12-24", to: "2027-01-06", limit: 100 }, context: { ...TEAM, project: "web" } }]);
    expect(soon()).toEqual(["Team a | Tomorrow 2 PM", "Team b | Mon 2 PM", "Team c | Tue 2 PM"]);
    act(() => root.querySelector<HTMLElement>('[aria-label="Coming up"] .sb-item .sb-r')?.click());
    expect(h.open).toHaveBeenCalledExactlyOnceWith({ appId: SCHEDULE_APP, viewId: "main", params: { eventId: "a", day: "2026-12-25" }, context: { ...TEAM, project: "web" } });
    // Read, and nothing kept: the project on this device has none of it.
    expect(JSON.stringify({ ...localStorage })).not.toContain("Team a");
    act(() => { presenting.value = true; });
    expect(root.textContent).not.toContain("Team");
  });
  it("is not there with nothing coming up, with the switch off, or in a project of the person's own", async () => {
    web([]);
    draw(); await settle();
    expect(root.textContent).not.toContain("Coming up");
    act(() => { labProjectEvents.value = false; }); invoke.mockClear();
    draw(); await settle();
    expect(invoke).not.toHaveBeenCalled();
    act(() => { labProjectEvents.value = true; });
    put();
    invoke.mockClear();
    draw(); await settle();
    expect(invoke).not.toHaveBeenCalled();
  });
});
