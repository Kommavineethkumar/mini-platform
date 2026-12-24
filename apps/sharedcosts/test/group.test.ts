import { describe, expect, it } from "vitest";
import { explain, groupOut, summary, toCsv } from "../src/answers";
import { changedFields, type CostFields, costFrom, fieldsOf, paymentFrom } from "../src/costs";
import { addDays } from "../src/days";
import { balancesOf, type Cost, effectsOf, type Entry, find, type Group, nameProblem, NO_SUMS, readEntry, readGroup, readMonth, settleDay, splitNames, type Split, sumsOf, worthOf } from "../src/group";
import { plainMoney } from "../src/money";
import { settle } from "../src/split";
import { beyondWords, budgetWords, costSentence, forWords, foundWords, otherWords, type Say, settleWords, wentOver } from "../src/words";

const TODAY = "2026-12-20";
const say: Say = (n, code) => plainMoney(n, code);
const group = (names = ["Ana", "Ben", "Carla"], currency = "INR"): Group => ({
  id: "g_1", name: "Goa", currency, months: [], changed: 0, sums: NO_SUMS,
  people: [{ id: "me", name: "Me", me: true }, ...names.map((name) => ({ id: name.toLowerCase(), name }))],
});
const G = group();
let made = 0;
const cost = (f: CostFields, g = G): Cost => { const r = costFrom({ what: "Dinner", ...f }, g, TODAY, { id: `c${++made}`, at: made }); if ("help" in r) throw new Error(r.help); return r.ok; };
const help = (f: CostFields, g = G): string => { const r = costFrom({ what: "Dinner", amount: 100, ...f }, g, TODAY, { id: "x", at: 0 }); return "help" in r ? `${r.at}: ${r.help}` : "it went through"; };
const parts = (c: Cost, g = G): Record<string, number> => Object.fromEntries(effectsOf(c, g.currency).filter((x) => x.part).map((x) => [x.person, x.part]));

