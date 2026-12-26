// What Canvas gives Schedule (timelineDates.ts and the worker's `canvas.dates.list.v1`): what stands on the timelines of the boards of
// this place, to Schedule and the person alone, and nothing with the Labs switch off.
import { COLLAB_LIMITS, collabScopeKey } from "@mini/types";
import { DATES_INTERFACE, findDatesProviders, parseDatesList, type DatesList } from "@mini/sdk/dates";
import type { WorkerCtx } from "@mini/sdk/worker";
import { expect, it } from "vitest";
import manifest from "../manifest.json";
import { boardsKey } from "../src/boards";
import { duplicateOps } from "../src/connectorOps";
import { linkOfParams } from "../src/links";
import type { BoxShape, Doc, ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { timelineOf } from "../src/timeline";
import { timelineDates } from "../src/timelineDates";
import worker from "../src/worker";

const days = { v: 1, from: "2027-01-04", by: "day", count: 14 };
const box = (o: Partial<BoxShape>): BoxShape => ({ kind: "sticky", parent: { id: "f:1", pos: "V" }, x: 8, y: 100, w: 160, h: 160, rot: 0, fill: "accent", stroke: "none", ...o });
const frame = (o: Partial<BoxShape> = {}): BoxShape => box({ kind: "frame", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 14 * 176, h: 640, text: "Launch\nplan", timeline: days, ...o });
const shapes: Record<string, BoxShape> = {
  "f:1": frame(), "a:1": box({ text: "\n Write  the brief \nBudget: 4000" }), "b:1": box({ x: 360, w: 336, text: "Offsite" }), "c:1": box({ x: 900, text: "  " }), "d:1": box({ x: 900, text: "Secret", hidden: true }),
  "e:1": box({ kind: "text", x: 900, text: "Design" }), "g:1": box({ parent: { id: "root", pos: "W" }, text: "Loose" }), "h:1": box({ y: -90, text: "Above" }),
  "i:1": frame({ hidden: true, text: "Not shown" }), "j:1": box({ parent: { id: "i:1", pos: "V" }, text: "In a hidden one" }), "k:1": box({ parent: { id: "l:1", pos: "V" }, text: "In a plain frame" }), "l:1": frame({ timeline: undefined }),
};
const stored = (prefix: string, all: Record<string, BoxShape>) => Object.fromEntries(Object.entries(all).map(([id, value]) => [`${prefix}/e/${id}`, { value, seq: 1, by: "me", at: 1 }]));
const SCHEDULE = { kind: "app", appId: "dev.mini.schedule" };
function run(store: Record<string, unknown>, o: { actor?: object; task?: string; context?: object; settings?: object; input?: object } = {}) {
  const asked: string[] = [];
  const ctx = {
    actor: o.actor ?? SCHEDULE, task: o.task, context: o.context ?? { workspace: "local:ws_1" }, settings: o.settings ?? { labsBoardTime: true }, log: () => {},
    async cap(capability: string, op: string, args: { key?: string; prefix?: string; limit?: number }) {
      asked.push(`${op} ${args.key ?? args.prefix}`);
      if (capability !== "storage.kv" || (op !== "get" && op !== "getPrefix")) throw new Error(`not ${capability}.${op}`);
      if (op === "get") return { value: store[args.key ?? ""] ?? null };
      expect(args.limit).toBe(COLLAB_LIMITS.roomEntries);
      return { entries: Object.entries(store).filter(([k]) => k.startsWith(args.prefix ?? "")).map(([key, value]) => ({ key, value })) };
    },
  } as unknown as WorkerCtx;
  const action = (worker as unknown as { actions?: Record<string, unknown> } & Record<string, unknown>);
  const fn = (action.actions ?? action)["canvas.dates.list.v1"] as (input: unknown, ctx: WorkerCtx) => Promise<DatesList>;
  return { asked, out: fn(o.input ?? { from: "2027-01-01", to: "2027-12-31" }, ctx) };
}

it("gives each dated thing by its first line, its days and the timeline's name, with the way back to it", async () => {
  const { out } = run(stored("collab/v1/p/canvas", shapes)), got = await out;
  expect(got.dates).toEqual([
    { id: "a:1", title: "Write the brief", day: "2027-01-04", detail: "Launch", open: { view: "main", params: { go: "a:1", ws: "local:ws_1" } } },
    { id: "b:1", title: "Offsite", day: "2027-01-06", until: "2027-01-07", detail: "Launch", open: { view: "main", params: { go: "b:1", ws: "local:ws_1" } } },
  ]);
  expect(parseDatesList(got)).toEqual(got);
  expect(JSON.stringify(got)).not.toMatch(/4000|Secret|hidden/);
  expect(linkOfParams(got.dates[0]?.open.params)).toEqual({ ids: ["a:1"], board: null, place: { workspace: "local:ws_1", project: null } });
  expect((await run(stored("collab/v1/p/canvas", shapes), { input: { from: "2027-01-07", to: "2027-01-31" } }).out).dates.map((d) => d.title)).toEqual(["Offsite"]);
});

it("reads the board of the place in front and the person's own, and no other team's", async () => {
  const team = { account: "acc_1", org: "org_1", workspace: "ws_1", project: "team/site" };
  const key = (c: { project?: string }) => `collab/v1/t/${collabScopeKey(c.project ? "project" : "workspace", { account: "acc_1", orgId: "org_1", workspaceId: "ws_1", ...(c.project ? { projectId: c.project } : {}) })}/canvas`;
  const one = (text: string) => ({ "f:1": frame(), "a:1": box({ text }) }), own = "canvas.copy.trip";
  const store = {
    ...stored(key({}), one("Of the workspace")), ...stored(key({ project: "team/site" }), one("Of the project")), ...stored("collab/v1/p/canvas", one("Of nobody here")), ...stored(`collab/v1/p/${own}`, one("Of mine")),
    [boardsKey("ws_1")]: { v: 1, boards: [{ id: own, title: "Trip", at: 5 }], gone: [] },
  };
  const { dates } = await run(store, { context: team }).out;
  expect(dates.map((d) => [d.id, d.title])).toEqual(expect.arrayContaining([["a:1", "Of the project"], [`${own}/a:1`, "Of mine"]]));
  expect(dates).toHaveLength(2);
  expect(dates.find((d) => d.title === "Of mine")?.open.params).toEqual({ go: "a:1", board: own, ws: "ws_1", prj: "site" });
  expect((await run(store, { context: { ...team, project: undefined } }).out).dates.map((d) => d.title).sort()).toEqual(["Of mine", "Of the workspace"]);
  // A board that was closed to this person is not told of any more.
  expect((await run({ ...store, [`${key({ project: "team/site" })}/access-removed`]: true }, { context: team }).out).dates.map((d) => d.title)).toEqual(["Of mine"]);
});

it("answers only Schedule and the person, only a range, and with the switch off nothing without a look at any board", async () => {
  const store = stored("collab/v1/p/canvas", shapes);
  for (const who of [{ actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "agent", appId: "dev.mini.agent" } }, { task: "run_1" }]) await expect(run(store, who).out).rejects.toThrow("only for the person and their Schedule");
  expect((await run(store, { actor: { kind: "user" } }).out).dates).toHaveLength(2);
  await expect(run(store, { input: { from: "2027-02-01", to: "2027-01-01" } }).out).rejects.toThrow("Give from and to");
  for (const settings of [{}, { labsBoardTime: "true" }]) {
    const r = run(store, { settings });
    expect([(await r.out).dates, r.asked]).toEqual([[], []]);
  }
});

