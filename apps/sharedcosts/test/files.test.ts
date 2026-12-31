import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { groupNameOf } from "../src/files";
import worker, { type Actions, type Undo } from "../src/worker";
import { spendingBeside } from "./neighbour";
import { mismatch } from "./schema";

let host: ReturnType<typeof createTestHost>, restore: () => void;
const start = () => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); };
beforeEach(start);
afterEach(() => restore());

async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  host.clock.advance(5);
  const out = await host.run<Actions[K]["output"]>(worker, action, input);
  expect(mismatch(out, manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
type In = Actions["sharedcosts.import.v1"]["input"];
const look = (text: string, x: Partial<In> = {}) => run("sharedcosts.import.preview.v1", { text, name: "goa-trip_2026-12-24_export.csv", ...x });
const bring = (text: string, x: Partial<In> = {}) => run("sharedcosts.import.v1", { text, name: "goa-trip_2026-12-24_export.csv", ...x });
const undo = (u: Undo | undefined) => host.run<{ message: string }>(worker, u?.action ?? "", u?.input);
const full = (group?: string) => run("sharedcosts.costs.list.v1", { ...(group ? { group } : {}), limit: 5000 });
const balances = async (group?: string) => Object.fromEntries((await full(group)).people.map((p) => [p.name, p.balance]));
const groups = async () => (await run("sharedcosts.groups.list.v1", {})).groups.map((g) => g.name);
/** Everything about the entries but their ids and moments. */
const kept = async (group?: string) => (await full(group)).entries.map(({ id: _id, ...e }) => e);

// The shape of a group's export from Splitwise, from memory of it: a blank line under the names, and the totals last.
const HEAD = "Date,Description,Category,Cost,Currency,Sam Lee,Ana,Ben\n\n";
const SPLITWISE = `${HEAD}2026-12-01,Dinner,Dining out,100.00,EUR,66.66,-33.33,-33.33
2026-12-02,"Taxi, airport",Taxi,30.00,EUR,-10.00,20.00,-10.00
2026-12-03,Ana paid Sam L.,Payment,20.00,EUR,-20.00,20.00,0.00
2026-12-04,Gift for Ben,General,25.50,EUR,25.50,0.00,-25.50
2026-12-05,Tickets for Ben,General,40.00,EUR,15.00,25.00,-40.00

2026-12-24,Total balance, , ,EUR,77.16,31.67,-108.83
`;

describe("a Splitwise export", () => {
  it("asks which one is you, then gives the same balances to the cent, in a group named after the file", async () => {
    expect(await look(SPLITWISE)).toMatchObject({ adds: 0, me: -1, people: ["Sam Lee", "Ana", "Ben"], message: "Choose which one is you." });
    await expect(bring(SPLITWISE)).rejects.toThrow("Say which of the people in the file is you.");
    const p = await look(SPLITWISE, { me: 0 });
    expect(p).toMatchObject({ adds: 5, message: "4 costs and 1 payment to add, €195.50 in all.", leftOut: 0, target: "new" });
    expect(p.notes).toEqual(["The new group is called “Goa trip”. You can change that afterwards.", "The balances come out the same as in the file, to the cent.", "Splitwise's file does not name who paid. A cost counts as paid by the person who gets money back for it.", "Categories do not come along."]);
    expect(p.sample[0]).toEqual(["Dinner", "1 December", "You paid", "€100"]);
    const r = await bring(SPLITWISE, { me: 0 });
    expect(r).toMatchObject({ added: 5, message: "Added 4 costs and 1 payment to a new group, Goa trip.", group: { name: "Goa trip" } });
    expect(await balances()).toEqual({ Me: 77.16, Ana: 31.67, Ben: -108.83 });
    const entries = (await kept()).reverse();
    // The extra cent is where Splitwise put it, so the shares are kept as amounts. Where equal shares give the same, they are equal.
    expect(entries[0]).toMatchObject({ what: "Dinner", amount: 100, split: "amounts" });
    expect(entries[1]).toMatchObject({ what: "Taxi, airport", amount: 30, split: "equally", paid: [{ person: "Ana" }] });
    expect(entries[2]).toMatchObject({ kind: "payment", from: "Ana", to: "Me", amount: 20 });
    // Ben owes all of it, and two paid: each of them exactly what came back to them.
    expect(entries[4]).toMatchObject({ what: "Tickets for Ben", paid: [{ person: "Me", amount: 15 }, { person: "Ana", amount: 25 }] });
  });
  it("says where a damaged file stops, and does not promise the same balances then", async () => {
    const p = await look(SPLITWISE.replace('"Taxi, airport"', '"Taxi'), { me: 0 });
    expect(p).toMatchObject({ adds: 1, leftOut: 0 });
    expect(p.notes).toContain("The file could be read only up to row 4: a quotation mark there never closes, so nothing from that row on is here. Get the file again, or take that mark out, and choose it once more.");
    expect(p.notes).toContain("What is left out changes who owes whom, so the balances will not be the same as in the file.");
    await expect(look(`${HEAD}2026-12-01,"Dinner,Dining out,100.00,EUR,66.66,-33.33,-33.33\n`, { me: 0 })).rejects.toThrow("only up to row 3");
  });
  it("says how it reads days that fit two ways, by where its money is used", async () => {
    const file = (code: string) => `${HEAD}02/03/2026,Dinner,Dining out,100.00,${code},50.00,-50.00,0.00\n`;
    const eur = await look(file("EUR"), { me: 0 }), usd = await look(file("USD"), { me: 0 });
    expect([eur.sample[0]?.[1], usd.sample[0]?.[1]]).toEqual(["2 March", "3 February"]);
    expect([eur.notes.at(-1), usd.notes.at(-1)]).toEqual(["The day 02/03/2026 is read as 2 March. If that is wrong, write the days in the file like 2026-12-24 first.", "The day 02/03/2026 is read as 3 February. If that is wrong, write the days in the file like 2026-12-24 first."]);
    expect((await look(SPLITWISE, { me: 0 })).notes.join()).not.toContain("is read as");
  });
  it("leaves out what the file does not settle, says why, and that the balances differ", async () => {
    const p = await look(`${HEAD}2026-12-01,Shared dinner,Dining out,90.00,EUR,10.00,20.00,-30.00
2026-12-02,Own lunch,Dining out,12.00,EUR,0.00,0.00,0.00
2026-12-02,Boat,General,50.00,USD,25.00,-25.00,0.00
2026-12-03,Broken,General,50.00,EUR,25.00,-20.00,0.00
2026-12-03,Too much,General,10.00,EUR,25.00,-25.00,0.00
soon,Later,General,10.00,EUR,5.00,-5.00,0.00
2026-12-03,Fine,General,10.00,EUR,5.00,-5.00,0.00
2026-12-24,Total balance, , ,EUR,1.00,-1.00,0.00
`, { me: 0 });
    expect(p).toMatchObject({ adds: 1, leftOut: 6 });
    expect(p.leftRows.map((r) => [r.line, r.text, r.reason])).toEqual([
      [8, "Later", "has a date that was not understood"], [3, "Shared dinner", "was paid by several people, and the file does not say how much each one paid"], [4, "Own lunch", "changes nobody's balance, and the file does not say who paid"],
      [5, "Boat", "is in another currency than the group"], [6, "Broken", "does not add up"], [7, "Too much", "does not add up"],
    ]);
    expect(p.notes).toContain("What is left out changes who owes whom, so the balances will not be the same as in the file.");
  });
  it("says when the file's own totals do not fit its rows", async () => {
    expect((await look(SPLITWISE.replace("77.16", "70.00"), { me: 0 })).notes.join(" ")).toContain("The totals at the end of the file are not what its own rows add up to.");
    expect((await look(SPLITWISE, { me: 0 })).notes.join(" ")).not.toContain("totals at the end");
  });
  it("reads column names in another language by their places", async () => {
    expect(await look(SPLITWISE.replace("Date,Description,Category,Cost,Currency", "Fecha,Descripción,Categoría,Coste,Moneda"), { me: 0 })).toMatchObject({ adds: 5, people: ["Sam Lee", "Ana", "Ben"] });
  });
  it("adds only what is new to the group it came from, and people it does not have", async () => {
    await bring(SPLITWISE, { me: 0 });
    const again = await look(SPLITWISE, { me: 0 });
    expect(again).toMatchObject({ adds: 0, leftOut: 0, notes: ["5 are already here, so they are not added again."] });
    expect(again.target).not.toBe("new");
    const more = "Date,Description,Category,Cost,Currency,Sam Lee,Ana,Ben,Dan\n\n2026-12-01,Dinner,Dining out,100.00,EUR,66.66,-33.33,-33.33,0.00\n2026-12-08,Beach,General,10.00,EUR,0.00,-5.00,0.00,5.00\n2026-12-08,Beach,General,10.00,EUR,0.00,-5.00,0.00,5.00\n", target = again.target;
    const p = await look(more, { me: 0, target });
    expect(p).toMatchObject({ adds: 2 });
    expect(p.notes).toContain("New in “Goa trip”: Dan.");
    await bring(more, { me: 0, target });
    expect(await balances()).toEqual({ Me: 77.16, Ana: 21.67, Ben: -108.83, Dan: 10 });
  });
  it("keeps every balance for hundreds of made-up costs", async () => {
    let seed = 7;
    const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const names = ["Sam", "Ana", "Ben", "Carla", "Dan"], sums = names.map(() => 0), rows: string[] = [];
    for (let i = 0; i < 400; i++) {
      const cost = 1 + rnd(50_000), payer = rnd(5), nets = names.map(() => 0), among = names.map((_, k) => k).filter(() => rnd(3) > 0);
      let left = cost;
      among.forEach((k, j) => { const part = j === among.length - 1 ? left : Math.min(left, rnd(3) ? Math.floor(cost / among.length) : rnd(cost)); left -= part; nets[k] = (nets[k] ?? 0) - part; });
      if (!among.length) nets[(payer + 1) % 5] = -cost;
      nets[payer] = (nets[payer] ?? 0) + cost;
      if (nets.every((n) => n === 0)) continue;
      nets.forEach((n, k) => { sums[k] = (sums[k] ?? 0) + n; });
      rows.push(`2026-${String(1 + rnd(12)).padStart(2, "0")}-${String(1 + rnd(28)).padStart(2, "0")},Cost ${i},General,${(cost / 100).toFixed(2)},USD,${nets.map((n) => (n / 100).toFixed(2)).join(",")}`);
    }
    const text = `Date,Description,Category,Cost,Currency,${names.join(",")}\n\n${rows.join("\n")}\n\n2026-12-24,Total balance, , ,USD,${sums.map((n) => (n / 100).toFixed(2)).join(",")}\n`;
    const p = await look(text, { me: 2 });
    expect(p).toMatchObject({ adds: rows.length, leftOut: 0 });
    expect(p.notes.join(" ")).toContain("to the cent");
    await bring(text, { me: 2 });
    expect(await balances()).toEqual({ Me: (sums[2] ?? 0) / 100, Sam: (sums[0] ?? 0) / 100, Ana: (sums[1] ?? 0) / 100, Carla: (sums[3] ?? 0) / 100, Dan: (sums[4] ?? 0) / 100 });
    // And out of here and in again, exactly.
    const out = await run("sharedcosts.export.v1", {}), before = await kept();
    restore(); start();
    expect(await bring(out.csv)).toMatchObject({ added: rows.length, leftOut: 0 });
    expect(await kept()).toEqual(before);
  });
});

describe("its own file", () => {
  async function flat() {
    await run("sharedcosts.group.add.v1", { name: "Flat", people: ["=Ana", "Ben", "Carla"], currency: "INR" });
    await run("sharedcosts.person.save.v1", { group: "Flat", person: "Carla", name: "Lee, Carla" });
    const add = (x: Actions["sharedcosts.cost.add.v1"]["input"]) => run("sharedcosts.cost.add.v1", { group: "Flat", date: "2026-12-10", ...x });
    await add({ what: "+Boat", amount: 100, paidBy: "Me", note: "Two\nlines, \"quoted\"" });
    await add({ what: "Rent", amount: 1000.01, paidBy: "Ben", split: "parts", shares: [{ person: "Me", value: 2 }, { person: "Ben", value: 1 }] });
    await add({ what: "Food", amount: 90, paid: [{ person: "Me", amount: 30 }, { person: "Lee, Carla", amount: 60 }], for: ["Me", "=Ana"] });
    await add({ what: "Power", amount: 77.77, paidBy: "=Ana", split: "percent", shares: [{ person: "Me", value: 33.33 }, { person: "Ben", value: 33.33 }, { person: "=Ana", value: 33.33 }] });
    await add({ what: "Hotel", amount: 50, currency: "EUR", rate: "90.55", paidBy: "Me", split: "amounts", shares: [{ person: "Me", value: 20 }, { person: "Ben", value: 30 }] });
    await add({ what: "Bus", amount: 7, currency: "USD", rate: "0.0121", rateOtherWay: true, paidBy: "Ben" });
    await run("sharedcosts.payment.add.v1", { group: "Flat", from: "Ben", to: "Me", amount: 12.5, date: "2026-12-11", note: "Cash" });
  }
  it("comes back exactly: who paid, how it was split, other currencies, payments and the order", async () => {
    await flat();
    const f = await run("sharedcosts.export.v1", {}), before = await kept(), sums = await balances();
    expect(await look(f.csv)).toMatchObject({ adds: 0, me: 0, notes: ["7 are already here, so they are not added again."] });
    restore(); start();
    expect(await bring(f.csv, { name: f.name })).toMatchObject({ added: 7, leftOut: 0, group: { name: "Flat" } });
    expect(await kept()).toEqual(before);
    expect(await balances()).toEqual(sums);
    expect((await full()).people.map((p) => p.name)).toEqual(["Me", "=Ana", "Ben", "Lee, Carla"]);
  });
  it("keeps three decimals when a spreadsheet saved it again with a comma before them", async () => {
    await run("sharedcosts.group.add.v1", { name: "Salmiya", people: ["Ana", "Ben"], currency: "KWD" });
    await run("sharedcosts.cost.add.v1", { what: "Tea", amount: 1.25, paidBy: "Me", date: "2026-12-31" });
    await run("sharedcosts.cost.add.v1", { what: "Rent", amount: 1250, paidBy: "Ana", date: "2027-01-01" });
    const f = await run("sharedcosts.export.v1", {}), sums = await balances(), before = await kept();
    const german = f.csv.replace(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/g, ";").replace(/(\d)\.(\d{3})(?=;)/g, "$1,$2").replace(/^(\d{4})-(\d\d)-(\d\d)/gm, "$3.$2.$1");
    expect(german).toContain("31.12.2026;Cost;\"Tea\";\"Me\";\"Me, Ana, Ben\";1,250;KWD");
    restore(); start();
    expect(await bring(german)).toMatchObject({ added: 2, leftOut: 0 });
    expect([await balances(), await kept()]).toEqual([sums, before]);
  });
  it("brings back the items of a bill, and leaves them out where the file was changed", async () => {
    await flat();
    await run("sharedcosts.cost.add.v1", { what: "Big dinner", amount: 1100, items: [{ what: "Pizza", amount: 600, for: ["Me", "Ben"] }, { what: "Wine", amount: 400, for: ["Lee, Carla"] }] });
    const f = await run("sharedcosts.export.v1", {}), dinner = async () => (await full()).entries.find((e) => e.what === "Big dinner"), was = (await dinner())?.items;
    expect(was).toHaveLength(2);
    restore(); start();
    await bring(f.csv);
    expect((await dinner())?.items).toEqual(was);
    restore(); start();
    await bring(f.csv.replace('""Pizza"",60000', '""Pizza"",10000'));
    expect(await dinner()).toMatchObject({ split: "amounts", amount: 1100 });
    expect((await dinner())?.items).toBeUndefined();
  });
  it("keeps that a cost comes every month, once, whichever months are in the file", async () => {
    await run("sharedcosts.group.add.v1", { name: "Flat", people: ["Ben"], currency: "INR" });
    const rent = await run("sharedcosts.cost.add.v1", { group: "Flat", what: "Rent", amount: 900, date: "2026-10-31", monthly: true });
    await run("sharedcosts.cost.again.v1", { id: rent.entry.id });
    const f = await run("sharedcosts.export.v1", {}), next = async () => (await full()).entries.map((e) => [e.what, e.date, !!e.monthly]);
    expect(await next()).toEqual([["Rent", "2026-11-30", true], ["Rent", "2026-10-31", true]]);
    restore(); start();
    await bring(f.csv);
    expect(await next()).toEqual([["Rent", "2026-11-30", true], ["Rent", "2026-10-31", false]]);
    await run("sharedcosts.cost.again.v1", { id: (await full()).entries[0]?.id ?? "" });
    expect((await next())[0]).toEqual(["Rent", "2026-12-31", true]);
  });
  it("knows the longest names again", async () => {
    const long = "Anastasia Maria Konstantinopoulou-Smiths";
    expect(long).toHaveLength(40);
    await run("sharedcosts.group.add.v1", { name: "Flat", people: [long], currency: "INR" });
    await run("sharedcosts.cost.add.v1", { group: "Flat", what: "Rent", amount: 900, split: "parts", shares: [{ person: "Me", value: 2 }, { person: long, value: 1 }] });
    const f = await run("sharedcosts.export.v1", {});
    expect(await look(f.csv)).toMatchObject({ adds: 0, people: ["Me", long], notes: ["1 is already here, so it is not added again."] });
  });
  it("reads files saved before the last column was there, with the same balances", async () => {
    await flat();
    const f = await run("sharedcosts.export.v1", {}), sums = await balances();
    const old = f.csv.replace(",Kept by Mini\r\n", "\r\n").replace(/,(?:"\{(?:[^"]|"")*\}")?\r\n/g, "\r\n");
    restore(); start();
    const p = await look(old);
    expect(p).toMatchObject({ adds: 6, leftReasons: ["1 row was paid by several people, and the file does not say how much each one paid."] });
    await bring(old);
    const now = await balances(), food = { "Me": 30 - 45, "=Ana": -45, "Lee, Carla": 60 };
    for (const [name, part] of Object.entries(food)) expect((now[name] ?? 0) + part, name).toBeCloseTo(sums[name] ?? 0, 6);
  });
  it("lets another person in the group say who they are", async () => {
    await flat();
    const f = await run("sharedcosts.export.v1", {});
    restore(); start();
    await bring(f.csv, { me: 2 });
    expect((await full()).people.map((p) => p.name)).toEqual(["Me", "Me (file)", "=Ana", "Lee, Carla"]);
  });
  it("keeps how each cost was split and its currency for another person in the group, whoever has the cent left over", async () => {
    await run("sharedcosts.group.add.v1", { name: "Flat", people: ["Ana", "Sam", "Ben"], currency: "EUR" });
    for (let day = 1; day <= 8; day++) await run("sharedcosts.cost.add.v1", { group: "Flat", what: "Power", amount: 10.01 + day / 100, currency: "USD", rate: "0.9", date: `2026-12-0${day}`, category: "home" });
    const f = await run("sharedcosts.export.v1", {}), was = await balances();
    restore(); start();
    await bring(f.csv, { me: 2 });
    const { entries } = await full(), now = { Me: was.Sam, "Me (file)": was.Me, Ana: was.Ana, Ben: was.Ben };
    expect(await balances()).toEqual(now);
    for (const e of entries) expect(e).toMatchObject({ split: "equally", currency: "USD", category: "home" });
    // And another name for a cost moves no cent.
    for (const e of entries) await run("sharedcosts.cost.update.v1", { id: e.id, what: "Electricity" });
    expect(await balances()).toEqual(now);
  });
});

describe("taking an import back", () => {
  it("removes the group it made", async () => {
    const r = await bring(SPLITWISE, { me: 0 });
    expect((await run("sharedcosts.import.last.v1", {})).last).toMatchObject({ id: r.id, group: "Goa trip", count: 5 });
    expect(await undo(r.undo)).toMatchObject({ removed: 5, message: "Took back the group Goa trip with 4 costs and 1 payment." });
    expect(await groups()).toEqual([]);
    await expect(undo(r.undo)).rejects.toThrow("can no longer be taken back");
  });
  it("leaves what was changed since, and what was there before", async () => {
    await run("sharedcosts.group.add.v1", { name: "Goa", people: ["Ana"], currency: "EUR" });
    await run("sharedcosts.cost.add.v1", { group: "Goa", what: "Mine", amount: 10 });
    const target = (await full()).id, r = await bring(SPLITWISE, { me: 0, target });
    const taxi = (await full()).entries.find((e) => e.what === "Taxi, airport");
    await run("sharedcosts.cost.update.v1", { id: taxi?.id ?? "", amount: 60, split: "equally", for: ["Me", "Ana"], paidBy: "Ana" });
    expect((await undo(r.undo)).message).toBe("Took back 3 costs and 1 payment from Goa. 1 you changed or deleted since was left as it is.");
    const g = await full();
    expect(g.entries.map((e) => e.what).sort()).toEqual(["Mine", "Taxi, airport"]);
    // Ben came with the file, and nothing names him any more.
    expect(g.people.map((p) => p.name)).toEqual(["Me", "Ana"]);
    expect(g.people.reduce((n, p) => n + p.balance, 0)).toBe(0);
  });
});

describe("hostile files", () => {
  it("refuses what it does not know, what is too large and what is spread over centuries", async () => {
    await expect(look("name,amount\nA,1")).rejects.toThrow("This is not a file that Shared costs knows.");
    await expect(look("")).rejects.toThrow("This is not a file");
    await expect(look("x".repeat(1_000_001))).rejects.toThrow();
    await expect(look("Date,Description,Category,Cost,Currency,Sam\n2026-12-01,A,B,1,EUR,1")).rejects.toThrow("There are not two people");
    await expect(look(`Date,Description,Category,Cost,Currency,${Array.from({ length: 40 }, (_, i) => `P${i}`).join(",")}\n2026-12-01,A,B,1,EUR,1,-1\n`, { me: 0 })).rejects.toThrow("up to 30 people");
    const rows = Array.from({ length: 450 }, (_, i) => `${1980 + Math.floor(i / 12)}-${String(1 + (i % 12)).padStart(2, "0")}-01,A,B,1.00,EUR,0.50,-0.50`).join("\n");
    await expect(bring(`Date,Description,Category,Cost,Currency,Sam,Ana\n${rows}\n`, { me: 0 })).rejects.toThrow("too many years");
    expect(await groups()).toEqual([]);
  });
  it("keeps names and words as words, and reads its own last column with care", async () => {
    const r = await bring('Date,Description,Category,Cost,Currency,__proto__,<b>Ana</b>,<b>Ana</b>\n2026-12-01,"<img src=x onerror=alert(1)>",B,3.00,EUR,2.00,-1.00,-1.00\n2026-12-01,"=1+1",B,99999999999999999999,EUR,2.00,-1.00,-1.00\n', { me: 1 });
    expect(r).toMatchObject({ added: 1, leftOut: 1 });
    expect((await full()).people.map((p) => p.name)).toEqual(["Me", "__proto__", "<b>Ana</b> 2"]);
    for (const cell of ['{"paid":[["Ana",300]],"split":"equally","of":[["Me",1]]}', '{"paid":[["__proto__",1]],"split":"constructor","of":[]}', "[", '{"paid":5,"of":{},"split":"parts"}']) {
      const own = `Date,Kind,What,Paid by,For,Amount,Currency,Amount as paid,Currency as paid,Rate,Note,Me,Ana,Kept by Mini\n2026-12-01,Cost,Bus,Me,"Me, Ana",3.00,EUR,,,,,1.50,-1.50,"${cell.replaceAll('"', '""')}"\n`;
      expect(await look(own, { target: "new" }), cell).toMatchObject({ adds: 1, sample: [["Bus", "1 December", "You paid", "€3"]] });
    }
  });
  it("brings in a full group in good time", async () => {
    const rows = Array.from({ length: 5200 }, (_, i) => `2026-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")},Cost ${i},General,3.00,EUR,2.00,-1.00,-1.00`).join("\n"), began = performance.now();
    expect(await bring(`Date,Description,Category,Cost,Currency,Sam,Ana,Ben\n${rows}\n`, { me: 0 })).toMatchObject({ added: 5000, leftOut: 200 });
    expect(await balances()).toEqual({ Me: 10_000, Ana: -5000, Ben: -5000 });
    expect(performance.now() - began).toBeLessThan(15_000);
  });
  it("names a group after its file", () => {
    expect(["goa-trip_2026-12-24_export.csv", "shared-costs.csv", ".csv", "flat (2).csv"].map((n) => groupNameOf(n, 60))).toEqual(["Goa trip", "Shared costs", "Shared costs", "Flat"]);
  });
});

describe("beside a team and Spending", () => {
  const share = (id: string) => host.kv.set(`group:${id}`, { ...(host.kv.get(`group:${id}`) as object), team: { scope: "w:1", project: "", place: "Mini HQ", by: { id: "u1", name: "Asha" }, self: "u1" } });
  it("offers no group that a team shares, and leaves an import in one that is shared since", async () => {
    const r = await bring(SPLITWISE, { me: 0 }), id = r.group?.id ?? "", before = [...host.kv.keys()].sort();
    share(id);
    const p = await look(SPLITWISE, { me: 0, target: id });
    expect([p.target, p.targets.map((t) => t.value)]).toEqual(["new", ["new"]]);
    await expect(undo(r.undo)).rejects.toThrow("“Goa trip” is shared with Mini HQ now, so what came from goa-trip_2026-12-24_export.csv stays.");
    expect([...host.kv.keys()].sort()).toEqual(before);
    expect((await run("sharedcosts.import.last.v1", {})).last).toMatchObject({ count: 5 });
  });
  it("keeps a group it made once the person gave it another name or a trip", async () => {
    const r = await bring(SPLITWISE, { me: 0 });
    await run("sharedcosts.group.update.v1", { group: r.group?.id ?? "", name: "Our Goa" });
    expect((await undo(r.undo)).message).toBe("Took back 4 costs and 1 payment from Our Goa.");
    expect(await groups()).toEqual(["Our Goa"]);
  });
  it("takes the shares that went into Spending out again, and says when one stays", async () => {
    const spending = spendingBeside("EUR");
    restore(); host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), actions: spending.actions }); restore = host.clock.install();
    const r = await bring(SPLITWISE, { me: 0 }), costs = (await full()).entries.filter((e) => e.kind === "cost" && ["Dinner", "Taxi, airport"].includes(e.what));
    for (const e of costs) await run("sharedcosts.spending.set.v1", { id: e.id });
    expect(await spending.rows()).toHaveLength(2);
    const [one] = await spending.entries();
    await spending.run("spending.update.v1", { id: one?.id, amount: 1 });
    expect(await undo(r.undo)).toEqual({ removed: 5, deletedGroup: r.group?.id, message: "Took back the group Goa trip with 4 costs and 1 payment. Your share stays in Spending, because you changed it there. Your share is taken out of Spending too." });
    expect(await spending.rows()).toHaveLength(1);
  });
  it("keeps a person whom a bill added since still names, also for something so cheap that no cent of it is theirs", async () => {
    const { group } = await run("sharedcosts.group.add.v1", { name: "Goa", people: ["Ana"], currency: "EUR" });
    const r = await bring(SPLITWISE, { me: 0, target: group.id }), sweet = await run("sharedcosts.cost.add.v1", { group: group.id, what: "Sweets", amount: 0.02, items: [{ what: "One", amount: 0.02, for: ["Me", "Ana", "Ben"] }] });
    expect(sweet.entry.shares).toHaveLength(2);
    await undo(r.undo);
    expect((await full(group.id)).entries).toEqual([expect.objectContaining({ what: "Sweets", items: sweet.entry.items })]);
  });
  it("keeps a person that a deleted cost still needs", async () => {
    const r = await bring(SPLITWISE, { me: 0 }), group = r.group?.id ?? "";
    await run("sharedcosts.cost.add.v1", { group, what: "Ours", amount: 10 });
    const mine = await run("sharedcosts.cost.add.v1", { group, what: "Late", amount: 9, for: ["Ben", "Ana"] });
    await run("sharedcosts.cost.update.v1", { id: (await full()).entries.find((e) => e.what === "Ours")?.id ?? "", for: ["Ana", "Me"] });
    const gone = await run("sharedcosts.entry.delete.v1", { id: mine.entry.id });
    await undo(r.undo);
    await undo(gone.undo);
    expect((await full()).entries.map((e) => e.what).sort()).toEqual(["Late", "Ours"]);
  });
});
