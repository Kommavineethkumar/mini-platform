// The dates of a web page: what each becomes here, and what is left out or left for the person to check.
import { describe, expect, it } from "vitest";
import { dayOrder, pageDraft, pageNotes, pageRows, pageSaid, readFromPage } from "../src/fromPage";
import type { ScheduleEvent, Stored } from "../src/model";
import type { Origins } from "../src/origin";
import { eventProblem } from "../src/model";
import { rowEvent } from "../src/sentMany";

const URL = "https://acme.example/launch", me = { id: "u1", name: "Rico" };
type Data = Record<string, unknown>;
type Line = string | [text: string, under: string];
const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
};
const now = () => new Date(2026, 11, 24, 9, 5).getTime();
const page = (data: Data) => { const p = readFromPage({ intent: "pick.dates", from: "dev.mini.browser", data: { title: "Spring launch | Acme", url: URL, back: { view: "main", params: { url: URL } }, ...data } }); if (!p) throw new Error("not read"); return p; };
const look = (data: Data, stored: Stored[] = [], origins: Origins = []) => pageRows(page(data), { now: now(), weekStart: 1, hour12: false, stored, origins });
const lines = (lang: string, ...l: Line[]) => look({ lang, lines: l.map((x) => (typeof x === "string" ? { text: x } : { text: x[0], under: x[1] })) });
const brief = (m: ReturnType<typeof look>) => m.rows.map((r) => [r.title, r.date, r.last, r.start]);
const event = (o: Data) => look({ events: [{ title: "Concert", ...o }] }).rows[0];