it("passes over what it cannot read, and cuts what Schedule would refuse", () => {
  const long = { v: 1, from: "2027-01-01", by: "month", count: 60 }, doc = (all: object): Doc => new Map(Object.entries(all) as [ShapeId, BoxShape][]);
  const [all] = timelineDates(doc({ "f:1": frame({ timeline: long, text: "" }), "a:1": box({ x: 0, w: 14 * 176, text: "x".repeat(300) }) }), null, null);
  expect([all?.day, all?.until, all?.title.length, all?.detail]).toEqual(["2027-01-01", "2028-01-01", 120, "Timeline"]);
  expect(parseDatesList({ dates: [all] })?.dates).toEqual([all]);
  expect(timelineDates(doc({ "f:1": frame({ timeline: { ...days, v: 2 } }), "a:1": box({ text: "Later" }) }), null, null)).toEqual([]);
});

it("is found by Schedule, and a copy of a timeline is one", () => {
  expect(findDatesProviders(manifest.actions.map((a) => ({ ...a, appId: manifest.id, appName: manifest.name })))).toEqual([{ appId: "dev.mini.canvas", appName: "Canvas", list: "canvas.dates.list.v1" }]);
  expect(manifest.provides).toContainEqual({ id: DATES_INTERFACE, version: "1.0.0" });
  const layout = new Layout();
  layout.update(new Map(Object.entries({ "f:1": shapes["f:1"], "a:1": shapes["a:1"] }) as [ShapeId, BoxShape][]));
  let n = 0;
  const made = duplicateOps(layout, ["f:1"], () => `z:${++n}` as ShapeId, 40, 40).ops.flatMap((o) => (o.op === "create" ? [o.shape] : []));
  expect(made.filter((s) => timelineOf(s))).toHaveLength(1);
});

it("leaves out a card of an event, which Schedule shows already, and gives one of a task", () => {
  const doc = new Map(Object.entries({
    "f:1": frame(), "a:1": box({ kind: "rect", text: "Standup", thing: { kind: "event", id: "e1", day: "2027-02-01", title: "Standup" } }),
    "b:1": box({ kind: "rect", x: 360, text: "Ship it", thing: { kind: "task", id: "t1", title: "Ship it" } }),
  })) as unknown as Doc;
  expect(timelineDates(doc, null, null).map((d) => [d.title, d.day])).toEqual([["Ship it", "2027-01-06"]]);
});
