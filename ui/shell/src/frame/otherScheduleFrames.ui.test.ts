// @vitest-environment happy-dom
// Your events from other workspaces, the shell's side (labs.otherSchedules; docs/design/other-schedules.md): who is heard, whose places are
// read, when everything is taken back, and what may be opened.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HostError, api } from "../api/client";
import type { AppMessage } from "../state/bridgeMsg";
import { presenting } from "../state/audience";
import { labOtherSchedules } from "../state/labSignals";
import { contexts, winW } from "../state/store";
import type { FrameCtx } from "./bridge";

const h = vi.hoisted(() => ({
  frames: [] as unknown[], sent: [] as { to: unknown; name: string; args: Record<string, unknown> }[],
  tap: undefined as undefined | ((ctx: unknown, msg: unknown) => void), other: vi.fn(), open: vi.fn(),
}));
vi.mock("./bridge", async (o) => ({
  ...(await o<object>()), allFrames: () => h.frames, onFrameReady: vi.fn(),
  broadcast: (m: { name: string; args: Record<string, unknown> }, only?: (c: unknown) => boolean) => { for (const f of h.frames) if (m.name?.startsWith("labs.otherSchedules") && only?.(f)) h.sent.push({ to: f, name: m.name, args: m.args }); },
  post: (to: unknown, m: { name: string; args: Record<string, unknown> }) => { h.sent.push({ to, name: m.name, args: m.args }); },
  tapFrameMessages: (fn: (ctx: unknown, msg: unknown) => void) => { h.tap = fn; return () => {}; },
}));
vi.mock("../state/otherWorkspace", async (o) => ({ ...(await o<object>()), openOtherWorkspace: h.other }));
vi.mock("../state/store", async (o) => ({ ...(await o<object>()), openView: h.open }));
const { CALLS_AT_ONCE, OTHERS_LAB, OTHERS_TOLD, wireOtherScheduleFrames } = await import("./otherScheduleFrames");

const team = { account: "acc", org: "o1", workspace: "acc/w1" };
const frame = (appId: string, context: object) => ({ appId, ready: true, context }) as unknown as FrameCtx;
let mine: FrameCtx, notes: FrameCtx;
const tree = () => ({ active: { workspace: "local:me" }, local: [{ id: "local:me", name: "Personal" }],
  accounts: [{ id: "acc", portalUrl: "", user: { id: "u1", name: "Asha", email: "" }, orgs: [{ id: "o1", name: "Acme", role: "member", workspaces: [{ id: "acc/w1", name: "Atlas", role: "member", projects: [{ id: "web", name: "Website", role: "member" }] }] }] }] }) as never;
type Place = { key: string; name: string; state: string; events: { title: string }[] };
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const say = (from: FrameCtx, msg: object) => h.tap?.(from, msg as AppMessage);
const ask = async (from = mine, days = { from: "2026-12-21", to: "2026-12-27" }) => { h.sent = []; say(from, { type: "schedule.others", ...days }); await settle(); };
const told = () => h.sent.filter((s) => s.name === OTHERS_TOLD);
const places = () => (told().at(-1)?.args.places ?? []) as Place[];

/** Each place's schedule: one event of its own, by where it was asked. */
let invoke: ReturnType<typeof vi.fn>;
const answer = async (r: { context?: { workspace: string; project?: string } }) => ({ status: "ok", output: { events: [
  { id: "e1", title: `At ${r.context?.project ?? r.context?.workspace}`, start: "2026-12-24T15:00", end: "2026-12-24T16:00", day: "2026-12-24", yours: true, notes: "secret words" },
], truncated: false } });

beforeEach(() => {
  h.frames.length = 0; h.sent = []; h.other.mockReset().mockReturnValue("pane"); h.open.mockReset();
  mine = frame("dev.mini.schedule", { workspace: "local:me" }); notes = frame("dev.mini.notes", { workspace: "local:me" });
  h.frames.push(mine, notes);
  winW.value = 1600;
  contexts.value = tree();
  invoke = vi.fn(answer);
  vi.spyOn(api, "invoke").mockImplementation(invoke as never);
  wireOtherScheduleFrames();
  labOtherSchedules.value = true;
});
afterEach(() => { labOtherSchedules.value = false; presenting.value = false; contexts.value = null; vi.restoreAllMocks(); vi.useRealTimers(); });

it("tells Schedule alone that the switch is on, and again when it goes off", () => {
  expect(h.sent).toEqual([{ to: mine, name: OTHERS_LAB, args: { on: true } }]);
  labOtherSchedules.value = false;
  expect(h.sent.at(-1)).toEqual({ to: mine, name: OTHERS_LAB, args: { on: false } });
});

it("answers with the other places and not the view's own, by title and time only", async () => {
  await ask();
  expect(places().map((p) => [p.name, p.state, p.events.map((e) => e.title)])).toEqual([["Atlas", "ok", ["At acc/w1"]], ["Website · Atlas", "ok", ["At web"]]]);
  expect(told()).toHaveLength(1);
  expect(JSON.stringify(told()[0]?.args)).not.toMatch(/secret|"acc\/w1"|local:|"web"/);
  expect(invoke.mock.calls[0]?.[0]).toEqual({ action: "schedule.events.list.v1", input: { from: "2026-12-21", to: "2026-12-27", limit: 100 }, context: team });
});

it("goes by the workspace of the view, not the one in front", async () => {
  const beside = frame("dev.mini.schedule", team);
  h.frames.push(beside);
  await ask(beside);
  expect(told().map((s) => s.to)).toEqual([beside]);
  expect(places().map((p) => p.name)).toEqual(["Website · Atlas", "Personal"]);
});

