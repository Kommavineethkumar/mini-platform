// "Join meeting" as an action: which event it joins, what it does for a live session or a link, and how a press that comes
// before the screen is ready is answered. All plain functions with fake dependencies: no screen, no Browser, no Mini.
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { CHANGED, JOIN_ACTION, bindJoiner, joinAndSay, joinOccurrence, pickJoinable, runJoin, type JoinAnswer, type JoinDeps } from "../src/joinAction";
import { expandEvents, type Occurrence, type Person, type ScheduleEvent, type Stored } from "../src/model";
import type { OpenedLinks } from "../src/openLinks";

const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const rico: Person = { id: "u1", name: "Rico" };
const LINK = "https://meet.example.com/abc";
const NO_CALL = "This event has no call to join.";

const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Standup", kind: "meeting", start: at(5, 9), end: at(5, 10), host: rico, attendees: [], ...o });
/** One occurrence of a single event. */
const occ = (id: string, o: Partial<ScheduleEvent> = {}, mine = false): Occurrence => ({
  id: mine ? `me:${id}` : id, eventId: id, value: event(o), day: "2024-02-05", repeating: false, private: mine, readOnly: false,
});
/** Half past nine: the 9:00 event is live, a 9:35 one is about to start, a 12:30 one is hours away. */
const NOW = at(5, 9, 30);
const soon = (id: string, o: Partial<ScheduleEvent> = {}, mine = false) => occ(id, { start: at(5, 9, 35), end: at(5, 10, 5), ...o }, mine);
const later = (id: string, o: Partial<ScheduleEvent> = {}) => occ(id, { start: at(5, 12, 30), end: at(5, 13), ...o });
const over = (id: string, o: Partial<ScheduleEvent> = {}) => occ(id, { start: at(5, 8), end: at(5, 9), ...o });

const pickedId = (r: ReturnType<typeof pickJoinable>) => ("occ" in r ? r.occ.id : r.message);

describe("pickJoinable without an id", () => {
  it("picks the live event over one that starts in 5 minutes", () => {
    const r = pickJoinable([soon("b", { live: true }), occ("a", { live: true })], undefined, NOW);
    expect(pickedId(r)).toBe("a");
  });

  it("picks an event that starts in 5 minutes and has an https link", () => {
    expect(pickedId(pickJoinable([later("l", { link: LINK }), soon("s", { link: LINK })], undefined, NOW))).toBe("s");
  });

  it("says nothing is about to start when the only events are hours away or over", () => {
    const r = pickJoinable([later("l", { link: LINK }), over("o", { link: LINK })], undefined, NOW);
    expect(r).toEqual({ message: "Nothing is about to start." });
    expect(pickJoinable([], undefined, NOW)).toEqual({ message: "Nothing is about to start." });
  });

  it("skips an event with neither a live session nor an https link, and one whose link is http or javascript", () => {
    const list = [occ("plain"), occ("http", { link: "http://meet.example.com/x" }), occ("js", { link: "javascript:alert(1)" }), soon("good", { link: LINK })];
    expect(pickedId(pickJoinable(list, undefined, NOW))).toBe("good");
    expect(pickJoinable(list.slice(0, 3), undefined, NOW)).toEqual({ message: "Nothing is about to start." });
  });

  it("does not count a private event that is only marked live, but takes a private one with a link", () => {
    expect(pickJoinable([occ("m", { live: true }, true)], undefined, NOW)).toEqual({ message: "Nothing is about to start." });
    expect(pickedId(pickJoinable([occ("m", { live: true, link: LINK }, true)], undefined, NOW))).toBe("me:m");
  });
});