describe("the page's own event data", () => {
  it("a time with an offset is the same moment here, and the page's own hour is said beside it", () => inZone("Asia/Kolkata", () => {
    const r = event({ start: "2027-03-12T19:00+01:00", end: "2027-03-12T22:00+01:00", place: "Town Hall, Porto" });
    expect(r).toMatchObject({ date: "2027-03-12", start: "23:30", length: 180, said: "Town Hall, Porto. 19:00 on the page (UTC+01:00).", notes: "Town Hall, Porto", include: true });
    expect(event({ start: "2027-03-12T19:00-08:00" })).toMatchObject({ date: "2027-03-13", start: "08:30", said: expect.stringMatching(/, 2027, 19:00 on the page \(UTC-08:00\)\.$/) });
  }));

  it("a named zone follows its own summer time", () => inZone("UTC", () => {
    expect(event({ start: "2027-01-12T19:00", zone: "Europe/Lisbon" })).toMatchObject({ start: "19:00" });
    expect(event({ start: "2027-07-12T19:00", zone: "Europe/Lisbon" })).toMatchObject({ start: "18:00", said: "19:00 on the page (Lisbon)." });
    expect(event({ start: "2027-07-12T19:00", zone: "Moon/Base" })).toMatchObject({ start: "19:00", floating: true });
  }));

  it("a time with no zone stays as the page writes it", () => {
    for (const zone of ["Asia/Kolkata", "America/New_York"]) inZone(zone, () => expect(event({ start: "2027-03-12T19:00" })).toMatchObject({ date: "2027-03-12", start: "19:00", floating: true }));
    expect(pageSaid(look({ events: [{ title: "A", start: "2027-03-12T19:00" }, { title: "B", start: "2027-03-13T19:00" }] }))).toContain("names no time zone");
    expect(pageSaid(look({ events: [{ title: "A", start: "2027-03-12T19:00Z" }, { title: "B", start: "2027-03-13T19:00" }] }))).not.toContain("names no time zone");
  });

  it("a day alone is a whole day in every zone, and days together are one event", () => {
    for (const zone of ["Asia/Kolkata", "America/New_York", "Pacific/Auckland"]) inZone(zone, () => {
      expect(brief(look({ events: [{ title: "Deadline", start: "2027-03-12" }, { title: "Fair", start: "2027-01-05", end: "2027-01-09" }] }))).toEqual([["Fair", "2027-01-05", "2027-01-09", ""], ["Deadline", "2027-03-12", "", ""]]);
    });
  });

  it("from one day's hour to another day's is the days it is on", () => inZone("UTC", () => {
    expect(event({ start: "2027-06-05T09:00", end: "2027-06-07T17:00", place: "Lisbon" })).toMatchObject({ date: "2027-06-05", last: "2027-06-07", start: "", said: "Lisbon. Starts at 09:00.", notes: "Lisbon\nStarts at 09:00" });
    // A night that ends the next morning is still hours.
    expect(event({ start: "2027-06-05T22:00", end: "2027-06-06T03:00" })).toMatchObject({ date: "2027-06-05", last: "", start: "22:00", length: 300 });
  }));

  it("longer than an event may be: the first day, or the last once it is open", () => {
    expect(event({ start: "2027-02-01", end: "2027-05-01" })).toMatchObject({ title: "Concert", date: "2027-02-01", last: "", said: "Runs until Sat, May 1, 2027; this is its first day." });
    expect(event({ start: "2026-12-01", end: "2027-03-01" })).toMatchObject({ title: "Last day: Concert", date: "2027-03-01", said: "Open since Tue, Dec 1; this is its last day." });
  });

  it("what is over is left out and counted, and what is cancelled says so", () => {
    const m = look({ events: [{ title: "Old", start: "2026-11-01T10:00" }, { title: "Off", start: "2027-02-02T18:00", off: "cancelled" }, { title: "On", start: "2027-02-03" }] });
    expect(m).toMatchObject({ past: 1, rows: [{ title: "Off", check: "The page says it is cancelled." }, { title: "On" }] });
    expect(pageSaid(m)).toContain("1 is over and left out.");
  });

  it("a series begins at its next time and keeps how it comes back", () => inZone("UTC", () => {
    const r = event({ start: "2026-11-03T18:00", end: "2026-11-03T19:30", repeat: { unit: "week", every: 1, until: "2027-03-02" } });
    expect(r).toMatchObject({ date: "2026-12-29", start: "18:00", length: 90, repeat: "weekly", until: "2027-03-02" });
    const made = r && rowEvent(r, { host: me, from: undefined });
    expect(made).toMatchObject({ repeat: "weekly", until: "2027-03-02" });
    expect(eventProblem(made)).toBeNull();
    expect(event({ start: "2026-12-21", repeat: { unit: "day", every: 2, count: 5 } })).toMatchObject({ date: "2026-12-25", repeat: "daily", every: 2, count: 3 });
    expect(event({ start: "2026-08-31", repeat: { unit: "month", every: 1 } })).toMatchObject({ date: "2026-12-31", repeat: "monthly" });
    expect(look({ events: [{ title: "Done", start: "2026-01-05T10:00", repeat: { unit: "week", every: 1, until: "2026-06-01" } }] })).toMatchObject({ rows: [], past: 1 });
  }));
});

