// @vitest-environment happy-dom
// What falls to somebody who covers besides the tasks (coverThings.ts): the meetings the one who is away runs and their days on duty,
// out of rooms with whatever others wrote in them.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabScope } from "@mini/types";

const rooms = vi.hoisted(() => ({ all: {} as Record<string, unknown>, asked: [] as string[] }));
vi.mock("./coreRooms", async (orig) => ({ ...(await orig<object>()), readTeamRoom: async (scope: CollabScope, app: string, room: string) => {
  const at = `${scope.projectId ?? scope.workspaceId} ${app}/${room}`, has = rooms.all[at];
  rooms.asked.push(at);
  if (has instanceof Error) throw has;
  return has ?? [];
} }));
import { HostError } from "../api/client";
import { inOrder, readExtra, thingsWords } from "./coverThings";
import { contexts } from "./store";

const SCHEDULE = "dev.mini.schedule/schedule", DUTIES = "dev.mini.dashboard/duties";
/** Monday 11 January 2027, 9:00 here; back on Friday the 15th. */
const on = (day: number, hour = 9) => new Date(2027, 0, day, hour).getTime(), now = on(11), BACK = "2027-01-15", zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" };
const entry = (id: string, value: unknown) => ({ id, value, seq: 1, by: "u_x", at: 5 });
const event = (id: string, title: string, start: number, over: object = {}) => entry(id, { title, kind: "meeting", start, end: start + 1_800_000, host: asha, attendees: [ben], ...over });
const scope = { kind: "workspace", key: "w", account: "acc", orgId: "org", workspaceId: "ws", self: ben, capabilities: { canRead: true } } as unknown as CollabScope;

beforeEach(() => {
  rooms.all = {}; rooms.asked = [];
  const project = (id: string, role = "member") => ({ id, name: id === "p1" ? "Launch" : "Other", role });
  contexts.value = { active: { account: "acc", org: "org", workspace: "ws" }, local: [], accounts: [{ id: "acc", status: "online", user: { id: "u_ben", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "ws", name: "Design", role: "member", projects: [project("p1"), project("p2")] }] }] }] } as never;
});

describe("what falls to whoever covers", () => {
  it("has the meetings they run while away, each once, in the workspace and its projects", async () => {
    rooms.all[`ws ${SCHEDULE}`] = [event("e1", "Stand-up", on(12), { repeat: "daily" }), event("e2", "Before", on(10)), event("e3", "The day they are back", on(15)), event("e4", "Ben's own", on(12), { host: ben, attendees: [asha] }), event("e5", "Offsite", on(12, 0), { end: on(14, 0) }),
      entry("odd", null), entry("odd2", { host: asha, title: 4 }), entry("odd3", "x")];
    rooms.all[`p1 ${SCHEDULE}`] = [event("e6", "Launch review", on(13, 11))];
    rooms.all[`p2 ${SCHEDULE}`] = new HostError(403, { code: "forbidden", message: "no" } as never);
    const got = await readExtra(scope, "u_asha", BACK, now);
    expect(got).toEqual([
      { kind: "meeting", key: "meeting e1", day: "2027-01-12", title: "Stand-up", event: "e1", start: on(12), more: 2 },
      { kind: "meeting", key: "meeting e6", day: "2027-01-13", title: "Launch review", event: "e6", start: on(13, 11), more: 0, project: { id: "p1", name: "Launch" } },
    ]);
    // Only what the team shares is asked for, so what is private to them cannot be in it.
    expect([...new Set(rooms.asked.map((r) => r.split(" ")[1]))].sort()).toEqual([DUTIES, SCHEDULE]);
  });

  it("opens a repeating meeting by the day it has where it keeps its clock", async () => {
    rooms.all[`ws ${SCHEDULE}`] = [event("e1", "Stand-up", on(12, 20), { repeat: "weekly", zone: "Pacific/Kiritimati" })];
    const days = (await readExtra(scope, "u_asha", BACK, now)).map((t) => [t.day, t.kind === "meeting" && t.opens]);
    expect(days).toEqual([["2027-01-12", "2027-01-13"]]);
  });

  it("has the days they are on duty that nobody has yet", async () => {
    const duty = { title: "Support", people: [asha, ben], every: "week", start: "2027-01-11", zone, name: "Ben" };
    rooms.all[`ws ${DUTIES}`] = [entry("duty.a", duty), entry("days.a", { days: { "2027-01-12": { to: ben, for: asha.id } } }), entry("duty.b", { title: 7 }), entry("duty.c", { ...duty, title: "Bins", people: [ben, asha] })];
    const got = await readExtra(scope, "u_asha", BACK, now), covered = got.find((t) => t.title === "Support");
    expect(got.map((t) => t.title)).toEqual(["Support"]);
    expect(covered).toMatchObject({ kind: "duty", day: "2027-01-11", to: "2027-01-14", days: 3 });
  });

  it("is nothing for days that are over, and says when it could not be read", async () => {
    expect(await readExtra(scope, "u_asha", "2027-01-11", now)).toEqual([]);
    expect(await readExtra(scope, "u_asha", "soon", now)).toEqual([]);
    expect(rooms.asked).toEqual([]);
    rooms.all[`ws ${SCHEDULE}`] = new HostError(502, { code: "upstream_error", message: "down" } as never);
    await expect(readExtra(scope, "u_asha", BACK, now)).rejects.toThrow();
  });

  it("stands in one list by day, with one line for all of it", () => {
    const task = { id: "t1", title: "Pay the venue", due: "2027-01-12", project: null };
    const all = inOrder([task], [{ kind: "duty", key: "d", day: "2027-01-11", title: "Support", to: "2027-01-14", days: 3 }, { kind: "meeting", key: "m", day: "2027-01-12", title: "A call", event: "e", start: on(12), more: 0 }]);
    expect(all.map((t) => t.kind)).toEqual(["duty", "meeting", "task"]);
    expect([thingsWords(all), thingsWords(inOrder([task], [])), thingsWords(all.slice(0, 2)), thingsWords([])]).toEqual(["1 task, 1 meeting and 3 duty days before then", "1 task is due before then", "1 meeting and 3 duty days before then", ""]);
  });
});
