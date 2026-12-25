import { describe, expect, it } from "vitest";
import { CURRENCIES, guessCurrency } from "@mini/types/currencies";
import { addDays, addMonths, aheadText, dateText, daysBetween, isDay, monthText } from "../src/days";
import { insuranceList } from "../src/insurance";
import { fromDecimal, plainMoney, readPrice, toDecimal, toKept } from "../src/money";
import { isPhoto, PHOTO_BYTES, THUMB_MAX, URL_MAX } from "../src/photos";
import { coming, countsOf, placesOf, rowOf, search, summaryText } from "../src/rows";
import { compareNames, findByName, giveBack, lend, newThing, readThing, returnDay, THINGS_MAX, warrantyDay, withFields, type Thing, type ThingFields } from "../src/thing";
import { sayMoney } from "../src/viewMoney";

const TODAY = "2026-12-24";
let n = 0;
const thing = (name: string, f: ThingFields = {}): Thing => newThing(`t${++n}`, { name, ...f }, TODAY, "EUR");
const line = (t: Thing) => rowOf(t, TODAY).line;
const reason = (work: () => unknown): string => { try { work(); } catch (e) { return (e as Error).message; } return "accepted"; };

describe("days", () => {
  it("counts by calendar day, over month ends, leap days and clock changes", () => {
    expect([addMonths("2024-02-29", 12), addMonths("2026-01-31", 1), addMonths("2026-12-24", 24), addMonths("2026-03-31", -1)]).toEqual(["2025-02-28", "2026-02-28", "2028-12-24", "2026-02-28"]);
    expect([addDays("2026-12-24", 30), addDays("2028-02-28", 1), addDays("2026-10-24", 2), addDays("2026-03-28", 2)]).toEqual(["2027-01-23", "2028-02-29", "2026-10-26", "2026-03-30"]);
    expect([isDay("2027-02-29"), isDay("2028-02-29"), isDay("2026-2-1"), isDay("0001-01-01"), isDay(null)]).toEqual([false, true, false, false, false]);
    expect(daysBetween("2026-12-24", "2027-01-01")).toBe(8);
  });
  it("writes a day in words", () => {
    expect([dateText("2026-11-03", TODAY), dateText("2025-11-03", TODAY), monthText("2028-03-10")]).toEqual(["3 Nov", "3 Nov 2025", "Mar 2028"]);
    expect([aheadText(TODAY, TODAY), aheadText("2026-12-25", TODAY), aheadText("2027-02-08", TODAY)]).toEqual(["today", "tomorrow", "in 46 days"]);
  });
});

describe("a price", () => {
  const read = (text: string, code = "EUR") => { const r = readPrice(text, code); return "minor" in r ? toDecimal(r.minor) : r.help; };
  it("is read the way people write it", () => {
    const same: [string, number, string?][] = [["249.50", 249.5], ["249,50", 249.5], ["1.234,50", 1234.5], ["1,234.50", 1234.5], ["1.234", 1234], ["1,234", 1234], ["1 234,50", 1234.5], ["1\u202f234", 1234], ["1'234.50", 1234.5], ["€ 12", 12], ["12 EUR", 12], ["12€", 12],
      ["₹1,23,456", 123456, "INR"], ["Rs. 1200", 1200, "INR"], ["1200/-", 1200, "INR"], ["¥48000", 48000, "JPY"], ["12.500", 12.5, "KWD"], ["AED 40", 40, "AED"], [".5", 0.5], ["0", 0]];
    for (const [text, price, code] of same) expect(read(text, code), text).toBe(price);
  });
  it("says what to do when it cannot be read", () => {
    expect(read("a lot")).toBe("Type the price as a number, like 249.50.");
    expect(read("$12")).toBe("Prices here are in euros. Type it in €.");
    expect(read("12 USD")).toContain("in euros");
    expect(read("12.345,678")).toContain("at most 2 decimals");
    expect(read("12.50", "JPY")).toContain("no smaller part");
    expect(read("99999999999")).toContain("too large");
    for (const t of ["12.", "1.2.3", "1,,2", "-5", "12 34", "1.23,4,5"]) expect(read(t), t).toContain("Type the price");
  });
  it("adds up exactly and survives a change of currency", () => {
    expect((fromDecimal(0.1, "EUR") ?? 0) + (fromDecimal(0.2, "EUR") ?? 0)).toBe(fromDecimal(0.3, "EUR"));
    expect([fromDecimal(1.234, "EUR"), fromDecimal(-1, "EUR"), fromDecimal(Number.NaN, "EUR"), fromDecimal(1e9, "EUR")]).toEqual([null, null, null, null]);
    const kept = toKept(12.5);
    expect(["EUR", "JPY", "KWD", "INR", "AED"].map((c) => plainMoney(kept, c))).toEqual(["€12.50", "¥12.50", "KWD 12.500", "₹12.50", "AED 12.50"]);
    expect(plainMoney(toKept(1234567), "INR")).toBe("₹12,34,567");
  });
  it("is shown in the person's own language, or plainly when that fails", () => {
    expect(sayMoney(toKept(1234.5), "EUR", undefined, "de-DE").replace(/\s/g, " ")).toBe("1.234,50 €");
    expect(sayMoney(toKept(123456), "INR", undefined, "en-US")).toBe("₹1,23,456");
    expect(sayMoney(toKept(5), "EUR", 2, "not a language")).toBe("€5.00");
  });
  it("knows one currency for each country, and starts with the person's", () => {
    expect(new Set(CURRENCIES.map((c) => c.code)).size).toBe(CURRENCIES.length);
    expect([guessCurrency(["de-AT"], undefined), guessCurrency(["en-US"], "Asia/Kolkata"), guessCurrency([], undefined)]).toEqual(["EUR", "INR", "USD"]);
  });
});