describe("the lines of a page", () => {
  it("takes its name from the line, the heading over it, or the page", () => {
    expect(brief(lines("en", ["12 March 2027, 19:00", "Spring concert"], ["11 January: Line and shape", "Course dates"], ["18 January: Light", "Course dates"], "5 February 2027"))).toEqual([
      ["Line and shape", "2027-01-11", "", ""], ["Light", "2027-01-18", "", ""], ["Spring launch", "2027-02-05", "", ""], ["Spring concert", "2027-03-12", "", "19:00"],
    ]);
  });
  it("a kind of day says what it is of", () => {
    expect(brief(lines("en", ["Submission deadline: Jan 28, 2027", "Important dates"], ["Notification: Mar 1, 2027", "Important dates"], ["Apr 1, 2027", "Registration closes"])).map((r) => r[0]))
      .toEqual(["Submission deadline: Spring launch", "Notification: Spring launch", "Registration closes: Spring launch"]);
  });
  it("reads ranges and several days in one line", () => {
    expect(brief(lines("en", ["March 12-14, 2027", "Open days"], ["Jan 5, 12 and 19 at 18:00", "Yoga"]))).toEqual([["Yoga", "2027-01-05", "", "18:00"], ["Yoga", "2027-01-12", "", "18:00"], ["Yoga", "2027-01-19", "", "18:00"], ["Open days", "2027-03-12", "2027-03-14", ""]]);
  });
  it("reads the month names of the page's language", () => {
    const of = (lang: string, text: string) => brief(lines(lang, [text, "X fest"]))[0]?.slice(1);
    expect(of("de", "Freitag, 12. März 2027, 19.30 Uhr")).toEqual(["2027-03-12", "", "19:30"]);
    expect(of("de-AT", "3. Februar 2027 um 19 Uhr")).toEqual(["2027-02-03", "", "19:00"]);
    expect(of("fr", "samedi 13 février 2027 à 20h30")).toEqual(["2027-02-13", "", "20:30"]);
    expect(of("es", "12 de marzo de 2027, 20:00 h")).toEqual(["2027-03-12", "", "20:00"]);
    expect(of("hi", "12 मार्च 2027, 19:00")).toEqual(["2027-03-12", "", "19:00"]);
    expect(of("ja", "2027年3月12日(金) 19:00")).toEqual(["2027-03-12", "", "19:00"]);
    expect(of("ru", "12 марта 2027, 19:00")).toEqual(["2027-03-12", "", "19:00"]);
  });

  it("day and month order: from the page's other dates, its language, or left to check", () => {
    expect(dayOrder(["03/04/2027", "25/12/2026"], "en")).toBe("dmy");
    expect(dayOrder(["03/04/2027", "12/25/2026"], "en-GB")).toBe("mdy");
    expect(dayOrder(["03/04/2027"], "en-US")).toBe("mdy");
    expect(dayOrder(["03/04/2027"], "pt-BR")).toBe("dmy");
    expect(dayOrder(["03/04/2027"], "en")).toBeNull();
    expect(lines("en-US", ["03/04/2027", "Fair"]).rows[0]).toMatchObject({ date: "2027-03-04" });
    expect(lines("fr", ["03/04/2027", "Fair"]).rows[0]).toMatchObject({ date: "2027-04-03" });
    expect(lines("en", ["03/04/2027", "Fair"]).rows[0]).toMatchObject({ date: "2027-04-03", check: "This could also be Thu, Mar 4, 2027, so check the page." });
    expect(lines("en", ["04.03.2027", "Fair"]).rows[0]?.check).toBeUndefined();
    expect(brief(lines("en", ["31/02/2027", "Fair"]))).toEqual([]);
  });

  it("next Friday counts from the day the page was written", () => {
    const text = [{ text: "Doors open next Friday at 10:00", under: "" }];
    expect(look({ lines: text, written: "2026-12-20" }).rows[0]).toMatchObject({ date: "2026-12-25", start: "10:00", check: "Counted from Sun, Dec 20, when the page was written." });
    expect(look({ lines: text, written: "2026-11-02" })).toMatchObject({ rows: [], past: 1 });
    expect(look({ lines: text }).rows[0]?.check).toBe("Counted from today, and the page may be older, so check the date.");
  });

  it("a time zone in words is worked out, and one that could be several is left to check", () => inZone("Asia/Kolkata", () => {
    expect(lines("en", ["March 12, 2027 at 7:00 PM ET", "Demo"]).rows[0]).toMatchObject({ date: "2027-03-13", start: "05:30", said: expect.stringMatching(/, 2027, 19:00 ET on the page\.$/) });
    expect(lines("en", ["Jan 28, 2027 23:59 AoE", "Papers"]).rows[0]).toMatchObject({ date: "2027-01-29", start: "17:29" });
    expect(lines("en", ["12 March 2027 18:00 (GMT+2)", "Demo"]).rows[0]).toMatchObject({ date: "2027-03-12", start: "21:30" });
    expect(lines("en", ["12 March 2027 18:00 CST", "Demo"]).rows[0]).toMatchObject({ start: "18:00", check: "The page names a time zone (CST), so check the hours." });
  }));

  it("leaves out what is no date to add: opening hours, posts, a year, what has just gone by", () => {
    expect(lines("en", "Open Monday to Friday 9:00 to 17:00", "Copyright 2026", "Posted 3 Dec", "Thu 3 Dec", "Updated 2026-12-01")).toMatchObject({ rows: [] });
    expect(brief(lines("en", ["3 Jan", "Talk"]))).toEqual([["Talk", "2027-01-03", "", ""]]);
  });

  it("a page's own way of setting out its dates", () => {
    const named = (title: string, lang: string, ...l: [string, string][]) => brief(look({ title, lang, lines: l.map(([text, under]) => ({ text, under })) }));
    // A conference: the kind of day over each date, and the place after the days it is on.
    expect(named("Important Dates - ICASSP 2027", "en-US", ["16-21 May 2027, Toronto, Canada", ""], ["27 Jan 2027", "Final Paper Submission"], ["24 Jul 2026", "Special Session Proposal Deadline"])).toEqual([["Final Paper Submission: ICASSP 2027", "2027-01-27", "", ""], ["ICASSP 2027", "2027-05-16", "2027-05-21", ""]]);
    // A table with a track in it, and a sentence.
    expect(named("ECSA 2027", "en", ["Wed 14 Apr 2027, Research, Review deadline", "Important Dates"], ["It will take place from September 27 to October 1, 2027 in Porto.", "About"])).toEqual([["Research, Review deadline: ECSA 2027", "2027-04-14", "", ""], ["ECSA 2027", "2027-09-27", "2027-10-01", ""]]);
    // A theatre: two evenings in one line, and what else is on, which needs a name of its own.
    expect(named("Tenille Townes | Capitol", "en", ["Saturday January 16 , 2027 07:00PM Sunday January 17 , 2027 02:00PM", "Tenille Townes"], ["Tuesday January 26 , 2027 07:00PM", "You might also like"], ["The Lips Tuesday February 2, 2027 Irving Plaza", "Related events"])).toEqual([["Tenille Townes", "2027-01-16", "", "19:00"], ["Tenille Townes", "2027-01-17", "", "14:00"], ["The Lips Irving Plaza", "2027-02-02", "", ""]]);
    // A museum in Berlin.
    expect(named("Schwerer Stoff?", "de", ["So 10.01.2027 | 12:00 Uhr bis 13:00 Uhr", "Schwerer Stoff?"], ["vom 12. bis 14. März 2027", "Tage der Musik"])).toEqual([["Schwerer Stoff?", "2027-01-10", "", "12:00"], ["Tage der Musik", "2027-03-12", "2027-03-14", ""]]);
    expect(named("Expo", "fr", ["du 12 au 14 mars 2027", "Salon"])).toEqual([["Salon", "2027-03-12", "2027-03-14", ""]]);
  });
  it("from a moment to one on the next day is its hours", () => {
    expect(lines("en", ["31 January 2027 22:00 – 1 February 2027 03:00", "Night"]).rows).toMatchObject([{ title: "Night", date: "2027-01-31", start: "22:00", length: 300 }]);
  });

  it("every Tuesday at 18:00 is a series", () => {
    expect(lines("en", ["Every Tuesday 18:00", "Choir"]).rows[0]).toMatchObject({ title: "Choir", date: "2026-12-29", start: "18:00", repeat: "weekly" });
  });
});

