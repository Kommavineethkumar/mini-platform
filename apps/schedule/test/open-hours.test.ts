import { afterAll, beforeAll, expect, it } from "vitest";
import { type Occurrence, type Person, type ScheduleEvent, type Span, type Stored, expandEvents } from "../src/model";
import { type Around, type OpenDraft, type OpenEntry, type OpenValue, blankDraft, byDay, carryOut, claimId, daySaid, draftOf, draftProblems, leftOutside, eventFor, instantIn, openProblem, openTimes, openValue, outsideSaid, readOffers, sameOffer, staleOffers, stretches, takenOf, timesOf, timesOut, whenSaid, withOut } from "../src/openHours";

const need = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("Missing"); return v; };
const asha: Person = { id: "u2", name: "Asha" }, ben: Person = { id: "u3", name: "Ben" };
const KEY = "a".repeat(32);
const was = process.env.TZ;
beforeAll(() => { process.env.TZ = "UTC"; });
afterAll(() => { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; });
// Wednesday 7 February 2024, nine in the morning, UTC.
const now = Date.UTC(2024, 1, 7, 9), at = (iso: string) => Date.parse(iso), HOUR = 3_600_000;
const v = (o: Partial<OpenValue> = {}): OpenValue => ({ day: "2024-02-13", from: 840, to: 960, each: 30, zone: "Asia/Kolkata", name: "Asha", ...o });
const entry = (value: unknown, by = asha.id, key = KEY): OpenEntry => ({ id: `${key}~${by}`, by, seq: 5, value });
const offer = (value = v()) => need(readOffers([entry(value)], { me: ben, names: new Map() })[0]);
const event = (start: number, end: number, o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Planning", kind: "meeting", start, end, host: ben, attendees: [asha], ...o });
const occurrences = (events: Stored[]): Occurrence[] => expandEvents(events, { start: now, end: now + 60 * 24 * HOUR });
const stored = (id: string, value: ScheduleEvent, own = false): Stored => ({ id, value, private: own, readOnly: false });
const none: Around = { events: [], shared: [], away: [] };
const starts = (s: Span[]) => s.map((x) => new Date(x.start).toISOString().slice(5, 16));

it("cuts the owner's hours into times on the owner's clock", () => {
  expect(starts(timesOf(v(), now))).toEqual(["02-13T08:30", "02-13T09:00", "02-13T09:30", "02-13T10:00"]);
  // 45 minutes fit twice in two hours, and what is left over is no time.
  expect(timesOf(v({ each: 45 }), now)).toHaveLength(2);
  expect(starts(timesOf(v({ from: 1380, to: 1440, each: 60 }), now))).toEqual(["02-13T17:30"]);
});

it("repeats on the owner's weekday and clock when clocks change there", () => {
  // New York goes forward on 10 March 2024: 2 PM is 19:00 UTC before it and 18:00 after.
  const ny = v({ day: "2024-02-27", zone: "America/New_York", weekly: true, each: 60 });
  expect(starts(stretches(ny, now)).slice(0, 4)).toEqual(["02-27T19:00", "03-05T19:00", "03-12T18:00", "03-19T18:00"]);
  // Late evening there is the next day for a reader in Kolkata or UTC, and it stays Tuesday for them.
  expect(starts(stretches(v({ day: "2024-02-06", from: 1200, to: 1320, zone: "America/New_York", weekly: true }), now))[0]).toBe("02-14T01:00");
});

it("a weekly one that began long ago still offers the weeks ahead, and only those", () => {
  const all = stretches(v({ day: "2020-01-07", weekly: true }), now);
  expect(starts(all)[0]).toBe("02-13T08:30");
  expect(all).toHaveLength(8);
});

it("a time that clocks skip moves on, and one they show twice is the first", () => {
  const day = Date.UTC(2024, 2, 10) / 86_400_000, back = Date.UTC(2024, 10, 3) / 86_400_000;
  expect(new Date(instantIn("America/New_York", day, 150)).toISOString()).toBe("2024-03-10T07:30:00.000Z");
  expect(new Date(instantIn("America/New_York", back, 90)).toISOString()).toBe("2024-11-03T05:30:00.000Z");
});

it("offers no time that has begun, that an event of the owner's covers, that they are busy or away, or that they left out", () => {
  const day = at("2024-02-13T08:30Z"), half = HOUR / 2;
  expect(timesOf(v(), day)).toHaveLength(3);
  const taken = occurrences([stored("x", event(day + 10 * 60_000, day + half))]);
  expect(starts(openTimes(offer(), { ...none, events: taken }, now))).toEqual(["02-13T09:00", "02-13T09:30", "02-13T10:00"]);
  // Somebody else's event takes nothing.
  expect(openTimes(offer(), { ...none, events: occurrences([stored("x", event(day, day + half, { attendees: [] }))]) }, now)).toHaveLength(4);
  expect(openTimes(offer(), { ...none, shared: [{ person: asha, spans: [{ start: day, end: day + HOUR }], to: day + 9 * HOUR, at: now }] }, now)).toHaveLength(2);
  const away = (d: string) => [{ id: "k~u2", seq: 1, pending: false, mine: false, person: asha, from: d, to: d, words: "", cover: null, coverLeft: null, value: { from: d, to: d, name: "Asha" } }];
  expect(openTimes(offer(), { ...none, away: away("2024-02-13") }, now)).toEqual([]);
  expect(openTimes(offer(), { ...none, away: away("2024-02-14") }, now)).toHaveLength(4);
  expect(openTimes(offer(v({ out: { "device-a": [day], "device-b": [day + half] } })), none, now)).toHaveLength(2);
});

it("a time opens again when its event is moved or deleted, and the next event gets an id of its own", () => {
  const o = offer(), s = need(timesOf(o.value, now)[0]);
  const id = need(claimId(o, s.start, () => false));
  expect(id).toBe(claimId(o, s.start, () => false));
  const made = eventFor(o, s, ben, "  The new form  ");
  expect(made).toEqual({ title: "Ben and Asha", kind: "meeting", ...s, host: ben, attendees: [asha], notes: "The new form" });
  const there = occurrences([stored(id, made)]);
  expect(openTimes(o, { ...none, events: there }, now)).toHaveLength(3);
  expect(takenOf(o, there, now)).toHaveLength(1);
  const moved = occurrences([stored(id, { ...made, start: s.start + 24 * HOUR, end: s.end + 24 * HOUR })]);
  expect(openTimes(o, { ...none, events: moved }, now)).toHaveLength(4);
  expect(claimId(o, s.start, (x) => x === id)).toBe(`${id}-1`);
  expect(claimId(o, s.start, () => true)).toBeNull();
});

it("long words and names still make an event the schedule takes", () => {
  const long = offer(v({ words: "w".repeat(60), name: "n".repeat(80) }));
  expect(eventFor(long, need(timesOf(long.value, now)[0]), { id: "u9", name: "m".repeat(300) }, "").title.length).toBeLessThanOrEqual(120);
});

it("says which times an Only me event covers and nothing about it", () => {
  const day = at("2024-02-13T08:30Z"), own = [stored("p", event(day + HOUR, day + HOUR + 60_000 * 20, { title: "Dentist" }), true)];
  const out = timesOut(v(), own, now);
  expect(out).toEqual([day + HOUR]);
  const next = need(withOut(v(), "device-a", out, now));
  expect(next).toEqual({ ...v(), out: { "device-a": [day + HOUR] } });
  expect(withOut(next, "device-a", out, now)).toBeNull();
  // Another computer that knows of nothing leaves what this one said, and this one takes its own back.
  expect(withOut(next, "device-b", [], now)).toBeNull();
  expect(withOut(next, "device-a", [], now)).toEqual(v());
});

it("reads only what its own person wrote, and nothing from somebody who has left", () => {
  const read = (e: OpenEntry, left?: (id: string) => boolean) => readOffers([e], { me: ben, names: new Map([[asha.id, "Asha K"]]), ...(left ? { left } : {}) });
  expect(read(entry(v()))[0]?.person.name).toBe("Asha K");
  expect(read({ ...entry(v()), by: "u9" })).toEqual([]);
  expect(read(entry(v({ zone: "Mars/Base" })))).toEqual([]);
  expect(read(entry(v({ team: true })), () => true)).toEqual([]);
  for (const bad of [null, {}, v({ day: "2024-02-31" }), v({ each: 7 }), v({ to: 850 }), v({ to: 1500 }), v({ from: 0, to: 1000 }), v({ words: "w".repeat(61) }), v({ out: { d: ["x"] } as never })]) expect(openProblem(bad)).not.toBeNull();
});

it("lets go of one whose only day is over, and keeps a weekly one", () => {
  const later = at("2024-02-15T12:00Z");
  expect(staleOffers([entry(v()), entry(v({ weekly: true }), asha.id, "b".repeat(32)), entry(v(), ben.id)], asha.id, later)).toEqual([`${KEY}~u2`]);
  expect(staleOffers([entry(v())], asha.id, at("2024-02-13T12:00Z"))).toEqual([]);
});

it("checks the form in plain words", () => {
  const d = (o: Partial<OpenDraft> = {}): OpenDraft => ({ words: "", day: "2024-02-13", from: "14:00", to: "16:00", each: "30", weekly: false, ...o });
  const check = (o: Partial<OpenDraft>, mine = [] as ReturnType<typeof readOffers>) => draftProblems(d(o), { now, zone: "UTC", mine, hour12: true });
  expect(check({})).toEqual({});
  expect(check({ to: "00:00", from: "22:00" })).toEqual({});
  expect(check({ to: "13:00" }).to).toBe("The end is before the start.");
  expect(check({ to: "14:20" }).to).toBe("Leave room for one time of 30 min.");
  expect(check({ from: "02:00" }).to).toBe("Choose at most 8 hours.");
  expect(check({ day: "2024-02-06" }).day).toBe("Choose today or a later day.");
  expect(check({ day: "2024-02-07", from: "07:00", to: "08:00" }).from).toBe("That time has passed. Choose a later one.");
  expect(check({ day: "2024-06-01" }).day).toBe("Choose a day in the next 8 weeks.");
  const weekly = offer(openValue(d({ weekly: true }), { zone: "UTC", name: "Asha", team: false }));
  expect(check({ day: "2024-02-20", from: "15:00", to: "17:00" }, [weekly]).from).toBe("You already offer times then: Every Tuesday, 2 – 4 PM.");
});

it("says a day in one line and a stretch on the reader's clock", () => {
  const o = offer(), times = timesOf(o.value, now), day = Date.UTC(2024, 1, 13);
  expect(whenSaid(v({ weekly: true }), now, true)).toBe("Every Tuesday, 8:30 – 10:30 AM");
  expect(daySaid([{ offer: o, times }], day)).toEqual({ text: "Asha: 4 open", count: 4 });
  expect(daySaid([{ offer: o, times }], day + 24 * HOUR)).toBeNull();
  expect(byDay(times).map((d) => [d.day, d.times.length])).toEqual([["2024-02-13", 4]]);
});

it("fills the form with an offer as it is, on its own clock, and saved as it is it offers the same", () => {
  const was = v({ words: "Design questions", each: 45, to: 1440 });
  expect(draftOf(was, now)).toEqual({ words: "Design questions", day: "2024-02-13", from: "14:00", to: "00:00", each: "45", weekly: false });
  expect(sameOffer(openValue(draftOf(was, now), { zone: was.zone, name: "Asha", team: true }), { ...was, out: { d: [1] } })).toBe(true);
  // One that has repeated since 2020 is changed from its next day on.
  expect(draftOf(v({ day: "2020-01-07", weekly: true }), now).day).toBe("2024-02-13");
  expect(sameOffer(was, { ...was, from: 900 })).toBe(false);
  expect([sameOffer(null, null), sameOffer(was, null)]).toEqual([true, false]);
});

it("the day is judged on the clock of the hours", () => {
  // Nine in the evening in London is the next day in Kolkata: yesterday's date there is over, though it is today here.
  const late = Date.UTC(2024, 1, 7, 21), d = (day: string): OpenDraft => ({ words: "", day, from: "14:00", to: "16:00", each: "30", weekly: false });
  expect(draftProblems(d("2024-02-07"), { now: late, zone: "Asia/Kolkata", mine: [], hour12: true })).toEqual({ day: "Choose today or a later day." });
  expect(draftProblems(d("2024-02-08"), { now: late, zone: "Asia/Kolkata", mine: [], hour12: true })).toEqual({});
});

it("what a computer left out stays left out when the times are cut in another way", () => {
  const nine = at("2024-02-13T09:00Z"), was = v({ out: { laptop: [nine], phone: [at("2024-02-13T10:00Z")] } });
  expect(carryOut(was, v({ each: 60 }), now).out).toEqual({ laptop: [at("2024-02-13T08:30Z")], phone: [at("2024-02-13T09:30Z")] });
  expect(carryOut(was, v({ each: 15 }), now).out?.laptop).toEqual([nine, nine + HOUR / 4]);
  // On another day nothing of it applies.
  expect(carryOut(was, v({ day: "2024-02-14" }), now).out).toBeUndefined();
});

it("says which taken times the new hours leave outside, and only those the old ones held", () => {
  const day = at("2024-02-13T08:30Z"), half = HOUR / 2;
  const taken = occurrences([stored("one", event(day, day + half)), stored("two", event(day + half, day + 2 * half)), stored("three", event(day + 3 * half, day + 4 * half)), stored("moved", event(day + 9 * HOUR, day + 10 * HOUR))]);
  const out = (next: OpenValue) => leftOutside(v(), next, taken, now).map((e) => e.eventId);
  expect(out(v({ from: 870 }))).toEqual(["one"]);
  // Another length moves none of them.
  expect(out(v({ each: 60 }))).toEqual([]);
  expect(out(v({ day: "2024-02-14" }))).toEqual(["one", "two", "three"]);
  const said = (next: OpenValue) => outsideSaid(leftOutside(v(), next, taken, now), asha, false).replaceAll("\u202f", " ");
  expect(said(v({ from: 870 }))).toBe("One time that was taken is outside these hours: Tue, Feb 13, 08:30 with Ben. It stays on the schedule as it is.");
  expect(said(v({ day: "2024-02-14" }))).toBe("3 times that were taken are outside these hours: Tue, Feb 13, 08:30 with Ben; Tue, Feb 13, 09:00 with Ben; and 1 more. They stay on the schedule as they are.");
  expect(said(v())).toBe("");
});

it("a new form starts from the working hours somebody set, else from two hours tomorrow", () => {
  // Wednesday 7 February 2024: Thursday is a day off, Friday is worked from ten to seven.
  const wed = new Date(2024, 1, 7, 9).getTime(), ten = { from: 600, to: 1140 };
  const work = { days: [null, ten, ten, ten, null, ten, null], lunch: { from: 750, to: 810 } };
  const of = (h?: Parameters<typeof blankDraft>[1]) => { const d = blankDraft(wed, h); return [d.day, d.from, d.to]; };
  expect(of()).toEqual(["2024-02-08", "14:00", "16:00"]);
  expect(of(null)).toEqual(of());
  expect(of(work)).toEqual(["2024-02-09", "13:30", "19:00"]);
  // One offer holds eight hours at the most, and midnight is the end of a day.
  expect(of({ ...work, lunch: null })).toEqual(["2024-02-09", "10:00", "18:00"]);
  expect(of({ days: work.days.map((d) => d && { from: 1080, to: 1440 }), lunch: null })).toEqual(["2024-02-09", "18:00", "00:00"]);
  for (const h of [undefined, work]) expect(draftProblems(blankDraft(wed, h), { now: wed, zone: new Intl.DateTimeFormat().resolvedOptions().timeZone, mine: [], hour12: true })).toEqual({});
});
