// Who is meant in Keep in touch, what goes there, and what comes back as cards. Everyone here is made up.
import { describe, expect, it } from "vitest";
import { cardsFrom, hasOwnName, sentFor, sentWords, whoIs } from "../src/core/keepintouch";
import { keptThere, leftSaid, planSaid } from "../src/ui/words";
import { contact } from "./fake-ctx";

const row = (id: string, name: string, more = {}) => ({ id, name, talkedToday: false, ...more });
const asha = contact("c_1", "Asha Rao", { birthday: { month: 3, day: 14, year: 1986 } });
const who = (c: typeof asha, ...people: unknown[]) => { const m = whoIs(c, { people, total: people.length }); return m.at === "found" ? m.who.id : m.at === "unsure" ? m.why : m.at; };

describe("who is meant", () => {
  it("is the one person of that name, however it is written, and never one who only has a like name", () => {
    expect(who(asha, row("a", "asha  RAO"), row("b", "Asha Rao-Lind"))).toBe("a");
    expect(who(contact("c", "Zoë Park"), row("z", "Zoe Park"))).toBe("z");
    expect(who(asha, row("b", "Asha Rao-Lind"), row("c", "Tomas Lind", { found: "Asha Rao moved" }))).toBe("none");
    expect(who(asha)).toBe("none");
  });
  it("is told by the birthday among several of one name, and is left open when that does not tell", () => {
    expect(who(asha, row("a", "Asha Rao"), row("b", "Asha Rao", { birthday: "03-14" }))).toBe("b");
    expect(who(asha, row("a", "Asha Rao"), row("b", "Asha Rao", { birthday: "1990-03-14" }))).toBe("several");
    expect(who(asha, row("a", "Asha Rao", { birthday: "03-14" }), row("b", "Asha Rao", { birthday: "1986-03-14" }))).toBe("several");
    expect(who(contact("c", "Asha Rao"), row("a", "Asha Rao", { birthday: "03-14" }), row("b", "Asha Rao"))).toBe("several");
  });
  it("is left open when People has two of that name, unless the birthday tells", () => {
    const row1 = [row("a", "Asha Rao")], meant = (people: unknown[]) => whoIs(asha, { people, total: people.length }, true);
    expect(meant(row1)).toEqual({ at: "unsure", why: "namesake" });
    expect(meant([row("a", "Asha Rao", { birthday: "03-14" })])).toMatchObject({ at: "found" });
    expect(meant([])).toEqual({ at: "none" });
  });
  it("is not someone with another birthday", () => {
    expect(who(asha, row("a", "Asha Rao", { birthday: "06-01" }))).toBe("birthday");
    expect(who(asha, row("a", "Asha Rao", { birthday: "1986-03-14" }))).toBe("a");
  });
  it("is not said to be missing when the search held more than it gave", () => {
    expect(whoIs(asha, { people: [row("b", "Asha Rao-Lind")], total: 300 })).toEqual({ at: "unsure", why: "several" });
  });
  it("reads only what it can use of an odd answer", () => {
    for (const odd of [null, "x", {}, { people: "x" }, { people: [null, 4, { id: 1, name: "Asha Rao" }, { id: "x", name: " " }] }]) expect(whoIs(asha, odd)).toEqual({ at: "none" });
    expect(whoIs(asha, { people: [row("a", "Asha Rao", { last: "soon", rhythm: 4, talkedToday: "yes" })] })).toEqual({ at: "found", who: { id: "a", name: "Asha Rao", talkedToday: false } });
  });
  it("needs a name: an email or a number in its place is not one", () => {
    expect([contact("a", "asha@example.com", { emails: [{ value: "asha@example.com" }] }), contact("b", "+1 555 0100", { phones: [{ value: "+1 555 0100" }] }), contact("c", "1-800-FLOWERS", { phones: [{ value: "1-800-FLOWERS" }] }), asha, contact("d", "王小明")].map(hasOwnName)).toEqual([false, false, false, true, true]);
  });
});

describe("what goes there", () => {
  it("is the name, the birthday and the other days, and nothing else of the card", () => {
    const full = contact("c_1", "Asha Rao", {
      ...asha, nickname: "Ash", company: "Kite", role: "Editor", about: "Owes me a call", tags: ["choir"], starred: true, emails: [{ value: "asha@example.com" }], phones: [{ value: "+91 98400 12345" }],
      addresses: [{ value: "12 Lake Road" }], links: [{ value: "asha.example" }], dates: [{ label: "Wedding day", month: 6, day: 2, year: 2014 }, { label: "Name day", month: 8, day: 1 }],
    });
    expect(sentFor(full, "2026-12-24")).toEqual({ name: "Asha Rao", birthday: "1986-03-14", dates: [{ title: "Wedding day", date: "2014-06-02" }, { title: "Name day", date: "08-01" }] });
  });
  it("leaves out a year that is not taken there, and keeps the day", () => {
    const born = (year: number) => sentFor(contact("c", "A", { birthday: { month: 12, day: 25, year } }), "2026-12-24").birthday;
    expect([born(1790), born(2026), born(2025)]).toEqual(["12-25", "12-25", "2025-12-25"]);
  });
  it("is said before the press, as it is", () => {
    const say = (more: object) => sentWords({ name: "A", ...more });
    expect(say({ birthday: "03-14" })).toBe("Their name and birthday go to Keep in touch, which the Agent can read.");
    expect(say({})).toMatch(/^Their name goes to/);
    expect(say({ dates: [] })).toMatch(/^Their name and dates go to/);
    expect(say({ birthday: "03-14", dates: [] })).toMatch(/^Their name, birthday and other dates go to/);
  });
});

describe("what comes from there", () => {
  it("is a card for each, without notes, gifts, talks or how they are known", () => {
    const read = cardsFrom([{
      id: "p1", name: "Asha Rao", circles: ["Friends"], how: "from the choir", birthday: "03-14", dates: [{ title: "Wedding day", date: "2014-06-02", yearly: true }, { title: "Moves house", date: "2027-03-01", yearly: false }],
      notes: [{ id: "n", text: "Likes tea" }], gifts: [{ id: "g", idea: "A kite" }], talks: [{ id: "t", date: "2026-12-05", note: "Long call" }], contact: { phone: "+91 98400 12345", email: "asha@example.com", address: "12 Lake Road\nPune" },
    }, null, { id: "p2", name: "Tomas Lind" }]);
    expect(read.drafts).toEqual([
      { name: "Asha Rao", birthday: { month: 3, day: 14 }, dates: [{ label: "Wedding day", month: 6, day: 2, year: 2014 }], tags: ["Friends"], phones: [{ value: "+91 98400 12345" }], emails: [{ value: "asha@example.com" }], addresses: [{ value: "12 Lake Road, Pune" }], links: [], from: { kind: "file", name: "Keep in touch" } },
      { name: "Tomas Lind", dates: [], tags: [], phones: [], emails: [], addresses: [], links: [], from: { kind: "file", name: "Keep in touch" } },
    ]);
    expect(leftSaid(read, { joined: 1 }, "Keep in touch")).toEqual(["People does not keep one-time dates, so 1 one-time date will be left out.", "1 card for someone already in Keep in touch is joined into one."]);
    expect(planSaid({ add: [], fill: [], same: 2, joined: 0 }, "Keep in touch")).toBe("All 2 people in Keep in touch are here already. There is nothing to add.");
  });
  it("says how many came when there are more than one search gives", () => {
    expect(keptThere(200)).toHaveLength(1);
    expect(keptThere(340)[1]).toMatch(/^These are the first 200 of 340 people there\./);
  });
});
