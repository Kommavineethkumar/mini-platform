// The events an app's own things led to (schedule.origin.events.v1): which are found, who may ask, and what never leaves.
import { describe, expect, it } from "vitest";
import { collabScopeKey } from "@mini/types";
import { eventProblem, type ScheduleEvent, type Stored } from "../src/model";
import { ORIGINS_KEY, type Origin, type Origins } from "../src/origin";
import { MAX_EVENTS, MAX_IDS, originEvents } from "../src/originEvents";
import worker from "../src/worker";

const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const NOW = at(5, 9), APP = "dev.mini.creative";
const ev = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Follow-up: Offsite", kind: "meeting", start: at(6, 10), end: at(6, 11), host: { id: "u1", name: "Rico" }, attendees: [{ id: "u2", name: "Sam" }], notes: "secret", ...o });
const from = (params: Record<string, unknown>, app = APP): Origin => ({ app, title: "Offsite", back: { view: "main", params } });
const shared = (id: string, o: Partial<ScheduleEvent> = {}): Stored => ({ id, value: ev(o), private: false, readOnly: true });
const mine = (id: string, o: Partial<ScheduleEvent> = {}): Stored => ({ ...shared(id, o), private: true });
const ask = (events: Stored[], input: object = {}, o: { origins?: Origins; onlyMe?: Stored[]; known?: (id: string) => boolean; incomplete?: boolean } = {}) =>
  originEvents(events, { app: APP, params: { session: "s1" }, ...input }, NOW, { origins: o.origins ?? [], onlyMe: new Set(o.onlyMe ?? []), known: o.known ?? (() => true), ...(o.incomplete ? { incomplete: true } : {}) });

describe("which events", () => {
  it("finds those of the thing and of its parts, soonest first, with the way back's texts and nothing else of the event", () => {
    const origins: Origins = [["a", from({ session: "s1", at: 4 })], ["b", from({ session: "s1", card: "c1" })], ["c", from({ session: "s2" })], ["d", from({ session: "s1" }, "dev.mini.notes")]];
    const events = [shared("a", { start: at(8, 10), end: at(8, 11) }), shared("b"), shared("c"), shared("d"), shared("e")];
    expect(ask(events, {}, { origins })).toEqual({ events: [
      { id: "b", start: at(6, 10), end: at(6, 11), title: "Follow-up: Offsite", params: { session: "s1", card: "c1" } },
      { id: "a", start: at(8, 10), end: at(8, 11), title: "Follow-up: Offsite", params: { session: "s1" } },
    ] });
    expect(ask(events, { params: { session: "s1", card: "c1" } }, { origins }).events.map((e) => e.id)).toEqual(["b"]);
    expect(ask(events, { params: { session: "s1", card: "c2" } }, { origins }).events).toEqual([]);
  });

  it("believes an event others can write about its origin only from what this device kept", () => {
    expect(ask([shared("a", { from: from({ session: "s1" }) })]).events).toEqual([]);
  });

  it("an Only me event says when it is and none of its words, and is not found by its id", () => {
    const e = mine("a", { title: "Therapy", from: from({ session: "s1" }) }), other = mine("b", { title: "Dentist" });
    const out = ask([e, other], { ids: ["b"] }, { onlyMe: [e, other] });
    expect(out).toEqual({ events: [{ id: "a", start: at(6, 10), end: at(6, 11), private: true, params: { session: "s1" } }] });
    // On a personal workspace's own schedule nothing is Only me; an id alone finds nothing there either.
    expect(ask([e, other], { ids: ["b"] })).toEqual({ events: [{ id: "a", start: at(6, 10), end: at(6, 11), title: "Therapy", params: { session: "s1" } }] });
    // What was kept beside the events others see never opens one of these.
    expect(ask([other], {}, { origins: [["b", from({ session: "s1" })]], onlyMe: [other] }).events).toEqual([]);
  });

  it("answers for a teammate's event by its id, without a way back", () => {
    expect(ask([shared("a"), shared("b")], { ids: ["a"] })).toEqual({ events: [{ id: "a", start: at(6, 10), end: at(6, 11), title: "Follow-up: Offsite" }] });
  });

  it("gives the next time of a repeating event, the one that is on, and none that is over", () => {
    const weekly = { repeat: "weekly" as const, start: at(1, 10), end: at(1, 11) };
    expect(eventProblem(ev(weekly))).toBeNull();
    const ids = ["w", "over", "on", "done"];
    const out = ask([shared("w", weekly), shared("over", { start: at(5, 7), end: at(5, 8) }), shared("on", { start: at(5, 8), end: at(5, 10) }), shared("done", { ...weekly, until: "2024-02-02" })], { ids });
    expect(out.events).toEqual([{ id: "on", start: at(5, 8), end: at(5, 10), title: "Follow-up: Offsite" }, { id: "w", start: at(8, 10), end: at(8, 11), title: "Follow-up: Offsite", repeats: true }]);
  });

  it("says when there may be more: too many, not all read, or an id this device never heard of", () => {
    const many = Array.from({ length: MAX_EVENTS + 1 }, (_, i) => shared(`e${i}`, { start: at(6, 1, i), end: at(6, 2, i) }));
    const out = ask(many, { ids: many.map((e) => e.id) });
    expect([out.events.length, out.events[0]?.id, out.incomplete]).toEqual([MAX_EVENTS, "e0", true]);
    expect(ask([], {}, { incomplete: true })).toEqual({ events: [], incomplete: true });
    expect(ask([], { ids: ["gone"] })).toEqual({ events: [] });
    expect(ask([], { ids: ["gone", "new"] }, { known: (id) => id === "gone" })).toEqual({ events: [], incomplete: true });
  });

  it("refuses what is not an ask", () => {
    const five = { a: "1", b: "1", c: "1", d: "1", e: "1" };
    for (const bad of [{ app: 3 }, { params: undefined }, { params: {} }, { params: five }, { params: { session: 3 } }, { params: { session: "" } }, { params: { session: "x".repeat(257) } }, { params: ["s1"] }, { ids: "a" }, { ids: [4] }, { ids: Array.from({ length: MAX_IDS + 1 }, (_, i) => `e${i}`) }]) {
      expect(() => ask([], bad), JSON.stringify(bad)).toThrow(expect.objectContaining({ code: "invalid_input", message: expect.stringMatching(/must/) }));
    }
  });
});

