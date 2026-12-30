// Someone joined, as rules: who is news and for how long, who is told, which tasks are offered, and what a hello may say.
import { describe, expect, it } from "vitest";
import { HELLO_KEPT_MS, JOINED_MS, OFFERED, WORDS_MAX, doneWord, freeTasks, helloId, helloSaid, helloValue, isTold, lookAt, mayTake, names, newcomers, noNews, parseCrews, parseHello, pressWord, putCrew, tasksOf, type Hello } from "./firstDay";
import { clockOf, offsetIn, wrapDay } from "./aboutPeople";
import { helloEvent, helloTimes } from "./firstDayTimes";

const NOW = new Date(2027, 0, 5, 9, 5).getTime(), HOUR = 36e5;
const m = (userId: string, name = userId, role = "member") => ({ userId, name, role });
const hello = (o: Partial<Hello> = {}): Hello => ({ id: "x", seq: 1, to: "ben", by: { id: "asha", name: "Asha" }, at: NOW, words: "", task: null, event: null, ...o });

describe("who is new", () => {
  it("is nobody on the first look, and whoever comes after it", () => {
    const first = lookAt(undefined, ["asha", "me"], NOW);
    expect(first).toEqual({ ids: ["asha", "me"], since: {} });
    const next = lookAt(first, ["asha", "me", "ben"], NOW + 1);
    expect(next.since).toEqual({ ben: NOW + 1 });
    expect(lookAt(next, ["asha", "me", "ben"], NOW + HOUR).since).toEqual({ ben: NOW + 1 });
    expect(lookAt(next, ["asha", "me", "ben"], NOW + 1 + JOINED_MS).since).toEqual({});
    expect(noNews(next, ["ben"])).toEqual({ ids: ["asha", "me", "ben"], since: {} });
  });
  it("is somebody who left and came back, and not somebody who left", () => {
    const with_ = lookAt({ ids: ["asha"], since: {} }, ["asha", "ben"], NOW), gone = lookAt(with_, ["asha"], NOW + 1);
    expect(gone).toEqual({ ids: ["asha"], since: {} });
    expect(lookAt(gone, ["asha", "ben"], NOW + 2).since).toEqual({ ben: NOW + 2 });
  });
  it("is not this person, nor somebody a teammate has helped", () => {
    const crew = { ids: [], since: { me: 1, ben: 2, cara: 3 } }, all = [m("me"), m("ben", "Ben"), m("cara", "Cara"), m("asha")];
    expect(newcomers(crew, all, "me", []).map((x) => x.name)).toEqual(["Cara", "Ben"]);
    expect(newcomers(crew, all, "me", [hello()]).map((x) => x.name)).toEqual(["Cara"]);
  });
  it("is told to everyone in a small place, and in a large one to those who look after it", () => {
    const many = [...Array.from({ length: 20 }, (_, i) => m(`u${i}`)), m("boss", "Boss", "manager")], place = { lead: "u1", createdBy: "u2" };
    expect(isTold(many.slice(0, 5), "u4", place)).toBe(true);
    expect(["u1", "u2", "boss", "u4"].map((id) => isTold(many, id, place))).toEqual([true, true, true, false]);
  });
  it("names them", () => {
    const n = (...l: string[]) => names(l.map((name) => ({ name })));
    expect([n("Ben"), n("Ben", "Cara"), n("Ben", "Cara", "Dev"), n("Ben", "Cara", "Dev", "Eli")]).toEqual(["Ben", "Ben and Cara", "Ben, Cara and Dev", "Ben, Cara and 2 others"]);
  });
  it("keeps what it wrote, and nothing it cannot read", () => {
    expect(parseCrews({ a: { ids: ["x", 4], since: { x: 1, y: "no" } }, b: 3, c: { ids: "no" } })).toEqual({ a: { ids: ["x"], since: { x: 1 } } });
    expect(parseCrews(null)).toEqual({});
    let book = {};
    for (let i = 0; i < 70; i++) book = putCrew(book, `p${i}`, { ids: [], since: {} });
    expect([Object.keys(book).length, "p69" in book, "p0" in book]).toEqual([60, true, false]);
  });
});

