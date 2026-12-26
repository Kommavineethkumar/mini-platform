// "Add dates from this page": what the Browser makes of the page script's answer before it hands it over.
import { describe, expect, it } from "vitest";
import { DATE_LIMITS, hasDates, pageMoment, readPageDates } from "./pageDates";

const URL = "https://acme.example/launch";
const read = (o: Record<string, unknown>) => { const d = readPageDates({ url: URL, ld: [], items: [], links: [], lines: [], ...o }); if (!d) throw new Error("not read"); return d; };
const ld = (...things: unknown[]) => read({ ld: things.map((t) => (typeof t === "string" ? t : JSON.stringify(t))) }).events;
const concert = { "@context": "https://schema.org", "@type": "MusicEvent", name: "Spring concert", startDate: "2027-03-12T19:00+01:00", endDate: "2027-03-12T22:00+01:00", location: { "@type": "Place", name: "Town Hall", address: { "@type": "PostalAddress", streetAddress: "1 High St", addressLocality: "Porto" } } };

describe("schema.org data", () => {
  it("reads an event with its place, in a graph, a list or inside a page", () => {
    const want = [{ title: "Spring concert", start: "2027-03-12T19:00+01:00", end: "2027-03-12T22:00+01:00", place: "Town Hall, 1 High St, Porto" }];
    expect(ld(concert)).toEqual(want);
    expect(ld({ "@graph": [{ "@type": "WebPage", name: "x" }, concert] })).toEqual(want);
    expect(ld([concert, concert])).toEqual(want);
    expect(ld({ "@type": "WebPage", mainEntity: { "@type": "ItemList", itemListElement: [{ "@type": "ListItem", item: concert }] } })).toEqual(want);
  });

  it("midnight to midnight, or to the last minute, is whole days; the last one is in it", () => {
    const e = (startDate: string, endDate?: string) => ld({ "@type": "Event", name: "Fair", startDate, endDate })[0];
    expect(e("2027-06-05", "2027-06-07")).toMatchObject({ start: "2027-06-05", end: "2027-06-07" });
    expect(e("2027-06-05T00:00:00+00:00", "2027-06-07T00:00:00+00:00")).toMatchObject({ start: "2027-06-05", end: "2027-06-07" });
    expect(e("2027-06-05T00:00", "2027-06-05T23:59:59")).toEqual({ title: "Fair", start: "2027-06-05" });
    expect(e("2027-06-05T10:00", "2027-06-05")).toEqual({ title: "Fair", start: "2027-06-05T10:00" });
  });

  it("says what is cancelled or put off, and where it is online", () => {
    expect(ld({ ...concert, eventStatus: "https://schema.org/EventCancelled" })[0]?.off).toBe("cancelled");
    expect(ld({ ...concert, eventStatus: ["EventPostponed"] })[0]?.off).toBe("postponed");
    expect(ld({ ...concert, eventStatus: "EventScheduled" })[0]?.off).toBeUndefined();
    expect(ld({ ...concert, location: { "@type": "VirtualLocation", url: "https://x.example" } })[0]?.place).toBe("Online");
    expect(ld({ ...concert, location: "Main hall" })[0]?.place).toBe("Main hall");
  });

  it("a class on two weekdays is two series, each from its first day", () => {
    const e = ld({ "@type": "CourseInstance", name: "Yoga", courseSchedule: { "@type": "Schedule", startDate: "2027-01-04", endDate: "2027-03-31", repeatFrequency: "P1W", byDay: ["https://schema.org/Tuesday", "Thursday"], startTime: "18:00:00", endTime: "19:30:00", scheduleTimezone: "Europe/Lisbon" } });
    const repeat = { unit: "week", every: 1, until: "2027-03-31" };
    expect(e).toEqual([
      { title: "Yoga", start: "2027-01-05T18:00", end: "2027-01-05T19:30", zone: "Europe/Lisbon", repeat },
      { title: "Yoga", start: "2027-01-07T18:00", end: "2027-01-07T19:30", zone: "Europe/Lisbon", repeat },
    ]);
    expect(ld({ "@type": "Event", name: "Night", eventSchedule: { startDate: "2027-01-04", repeatFrequency: "P2D", repeatCount: 5, startTime: "22:00", endTime: "01:00" } })).toEqual([{ title: "Night", start: "2027-01-04T22:00", end: "2027-01-05T01:00", repeat: { unit: "day", every: 2, count: 5 } }]);
  });

  it("the days a job, a product and a ticket name", () => {
    expect(ld({ "@type": "JobPosting", title: "Baker", validThrough: "2027-02-01T23:59:59Z" })).toEqual([{ title: "Apply by: Baker", start: "2027-02-01" }]);
    expect(ld({ "@type": "VideoGame", name: "Tides", releaseDate: "2027-05-20" })).toEqual([{ title: "Out: Tides", start: "2027-05-20" }]);
    expect(ld({ ...concert, offers: [{ validFrom: "2027-01-08T10:00+01:00" }, { validFrom: "2027-01-08T10:00+01:00" }] }).map((e) => e.title)).toEqual(["Spring concert", "Tickets on sale: Spring concert"]);
  });

  it("parts of an event count, with their own page when it is another one", () => {
    expect(ld({ "@type": "Festival", name: "Fest", startDate: "2027-06-05", url: `${URL}?utm=1`, subEvent: [{ "@type": "Event", name: "Opening", startDate: "2027-06-05T18:00", url: "https://acme.example/opening" }, { "@type": "Event", name: "Bad link", startDate: "2027-06-06", url: "javascript:alert(1)" }] }))
      .toEqual([{ title: "Fest", start: "2027-06-05" }, { title: "Opening", start: "2027-06-05T18:00", url: "https://acme.example/opening" }, { title: "Bad link", start: "2027-06-06" }]);
  });

  it("titles lose the page's own marks, and a date in words is read as words", () => {
    expect(ld({ "@type": "Event", name: "Rock &amp; <b>Roll</b> &#8211; live\u202e", startDate: "2027-01-02" })[0]?.title).toBe("Rock & Roll – live");
    expect(read({ ld: [JSON.stringify({ "@type": "Event", name: "Gig", startDate: "March 12, 2027 7:00 PM" })] })).toMatchObject({ events: [], lines: [{ text: "March 12, 2027 7:00 PM", under: "Gig" }] });
  });

  it("goes on past data that is broken, not an event, or far too deep", () => {
    const deep = `${'{"a":'.repeat(3000)}1${"}".repeat(3000)}`;
    expect(ld("{nope", deep, `{"@type":"Event","name":"A\nB","startDate":"2027-01-02"}`, { "@type": "Person", name: "x", startDate: "2027-01-01" }, { "@type": "Event", name: "", startDate: "2027-01-02" }).map((e) => e.title)).toEqual(["A B"]);
  });
});

