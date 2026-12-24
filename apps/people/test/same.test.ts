import { describe, expect, it } from "vitest";
import { cleanDraft, emptyDraft } from "../src/core/clean";
import { differs, mergeOf, pairKey, planImport, samePairs } from "../src/core/same";
import type { Contact, Detail, Draft } from "../src/types";

type More = Omit<Partial<Contact>, "emails" | "phones" | "links" | "addresses"> & { emails?: (string | Detail)[]; phones?: (string | Detail)[]; links?: string[]; addresses?: string[] };
const rows = (list: (string | Detail)[] = []): Detail[] => list.map((d) => (typeof d === "string" ? { value: d } : d));
const draft = (name: string, { emails, phones, links, addresses, ...more }: More = {}): Draft => ({ ...emptyDraft(name), ...more, emails: rows(emails), phones: rows(phones), links: rows(links), addresses: rows(addresses) });
let n = 0;
const person = (name: string, more: More = {}): Contact => ({ ...draft(name, more), id: more.id ?? `c_${n++}`, createdAt: 1, updatedAt: 2 });

describe("samePairs", () => {
  const reasons = (people: Contact[], notSame: string[] = []) => samePairs(people, notSame).map((p) => [p.a, p.b, p.reason, p.value]);
  it("gives one pair with the strongest reason", () => {
    expect(reasons([
      person("Asha Rao", { id: "a", emails: ["Asha@example.com"], phones: ["98765 43210"] }),
      person("Rao, Asha", { id: "b", emails: ["asha@example.com"], phones: ["+91 98765 43210"] }),
      person("Tom Okafor", { id: "c", phones: ["212-555-0100"] }), person("Tom", { id: "d", phones: ["+1 212 555 0100"] }),
      person("Zoë Adams", { id: "e" }), person("zoe adams", { id: "f" }),
    ])).toEqual([["a", "b", "email", "Asha@example.com"], ["c", "d", "phone", "212-555-0100"], ["e", "f", "name", "Zoë Adams"]]);
  });
  it("does not go by one word, a desk number or an extension", () => {
    expect(reasons([person("Mum"), person("Mum"), person("Asha", { phones: ["4021"] }), person("Tom", { phones: ["4021"] }), person("Bea", { phones: ["212 555 0100 x1"] }), person("Cal", { phones: ["212 555 0100 x2"] })])).toEqual([]);
  });
  it("does not go by a number or an inbox that three cards share", () => {
    const all = ["Asha Rao", "Tom Okafor", "Bea Lund"].map((name) => person(name, { phones: ["022 5550 1234"], emails: ["office@example.com"] }));
    expect(reasons(all)).toEqual([]);
    expect(reasons(all.slice(0, 2))).toHaveLength(1);
  });
  it("knows a company from someone who works there", () => {
    expect(reasons([person("Northwind", { phones: ["022 5550 1234"] }), person("Asha Rao", { company: "Northwind", phones: ["022 5550 1234"] })])).toEqual([]);
  });
  it("tells the same digits in two countries apart", () => {
    expect(reasons([person("Asha", { phones: ["+91 20 7946 0958"] }), person("Tom", { phones: ["+44 20 7946 0958"] })])).toEqual([]);
  });
  it("leaves out pairs that are two people, whichever way round", () => {
    const two = [person("Asha Rao", { id: "z" }), person("Asha Rao", { id: "a" })];
    expect(pairKey("z", "a")).toBe("a|z");
    expect(reasons(two, ["a|z"])).toEqual([]);
    expect(reasons(two)).toHaveLength(1);
  });
  it("does not make millions of pairs out of an odd file", () => {
    const many = Array.from({ length: 3000 }, () => person("Asha Rao"));
    expect(samePairs(many, [])).toHaveLength(2999);
    expect(samePairs(many.slice(0, 3), [])).toHaveLength(3);
  });
});

