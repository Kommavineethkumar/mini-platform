// What people say of themselves: whose entry counts, what a teammate's entry may say, until when, and the words.
import { describe, expect, it } from "vitest";
import {
  FAR_MS, READY, STATUS_MAX, cleanStatus, dayAfter, dayOf, dayStart, endOn, inAnHour, isOver, monday, othersWords, parseStatus, statusEntryId, statusSays, statusValue, statusWords, tomorrow, untilWords, whoSees,
} from "./teamStatusLogic";

const HOUR = 3_600_000;
/** Thursday 24 December 2026, 14:00 here. */
const now = new Date(2026, 11, 24, 14).getTime();
const at = (day: string) => dayStart(day) as number;
const entry = (value: unknown, by = "u_leo", id = statusEntryId(by)) => ({ id, value, by, seq: 3 });
const read = (over: Record<string, unknown> = {}, ...rest: string[]) => parseStatus(entry({ v: 1, text: "Out today", at: 5, ...over }, ...rest), now);

describe("whose it is", () => {
  it("counts only when the one who wrote it is the one it is about", () => {
    expect(read()).toEqual({ id: "status:u_leo", who: "u_leo", text: "Out today", at: 5, seq: 3 });
    expect(read({}, "u_priya", statusEntryId("u_leo"))).toBeNull();
    // Whoever the value says it is about does not matter.
    expect(read({ who: "u_leo", by: "u_leo" }, "u_priya", statusEntryId("u_leo"))).toBeNull();
    expect(read({}, "", statusEntryId(""))).toBeNull();
    expect(read({}, "u_leo", "u_leo")).toBeNull();
  });
});

describe("what it may say", () => {
  it("is one line, without hidden characters, and short", () => {
    expect(read({ text: "  In a\nmeeting\u202e  " })?.text).toBe("In a meeting");
    expect([...(read({ text: "\u{1f600}".repeat(500) })?.text ?? "")]).toHaveLength(STATUS_MAX);
    expect(cleanStatus("\u200b \n")).toBe("");
    for (const text of ["", "\u200b", 7, null, undefined, {}]) expect(read({ text })).toBeNull();
    for (const value of [null, "Out", [], { text: "Out" }, { v: 2, text: "Out" }]) expect(parseStatus(entry(value), now)).toBeNull();
  });
  it("has an end that is a time, not too far away, or none", () => {
    expect(read({ until: now + HOUR })?.until).toBe(now + HOUR);
    for (const until of ["soon", Number.NaN, -1, null, {}, 1e300]) expect(read({ until })).toBeNull();
    const far = read({ until: now + 9 * FAR_MS, day: "2099-01-01" });
    expect([far?.until, far?.day]).toEqual([now + FAR_MS, undefined]);
  });
  it("keeps the day an end is written with only when it is the end's own", () => {
    expect(read({ until: at("2026-12-28"), day: "2026-12-28" })?.day).toBe("2026-12-28");
    // Written half the world away: the same day began at another moment.
    expect(read({ until: at("2026-12-28") + 11 * HOUR, day: "2026-12-28" })?.day).toBe("2026-12-28");
    for (const day of ["2026-12-31", "2026-02-31", "Monday", 28, "2026-12-28T00:00"]) expect(read({ until: at("2026-12-28"), day })?.day).toBeUndefined();
    expect(read({ day: "2026-12-28" })).not.toHaveProperty("day");
  });
  it("comes back from the wire as it was written", () => {
    const said = { text: "Back on Monday", at: now, ...monday(now) };
    expect(parseStatus(entry(statusValue(said)), now)).toEqual({ ...said, id: "status:u_leo", who: "u_leo", seq: 3 });
    expect(statusValue({ text: "Here", at: 1 })).toEqual({ v: 1, text: "Here", at: 1 });
  });
  it("says which agent said it for them, as one short name", () => {
    expect(read({ via: " Claude\nCode\u202e " })?.via).toBe("Claude Code");
    for (const via of ["", 7, null]) expect(read({ via })).not.toHaveProperty("via");
    const s = read({ via: "Claude", until: now + HOUR });
    expect(s && statusSays("Leo", s, now)).toMatch(/^Leo says: Out today, until .*, via Claude$/);
    expect(statusWords({ text: "Out today", via: "Claude" }, now)).toBe("Out today, via Claude");
  });
  it("is over at its end and not before; without an end it stays", () => {
    expect([isOver({ until: now }, now), isOver({ until: now + 1 }, now), isOver({}, now)]).toEqual([true, false, false]);
  });
});

