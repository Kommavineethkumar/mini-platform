// @vitest-environment happy-dom
// What the Agent may look up of the person's projects by itself (labs.projects; docs/design/projects.md, "What the Agent sees"): names,
// asked for each time, only by the Agent, and nothing while the lab is off or someone else may be looking.
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type { AppMessage } from "../state/bridgeMsg";
import { parseAppMessage } from "../state/bridgeMsg";
import { presenting } from "../state/audience";
import { labProjects } from "../state/labSignals";
import { emptyProjects, type ProjectsState } from "../state/projects";
import { pairUp, projectsLocked, projectsState } from "../state/projectsStore";
import { apps, contexts } from "../state/store";
import type { FrameCtx } from "./bridge";

const h = vi.hoisted(() => ({ frames: [] as { appId: string; ready: boolean }[], sent: [] as { to: string; name: string; args: Record<string, unknown> }[], tap: undefined as undefined | ((ctx: unknown, msg: unknown) => void) }));
vi.mock("./bridge", async (o) => ({
  ...(await o<object>()), allFrames: () => h.frames, onFrameReady: vi.fn(),
  post: (ctx: { appId: string }, m: { name: string; args: Record<string, unknown> }) => { h.sent.push({ to: ctx.appId, name: m.name, args: m.args }); },
  tapFrameMessages: (fn: (ctx: unknown, msg: unknown) => void) => { h.tap = fn; return () => {}; },
}));
const { wireProjectNamesFrames } = await import("./projectNamesFrames");

const AGENT = { appId: "dev.mini.agent", ready: true } as unknown as FrameCtx, NOTES = { appId: "dev.mini.notes", ready: true } as unknown as FrameCtx;
h.frames.push(AGENT, NOTES);
const SECRET = "https://bank.test/account/9917?x=1";
const trip: ProjectsState = { ...emptyProjects(), projects: [{
  id: "pj_aaaaaaaa", name: "Trip", color: "blue", about: "Private words about it", apps: ["dev.mini.canvas"], openedAt: 2, createdAt: 1, env: { kind: "research", guide: "Guide words", folder: "/home/me/trip", vars: [{ name: "PORT", value: "3000" }], setup: ["npm test"] },
  items: [
    { appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Tram 28", url: SECRET, addedAt: 1 },
    { appId: "dev.mini.browser", id: "t2", kind: "tab", title: "bank.test/account/9917", url: SECRET, addedAt: 1 },
    { appId: "dev.mini.editor", id: "/home/me/trip/notes.md", kind: "item", title: "notes.md", addedAt: 1 },
  ],
}] };
const ask = (from: FrameCtx, m: Record<string, unknown>) => { h.sent = []; h.tap?.(from, { type: "project.names", id: "q1", ...m } as AppMessage); return h.sent; };

beforeEach(() => {
  h.sent = []; projectsLocked.value = false; projectsState.value = trip;
  contexts.value = { active: { workspace: "local:w1" }, local: [{ id: "local:w1", name: "Personal" }], accounts: [] } as never;
  apps.value = [["dev.mini.browser", "Browser"], ["dev.mini.editor", "Editor"]].map(([id, name]) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [] } })) as never;
  projectsState.value = trip; labProjects.value = true; wireProjectNamesFrames();
});
afterEach(() => { labProjects.value = false; presenting.value = false; projectsState.value = emptyProjects(); contexts.value = null; });

it("says only that there is something to look up, only to the Agent, and takes it back with the lab", () => {
  labProjects.value = false; h.sent = [];
  labProjects.value = true;
  expect(h.sent).toEqual([{ to: "dev.mini.agent", name: "labs.projects", args: { on: true } }]);
  labProjects.value = false;
  expect(h.sent.at(-1)).toEqual({ to: "dev.mini.agent", name: "labs.projects", args: { on: false } });
  expect(ask(AGENT, {})).toEqual([]);
});

it("answers with names, and with no address, id, path, purpose or environment", () => {
  expect(ask(AGENT, {})[0]?.args).toEqual({ re: "q1", answer: { projects: [{ name: "Trip", things: 3 }] } });
  const inside = ask(AGENT, { project: "trip" })[0]?.args;
  expect(inside).toEqual({ re: "q1", answer: { project: "Trip", things: [{ name: "Tram 28", app: "Browser", kind: "page" }, { name: "Untitled", app: "Browser", kind: "page" }, { name: "notes.md", app: "Editor", kind: "item" }] } });
  expect(JSON.stringify([ask(AGENT, {}), inside])).not.toMatch(/bank|9917|\/home|t1|Private words|Guide words|PORT|npm|pj_/);
  expect(ask(AGENT, { project: "Taxes" })[0]?.args).toEqual({ re: "q1", answer: { problem: "none" } });
});