describe("writing a thing down", () => {
  it("needs only a name, and tidies what is typed", () => {
    expect(thing("  Washing \n machine ")).toMatchObject({ v: 1, name: "Washing machine", photos: [], past: [] });
    expect(reason(() => thing("  "))).toBe("Give it a name, like “Washing machine”.");
    expect(reason(() => thing("x".repeat(81)))).toContain("at most 80 characters. This one is 81");
    expect(reason(() => thing("Drill", { serial: 12 }))).toBe("The serial number must be text.");
    expect(thing("Drill", { notes: " one\r\ntwo\u0007 " }).notes).toBe("one\ntwo");
  });
  it("counts a return and a warranty from the day it was bought, and follows when that day is corrected", () => {
    const t = thing("Laptop", { bought: "2024-02-29", returnDays: 30, warrantyMonths: 24 });
    expect([returnDay(t), warrantyDay(t)]).toEqual(["2024-03-30", "2026-02-28"]);
    expect(warrantyDay(withFields(t, { bought: "2025-01-10" }, TODAY, "EUR"))).toBe("2027-01-10");
    const dated = withFields(t, { warrantyUntil: "2029-01-01" }, TODAY, "EUR");
    expect(warrantyDay(withFields(dated, { bought: "2025-01-10" }, TODAY, "EUR"))).toBe("2029-01-01");
    expect(withFields(dated, { warrantyMonths: 0 }, TODAY, "EUR").warranty).toBeUndefined();
  });
  it("refuses what cannot be, and says what to do", () => {
    expect(reason(() => thing("Laptop", { warrantyMonths: 24 }))).toBe("Say when it was bought, so the end of the warranty can be counted. Or give that day itself.");
    expect(reason(() => withFields(thing("Laptop", { bought: TODAY, returnDays: 14 }), { bought: "" }, TODAY, "EUR"))).toContain("the last day to return it can be counted");
    expect(reason(() => thing("Laptop", { bought: "2026-12-25" }))).toContain("has not come yet");
    expect(reason(() => thing("Laptop", { bought: "2026-02-30" }))).toContain("Give the day it was bought as a date");
    expect(reason(() => thing("Laptop", { bought: TODAY, warrantyUntil: "2026-01-01" }))).toContain("cannot end before the day it was bought");
    expect(reason(() => thing("Laptop", { bought: TODAY, returnDays: 1, returnUntil: "2027-01-01" }))).toContain("not both");
    expect(reason(() => thing("Laptop", { bought: TODAY, returnDays: 1.5 }))).toContain("a whole number of days");
    expect(reason(() => thing("Laptop", { price: "12" }))).toContain("Give the price as a number");
    expect(reason(() => thing("Laptop", { price: 1.234 }))).toContain("Give the price as a number");
  });
  it("takes a detail away when it is emptied, and keeps the rest", () => {
    const t = withFields(thing("Sofa", { place: "Hall", price: 10, bought: "yesterday" }), { place: "", price: 0 }, TODAY, "EUR");
    expect(t).toEqual({ v: 1, id: t.id, name: "Sofa", bought: "2026-12-23", photos: [], past: [] });
  });
});

