// @vitest-environment happy-dom
// What the Agent may look up of the person's projects by itself (labs.projects; docs/design/projects.md, "What the Agent sees"): names,
// asked for each time, only by the Agent, and nothing while the lab is off or someone else may be looking.
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type { AppMessage } from "../state/bridgeMsg";
import { parseAppMessage } from "../state/bridgeMsg";
import { presenting } from "../state/audience";
import { labProjects } from "../state/labSignals";
import { emptyProjects, type ProjectsState } from "../state/projects";
import { projectsLocked, projectsState } from "../state/projectsStore";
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
