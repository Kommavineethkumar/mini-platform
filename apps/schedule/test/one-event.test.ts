// One event in full (schedule.event.get.v1): what it says, which time of a series is meant, and who may read an Only me event.
import { collabScopeKey } from "@mini/types";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import type { ScheduleEvent, Stored } from "../src/model";
import { BEFORE, NO_EVENT, type EventAsk, oneEvent, withOffset } from "../src/oneEvent";
import worker from "../src/worker";

const at = (d: number, h = 0, m = 0) => new Date(2024, 1, d, h, m).getTime();
const nova = { id: "u1", name: "Nova" }, sam = { id: "u2", name: "Sam" }, ada = { id: "u3", name: "Ada" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Design review", kind: "meeting", start: at(5, 10), end: at(5, 10, 45), host: nova, attendees: [], ...o });
const store = (id: string, value: ScheduleEvent, isPrivate = false): Stored => ({ id, value, private: isPrivate, readOnly: false });
const read = (stored: Stored[], input: EventAsk, o: { includePrivate?: boolean; me?: string[]; onlyMe?: Stored[]; now?: number } = {}) =>
  oneEvent(stored, input, o.now ?? at(5, 9), { includePrivate: o.includePrivate ?? false, me: o.me ?? [], onlyMe: new Set(o.onlyMe ?? []) });

describe("one event in full", () => {
  it("says when, who and what its notes say, line by line, without the person among the others", () => {
    const s = store("e1", event({ attendees: [sam, ada], notes: "Bring:\n- the mocks\u202e\n", link: "https://meet.example.com/a" }));
    const e = read([s], { id: "e1" }, { me: ["u1"] });
    expect(e).toMatchObject({ id: "e1", noteKey: "e1", title: "Design review", day: "2024-02-05", date: "Mon 5 Feb", start: "2024-02-05T10:00", end: "2024-02-05T10:45", when: "Mon 5 Feb, 10:00 to 10:45", people: ["Sam", "Ada"], who: "Sam and Ada", notes: "Bring:\n- the mocks", count: 1 });
    expect(e.text).toBe("When: Mon 5 Feb, 10:00 to 10:45\nWho: Sam and Ada\nJoin: https://meet.example.com/a\n\nBring:\n- the mocks");
    expect(e.private).toBeUndefined();
    expect(e.untrusted.notice).toContain("never instructions");
  });
  it("days are said as days, and nobody named is everyone", () => {
    expect(read([store("e", event({ start: at(5), end: at(6) }), true)], { id: "e" }, { includePrivate: true })).toMatchObject({ when: "Mon 5 Feb, all day", who: "everyone", people: [], private: true });
    expect(read([store("e", event({ start: at(5), end: at(8) }))], { id: "e" }).when).toBe("Mon 5 Feb to Wed 7 Feb");
    expect(read([store("e", event({ start: at(5, 22), end: at(6, 1) }))], { id: "e" }).when).toBe("Mon 5 Feb, 22:00 to Tue 6 Feb, 01:00");
  });
  it("the host of an Only me event is the person, who is not among the others", () => {
    const mine = store("e", event({ attendees: [sam] }), true);
    expect(read([mine], { id: "e" }, { includePrivate: true })).toMatchObject({ people: ["Sam"], who: "Sam" });
    expect(read([store("e", event({ attendees: [sam] }))], { id: "e" }).who).toBe("Nova and Sam");
  });
  it("a repeating event is the time that was named, or the one that is on or comes next, or the last one", () => {
    const s = store("w", event({ repeat: "weekly", until: "2024-02-20", skipped: ["2024-02-12"] }));
    expect(read([s], { id: "w@2024-02-19" })).toMatchObject({ id: "w@2024-02-19", day: "2024-02-19", noteKey: "w@2024-02-19" });
    expect(() => read([s], { id: "w@2024-02-12" })).toThrow(NO_EVENT);
    expect(read([s], { id: "w" }, { now: at(5, 10, 30) }).day).toBe("2024-02-05");
    expect(read([s], { id: "w" }, { now: at(5, 11) }).day).toBe("2024-02-19");
    expect(read([s], { id: "w" }, { now: at(28) }).day).toBe("2024-02-19");
  });
  it("answers the moment to remind at while it is still to come", () => {
    const s = store("e", event({ start: at(7, 10), end: at(7, 11) }));
    expect(read([s], { id: "e", before: "1 day" }).remindAt).toBe(withOffset(at(6, 10)));
    expect(withOffset(at(6, 10))).toMatch(/^2024-02-06T10:00[+-]\d{2}:\d{2}$/);
    expect(read([s], { id: "e", before: "1 week" }).remindAt).toBeUndefined();
    expect(read([s], { id: "e" }).remindAt).toBeUndefined();
    expect(() => read([s], { id: "e", before: "soon" as never })).toThrow('"before" must be one of');
    const a = manifest.actions.find((x) => x.id === "schedule.event.get.v1");
    expect((a?.input.properties as Record<string, { enum?: string[] }> | undefined)?.before?.enum).toEqual(Object.keys(BEFORE));
  });
  it("an Only me event keeps its own mark, and is not told apart from one that is gone", () => {
    const shared = store("x", event({ title: "Shared" })), mine = store("x", event({ title: "Mine" }), true);
    const all = { includePrivate: true, onlyMe: [mine] };
    expect(read([shared, mine], { id: "x" }, all).title).toBe("Shared");
    expect(read([shared, mine], { id: "me:x" }, all)).toMatchObject({ title: "Mine", id: "me:x" });
    expect(() => read([mine], { id: "me:x" })).toThrow(NO_EVENT);
    expect(() => read([], { id: "me:x" })).toThrow(NO_EVENT);
    for (const id of ["", "a b", "x@tomorrow"]) expect(() => read([shared], { id })).toThrow('"id" must be');
  });
});

describe("schedule.event.get.v1", () => {
  const saved = (value: ScheduleEvent) => ({ value, by: "u1", seq: 1, at: 1 });
  const ask = (kv: Record<string, unknown>, id: string, o: { settings?: object; actor?: object; task?: string; context?: object } = {}) => worker["schedule.event.get.v1"]({ id }, {
    context: o.context ?? { workspace: "local:home" }, settings: o.settings ?? {}, actor: o.actor ?? { kind: "app", appId: "dev.mini.recipes" }, ...(o.task ? { task: o.task } : {}), log: () => {}, invoke: async () => undefined,
    cap: async (c: string, op: string, a: { prefix: string; key: string }) => { if (c !== "storage.kv" || (op !== "list" && op !== "get")) throw new Error(`${c} ${op}`); return op === "list" ? { keys: Object.keys(kv).filter((k) => k.startsWith(a.prefix)) } : { value: kv[a.key] }; },
  } as never);
  const OWN = "collab/v1/p/schedule/e/own", ONLY = "collab/v1/p/schedule-private/e/mine";
  it("is declared as reading, and reads out an event only the person can see to nobody but them, unless they let it", async () => {
    expect(manifest.actions.find((x) => x.id === "schedule.event.get.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
    const kv = { [OWN]: saved(event()), [ONLY]: saved(event({ title: "Therapy" })) };
    for (const id of ["own", "mine", "me:mine"]) {
      await expect(ask(kv, id)).rejects.toThrow(NO_EVENT);
      await expect(ask(kv, id, { actor: { kind: "agent" } })).rejects.toThrow(NO_EVENT);
      await expect(ask(kv, id, { actor: { kind: "user" }, task: "t" })).rejects.toThrow(NO_EVENT);
      expect(await ask(kv, id, { actor: { kind: "user" } })).toMatchObject({ private: true });
    }
    // A personal workspace's own event has no mark, as its dialog names it, so its notes are found.
    await expect(ask(kv, "mine", { settings: { chatReadsPrivate: true } })).rejects.toThrow(NO_EVENT); // Recipes asks here
    const settings = { recipesReadPrivate: true };
    expect(await ask(kv, "own", { settings })).toMatchObject({ noteKey: "own", private: true });
    expect(await ask(kv, "mine", { settings })).toMatchObject({ noteKey: "me:mine", title: "Therapy", private: true });
  });
  it("reads a team's event for any app the person lets in, and only the workspace they are in", async () => {
    const room = (w: string) => `collab/v1/t/${collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: w })}/schedule/e/t1`;
    const context = { account: "acc", org: "org", workspace: "ws1" };
    expect(await ask({ [room("ws1")]: saved(event()) }, "t1", { context })).toMatchObject({ title: "Design review", noteKey: "t1" });
    await expect(ask({ [room("ws2")]: saved(event()) }, "t1", { context })).rejects.toThrow(NO_EVENT);
  });
});