describe("what is stored", () => {
  it("is read back as it was, and junk is left out", () => {
    const t = lend(thing("Drill", { place: "Garage", price: 129.5, bought: "2024-05-18", warrantyMonths: 24, returnUntil: "2024-06-01" }), { to: "Ana" }, false, TODAY);
    expect(readThing(JSON.parse(JSON.stringify(t)))).toEqual(t);
    for (const v of [null, 5, "x", [], {}, { id: "a" }, { id: "a", name: " " }, { id: "", name: "x" }]) expect(readThing(v)).toBeNull();
    expect(readThing({ id: "a", name: "A", bought: "soon", price: -1, warranty: { months: "x" }, returns: { days: 0 }, loan: { to: "" }, past: [{ to: "B" }, 3], photos: [1, "p1", "p2", "p3", "p4", "p5"], gone: true }))
      .toEqual({ v: 1, id: "a", name: "A", photos: ["p1", "p2", "p3", "p4"], past: [] });
  });
});

describe("lending", () => {
  const drill = thing("Drill");
  const lent = lend(drill, { to: "Ana", since: "2026-11-03", back: "2026-12-10" }, false, TODAY);
  it("keeps who had it and when", () => {
    expect(lent.loan).toEqual({ to: "Ana", since: "2026-11-03", back: "2026-12-10" });
    const back = giveBack(lent, undefined, false, TODAY);
    expect(back.loan).toBeUndefined();
    expect(back.past).toEqual([{ to: "Ana", since: "2026-11-03", back: "2026-12-10", returned: TODAY }]);
    // Taking "It's back" back goes on with the same loan.
    expect(lend(back, { ...lent.loan }, false, TODAY)).toEqual(lent);
    expect(lend(back, { to: "Ana" }, false, TODAY).past).toHaveLength(1);
    expect(giveBack(lent, undefined, true, TODAY)).toEqual(drill);
  });
  it("does not let a second person hide the first, but lets a loan be corrected", () => {
    expect(reason(() => lend(lent, { to: "Tom" }, false, TODAY))).toBe("“Drill” is lent to Ana. Say it is back first.");
    expect(lend(lent, { to: "Tom", since: "2026-11-04", back: "" }, true, TODAY).loan).toEqual({ to: "Tom", since: "2026-11-04" });
    expect(lend(lent, { to: "ana", back: "2027-01-02" }, false, TODAY).loan).toEqual({ to: "ana", since: "2026-11-03", back: "2027-01-02" });
  });
  it("refuses days in the wrong order", () => {
    expect(reason(() => lend(drill, {}, false, TODAY))).toBe("Say who has it, like “Ana”.");
    expect(reason(() => lend(drill, { to: "Ana", back: "2026-12-01" }, false, TODAY))).toContain("cannot be back before");
    expect(reason(() => lend(drill, { to: "Ana", since: "2026-12-25" }, false, TODAY))).toContain("has not come yet");
    expect(reason(() => giveBack(lent, "2026-11-01", false, TODAY))).toContain("cannot be back before");
    expect(reason(() => giveBack(drill, undefined, false, TODAY))).toBe("“Drill” is not lent to anyone.");
    expect(reason(() => lend({ ...drill, gone: TODAY }, { to: "Ana" }, false, TODAY))).toContain("sold or gone");
  });
});

