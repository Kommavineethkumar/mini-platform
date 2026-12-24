// The person's next meetings for Board's and Check-ins' "Bring up in a meeting…": which they are, who may ask, and what leaves.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { collabScopeKey } from "@mini/types";
import { meetingId } from "../src/meetingNotes";
import type { ScheduleEvent, Stored } from "../src/model";
import { NEXT_MEETINGS_ACTION, mayAskNext, nextMeetings } from "../src/nextMeetings";
import { personKey } from "../src/openTime";

/** February 2024: the 5th is a Monday. */
const at = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const NOW = at(5, 9, 30);
const me = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha Rao" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Design review", kind: "review", start: at(5, 15), end: at(5, 16), host: me, attendees: [], ...o });
const shared = (id: string, o: Partial<ScheduleEvent> = {}): Stored => ({ id, value: event(o), private: false, readOnly: true });
const own = (id: string, o: Partial<ScheduleEvent> = {}): Stored => ({ ...shared(id, o), private: true });
const next = (events: Stored[], known: Partial<Parameters<typeof nextMeetings>[2]> = {}) => nextMeetings(events, NOW, { me, onlyMe: new Set(events.filter((e) => e.private)), ...known });

describe("which meetings", () => {
  it("those with other people first, each part soonest first, five in all", () => {
    const list = next([
      own("dentist", { title: "Dentist", kind: "meeting" }), shared("late", { title: "Planning", start: at(8, 10), end: at(8, 11), attendees: [asha] }),
      shared("soon", { title: "Design review", host: asha, attendees: [me] }), ...[6, 7, 8, 9].map((d) => own(`e${d}`, { title: `Errand ${d}`, kind: "meeting", start: at(d, 12), end: at(d, 13) })),
    ]);
    expect(list.map((m) => m.title)).toEqual(["Design review", "Planning", "Dentist", "Errand 6", "Errand 7"]);
    expect(list[0]).toEqual({ key: "soon", title: "Design review", start: at(5, 15), end: at(5, 16), others: true, sees: "Asha" });
    expect(list[2]).toEqual({ key: "me:dentist", title: "Dentist", start: at(5, 15), end: at(5, 16) });
  });
  it("says who sees its shared list only where there is one this person may add to", () => {
    const events = [shared("team", { attendees: [asha, { id: "name:Lena", name: "Lena" }] }), shared("typed", { attendees: [{ id: "name:Lena", name: "Lena" }] }), own("mine", { attendees: [asha] })];
    const sees = (list: ReturnType<typeof next>) => Object.fromEntries(list.map((m) => [m.key.replace("me:", ""), m.sees]));
    expect(sees(next(events))).toEqual({ team: "Asha", typed: undefined, mine: undefined });
    expect(sees(next(events, { me: { ...me, viewer: true } }))).toEqual({ team: undefined, typed: undefined, mine: undefined });
    expect(sees(next(events, { me: null }))).toEqual({ team: undefined, typed: undefined, mine: undefined });
  });
  it("one that is on now counts, one that is over does not, and nothing is looked for months away", () => {
    expect(next([own("now", { start: at(5, 9), end: at(5, 10) }), own("over", { start: at(5, 8), end: at(5, 9) }), own("far", { start: at(60, 9), end: at(60, 10) })]).map((m) => m.key)).toEqual(["me:now"]);
  });
  it("a series is there once, with its next time, under the key Take notes gives that time", () => {
    const daily = shared("standup", { title: "Standup", start: at(1, 9), end: at(1, 9, 15), repeat: "daily", attendees: [asha], skipped: ["2024-02-06"] });
    const [m, ...rest] = next([daily]);
    expect(rest).toEqual([]);
    expect(m).toMatchObject({ key: "standup@2024-02-07", series: "standup", start: at(7, 9) });
    for (const [s, onlyMe] of [[daily, false], [own("a"), true], [own("a", { repeat: "weekly" }), true]] as const) {
      const got = next([s])[0], id = meetingId(s.id, onlyMe, s.value, got?.key.split("@")[1] ?? "2024-02-05");
      expect({ key: got?.key, start: got?.start, ...(got?.series ? { series: got.series } : {}) }).toEqual(id);
    }
  });
  it("on a personal schedule an event has no Only me mark, as Take notes gives it none", () => {
    const e = own("a");
    expect(next([e], { me: null, onlyMe: new Set() })[0]?.key).toBe("a");
  });
  it("not time set aside for a task or for focus, a whole day alone, someone else's meeting, or one they can't come to", () => {
    const day = { start: at(6, 0), end: at(7, 0) };
    const events = [
      own("plan", { about: { app: "dev.mini.teamboard", task: "t1", title: "Write" } }), own("focus", { title: "Focus time", kind: "build" }), own("holiday", day),
      shared("theirs", { host: asha }), shared("no", { host: asha, attendees: [me] }), shared("build", { kind: "build", attendees: [asha] }),
    ];
    const replies = new Map([["no", [{ id: "x", eventId: "no", by: "u1", seq: 3, pending: false, answer: "no" as const, name: "Rico", start: at(5, 15), of: at(5, 15) }]]]) as never;
    expect(next(events, { replies }).map((m) => m.key)).toEqual(["build"]);
    expect(next(events).map((m) => m.key)).toEqual(["build", "no"]);
  });
});