describe("a first task", () => {
  const t = (id: string, due: string | null, assignee: string | null = null, column = "todo") => ({ id, title: id, column, due, assignee });
  it("is an open one nobody has, the one due first on top", () => {
    const b = { done: "done", tasks: [t("late", null), t("soon", "2027-01-06"), t("his", "2027-01-01", "user:ben"), t("old", "2027-01-01", null, "done"), ...Array.from({ length: OFFERED }, (_, i) => t(`n${i}`, `2027-02-0${i + 1}`))] };
    const f = freeTasks(b);
    expect([f.shown[0].id, f.shown.length, f.more]).toEqual(["soon", OFFERED, 2]);
    expect(tasksOf(b, "ben").map((x) => x.id)).toEqual(["his"]);
  });
  it("is of no use to a viewer", () => expect([mayTake({ role: "viewer" }), mayTake({ role: "member" })]).toEqual([false, true]));
});

describe("a hello", () => {
  const entry = (value: unknown, by = "asha", id = helloId("ben", "asha")) => ({ id, value, seq: 3, by, at: NOW });
  it("comes back as it was left", () => {
    const v = helloValue({ to: "ben", byName: "Asha", at: NOW, words: "Hi Ben", task: { id: "t1", title: "Write" }, event: "e1" });
    expect(parseHello(entry(v))).toEqual({ id: "hello-ben~asha", seq: 3, to: "ben", by: { id: "asha", name: "Asha" }, at: NOW, words: "Hi Ben", task: { id: "t1", title: "Write" }, event: "e1" });
  });
  it("is nobody's word when it names another writer, or is not a hello", () => {
    const v = helloValue({ to: "ben", byName: "Asha", at: NOW, words: "", task: null, event: null });
    for (const e of [entry(v, "eve"), entry(v, "asha", "place"), entry({ ...v, v: 2 }), entry({ ...v, to: 4 }), entry(null), entry(v, "")]) expect(parseHello(e)).toBeNull();
    expect(parseHello(entry(helloValue({ to: "ben", byName: "Ben", at: 1, words: "", task: null, event: null }), "ben", helloId("ben", "ben")))).toBeNull();
  });
  it("is one line of plain words, cut to its length", () => {
    const h = parseHello(entry({ v: 1, to: "ben", byName: 7, words: `a\n\u202eb  ${"c".repeat(400)}`, task: { id: "t" }, event: 9 }));
    expect([h?.by.name, h?.words.startsWith("a b c"), h?.words.length, h?.task, h?.event]).toEqual(["A teammate", true, WORDS_MAX, null, null]);
    expect(HELLO_KEPT_MS).toBeGreaterThan(JOINED_MS);
  });
  it("is said in words, for what was done", () => {
    expect(helloSaid(hello({ task: { id: "t", title: "Write" }, event: "e" }), "Ben", "me")).toBe("Asha gave Ben “Write” and set a hello");
    expect(helloSaid(hello({ words: "Hi" }), "Ben", "asha")).toBe("You left Ben a few words");
    expect([[1, 1, 1], [1, 0, 0], [0, 1, 1], [0, 0, 1], [0, 0, 0]].map(([a, b, c]) => pressWord({ task: !!a, time: !!b, words: !!c }))).toEqual(["Give the task and set the hello", "Give the task", "Set the hello", "Leave the words", "Save"]);
    expect(doneWord({ task: false, time: false }, "Ben")).toBe("Your words are on Ben’s Home");
  });
});