describe("the action", () => {
  const context = { account: "acc", org: "org", workspace: "ws1" };
  const TEAM = `collab/v1/t/${collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "ws1" })}/schedule/e`, MINE = "collab/v1/p/schedule-private/e";
  const row = (o: Partial<ScheduleEvent> = {}) => ({ value: ev(o), seq: 1 });
  const kv: Record<string, unknown> = {
    [`${TEAM}/a`]: row({ start: at(6, 12), end: at(6, 13) }), [`${TEAM}/b`]: row(), [`${TEAM}/gone`]: { tomb: true, seq: 3 },
    [`${MINE}/m`]: row({ title: "Therapy", start: at(7, 9), end: at(7, 10), from: from({ session: "s1", card: "c1" }) }), [`${MINE}/n`]: row({ title: "Dentist" }),
    [ORIGINS_KEY]: [["a", from({ session: "s1" })], ["m", from({ session: "s1" })]],
  };
  const run = async (input: object = {}, actor: unknown = { kind: "app", appId: APP }, more: object = {}) => {
    const cap = async (_c: string, op: string, args: { prefix?: string; key?: string }) => (op === "list" ? { keys: Object.keys(kv).filter((k) => k.startsWith(args.prefix ?? "")) } : { value: kv[args.key ?? ""] });
    const real = Date.now;
    Date.now = () => NOW;
    try { return await worker["schedule.origin.events.v1"]({ app: APP, params: { session: "s1" }, ...input } as never, { context, settings: {}, actor, ...more, cap, invoke: async () => undefined, log: () => {} } as never); } finally { Date.now = real; }
  };

  it("reads the shared schedule with what this device kept, and the person's Only me events", async () => {
    const out = await run({ ids: ["b", "gone"] });
    expect(out).toEqual({ events: [
      { id: "b", start: at(6, 10), end: at(6, 11), title: "Follow-up: Offsite" },
      { id: "a", start: at(6, 12), end: at(6, 13), title: "Follow-up: Offsite", params: { session: "s1" } },
      { id: "m", start: at(7, 9), end: at(7, 10), private: true, params: { session: "s1", card: "c1" } },
    ] });
    expect(JSON.stringify(out)).not.toMatch(/Therapy|Dentist|secret|Sam|Rico/);
    // One of the person's own reads as one this device never heard of, so the answer does not tell that it is there.
    expect(await run({ ids: ["n"] })).toEqual(await run({ ids: ["never"] }));
    expect((await run({ ids: ["never"] })).incomplete).toBe(true);
  });

  it("answers the app itself and the person, and no other app", async () => {
    expect(await run({}, { kind: "user" })).toEqual(await run());
    for (const actor of [{ kind: "app", appId: "dev.mini.notes" }, null] as const) {
      await expect(run({}, actor)).rejects.toMatchObject({ code: "forbidden" });
    }
  });
  it("tells an assistant at work for the person when they are, without the way back", async () => {
    const said = { events: [
      { id: "a", start: at(6, 12), end: at(6, 13), title: "Follow-up: Offsite" },
      { id: "m", start: at(7, 9), end: at(7, 10), private: true },
    ] };
    for (const [actor, more] of [[{ kind: "agent" }], [{ kind: "external" }], [{ kind: "user" }, { task: "run_1" }], [{ kind: "app", appId: APP }, { task: "run_1" }]] as const) expect(await run({}, actor, more)).toEqual(said);
  });
});