describe("ends", () => {
  it("are an hour from now, the beginning of tomorrow, and the next Monday that is not today", () => {
    expect(inAnHour(now)).toEqual({ until: now + HOUR });
    expect(tomorrow(now)).toEqual({ until: at("2026-12-25"), day: "2026-12-25" });
    expect(monday(now).day).toBe("2026-12-28");
    expect(monday(at("2026-12-27")).day).toBe("2026-12-28");
    expect(monday(at("2026-12-28") + HOUR).day).toBe("2027-01-04");
  });
  it("are a day after today, within a year", () => {
    expect(endOn("2027-01-04", now)).toEqual({ until: at("2027-01-04"), day: "2027-01-04" });
    for (const day of ["2026-12-24", "2020-01-01", "2029-01-01", "", "4 January"]) expect(endOn(day, now)).toBeNull();
  });
  it("count days, whatever the length of one", () => {
    expect(dayAfter(new Date(2026, 1, 28, 23, 59).getTime(), 1)).toBe("2026-03-01");
    expect(dayOf(at("2026-03-29"))).toBe("2026-03-29");
  });
  it("come with every ready one, and each is short enough", () => {
    for (const r of READY) {
      expect(cleanStatus(r.text)).toBe(r.text);
      expect(isOver(r.end(now), now)).toBe(false);
    }
  });
});

describe("the words", () => {
  const words = (text: string, end: object) => statusWords({ text, ...end }, now);
  const hour = (ms: number) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(ms);
  const long = (ms: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, o).format(ms);
  it("say until when: the hour today, then the day", () => {
    expect(words("In a meeting", inAnHour(now))).toBe(`In a meeting, until ${hour(now + HOUR)}`);
    expect(words("At a customer", tomorrow(now))).toBe("At a customer, until tomorrow");
    expect(words("On holiday", { until: at("2026-12-28"), day: "2026-12-28" })).toBe(`On holiday, until ${long(at("2026-12-28"), { weekday: "long" })}`);
    expect(words("On holiday", { until: at("2027-01-18"), day: "2027-01-18" })).toBe(`On holiday, until ${long(at("2027-01-18"), { day: "numeric", month: "long", year: "numeric" })}`);
    expect(words("Working from home", {})).toBe("Working from home");
  });
  it("do not say a day twice", () => {
    expect(words("Out today", tomorrow(now))).toBe("Out today");
    expect(words("Back tomorrow", tomorrow(now))).toBe("Back tomorrow");
    expect(words(`Back on ${long(at("2026-12-28"), { weekday: "long" })}`, monday(now))).not.toContain("until");
  });
  it("say the hour when the day has begun here and not yet where the person is", () => {
    expect(untilWords({ text: "Out", until: now + 3 * HOUR, day: "2026-12-24" }, now)).toBe(`until ${hour(now + 3 * HOUR)}`);
  });
  it("mark a teammate's words as theirs", () => {
    expect(statusSays("Leo", { text: "Out today" }, now)).toBe("Leo says: Out today");
  });
  it("name who hears it", () => {
    expect([[], ["Research"], ["Research", "Sales"]].map((o) => othersWords(o, "Acme"))).toEqual(["", "Research", "2 other workspaces of Acme"]);
    expect(whoSees("Design", [], "Acme")).toBe("Everyone in Design sees this, also while you are away.");
    expect(whoSees("Design", ["Research"], "Acme")).toBe("Everyone in Design and Research sees this, also while you are away.");
    expect(whoSees("Design", ["Research", "Sales"], "Acme")).toBe("Everyone in Design and 2 other workspaces of Acme sees this, also while you are away.");
  });
});