describe("both together", () => {
  const concert = { title: "Spring concert", start: "2027-03-12T19:00+01:00" };
  it("the page's words about a day its data names are not said twice", () => inZone("Asia/Kolkata", () => {
    const m = look({ events: [concert], lines: [{ text: "Friday 12 March 2027", under: "Spring concert" }, { text: "12 March 2027, 19:00", under: "Spring concert" }, { text: "12 March 2027, doors 18:00", under: "Spring concert" }] });
    expect(m.rows.map((r) => [r.title, r.start, r.said])).toEqual([["doors: Spring concert", "22:30", "18:00 on the page (UTC+01:00)."], ["Spring concert", "23:30", "19:00 on the page (UTC+01:00)."]]);
  }));
  it("an hour that only the words have goes to the day in the data", () => {
    expect(look({ events: [{ title: "Spring concert", start: "2027-03-12" }], lines: [{ text: "12 March 2027, 19:00 to 21:00", under: "Spring concert" }] }).rows).toMatchObject([{ title: "Spring concert", start: "19:00", length: 120 }]);
  });
});

describe("what is on the schedule already", () => {
  const stored = (id: string, o: Partial<ScheduleEvent>, own = true): Stored => ({ id, private: own, readOnly: false, value: { title: "Concert", kind: "meeting", start: 0, end: 1, host: me, attendees: [], ...o } });
  const from = { app: "dev.mini.browser", title: "Spring launch", url: URL };
  const at = (d: number, h: number) => new Date(2027, 2, d, h).getTime();
  it("is told by name and time, and by the page when it was renamed since", () => {
    const data = { events: [{ title: "Concert", start: "2027-03-12T19:00" }] };
    expect(look(data, [stored("a", { start: at(12, 19) })]).rows[0]).toMatchObject({ there: true, include: false });
    expect(look(data, [stored("a", { title: "Out with Ana", start: at(12, 19), from })]).rows[0]).toMatchObject({ there: true });
    // On a shared schedule only this device knows where it came from.
    expect(look(data, [stored("a", { title: "Out with Ana", start: at(12, 19) }, false)], [["a", from]]).rows[0]).toMatchObject({ there: true });
    expect(look(data, [stored("a", { title: "Out with Ana", start: at(12, 19) }, false)]).rows[0]).toMatchObject({ there: false });
  });
  it("says so when the page has moved it", () => {
    expect(look({ events: [{ title: "Concert", start: "2027-03-13T20:00" }] }, [stored("a", { start: at(12, 19), from })]).rows[0]).toMatchObject({ there: false, check: "On your schedule for Fri, Mar 12, 2027, 19:00. The page says this now." });
    const nights = [{ title: "Concert", start: "2027-03-13T20:00" }, { title: "Concert", start: "2027-03-14T20:00" }];
    expect(look({ events: nights }, [stored("a", { start: at(12, 19), from })]).rows.every((r) => !r.check)).toBe(true);
  });
});

