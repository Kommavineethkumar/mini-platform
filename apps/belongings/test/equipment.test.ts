// The rules of the team's shared things: what may be in the room, who may do what, and how it is said.
import { describe, expect, it } from "vitest";
import { askKey, askOf, backBy, book, BOOK_MAX, booked, bookProblem, broken, clean, entryProblem, type Entry, faultText, firstFree, handTo, type Item, leftOver, mayBook, mayHand, mayTake, mayUnbook, morningOf, needsMe, rowsOf, rowText, sameItem, sameWords, search, setDown, spanText, stateText, sumText, tell, unbook, works } from "../src/equipment";
import { addDays, dateText } from "../src/days";

const DAY = "2026-12-24";
const asha = { id: "u1", name: "Asha", manages: false }, ben = { id: "u2", name: "Ben", manages: false }, boss = { id: "u9", name: "Root", manages: true };
const who = ({ id, name }: { id: string; name: string }) => ({ id, name });
const drill: Item = { kind: "item", name: "Drill", place: "Shelf", owner: who(asha) };
const at = (id: string, value: Entry["value"], by = "u1", when = 1): Entry => ({ id, value, seq: 1, by, at: when });
const row = (item: Item, me = asha, asks: Entry[] = []) => { const r = rowsOf([at("i:1", item), ...asks], me.id, DAY)[0]; if (!r) throw new Error("no row"); return r; };

describe("what may be in the room", () => {
  it("takes what the app writes, and nothing else", () => {
    const full: Item = { ...drill, about: "The key is in the box", ask: true, holder: { ...who(ben), since: "2026-12-01", back: "2027-01-05" }, had: [{ ...who(asha), since: "2026-11-01", until: "2026-11-03" }] };
    expect(entryProblem("i:1", drill)).toBeNull();
    expect(entryProblem("i:1", full)).toBeNull();
    expect(entryProblem("a:1~u2", { kind: "ask", name: "Ben", note: "Friday" })).toBeNull();
    const bad: [string, unknown][] = [
      ["i:1", null], ["i:1", { ...drill, name: "" }], ["i:1", { ...drill, name: "x".repeat(81) }], ["i:1", { ...drill, name: "a\u202Eb" }], ["i:1", { ...drill, price: 3 }], ["i:1", { ...drill, ask: false }],
      ["i:1", { ...drill, owner: "Asha" }], ["i:1", { ...drill, holder: { ...who(ben), since: "soon" } }], ["i:1", { ...drill, had: Array(11).fill({ ...who(ben), since: DAY, until: DAY }) }], ["i:1~2", drill],
      ["a:1", { kind: "ask", name: "Ben" }], ["a:1~u2", { kind: "ask", name: "Ben", more: 1 }], ["a:1~u2", drill], ["x", drill],
    ];
    for (const [id, v] of bad) expect(entryProblem(id, v), JSON.stringify([id, v])).not.toBeNull();
  });
  it("keeps typed words on one line and drops what is hidden in them", () => {
    expect(clean("  The\n\u202Ebig   one ", 80)).toBe("The big one");
    expect(tell(drill, { name: " Big  drill ", place: "", about: "", ask: true, picture: "" })).toEqual({ kind: "item", name: "Big drill", owner: who(asha), ask: true });
    expect(entryProblem("i:1", tell(drill, { name: `${"x".repeat(79)}😀`, place: "", about: "a\nb", ask: false, picture: "" }))).toBeNull();
  });
});

