// "Add an event" as an action (schedule.event.create.v1): what a sentence from Chat becomes, where it is written, and how a
// press that arrives before the screen is ready is answered. Plain functions with fake rooms: no screen, no Mini.
import { afterEach, describe, expect, it, vi } from "vitest";
import { CREATE_ACTION, bindCreator, createAsked, eventFromAsk, runCreate, type AskDeps, type AskRoom, type CreateAnswer } from "../src/askedEvent";
import { dayKey, eventProblem, type Person, type ScheduleEvent } from "../src/model";

const at = (day: number, hour: number, minute = 0, month = 1) => new Date(2024, month, day, hour, minute).getTime();
const me: Person = { id: "u1", name: "Rico" };
/** Monday 5 February 2024, half past nine. */
const NOW = at(5, 9, 30);
const ask = (o: Record<string, unknown> = {}) => ({ title: "Call the bank", date: "2024-02-05", time: "14:00", ...o });
const built = (input: unknown, now = NOW) => eventFromAsk(input, now, me);
const refused = (input: unknown, now = NOW) => { const r = built(input, now); return "message" in r ? r.message : null; };

describe("eventFromAsk", () => {
  it("builds an Only me meeting for the person with nobody invited", () => {
    const r = built(ask({ notes: "Ask about the fee", link: "https://meet.example.com/b" }));
    expect(r).toEqual({ value: { title: "Call the bank", kind: "meeting", start: at(5, 14), end: at(5, 14, 30), host: me, attendees: [], notes: "Ask about the fee", link: "https://meet.example.com/b" } });
    const plain = (built(ask()) as { value: ScheduleEvent }).value;
    expect(plain).not.toHaveProperty("notes");
    expect(plain).not.toHaveProperty("link");
    expect(plain).not.toHaveProperty("live");
    expect(plain).not.toHaveProperty("repeat");
    expect(eventProblem(plain)).toBeNull();
    // Empty optional text is left out, not stored.
    expect(built(ask({ notes: "", link: "" }))).toEqual({ value: plain });
    // Extra fields (people to invite, a repeat) are ignored.
    expect((built(ask({ attendees: [{ id: "x", name: "Sam" }], repeat: "daily", live: true })) as { value: ScheduleEvent }).value).toEqual(plain);
  });

  it("reminder: minutes 5 builds a five minute event", () => {
    const v = (built(ask({ minutes: 5, time: "15:00" })) as { value: ScheduleEvent }).value;
    expect([v.start, v.end]).toEqual([at(5, 15), at(5, 15, 5)]);
    expect(((built(ask({ minutes: 1440 })) as { value: ScheduleEvent }).value).end - at(5, 14)).toBe(1440 * 60_000);
  });

  it("refuses empty title, long title, bad date, bad time, past time, over a year ahead", () => {
    expect(refused(ask({ title: "   " }))).toBe("Give the event a title.");
    expect(refused(ask({ title: "x".repeat(121) }))).toBe("Keep the title under 120 characters.");
    expect(refused(ask({ title: 7 }))).toBe("Give the event a title.");
    expect(refused(ask({ date: "2024-06-31" }))).toMatch(/not a real day/);
    expect(refused(ask({ date: "tomorrow" }))).toMatch(/YYYY-MM-DD/);
    expect(refused(ask({ time: "25:99" }))).toMatch(/HH:mm/);
    expect(refused(ask({ time: "9:00" }))).toMatch(/HH:mm/);
    expect(refused(ask({ minutes: 0 }))).toBe("An event lasts at least 5 minutes.");
    expect(refused(ask({ minutes: 2.5 }))).toBe("An event lasts at least 5 minutes.");
    expect(refused(ask({ minutes: "30" }))).toBe("An event lasts at least 5 minutes.");
    expect(refused(ask({ minutes: 1441 }))).toBe("An event added from Chat lasts at most a day.");
    expect(refused(ask({ time: "09:29" }))).toBe("That time has already passed.");
    expect(refused(ask({ date: "2024-02-04" }))).toBe("That time has already passed.");
    expect(refused(ask({ date: "2025-02-10" }))).toBe("Pick a day within the next year.");
    expect(refused("nonsense")).toBe("Say what to add: a title, a day and a time.");
    expect(refused(null)).toBe("Say what to add: a title, a day and a time.");
    // The current minute is still allowed.
    expect(refused(ask({ time: "09:30" }))).toBeNull();
  });

  it("refuses a nonexistent local time at a clock change", () => {
    // In a zone that springs forward the clock skips an hour; where it does not, the time exists and is accepted.
    const day = new Date(2024, 2, 10, 2, 30);
    const skipped = day.getHours() !== 2;
    const r = refused(ask({ date: "2024-03-10", time: "02:30" }), at(1, 9, 0, 2));
    if (skipped) expect(r).toBe("That time does not exist that day because the clocks change. Pick another time.");
    else expect(r).toBeNull();
  });

  it("refuses a non-https link and over-long notes", () => {
    expect(refused(ask({ link: "http://meet.example.com/x" }))).toBe("The join link must start with https://.");
    expect(refused(ask({ link: "javascript:alert(1)" }))).toBe("The join link must start with https://.");
    expect(refused(ask({ notes: "n".repeat(2001) }))).toBe("Keep the notes under 2000 characters.");
    expect(refused(ask({ notes: 5 }))).not.toBeNull();
  });

  it("keeps the title on one line and clean of control characters", () => {
    const v = (built(ask({ title: "Call\u202e the\nbank\u0007" })) as { value: ScheduleEvent }).value;
    expect(v.title).toBe("Call the bank");
  });
});