function dice(seed: number): (below: number) => number {
  let s = seed;
  return (below) => { s = (s * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((s / 2_147_483_648) * below); };
}

describe("a cost from what was typed", () => {
  it("is paid by me and for everyone, today, unless it says otherwise", () => {
    expect(cost({ amount: "1,250" })).toMatchObject({ what: "Dinner", amount: 125000, date: TODAY, paid: [["me", 125000]], split: "equally", of: [["me", 1], ["ana", 1], ["ben", 1], ["carla", 1]] });
    expect(cost({ amount: 90, paidBy: "ana", for: ["Ben", "me"] })).toMatchObject({ paid: [["ana", 9000]], of: [["me", 1], ["ben", 1]] });
  });
  it("splits by parts, by exact amounts and by percent", () => {
    expect(parts(cost({ amount: 100, split: "parts", shares: [{ person: "Ana", value: 2 }, { person: "Ben", value: "1" }, { person: "Me", value: "" }] }))).toEqual({ ana: 6667, ben: 3333 });
    expect(parts(cost({ amount: 100, split: "amounts", shares: [{ person: "Ana", value: "70.01" }, { person: "Ben", value: 29.99 }] }))).toEqual({ ana: 7001, ben: 2999 });
    expect(parts(cost({ amount: 200, split: "percent", shares: [{ person: "Ana", value: 12.5 }, { person: "Ben", value: "87,5%" }] }))).toEqual({ ana: 2500, ben: 17500 });
  });
  it("takes a third each as people type it", () => {
    const c = cost({ amount: 100, split: "percent", shares: ["Me", "Ana", "Ben"].map((person) => ({ person, value: "33.33" })) });
    expect(Object.values(parts(c)).sort()).toEqual([3333, 3333, 3334]);
  });
  it.each<[CostFields, string]>([
    [{ amount: "" }, "amount: Type the amount as a number, like 12.50."],
    [{ amount: undefined }, "amount: Type the amount."],
    [{ amount: 0 }, "amount: Type an amount above 0."],
    [{ what: "  " }, "what: Write what it was for, like dinner."],
    [{ what: "x".repeat(121) }, "what: What it was for can be up to 120 characters."],
    [{ date: "2026-02-30" }, "date: Choose a real day, written like 2026-12-03."],
    [{ paidBy: "Dan" }, "paid: There is no “Dan” in the group. In it are: Me, Ana, Ben, Carla."],
    [{ paid: [{ person: "Ana", amount: 60 }, { person: "Ben", amount: 30 }] }, "paid: What was paid adds up to ₹90. ₹10 of ₹100 is missing."],
    [{ paid: [{ person: "Ana", amount: 60 }, { person: "Ana", amount: 40 }] }, "paid: Ana is given twice."],
    [{ for: [] }, "for: Choose at least one person it was for."],
    [{ split: "parts", shares: [{ person: "Ana", value: "" }] }, "for: Give at least one person a part."],
    [{ split: "parts", shares: [{ person: "Ana", value: 1.5 }] }, "for: Parts are whole numbers, like 2 for a couple and 1 for one person."],
    [{ split: "amounts", shares: [{ person: "Ana", value: 120 }] }, "for: The amounts add up to ₹120. That is ₹20 more than ₹100."],
    [{ split: "percent", shares: [{ person: "Ana", value: 90 }] }, "for: The percents add up to 90. They need to add up to 100."],
    [{ split: "percent", shares: [{ person: "Ana", value: "ten" }] }, "for: Type each percent as a number with at most two decimals, like 33.33."],
    [{ currency: "EUR" }, "rate: Type the rate: how much INR is 1 EUR. Shared costs never looks one up."],
    [{ currency: "EURO", rate: 1 }, "rate: The currency is a three-letter code in use today, like INR, EUR or USD."],
    [{ currency: "VND", rate: "0.00001" }, "rate: At that rate the cost is less than the smallest amount in INR. Check the rate."],
  ])("%j is answered with what to change", (f, words) => { expect(help(f)).toBe(words); });
  it("comes back the same from its own fields, however it is split", () => {
    const all: CostFields[] = [
      { amount: 100.01, note: "with tip" }, { amount: 100, for: ["Ana"] }, { amount: 100, paid: [{ person: "Ana", amount: 33.33 }, { person: "Me", amount: 66.67 }] },
      { amount: 100, split: "parts", shares: [{ person: "Ana", value: 3 }] }, { amount: 100, split: "percent", shares: [{ person: "Ana", value: 33.34 }, { person: "Ben", value: 66.66 }] },
      { amount: 1000, currency: "JPY", rate: "1.75", rateOtherWay: true, split: "amounts", shares: [{ person: "Ana", value: 400 }, { person: "Ben", value: 600 }] },
    ];
    for (const f of all) { const c = cost(f), again = costFrom(fieldsOf(c, "INR"), G, TODAY, { id: c.id, at: c.at }); expect(again).toEqual({ ok: c }); }
  });
  it("lets a changed field take away what it replaces", () => {
    const was = fieldsOf(cost({ amount: 100, paid: [{ person: "Ana", amount: 50 }, { person: "Ben", amount: 50 }], split: "parts", shares: [{ person: "Ana", value: 1 }] }), "INR");
    expect(cost(changedFields(was, { paidBy: "Me", for: ["Ben"] }))).toMatchObject({ paid: [["me", 10000]], split: "equally", of: [["ben", 1]] });
    expect(cost(changedFields(was, { what: "Lunch" }))).toMatchObject({ what: "Lunch", split: "parts" });
  });
});

describe("a bill by who had what", () => {
  const bill: CostFields = { amount: 1100, items: [{ what: "Pizza", amount: 600, for: ["Me", "Ana"] }, { what: "Wine", amount: "400", for: ["Ben"] }] };
  it("shares what is on top, like tax and a tip, by how much each had", () => {
    const c = cost(bill);
    expect(parts(c)).toEqual({ me: 33000, ana: 33000, ben: 44000 });
    expect(c).toMatchObject({ split: "amounts", items: [{ what: "Pizza", amount: 60000, for: ["me", "ana"] }, { what: "Wine", amount: 40000, for: ["ben"] }] });
    expect(parts(cost({ ...bill, amount: 500 }))).toEqual({ me: 15000, ana: 15000, ben: 20000 });
    expect(beyondWords(c.items ?? [], c.amount, "INR", plainMoney)).toBe("The bill is ₹100 more than the items, like tax or a tip. That is shared by how much each had.");
    expect(beyondWords(c.items ?? [], 90000, "INR", plainMoney)).toBe("The bill is ₹100 less than the items, like a discount. That is taken off by how much each had.");
    expect(beyondWords(c.items ?? [], 100000, "INR", plainMoney)).toBe("");
  });
  it("always adds up to the bill, whatever is on it, and is read back as it was kept", () => {
    const roll = dice(5), g = group(["Ana", "Ben", "Carla", "Dev"]);
    for (let n = 0; n < 300; n++) {
      const items = Array.from({ length: 1 + roll(7) }, (_, i) => ({ what: `I${i}`, amount: (1 + roll(20_000)) / 100, for: g.people.map((p) => p.id).filter(() => roll(2)) })).filter((i) => i.for.length);
      if (!items.length) continue;
      const c = cost({ amount: (1 + roll(90_000)) / 100, items }, g);
      expect(c.of.reduce((x, [, y]) => x + y, 0)).toBe(c.amount);
      expect(readEntry(JSON.parse(JSON.stringify(c)), g.people)).toEqual(c);
      expect(costFrom(fieldsOf(c, "INR"), g, TODAY, { id: c.id, at: c.at })).toEqual({ ok: c });
    }
  });
  it("is for everyone where nobody is named, and passes over rows with nothing in them", () => {
    expect(cost({ amount: 100, items: [{ what: "", amount: "", for: [] }, { amount: 100 }] })).toMatchObject({ items: [{ what: "Item 2", amount: 10000, for: ["me", "ana", "ben", "carla"] }] });
  });
  it.each<[CostFields, string]>([
    [{ items: [] }, "item.0: Add what was on the bill, and who had it."],
    [{ items: [{ what: "Tea", amount: 5, for: ["Me"] }, { what: "Cake", for: ["Me"] }] }, "item.1: Type what Cake cost."],
    [{ items: [{ what: "Tea", amount: 5, for: [] }] }, "item.0: Choose who had Tea."],
    [{ items: [{ what: "Tea", amount: 5, for: ["Zoe"] }] }, "item.0: There is no “Zoe” in the group. In it are: Me, Ana, Ben, Carla."],
    [{ items: [{ amount: 5 }], for: ["Ana"] }, "for: Give items alone, without for, split or shares."],
    [{ items: Array.from({ length: 41 }, () => ({ amount: 1 })) }, "for: A bill can have up to 40 items."],
  ])("%j is answered with what to change", (f, words) => { expect(help(f)).toBe(words); });
  it("is worked out again when only the total changes, and goes when it is split another way", () => {
    const was = fieldsOf(cost(bill), "INR");
    expect(parts(cost(changedFields(was, { amount: 2000 })))).toEqual({ me: 60000, ana: 60000, ben: 80000 });
    for (const now of [{ for: ["Ana"] }, { split: "equally" }, { split: "parts", shares: [{ person: "Ana", value: 1 }] }] satisfies CostFields[]) expect(cost(changedFields(was, now)).items).toBeUndefined();
    expect(cost(changedFields(fieldsOf(cost({ amount: 100, for: ["Ana"] }), "INR"), { items: bill.items })).items).toHaveLength(2);
  });
  it("loses its items, and nothing else, once an older version has changed how it is split", () => {
    const c = cost(bill), { items: _items, ...plain } = c, changed = { ...c, of: [["me", 50000], ["ben", 60000]] as const };
    expect(readEntry(changed, G.people)).toEqual({ ...plain, of: changed.of });
    expect(readEntry({ ...c, items: [{ what: "Pizza", amount: -1, for: ["me"] }] }, G.people)).toEqual(plain);
    expect(readEntry({ ...c, items: "all of it" }, G.people)).toEqual(plain);
  });
});

describe("another currency", () => {
  const c = cost({ amount: 50, currency: "eur", rate: "90.5", paid: [{ person: "Ana", amount: 20 }, { person: "Me", amount: 30 }], for: ["Me", "Ana", "Ben"] });
  it("keeps the amount as paid and what it comes to, both exact", () => {
    expect(c).toMatchObject({ amount: 5000, other: { currency: "EUR", rate: "90.5" } });
    expect(worthOf(c, "INR")).toBe(452500);
    const effects = effectsOf(c, "INR");
    expect(effects.reduce((n, x) => n + x.paid, 0)).toBe(452500);
    expect(effects.reduce((n, x) => n + x.part, 0)).toBe(452500);
    expect(effects.find((x) => x.person === "ana")?.paid).toBe(181000);
    expect(otherWords({ ...c, ...c.other }, "INR", say)).toBe("€50, 1 EUR = 90.5 INR");
  });
  it("takes the rate the other way round", () => {
    const y = cost({ amount: 5000, currency: "JPY", rate: 163, rateOtherWay: true }, group(["Ana"], "EUR"));
    expect(worthOf(y, "EUR")).toBe(3067);
    expect(otherWords({ ...y, ...y.other }, "EUR", say)).toBe("¥5,000, 1 EUR = 163 JPY");
  });
});

describe("the sentence under the form", () => {
  const words = (f: CostFields): string => costSentence(cost(f), G, say);
  it("says what each pays and who gets back what", () => {
    expect(words({ amount: 1250, paidBy: "Ana" })).toBe("Each pays ₹312.50; Ana gets back ₹937.50.");
    expect(words({ amount: 1250 })).toBe("Each pays ₹312.50; you get back ₹937.50.");
    expect(words({ amount: 100, for: ["Me", "Ana", "Ben"], paidBy: "Carla" })).toBe("Each pays ₹33.33 or ₹33.34; Carla gets back ₹100.");
    expect(words({ amount: 100, for: ["Ana"], paidBy: "Ben" })).toBe("Ben gets back ₹100.");
    expect(words({ amount: 100, for: ["Ana"], paidBy: "Ana" })).toBe("Everyone here paid their own part, so nobody owes anything.");
    expect(words({ amount: 100, paid: [{ person: "Ana", amount: 90 }, { person: "Ben", amount: 10 }], for: ["Ana", "Ben"] })).toBe("Each pays ₹50; Ana gets back ₹40; Ben owes ₹40.");
  });
  it("names up to three people, and counts more", () => {
    expect(forWords([["me", 1], ["ana", 1]], G.people)).toBe("for you and Ana");
    expect(forWords(G.people.map((p) => [p.id, 1]), G.people)).toBe("for everyone");
    const big = group(["A", "B", "C", "D", "E"]);
    expect(forWords(big.people.slice(0, 4).map((p) => [p.id, 1]), big.people)).toBe("for 4 of 6 people");
  });
});

/** A group with a life: costs of every kind, and payments. */
function life(seed: number, currency: string): { g: Group; entries: Entry[] } {
  const roll = dice(seed), g = group(["Ana", "Ben", "Carla", "Dan", "Eve"].slice(0, 1 + roll(5)), currency), entries: Entry[] = [];
  const some = (): string[] => { const s = g.people.filter(() => roll(2)).map((p) => p.id); return s.length ? s : ["me"]; };
  for (let i = 0; i < 40; i++) {
    const date = addDays(TODAY, -roll(400)), kept = { id: `e${i}`, at: i }, minor = 1 + roll(1_000_000), amount = currency === "JPY" ? minor : currency === "KWD" ? minor / 1000 : minor / 100;
    if (roll(6) === 0) { const r = paymentFrom({ from: "me", to: "ana", amount, date }, g, TODAY, kept); if ("ok" in r) entries.push(r.ok); continue; }
    const split = (["equally", "parts", "percent"] as Split[])[roll(3)], people = some();
    const shares = split === "parts" ? people.map((person) => ({ person, value: 1 + roll(4) })) : people.map((person, k) => ({ person, value: k ? Math.floor(10000 / people.length) / 100 : (10000 - Math.floor(10000 / people.length) * (people.length - 1)) / 100 }));
    const other = roll(4) === 0 && currency !== "USD" ? { currency: "USD", rate: `${1 + roll(200)}.${1 + roll(8)}`, amount: minor / 100 } : { amount };
    const r = costFrom({ what: `Cost ${i}`, ...other, date, paidBy: some()[0], ...(split === "equally" ? { for: people } : { split, shares }) }, g, TODAY, kept);
    if ("ok" in r) entries.push(r.ok); else throw new Error(r.help);
  }
  return { g, entries };
}

describe("balances", () => {
  it("always add up to zero, are explained line by line, and are settled by the payments suggested", () => {
    for (let seed = 1; seed < 60; seed++) for (const currency of ["INR", "JPY", "KWD"]) {
      const { g, entries } = life(seed, currency), balances = balancesOf(g, entries);
      expect(balances.reduce((a, b) => a + b, 0)).toBe(0);
      for (const e of entries) { const x = effectsOf(e, currency), worth = "from" in e ? e.amount : worthOf(e, currency); expect([x.reduce((n, y) => n + y.paid, 0), x.reduce((n, y) => n + y.part, 0)]).toEqual([worth, worth]); }
      const unit = currency === "JPY" ? 1 : currency === "KWD" ? 1000 : 100;
      g.people.forEach((p, i) => {
        const x = explain(g, entries, p);
        expect(Math.round(x.balance * unit)).toBe(balances[i]);
        expect(x.lines.reduce((n, l) => n + Math.round(l.change * unit), 0)).toBe(balances[i]);
        for (const l of x.lines) expect(Math.round(l.paid * unit) - Math.round(l.part * unit)).toBe(Math.round(l.change * unit));
      });
      const paid: Entry[] = settle(balances).map((m, i) => ({ id: `s${i}`, date: TODAY, at: 0, from: g.people[m.from]?.id ?? "", to: g.people[m.to]?.id ?? "", amount: m.amount }));
      expect(balancesOf(g, [...entries, ...paid]).every((n) => n === 0)).toBe(true);
    }
  });
  it("do not change for the ones before when someone joins", () => {
    const entries = [cost({ amount: 100 })], bigger = { ...G, people: [...G.people, { id: "dan", name: "Dan" }] };
    expect(balancesOf(bigger, entries)).toEqual([...balancesOf(G, entries), 0]);
  });
  it("are said in words", () => {
    const out = groupOut(G, [cost({ amount: 100, paidBy: "Ana", for: ["Me", "Ana"] })]);
    expect(out.people.map((p) => p.state)).toEqual(["You owe ₹50", "Ana gets back ₹50", "Ben is even", "Carla is even"]);
    expect(out.payments).toEqual([{ from: "Me", to: "Ana", amount: 50, text: "You pay Ana ₹50" }]);
    expect(out.state).toBe("1 payment to settle");
  });
});

describe("a day to settle up by", () => {
  const by = (day: string, entries: readonly Entry[]): string | undefined => { const g = { ...G, settleBy: day }; return settleDay({ ...g, sums: sumsOf(g, entries) }); };
  const paid = (date: string, amount = 5000): Entry => ({ id: `p${date}${amount}`, date, at: 0, from: "me", to: "ana", amount });
  const dinner = cost({ amount: 100, paidBy: "Ana", for: ["Me", "Ana"], date: "2026-12-10" });
  it("stands until nobody owes anything, also when that is late", () => {
    expect(by("2026-12-31", [])).toBeUndefined();
    expect(by("2026-12-31", [dinner])).toBe("2026-12-31");
    expect(by("2026-12-31", [dinner, paid("2026-12-12", 2000)])).toBe("2026-12-31");
    expect(by("2026-12-15", [dinner, paid("2026-12-12", 2000)])).toBe("2026-12-15");
    expect(by("2026-12-31", [dinner, paid("2026-12-12")])).toBeUndefined();
    expect(settleDay({ sums: sumsOf(G, [dinner]) })).toBeUndefined();
  });
  it("does not come back with a cost after it, once it was met", () => {
    const later = cost({ amount: 60, date: "2027-01-08" });
    expect(by("2026-12-31", [later, dinner, paid("2026-12-30")])).toBeUndefined();
    expect(by("2026-12-31", [later, dinner, paid("2027-01-04")])).toBeUndefined();
    expect(by("2026-12-31", [later, dinner, paid("2027-01-09")])).toBe("2026-12-31");
    expect(by("2027-01-31", [later, dinner, paid("2026-12-30")])).toBe("2027-01-31");
    // Settled on the very day or later, and something new was bought before that day was over.
    const at = (e: Entry, n: number): Entry => ({ ...e, at: n }), tea = (date: string) => cost({ amount: 60, date });
    expect(by("2026-12-31", [at(tea("2026-12-31"), 3), at(paid("2026-12-31"), 2), dinner])).toBeUndefined();
    expect(by("2026-12-31", [at(tea("2027-01-04"), 3), at(paid("2027-01-04"), 2), dinner])).toBeUndefined();
    expect(by("2026-12-31", [at(tea("2026-12-31"), 2), at(paid("2026-12-31"), 3), dinner])).toBe("2026-12-31");
    // Before the day, a new cost is one more to settle by then.
    expect(by("2026-12-31", [cost({ amount: 60, date: "2026-12-20" }), dinner, paid("2026-12-12")])).toBe("2026-12-31");
  });
  it("is said in words, and in the text to take away while something is owed", () => {
    expect(["", TODAY, "2026-12-21", "2026-12-31", "2027-01-05", "2026-12-10"].map((d) => settleWords(d, TODAY))).toEqual(["", "Settle up today", "Settle up by 21 December", "Settle up by 31 December", "Settle up by 5 January 2027", "Was to be settled by 10 December"]);
    const text = (entries: readonly Entry[]): string => { const g = { ...G, settleBy: "2026-12-31" }; return summary({ ...g, sums: sumsOf(g, entries) }, entries, false, "Vin", TODAY); };
    expect(text([dinner])).toBe("Goa\n\nVin pays Ana ₹50\n\nSettle up by 31 December.");
    expect(text([dinner, paid("2026-12-12")])).toBe("Goa\n\nEveryone is even.");
  });
  it("is read only when it is a day", () => {
    expect(readGroup({ ...G, settleBy: "2026-12-31", sums: { ...NO_SUMS, met: true } })).toMatchObject({ settleBy: "2026-12-31", sums: { met: true } });
    for (const settleBy of ["soon", 5, "2026-02-31"]) expect(readGroup({ ...G, settleBy, sums: { ...NO_SUMS, met: 1 } })).toEqual(readGroup(G));
  });
});

describe("texts to take away", () => {
  const entries: Entry[] = [cost({ what: "Boat", amount: 3000, date: "2026-12-18" }), cost({ what: "=HYPERLINK(1)", amount: 20, currency: "EUR", rate: 90, paidBy: "Ben", for: ["Ana"], date: "2026-12-19", note: "+1" }), { id: "p", date: TODAY, at: 99, from: "ana", to: "me", amount: 50000 }];
  it("says who pays whom under the person's own name, and lists the costs when asked", () => {
    expect(summary(G, entries, false, "Vin", TODAY)).toBe("Goa\n\nAna pays Vin ₹1,750\nCarla pays Ben ₹750\nAna pays Ben ₹300");
    const long = summary(G, entries, true, "Vin", TODAY);
    expect(long).toContain("Costs, ₹4,800 in all:\n18 December: Boat, ₹3,000. Vin paid, for everyone\n19 December: =HYPERLINK(1), ₹1,800. Ben paid, for Ana, €20, 1 EUR = 90 INR\n20 December: Ana paid Vin ₹500");
    expect(summary(G, [], true, "Vin", TODAY)).toBe("Goa\n\nNo costs yet.");
  });
  it("exports rows whose columns add up to the balances, with nothing that runs as a formula", () => {
    const csv = toCsv({ ...G, people: G.people.map((p) => (p.id === "ben" ? { ...p, name: "=Ben" } : p)) }, entries);
    const rows = csv.replace("\uFEFF", "").trim().split("\r\n");
    expect(rows[0]).toBe('Date,Kind,What,Paid by,For,Amount,Currency,Amount as paid,Currency as paid,Rate,Note,"Me","Ana","\'=Ben","Carla",Kept by Mini');
    expect(rows[1]).toBe('2026-12-18,Cost,"Boat","Me","Me, Ana, =Ben, Carla",3000.00,INR,,,,"",2250.00,-750.00,-750.00,-750.00,');
    expect(rows[2]).toBe('2026-12-19,Cost,"\'=HYPERLINK(1)","\'=Ben","Ana",1800.00,INR,20.00,EUR,"1 EUR = 90 INR","\'+1",0.00,-1800.00,1800.00,0.00,');
    expect(rows[3]).toBe('2026-12-20,Payment,"","Ana","Me",500.00,INR,,,,"",-500.00,500.00,0.00,0.00,');
  });
});

describe("names", () => {
  it("are told apart, and found by a part that fits only one", () => {
    const people = [{ id: "1", name: "Ana Maria" }, { id: "2", name: "Ana" }, { id: "3", name: "José" }];
    expect(find(people, "ana").map((p) => p.id)).toEqual(["2"]);
    expect(find(people, "maria").map((p) => p.id)).toEqual(["1"]);
    expect(find(people, "JOSE").map((p) => p.id)).toEqual(["3"]);
    expect(find([{ id: "1", name: "Ana B" }, { id: "2", name: "Ana C" }], "Ana")).toHaveLength(2);
    expect(find(people, "")).toEqual([]);
  });
  it("are read from one line", () => {
    expect(splitNames(" Ana,  Ben and Carla;Dan & ana,, ")).toEqual(["Ana", "Ben", "Carla", "Dan"]);
    expect(splitNames("Sandy, Andrew")).toEqual(["Sandy", "Andrew"]);
    expect(splitNames("ana & émile, van der Berg, ana")).toEqual(["Ana", "Émile", "van der Berg"]);
    expect(splitNames("dj4, ben@example.com, अना")).toEqual(["dj4", "ben@example.com", "अना"]);
  });
  it("cannot be empty, too long, mine or taken", () => {
    expect(nameProblem("", [])).toBe("Type a name.");
    expect(nameProblem("me", [])).toContain("You are in the group already");
    expect(nameProblem("ANA", [{ name: "Ana" }])).toBe("Ana is in the group already. Add something to tell them apart, like Ana B.");
    expect(nameProblem("x".repeat(41), [])).toContain("40");
    expect(nameProblem("Dan", [{ name: "Ana" }])).toBeNull();
  });
});

describe("what was stored", () => {
  it("is taken only when it makes sense", () => {
    const e = cost({ amount: 100 });
    expect(readEntry(JSON.parse(JSON.stringify(e)), G.people)).toEqual(e);
    for (const bad of [null, 5, {}, { ...e, amount: 1.5 }, { ...e, amount: -5 }, { ...e, date: "2026-02-31" }, { ...e, paid: [["zoe", 5]] }, { ...e, paid: "me" }, { ...e, of: [] }, { ...e, split: "x" }, { ...e, other: { currency: "EUR", rate: "abc" } }, { id: "p", date: TODAY, amount: 5, from: "me", to: "me" }]) expect(readEntry(bad, G.people), JSON.stringify(bad)).toBeNull();
    expect(readMonth({ v: 1, entries: [e, null, { ...e, date: "2026-11-01" }] }, "2026-12", G.people)).toEqual([e]);
    expect(readMonth("junk", "2026-12", G.people)).toEqual([]);
  });
  it("gives a group with its people, or none", () => {
    for (const bad of [null, [], {}, { ...G, currency: "XX" }, { ...G, people: [] }, { ...G, name: " " }]) expect(readGroup(bad)).toBeNull();
    expect(readGroup({ ...G, months: ["2026-12", "junk", "2026-12"], sums: null, people: [...G.people, { id: "me", name: "Twice", me: true }, null] })).toMatchObject({ months: ["2026-12"], people: G.people, sums: NO_SUMS });
  });
});

describe("a budget", () => {
  it("is said in words, and in the text to take away", () => {
    const say = (m: number): string => `₹${m / 100}`;
    expect([0, 3_200_000, 5_000_000, 5_200_000].map((spent) => budgetWords(spent, 5_000_000, "INR", say))).toEqual(["The budget is ₹50000", "₹32000 of the ₹50000 budget spent, ₹18000 left", "All of the ₹50000 budget is spent", "₹2000 over the ₹50000 budget"]);
    const g = { ...G, budget: 30_000 };
    expect(summary({ ...g, sums: sumsOf(g, [cost({ amount: 200 })]) }, [cost({ amount: 200 })], true, "Vin", TODAY)).toContain("in all:\n");
  });
  it("is said to be over only by the change that did it", () => {
    const at = (left: number) => ({ left, text: `${-left} over` });
    expect([wentOver(undefined, undefined), wentOver(at(5), at(0)), wentOver(at(0), at(-5)), wentOver(at(-5), at(-9)), wentOver(at(-5), at(2))]).toEqual(["", "", " That is 5 over.", "", ""]);
  });
  it("is read only when it is an amount", () => {
    expect(readGroup({ ...G, budget: 500 })).toMatchObject({ budget: 500 });
    for (const budget of [0, -5, 1.5, "500", null]) expect(readGroup({ ...G, budget })).toEqual(readGroup(G));
  });
});

describe("what a search comes to", () => {
  const say: Say = (n, code) => `${n / 100} ${code}`, cost = (value: number, mine: number) => ({ kind: "cost", value, mine }), payment = { kind: "payment", value: 5000, mine: 0 };
  it("adds the costs up with my share, and never a payment", () => {
    expect(foundWords([cost(6000, 2000), cost(2400, 800)], "INR", say, true)).toBe("2 costs found, 84 INR in all. Your share is 28 INR.");
    expect(foundWords([cost(6000, 2000), payment], "INR", say, true)).toBe("1 cost found, 60 INR in all, and 1 payment. Your share is 20 INR.");
    expect(foundWords([payment, payment], "INR", say, true)).toBe("2 payments found.");
  });
  it("says no share to who is not in the group, and nothing where nothing was found", () => {
    expect(foundWords([cost(6000, 0)], "INR", say, false)).toBe("1 cost found, 60 INR in all.");
    expect(foundWords([], "INR", say, true)).toBe("");
  });
});
