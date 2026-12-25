import { describe, expect, it } from "vitest";
import { documentAsk, type Fact } from "../src/core/document/ask";
import { type DocumentRecord, prepareDocument, type Reader, refreshed, typedFigures } from "../src/core/document";
import { dateText, moneyText, numberText, shown } from "../src/core/document/show";
import { at, workOut } from "../src/core/document/work";
import type { ActionInfo } from "../src/core/types";

const NOW = Date.UTC(2026, 11, 24, 12, 35);
const action = (id: string, appName: string, sideEffect: ActionInfo["sideEffect"] = "none"): ActionInfo => ({ id, appId: `dev.mini.${id.split(".")[0]}`, appName, title: id, sideEffect }) as ActionInfo;
const ACTIONS = [action("spending.month.v1", "Spending"), action("bills.list.v1", "Bills"), action("trips.get.v1", "Trips"), action("bills.paid.v1", "Bills", "local"), action("files.read.v1", "Files")];

const world = (): Record<string, unknown> => ({
  "spending.month.v1": { month: "2026-12", currency: { code: "EUR" }, total: 612.4, more: 0, entries: [
    { id: "a", date: "2026-12-03", amount: 12.1, currency: "EUR", what: "Lunch", category: "Food" },
    { id: "b", date: "2026-12-04", amount: 0.2, currency: "EUR", what: "Bag", category: "Shopping" },
    { id: "c", date: "2026-12-09", amount: 600.1, currency: "EUR", what: "Hotel", category: "Travel" },
  ] },
  "bills.list.v1": { currency: "EUR", bills: [{ id: "r", name: "Rent", next: "2027-01-01", amount: 900 }, { id: "g", name: "Gym", next: "2027-01-05", amount: 29.5 }] },
  "trips.get.v1": { trip: { name: "Lisbon", from: "2026-12-10", to: "2026-12-14", days: 5, note: "" }, days: [{ entries: [{ text: "Tram" }, { text: "Museum" }] }, { entries: [{ text: "Beach" }] }] },
  "files.read.v1": { text: "The invoice says €48.20 in all, 12 pages." },
});
function reader(data: Record<string, unknown> = world(), now = NOW): Reader & { calls: string[] } {
  const calls: string[] = [];
  return { actions: ACTIONS, now, tz: 330, calls, read: async (a, input) => { calls.push(`${a.id} ${JSON.stringify(input)}`); return a.id in data ? { output: data[a.id] } : { why: "Spending is turned off." }; } };
}
const month = { action: "spending.month.v1", input: { month: "2026-12" } };
const ASK = {
  title: "December in review",
  text: "We spent {{spent}}, of which {{food}} on food.\n\nAfter rent that leaves **{{left}}**.\n\n## Bills\n\n{{bills}}\n\n## Days\n\n{{days}}",
  facts: [
    { name: "spent", ...month, rows: "entries", calc: "sum", field: "amount", as: "money" },
    { name: "food", ...month, rows: "entries", where: [{ field: "category", is: "food" }], calc: "sum", field: "amount", as: "money" },
    { name: "rent", action: "bills.list.v1", rows: "bills", where: { field: "name", has: "rent" }, calc: "sum", field: "amount", as: "money" },
    { name: "left", of: ["rent", "spent"], calc: "difference" },
    { name: "bills", action: "bills.list.v1", rows: "bills", calc: "table", show: ["name", { field: "next", title: "Next", as: "date" }, { field: "amount", as: "money" }] },
    { name: "days", action: "trips.get.v1", rows: "days.entries", calc: "list", show: "text" },
  ],
};
async function written(r = reader(), ask: unknown = ASK): Promise<{ text: string; record: DocumentRecord }> {
  const made = await prepareDocument(ask, r, { said: "" });
  if ("error" in made) throw new Error(made.error);
  return { text: String(made.save.input.text), record: made.record("n1") };
}

