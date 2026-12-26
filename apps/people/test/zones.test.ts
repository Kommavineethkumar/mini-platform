// What time it is for someone: finding a zone by a place, the words, days on which clocks change, the hours that suit several
// places, and what a card and a contacts file keep of it.
import { describe, expect, it } from "vitest";
import { codeText, partsOf } from "../src/core/card";
import { cleanDraft } from "../src/core/clean";
import { sentFor } from "../src/core/keepintouch";
import { PLACES } from "../src/core/places";
import { differs, mergeOf, planImport } from "../src/core/same";
import { readVcard, writeVcard } from "../src/core/vcard";
import { apartWords, clockWords, findPlaces, placeInAddress, sharedHours, sharedWords, spanWords, thereWords, timesNow, timeThere, zoneName, zoneNamed, zoneOf, zonesFrom } from "../src/core/zones";
import type { Contact } from "../src/types";

const IST = "Asia/Kolkata", NY = "America/New_York", LA = "America/Los_Angeles", STO = "Europe/Stockholm";
const names = (text: string) => findPlaces(text).map((p) => p.name);
const said = (zone: string, here: string, at: string, hour12 = true) => { const t = timeThere(zone, here, Date.parse(at)); return t && thereWords(t, hour12); };
const contact = (o: Partial<Contact> = {}): Contact => ({ id: "c_0000000000000000", name: "Asha Rao", emails: [], phones: [], links: [], addresses: [], tags: [], dates: [], createdAt: 1, updatedAt: 1, ...o });