describe("who may ask", () => {
  it("Board, Check-ins and the person; no other app, no assistant", () => {
    for (const actor of [{ kind: "user" }, { kind: "app", appId: "dev.mini.teamboard" }, { kind: "app", appId: "dev.mini.checkin" }]) {
      expect(mayAskNext(actor)).toBe(true);
      expect(mayAskNext(actor, "run_1")).toBe(false);
    }
    for (const actor of [undefined, { kind: "agent" }, { kind: "external" }, { kind: "app" }, { kind: "app", appId: "dev.mini.notes" }, { kind: "app", appId: "com.other.teamboard" }]) expect(mayAskNext(actor)).toBe(false);
  });
  const context = { account: "acc", org: "org", workspace: "ws1" };
  const scope = collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "ws1" });
  const kv: Record<string, unknown> = {
    [`collab/v1/t/${scope}/schedule/e/a`]: { value: event({ host: asha, attendees: [me], notes: "secret plan", link: "https://meet.example/x" }), seq: 1 },
    [`collab/v1/t/${scope}/schedule/e/b`]: { value: event({ title: "Salary talk", host: asha }), seq: 1 },
    "collab/v1/p/schedule-private/e/a": { value: event({ title: "Dentist", kind: "meeting" }), seq: 1 },
    [personKey(scope)]: me,
  };
  const run = async (actor: unknown, store = kv, where: unknown = context) => {
    const cap = async (_c: string, op: string, args: { key?: string; prefix?: string }) => (op === "list" ? { keys: Object.keys(store).filter((k) => k.startsWith(args.prefix ?? "")) } : { value: store[args.key ?? ""] });
    const real = Date.now;
    Date.now = () => NOW;
    try { return await (await import("../src/worker")).default[NEXT_MEETINGS_ACTION](undefined, { context: where, settings: {}, actor, cap, invoke: async () => undefined, log: () => {} } as never); } finally { Date.now = real; }
  };
  it("gets titles, times and keys, who would see a shared list, and nothing else of an event", async () => {
    const out = await run({ kind: "app", appId: "dev.mini.teamboard" });
    expect(out).toEqual({ meetings: [{ key: "a", title: "Design review", start: at(5, 15), end: at(5, 16), others: true, sees: "Asha" }, { key: "me:a", title: "Dentist", start: at(5, 15), end: at(5, 16) }] });
    expect(JSON.stringify(out)).not.toMatch(/secret|meet\.example|Rao|Rico|Salary/);
    // Someone whose role here only looks is offered no list to add to.
    expect((await run({ kind: "user" }, { ...kv, [personKey(scope)]: { ...me, viewer: true } })).meetings[0]).not.toHaveProperty("sees");
    await expect(run({ kind: "app", appId: "dev.mini.focus" })).rejects.toMatchObject({ code: "forbidden" });
  });
  it("on a personal schedule too", async () => {
    const out = await run({ kind: "user" }, { "collab/v1/p/schedule/e/a": { value: event(), seq: 1 } }, { workspace: "local:ws_1" });
    expect(out.meetings.map((m) => m.key)).toEqual(["a"]);
  });
  it("is in the manifest as a read with nothing to fill in", () => {
    const { actions } = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string }[] };
    expect(actions.find((a) => a.id === NEXT_MEETINGS_ACTION)).toMatchObject({ handler: "worker", sideEffect: "none", input: { properties: {} } });
  });
});