describe("having a thing", () => {
  it("hands it on, remembers who had it, and gives it back", () => {
    const one = backBy(handTo(drill, ben, "2026-12-03"), "2027-01-05");
    expect(stateText(one, asha, DAY)).toBe("Ben has it since 3 Dec, back by 5 Jan");
    expect(stateText(one, ben, "2027-01-06")).toBe("You have it since 3 Dec, was due back 5 Jan");
    const two = handTo(one, asha, DAY);
    expect(two.holder).toEqual({ ...who(asha), since: DAY });
    expect(two.had).toEqual([{ ...who(ben), since: "2026-12-03", until: DAY }]);
    const back = setDown(two, DAY);
    expect(back).not.toHaveProperty("holder");
    expect(back.had?.map((h) => h.name)).toEqual(["Asha", "Ben"]);
    expect(setDown(back, DAY)).toBe(back);
    for (const v of [one, two, back]) expect(entryProblem("i:1", v)).toBeNull();
    let many: Item = drill;
    for (let i = 0; i < 20; i++) many = handTo(many, i % 2 ? asha : ben, DAY);
    expect(entryProblem("i:1", many)).toBeNull();
    expect(backBy(one, "").holder).not.toHaveProperty("back");
    expect(sameWords(one, drill)).toBe(true);
    // The Portal gives the fields back in an order of its own.
    expect(sameItem({ ...drill, owner: { name: "Asha", id: "u1" } }, drill)).toBe(true);
    expect(sameItem(one, drill)).toBe(false);
  });
  it("lets anyone take a free thing, unless whoever looks after it is asked first", () => {
    expect(mayTake(drill, ben, DAY)).toBe(true);
    expect(mayTake({ ...drill, ask: true }, ben, DAY)).toBe(false);
    expect(mayTake({ ...drill, ask: true }, asha, DAY)).toBe(true);
    const out = handTo(drill, ben, DAY);
    expect(mayTake(out, asha, DAY)).toBe(false);
    // The list says it where it says that the thing is free, to everyone but the one who is asked.
    const asked: Item = { ...drill, ask: true };
    expect([ben, asha].map((me) => rowText(row(asked, me), me, DAY))).toEqual(["Free · ask Asha first · Shelf", "Free · Shelf"]);
    expect(rowText(row(handTo(asked, boss, DAY), ben), ben, DAY)).toBe("Root has it since today");
    expect([mayHand(out, ben), mayHand({ ...out, ask: true }, ben), mayHand({ ...out, ask: true }, asha), mayHand({ ...out, ask: true }, boss)]).toEqual([true, false, true, true]);
  });
});

describe("booking days", () => {
  const later = book(book(drill, ben, "2027-01-03", "2027-01-05", DAY), asha, "2026-12-26", "2026-12-26", DAY);
  it("keeps them in order, and lets nobody book a day twice", () => {
    expect(later.next?.map((b) => [b.name, spanText(b, DAY)])).toEqual([["Asha", "26 Dec"], ["Ben", "3 to 5 Jan"]]);
    expect(spanText({ from: "2026-12-30", to: "2027-01-02" }, DAY)).toBe("30 Dec to 2 Jan");
    expect(entryProblem("i:1", later)).toBeNull();
    expect(bookProblem(later, "2026-12-27", "2027-01-02", asha, DAY)).toBe("");
    expect(bookProblem(later, "2027-01-05", "2027-01-08", asha, DAY)).toBe("Ben has booked 3 to 5 Jan. Pick other days.");
    expect(bookProblem(later, "2027-01-01", "2027-01-09", ben, DAY)).toBe("You have booked 3 to 5 Jan. Pick other days.");
    for (const [from, to] of [["", ""], ["2026-12-23", "2026-12-24"], ["2026-12-28", "2026-12-27"], ["2027-12-24", "2027-12-26"], ["2027-02-01", "2027-04-02"]] as const) expect(bookProblem(later, from, to, asha, DAY), from).not.toBe("");
    let full: Item = drill;
    for (let i = 0; i < BOOK_MAX; i++) full = book(full, ben, `2027-01-${10 + i}`, `2027-01-${10 + i}`, DAY);
    expect(entryProblem("i:1", full)).toBeNull();
    expect(bookProblem(full, "2027-02-01", "2027-02-01", ben, DAY)).toContain("many times");
    const days = later.next ?? [];
    for (const next of [[], [...days].reverse(), [days[0], days[0]], [{ ...days[0], to: "2026-12-25" }], [{ ...days[0], why: "" }].map((b) => ({ ...b, from: "soon" }))]) expect(entryProblem("i:1", { ...drill, next }), JSON.stringify(next)).not.toBeNull();
  });
  it("offers the first day nobody has it", () => {
    expect([firstFree(drill, ben, DAY), firstFree(later, ben, DAY), firstFree(later, ben, "2026-12-25"), firstFree(later, ben, "2027-01-02")]).toEqual(["2026-12-25", "2026-12-25", "2026-12-27", "2027-01-06"]);
    const out = backBy(handTo(later, asha, "2026-12-26"), "2027-01-02");
    expect([firstFree(out, ben, "2026-12-26"), firstFree(out, asha, "2026-12-26")]).toEqual(["2027-01-06", "2026-12-27"]);
  });
  it("says so where the thing is read", () => {
    expect(stateText(later, asha, DAY)).toBe("Free until 26 Dec, then booked by you");
    expect(stateText(later, asha, "2026-12-27")).toBe("Free until 3 Jan, then booked by Ben");
    expect(stateText(later, asha, "2027-01-04")).toBe("Ben has booked it until 5 Jan");
    expect(stateText(later, asha, "2026-12-26")).toBe("You have booked it for today");
    expect(stateText(book(drill, ben, "2027-03-01", "2027-03-01", DAY), asha, DAY)).toBe("Free");
  });
  it("keeps the thing for whoever booked today, and turns their days into the day it is back", () => {
    const on = "2027-01-03";
    expect([mayTake(later, asha, on), mayTake(later, ben, on), mayTake(later, asha, "2027-01-02")]).toEqual([false, true, true]);
    expect([needsMe(row(later, ben), ben, on), needsMe(row(later, asha), asha, on)]).toEqual(["booked", null]);
    const out = handTo(later, ben, on);
    expect(out.holder).toEqual({ ...who(ben), since: on, back: "2027-01-05" });
    expect(out).not.toHaveProperty("next");
    // Taken by somebody else before: the booking stays, and the one who has it hears of it the day before.
    const lent = handTo(later, asha, DAY);
    expect(booked(lent, DAY)).toHaveLength(2);
    expect([needsMe(row(lent), asha, DAY), needsMe(row(lent), asha, "2027-01-02"), needsMe(row(lent), asha, on)]).toEqual([null, "next", "next"]);
  });
  it("is taken away by whoever booked, or whoever looks after the thing", () => {
    const [mine, bens] = later.next ?? [];
    if (!mine || !bens) throw new Error("no bookings");
    expect([mayUnbook(later, bens, ben), mayUnbook(later, bens, asha), mayUnbook(later, bens, boss), mayUnbook(later, mine, ben)]).toEqual([true, true, true, false]);
    expect(unbook(unbook(later, bens, DAY), mine, DAY)).toEqual(drill);
    expect([mayBook(drill, ben), mayBook({ ...drill, ask: true }, ben), mayBook({ ...drill, ask: true }, asha)]).toEqual([true, false, true]);
    // Days that are over go away with the next change, and the words of a thing never touch its days.
    expect(book(later, ben, "2027-01-10", "2027-01-10", "2027-01-08").next).toHaveLength(1);
    expect(tell(later, { name: "Big drill", place: "", about: "", ask: false, picture: "" }).next).toEqual(later.next);
  });
});