describe("pickJoinable with an id", () => {
  it("picks the live occurrence of a repeating event over the next one", () => {
    const series: Stored = { id: "daily", value: event({ repeat: "daily", live: true }), private: false, readOnly: false };
    const list = expandEvents([series], { start: at(5, 0), end: at(8, 0) });
    expect(list.length).toBe(3);
    const r = pickJoinable(list, "daily", NOW);
    expect("occ" in r && r.occ.day).toBe("2024-02-05");
  });

  it("prefers the live one and otherwise the soonest one that is about to start", () => {
    const a = occ("x", { start: at(5, 9, 38), end: at(5, 10), link: LINK });
    const b = occ("x", { start: at(5, 9, 33), end: at(5, 10), link: LINK });
    expect(pickJoinable([a, b], "x", NOW)).toEqual({ occ: b });
    const live = occ("x", { link: LINK });
    expect(pickJoinable([a, b, live], "x", NOW)).toEqual({ occ: live });
  });

  it("says there is no such event for an unknown id", () => {
    expect(pickJoinable([soon("s", { link: LINK })], "nope", NOW)).toEqual({ message: "Schedule has no event like that." });
  });

  it("says not yet for an event hours away, and over for one that ended", () => {
    expect(pickJoinable([later("l", { link: LINK })], "l", NOW)).toEqual({ message: "This event is not about to start yet." });
    expect(pickJoinable([over("o", { link: LINK })], "o", NOW)).toEqual({ message: "This event is over." });
    expect(pickJoinable([over("r", { link: LINK }), later("r", { link: LINK })], "r", NOW)).toEqual({ message: "This event is not about to start yet." });
  });

  it("says there is no call to join for an event that is due but has no link and no live session", () => {
    expect(pickJoinable([soon("p")], "p", NOW)).toEqual({ message: NO_CALL });
    expect(pickJoinable([soon("h", { link: "http://meet.example.com/x" })], "h", NOW)).toEqual({ message: NO_CALL });
    expect(pickJoinable([soon("m", { live: true }, true)], "m", NOW)).toEqual({ message: NO_CALL });
  });

  it("accepts an Only me event with an https link", () => {
    const mine = soon("m", { link: LINK }, true);
    expect(pickJoinable([mine], "m", NOW)).toEqual({ occ: mine });
  });
});

/** Fake dependencies; `opened` is what the Browser reports for the one link. */
function deps(o: { join?: JoinAnswer; current?: boolean | (() => boolean); result?: Partial<OpenedLinks> } = {}) {
  const join = vi.fn(async (_o: Occurrence): Promise<JoinAnswer> => o.join ?? { joined: true });
  const flag = o.current ?? true;
  const linkIsCurrent = vi.fn((_o: Occurrence) => (typeof flag === "function" ? flag() : flag));
  const openLinks = vi.fn(async (_urls: string[], _name: string, _current: () => boolean): Promise<OpenedLinks> =>
    ({ opened: 1, failed: 0, grouped: 1, stale: false, ...o.result }));
  const d: JoinDeps = { join, linkIsCurrent, openLinks };
  return { d, join, linkIsCurrent, openLinks };
}