describe("the one line of a row", () => {
  it("says the most useful thing now", () => {
    const boots = { bought: "2026-12-08", returnDays: 30, place: "Hall" };
    expect(line(thing("Boots", boots))).toBe("Return by 7 Jan · Hall");
    expect(line(lend(thing("Boots", boots), { to: "Ana" }, false, TODAY))).toBe("Return by 7 Jan · Hall");
    expect(line(lend(thing("Boots", { ...boots, returnDays: 60 }), { to: "Ana", since: "2026-12-10" }, false, TODAY))).toBe("Lent to Ana since 10 Dec · Hall");
    expect(line(thing("Boots", { ...boots, returnDays: 60 }))).toBe("Return by 6 Feb · Hall");
    expect(line(thing("Fridge", { bought: "2026-03-10", warrantyMonths: 24 }))).toBe("Warranty until Mar 2028");
    expect(line(thing("Fridge", { bought: "2025-02-08", warrantyMonths: 24 }))).toBe("Warranty until 8 Feb");
    expect(line(thing("Fridge", { bought: "2020-02-08", warrantyMonths: 24, place: "Kitchen" }))).toBe("Kitchen · bought 2020");
    expect(line(thing("Fridge", { bought: "2020-02-08" }))).toBe("Bought 2020");
    expect(line(thing("Fridge", { maker: "Bosch", model: "K1" }))).toBe("Bosch K1");
    expect(line(thing("Ring"))).toBeUndefined();
    expect(line({ ...thing("TV", { place: "Hall" }), gone: "2026-12-01" })).toBe("Sold or gone since 1 Dec · Hall");
  });
  it("counts the last day itself as still good, and the day after as over", () => {
    const row = (until: string) => rowOf(thing("A", { warrantyUntil: until, returnUntil: until }), TODAY);
    expect([row(TODAY).underWarranty, row(TODAY).canReturn, row("2026-12-23").underWarranty, row("2026-12-23").canReturn]).toEqual([true, true, false, false]);
  });
});

describe("finding", () => {
  it("puts names in order, with their numbers counted", () => {
    expect(["Box 10", "box 2", "Àrea rug", "Box 1", "Drill"].map((name) => thing(name)).sort(compareNames).map((t) => t.name)).toEqual(["Àrea rug", "Box 1", "box 2", "Box 10", "Drill"]);
  });
  const list = [
    thing("Kühlschrank", { place: "Küche", maker: "Bosch", serial: "FD 9907-200431" }), thing("Drill", { place: "Garage", notes: "Bits are in the red box" }), thing("Old drill", { place: "garage" }),
    lend(thing("Tent", { place: "Loft", warrantyUntil: "2027-01-10" }), { to: "Marek" }, false, TODAY), { ...thing("Drill press"), gone: TODAY },
  ];
  const rows = list.map((t) => rowOf(t, TODAY));
  const names = (q: Parameters<typeof search>[1]) => search(rows, q).map((r) => r.name);
  it("looks everywhere, without minding accents, case or the dashes of a serial number", () => {
    expect(names({ query: "kuhl" })).toEqual(["Kühlschrank"]);
    expect(names({ query: "9907200431" })).toEqual(["Kühlschrank"]);
    expect(names({ query: "RED box" })).toEqual(["Drill"]);
    expect(names({ query: "marek" })).toEqual(["Tent"]);
    expect(names({ query: "bosch küche" })).toEqual(["Kühlschrank"]);
    expect(names({ query: "bosch garage" })).toEqual([]);
    expect(names({ query: "  " })).toHaveLength(5);
  });
  it("filters by place and by what holds now", () => {
    expect(names({ place: "GARAGE" })).toEqual(["Drill", "Old drill"]);
    expect([names({ filter: "warranty" }), names({ filter: "lent" }), names({ filter: "gone" }), names({ filter: "returnable" })]).toEqual([["Tent"], ["Tent"], ["Drill press"], []]);
    expect(placesOf(rows)).toEqual(["Garage", "Küche", "Loft"]);
    expect(countsOf(rows)).toEqual({ have: 4, warranty: 1, lent: 1, returnable: 0, gone: 1 });
    expect([summaryText(countsOf(rows)), summaryText(countsOf(rows.slice(0, 1)))]).toEqual(["4 things, 1 lent out", "1 thing"]);
  });
  it("finds the one a name means, or says which ones it could be", () => {
    expect(findByName(list, "drill").name).toBe("Drill");
    expect(findByName(list, "bosch kuhl").name).toBe("Kühlschrank");
    expect(findByName(list, "press").name).toBe("Drill press");
    expect(reason(() => findByName(list, "dri"))).toBe("Several things fit “dri”: “Drill” (Garage), “Old drill” (garage). Say which one.");
    expect(reason(() => findByName(list, "piano"))).toBe("There is nothing called “piano”.");
    expect(reason(() => findByName([], "piano"))).toContain("Nothing is written down yet");
    expect(reason(() => findByName(list, undefined))).toBe("Say which thing, by its name.");
  });
});

