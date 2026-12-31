import { describe, expect, it } from "vitest";
import { findPeople } from "../src/core/find";
import type { Contact } from "../src/types";

const person = (name: string, more: Partial<Contact> = {}): Contact => ({ id: name, name, emails: [], phones: [], links: [], addresses: [], tags: [], dates: [], createdAt: 0, updatedAt: 0, ...more });
const people = [
  person("Zoë Adams", { tags: ["Book club"], addresses: [{ value: "12 MG Road, Pune 411001" }] }),
  person("Tasha Bell", { about: "Met Ravi in Pune" }),
  person("Ravi Ashworth", { company: "Northwind", role: "Designer", phones: [{ value: "+91 98765-43210" }] }),
  person("Asha Rao", { nickname: "Ash", emails: [{ value: "asha.rao@example.com" }], phones: [{ value: "020 7946 0958" }], starred: true }),
  person("Sunita Rao", { nickname: "Mum" }),
  person("王小明"),
];
const find = (q: string) => findPeople(people, q).map((p) => p.name);

describe("findPeople", () => {
  it("reads a card once, however many keys are typed, and a changed card again", () => {
    let read = 0;
    const card = (n: number, about: string): Contact => ({ ...person(`Asha ${n}`), get about() { read++; return about; } });
    const some = [card(2, "Plays chess"), card(1, "Likes tea")];
    for (const q of ["t", "te", "tea"]) findPeople(some, q);
    expect(findPeople(some, "tea").map((p) => p.name)).toEqual(["Asha 1"]);
    expect(findPeople(some, "").map((p) => p.name)).toEqual(["Asha 1", "Asha 2"]);
    findPeople(some, "").reverse();
    expect(findPeople(some, "asha").map((p) => p.name)).toEqual(["Asha 1", "Asha 2"]);
    expect(read).toBe(2);
    expect(findPeople([card(2, "Plays chess"), card(1, "Likes coffee")], "tea")).toEqual([]);
  });
  it("gives everyone by name when nothing is typed", () => {
    expect(find("")).toEqual(["Asha Rao", "Ravi Ashworth", "Sunita Rao", "Tasha Bell", "Zoë Adams", "王小明"]);
    expect(find("  , ")).toHaveLength(6);
  });
  it("puts names that start with it first, then words that do, then the rest", () => expect(find("ash")).toEqual(["Asha Rao", "Ravi Ashworth", "Tasha Bell"]));
  it("puts what is written about someone last", () => expect(find("ravi")).toEqual(["Ravi Ashworth", "Tasha Bell"]));
  it("needs every word, in any place and any order", () => {
    expect(find("rao asha")).toEqual(["Asha Rao"]);
    expect(find("Rao, Asha")).toEqual(["Asha Rao"]);
    expect(find("designer northwind")).toEqual(["Ravi Ashworth"]);
    expect(find("asha northwind")).toEqual([]);
  });
  it("looks past accents and case", () => {
    expect(find("ZOE")).toEqual(["Zoë Adams"]);
    expect(find("zoë")).toEqual(["Zoë Adams"]);
    expect(find("小明")).toEqual(["王小明"]);
  });
  it("finds nicknames, tags, emails and addresses", () => {
    expect(find("mum")).toEqual(["Sunita Rao"]);
    expect(find("#book")).toEqual(["Zoë Adams"]);
    expect(find("asha.rao@example")).toEqual(["Asha Rao"]);
    expect(find("mg road 411001")).toEqual(["Zoë Adams"]);
  });
  it("finds a number however it is spaced", () => {
    for (const q of ["98765 43210", "9876543210", "+91 98765 43210", "098765 43210", "876 54", "ravi 98765 43210", "٩٨٧٦٥"]) expect(find(q), q).toEqual(["Ravi Ashworth"]);
    expect(find("+44 (0)20 7946 0958")).toEqual(["Asha Rao"]);
    expect(find("98765 99999")).toEqual([]);
  });
  it("finds someone by a name on their page that has no card, last", () => {
    expect(findPeople(people, "asha", new Map([["王小明", "Asha Park\nTomas"]])).map((p) => p.name)).toEqual(["Asha Rao", "Tasha Bell", "王小明"]);
  });
  it("does not change the list it is given, and is quick on a full one", () => {
    const before = people.map((p) => p.name);
    find("a");
    expect(people.map((p) => p.name)).toEqual(before);
    const many = Array.from({ length: 5000 }, (_, i) => person(`Person ${i} Éxample`, { phones: [{ value: `+91 98765 ${10000 + i}` }], about: "note ".repeat(40) }));
    const start = performance.now();
    expect(findPeople(many, "éxample 4999")).toHaveLength(1);
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