describe("values are copied or worked out by code", () => {
  it("writes amounts, days and numbers the way a person does", () => {
    expect([moneyText(1234567.5, "EUR"), moneyText(1234567, "INR"), moneyText(-3, "USD"), moneyText(12.5, "CHF"), moneyText(99.6, "JPY"), moneyText(3)]).toEqual(["€1,234,567.50", "₹12,34,567", "-$3", "CHF 12.50", "¥100", "3"]);
    expect([numberText(0.1 + 0.2), numberText(-0.001), numberText(12345.678)]).toEqual(["0.3", "0", "12,345.68"]);
    expect(dateText("2026-12-24", 0)).toBe("Thu 24 Dec 2026");
    expect(shown("2026-12-24T09:30", undefined, { tz: 330 })).toBe("Thu 24 Dec 2026, 09:30");
    expect(shown(Date.UTC(2026, 11, 24, 20, 0), "date", { tz: 330 })).toBe("Fri 25 Dec 2026");
    expect([shown(150, "duration", { tz: 0 }), shown(true, undefined, { tz: 0 }), shown("2026-02-31", "date", { tz: 0 }), shown("x", "money", { tz: 0 })]).toEqual(["2 h 30 min", "Yes", undefined, undefined]);
  });
  it("goes through lists on the way to a value", () => {
    expect(at(world()["trips.get.v1"], "days[].entries.text")).toEqual(["Tram", "Museum", "Beach"]);
    expect(at({ a: [{ b: 1 }, { b: 2 }] }, "a[1].b")).toBe(2);
    expect(at({ a: 1 }, "constructor.name")).toBeUndefined();
  });

  it("puts each value in the text with its source at the end, and reads each app once", async () => {
    const r = reader();
    const { text } = await written(r);
    expect(r.calls).toEqual(['spending.month.v1 {"month":"2026-12"}', "bills.list.v1 {}", "trips.get.v1 {}"]);
    expect(text).toBe(`# December in review

We spent €612.40[^spent], of which €12.10[^food] on food.

After rent that leaves **€287.60[^left]**.

## Bills

| Name | Next | Amount |
| --- | --- | ---: |
| Rent | Fri 1 Jan 2027 | €900 |
| Gym | Tue 5 Jan 2027 | €29.50 |

From Bills[^bills]

## Days

- Tram
- Museum
- Beach

From Trips[^days]

[^spent]: [Spending](mini://open?app=dev.mini.spending), 3 amounts added up. Read 24 Dec 2026, 18:05.
[^food]: [Spending](mini://open?app=dev.mini.spending), 1 amount, only food. Read 24 Dec 2026, 18:05.
[^left]: Worked out from [Bills](mini://open?app=dev.mini.bills) and [Spending](mini://open?app=dev.mini.spending): rent minus spent. Read 24 Dec 2026, 18:05.
[^bills]: [Bills](mini://open?app=dev.mini.bills), 2 listed. Read 24 Dec 2026, 18:05.
[^days]: [Trips](mini://open?app=dev.mini.trips), 3 listed. Read 24 Dec 2026, 18:05.`);
  });

  const one = async (fact: Record<string, unknown>, data = world(), more: Record<string, unknown>[] = []) => {
    const ask = documentAsk({ title: "T", text: `{{${fact.name}}}`, facts: [...more, fact] });
    if ("error" in ask) return ask.error;
    const answers = new Map<string, { output: unknown }>();
    const facts = ask.facts as Fact[];
    const { readKey } = await import("../src/core/document/ask");
    for (const f of facts) if (f.kind !== "of") answers.set(readKey(f.read), { output: data[f.read.action] });
    const { worked, troubles } = workOut(facts, answers, { tz: 0, strict: true });
    return troubles[0]?.why ?? worked.get(String(fact.name))?.text;
  };

  it("never gives a total of what the app cut short", async () => {
    const data = world();
    (data["spending.month.v1"] as { more: number }).more = 40;
    expect(await one({ name: "x", ...month, rows: "entries", calc: "sum", field: "amount" }, data)).toMatch(/left 40 more out.*would be wrong/);
    expect(await one({ name: "x", ...month, rows: "entries", calc: "count" }, data)).toMatch(/count would be wrong/);
    // The app's own total is still right.
    expect(await one({ name: "x", ...month, value: "total", as: "money" }, data)).toBe("€612.40");
  });
  it("keeps currencies apart", async () => {
    const data = { "spending.month.v1": { entries: [{ amount: 10, currency: "EUR" }, { amount: 5, currency: "USD" }, { amount: 1, currency: "EUR" }] } };
    const sum = { name: "a", ...month, rows: "entries", calc: "sum", field: "amount", as: "money" };
    expect(await one(sum, data)).toBe("€11 and $5");
    expect(await one({ name: "b", of: ["a", "c"], calc: "difference" }, data, [sum, { ...sum, name: "c" }])).toMatch(/different currencies/);
  });
  it("works out shares and changes, and says when there is none", async () => {
    const n = (name: string, value: string) => ({ name, action: "spending.month.v1", value }), data = { "spending.month.v1": { a: 30, b: 120, z: 0, s: "x" } };
    expect(await one({ name: "p", of: ["a", "b"], calc: "share" }, data, [n("a", "a"), n("b", "b")].map((f) => ({ ...f, as: "number" })))).toBe("25%");
    expect(await one({ name: "p", of: ["a", "b"], calc: "change" }, data, [n("a", "a"), n("b", "b")])).toBe("300%");
    expect(await one({ name: "p", of: ["a", "z"], calc: "share" }, data, [n("a", "a"), n("z", "z")])).toBe("z is 0, so there is no share.");
    expect(await one({ name: "p", of: ["a", "s"], calc: "sum" }, data, [n("a", "a"), n("s", "s")])).toMatch(/“s” is not a number/);
  });
  it("says which names there are when one is wrong, and never guesses", async () => {
    expect(await one({ name: "x", ...month, value: "totl" })).toMatch(/no “totl”.*The answer there is: month, currency, total/);
    expect(await one({ name: "x", ...month, rows: "entries", calc: "sum", field: "price" })).toMatch(/no row of “entries” has “price”.*id, date, amount/);
    expect(await one({ name: "x", action: "trips.get.v1", value: "trip" })).toMatch(/more than one value.*name, from, to/);
    expect(await one({ name: "x", action: "trips.get.v1", value: "trip.name", as: "money" })).toMatch(/is not an amount/);
  });
  it("copies exact words only when they are there", async () => {
    const quote = (q: string) => one({ name: "x", action: "files.read.v1", quote: q });
    expect(await quote("€48.20 in all")).toBe("€48.20 in all");
    expect(await quote("€49.20")).toMatch(/are not in the answer/);
    expect(await quote("8.20")).toMatch(/are not in the answer/);
    expect(await quote("2 pages")).toMatch(/are not in the answer/);
  });
});