describe("mergeOf", () => {
  const keep = person("Asha Rao", {
    emails: [{ value: "asha@example.com", label: "home" }], phones: ["98765 43210"], links: ["https://www.example.com/Asha/"], addresses: ["12 MG Road, Pune"], company: "Contoso", tags: ["Friend"],
    birthday: { month: 5, day: 4 }, about: "Likes tea.", dates: [{ month: 6, day: 12, label: "Wedding day" }], keepUp: { by: "2027-01-04", everyDays: 30, lastTalked: "2026-11-01" }, from: { kind: "typed" },
  });
  const drop = person("Asha R. Rao", {
    emails: [{ value: "Asha@Example.com", label: "work" }, "asha@example.org"], phones: [{ value: "+91 98765 43210", label: "mobile" }, "022 5550 1234"], links: ["example.com/Asha"], addresses: ["12, MG Road, Pune"], company: "Northwind", role: "Designer", nickname: "Ash",
    tags: ["friend", "book club"], birthday: { month: 5, day: 4, year: 1990 }, about: "Two kids.", dates: [{ month: 6, day: 12, year: 2015, label: "wedding day" }], keepUp: { by: "2027-02-01", lastTalked: "2026-12-01" }, starred: true,
  });
  it("joins lists without repeats and keeps every label", () => {
    const m = mergeOf(keep, drop);
    expect(m.emails).toEqual([{ value: "asha@example.com", label: "home, work" }, { value: "asha@example.org" }]);
    expect(m.phones).toEqual([{ value: "+91 98765 43210", label: "mobile" }, { value: "022 5550 1234" }]);
    expect(m.links).toEqual([{ value: "https://www.example.com/Asha/" }]);
    expect(m.addresses).toEqual([{ value: "12 MG Road, Pune" }]);
    expect(m.tags).toEqual(["Friend", "book club"]);
    expect(m.dates).toEqual([{ month: 6, day: 12, year: 2015, label: "Wedding day" }]);
    expect(m.starred).toBe(true);
  });
  it("keeps the first card's single values, fills its gaps, and writes down what was not taken", () => {
    const m = mergeOf(keep, drop);
    expect(m).toMatchObject({ name: "Asha Rao", nickname: "Ash", company: "Contoso", role: "Designer", birthday: { month: 5, day: 4, year: 1990 }, keepUp: { by: "2027-01-04", everyDays: 30, lastTalked: "2026-12-01" } });
    expect(m.about).toBe("Likes tea.\n\nTwo kids.\n\nEarlier name: Asha R. Rao\nEarlier company: Northwind\nEarlier reminder: talk again by 1 February 2027");
  });
  it("lists what the two disagree on, and takes the person's choice", () => {
    expect(differs(keep, drop)).toEqual([
      { field: "name", keep: "Asha Rao", drop: "Asha R. Rao" }, { field: "company", keep: "Contoso", drop: "Northwind" },
      { field: "keepUp", keep: "talk again by 4 January 2027, every 30 days", drop: "talk again by 1 February 2027" },
    ]);
    const m = mergeOf(keep, drop, { company: "drop", keepUp: "drop" });
    expect(m.company).toBe("Northwind");
    expect(m.keepUp).toEqual({ by: "2027-02-01", lastTalked: "2026-12-01" });
    expect(m.about).toContain("Earlier company: Contoso");
    expect(m.about).not.toContain("Earlier company: Northwind");
  });
  it("writes down a birthday that differs", () => {
    const m = mergeOf(person("Asha", { birthday: { month: 5, day: 4 } }), person("Asha", { birthday: { month: 4, day: 5, year: 1990 } }));
    expect(m.about).toBe("Earlier birthday: 5 April 1990");
  });
  it("answers a draft that can be saved, and changes neither card", () => {
    const before = JSON.stringify([keep, drop]);
    const m = mergeOf(keep, drop);
    expect(cleanDraft(m)).toEqual(m);
    expect(Object.keys(m)).not.toContain("id");
    expect(Object.keys(m)).not.toContain("updatedAt");
    expect(JSON.stringify([keep, drop])).toBe(before);
  });
  it("says nothing twice when two cards are the same", () => {
    expect(differs(keep, keep)).toEqual([]);
    const { id: _i, createdAt: _c, updatedAt: _u, ...same } = keep;
    expect(mergeOf(keep, keep)).toEqual(same);
  });
  it("prefers a name to an email that stands in for one", () => {
    const m = mergeOf(person("asha@example.com", { emails: ["asha@example.com"] }), person("Asha Rao", { emails: ["asha@example.com"] }));
    expect(m.name).toBe("Asha Rao");
    expect(m.about).toBeUndefined();
  });
});