describe("finding a zone", () => {
  it.each([
    ["Stockholm", STO], ["stockholm, sweden", STO], ["Sweden", STO], ["Malmo", STO], ["Pune", IST], ["Mumbai", IST], ["bengaluru", IST], ["Calcutta", IST], ["India", IST], ["Asia/Calcutta", IST],
    ["New York", NY], ["Boston", NY], ["San Francisco", LA], ["Seattle", LA], ["san francisco usa", LA], ["United States", NY], ["UK", "Europe/London"], ["Scotl", "Europe/London"], ["sao paulo", "America/Sao_Paulo"], ["Turkey", "Europe/Istanbul"],
    ["Halifax", "America/Halifax"], ["Kiev", "Europe/Kyiv"],
  ])("%s", (text, zone) => expect(findPlaces(text)[0]?.zone).toBe(zone));

  it("says what a place is, and offers each clock of a country that has several", () => {
    expect(findPlaces("Pune")[0]).toEqual({ name: "Pune", sub: "India", zone: IST });
    expect(findPlaces("Boston")[0]).toEqual({ name: "Boston", sub: "United States, same time as New York", zone: NY });
    expect(names("United States").slice(0, 5)).toEqual(["New York", "Chicago", "Denver", "Phoenix", "Los Angeles"]);
    expect(names("new")).toContain("New York");
    expect(names("new")).toContain("New Delhi");
  });
  it("finds places the table does not have among the engine's own, and nothing for nonsense", () => {
    expect(findPlaces("Tirane")[0]?.zone).toBe("Europe/Tirane");
    for (const text of ["", "  ", ",", "zzz", "constructor", "__proto__", "x".repeat(5000)]) expect(findPlaces(text), text.slice(0, 20)).toEqual([]);
  });
  it("takes a name typed in full only when it is one zone", () => {
    expect([zoneNamed("pune"), zoneNamed("Sweden"), zoneNamed("New York")]).toEqual([IST, STO, NY]);
    expect([zoneNamed("Stock"), zoneNamed("United States"), zoneNamed("")]).toEqual([undefined, undefined, undefined]);
  });
  it("has only real zones in its table, each under the name it is kept by, and enough of them without the engine's list", () => {
    for (const [, zone] of PLACES) expect(zoneOf(zone)).toBe(zone);
    expect(zonesFrom([])).toHaveLength(PLACES.length);
    const all = zonesFrom(Intl.supportedValuesOf("timeZone"));
    expect(all.length).toBeGreaterThan(350);
    for (const zone of all) expect(zoneOf(zone)).toBe(zone);
    expect(all).not.toContain("Asia/Calcutta");
  });
  it("offers a city of the table that an address names, and no other", () => {
    const city = (address: string) => placeInAddress(address)?.name;
    expect(["1 Example Street, 111 22 Stockholm", "12 MG Road, Chennai 600001, India", "5 Sample Ave\nBoston MA 02110", "1 Example Rd, London SW1A 1AA, UK"].map(city)).toEqual(["Stockholm", "Chennai", "Boston", "London"]);
    expect(["12 Paris Street, Springfield", "4 King Street, London, Ontario, Canada", "Sweden", "", "2 Example Road, Hyderabad, Pakistan"].map(city)).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
  it("names a zone by its country when that has one clock", () => {
    expect([IST, STO, NY, "America/Sao_Paulo", "Etc/GMT+5", "Etc/GMT-3", "UTC"].map(zoneName)).toEqual(["India", "Sweden", "New York", "São Paulo", "UTC-5", "UTC+3", "UTC"]);
  });
});

describe("the words", () => {
  it("tells the time there, the difference with its half hours, and the day", () => {
    expect(said(IST, "Asia/Dubai", "2026-12-24T09:00:00Z")).toBe("2:30 PM there, 1 h 30 min ahead of you");
    expect(said(STO, IST, "2026-12-24T09:00:00Z")).toBe("10:00 AM there, 4 h 30 min behind you");
    expect(said("Asia/Kathmandu", IST, "2026-12-24T09:00:00Z")).toBe("2:45 PM there, 15 min ahead of you");
    expect(said(IST, NY, "2026-12-24T19:45:00Z")).toBe("1:15 AM tomorrow there, 10 h 30 min ahead of you. It is night there.");
    expect(said(LA, IST, "2026-12-24T20:00:00Z", false)).toBe("12:00 yesterday there, 13 h 30 min behind you");
    expect(said("Pacific/Kiritimati", "Pacific/Pago_Pago", "2026-12-24T10:30:00Z")).toBe("12:30 AM the day after tomorrow there, 25 h ahead of you. It is night there.");
    expect(said("Europe/Berlin", STO, "2026-12-24T09:00:00Z")).toBe("Same time as you");
  });
  it("writes both clocks", () => {
    expect([0, 45, 720, 1365].map((m) => clockWords(m, true))).toEqual(["12:00 AM", "12:45 AM", "12:00 PM", "10:45 PM"]);
    expect([0, 45, 720, 1365].map((m) => clockWords(m, false))).toEqual(["00:00", "00:45", "12:00", "22:45"]);
    expect([apartWords(-30), apartWords(60)]).toEqual(["30 min behind you", "1 h ahead of you"]);
  });
  it("calls it night from 22:00 to 7:00", () => {
    const night = (at: string) => timeThere("UTC", IST, Date.parse(`2026-12-24T${at}:00Z`))?.night;
    expect(["21:59", "22:00", "00:00", "06:59", "07:00"].map(night)).toEqual([false, true, true, true, false]);
  });
  it("follows daylight saving on the day it changes", () => {
    // New York goes forward on 8 March 2026 at 7:00 UTC, Stockholm on 29 March at 1:00 UTC: three weeks an hour nearer.
    expect(said(NY, STO, "2026-03-08T06:59:00Z")).toBe("1:59 AM there, 6 h behind you. It is night there.");
    expect(said(NY, STO, "2026-03-08T07:00:00Z")).toBe("3:00 AM there, 5 h behind you. It is night there.");
    expect(said(NY, STO, "2026-03-29T00:59:00Z")).toBe("8:59 PM yesterday there, 5 h behind you");
    expect(said(NY, STO, "2026-03-29T01:00:00Z")).toBe("9:00 PM yesterday there, 6 h behind you");
    // And back: Stockholm on 25 October, New York on 1 November.
    expect(said(NY, STO, "2026-10-25T00:59:00Z")).toBe("8:59 PM yesterday there, 6 h behind you");
    expect(said(NY, STO, "2026-10-25T01:00:00Z")).toBe("9:00 PM yesterday there, 5 h behind you");
    expect(said(NY, STO, "2026-11-01T06:00:00Z")).toBe("1:00 AM there, 6 h behind you. It is night there.");
  });
  it("says nothing of a zone that is not known", () => {
    expect(timeThere("Mars/Base", IST, 0)).toBeNull();
    expect(sharedHours(["Mars/Base"], IST, 0)).toBeNull();
  });
});

describe("a time that suits everyone", () => {
  const suits = (zones: string[], here: string, at: string, hour12 = true) => sharedWords(sharedHours(zones, here, Date.parse(at)), here, hour12);
  it("is what the working hours of every place have in common", () => {
    // 9:00 in Stockholm is 13:30 in India; 18:00 in India ends it.
    expect(suits([STO, IST], IST, "2026-12-24T03:00:00Z")).toBe("A time that suits everyone today: 1:30 to 6:00 PM your time.");
    expect(suits([STO, "Europe/London", IST], IST, "2026-12-24T03:00:00Z", false)).toBe("A time that suits everyone today: 14:30 to 18:00 your time.");
    expect(suits([NY, LA], NY, "2026-12-24T11:00:00Z")).toBe("A time that suits everyone today: 12:00 to 6:00 PM your time.");
    expect(spanWords(11 * 60 + 30, 14 * 60, true)).toBe("11:30 AM to 2:00 PM");
  });
  it("starts now once it has begun, and goes on to tomorrow when less than half an hour is left", () => {
    expect(suits([STO, IST], IST, "2026-12-24T10:00:00Z")).toBe("A time that suits everyone today: now to 6:00 PM your time.");
    expect(suits([STO, IST], IST, "2026-12-24T12:10:00Z")).toBe("A time that suits everyone tomorrow: 1:30 to 6:00 PM your time.");
  });
  it("says when there is none", () => {
    expect(suits([LA, IST, STO], IST, "2026-12-24T03:00:00Z")).toBe("There is no time today or tomorrow that is between 9 AM and 6 PM for everyone.");
    expect(suits([LA, IST, STO], IST, "2026-12-24T03:00:00Z", false)).toContain("between 9:00 and 18:00 for everyone");
  });
  it("counts the person's own hours, across the date line and on a day the clocks change", () => {
    // 10:00 on Thursday in Honolulu is 9:00 on Friday in Auckland.
    expect(suits(["Pacific/Auckland"], "Pacific/Honolulu", "2026-12-24T18:30:00Z")).toBe("A time that suits everyone today: 10:00 AM to 6:00 PM your time.");
    expect(suits([NY], STO, "2026-03-07T06:00:00Z", false)).toBe("A time that suits everyone today: 15:00 to 18:00 your time.");
    expect(suits([NY], STO, "2026-03-08T06:00:00Z", false)).toBe("A time that suits everyone today: 14:00 to 18:00 your time.");
    expect(suits([NY], STO, "2026-03-29T06:00:00Z", false)).toBe("A time that suits everyone today: 15:00 to 18:00 your time.");
  });
  it("puts people with one time together, the earliest first, and counts who has none", () => {
    const { groups, none } = timesNow([{ n: 1, zone: IST }, { n: 2, zone: STO }, { n: 3, zone: "Europe/Paris" }, { n: 4 }, { n: 5, zone: "Mars/Base" }], IST, Date.parse("2026-12-24T09:00:00Z"));
    expect(groups.map((g) => g.people.map((p) => p.n))).toEqual([[2, 3], [1]]);
    expect(none).toBe(2);
  });
});

describe("on a card", () => {
  it("keeps a real zone under its one name, and refuses any other in words", () => {
    expect(cleanDraft({ name: "Asha", zone: "Asia/Calcutta" }).zone).toBe(IST);
    expect(cleanDraft({ name: "Asha", zone: "europe/stockholm" }).zone).toBe(STO);
    for (const none of [undefined, null, "", " "]) expect(cleanDraft({ name: "Asha", zone: none })).not.toHaveProperty("zone");
    for (const zone of ["Mars/Base", "EST", "-05:00", "Stockholm", "../x/y"]) expect(() => cleanDraft({ name: "Asha", zone }), zone).toThrow("Mini does not know that time zone.");
    expect(() => cleanDraft({ name: "Asha", zone: 5 })).toThrow("The time zone is not text.");
  });
  it("comes along in a merge, and what is not taken is written down", () => {
    expect(mergeOf(contact(), contact({ zone: STO })).zone).toBe(STO);
    const both = [contact({ zone: IST }), contact({ zone: STO })] as const;
    expect(differs(...both)).toEqual([{ field: "zone", keep: "India", drop: "Sweden" }]);
    expect(mergeOf(...both)).toMatchObject({ zone: IST, about: "Earlier time zone: Sweden" });
    expect(mergeOf(...both, { zone: "drop" })).toMatchObject({ zone: STO, about: "Earlier time zone: India" });
  });
  it("fills a card that has none on an import, and says so", () => {
    const { id: _i, createdAt: _c, updatedAt: _u, ...draft } = contact({ zone: STO });
    const plan = planImport([draft], [contact()]);
    expect(plan.fill.map((f) => [f.next.zone, f.gains])).toEqual([[STO, ["a time zone"]]]);
    expect(planImport([draft], [contact({ zone: STO })])).toMatchObject({ fill: [], same: 1 });
  });
  it("goes into a contacts file and back", () => {
    const text = writeVcard([contact({ zone: STO })]);
    expect(text).toContain("\r\nTZ;VALUE=text:Europe/Stockholm\r\n");
    expect(readVcard(text, "a.vcf")).toMatchObject({ left: {}, drafts: [{ name: "Asha Rao", zone: STO }] });
  });
  it("reads a zone by name, and counts an offset, which does not say when it holds", () => {
    const read = (line: string) => { const r = readVcard(["BEGIN:VCARD", "FN:Asha Rao", line, "END:VCARD"].join("\n"), "a.vcf"); return [r.drafts[0]?.zone, r.left]; };
    expect(read("TZ:Europe/Stockholm")).toEqual([STO, {}]);
    expect(read("item1.TZ;TYPE=home:Asia/Calcutta")).toEqual([IST, {}]);
    expect(read("TZ:Etc/GMT+5")).toEqual(["Etc/GMT+5", {}]);
    expect(read("TZ:")).toEqual([undefined, {}]);
    for (const line of ["TZ:-05:00", "TZ:-0500", "TZ;VALUE=utc-offset:+0530", "TZ:EST", "TZ;VALUE=text:-05:00\\; EST\\; Raleigh/North America"]) expect(read(line), line).toEqual([undefined, { "unclear time zone": 1 }]);
  });
  it("is never in a code, and never goes to Keep in touch", () => {
    const c = contact({ zone: STO, company: "Northlight" });
    const all = partsOf(c).map((p) => p.key);
    expect(all).toEqual(["work"]);
    expect(codeText(c, new Set([...all, "zone", "zone:Europe/Stockholm"]))).not.toMatch(/TZ|Stockholm/);
    expect(JSON.stringify(sentFor(c, "2026-12-24"))).toBe('{"name":"Asha Rao"}');
  });
});