describe("one that does not work", () => {
  const out = broken(drill, ben, "  The bit is\n stuck ", DAY);
  it("may be in the room, with who said so, and is as it was once it works", () => {
    expect(out.fault).toEqual({ ...who(ben), on: DAY, note: "The bit is stuck" });
    expect(entryProblem("i:1", out)).toBeNull();
    expect(entryProblem("i:1", { ...out, fault: { ...who(ben), on: "today" } })).toBe("Not what is wrong with it");
    expect(entryProblem("i:1", { ...out, fault: { ...who(ben), on: DAY, note: "x".repeat(201) } })).toBe("Not what is wrong with it");
    expect(broken(drill, ben, " ", DAY).fault).not.toHaveProperty("note");
    expect(works(out)).toEqual(drill);
    expect(tell(out, { name: "Big drill", place: "", about: "", ask: false, picture: "" }).fault).toEqual(out.fault);
  });
  it("is taken only by whoever looks after it, who sees it until it works", () => {
    expect([mayTake(out, ben, DAY), mayTake(out, asha, DAY), mayTake(out, boss, DAY)]).toEqual([false, true, true]);
    expect([needsMe(row(out), asha, DAY), needsMe(row(out, ben), ben, DAY)]).toEqual(["fault", null]);
    const day = book(out, ben, DAY, DAY, DAY);
    expect([needsMe(row(day, ben), ben, DAY), needsMe(row(works(day), ben), ben, DAY)]).toEqual([null, "booked"]);
  });
  it("says so before anything else", () => {
    expect(rowText(row(out), asha, DAY)).toBe("Does not work · Shelf");
    expect(stateText(handTo(out, asha, DAY), ben, DAY)).toBe("Does not work. Asha has it since today");
    expect([faultText(out, asha, DAY), faultText(out, ben, "2026-12-30"), faultText(drill, ben, DAY)]).toEqual(["Ben, today: The bit is stuck", `You, ${dateText(DAY, "2026-12-30")}: The bit is stuck`, ""]);
    expect(search([row(out)], "broken")).toHaveLength(1);
  });
  it("is told in the morning once, to whoever looks after it, unless they said it themselves", () => {
    const next = addDays(DAY, 1), at1 = [at("i:1", out)];
    expect([morningOf(at1, "u1", DAY).broken, morningOf(at1, "u1", next).broken, morningOf(at1, "u1", addDays(DAY, 2)).broken, morningOf(at1, "u2", next).broken]).toEqual([0, 1, 0, 0]);
    expect(morningOf([at("i:1", broken(drill, asha, "", DAY))], "u1", next).broken).toBe(0);
  });
});

