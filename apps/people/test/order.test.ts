// The orders of the list: which part of a name is the last one, which companies are one, and the days. Everyone here is made up.
import { describe, expect, it } from "vitest";
import { fits, type Lack, lacks, lacksOf } from "../src/core/lacks";
import { companiesOf, companyKey, groupPeople, lastPart, type Order } from "../src/core/order";
import type { Contact } from "../src/types";

let n = 0;
const card = (name: string, more: Partial<Contact> = {}): Contact => ({ id: `c${++n}`, name, emails: [], phones: [], links: [], addresses: [], tags: [], dates: [], createdAt: 0, updatedAt: 0, ...more });
const shape = (people: Contact[], order: Order, today = "2026-12-24") => groupPeople(people, order, { today }).map((g) => [g.label, ...g.people.map((c) => c.name)]);

describe("the last part of a name", () => {
  it("is the last word, without titles after it, brackets and signs", () => {
    for (const name of ["Asha Rao", "Asha Mira Rao", "S. Rao", "Asha Rao Jr.", "Asha Rao, PhD", "Asha Rao, Ph.D., MBA", "Asha Rao (school)", "Asha Rao 🎂", "Asha Rao 2", "Rao, Asha", " Asha  Rao "]) expect(lastPart(name), name).toBe("Rao");
    expect(lastPart("Zoe Smith-Park")).toBe("Smith-Park");
    expect(lastPart("Conor O’Neill")).toBe("O’Neill");
  });
  it("takes its small words along", () => {
    const of = { "Maria de la Cruz": "de la Cruz", "Anna van der Berg": "van der Berg", "Tom Van Dyke": "Van Dyke", "Marco De Niro": "De Niro", "Gerard 't Hooft": "t Hooft", "Omar bin Said": "bin Said", "José Ortega y Gasset": "Ortega y Gasset", "de la Cruz, Maria": "de la Cruz", "de la Cruz": "de la Cruz",
      "Van Morrow": "Morrow", "Ram Das Sharma": "Sharma", "MARIA DE LA CRUZ": "DE LA CRUZ", "سارة بن سالم": "بن سالم", "राम कुमार": "कुमार", "Жанна Белова": "Белова" };
    for (const [name, last] of Object.entries(of)) expect(lastPart(name), name).toBe(last);
  });
  it("is the whole name where there is no telling", () => {
    for (const name of ["Asha", "Mum", "Priya S", "Priya K.S.", "S.Priya", "Asha Rao, Northlight", "Garcia Lopez, Maria", "Nguyễn Văn An", "王小明", "王 小明", "山田 太郎", "佐藤花子", "김 민수", "செல்வம்", "ப. செல்வம்", "கவிதா முருகன்", "007", "", ","]) expect(lastPart(name), name).toBe(name);
    expect(lastPart("Mei Chen (陈美)")).toBe("Chen");
  });
});

describe("a company", () => {
  it("is one, whatever its case and what kind of company it says it is", () => {
    for (const same of ["Northlight", "NORTHLIGHT", " northlight  Inc.", "Northlight, Inc", "Northlight Ltd", "Northlight Limited", "Northlight Pvt. Ltd.", "Northlight Pvt", "Northlight Private Limited", "Northlight GmbH", "Northlight GmbH & Co. KG", "Northlight S.A.", "Northlight L.L.C.", "Nórthlight"]) expect(companyKey(same), same).toBe("northlight");
    expect(companyKey("株式会社山田")).toBe(companyKey("山田"));
  });
  it("is another one when its name says more, and never loses its whole name", () => {
    const keys = ["Northlight", "Northlight Labs", "Blue", "Blue Spa", "Limited", "Co", "Private Bank", "Harbour Private", "!!!", "山田"].map(companyKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).not.toContain("");
    expect([companyKey(undefined), companyKey("  ")]).toEqual(["", ""]);
  });
  it("is written as most cards write it", () => {
    const at = (...names: string[]) => [...companiesOf(names.map((company) => card("x", { company }))).values()];
    expect(at("northlight", "Northlight Inc.", "Northlight Inc.")).toEqual([{ key: "northlight", name: "Northlight Inc.", count: 3 }]);
    expect(at("northlight", "NORTHLIGHT", "Northlight")[0]?.name).toBe("Northlight");
  });
});