// ------------------------------------------------------------------ writing it

type Written = { id: string; value: ScheduleEvent };
function room(opts: { entries?: Array<{ id: string; value: ScheduleEvent }>; pending?: boolean; fail?: boolean } = {}): AskRoom & { written: Written[] } {
  const written: Written[] = [];
  return {
    written,
    entries: () => (opts.entries ?? []).map((e) => ({ ...e, seq: 1, by: "u1", at: 0 })),
    update: async (id: string, value: ScheduleEvent) => {
      if (opts.fail) throw new Error("secret /Users/me/x");
      written.push({ id, value });
      return { id, value, seq: 1, by: "u1", at: 0, ...(opts.pending ? { pending: true as const } : {}) };
    },
  };
}
function deps(o: Partial<AskDeps> & { priv?: AskRoom | null; shared?: AskRoom | null } = {}): AskDeps {
  const { priv = room(), shared = room(), ...rest } = o;
  return {
    me, now: NOW, remindersOn: true, inScope: () => true, newId: () => "new-1",
    plan: { hasPrivate: priv !== null, privateReadOnly: false, scopeKind: "workspace", roomReadOnly: false },
    roomFor: (isPrivate) => (isPrivate ? priv : shared),
    ...rest,
  };
}

describe("createAsked", () => {
  it("writes to the Only me room, else the personal schedule, else refuses, and never a team schedule", async () => {
    const priv = room(), shared = room();
    const a = await createAsked(ask(), deps({ priv, shared }));
    expect(a).toEqual({ created: true, id: "new-1", title: "Call the bank", start: "2024-02-05T14:00", end: "2024-02-05T14:30", where: "Only me" });
    expect(priv.written).toHaveLength(1);
    expect(shared.written).toHaveLength(0);

    // No Only me room, a personal schedule: it is theirs alone, so it is written there.
    const personal = room();
    const b = await createAsked(ask(), deps({ priv: null, shared: personal, plan: { hasPrivate: false, privateReadOnly: false, scopeKind: "personal", roomReadOnly: false } }));
    expect(b.created).toBe(true);
    expect(personal.written).toHaveLength(1);

    // No Only me room in a team workspace: refused, and the team schedule is never written.
    const team = room();
    const c = await createAsked(ask(), deps({ priv: null, shared: team }));
    expect(c).toEqual({ created: false, message: "Your Only me events are not available right now, so nothing was added." });
    // An Only me room that cannot be written to is no place either.
    const d = await createAsked(ask(), deps({ priv, shared: team, plan: { hasPrivate: true, privateReadOnly: true, scopeKind: "workspace", roomReadOnly: false } }));
    expect(d.created).toBe(false);
    expect(team.written).toHaveLength(0);
    expect(priv.written).toHaveLength(1);
    // The room changed under the call: not written.
    const e = await createAsked(ask(), deps({ priv, roomFor: () => null }));
    expect(e.created).toBe(false);
    expect(priv.written).toHaveLength(1);
  });

  it("two identical asks at the same moment add one event", async () => {
    const priv = room();
    const slow: AskRoom = { entries: priv.entries, update: async (id, v, o) => { await Promise.resolve(); return priv.update(id, v, o); } };
    const [a, b] = await Promise.all([createAsked(ask(), deps({ priv: slow })), createAsked(ask(), deps({ priv: slow }))]);
    expect([a.created, b.created].sort()).toEqual([false, true]);
    expect(priv.written).toHaveLength(1);
    // Once the first has finished the key is free again (a failed write can be tried again).
    const fail = room({ fail: true });
    await expect(createAsked(ask({ time: "16:00" }), deps({ priv: fail }))).rejects.toThrow();
    expect((await createAsked(ask({ time: "16:00" }), deps({ priv }))).created).toBe(true);
  });

  it("a repeated identical ask does not add a second event", async () => {
    const priv = room();
    const first = await createAsked(ask(), deps({ priv }));
    const again = await createAsked(ask(), deps({ priv: room({ entries: priv.written }) }));
    expect(first.created).toBe(true);
    expect(again).toEqual({ created: false, id: "new-1", message: "That is already on your schedule." });
    // A different time is a different event.
    const other = await createAsked(ask({ time: "15:00" }), deps({ priv: room({ entries: priv.written }) }));
    expect(other.created).toBe(true);
  });

  it("a queued write is not reported as confirmed", async () => {
    const a = await createAsked(ask(), deps({ priv: room({ pending: true }) }));
    expect(a).toMatchObject({ created: true, id: "new-1", message: "Added. It will finish saving when Mini is back online." });
    expect(JSON.stringify(a)).not.toMatch(/saved|confirmed/i);
  });

  it("says reminders are off when the setting is off", async () => {
    const a = await createAsked(ask(), deps({ remindersOn: false }));
    expect(a).toMatchObject({ created: true, reminders: "off", message: "Added. Turn on Remind me before my events in Schedule's settings to get a card." });
    const b = await createAsked(ask(), deps({ remindersOn: false, priv: room({ pending: true }) }));
    expect(b.message).toBe("Added. It will finish saving when Mini is back online. Turn on Remind me before my events in Schedule's settings to get a card.");
    expect((await createAsked(ask(), deps())).reminders).toBeUndefined();
  });

  it("answers a refusal with the sentence and writes nothing", async () => {
    const priv = room();
    expect(await createAsked(ask({ time: "25:99" }), deps({ priv }))).toMatchObject({ created: false });
    expect(await createAsked(ask(), deps({ priv, inScope: () => false }))).toEqual({ created: false, message: "This workspace changed. Try again in the current schedule." });
    expect(priv.written).toHaveLength(0);
  });
});

