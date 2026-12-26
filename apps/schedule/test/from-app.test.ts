// The events made from an app's things (schedule.from.list.v1): what a shared event may say of where it was made, who is told, and what.
import { describe, expect, it } from "vitest";
import { collabScopeKey } from "@mini/types";
import { appAsking, eventsFromApp, FROM_MAX } from "../src/fromApp";
import { draftOf, eventOf } from "../src/form";
import { eventProblem, type ScheduleEvent, type Stored } from "../src/model";
import { keptShared, originHere, sharedOrigin } from "../src/origin";
import { readSent } from "../src/sentIn";

const CANVAS = "dev.mini.canvas";
const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const now = at(5, 9, 5), here = { workspace: "acc_ben/ws1", project: "prj1" };
const params = { go: "s:1", ws: "ws1", prj: "prj1" };
const from = { app: CANVAS, title: "Canvas", back: { view: "main", params }, everyone: true as const };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Salary talk", kind: "meeting", start: at(6, 15), end: at(6, 16), host: { id: "u1", name: "Rico" }, attendees: [], notes: "Bring the numbers", from, ...o });
const stored = (id: string, value: ScheduleEvent, own = false): Stored => ({ id, value, private: own, readOnly: false });

describe("what a shared event may say of where it was made", () => {
  it("one shape on this place's own board, written for whoever reads it and with no words of it", () => {
    // Stored with the bare workspace; read on another computer, whose account has another id.
    expect(sharedOrigin({ ...from, title: "Secret plan", back: { view: "main", params: { ...params, ws: "acc_asha/ws1" } } }, { workspace: "ws1", project: "prj1" })).toEqual(from);
    expect(sharedOrigin(from, here)).toEqual({ ...from, back: { view: "main", params: { ...params, ws: "acc_ben/ws1" } } });
    const { prj: _prj, ...own } = params;
    expect(sharedOrigin({ ...from, back: { view: "main", params: own } }, { workspace: "a/ws1" })?.back?.params).toEqual({ go: "s:1", ws: "a/ws1" });
  });

  it("nothing else: another app, another place, a copy of the board, more in it, or not said to be for everyone", () => {
    const back = (p: Record<string, unknown>, view = "main") => ({ ...from, back: { view, params: p } });
    for (const bad of [null, "x", { ...from, everyone: undefined }, { ...from, everyone: "yes" }, { ...from, app: "dev.mini.notes" }, { ...from, back: undefined }, back(params, "panel"),
      back({ ...params, ws: "ws2" }), back({ ...params, ws: 1 }), back({ ...params, prj: "prj2" }), back({ go: "s:1", ws: "ws1" }), back({ go: "s:1", prj: "prj1" }), back({ ...params, board: "copy" }), back({ ...params, note: "private words" }), back({ ...params, go: "s:1,s:2" }), back({ ...params, go: "<b>" })]) {
      expect(sharedOrigin(bad, here), JSON.stringify(bad)).toBeNull();
    }
    expect(sharedOrigin(from, { workspace: "" })).toBeNull();
  });

  it("is asked for by the sender of an event, and stays through an edit", () => {
    const sent = (o: object, intent = "create.event") => readSent({ intent, from: CANVAS, data: { title: "Workshop", text: "Workshop", back: from.back, ...o } });
    expect(sent({ everyone: true })).toMatchObject({ everyone: true, origin: { app: CANVAS, title: "Workshop", everyone: true } });
    expect(JSON.stringify([sent({}), sent({ everyone: "true" }), sent({ everyone: true }, "share.text")])).not.toContain("everyone");
    expect(eventOf({ ...draftOf(event()), title: "Pay" }, { id: "u1", name: "Rico" }, [])?.from).toEqual(from);
  });
});

describe("an event a teammate saved in an older Schedule", () => {
  // The form there writes the fields it knows, and hands the stored host on as it is.
  const older = ({ title: _title, kind, start, end, host, attendees, notes }: ScheduleEvent): ScheduleEvent => ({ title: "Salaries", kind, start, end, host, attendees, ...(notes ? { notes } : {}) });

  it("still says which shape it came from, to everyone and to Canvas", () => {
    const saved = older(keptShared(event(), here));
    expect(saved.from).toBeUndefined();
    expect(originHere(saved, here)?.back?.params).toEqual({ ...params, ws: "acc_ben/ws1" });
    expect(eventsFromApp([stored("soon", saved)], CANVAS, here, now).events.map((e) => e.eventId)).toEqual(["soon"]);
    // Saved again here, it is whole again.
    expect(keptShared({ ...saved, from: originHere(saved, here)! }, here)).toEqual({ ...keptShared(event(), here), title: "Salaries" });
  });

  it("says nothing once the link was taken out here, or in another place, and people never carry it", () => {
    const { from: _from, ...without } = keptShared(event(), here), kept = keptShared(without, here);
    expect(kept.host).toEqual({ id: "u1", name: "Rico" });
    expect(originHere(kept, here)).toBeNull();
    expect(originHere(keptShared(event(), here), { workspace: "ws2", project: "prj1" })).toBeNull();
    const host = keptShared(event(), here).host;
    expect(keptShared(event({ from: undefined, attendees: [host] }), here).attendees).toEqual([{ id: "u1", name: "Rico" }]);
    expect(eventProblem(keptShared(event(), here))).toBeNull();
  });
});