describe("joinOccurrence", () => {
  it("hands a shared live event to join once and returns its answer unchanged", async () => {
    const f = deps({ join: { joined: true } });
    const o = occ("a", { live: true, link: LINK });
    expect(await joinOccurrence(o, f.d)).toEqual({ joined: true });
    expect(f.join).toHaveBeenCalledTimes(1);
    expect(f.join).toHaveBeenCalledWith(o);
    expect(f.openLinks).not.toHaveBeenCalled();
  });

  it("passes join's refusal back as joined false with that sentence", async () => {
    const f = deps({ join: { joined: false, message: "Already joining." } });
    expect(await joinOccurrence(occ("a", { live: true }), f.d)).toEqual({ joined: false, message: "Already joining." });
  });

  it("opens the link of a private event that is marked live and never calls join", async () => {
    const f = deps();
    expect(await joinOccurrence(occ("m", { live: true, link: LINK }, true), f.d)).toEqual({ joined: true });
    expect(f.join).not.toHaveBeenCalled();
    expect(f.openLinks).toHaveBeenCalledTimes(1);
  });

  it("opens exactly one link, named after the event, and says joined when it opened", async () => {
    const f = deps();
    expect(await joinOccurrence(occ("l", { title: "Design review", link: LINK }), f.d)).toEqual({ joined: true });
    expect(f.openLinks).toHaveBeenCalledTimes(1);
    expect(f.openLinks.mock.calls[0]?.[0]).toEqual([LINK]);
    expect(f.openLinks.mock.calls[0]?.[1]).toBe("Design review");
  });

  it("opens nothing and says the event changed when the entry is not the one that was drawn", async () => {
    const f = deps({ current: false });
    expect(await joinOccurrence(occ("l", { link: LINK }), f.d)).toEqual({ joined: false, message: CHANGED });
    expect(f.openLinks).not.toHaveBeenCalled();
    expect(CHANGED).toBe("This event changed. Review it before joining.");
  });

  it("answers joined false with the schedule-changed sentence when the entry changes while the link opens", async () => {
    let ok = true;
    const f = deps({ current: () => ok });
    f.openLinks.mockImplementation(async (_u, _n, current) => { ok = false; return { opened: 1, failed: 0, grouped: 1, stale: !current() }; });
    expect(await joinOccurrence(occ("l", { link: LINK }), f.d)).toEqual({ joined: false, message: "Schedule changed while the link was opening. Try again." });
  });

  it("answers joined false with the Browser's sentence when nothing opened", async () => {
    const f = deps({ result: { opened: 0, failed: 1, grouped: 0 } });
    const r = await joinOccurrence(occ("l", { link: LINK }), f.d);
    expect(r).toEqual({ joined: false, message: "Couldn't open any of the links. Try again, or open them yourself." });
  });

  it("says there is no call to join, and calls nothing, for an event with no live session and no https link", async () => {
    for (const o of [occ("p"), occ("h", { link: "http://meet.example.com/x" }), occ("m", { live: true }, true)]) {
      const f = deps();
      expect(await joinOccurrence(o, f.d)).toEqual({ joined: false, message: NO_CALL });
      expect(f.join).not.toHaveBeenCalled();
      expect(f.openLinks).not.toHaveBeenCalled();
    }
  });
});