it("answers no other app, nothing while presenting, and nothing of another workspace", () => {
  expect(ask(NOTES, {})).toEqual([]);
  presenting.value = true;
  expect(ask(AGENT, { project: "Trip" })[0]?.args).toEqual({ re: "q1", answer: { problem: "hidden" } });
  presenting.value = false;
  expect(ask(AGENT, { workspace: "local:other" })[0]?.args).toEqual({ re: "q1", answer: { problem: "elsewhere" } });
  expect(ask(AGENT, { workspace: "local:w1" })[0]?.args).toMatchObject({ answer: { projects: [{ name: "Trip" }] } });
});

it("reads only a well formed question", () => {
  const frame = {}, read = (m: object) => parseAppMessage({ source: frame, origin: "null", data: { mini: 1, type: "project.names", ...m } } as never, frame);
  expect(read({ id: "a", project: "Trip", extra: 1 })).toEqual({ type: "project.names", id: "a", project: "Trip" });
  for (const bad of [{}, { id: 4 }, { id: "a b" }, { id: "a", project: 4 }, { id: "a", project: "x".repeat(201) }, { id: "a", workspace: {} }]) expect(read(bad)).toBeNull();
});

// ---------------------------------------------------------------- one project asking another
const CHAT = { appId: "dev.mini.agent", id: "c1", kind: "chat" as const, title: "Plan the trip", addedAt: 1 };
const pair = (m: Record<string, unknown>, from = AGENT) => { h.sent = []; h.tap?.(from, { type: "project.ask", id: "q2", chat: "c1", project: "Budget", ...m } as AppMessage); return h.sent[0]?.args as { re: string; answer: Record<string, unknown> } | undefined; };
const both = (chatIn: string[] = ["Trip"]): ProjectsState => ({ ...trip, projects: ["Trip", "Budget"].map((name, n) => ({
  ...(trip.projects[0] as ProjectsState["projects"][number]), id: `pj_${"ab"[n]?.repeat(8)}`, name,
  items: [...(trip.projects[0]?.items ?? []), ...(chatIn.includes(name) ? [CHAT] : [])],
})) });

it("lets a chat ask another project only after the person's yes, once for the two, and until they take it back", () => {
  projectsState.value = both();
  expect(pair({})).toEqual({ re: "q2", answer: { from: "Trip", to: "Budget", allowed: false } });
  expect(projectsState.value).toEqual(both());
  expect(pair({ allow: true })?.answer).toMatchObject({ from: "Trip", to: "Budget", allowed: true });
  const told = pair({})?.answer as { brief: { about: string; guide: string; things: unknown[] } };
  expect(told.brief).toMatchObject({ about: "Private words about it", guide: "Guide words" });
  expect(told.brief.things).toHaveLength(3);
  expect(JSON.stringify(told)).not.toMatch(/bank|9917|\/home|PORT|npm|pj_|"t1"|"c1"/);
  // The other way round is the same yes.
  projectsState.value = { ...projectsState.value, projects: projectsState.value.projects.map((p) => ({ ...p, items: p.name === "Budget" ? [CHAT] : [] })) };
  expect(pair({ project: "Trip" })?.answer).toMatchObject({ from: "Budget", to: "Trip", allowed: true });
  pairUp("pj_bbbbbbbb", "pj_aaaaaaaa", false);
  expect(pair({ project: "Trip" })?.answer).toEqual({ from: "Budget", to: "Trip", allowed: false });
});

it("says why a chat can't ask, and keeps no yes then", () => {
  projectsState.value = both([]);
  expect(pair({ allow: true })?.answer).toEqual({ problem: "loose" });
  projectsState.value = both(["Budget"]);
  expect(pair({ allow: true })?.answer).toEqual({ problem: "same" });
  projectsState.value = both();
  expect(pair({ project: "Taxes", allow: true })?.answer).toEqual({ problem: "none" });
  expect(pair({ workspace: "local:other", allow: true })?.answer).toEqual({ problem: "elsewhere" });
  presenting.value = true;
  expect(pair({ allow: true })?.answer).toEqual({ problem: "hidden" });
  presenting.value = false;
  expect(pair({ allow: true }, NOTES)).toBeUndefined();
  labProjects.value = false;
  expect(pair({ allow: true })).toBeUndefined();
  expect(projectsState.value.projects.some((p) => p.asks)).toBe(false);
});

it("reads only a well formed ask", () => {
  const frame = {}, read = (m: object) => parseAppMessage({ source: frame, origin: "null", data: { mini: 1, type: "project.ask", id: "a", chat: "c1", project: "Trip", ...m } } as never, frame);
  expect(read({ extra: 1, allow: true })).toEqual({ type: "project.ask", id: "a", chat: "c1", project: "Trip", allow: true });
  for (const bad of [{ id: "a b" }, { chat: "" }, { chat: 4 }, { project: undefined }, { allow: "yes" }, { allow: false }, { workspace: 4 }]) expect(read(bad)).toBeNull();
});