describe("what arrives", () => {
  it("only takes the fields it knows, and never throws", () => {
    for (const x of [null, 1, {}, { intent: "share.text", data: {} }, { intent: "pick.dates" }, { intent: "pick.dates", data: [] }]) expect(readFromPage(x)).toBeNull();
    const p = page({ url: "javascript:alert(1)", events: [null, 1, { title: "x" }, { title: "x", start: "tomorrow" }, { title: "x", start: "2027-02-31" }, { title: "x", start: "2027-03-12T25:00" }, { title: "ok", start: "2027-03-12", end: 4, zone: 7, url: "javascript:1", off: "x", repeat: { unit: "constructor", every: -2 }, extra: 1 }], lines: [null, { text: 4 }, { text: "a\u202eb" }], written: "x", lang: "<b>" });
    expect(p).toMatchObject({ url: null, written: null, lang: "", events: [{ title: "ok", start: "2027-03-12", end: "", zone: "", url: null, off: null, repeat: "none", every: 1 }], lines: [{ text: "a b", under: "" }] });
    expect(Object.keys(p.events[0] ?? {})).not.toContain("extra");
  });
  it("is quick with a page made to be slow", () => {
    const t = performance.now();
    lines("en", ...Array.from({ length: 80 }, (_, i): Line => [`${"1 ".repeat(100)}${i} Jan ${", 1".repeat(20)}`, "x ".repeat(50)]));
    expect(performance.now() - t).toBeLessThan(3000);
  });
});

it("the one date of a page fills the New event form", () => {
  const p = page({ events: [{ title: "Concert", start: "2027-03-12T19:00", place: "Town Hall" }] }), [r] = look({ events: [{ title: "Concert", start: "2027-03-12T19:00", place: "Town Hall" }] }).rows;
  if (!r) throw new Error("no row");
  expect(pageDraft(r, p, { now: now(), visibility: "me" })).toMatchObject({ said: "Town Hall.", draft: { title: "Concert", date: "2027-03-12", start: "19:00", end: "20:00", lastDay: undefined, notes: `Town Hall\n${URL}`, visibility: "me", from: { app: "dev.mini.browser", url: URL, back: { view: "main", params: { url: URL } } } } });
  expect(pageDraft({ ...r, start: "", last: "2027-03-14" }, p, { now: now(), visibility: "me" }).draft).toMatchObject({ date: "2027-03-12", lastDay: "2027-03-14" });
  expect(pageNotes({ ...r, notes: "x".repeat(3000) }, URL).length).toBeLessThanOrEqual(2000);
});