describe("asking for one", () => {
  const ask = (p: typeof ben, note = "", when = 1) => { const { id, value } = askOf({ key: "i:1" }, p, note); return at(id, value, p.id, when); };
  it("waits for whoever hands it out, oldest first", () => {
    const item = { ...drill, ask: true as const }, r = row(item, asha, [ask(boss, "", 5), ask(ben, "Friday", 2)]);
    expect(r.asks.map((a) => [a.name, a.note])).toEqual([["Ben", "Friday"], ["Root", undefined]]);
    expect(needsMe(r, asha, DAY)).toBe("asks");
    expect(rowText(r, asha, DAY)).toBe("Free · Shelf · Ben and Root ask for it");
    expect(needsMe(row(item, ben, [ask(ben)]), ben, DAY)).toBeNull();
    // A thing anyone takes: the one who has it is asked, not the one who looks after it.
    const out = handTo(drill, ben, DAY);
    expect([needsMe(row(out, ben, [ask(boss)]), ben, DAY), needsMe(row(out, asha, [ask(boss)]), asha, DAY)]).toEqual(["asks", null]);
  });
  it("says when it is free, when it was due back, and when the answer was not now", () => {
    expect(needsMe(row(drill, ben, [ask(ben)]), ben, DAY)).toBe("free");
    expect(needsMe(row(backBy(handTo(drill, ben, "2026-12-01"), "2026-12-20"), ben), ben, DAY)).toBe("due");
    const no = at(askKey("i:1", "u2"), { kind: "ask", name: "Ben", no: "Asha" }, "u1"), r = row(drill, ben, [no]);
    expect(r.asks).toEqual([]);
    expect(r.mine?.no).toBe("Asha");
    expect(needsMe(r, ben, DAY)).toBeNull();
  });
  it("counts only an ask its own person wrote", () => {
    expect(row(drill, asha, [at(askKey("i:1", "u2"), { kind: "ask", name: "Ben" }, "u9")]).asks).toEqual([]);
  });
  it("is over once they have it or it is no longer shared", () => {
    const mine = ask(ben), other = ask(boss);
    expect(leftOver([at("i:1", drill), mine, other], "u2", DAY)).toEqual([]);
    expect(leftOver([at("i:1", handTo(drill, ben, DAY)), mine, other], "u2", DAY)).toEqual([mine]);
    expect(leftOver([mine, other], "u2", DAY)).toEqual([mine]);
    expect(row(handTo(drill, ben, DAY), asha, [mine]).asks).toEqual([]);
  });
});

it("keeps a small picture beside its thing, and nothing but a picture", () => {
  const url = `data:image/jpeg;base64,/9j/${"A".repeat(40)}`, picture = at("p:1", { kind: "picture", url });
  expect(entryProblem("p:1", picture.value)).toBeNull();
  for (const bad of [{ kind: "picture", url: "https://example.com/a.jpg" }, { kind: "picture", url: "data:image/svg+xml;base64,AAAA" }, { kind: "picture", url: `${url}"` }, { kind: "picture", url: url + "A".repeat(9000) }, { kind: "picture", url, by: "Asha" }, drill])
    expect(entryProblem("p:1", bad), JSON.stringify(bad).slice(0, 80)).not.toBeNull();
  expect(entryProblem("p:1~u1", picture.value)).not.toBeNull();
  expect(rowsOf([at("i:1", drill), at("i:2", drill), picture], "u1", DAY).map((r) => r.picture)).toEqual([url, undefined]);
  // Left behind by a thing that is no longer shared: whoever put it there clears it away.
  expect(leftOver([picture], "u1", DAY)).toEqual([picture]);
  expect(leftOver([picture], "u2", DAY)).toEqual([]);
  expect(leftOver([at("i:1", drill), picture], "u1", DAY)).toEqual([]);
});

it("finds a thing by its name, its place or who has it", () => {
  const rows = rowsOf([at("i:1", handTo(drill, ben, DAY)), at("i:2", { ...drill, name: "Écran", place: "Room 2" })], "u1", DAY);
  expect(search(rows, "ben dri").map((r) => r.item.name)).toEqual(["Drill"]);
  expect(search(rows, "ecran").map((r) => r.item.name)).toEqual(["Écran"]);
  expect(sumText(rows)).toBe("2 things, 1 in use");
});