it("hears no other app, and nothing with the lab off", async () => {
  await ask(notes);
  labOtherSchedules.value = false;
  await ask();
  expect(told()).toEqual([]);
  expect(invoke).not.toHaveBeenCalled();
});

it("takes everything back once while someone else may be looking, says so when asked, and tells again after", async () => {
  await ask();
  h.sent = [];
  presenting.value = true;
  expect(told()).toEqual([{ to: mine, name: OTHERS_TOLD, args: {} }]);
  contexts.value = tree(); // something else changed: nothing more is said
  await settle();
  expect(told()).toHaveLength(1);
  invoke.mockClear();
  await ask(mine, { from: "2026-12-28", to: "2027-01-03" });
  expect(told()).toEqual([{ to: mine, name: OTHERS_TOLD, args: {} }]);
  expect(invoke).not.toHaveBeenCalled();
  h.sent = [];
  presenting.value = false;
  await settle();
  expect(places()).toHaveLength(2);
  h.sent = [];
  labOtherSchedules.value = false;
  expect(told()).toEqual([{ to: mine, name: OTHERS_TOLD, args: {} }]);
});

it("drops an answer that comes after the person started to present, or asked for other days", async () => {
  const late: (() => void)[] = [];
  invoke.mockImplementation((r: never) => new Promise((done) => { late.push(() => done(answer(r))); }));
  await ask();
  h.sent = [];
  presenting.value = true;
  for (const go of late.splice(0)) go();
  await settle();
  expect(places()).toEqual([]);
  presenting.value = false;
  await settle();
  say(mine, { type: "schedule.others", from: "2027-01-04", to: "2027-01-10" });
  await settle();
  h.sent = [];
  const inputs = () => (invoke.mock.calls as [{ input: { from: string } }][]).map(([r]) => r.input.from);
  expect(inputs().at(-1)).toBe("2027-01-04");
  while (late.length) { for (const go of late.splice(0)) go(); await settle(); }
  expect(told()).toHaveLength(1);
});

it("answers when the same days are asked twice, from memory for a minute", async () => {
  await ask();
  const calls = invoke.mock.calls.length;
  await ask();
  expect(told()).toHaveLength(1);
  expect(invoke.mock.calls).toHaveLength(calls);
  h.sent = [];
  contexts.value = tree(); // nothing new for it
  await settle();
  expect(told()).toEqual([]);
});

it("leaves out a place without Schedule, and one that fails is a state", async () => {
  invoke.mockImplementation(async (r: { context: { project?: string } }) => { throw r.context.project ? new HostError(500, { code: "worker_error", message: "no" }) : new HostError(404, { code: "not_found", message: "No installed app provides it here." }); });
  await ask();
  expect(places().map((p) => [p.name, p.state, p.events])).toEqual([["Website · Atlas", "unavailable", []]]);
  // It is asked again next time.
  invoke.mockImplementation(answer);
  await ask();
  expect(places().map((p) => p.state)).toEqual(["ok"]);
});

it("reads a month in two calls each, asks a full answer again in halves, and never more than a few at once", async () => {
  let now = 0, most = 0;
  invoke.mockImplementation(async (r: { input: { from: string; to: string } }) => {
    most = Math.max(most, ++now);
    await new Promise((go) => setTimeout(go, 0));
    now--;
    const out = await answer(r as never);
    return { ...out, output: { ...out.output, truncated: r.input.from === "2026-11-30" && r.input.to === "2026-12-30" } };
  });
  say(mine, { type: "schedule.others", from: "2026-11-30", to: "2027-01-10" });
  await vi.waitFor(() => expect(told()).toHaveLength(1));
  const days = (invoke.mock.calls as [{ input: { from: string; to: string }; context: { project?: string } }][]).filter(([r]) => !r.context.project).map(([r]) => `${r.input.from} ${r.input.to}`);
  expect(days.sort()).toEqual(["2026-11-30 2026-12-15", "2026-11-30 2026-12-30", "2026-12-16 2026-12-30", "2026-12-31 2027-01-10"]);
  expect(most).toBeLessThanOrEqual(CALLS_AT_ONCE);
  expect(places()[0]?.events).toHaveLength(1);
});

it("opens an event only in a place this view was told about", async () => {
  await ask();
  const atlas = places()[0]?.key ?? "";
  const open = (from: FrameCtx, place: string) => say(from, { type: "schedule.others.open", place, id: "e1", day: "2026-12-24" });
  open(mine, "p0000000000000000");
  open(notes, atlas);
  const beside = frame("dev.mini.schedule", team);
  h.frames.push(beside);
  open(beside, atlas); // told to another view, not to this one
  expect(h.other).not.toHaveBeenCalled();
  open(mine, atlas);
  expect(h.other).toHaveBeenCalledWith({ context: team, app: "dev.mini.schedule", view: "main", params: { eventId: "e1", day: "2026-12-24" } });
  expect(h.open).not.toHaveBeenCalled();
  presenting.value = true;
  h.other.mockClear();
  open(mine, atlas);
  expect(h.other).not.toHaveBeenCalled();
});

it("goes to that workspace where there is no room for two panes", async () => {
  await ask();
  winW.value = 500;
  say(mine, { type: "schedule.others.open", place: places()[0]?.key, id: "e1", day: "2026-12-24" });
  expect(h.other).not.toHaveBeenCalled();
  expect(h.open).toHaveBeenCalledWith({ appId: "dev.mini.schedule", viewId: "main", params: { eventId: "e1", day: "2026-12-24" }, context: team });
});