describe("what the app is told", () => {
  it("the way back, the id and the times, soonest first: no words, no people, and nothing only one person sees", () => {
    const out = eventsFromApp([
      stored("later", event({ start: at(9, 10), end: at(9, 11) })), stored("soon", event()), stored("mine", event(), true), stored("plain", event({ from: undefined })),
      stored("note", event({ from: { app: "dev.mini.notes", title: "A note", back: { view: "main", params: { noteId: "n" } }, everyone: true } })),
      stored("elsewhere", event({ from: { ...from, back: { view: "main", params: { ...params, prj: "prj2" } } } })),
    ], CANVAS, here, now);
    const back = { view: "main", params: { ...params, ws: "acc_ben/ws1" } };
    expect(out).toEqual({ events: [
      { back, eventId: "soon", day: "2024-02-06", start: "2024-02-06T15:00", end: "2024-02-06T16:00" },
      { back, eventId: "later", day: "2024-02-09", start: "2024-02-09T10:00", end: "2024-02-09T11:00" },
    ] });
    expect(eventsFromApp([stored("soon", event())], "dev.mini.notes", here, now)).toEqual({ events: [] });
  });

  it("one that is over for a week, after those to come; of a repeating one the time that is on or next", () => {
    const out = (e: ScheduleEvent) => eventsFromApp([stored("e", e)], CANVAS, here, now).events.map((x) => [x.day, x.past ?? false]);
    expect(out(event({ start: at(5, 8), end: at(5, 9) }))).toEqual([["2024-02-05", true]]);
    expect(out(event({ start: at(5, 9), end: at(5, 10) }))).toEqual([["2024-02-05", false]]);
    expect(out(event({ start: new Date(2024, 0, 29, 9).getTime(), end: new Date(2024, 0, 29, 10).getTime() }))).toEqual([["2024-01-29", true]]);
    expect(out(event({ start: new Date(2024, 0, 28, 9).getTime(), end: new Date(2024, 0, 28, 10).getTime() }))).toEqual([]);
    const weekly = event({ start: new Date(2024, 0, 3, 9).getTime(), end: new Date(2024, 0, 3, 10).getTime(), repeat: "weekly" });
    expect(out(weekly)).toEqual([["2024-02-07", false]]);
    expect(out({ ...weekly, until: "2024-02-02" })).toEqual([["2024-01-31", true]]);
    expect(eventsFromApp([stored("a", event({ start: at(4, 8), end: at(4, 9) })), stored("b", event())], CANVAS, here, now).events.map((x) => x.eventId)).toEqual(["b", "a"]);
  });

  it("says when it is not all of them", () => {
    const many = Array.from({ length: FROM_MAX + 1 }, (_, i) => stored(`e${i}`, event({ start: at(6, 1) + i * 60_000, end: at(6, 2) + i * 60_000 })));
    const out = eventsFromApp(many, CANVAS, here, now);
    expect([out.events.length, out.events[0]?.eventId, out.incomplete]).toEqual([FROM_MAX, "e0", true]);
    expect(eventsFromApp([], CANVAS, here, now, true)).toEqual({ events: [], incomplete: true });
  });
});

it("the worker answers the app the host names, from this place's schedule alone, and nobody else", async () => {
  const scope = collabScopeKey("project", { account: "acc_ben", orgId: "org", workspaceId: here.workspace, projectId: "prj1" });
  const kv: Record<string, unknown> = {
    [`collab/v1/t/${scope}/schedule/e/a`]: { value: event(), seq: 1 },
    "collab/v1/p/schedule-private/e/b": { value: event({ start: at(6, 9), end: at(6, 10) }), seq: 1 },
  };
  const real = Date.now;
  const run = async (actor: unknown, more = {}, input: unknown = {}) => {
    const cap = async (_c: string, op: string, args: { key?: string; prefix?: string }) => (op === "list" ? { keys: Object.keys(kv).filter((k) => k.startsWith(args.prefix ?? "")) } : { value: kv[args.key ?? ""] });
    Date.now = () => now;
    try { return await (await import("../src/worker")).default["schedule.from.list.v1"](input as never, { context: { account: "acc_ben", org: "org", ...here }, settings: {}, actor, cap, invoke: async () => undefined, log: () => {}, ...more } as never); } finally { Date.now = real; }
  };
  const out = await run({ kind: "app", appId: CANVAS });
  expect(out.events.map((e) => e.eventId)).toEqual(["a"]);
  expect(JSON.stringify(out)).not.toMatch(/Salary|numbers|Rico/);
  expect((await run({ kind: "app", appId: "dev.mini.notes" }, {}, { app: CANVAS })).events).toEqual([]);
  for (const [actor, more] of [[{ kind: "agent" }], [{ kind: "agent", appId: CANVAS }], [{ kind: "user" }], [undefined], [{ kind: "app", appId: CANVAS }, { task: "run_1" }]] as const) {
    await expect(run(actor, more)).rejects.toMatchObject({ code: "forbidden" });
  }
  expect(appAsking({ kind: "app" })).toBeNull();
});