describe("coming up", () => {
  const texts = (...list: Thing[]) => coming(list.map((t) => rowOf(t, TODAY)), TODAY).map((c) => `${c.name}: ${c.text}`);
  it("lists returns within 14 days, warranties within 60 and loans that are due, soonest first", () => {
    expect(texts(
      thing("In 60", { warrantyUntil: addDays(TODAY, 60) }), thing("In 61", { warrantyUntil: addDays(TODAY, 61) }), thing("In 14", { returnUntil: addDays(TODAY, 14) }), thing("In 15", { returnUntil: addDays(TODAY, 15) }),
      thing("Today", { returnUntil: TODAY }), thing("Over", { returnUntil: addDays(TODAY, -1), warrantyUntil: addDays(TODAY, -1) }), { ...thing("Sold", { warrantyUntil: TODAY }), gone: TODAY },
      lend(thing("Late"), { to: "Ana", since: "2026-12-01", back: "2026-12-20" }, false, TODAY), lend(thing("Later"), { to: "Ana", back: "2026-12-25" }, false, TODAY),
    )).toEqual(["Late: Was due back from Ana on 20 Dec", "Today: Return by today", "In 14: Return by 7 Jan", "In 60: Warranty ends 22 Feb"]);
  });
  it("can say two things about one thing", () => {
    expect(texts(thing("Boots", { returnUntil: "2026-12-30", warrantyUntil: "2027-01-30" }))).toEqual(["Boots: Return by 30 Dec", "Boots: Warranty ends 30 Jan"]);
  });
});

describe("the list for the insurance", () => {
  const list = [
    thing("Sofa", { place: "Living room", price: 799 }), thing("Fridge", { place: "Kitchen", maker: "Bosch", model: "K1", serial: "S-1", bought: "2025-03-01", from: "Currys", price: 449.5, warrantyMonths: 24 }),
    thing("Kettle", { place: "kitchen", price: 0.5 }), thing("Ring"), { ...thing("TV", { price: 1000 }), gone: TODAY },
  ];
  it("adds up by place, without what is sold or has no price", () => {
    const r = insuranceList(list, "EUR", TODAY);
    expect(r).toMatchObject({ total: 1249, count: 4, unpriced: 1 });
    expect(r.places.map((p) => [p.place, p.total, p.rows.map((x) => x.name)])).toEqual([["Kitchen", 450, ["Fridge", "Kettle"]], ["Living room", 799, ["Sofa"]], ["No place given", 0, ["Ring"]]]);
    expect(r.text.split("\n")).toEqual([
      "Belongings, 24 December 2026", "Total: €1,249.00 (1 without a price)", "", "Kitchen: €450.00",
      "- Fridge, Bosch K1; serial number S-1; bought 1 March 2025 from Currys; €449.50", "- Kettle; €0.50", "", "Living room: €799.00", "- Sofa; €799.00", "", "No place given: no price", "- Ring",
    ]);
  });
  it("gives a spreadsheet that cannot run what a person typed", () => {
    const { csv } = insuranceList([thing('=HYPERLINK("x")', { place: "+1", serial: "-2", maker: "@a", model: " =1", price: 1.5 }), thing("A, \"B\"")], "EUR", TODAY);
    const [head, risky, plain] = csv.split("\r\n");
    expect(head).toContain('"Name","Place","Maker"');
    expect(risky).toBe(`"'=HYPERLINK(""x"")","'+1","'@a","'=1","'-2",,"",1.50,EUR,`);
    expect(plain).toBe('"A, ""B""","","","","",,"",,,');
  });
  it("holds for an empty list and for a full one", () => {
    expect(insuranceList([], "EUR", TODAY)).toMatchObject({ total: 0, count: 0, places: [] });
    const full = Array.from({ length: THINGS_MAX }, (_, i) => thing(`Thing ${i}`, { price: 999_999_999.99, place: `Room ${i % 9}` }));
    expect(insuranceList(full, "EUR", TODAY).total).toBe(999_999_999_990);
  });
});

describe("pictures", () => {
  it("are JPEG only, and small", () => {
    const jpeg = (n: number) => `data:image/jpeg;base64,/9j/${"A".repeat(n)}`;
    expect([isPhoto(jpeg(100), THUMB_MAX), isPhoto(jpeg(THUMB_MAX), THUMB_MAX), isPhoto("data:image/png;base64,iVBO", URL_MAX), isPhoto("https://example.com/a.jpg", URL_MAX), isPhoto(7, URL_MAX)]).toEqual([true, false, false, false, false]);
    // A stored value holds at most 1 MB: a photo and its small square always fit.
    expect(URL_MAX + THUMB_MAX).toBeLessThan(PHOTO_BYTES * 1.5);
  });
});