describe("runJoin", () => {
  afterEach(() => bindJoiner(null));
  const fast = (input: unknown) => runJoin(input, 60, 5);

  it("calls the joiner with no id for undefined, null and an empty object", async () => {
    const j = vi.fn(async (_id: string | undefined): Promise<JoinAnswer | null> => ({ joined: true }));
    bindJoiner(j);
    for (const input of [undefined, null, {}, { other: 1 }]) await fast(input);
    expect(j.mock.calls.map((c) => c[0])).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("answers without calling the joiner for input that is not an event id", async () => {
    const j = vi.fn(async (): Promise<JoinAnswer | null> => ({ joined: true }));
    bindJoiner(j);
    for (const input of ["x", 3, [], { id: "" }, { id: 7 }, { id: null }, { id: "a".repeat(201) }]) {
      expect(await fast(input)).toEqual({ joined: false, message: "Schedule has no event like that." });
    }
    expect(j).not.toHaveBeenCalled();
  });

  it("hands a valid id to the joiner and returns its answer unchanged", async () => {
    const j = vi.fn(async (_id: string | undefined): Promise<JoinAnswer | null> => ({ joined: false, message: "This event is over." }));
    bindJoiner(j);
    expect(await fast({ id: "ev1", extra: true })).toEqual({ joined: false, message: "This event is over." });
    expect(await fast({ id: "a".repeat(200) })).toEqual({ joined: false, message: "This event is over." });
    expect(j.mock.calls.map((c) => c[0])).toEqual(["ev1", "a".repeat(200)]);
  });

  it("waits while the joiner says it is not ready, then gives the real answer", async () => {
    let ready = false;
    setTimeout(() => { ready = true; }, 10);
    bindJoiner(async () => (ready ? { joined: true } : null));
    expect(await runJoin(undefined, 500, 5)).toEqual({ joined: true });
  });

  it("waits while nothing is bound, then gives the answer of the joiner bound later", async () => {
    setTimeout(() => bindJoiner(async () => ({ joined: true })), 10);
    expect(await runJoin(undefined, 500, 5)).toEqual({ joined: true });
  });

  it("says Schedule is still opening when nothing is ready in time", async () => {
    const still = { joined: false, message: "Schedule is still opening. Try again in a moment." };
    expect(await fast(undefined)).toEqual(still);
    bindJoiner(async () => null);
    expect(await fast(undefined)).toEqual(still);
  });

  it("turns a joiner that throws into a plain answer without the error text", async () => {
    bindJoiner(async () => { throw new Error("secret detail at /Users/x"); });
    const r = await fast(undefined);
    expect(r).toEqual({ joined: false, message: "Could not join. Try again." });
  });

  it("stops using a joiner that was unbound", async () => {
    const j = vi.fn(async (): Promise<JoinAnswer | null> => ({ joined: true }));
    bindJoiner(j);
    bindJoiner(null);
    expect(await fast(undefined)).toEqual({ joined: false, message: "Schedule is still opening. Try again in a moment." });
    expect(j).not.toHaveBeenCalled();
  });
});

describe("joinAndSay", () => {
  afterEach(() => bindJoiner(null));

  it("says the plain sentence once when the join is refused, and returns the answer unchanged", async () => {
    const say = vi.fn();
    bindJoiner(async () => ({ joined: false, message: "This event is over." }));
    expect(await joinAndSay({ id: "ev1" }, say, 60)).toEqual({ joined: false, message: "This event is over." });
    expect(say.mock.calls).toEqual([["This event is over."]]);
  });

  it("says nothing when the join worked", async () => {
    const say = vi.fn();
    bindJoiner(async () => ({ joined: true }));
    expect(await joinAndSay({ id: "ev1" }, say, 60)).toEqual({ joined: true });
    expect(say).not.toHaveBeenCalled();
  });

  it("says nothing extra for a joined answer that carries a note", async () => {
    const say = vi.fn();
    bindJoiner(async () => ({ joined: true, message: "Opened 1 of 2 links." }));
    expect(await joinAndSay(undefined, say, 60)).toEqual({ joined: true, message: "Opened 1 of 2 links." });
    expect(say).not.toHaveBeenCalled();
  });

  it("says the same sentence runJoin gives for input that is not an event id, and nothing that names an event", async () => {
    const say = vi.fn();
    const j = vi.fn(async (): Promise<JoinAnswer | null> => ({ joined: true }));
    bindJoiner(j);
    expect(await joinAndSay({ id: "" }, say, 60)).toEqual({ joined: false, message: "Schedule has no event like that." });
    expect(say.mock.calls).toEqual([["Schedule has no event like that."]]);
    expect(j).not.toHaveBeenCalled();
  });

  it("says Schedule is still opening when nothing is ready in time", async () => {
    const say = vi.fn();
    await joinAndSay({ id: "ev1" }, say, 30);
    expect(say.mock.calls).toEqual([["Schedule is still opening. Try again in a moment."]]);
  });
});

describe("the manifest entry", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as {
    version: string; actions: Array<{ id: string; title: string; handler: string; sideEffect: string; input: { properties: Record<string, unknown>; required?: string[] }; output: { required?: string[] } }>;
  };

  it("declares Join meeting as a screen action with an optional id", () => {
    const a = manifest.actions.find((x) => x.id === JOIN_ACTION);
    expect(JOIN_ACTION).toBe("schedule.event.join.v1");
    expect(a?.title).toBe("Join meeting");
    expect(a?.handler).toBe("ui");
    expect(a?.sideEffect).toBe("local");
    expect(Object.keys(a?.input.properties ?? {})).toEqual(["id"]);
    expect(a?.input.required).toBeUndefined();
    expect(a?.output.required).toEqual(["joined"]);
  });

  it("is one of these actions, in this version", () => {
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manifest.actions.map((x) => x.id)).toEqual(["schedule.widget.next.v1", "schedule.widget.calendars.v1", "schedule.widget.days.v1", "schedule.widget.days.events.v1", "schedule.live.upcoming.v1", "schedule.reminder.tick.v1", "schedule.reminder.sync.v1", JOIN_ACTION, "schedule.events.list.v1", "schedule.event.get.v1", "schedule.blocks.list.v1", "schedule.event.create.v1", "schedule.event.type.v1", "schedule.event.undo.v1", "schedule.time.open.v1", "schedule.meetings.next.v1", "schedule.about.list.v1", "schedule.about.today.v1", "schedule.page.links.v1", "schedule.event.when.v1", "schedule.origin.events.v1", "schedule.launcher.next.v1", "schedule.day.v1"]);
  });
});