describe("the list", () => {
  const some = () => [card("Zoe de la Cruz"), card("Asha Rao"), card("Mei Chen", { starred: true }), card("Björn Rao"), card("Aki"), card("Ana Åberg"), card("Ivo Ábel", { starred: true }), card("007"), card("王小明"), card("Harbour Clinic", { company: "Harbour Clinic" })];
  it("goes by last name, starred first and # last", () => {
    expect(shape(some(), "last")).toEqual([["Starred", "Ivo Ábel", "Mei Chen"], ["A", "Ana Åberg", "Aki"], ["D", "Zoe de la Cruz"], ["H", "Harbour Clinic"], ["R", "Asha Rao", "Björn Rao"], ["王", "王小明"], ["#", "007"]]);
  });
  it("is as it was by first name", () => expect(shape(some(), "first").map((g) => g[0])).toEqual(["Starred", "A", "B", "H", "Z", "王", "#"]));
  it("goes by company, with those who have none at the end", () => {
    const people = [card("Zoe", { company: "Northlight" }), card("Asha", { company: "NORTHLIGHT LTD" }), card("Mei", { company: "Northlight", starred: true }), card("Ben", { company: "Harbour Clinic" }), card("Ivo"), card("Ana", { company: "3 Hills" })];
    expect(shape(people, "company")).toEqual([["Starred", "Mei"], ["Harbour Clinic", "Ben"], ["Northlight", "Asha", "Zoe"], ["3 Hills", "Ana"], ["No company", "Ivo"]]);
    const groups = groupPeople(people, "company"), id = (name: string) => people.find((c) => c.name === name)?.id;
    expect(groups.map((g) => g.everyone?.length)).toEqual([undefined, 1, 3, 1, undefined]);
    expect(new Set(groups[2]?.everyone)).toEqual(new Set([id("Asha"), id("Zoe"), id("Mei")]));
  });
  it("goes by the day someone was added, newest first, by name when they came together", () => {
    const at = (day: number, hour = 9) => new Date(2026, 11, day, hour).getTime();
    const people = [card("Old", { createdAt: 5 }), card("Today", { createdAt: at(24) }), card("Zoe", { createdAt: at(18, 0) }), card("Ana", { createdAt: at(18, 0) }), card("Before", { createdAt: at(17, 23) }), card("Star", { createdAt: 1, starred: true }), card("Later", { createdAt: at(30) }), card("Edge", { createdAt: new Date(2026, 10, 24, 23).getTime() })];
    expect(shape(people, "added")).toEqual([["Starred", "Star"], ["Last 7 days", "Later", "Today", "Ana", "Zoe"], ["Last 30 days", "Before"], ["Earlier", "Edge", "Old"]]);
  });
  it("holds everyone once in every order", () => {
    for (const order of ["first", "last", "company", "added"] as const) { const people = some(); expect(groupPeople(people, order, { today: "2026-12-24" }).flatMap((g) => g.people.map((c) => c.id)).sort(), order).toEqual(people.map((c) => c.id).sort()); }
  });
  it("is quick with 5,000 people, each in a company of their own or not", () => {
    const first = ["Asha", "Zoë", "Ben", "Mei", "Omar"], last = ["Rao", "de la Cruz", "Park", "Okafor (work)", "Åkesson"];
    const people = Array.from({ length: 5000 }, (_, i) => card(`${first[i % 5]} ${i} ${last[(i * 7) % 5]}`, { company: i % 2 ? `Company ${i} Pvt. Ltd.` : `Shared ${i % 40}`, createdAt: i * 1e9 }));
    for (const order of ["first", "last", "company", "added"] as const) {
      const start = performance.now();
      groupPeople(people, order, { today: "2026-12-24", companies: companiesOf(people) });
      expect(performance.now() - start, order).toBeLessThan(1000);
    }
    const start = performance.now();
    lacksOf(people);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe("what a card is without", () => {
  const phone = (value: string) => card("Asha Rao", { phones: [{ value }] });
  it("has no phone and no email", () => {
    expect([card("Asha"), phone("98765 43210"), card("Asha", { emails: [{ value: "asha@example.com" }] }), phone(" ")].map((c) => lacks(c, "reach"))).toEqual([true, false, false, true]);
  });
  it("has only a first name, never where one word can be the whole name", () => {
    const names = { Asha: true, "Asha (gym)": true, "செல்வம்": true, "Anne-Marie": true, "Asha Rao": false, "Priya S": false, "S.Priya": false, 王小明: false, 王明: false, "": false, "007": false, "asha@example.com": false };
    for (const [name, is] of Object.entries(names)) expect(lacks(card(name), "last"), name).toBe(is);
    expect(lacks(card("Northlight", { company: "Northlight Inc." }), "last")).toBe(false);
  });
  it("has a number that does not say its country, but not a short one", () => {
    const numbers = { "98765 43210": true, "020 7946 0958": true, "020 7946 0958 x12": true, "+91 98765 43210": false, "0091 98765 43210": false, "1 212 555 0100": false, 112: false, "ext 4021": false, "1-800-FLOWERS": false };
    for (const [value, is] of Object.entries(numbers)) expect(lacks(phone(value), "code"), value).toBe(is);
  });
  it("counts numbers for the code, cards for the rest, and only what is missing somewhere", () => {
    const people = [card("Asha Rao", { birthday: { month: 5, day: 4 }, phones: [{ value: "98765 43210" }, { value: "98765 43211" }] }), card("Ben Okafor", { emails: [{ value: "ben@example.com" }] })];
    expect(lacksOf(people)).toEqual([{ what: "birthday", count: 1 }, { what: "code", count: 2 }]);
    expect(lacksOf([])).toEqual([]);
    expect(people.filter((c) => fits(c, { kind: "lacks", what: "code" as Lack }))).toHaveLength(1);
    expect(fits(card("x", { company: "Northlight Ltd" }), { kind: "company", key: "northlight" })).toBe(true);
  });
});