describe("a time for it", () => {
  const me = { id: "asha", name: "Asha" }, them = { id: "ben", name: "Ben" };
  const at = (h: number) => new Date(2027, 0, 5, h).getTime();
  const event = (start: number, end: number, who = them) => ({ title: "Busy", kind: "meeting", start, end, host: who, attendees: [] });
  it("keeps off the date of a teammate's day off, wherever they wrote it", () => {
    const start = Date.UTC(2027, 0, 6) - 14 * HOUR, off = { id: "off", value: { title: "Off", kind: "meeting", start, end: start + 24 * HOUR, zone: "Pacific/Kiritimati", host: { id: "ben", name: "Ben" }, attendees: [] } };
    const { slots } = helloTimes({ events: [off], busy: [], me: { id: "asha", name: "Asha" }, them: { id: "ben", name: "Ben" }, now: NOW });
    expect([...new Set(slots.map((s) => new Date(s.start).getDate()))].slice(0, 2)).toEqual([5, 7]);
  });

  it("is one when neither is busy, and it says what it goes by", () => {
    const free = helloTimes({ events: [], busy: [], me, them, now: NOW });
    expect(free.slots.length).toBeGreaterThan(2);
    expect(free.slots.every((s) => s.start > NOW && s.end - s.start === HOUR / 2)).toBe(true);
    expect(free.goes).toMatch(/^Goes by the events on this schedule.*No event here names Ben, so nothing is known about their time\./);
    const taken = { id: "e", value: event(at(9), at(18)) }, broken = { id: "f", value: { title: 3 } };
    const busy = helloTimes({ events: [taken, broken], busy: [], me, them, now: NOW });
    expect(busy.slots.length).toBeGreaterThan(0);
    expect(busy.slots.every((s) => s.start >= at(18) || s.end <= at(9))).toBe(true);
    expect(free.goes).not.toContain("could not be loaded");
    expect(helloTimes({ events: [], busy: [], missing: true, me, them, now: NOW }).goes).toContain("The busy times people share could not be loaded.");
    const shared = helloTimes({ events: [], busy: [{ id: "computer1~ben", value: { to: at(9) + 20 * 24 * HOUR, spans: [[at(9), at(18)]] }, by: "ben", at: NOW }], me, them, now: NOW });
    expect(shared.slots.some((s) => s.start < at(18) && s.end > at(9))).toBe(false);
  });
  it("stays within the usual hours of both, and says what time that is for the other", () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone, mine = { from: 540, to: 1020, zone }, minuteOf = (t: number) => new Date(t).getHours() * 60 + new Date(t).getMinutes();
    const both = helloTimes({ events: [], busy: [], me: { ...me, hours: mine }, them: { ...them, hours: { from: 900, to: 1200, zone } }, now: NOW });
    expect(both.slots.length).toBeGreaterThan(1);
    expect(both.slots.every((s) => minuteOf(s.start) >= 900 && minuteOf(s.end) <= 1020 && !s.theirs)).toBe(true);
    expect(both.goes).toMatch(/^In your usual hours and Ben’s\. /);
    const far = offsetIn(zone, NOW) === 330 ? { zone: "Asia/Tokyo", off: 540 } : { zone: "Asia/Kolkata", off: 330 }, here = offsetIn(zone, NOW) ?? 0, begin = wrapDay(12 * 60 - here + far.off);
    const away = helloTimes({ events: [], busy: [], me: { ...me, hours: mine }, them: { ...them, hours: { from: begin, to: wrapDay(begin + 120), zone: far.zone } }, now: NOW, minutes: 60 });
    expect(away.slots[0]).toMatchObject({ theirs: `${clockOf(begin)} for Ben` });
    expect(away.slots.every((s) => minuteOf(s.start) >= 720 && minuteOf(s.end) <= 840 && s.end - s.start === HOUR)).toBe(true);
  });
  it("says so when the two hardly meet", () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone, mine = { from: 540, to: 1020, zone };
    const early = helloTimes({ events: [], busy: [], me: { ...me, hours: mine }, them: { ...them, hours: { from: 1080, to: 1260, zone } }, now: NOW });
    expect([early.slots.length > 0, early.goes]).toEqual([true, expect.stringMatching(/^In Ben’s usual hours, but early or late for you\./)]);
    const never = helloTimes({ events: [], busy: [], me: { ...me, hours: mine }, them: { ...them, hours: { from: 60, to: 240, zone } }, now: NOW });
    expect([never.slots.length > 0, never.goes]).toEqual([true, expect.stringMatching(/^Outside Ben’s usual hours/)]);
  });
  it("makes an event as Schedule keeps one", async () => {
    const { eventProblem } = await import("../../../../apps/schedule/src/model");
    const e = helloEvent({ me, them: { id: "ben", name: "B".repeat(300) }, slot: { start: NOW, end: NOW + HOUR / 2 }, words: "Hi", live: true });
    expect(eventProblem(e)).toBeNull();
    expect(helloEvent({ me, them, slot: { start: NOW, end: NOW + HOUR / 2 }, words: "", live: false })).toEqual({ title: "Hello: Ben and Asha", kind: "meeting", start: NOW, end: NOW + HOUR / 2, host: me, attendees: [them] });
  });
});