// ------------------------------------------------------------------ waiting for the screen

describe("runCreate", () => {
  afterEach(() => bindCreator(null));
  const fast = (input: unknown) => runCreate(input, 60, 5);
  // runCreate reads the real clock, so the day is a few days from now.
  const soon = () => ask({ date: dayKey(Date.now() + 3 * 86_400_000) });
  const ok: CreateAnswer = { created: true, id: "e1" };

  it("waits for the screen, then answers; times out with the plain sentence; never throws", async () => {
    expect(CREATE_ACTION).toBe("schedule.event.create.v1");
    // Nothing bound: the screen is still opening.
    expect(await fast(soon())).toEqual({ created: false, message: "Schedule is still opening. Try again in a moment." });
    // Bound late: the press that came first is answered once the screen is there.
    const creator = vi.fn(async () => ok);
    const pending = runCreate(soon(), 500, 5);
    setTimeout(() => bindCreator(creator), 20);
    expect(await pending).toEqual(ok);
    expect(creator).toHaveBeenCalledTimes(1);
    // A screen that says it is not ready yet (null) is waited on.
    let calls = 0;
    bindCreator(async () => (++calls < 3 ? null : ok));
    expect(await runCreate(soon(), 500, 5)).toEqual(ok);
    // A throw is one plain sentence with nothing of the error in it.
    bindCreator(async () => { throw new Error("secret /Users/me/x"); });
    const failed = await fast(soon());
    expect(failed).toEqual({ created: false, message: "Could not add that event. Try again." });
  });

  it("refuses a request that can never work without waiting for the screen", async () => {
    const creator = vi.fn(async () => ok);
    bindCreator(creator);
    expect(await fast(ask({ time: "25:99" }))).toMatchObject({ created: false, message: expect.stringMatching(/HH:mm/) });
    expect(await fast(undefined)).toMatchObject({ created: false });
    expect(creator).not.toHaveBeenCalled();
  });
});
