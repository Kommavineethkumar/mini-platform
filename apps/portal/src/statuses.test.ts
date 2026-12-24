// What teammates say of themselves, as the Portal reads and words it: whose entry counts, the newest over several workspaces, its end,
// and who covers. The words are the shell's (ui/shell/src/state/teamStatusLogic.test.ts).
import { describe, expect, it } from "vitest";
import { dayStart } from "@mini/types/teamStatus";
import { STATUS_PLACES, coverOf, coverWords, newestStatuses, saysWords, statusLine, statusPlaces, statusesIn, statusesOf, untilWords, type Status } from "./statuses";

const HOUR = 3_600_000;
/** Thursday 24 December 2026, 10:00 here. */
const now = new Date(2026, 11, 24, 10).getTime();
const at = (day: string) => dayStart(day) as number;
const room = (...all: [id: string, value: unknown, by?: string][]) => ({ head: 1, entries: Object.fromEntries(all.map(([id, value, by = id], i) => [`status:${id}`, { value, seq: i + 1, by, at: 1 }])) });
const says = (text: string, o: object = {}) => ({ v: 1, text, at: now - HOUR, ...o });
const read = (place: string, ...all: Parameters<typeof room>) => statusesIn(room(...all), place, now);
const one = (o: object = {}, text = "Away", place = "ws1") => read(place, ["ben", says(text, o)])[0] as Status;
const long = (ms: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, o).format(ms);
const monday = { until: at("2026-12-28"), day: "2026-12-28" };

describe("whose status counts", () => {
  it("takes only what the person it is about wrote", () => {
    expect(read("ws1", ["ben", says("Out today")], ["cal", says("I quit"), "ben"]).map((s) => [s.who, s.text, s.place])).toEqual([["ben", "Out today", "ws1"]]);
  });
  it("drops what is not a status and cleans what a teammate's Mini wrote", () => {
    expect(read("ws1", ["a", null], ["b", "x"], ["c", { v: 2, text: "x" }], ["d", says("")], ["e", says("x", { until: "soon" })])).toEqual([]);
    for (const raw of [null, undefined, "no", [], { entries: [] }, { entries: { "status:ben": 4 } }]) expect(statusesIn(raw, "ws1", now)).toEqual([]);
    expect(one({}, `Out\u202E\n today ${"x".repeat(90)}`).text).toMatch(/^Out today x{50}$/);
  });
});

describe("over several workspaces", () => {
  it("asks those the reader is a member of, once each, the one in front first and no more than a status goes to", () => {
    const ws = (id: string, role: string | null = "member") => ({ id, role }) as { id: string; role: string };
    expect(statusPlaces([ws("acct/a"), ws("b", null), ws("a"), ws("c", "viewer")], "acct/c")).toEqual(["c", "a"]);
    const many = Array.from({ length: 20 }, (_, i) => ws(`w${i}`));
    expect(statusPlaces(many, "w19")).toHaveLength(STATUS_PLACES);
    expect(statusPlaces(many, "w19")[0]).toBe("w19");
    expect(statusPlaces(many, "gone")[0]).toBe("w0");
  });
  it("takes the one said last, whichever room was read first", () => {
    const old = one({ at: 1 }, "Old"), fresh = one({ at: 2 }, "New", "ws2");
    for (const all of [[old, fresh], [fresh, old]]) expect(newestStatuses(all).get("ben")?.text).toBe("New");
  });
  it("keeps who covers, which only the workspace of that work is told", () => {
    const bare = one(), full = one({ cover: { id: "sara", name: "S" } }, "Away", "ws2");
    for (const all of [[bare, full], [full, bare]]) expect(newestStatuses(all).get("ben")?.place).toBe("ws2");
  });
  it("shows none that is over, nor an older one that was left somewhere", () => {
    const all = newestStatuses([one({ at: 1 }, "Out this week"), one({ at: 2, until: now + HOUR }, "In a meeting", "ws2")]);
    expect(statusesOf(all, ["acct/ben", "cal"], now).get("ben")?.text).toBe("In a meeting");
    expect(statusesOf(all, ["ben"], now + HOUR).size).toBe(0);
    expect(statusesOf(undefined, ["ben"], now).size).toBe(0);
  });
});

describe("the words", () => {
  it("say until when: the hour today, then the day, and not a day the text names", () => {
    const weekday = long(at("2026-12-28"), { weekday: "long" });
    expect(untilWords({ text: "Away" }, now)).toBe("");
    expect(untilWords({ text: "Away", until: now + HOUR }, now)).toBe(`until ${long(now + HOUR, { hour: "numeric", minute: "2-digit" })}`);
    expect(untilWords({ text: "Away", until: at("2026-12-25"), day: "2026-12-25" }, now)).toBe("until tomorrow");
    expect(untilWords({ text: "Out today", until: at("2026-12-25"), day: "2026-12-25" }, now)).toBe("");
    expect(untilWords({ text: "Away", ...monday }, now)).toBe(`until ${weekday}`);
    expect(untilWords({ text: `Back on ${weekday}`, ...monday }, now)).toBe("");
    expect(untilWords({ text: "Away", until: at("2027-01-18"), day: "2027-01-18" }, now)).toBe(`until ${long(at("2027-01-18"), { day: "numeric", month: "long", year: "numeric" })}`);
    // That day has begun here and not where they are.
    expect(untilWords({ text: "Away", until: now + 3 * HOUR, day: "2026-12-24" }, now)).toBe(`until ${long(now + 3 * HOUR, { hour: "numeric", minute: "2-digit" })}`);
  });
  it("mark them as theirs, with the agent that said it", () => {
    expect(statusLine(one({ until: at("2026-12-25"), day: "2026-12-25", via: "Claude" }), now)).toBe("Away, until tomorrow, via Claude");
    expect(saysWords("Ben", one({}, "Back soon"), now)).toBe("Ben says: Back soon.");
    expect(saysWords("Ben", one({}, "Back soon!"), now)).toBe("Ben says: Back soon!");
    expect(saysWords("Asha", one(), now, true)).toBe("Your team sees: Away.");
    expect([coverWords(monday, "other"), coverWords({}, "other"), coverWords(monday, "covers"), coverWords(monday, "away")])
      .toEqual([" looks after their work until then.", " looks after their work.", " look after their work until then.", " looks after your work until then."]);
  });
});

describe("who covers", () => {
  const s = one({ ...monday, cover: { id: "sara", name: "The CEO" } });
  it("is named by the Portal's list, never by the entry, and not once they left", () => {
    expect(coverOf(s, "me", () => [{ userId: "acct/sara", name: "Sara" }])).toEqual({ id: "sara", name: "Sara" });
    expect(coverOf(s, "me", () => [{ userId: "sara", name: "Sara", status: "removed" }])).toBeNull();
    expect(coverOf(s, "me", () => [])).toBeNull();
    expect(coverOf(s, "me", () => undefined)).toBeNull();
    expect(coverOf(one(), "me", () => [{ userId: "sara", name: "Sara" }])).toBeNull();
  });
  it("is not named for another workspace, and may be the reader", () => {
    const people = () => [{ userId: "sara", name: "Sara" }];
    expect(coverOf(s, "me", people, "acct/ws1")?.name).toBe("Sara");
    expect(coverOf(s, "me", people, "ws2")).toBeNull();
    expect(coverOf(s, "sara", () => [])).toEqual({ id: "sara", name: "You" });
  });
});
