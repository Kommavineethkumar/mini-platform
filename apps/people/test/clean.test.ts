import { describe, expect, it } from "vitest";
import { cleanDraft, emptyDraft, newId } from "../src/core/clean";
import { LIMITS } from "../src/types";

const asha = { name: "Asha Rao" };
const fails = (more: object, words: string) => expect(() => cleanDraft({ ...asha, ...more }), JSON.stringify(more).slice(0, 80)).toThrow(words);

describe("cleanDraft", () => {
  it("tidies every field and leaves out what is empty", () => {
    expect(cleanDraft({
      name: "  Asha \u0000 Rao\n", nickname: " ", company: "Northwind\t Traders", role: null, about: " Likes tea.\r\nTwo kids.\u0007 ",
      emails: [{ value: " asha@example.com ", label: " work " }, { value: "" }, { value: "asha@example.com" }], phones: [{ value: "\u202a+91 98765 43210\u202c", label: "" }],
      links: [], addresses: [{ value: "12 MG Road,\nPune 411001\n" }], tags: ["#friend", "Friend", " book  club ", "#"],
      birthday: { month: 2, day: 29 }, dates: [{ month: 6, day: 12, year: 2015, label: "Wedding day" }, { month: 6, day: 12, year: 2015, label: "Wedding day" }, { month: 1, day: 1, label: "" }],
      keepUp: { by: "2027-01-04", everyDays: 30 }, starred: false, from: { kind: "file", name: "contacts.vcf", path: "/x" }, id: "c_1", createdAt: 1, extra: true,
    })).toEqual({
      name: "Asha Rao", company: "Northwind Traders", about: "Likes tea.\nTwo kids.",
      emails: [{ value: "asha@example.com", label: "work" }], phones: [{ value: "+91 98765 43210" }], links: [], addresses: [{ value: "12 MG Road, Pune 411001" }], tags: ["friend", "book club"],
      birthday: { month: 2, day: 29 }, dates: [{ month: 6, day: 12, year: 2015, label: "Wedding day" }, { month: 1, day: 1, label: "Date" }],
      keepUp: { by: "2027-01-04", everyDays: 30 }, from: { kind: "file", name: "contacts.vcf" },
    });
  });
  it("changes nothing the second time", () => {
    const once = cleanDraft({ ...asha, emails: [{ value: "a@example.com", label: "work" }, { value: "a@example.com", label: "home" }], starred: true });
    expect(once.emails).toEqual([{ value: "a@example.com", label: "work, home" }]);
    expect(cleanDraft(once)).toEqual(once);
  });
  it("needs a name, and takes the first thing that can stand in for one", () => {
    expect(cleanDraft({ emails: [{ value: "asha@example.com" }], company: "Northwind" }).name).toBe("asha@example.com");
    expect(cleanDraft({ name: " ", phones: [{ value: "555-0100" }] }).name).toBe("555-0100");
    expect(cleanDraft({ company: "Northwind" }).name).toBe("Northwind");
    expect(() => cleanDraft({ about: "someone" })).toThrow("Add a name first.");
    expect(() => cleanDraft("Asha")).toThrow("That is not a contact.");
    expect(() => cleanDraft([])).toThrow("That is not a contact.");
  });
  it("refuses a day that is not one, by name", () => {
    fails({ birthday: { month: 2, day: 29, year: 1990 } }, "That birthday is not a day in the calendar.");
    fails({ birthday: { month: "5", day: 4 } }, "That birthday is not a day in the calendar.");
    fails({ birthday: "4 May" }, "That birthday is not a day in the calendar.");
    fails({ dates: [{ month: 4, day: 31, label: "x" }] }, "That day to remember is not a day in the calendar.");
    fails({ keepUp: { by: "2026-02-30" } }, "The day to talk again is not a day in the calendar.");
    fails({ keepUp: { by: "2026-02-20", lastTalked: "soon" } }, "The day you last talked is not a day in the calendar.");
    for (const everyDays of [0, 731, 1.5, "30"]) fails({ keepUp: { by: "2026-02-20", everyDays } }, "every 1 to 730 days");
  });
  it("holds every field to its limit", () => {
    fails({ name: "a".repeat(LIMITS.name + 1) }, "The name is too long. Keep it to 200 characters.");
    fails({ company: "a".repeat(LIMITS.short + 1) }, "The company is too long.");
    fails({ about: "a".repeat(LIMITS.about + 1) }, "The note about them is too long. Keep it to 10,000 characters.");
    fails({ emails: [{ value: "a".repeat(LIMITS.detail + 1) }] }, "The email is too long.");
    fails({ tags: ["a".repeat(LIMITS.tag + 1)] }, "The tag is too long.");
    fails({ phones: Array.from({ length: 21 }, (_, i) => ({ value: `555-01${i}` })) }, "Keep at most 20 phone numbers.");
    fails({ tags: Array.from({ length: 21 }, (_, i) => `t${i}`) }, "Keep at most 20 tags.");
    fails({ dates: Array.from({ length: 11 }, (_, i) => ({ month: 1, day: i + 1, label: "x" })) }, "Keep at most 10 days to remember.");
    expect(cleanDraft({ ...asha, from: { kind: "file", name: "a".repeat(300) } }).from).toEqual({ kind: "file", name: "a".repeat(200) });
  });
  it("refuses what is not the right kind of thing", () => {
    fails({ company: 5 }, "The company is not text.");
    fails({ emails: "asha@example.com" }, "The emails are not a list.");
    fails({ emails: ["asha@example.com"] }, "One of the emails cannot be read.");
    fails({ starred: "yes" }, "The star is either on or off.");
    fails({ from: { kind: "web" } }, "Where this card came from cannot be read.");
  });
  it("never reads or keeps what an object inherits", () => {
    const sneaky = JSON.parse('{"name":"Asha","__proto__":{"company":"Northwind"},"constructor":"x","emails":[{"value":"a@example.com","__proto__":{"label":"work"}}]}');
    const clean = cleanDraft(sneaky);
    expect(Object.keys(clean).sort()).toEqual(["addresses", "dates", "emails", "links", "name", "phones", "tags"]);
    expect(clean.emails).toEqual([{ value: "a@example.com" }]);
    expect(cleanDraft(Object.create({ company: "Northwind" }, { name: { value: "Asha", enumerable: true } })).company).toBeUndefined();
  });
});

describe("new cards", () => {
  it("starts empty", () => {
    expect(emptyDraft()).toEqual({ name: "", emails: [], phones: [], links: [], addresses: [], tags: [], dates: [] });
    expect(emptyDraft("Asha").name).toBe("Asha");
  });
  it("makes ids of the right shape, at both ends of random", () => {
    expect(newId(() => 0)).toBe(`c_${"a".repeat(16)}`);
    expect(newId(() => 1)).toBe(`c_${"9".repeat(16)}`);
    let n = 0;
    expect(newId(() => { n = (n + 0.37) % 1; return n; })).toMatch(/^c_[a-z0-9]{16}$/);
  });
});