describe("what is refused", () => {
  const no = async (ask: unknown, said = "") => { const m = await prepareDocument(ask, reader(), { said }); return "error" in m ? m.error : ""; };
  it("figures the model typed, unless the person wrote them", async () => {
    const ask = { ...ASK, text: `${ASK.text}\n\nThat is 14% under the 700 we planned on 3 December.` };
    expect(await no(ask)).toMatch(/typed into the text[\s\S]*3 December, 14%, 700/);
    expect(await no(ask, "we planned 700, and I guess 14% off, on Dec 3")).toBe("");
    expect(typedFigures("1. First\n10. Tenth\nDay 3 of 2026, in 2 parts, with {{x12}}", "")).toEqual([]);
    expect(typedFigures("From 9:30, 1,200 people", "")).toEqual(["9:30", "1,200"]);
  });
  it("an action that changes something, one that is not there, and an app that does not answer", async () => {
    const f = (a: string) => ({ title: "T", text: "{{x}}", facts: [{ name: "x", action: a, value: "v" }] });
    expect(await no(f("bills.paid.v1"))).toMatch(/changes something, so it can't be a source/);
    expect(await no(f("nope.v1"))).toMatch(/there is no action nope.v1/);
    expect(await prepareDocument(f("trips.get.v1"), reader({}), { said: "" })).toEqual({ error: "Nothing was written. These facts could not be had:\n- x: Spending is turned off." });
  });
  it("tells everything that is wrong at once", () => {
    const e = documentAsk({ title: "T", text: "a {{list}} b", facts: [{ name: "list", action: "a.v1", rows: "r", calc: "list", show: "x" }, { name: "lost", action: "a.v1", value: "v" }] });
    expect(e).toEqual({ error: "- list: a list stands on a line of its own\n- lost: the text never says {{lost}}" });
    expect(documentAsk({ title: "T", text: "{{a}}", facts: [] })).toEqual({ error: "- the text has {{a}}, and no fact has that name" });
  });
});

describe("a refresh keeps what the person wrote", () => {
  const later = () => {
    const data = world();
    (data["spending.month.v1"] as { entries: { amount: number }[] }).entries.push({ id: "d", date: "2026-12-20", amount: 100, currency: "EUR", what: "Shoes", category: "Food" } as never);
    data["bills.list.v1"] = { currency: "EUR", bills: [{ id: "n", name: "Net", next: "2027-01-02", amount: 40 }, { id: "g", name: "Gym", next: "2027-01-05", amount: 31 }, { id: "r", name: "Rent", next: "2027-02-01", amount: 900 }] };
    return reader(data, NOW + 3_600_000);
  };
  it("puts in new values, also inside words the person has moved and marked", async () => {
    const { text, record } = await written();
    const mine = text.replace("We spent €612.40[^spent]", "My own words. In all ~~**€612.40**~~[^spent]").replace("## Days", "I must ask about the gym.\n\n## Days");
    const { next } = await refreshed(record, mine, later());
    expect(next.text).toContain("My own words. In all ~~**€712.40**~~[^spent], of which €112.10[^food] on food.");
    expect(next.text).toContain("leaves **€187.60[^left]**");
    expect(next.text).toContain("| Net | Sat 2 Jan 2027 | €40 |\n| Rent | Mon 1 Feb 2027 | €900 |\n| Gym | Tue 5 Jan 2027 | €31 |\n\nFrom Bills[^bills]\n\nI must ask about the gym.");
    expect(next.text).toContain("4 amounts added up. Read 24 Dec 2026, 19:05.");
    expect(next.changed.map((c) => c.name)).toEqual(["spent", "food", "left", "bills"]);
    expect(next.kept).toEqual([]);
  });
  it("leaves a value, a row and a source line the person changed, and says which", async () => {
    const { text, record } = await written();
    const mine = text.replace("€612.40[^spent]", "about €600[^spent]").replace("| Gym | Tue 5 Jan 2027 | €29.50 |", "| Gym (stop it!) | Tue 5 Jan 2027 | €29.50 |")
      .replace("[^days]: [Trips]", "[^days]: My plan in [Trips]");
    const { next, record: after } = await refreshed(record, mine, later());
    expect(next.text).toContain("about €600[^spent]");
    expect(next.text).toContain("| Gym (stop it!) | Tue 5 Jan 2027 | €29.50 |");
    expect(next.text.match(/Gym/g)).toHaveLength(1);
    expect(next.text).toContain("[^days]: My plan in [Trips]");
    expect(next.kept).toEqual(["spent", "bills"]);
    // And the next time as well.
    const once = await refreshed(after, next.text, later());
    expect(once.next.text).toBe(next.text);
    expect(once.next.changed).toEqual([]);
  });
  it("knows a value again after Undo in Notes, and never takes a longer figure for its own", async () => {
    const { text, record } = await written();
    const one = await refreshed(record, text, later());
    const two = await refreshed(one.record, text, later());
    expect(two.next.text).toBe(one.next.text);
    const longer = text.replace("€612.40[^spent]", "€1,612.40[^spent]");
    const plain = await written(reader(), { title: "T", text: "{{n}} rows", facts: [{ name: "n", ...month, rows: "entries", calc: "count" }] });
    expect((await refreshed(record, longer, later())).next.kept).toEqual(["spent"]);
    for (const s of ["13", "1.3", "2-3"]) expect((await refreshed(plain.record, plain.text.replace("3[^n]", `${s}[^n]`), later())).next.text).toContain(`${s}[^n]`);
  });
  it("does not bring back what the person took out", async () => {
    const { text, record } = await written();
    const mine = text.replace(", of which €12.10[^food] on food", "").replace("| Rent | Fri 1 Jan 2027 | €900 |\n", "");
    const { next, record: after } = await refreshed(record, mine, later());
    expect(next.gone).toEqual(["food"]);
    expect(next.text).not.toContain("[^food]");
    expect(next.text).not.toContain("Rent |");
    expect((await refreshed(after, next.text, later())).next.text).not.toContain("Rent |");
  });
  it("leaves a fact as it was when its app does not answer, and still updates the others", async () => {
    const { text, record } = await written();
    const data = later(), r = { ...data, read: async (a: ActionInfo, i: Record<string, unknown>) => (a.id === "bills.list.v1" ? { why: "Bills is turned off." } : data.read(a, i)) };
    const { next, troubles } = await refreshed(record, text, r);
    expect(next.text).toContain("€712.40[^spent]");
    expect(next.text).toContain("| Rent | Fri 1 Jan 2027 | €900 |");
    expect(next.text).toContain("**€287.60[^left]**");
    expect(troubles.map((t) => t.name)).toEqual(["left", "bills"]);
  });
  it("goes from rows to none and back, and keeps Windows line ends", async () => {
    const { text, record } = await written();
    const data = world(); data["bills.list.v1"] = { currency: "EUR", bills: [] };
    const none = await refreshed(record, text.replace(/\n/g, "\r\n"), reader(data));
    expect(none.next.text).toContain("| --- | --- | ---: |\r\n| None | | |\r\n\r\nFrom Bills[^bills]");
    const back = await refreshed(none.record, none.next.text, reader());
    expect(back.next.text.replace(/\r\n/g, "\n")).toBe(text);
  });
  it("keeps two rows apart that read the same", async () => {
    const data = world(), days = (list: string[][]) => { data["trips.get.v1"] = { days: [{ entries: list.map(([id, text]) => ({ id, text })) }] }; return reader(data); };
    const { text, record } = await written(days([["1", "Tram"], ["2", "Tram"]]), { title: "T", text: "{{days}}", facts: [ASK.facts[5]] });
    const { next } = await refreshed(record, text, days([["1", "Tram"], ["2", "Bus"]]));
    expect(next.text).toContain("- Tram\n- Bus\n\nFrom");
    expect(next.kept).toEqual([]);
  });
  it("a name of an app can't end a mark or start a fact", async () => {
    const data = world(); data["trips.get.v1"] = { days: [{ entries: [{ id: "1", text: "x[^spent]: {{food}}\n# Big | y" }] }] };
    const { text } = await written(reader(data), { title: "T", text: "{{days}}", facts: [ASK.facts[5]] });
    expect(text).toContain("- x[spent]: {food}} # Big | y\n");
  });
});

describe("a source leads to the very thing where its app can open that", () => {
  const LINKED = [action("bills.linked.items.v1", "Bills"), action("trips.linked.items.v1", "Trips")];
  const named: Record<string, [string, string][]> = { "bills.linked.items.v1": [["mine:r", "Rent [flat]"], ["mine:g", "Gym"]], "trips.linked.items.v1": [["mine:t1", "Lisbon"], ["trip:t9", "Team trip"]] };
  const knows = (data = world(), items = named) => {
    const r = reader(data);
    return { ...r, actions: [...ACTIONS, ...LINKED], read: async (a: ActionInfo, input: Record<string, unknown>) => {
      if (!(a.id in items)) return r.read(a, input);
      r.calls.push(`${a.id} ${JSON.stringify(input)}`);
      return { output: { items: (items[a.id] ?? []).map(([key, title]) => ({ key, title, kind: "Thing" })) } };
    } };
  };
  const line = async (fact: Record<string, unknown>, r: Reader = knows(), more: Record<string, unknown>[] = []) =>
    (await written(r as ReturnType<typeof reader>, { title: "T", text: `{{${fact.name}}}`, facts: [...more, fact] })).text.split("\n").at(-1)?.replace(/ Read .*/, "");
  const bill = { action: "bills.list.v1", rows: "bills" };

  it("names one, several, and what a figure was worked out from", async () => {
    const r = knows();
    expect(await line({ name: "rent", ...bill, where: { field: "name", is: "Rent" }, calc: "sum", field: "amount", as: "money" }, r)).toBe("[^rent]: [Rent flat](mini://open?app=dev.mini.bills&item=mine%3Ar) in Bills, 1 amount, only Rent.");
    expect(r.calls.at(-1)).toBe('bills.linked.items.v1 {"keys":["mine:r","r"]}');
    expect(await line({ name: "all", ...bill, calc: "list", show: "name" })).toBe("[^all]: [Rent flat](mini://open?app=dev.mini.bills&item=mine%3Ar) and [Gym](mini://open?app=dev.mini.bills&item=mine%3Ag) in Bills, 2 listed.");
    const one = (name: string, id: string) => ({ name, ...bill, where: { field: "id", is: id }, calc: "sum", field: "amount", as: "money" });
    expect(await line({ name: "both", of: ["a", "b"], calc: "sum" }, knows(), [one("a", "r"), one("b", "g")])).toMatch(/^\[\^both\]: Worked out from \[Rent flat\]\(.*\) and \[Gym\]\(.*\) in Bills: a plus b\.$/);
  });
  it("finds it by the answer round a value, or by the id that was asked for, also for a team's", async () => {
    const data = world(); (data["trips.get.v1"] as { trip: Record<string, unknown> }).trip.id = "t1";
    expect(await line({ name: "days", action: "trips.get.v1", value: "trip.days" }, knows(data))).toBe("[^days]: [Lisbon](mini://open?app=dev.mini.trips&item=mine%3At1) in Trips, as shown there.");
    const team = { ...knows(), where: { account: "acc", workspace: "acc/ws_1", project: "acc/prj_1" } };
    expect(await line({ name: "days", action: "trips.get.v1", input: { id: "t9" }, value: "trip.days" }, team)).toBe("[^days]: [Team trip](mini://open?app=dev.mini.trips&item=trip%3At9&ws=ws_1&prj=prj_1) in Trips, as shown there.");
  });
  it("leads to the app when one of them is not known there, when there are many, and when the app does not say", async () => {
    const plain = "[^all]: [Bills](mini://open?app=dev.mini.bills), 2 listed.", all = { name: "all", ...bill, calc: "list", show: "name" };
    expect(await line(all, knows(world(), { ...named, "bills.linked.items.v1": [["mine:r", "Rent"]] }))).toBe(plain);
    expect(await line(all, { ...knows(), actions: ACTIONS })).toBe(plain);
    const mute = knows();
    expect(await line(all, { ...mute, read: async (a, i) => (a.id === "bills.linked.items.v1" ? { why: "No." } : mute.read(a, i)) })).toBe(plain);
    const many = world(); many["bills.list.v1"] = { bills: Array.from({ length: 7 }, (_, i) => ({ id: `b${i}`, name: `B${i}` })) };
    expect(await line(all, knows(many, { "bills.linked.items.v1": Array.from({ length: 7 }, (_, i) => [`mine:b${i}`, `B${i}`]) }))).toBe("[^all]: [Bills](mini://open?app=dev.mini.bills), 7 listed.");
    expect(await line({ name: "spent", ...month, rows: "entries", calc: "sum", field: "amount" }, knows())).toBe("[^spent]: [Spending](mini://open?app=dev.mini.spending), 3 numbers added up.");
  });
  it("a report from before gets its links the next time it is read", async () => {
    const { text, record } = await written();
    const { next } = await refreshed(record, text, knows());
    expect(next.text).toContain("[^bills]: [Rent flat](mini://open?app=dev.mini.bills&item=mine%3Ar) and [Gym]");
    expect(next.changed).toEqual([]);
  });
});