describe("planImport", () => {
  const here = person("Asha Rao", { id: "a", emails: ["asha@example.com"], phones: ["98765 43210"], company: "Contoso" });
  const counted = (drafts: Draft[], people: Contact[]) => { const p = planImport(drafts, people); expect(p.add.length + p.fill.length + p.same + p.joined).toBe(drafts.length); return p; };

  it("adds who is not here, and counts who is and has nothing new", () => {
    const p = counted([draft("Tom Okafor"), draft("Asha", { emails: ["ASHA@example.com"] }), draft("Asha Rao", { phones: ["098765 43210"] })], [here]);
    expect(p.add.map((d) => d.name)).toEqual(["Tom Okafor"]);
    expect([p.same, p.fill, p.joined]).toEqual([2, [], 0]);
  });
  it("fills in what is new and says it in words", () => {
    const p = counted([draft("Asha Rao", { emails: ["asha@example.com", "a@example.org", "b@example.org"], phones: ["022 5550 1234", "+91 98765 43210"], birthday: { month: 5, day: 4 }, about: "Likes tea.", tags: ["friend"] })], [here]);
    expect(p.fill).toHaveLength(1);
    expect(p.fill[0]).toMatchObject({ id: "a", name: "Asha Rao", gains: ["2 emails", "a phone number", "a country code", "a birthday", "a tag", "a note"] });
    expect(p.fill[0].next).toMatchObject({ id: "a", createdAt: 1, updatedAt: 2, company: "Contoso", about: "Likes tea." });
    expect(here.emails).toHaveLength(1);
  });
  it("keeps the words that are here, and writes down what the file says instead", () => {
    const p = counted([draft("Asha Rao", { emails: ["asha@example.com"], company: "Northwind" })], [here]);
    expect(p.fill[0].gains).toEqual(["another company"]);
    expect(p.fill[0].next).toMatchObject({ company: "Contoso", about: "Another company: Northwind" });
    // The same file a second time has nothing new.
    expect(counted([draft("Asha Rao", { emails: ["asha@example.com"], company: "Northwind" })], [p.fill[0].next])).toMatchObject({ same: 1, fill: [], add: [] });
  });
  it("gives a person one fill, however many cards of the file are theirs", () => {
    const p = counted([draft("Asha", { emails: ["asha@example.com"], nickname: "Ash" }), draft("Asha Rao", { phones: ["98765 43210"], role: "Designer" })], [here]);
    expect(p.fill).toHaveLength(1);
    expect(p.fill[0].gains).toEqual(["a nickname", "a role"]);
    expect(p.joined).toBe(1);
  });
  it("goes by a full name when nothing is against it", () => {
    expect(counted([draft("Rao, Asha", { emails: ["asha@example.org"] })], [here]).fill[0].gains).toEqual(["an email"]);
    expect(counted([draft("Asha Rao", { emails: ["other@example.org"], phones: ["88888 12345"] })], [here]).add).toHaveLength(1);
    expect(counted([draft("Asha Rao", { birthday: { month: 1, day: 1 } })], [person("Asha Rao", { birthday: { month: 2, day: 2 } })]).add).toHaveLength(1);
    expect(counted([draft("Asha", { role: "Designer" })], [person("Asha")]).add).toHaveLength(1);
  });
  it("does not fill one of a couple with the other, but knows a nickname", () => {
    const home = person("Asha Rao", { phones: ["022 5550 1234"] });
    expect(counted([draft("Ravi Rao", { phones: ["022 5550 1234"] })], [home]).add).toHaveLength(1);
    const mum = person("Mum", { phones: ["022 5550 1234"] });
    expect(counted([draft("Sunita Rao", { phones: ["022 5550 1234"], role: "Teacher" })], [mum]).fill[0].gains).toEqual(["a role", "another name"]);
  });
  it("adds a card that fits several people, and fills none of them", () => {
    const p = counted([draft("Asha", { emails: ["asha@example.com"], phones: ["212 555 0100"] })], [here, person("Asha Work", { phones: ["212 555 0100"] })]);
    expect([p.add.length, p.fill.length]).toEqual([1, 0]);
  });
  it("does not go by a switchboard number", () => {
    const staff = ["Reception", "Sales", "Stores"].map((name) => draft(name, { phones: ["022 5550 1234"] }));
    expect(counted(staff, [person("Northwind", { phones: ["022 5550 1234"] })]).add).toHaveLength(3);
  });
  it("joins a person who is in the file twice, and not two people of one name", () => {
    const p = counted([
      draft("Tom Okafor", { emails: ["tom@example.com"] }), draft("Okafor, Tom", { phones: ["212 555 0100"] }), draft("tom@example.com", { emails: ["tom@example.com"], role: "Designer" }),
      draft("John Smith", { emails: ["a@example.com"], phones: ["212 555 0101"] }), draft("John Smith", { emails: ["b@example.com"], phones: ["212 555 0102"] }),
      draft("Asha Rao", { phones: ["022 5550 1234"] }), draft("Ravi Rao", { phones: ["022 5550 1234"] }),
    ], []);
    expect(p.joined).toBe(2);
    expect(p.add.map((d) => d.name)).toEqual(["Tom Okafor", "John Smith", "John Smith", "Asha Rao", "Ravi Rao"]);
    expect(p.add[0]).toMatchObject({ role: "Designer", emails: [{ value: "tom@example.com" }], phones: [{ value: "212 555 0100" }] });
  });
  it("adds a card of its own rather than go over a limit", () => {
    const fullOne = person("Asha Rao", { emails: Array.from({ length: 20 }, (_, i) => `a${i}@example.com`) });
    const p = counted([draft("Asha Rao", { emails: ["new@example.com"] })], [fullOne]);
    expect([p.add.length, p.fill.length]).toEqual([1, 0]);
  });
});