describe("marks on the page and calendar links", () => {
  it("takes microdata, once when it says the same as the JSON", () => {
    const item = { name: "Spring concert", startDate: "2027-03-12T18:00Z", location: "Town Hall" };
    const d = read({ ld: [JSON.stringify(concert)], items: [item, { name: "Talk", startDate: "2027-04-01", url: "https://acme.example/talk" }] });
    expect(d.events.map((e) => [e.title, e.start])).toEqual([["Spring concert", "2027-03-12T19:00+01:00"], ["Talk", "2027-04-01"]]);
  });
  it("keeps the fuller of two tellings", () => {
    expect(read({ ld: [JSON.stringify({ "@type": "Event", name: "Gig", startDate: "2027-03-12", location: "Club" })], items: [{ name: "Gig", startDate: "2027-03-12T20:00+01:00" }] }).events).toEqual([{ title: "Gig", start: "2027-03-12T20:00+01:00", place: "Club" }]);
  });
  it("reads an add to calendar link, whose whole days end a day later", () => {
    const link = (q: string) => read({ links: [`https://calendar.google.com/calendar/render?action=TEMPLATE&${q}`] }).events;
    expect(link("text=Demo+day&dates=20270312T180000Z/20270312T200000Z&location=Online")).toEqual([{ title: "Demo day", start: "2027-03-12T18:00Z", end: "2027-03-12T20:00Z", place: "Online" }]);
    expect(link("text=Fair&dates=20270605/20270608")).toEqual([{ title: "Fair", start: "2027-06-05", end: "2027-06-07" }]);
    expect(link("text=Demo&dates=20270312T180000/20270312T200000&ctz=Europe/Lisbon")[0]).toMatchObject({ start: "2027-03-12T18:00", zone: "Europe/Lisbon" });
    expect(read({ links: ["https://outlook.live.com/calendar/0/deeplink/compose?subject=Demo&startdt=2027-03-12T18:00:00Z&enddt=2027-03-12T19:00:00Z", "https://evil.example/?google.com&text=x&dates=20270101", "nope"] }).events).toEqual([{ title: "Demo", start: "2027-03-12T18:00Z", end: "2027-03-12T19:00Z" }]);
  });
});

it("a moment is a real day and time, in one shape", () => {
  expect(["2027-03-12", "20270312T190000Z", "2027-03-12 7:05", "2027-03-12T19:00:00.000+0530", "2027-03-12T19:00-08"].map(pageMoment)).toEqual(["2027-03-12", "2027-03-12T19:00Z", "2027-03-12T07:05", "2027-03-12T19:00+05:30", "2027-03-12T19:00-08:00"]);
  expect(["2027-02-30", "2027-03-12T25:00", "tomorrow", "", null, 1, "0000-01-01", "20270312999"].map(pageMoment)).toEqual(Array(8).fill(null));
});

it("lines are checked, cut and said once; what is no answer is null", () => {
  const d = read({ lang: "pt_BR", written: "2026-12-20T10:00:00Z", late: true, lines: [{ text: "12 March 2027", under: "Fair" }, { text: "12 March 2027", under: "Fair" }, { text: "x 1 ".repeat(400), under: "y".repeat(900) }, null, { text: 5 }] });
  expect(d).toMatchObject({ lang: "pt-BR", written: "2026-12-20", cut: true });
  expect(d.lines).toHaveLength(3);
  expect(d.lines[1]?.text.length).toBeLessThanOrEqual(DATE_LIMITS.line);
  expect(d.lines[1]?.under?.length).toBeLessThanOrEqual(DATE_LIMITS.name);
  expect(read({ lang: "<b>" }).lang).toBeUndefined();
  expect(hasDates(read({}))).toBe(false);
  for (const x of [null, 1, [], {}, { url: 4 }, { url: URL, failed: true }]) expect(readPageDates(x)).toBeNull();
});
