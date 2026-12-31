// Many records at once in Mini's Records window (core/app/bulk.ts, bulkPanel.ts): what the acts come to, and the two screens in
// the page Builder ships, alone, next to another window and with a team. docs/design/builder-app-records-table.md
// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { recordBulk } from "../src/core/app/bulk";
import { JOINED_FROM, JOINED_MOST, joinedInto } from "../src/core/app/joined";
import { withApp } from "../src/core/app/history";
import { type AppRecord, RECORD_LIMITS, recordTools, type TableField, type TableSpec, tablesOf } from "../src/core/app/records";
import { draftOf } from "../src/core/blueprints";
import { makeReady } from "../src/core/ready";
import type { AppDraft, Draft } from "../src/core/types";
import { office } from "./office";

const TABLES = '<script type="application/json" data-mini-tables>{"people":{"one":"person","many":"people","title":"name","fields":{"name":"text!","email":"email","mobile":"text","badge":"text unique","boss":"link: people","vip":"yesno"}},"deals":{"one":"deal","title":"name","fields":{"name":"text!","stage":"choice: New | Talking | Won","value":"number","due":"date","who":"link: people","notes":"long","owner":"text"}},"bills":{"one":"bill","title":"no","fields":{"no":"text!","payer":"link!: people"}}}</script>';
const page = `<!doctype html><html><head><title>Deals</title></head><body><main class="page"><div id="top"></div><ul id="list"></ul><input id="name"><button id="add">Add</button></main>${TABLES}<script>
const deals = mini.table("deals"), people = mini.table("people"), list = document.getElementById("list");
window.api = { deals, people, draws: 0, can: (what, table, id) => mini.can(what, table, id) };
const several = mini.several("deals");
if (several) document.getElementById("top").append(several.key);
window.api.open = () => several.look(deals.all().filter((d) => d.stage !== "Won").reverse());
const draw = () => { window.api.draws++; window.api.open(); list.textContent = deals.all().map((d) => d.name + ":" + d.stage).join(","); };
deals.onChange(draw); draw();
document.getElementById("add").addEventListener("click", () => { deals.add({ name: document.getElementById("name").value }); });
document.body.setAttribute("data-started", "");
</script></body></html>`;
const app: AppDraft = { html: page, header: { name: "Deals", description: "Deals.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} };
const draft: Draft = { ...withApp(draftOf("focus"), app), name: "Deals" };

const tools = recordTools(RECORD_LIMITS);
const specs = tablesOf(page);
const spec = (name: string) => specs.find((t) => t.name === name) as TableSpec;
const rec = (table: string, id: string, fields: object, n = 1): AppRecord => tools.read(spec(table), { ...fields, id, createdAt: n, updatedAt: n }) as AppRecord;
/** The logic alone, over records in memory that its moves can be put into. */
const kept = (start: Record<string, AppRecord[]>, tables = specs) => {
  const data = new Map(tables.map((t) => [t.name, new Map((start[t.name] ?? []).map((r) => [r.id, r]))]));
  const bulk = recordBulk(tools, tables, (name) => [...(data.get(name)?.values() ?? [])], { field: JOINED_FROM, most: JOINED_MOST });
  const put = (moves: { table: string; from: AppRecord | null; to: AppRecord | null }[]) => { for (const m of moves) if (m.to) data.get(m.table)?.set(m.to.id, m.to); else data.get(m.table)?.delete(m.from?.id ?? ""); };
  return { bulk, put, get: (table: string, id: string) => data.get(table)?.get(id), rows: (table: string) => [...(data.get(table)?.values() ?? [])] };
};
const field = (table: string, name: string) => spec(table).fields.find((f) => f.name === name) as TableField;

describe("finding and sorting", () => {
  it("looks through everything as it is shown and as it is kept, whatever the accents and the order of the words", () => {
    const { bulk, rows, put, get } = kept({ people: [rec("people", "p", { name: "Zoë  Quill" })], deals: [rec("deals", "a", { name: "Harbor", stage: "Won", value: 1200, due: "2026-03-01", who: "p" }), rec("deals", "b", { name: "Pine" })] });
    const find = (words: string) => bulk.search(spec("deals"), rows("deals"), words).map((r) => r.id);
    expect(find("")).toEqual(["a", "b"]);
    for (const words of ["zoe", "WON harbor", "1200", "2026-03", "quill won"]) expect(find(words)).toEqual(["a"]);
    expect(find("harbor pine")).toEqual([]);
    // A linked record gets another name: what was prepared is prepared again.
    put([{ table: "people", from: null, to: { ...(get("people", "p") as AppRecord), name: "Omar" } }]);
    expect(bulk.changed()).toBe(true);
    expect(find("omar")).toEqual(["a"]);
    expect(find("zoe")).toEqual([]);
  });

  it("sorts a choice as its words stand, numbers in names as numbers, and leaves empty ones last both ways", () => {
    const { bulk, rows } = kept({ deals: [rec("deals", "a", { name: "Item 10", stage: "Won", value: 5 }), rec("deals", "b", { name: "item 2", stage: "New" }), rec("deals", "c", { name: "Item 1", stage: "Talking", value: -1 })] });
    const by = (name: string, down = false) => bulk.sort(rows("deals"), field("deals", name), down).map((r) => r.id).join("");
    expect([by("name"), by("name", true), by("stage"), by("value"), by("value", true)]).toEqual(["cba", "abc", "bca", "cab", "acb"]);
  });
});

describe("only those that…", () => {
  const NOW = new Date(2026, 11, 31, 9);
  const at = (d: number) => new Date(2026, 11, d, 23, 50).getTime();
  const { bulk, rows } = kept({
    people: [rec("people", "p", { name: "Zoë" })],
    deals: [
      { ...rec("deals", "a", { name: "Acme", stage: "Won", value: 1200, due: "2026-12-31", who: "p", notes: "Call élan" }, at(31)), addedBy: "Kim" },
      { ...rec("deals", "b", { name: "Birch", value: 0.5, due: "2027-01-06" }, at(25)), addedBy: "Sam" },
      { ...rec("deals", "c", { name: "Cedar" }, at(24)), addedBy: "Kim" },
    ],
  });
  const only = (...all: [string, string, string?][]) => bulk.sift(spec("deals"), rows("deals"), all.map(([field, how, v = ""]) => ({ field, how, v })), true, NOW).map((r) => r.id).join("");
  it("hold each kind of field against what was asked", () => {
    expect([only(["stage", "is", "Won"]), only(["stage", "not", "Won"]), only(["who", "is", "p"]), only(["who", "empty"]), only(["who", "not", "p"])]).toEqual(["a", "bc", "a", "bc", "bc"]);
    expect([only(["value", "least", "1"]), only(["value", "most", "1"]), only(["value", "empty"]), only(["value", "full"]), only(["value", "least", "1,200"]), only(["value", "is", "0,5"])]).toEqual(["a", "b", "c", "ab", "a", "b"]);
    expect([only(["due", "on", "2026-12-31"]), only(["due", "after", "2026-12-31"]), only(["due", "before", "2027-01-06"]), only(["due", "next", "7"]), only(["due", "next", "6"]), only(["due", "last", "1"]), only(["due", "empty"])]).toEqual(["a", "b", "a", "ab", "a", "a", "c"]);
    expect([only(["notes", "has", "ELAN"]), only(["notes", "hasnt", "elan"]), only(["name", "has", "c"])]).toEqual(["a", "bc", "abc"]);
    // When it was added or changed, and by whom, by the day on this computer's clock.
    expect([only(["@added", "last", "7"]), only(["@added", "before", "2026-12-25"]), only(["@changed", "on", "2026-12-31"]), only(["@who", "is", "Kim"])]).toEqual(["ab", "c", "a", "ac"]);
  });
  it("hold all at once, and one that is not filled in, or about a field that is gone, holds nobody back", () => {
    expect([only(["@who", "is", "Kim"], ["due", "empty"]), only(["stage", "is"], ["value", "least", "lots"], ["due", "last", "0"], ["gone", "is", "x"])]).toEqual(["c", "abc"]);
    expect(bulk.siftWords(spec("deals"), [{ field: "stage", how: "is", v: "Won" }, { field: "due", how: "last", v: "7" }, { field: "value", how: "least", v: "1200" }, { field: "who", how: "empty", v: "" }, { field: "stage", how: "is", v: "" }])).toBe("Stage is Won, Due is in the last 7 days, Value is at least 1,200 and Who is empty");
    // "Added by" is only there where others can add.
    expect(bulk.siftable(spec("deals"), false).map((x) => x.name)).not.toContain("@who");
  });
});

it("a filter that was kept goes on asking the same once a field or a choice has another name, and nothing of a field of another kind", () => {
  const now = tablesOf('<script type="application/json" data-mini-tables>{"deals":{"one":"deal","fields":{"name":"text!","phase":"choice: Fresh | Won","value":"choice: Big | Small"}}}</script><script>mini.table("deals")</script>')[0] as TableSpec;
  const phase = now.fields.find((f) => f.name === "phase") as TableField;
  phase.moved = [{ ...phase, name: "stage" }];
  phase.was = { New: "Fresh" };
  const all = [{ id: "a", createdAt: 1, updatedAt: 1, name: "A", phase: "Fresh", value: "Big" }, { id: "b", createdAt: 1, updatedAt: 1, name: "B", phase: "Won", value: "Big" }] as unknown as AppRecord[];
  const bulk = recordBulk(tools, [now], () => all), kept = (c: { field: string; how: string; v: string }) => bulk.siftNow(now, false, c);
  expect(kept({ field: "stage", how: "is", v: "New" })).toEqual({ field: "phase", how: "is", v: "Fresh" });
  expect(bulk.sift(now, all, [kept({ field: "phase", how: "is", v: "New" })]).map((r) => r.id)).toEqual(["a"]);
  // "At least 2" cannot be asked of a choice: nothing is shown as asked for that is not.
  expect(kept({ field: "value", how: "least", v: "2" })).toEqual({ field: "value", how: "is", v: "" });
  expect(kept({ field: "gone", how: "is", v: "x" })).toEqual({ field: "gone", how: "is", v: "x" });
});

describe("one field of many", () => {
  const start = () => kept({ people: [rec("people", "p", { name: "Ann" })], deals: [rec("deals", "a", { name: "A", stage: "Won" }), rec("deals", "b", { name: "B" }), rec("deals", "c", { name: "C", notes: "n".repeat(19_000) })] });
  it("changes only that field, counts who had it already, and passes over one that is gone", () => {
    const { bulk } = start();
    const plan = bulk.change(spec("deals"), ["a", "b", "gone"], field("deals", "stage"), "Won");
    expect(plan.moves.map((m) => [m.from?.id, m.to?.stage, m.to?.name])).toEqual([["b", "Won", "B"]]);
    expect([plan.already, plan.left]).toEqual([1, []]);
    expect(bulk.change(spec("deals"), ["a"], field("deals", "value"), "1,250").moves[0]?.to?.value).toBe(1250);
    expect(bulk.change(spec("deals"), ["a"], field("deals", "who"), "ann").moves[0]?.to?.who).toBe("p");
  });
  it("keeps to the checks of the records", () => {
    const { bulk } = start();
    const all = ["a", "b", "c"];
    expect(() => bulk.change(spec("deals"), all, field("deals", "value"), "lots")).toThrow("The value must be a number.");
    expect(() => bulk.change(spec("deals"), all, field("deals", "name"), " ")).toThrow("Each deal must have a name.");
    expect(() => bulk.change(spec("deals"), all, field("deals", "who"), "Nobody")).toThrow('There is no person called "Nobody".');
    const small = recordBulk(recordTools({ ...RECORD_LIMITS, record: 19_200 } as unknown as typeof RECORD_LIMITS), specs, () => [rec("deals", "a", { name: "A" }), rec("deals", "c", { name: "C", notes: "n".repeat(19_000) })]);
    const plan = small.change(spec("deals"), ["a", "c"], field("deals", "name"), "x".repeat(300));
    expect(plan.moves.map((m) => m.from?.id)).toEqual(["a"]);
    expect(plan.left).toEqual([{ id: "c", message: "This deal is too long to keep." }]);
  });
  it("only shows a kind of field it does not know", () => {
    const sums: TableSpec = { ...spec("deals"), fields: [...spec("deals").fields, { name: "total", type: "sum" as never, required: false }] };
    const { bulk, rows } = kept({ deals: [{ ...rec("deals", "a", { name: "A" }), total: 1200 }, { ...rec("deals", "b", { name: "a" }), total: 7 }] }, [sums, spec("people")]);
    const total = sums.fields.at(-1) as TableField;
    expect(bulk.canSet(total)).toBe(false);
    expect(bulk.show(total, 7)).toBe("7");
    expect(bulk.search(sums, rows("deals"), "1200")).toHaveLength(1);
    expect(() => bulk.change(sums, ["a"], total, 1)).toThrow("cannot be changed here");
    expect(bulk.join(sums, "a", ["a", "b"]).filled).toEqual({});
  });
});

describe("deleting many", () => {
  it("empties the links to them, and leaves one that another record must have", () => {
    const { bulk } = kept({ people: [rec("people", "p", { name: "Ann" }), rec("people", "q", { name: "Bo", boss: "p" }), rec("people", "r", { name: "Cy" })], deals: [rec("deals", "a", { name: "A", who: "p" }), rec("deals", "b", { name: "B", who: "r" })], bills: [rec("bills", "x", { no: "1", payer: "r" })] });
    const plan = bulk.remove(spec("people"), ["p", "r"]);
    expect(plan.left).toEqual([{ id: "r", message: "bills" }]);
    expect(plan.links).toBe(2);
    expect(plan.moves.map((m) => [m.table, m.from?.id, m.to && (m.table === "deals" ? m.to.who : m.to.boss)])).toEqual([["people", "q", null], ["deals", "a", null], ["people", "p", null]]);
  });
  it("leaves the link in a record this person may not change, and does not count it", () => {
    const db = kept({ people: [rec("people", "p", { name: "Ann" })], deals: [rec("deals", "a", { name: "Acme", who: "p" }), rec("deals", "b", { name: "Birch", who: "p" })] });
    const plan = db.bulk.remove(spec("people"), ["p"], (_, id) => id !== "b");
    expect(plan.moves.map((m) => [m.table, (m.to ?? m.from)?.id])).toEqual([["deals", "a"], ["people", "p"]]);
    expect(plan.links).toBe(1);
  });
});

describe("the same one twice", () => {
  const people = () => [
    rec("people", "a", { name: "Ann Lee", email: "ann@x.com", badge: "7" }, 1), rec("people", "b", { name: "A. Lee", email: " ANN@x.com ", mobile: "+44 7700 900-123", boss: "c" }, 2),
    rec("people", "c", { name: "Bo", mobile: "123" }, 3), rec("people", "d", { name: "ann  lee", mobile: "07700 900123", badge: "8", vip: true, boss: "a" }, 4),
    rec("people", "e", { name: "Cy", mobile: "123" }, 5), rec("people", "f", { name: "CY " }, 6), rec("people", "g", { name: "Di" }, 7),
  ];
  it("finds the same address, number or name, the surest first, and never a short number", () => {
    const { bulk } = kept({ people: people() });
    const found = bulk.twins(spec("people"));
    expect(found.map((g) => [g.ids.join(""), g.by.map((f) => f.name).join()])).toEqual([["abd", "name,email,mobile"], ["ef", "name"]]);
    expect(kept({ deals: [rec("deals", "a", { name: "" }), rec("deals", "b", { name: "" })] }).bulk.twins(spec("deals"))).toEqual([]);
  });
  it("takes the same words under two different records for two", () => {
    const own = tablesOf('<script type="application/json" data-mini-tables>{"customers":{"one":"customer","title":"name","fields":{"name":"text!"}},"plans":{"one":"plan","title":"what","fields":{"what":"text!","customer":"link!: customers"}}}</script>');
    const plans = own[1] as TableSpec, plan = (id: string, what: string, customer: string) => ({ id, what, customer, createdAt: 1, updatedAt: 1 }) as AppRecord;
    const near = (rows: AppRecord[]) => kept({ plans: rows }, own).bulk.twins(plans).map((g) => g.ids.join(""));
    expect(near([plan("a", "Team plan", "c1"), plan("b", "Team plan", "c2"), plan("c", "Team plans", "c3"), plan("d", "Plan team", "c4")])).toEqual([]);
    expect(near([plan("a", "Team plan", "c1"), plan("b", "team plan", "c1"), plan("c", "Starter plan", "c2"), plan("d", "Starters plan", "c2")])).toEqual(["ab", "cd"]);
  });
  it("keeps one: its empty fields are filled, what it has stays, and every link to the others points at it", () => {
    const { bulk, put, get, rows } = kept({ people: people(), deals: [rec("deals", "x", { name: "X", who: "d" }), rec("deals", "y", { name: "Y", who: "c" })], bills: [rec("bills", "z", { no: "1", payer: "b" })] });
    const plan = bulk.join(spec("people"), "a", ["a", "b", "d"]);
    // Neither the badge it has, nor a boss that is itself.
    expect(plan.filled).toEqual({ mobile: "+44 7700 900-123", boss: "c" });
    expect(plan.links).toBe(2);
    put(plan.moves);
    expect(rows("people").map((r) => r.id).join("")).toBe("acefg");
    expect(get("people", "a")).toMatchObject({ name: "Ann Lee", mobile: "+44 7700 900-123", badge: "7", boss: "c", vip: false });
    expect([get("deals", "x")?.who, get("deals", "y")?.who, get("bills", "z")?.payer]).toEqual(["a", "c", "a"]);
    expect(() => bulk.join(spec("people"), "gone", ["a", "gone"])).toThrow("not there any more");
  });
  it("fills what only one record may have from one that goes, not from a value a third one has", () => {
    const { bulk } = kept({ people: [rec("people", "a", { name: "A" }), rec("people", "b", { name: "a", badge: "7" }), rec("people", "c", { name: "C", badge: "9" })] });
    expect(bulk.join(spec("people"), "a", ["a", "b"]).filled).toEqual({ badge: "7" });
  });
  it("finds names that are nearly the same, after the sure ones, and never where a number or everything else is another", () => {
    const near = (...names: (string | Record<string, unknown>)[]) => kept({ people: names.map((n, i) => rec("people", `p${i}`, typeof n === "string" ? { name: n } : n, i + 1)) }).bulk.twins(spec("people")).map((g) => `${g.near ? "~" : ""}${g.ids.join()}`);
    expect(near("Birch & Sons Ltd", "Birch and Co", "birch sons")).toEqual(["~p0,p2"]);
    expect(near("Priya Raman", "Raman, Priya")).toEqual(["~p0,p1"]);
    expect(near("Harbour Foods", "Harbor Foods", "Harbour Foods")).toEqual(["p0,p2", "~p0,p1"]);
    expect(near("Jonathan Wells", "Jonahtan Wells")).toEqual(["~p0,p1"]);
    expect(near("Unit 12 Road", "Unit 13 Road")).toEqual([]);
    expect(near("Ann Lee", "Ana Lee", "Cat", "Car")).toEqual([]);
    expect(near({ name: "Marta Olsen", email: "m@x.com", mobile: "07700 900111" }, { name: "Marta Olson", email: "n@y.com", mobile: "07700 900222" })).toEqual([]);
    expect(near({ name: "Marta Olsen", email: "m@x.com" }, { name: "Marta Olson", mobile: "07700 900222" })).toEqual(["~p0,p1"]);
  });
  it("tells two photos of one name apart, and keeps those of both in a field that holds several", () => {
    const places = tablesOf('<script type="application/json" data-mini-tables>{"places":{"one":"place","title":"name","fields":{"name":"text!","plan":"file","photos":"files"}}}</script>');
    const t = places[0] as TableSpec, of = (name: string) => t.fields.find((f) => f.name === name) as TableField;
    const file = (id: string) => ({ id, name: "image.png", type: "image/png", size: 9 });
    const at = (id: string, plan: string, photos: string[]) => tools.read(t, { id, name: "Hall", plan: file(plan), photos: photos.map(file), createdAt: 1, updatedAt: 1 }) as AppRecord;
    const { bulk } = kept({ places: [at("a", "plan00001", ["photo0001", "photo0002"]), at("b", "plan00002", ["photo0002", "photo0003"])] }, places);
    expect([bulk.sign(of("plan"), file("plan00001")), bulk.sign(of("plan"), file("plan00002")), bulk.canBoth(of("plan")), bulk.canBoth(of("photos"))]).toEqual(["plan00001", "plan00002", false, true]);
    const { filled, wrong } = bulk.join(t, "a", ["a", "b"], { plan: "b", photos: "+" });
    expect([(filled.plan as { id: string }).id, (filled.photos as { id: string }[]).map((f) => f.id), wrong]).toEqual(["plan00002", ["photo0001", "photo0002", "photo0003"], []]);
  });
  it("holds what comes of two of them against the table's checks, and not what one of them had for long", () => {
    const stays = tablesOf('<script type="application/json" data-mini-tables>{"stays":{"one":"stay","title":"name","fields":{"name":"text!","from":"date","until":"date"},"checks":{"until":"from or later","from":"today or later"}}}</script>');
    const t = stays[0] as TableSpec;
    const at = (id: string, from: string | null, until: string | null) => tools.read(t, { id, name: "Ann", from, until, createdAt: 1, updatedAt: 1 }) as AppRecord;
    const two = (a: AppRecord, b: AppRecord, picks = {}) => { const { filled, wrong } = kept({ stays: [a, b] }, stays).bulk.join(t, "a", ["a", "b"], picks); return [filled, wrong.map((w) => `${w.f.name}: ${w.message}`)]; };
    const a = at("a", "2026-05-01", "2026-05-03"), b = at("b", "2026-06-01", "2026-06-04");
    expect(two(a, b, { from: "b" })).toEqual([{ from: "2026-06-01" }, ["until: The until cannot be before the from."]]);
    expect(two(a, b, { from: "b", until: "b" })).toEqual([{ from: "2026-06-01", until: "2026-06-04" }, []]);
    // Nobody asked for this start, and it does not fit the end that stays.
    expect(two(at("a", null, "2026-05-03"), b)).toEqual([{}, []]);
  });
  it("takes the values the person picked, both notes together, and says which one cannot be", () => {
    const { bulk, put, get } = kept({ deals: [rec("deals", "a", { name: "Acme", stage: "New", value: 3, notes: "Called" }), rec("deals", "b", { name: "Acme Ltd", stage: "Won", value: 5, notes: "Paid" })] });
    expect([bulk.canBoth(field("deals", "notes")), bulk.canBoth(field("deals", "name")), bulk.canPick(field("deals", "who"))]).toEqual([true, false, true]);
    const plan = bulk.join(spec("deals"), "a", ["a", "b"], { stage: "b", notes: "+", value: "a" });
    expect([plan.filled, plan.wrong]).toEqual([{ stage: "Won", notes: "Called\n\nPaid" }, []]);
    put(plan.moves);
    expect(get("deals", "a")).toMatchObject({ name: "Acme", stage: "Won", value: 3, notes: "Called\n\nPaid" });
    const long = kept({ deals: [rec("deals", "a", { name: "A", notes: "x".repeat(15_000) }), rec("deals", "b", { name: "B", notes: "y".repeat(15_000) })] });
    const no = long.bulk.join(spec("deals"), "a", ["a", "b"], { notes: "+", name: "b" });
    expect(no.wrong.map((w) => w.f.name)).toEqual(["notes"]);
    expect(no.filled).toEqual({ name: "B" });
  });
  it("keeps an amount with its currency: what fills an empty one brings its own, and two currencies never end up as one", () => {
    const costs = tablesOf(`<!doctype html><html><head></head><body><script type="application/json" data-mini-tables>${JSON.stringify({ costs: { one: "cost", title: "name", fields: { name: "text!", currency: "choice: INR | EUR", amount: "number", tax: "number", km: "number" } } })}</script></body></html>`);
    const t = costs[0] as TableSpec, at = (id: string, fields: object) => tools.read(t, { name: "Hotel", ...fields, id, createdAt: 1, updatedAt: 1 }) as AppRecord;
    const two = (a: object, b: object, picks = {}) => { const { filled, wrong } = kept({ costs: [at("a", a), at("b", b)] }, costs).bulk.join(t, "a", ["a", "b"], picks); return [filled, wrong.map((w) => w.message)]; };
    // The one that stays has the currency a new one starts with, and no amount yet.
    expect(two({ currency: "INR" }, { currency: "EUR", amount: 100, tax: 19, km: 5 })).toEqual([{ currency: "EUR", amount: 100, tax: 19, km: 5 }, []]);
    expect(two({ currency: "INR", amount: 9000 }, { currency: "EUR", amount: 100, tax: 19, km: 5 })).toEqual([{ km: 5 }, []]);
    expect(two({ currency: "INR", amount: 9000 }, { currency: "EUR", amount: 100 }, { amount: "b" })).toEqual([{ currency: "EUR", amount: 100 }, []]);
    expect(two({ currency: "INR", amount: 9000, tax: 450 }, { currency: "EUR", amount: 100, tax: 19 }, { amount: "b" })).toEqual([{}, ["This is in EUR. Choose the currency too."]]);
    // Somebody who says which currency it is has the last word.
    expect(two({ currency: "INR", amount: 9000 }, { currency: "EUR", amount: 100 }, { amount: "b", currency: "a" })).toEqual([{ amount: 100 }, []]);
  });
  it("says in the one that stays which it was joined from, the ones before included", () => {
    const { bulk, put, get, rows } = kept({ people: [rec("people", "a", { name: "A" }), rec("people", "b", { name: "B" }), rec("people", "c", { name: "C" })] });
    put(bulk.join(spec("people"), "b", ["b", "c"]).moves);
    const last = bulk.join(spec("people"), "a", ["a", "b"]);
    put(last.moves);
    expect((get("people", "a") as unknown as Record<string, unknown>)[JOINED_FROM]).toEqual(["c", "b"]);
    expect([joinedInto(rows("people"), "c")?.id, joinedInto(rows("people"), "z")]).toEqual(["a", undefined]);
  });
  it("takes over what Mini keeps beside the fields of the ones that go, and leaves with them where they stood", () => {
    const { bulk } = kept({ people: [
      rec("people", "a", { name: "A", "~:labels": ["VIP"], "~:no": 4 }), rec("people", "b", { name: "B", "~:labels": ["Late", "VIP"], "~:pin": true, "~:no": 7, "~:at": "m", "~at:name": 5 }),
      rec("people", "c", { name: "C", "~:old": { at: 1, by: "x" }, "~:s.1": { by: "Ana" }, "~:labels": ["New"] }),
    ] });
    const [move] = bulk.join(spec("people"), "a", ["a", "b", "c"]).moves, marks = Object.fromEntries(Object.entries(move?.to ?? {}).filter(([k]) => k.startsWith("~")));
    expect(marks).toEqual({ "~:labels": ["VIP", "Late", "New"], "~:no": 4, "~:pin": true, "~:s.1": { by: "Ana" }, [JOINED_FROM]: ["b", "c"] });
  });
});

describe("a number typed into the table", () => {
  it("is what the person means by it, with a decimal comma or a decimal point", () => {
    const start = { deals: [rec("deals", "a", { name: "A", value: 1234.5 })] }, value = field("deals", "value");
    const said = (bulk: ReturnType<typeof kept>["bulk"], v: string) => bulk.change(spec("deals"), ["a"], value, v).moves[0]?.to?.value;
    const here = kept(start).bulk;
    expect([here.box(1.234), said(here, "12,50"), said(here, "1,234"), said(here, "0,125"), said(here, "₹1,200")]).toEqual(["1.234", 12.5, 1234, 0.125, 1200]);
    const was = Intl.NumberFormat;
    vi.stubGlobal("Intl", { ...Object.fromEntries(Object.getOwnPropertyNames(Intl).map((k) => [k, Intl[k as "NumberFormat"]])), NumberFormat: function (_: unknown, o: object) { return new was("de-DE", o); } });
    try {
      const { bulk } = kept(start);
      expect([bulk.show(value, 1234.5), bulk.box(1.234), bulk.box(-0.5), bulk.box("x")]).toEqual(["1.234,5", "1,234", "-0,5", "x"]);
      expect(["1.234,5 ", "1.234", "1,234", "12,50 €", "1234,75"].map((v) => said(bulk, v))).toEqual([undefined, 1234, 1.234, 12.5, 1234.75]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("a table as large as it may be", () => {
  it("is searched, sorted, changed and looked through for doubles without a noticeable wait", () => {
    const deals = Array.from({ length: 20_000 }, (_, i) => rec("deals", `d${i}`, { name: `Company ${i % 19_000}`, stage: "New", value: i, due: "2026-03-01", who: `p${i % 50}`, notes: "Called and left a message." }, i + 1));
    const { bulk, rows } = kept({ people: Array.from({ length: 50 }, (_, i) => rec("people", `p${i}`, { name: `Person ${i}` })), deals });
    const ms: Record<string, number> = {};
    const time = <T>(name: string, fn: () => T): T => { const from = performance.now(); const out = fn(); ms[name] = Math.round(performance.now() - from); return out; };
    const t = spec("deals");
    time("prepare", () => bulk.search(t, rows("deals"), "x"));
    expect(time("search", () => bulk.search(t, rows("deals"), "company 777 person").length)).toBeGreaterThan(10);
    time("sort", () => bulk.sort(rows("deals"), field("deals", "name"), false));
    expect(time("change", () => bulk.change(t, deals.map((r) => r.id), field("deals", "stage"), "Won")).moves).toHaveLength(20_000);
    expect(time("twins", () => bulk.twins(t))).toHaveLength(1000);
    expect(time("delete", () => bulk.remove(t, deals.map((r) => r.id))).moves).toHaveLength(20_000);
    if (process.env.MEASURE) console.log(ms);
    // Far above what they take (tens of ms), so that a busy computer does not fail it.
    expect(ms.search).toBeLessThan(500);
    expect(Math.max(...Object.values(ms))).toBeLessThan(5000);
  });
});

// ---- the window --------------------------------------------------------------------------------------

type Person = ReturnType<ReturnType<typeof office>["person"]>;
const wait = (what: () => void) => vi.waitFor(what, { timeout: 4000, interval: 10 });
interface Table { all(): AppRecord[]; get(id: string): AppRecord | null; update(id: string, v: object): void; remove(id: string): void; add(v: object): AppRecord }
function hand(p: Person) {
  const inside = (s: string) => p.el(s)?.shadowRoot as unknown as ShadowRoot;
  const dialog = () => inside("[data-mini-records-window]").querySelector("dialog") as HTMLDialogElement;
  const event = (type: string, more = {}) => Object.assign(new p.win.Event(type, { bubbles: true, cancelable: true }), more) as never;
  const h = {
    dialog,
    api: () => (p.win as unknown as { api: { deals: Table; people: Table; draws: number; can(what: string, table: string, id: string): boolean } }).api,
    text: () => dialog().textContent ?? "",
    says: (words: string) => wait(() => expect(h.text()).toContain(words)),
    title: (t: string) => wait(() => expect(dialog().querySelector("h2")?.textContent).toBe(t)),
    press: async (label: string) => {
      const b = await vi.waitFor(() => { const found = [...dialog().querySelectorAll("button")].find((x) => x.textContent?.startsWith(label) && !x.disabled); if (!found) throw new Error(`no "${label}" in "${h.text()}"`); return found; }, { timeout: 4000 });
      b.click();
    },
    choose: (name: string, option: string) => {
      const s = [...dialog().querySelectorAll("select")].find((x) => x.getAttribute("aria-label") === name) as HTMLSelectElement;
      s.selectedIndex = [...s.options].findIndex((o) => o.textContent === option);
      s.dispatchEvent(event("change"));
    },
    type: (name: string, words: string) => { const i = dialog().querySelector(`input[aria-label="${name}"]`) as HTMLInputElement; i.value = words; i.dispatchEvent(event("input")); },
    rows: () => [...dialog().querySelectorAll<HTMLElement>(".rows .line")],
    names: () => h.rows().map((r) => `${r.getAttribute("aria-selected") === "true" ? "*" : ""}${r.querySelector(".f")?.textContent}`).join(),
    tick: (name: string, shiftKey = false) => h.rows().find((r) => r.querySelector(".f")?.textContent === name)?.querySelector("span")?.dispatchEvent(event("click", { shiftKey })),
    key: (key: string, more = {}) => dialog().querySelector(".sheet")?.dispatchEvent(event("keydown", { key, ...more })),
    open: async () => { await wait(() => expect(inside("[data-mini-records]")).toBeTruthy()); (inside("[data-mini-records]").querySelector("button") as HTMLButtonElement).click(); await h.press("Open the table"); },
    stored: (table: string) => [...p.kv].filter(([k]) => k.startsWith(`tb:${table}:`)).map(([, v]) => v as AppRecord),
  };
  return h;
}
const deal = (id: string, name: string, more = {}, n = 1): [string, unknown] => [`tb:deals:${id}`, { id, name, stage: "New", value: null, due: null, who: null, notes: "", ...more, createdAt: n, updatedAt: n }];
const alone = async (kv: [string, unknown][]) => {
  const p = office(draft).person("Me", "member", { team: false, kv });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  const h = hand(p);
  await h.open();
  return { p, h };
};
const FOUR = [deal("a", "Acme", { value: 3 }, 1), deal("b", "Birch", { value: 1 }, 2), deal("c", "Cedar", {}, 3), deal("d", "Dune", { value: 2 }, 4)];

describe("the table in the window", () => {
  it("shows the acts only when rows are ticked, changes one field of them as one step, and takes it back", async () => {
    const { h } = await alone(FOUR);
    await h.title("Look after many at once");
    expect(h.names()).toBe("Acme,Birch,Cedar,Dune");
    expect(h.text()).not.toContain("Change a field");
    await h.press("Value");
    expect(h.names()).toBe("Birch,Dune,Acme,Cedar");
    // A run with Shift, as it stands on the screen.
    h.tick("Birch");
    h.tick("Acme", true);
    expect(h.names()).toBe("*Birch,*Dune,*Acme,Cedar");
    h.type("Search deals", "acme");
    expect(h.text()).toContain("3 ticked, 2 of them not in this search");
    await h.press("Change a field");
    h.choose("Stage", "Won");
    const draws = h.api().draws;
    await h.press("Change 3 deals");
    await h.says("Stage is now Won in 3 deals.");
    expect(h.api().draws - draws).toBeLessThanOrEqual(2);
    expect(h.stored("deals").map((r) => r.stage).join()).toBe("Won,Won,New,Won");
    await h.press("Undo");
    await h.says("It is as it was before.");
    expect(h.stored("deals").map((r) => r.stage).join()).toBe("New,New,New,New");
    await h.title("Look after many at once");
  });

  it("works by keyboard, says when a value is no good, and keeps the form when it is", async () => {
    const { h } = await alone(FOUR);
    h.key("ArrowDown"); h.key(" "); h.key("ArrowDown", { shiftKey: true });
    expect(h.names()).toBe("*Acme,*Birch,Cedar,Dune");
    expect(h.dialog().querySelector(".sheet")?.getAttribute("aria-activedescendant")).toBe("r1");
    await h.press("Change a field");
    h.choose("Field to change", "Value");
    h.type("Value", "lots");
    await h.press("Change 2 deals");
    await h.says("The value must be a number.");
    h.type("Value", "");
    await h.press("Empty it in 2 deals");
    await h.says("Value is now empty in 2 deals.");
    h.key("a", { ctrlKey: true });
    expect(h.names()).toBe("*Acme,*Birch,*Cedar,*Dune");
    await h.press("Untick all");
    expect(h.names()).toBe("Acme,Birch,Cedar,Dune");
  });

  it("deletes after saying what goes with it, and brings back the links too", async () => {
    const person = (id: string, name: string): [string, unknown] => [`tb:people:${id}`, { id, name, email: "", mobile: "", badge: "", boss: null, vip: false, createdAt: 1, updatedAt: 1 }];
    const { h } = await alone([person("p", "Ann"), person("q", "Bo"), deal("a", "Acme", { who: "p" }), ["tb:bills:x", { id: "x", no: "1", payer: "q", createdAt: 1, updatedAt: 1 }]]);
    await h.title("Look after many at once");
    expect(h.names()).toBe("Ann,Bo");
    (h.dialog().querySelector(".head input") as HTMLInputElement).click();
    await h.press("Delete");
    expect(h.text()).toContain("Delete 1 person? 1 deal stays, with “Who” empty. 1 person stays, because bills must have one.");
    await h.press("Delete 1 person");
    await h.says("1 person was deleted. 1 stays, because other records must have it.");
    expect([h.stored("people").map((r) => r.id), h.api().deals.get("a")?.who]).toEqual([["q"], null]);
    await h.press("Undo");
    await wait(() => expect([h.stored("people").length, h.api().deals.get("a")?.who]).toEqual([2, "p"]));
  });

  it("follows what another window does meanwhile, and writes only the changed field over it", async () => {
    const { p, h } = await alone(FOUR);
    const other = (id: string, v: object | null) => {
      const key = `tb:deals:${id}`;
      if (v) p.kv.set(key, { ...(p.kv.get(key) as object), ...v, updatedAt: Date.now() + 5 });
      else p.kv.delete(key);
      return () => p.send({ type: "host.event", event: { type: "storage.changed", keys: [key] } });
    };
    h.key("a", { ctrlKey: true });
    await h.press("Change a field");
    h.choose("Stage", "Won");
    // Written by another window a moment ago; this page has not heard of it yet.
    other("a", { value: 99 });
    other("b", null);
    await h.press("Change 4 deals");
    await h.says("Stage is now Won in 4 deals.");
    expect(p.kv.get("tb:deals:a")).toMatchObject({ stage: "Won", value: 99 });
    expect(p.kv.has("tb:deals:b")).toBe(false);
  });

  it("takes back its own field only, where the record was changed since", async () => {
    const { h } = await alone(FOUR);
    h.key("a", { ctrlKey: true });
    await h.press("Change a field");
    h.choose("Stage", "Won");
    await h.press("Change 4 deals");
    await h.says("Stage is now Won in 4 deals.");
    h.api().deals.update("a", { value: 50 });
    h.api().deals.update("b", { stage: "Talking" });
    h.api().deals.add({ name: "Elm" });
    await wait(() => expect(h.names()).toContain("Elm"));
    await h.press("Undo");
    await h.says("1 record was changed since, so it stays.");
    expect(h.api().deals.all().map((d) => `${d.name}:${d.stage}:${d.value}`)).toEqual(["Acme:New:50", "Birch:Talking:1", "Cedar:New:null", "Dune:New:2", "Elm:New:null"]);
  });

  it("changes nothing when Mini stops halfway, and says so", async () => {
    const { p, h } = await alone(FOUR);
    h.key("a", { ctrlKey: true });
    await h.press("Change a field");
    h.choose("Stage", "Won");
    p.refuse = [1];
    await h.press("Change 4 deals");
    await h.says("Nothing was changed.");
    expect(h.api().deals.all().map((d) => d.stage).join()).toBe("New,New,New,New");
    expect(h.text()).not.toContain("Undo");
  });

  it("draws only the rows in sight", async () => {
    const { h } = await alone(Array.from({ length: 1500 }, (_, i) => deal(`d${i}`, `Deal ${i}`, {}, i + 1)));
    expect(h.rows().length).toBeLessThan(60);
    h.key("End");
    expect(h.rows().at(-1)?.textContent).toContain("Deal 1499");
    expect(h.rows().length).toBeLessThan(60);
  });
});

describe("a filter in the table", () => {
  it("narrows the table down, says so, changes only those, and is there again the next time", async () => {
    const { p, h } = await alone([...FOUR, deal("e", "Elm", { value: 9, stage: "Won" }, 5)]);
    await h.press("Filter");
    // Nothing is chosen yet, so nothing is gone from the table.
    expect([h.names(), h.dialog().querySelector(".bar p")?.textContent]).toEqual(["Acme,Birch,Cedar,Dune,Elm", "5 deals"]);
    h.choose("Stage is", "New");
    expect(h.names()).toBe("Acme,Birch,Cedar,Dune");
    expect(h.text()).toContain("4 of 5 deals");
    await h.press("Add another");
    const second = () => h.dialog().querySelectorAll(".sift")[1] as HTMLElement;
    const by = second().querySelector("select") as HTMLSelectElement;
    by.selectedIndex = [...by.options].findIndex((o) => o.textContent === "Value");
    by.dispatchEvent(new p.win.Event("change", { bubbles: true }) as never);
    h.type("Value is at least", "2");
    expect(h.names()).toBe("Acme,Dune");
    await h.press("Value");
    expect(h.names()).toBe("Dune,Acme");
    h.key("a", { ctrlKey: true });
    await h.press("Change a field"); h.choose("Stage", "Won"); await h.press("Change 2 deals");
    await h.says("Stage is now Won in 2 deals.");
    expect(h.names()).toBe("");
    expect(h.stored("deals").map((r) => r.stage).join()).toBe("Won,New,New,Won,Won");
    await h.press("Untick all");
    await wait(() => expect((p.kv.get("mn:records") as { views?: unknown })?.views).toEqual({ deals: { only: [{ field: "stage", how: "is", v: "New" }, { field: "value", how: "least", v: "2" }], by: ["value", false] } }));
    // Another day: it says what it leaves out, and one press takes it off.
    const { h: next } = await alone([...p.kv]);
    await wait(() => expect(next.text()).toContain("0 of 5 deals"));
    expect(next.text()).toContain("No deal matches.");
    await next.press("Take off"); await next.press("Take off");
    expect(next.names()).toBe("Birch,Dune,Acme,Elm,Cedar");
    expect(next.dialog().querySelector(".sifts")?.hasAttribute("hidden")).toBe(true);
  });

  it("and the ticked rows are copied as cells, by keyboard and from Print or save", async () => {
    const { p, h } = await alone([...FOUR.slice(0, 3), deal("d", '=Dune "2"', { value: 2.5, notes: "One\nTwo", due: "2026-12-31" }, 4)]);
    const copied: string[] = [];
    Object.defineProperty(p.win.navigator, "clipboard", { value: { writeText: async (t: string) => { if (copied.length > 1) throw new Error("no"); copied.push(t); } }, configurable: true });
    h.key("c", { ctrlKey: true });
    await h.press("Value");
    h.tick("Acme"); h.tick('=Dune "2"');
    h.key("c", { ctrlKey: true });
    await h.says("2 deals are copied. Paste them in a mail or a spreadsheet.");
    // In the order they stand in, one with a line break in quotes, and none that runs as a formula.
    expect(copied).toEqual(['Name\tStage\tValue\tDue\tWho\tNotes\tOwner\n"\'=Dune ""2"""\tNew\t2.5\t2026-12-31\t\t"One\nTwo"\t\nAcme\tNew\t3\t\t\t\t']);
    await h.press("Print or save");
    await h.press("Copy them");
    await h.says("2 deals are copied.");
    expect(copied[1]).toBe(copied[0]);
    await h.press("Copy them");
    await h.says("Copying did not work here. Save a spreadsheet instead.");
  });

  it("is not in the way of what the app's own list opened, and paper says it", async () => {
    const { p, h } = await alone(FOUR);
    await h.press("Filter"); h.choose("Stage is", "Won");
    expect(h.names()).toBe("");
    h.dialog().close(); p.el("#name").focus();
    (p.el("[data-k=several]") as unknown as HTMLButtonElement).click();
    await h.title("Select several deals");
    expect(h.names()).toBe("Dune,Cedar,Birch,Acme");
    expect(h.text()).not.toContain("Filter");
    h.dialog().close(); p.el("#name").focus();
    await h.open();
    h.choose("How", "is not");
    h.choose("Stage is not", "Won");
    h.type("Search deals", "c");
    expect(h.names()).toBe("Acme,Birch,Cedar");
    await h.press("Print or save");
    await wait(() => expect(h.text()).toContain("The 3 shown now"));
    expect(h.text()).toContain("3 deals where Stage is not Won and that match “c”");
  });
});

describe("one value, changed where it stands", () => {
  /** The box over the cell, and what a person does with it. */
  const boxOf = (h: ReturnType<typeof hand>) => {
    const box = () => h.dialog().querySelector(".cell:not([hidden]) :is(input,select,textarea)") as HTMLInputElement | null;
    const event = (type: string, more: object) => Object.assign(new (h.dialog().ownerDocument.defaultView as unknown as { Event: typeof Event }).Event(type, { bubbles: true, cancelable: true }), more);
    const fire = (type: string, more = {}) => box()?.dispatchEvent(event(type, more));
    return {
      box,
      name: () => box()?.getAttribute("aria-label") ?? "",
      key: (key: string, more = {}) => fire("keydown", { key, ...more }),
      type: (words: string) => { (box() as HTMLInputElement).value = words; fire("input"); },
      pick: (words: string) => { const s = box() as unknown as HTMLSelectElement; s.selectedIndex = [...s.options].findIndex((o) => o.textContent === words); fire("change"); },
      twice: (row: string, column: string) => {
        const i = [...h.dialog().querySelectorAll(".head > [role=columnheader]")].findIndex((e) => e.textContent?.startsWith(column));
        for (let n = 0; n < 2; n++) h.rows().find((r) => r.querySelector(".f")?.textContent === row)?.children[i]?.dispatchEvent(event("click", { clientX: 5, clientY: 5, shiftKey: false }));
      },
    };
  };

  it("opens on a second press, saves with Enter as one step, and ticks nothing by it", async () => {
    const { h } = await alone(FOUR);
    const c = boxOf(h);
    await h.says("Press a value twice to change it.");
    c.twice("Birch", "Value");
    expect([c.name(), c.box()?.value, h.names()]).toEqual(["Value of Birch", "1", "Acme,Birch,Cedar,Dune"]);
    c.type("lots");
    c.key("Enter");
    await h.says("The value must be a number.");
    expect(h.api().deals.get("b")?.value).toBe(1);
    c.type("1,250");
    c.key("Enter");
    await h.says("Value of Birch is now 1,250.");
    expect(h.stored("deals").map((r) => r.value)).toEqual([3, 1250, null, 2]);
    // The next row is where Enter goes on, in the same field.
    expect([c.box(), h.dialog().querySelector(".sheet")?.getAttribute("aria-activedescendant")]).toEqual([null, "r2"]);
    h.key("Enter");
    expect(c.name()).toBe("Value of Cedar");
    c.type("7");
    c.key("Escape");
    expect([c.box(), h.api().deals.get("c")?.value]).toEqual([null, null]);
    await h.press("Undo");
    await h.says("It is as it was before.");
    expect(h.api().deals.get("b")?.value).toBe(1);
  });

  it("goes along a row with Tab, and a value that was only looked at is not saved", async () => {
    const person = (id: string, name: string): [string, unknown] => [`tb:people:${id}`, { id, name, email: "", mobile: "", badge: "", boss: null, vip: false, createdAt: 1, updatedAt: 1 }];
    const { h } = await alone([...FOUR, person("p", "Ann"), person("q", "Bo")]);
    h.choose("Show", "Deals");
    const c = boxOf(h), draws = h.api().draws;
    h.key("ArrowDown");
    h.key("Enter");
    expect(c.name()).toBe("Name of Acme");
    c.key("Tab");
    await wait(() => expect(c.name()).toBe("Stage of Acme"));
    c.pick("Talking");
    c.key("Tab");
    await wait(() => expect(c.name()).toBe("Value of Acme"));
    expect(h.api().deals.get("a")?.stage).toBe("Talking");
    c.key("Tab");
    await wait(() => expect(c.name()).toBe("Due of Acme"));
    c.type("2026-05-01");
    c.key("Tab");
    await wait(() => expect(c.name()).toBe("Who of Acme"));
    c.pick("Bo");
    c.key("Tab", { shiftKey: true });
    await wait(() => expect(c.name()).toBe("Due of Acme"));
    c.type("");
    c.key("Enter");
    await h.says("Due of Acme is now empty.");
    expect(h.api().deals.get("a")).toMatchObject({ name: "Acme", stage: "Talking", value: 3, due: null, who: "q" });
    expect(h.api().draws - draws).toBeLessThanOrEqual(8);
    // Opened again it stands on what the record says.
    c.twice("Acme", "Who");
    expect((c.box() as unknown as HTMLSelectElement).selectedOptions[0]?.textContent).toBe("Bo");
  });

  it("takes what is typed down a column without waiting for each to be saved, also when the list is sorted by it", async () => {
    const { h } = await alone(FOUR);
    const c = boxOf(h);
    await h.press("Value");
    expect(h.names()).toBe("Birch,Dune,Acme,Cedar");
    c.twice("Birch", "Value");
    for (const v of ["90", "80", "70", "60"]) {
      c.type(v);
      c.key("Enter");
      h.key("Enter");
    }
    c.key("Escape");
    await wait(() => expect(h.api().deals.all().map((d) => `${d.name} ${d.value}`)).toEqual(["Acme 70", "Birch 90", "Cedar 60", "Dune 80"]));
    await wait(() => expect(h.names()).toBe("Cedar,Acme,Dune,Birch"));
  });

  it("says once that somebody else changed it meanwhile, and closes when the record is gone", async () => {
    const { h } = await alone(FOUR);
    const c = boxOf(h);
    c.twice("Acme", "Value");
    c.type("40");
    h.api().deals.update("a", { value: 50, stage: "Won" });
    c.key("Enter");
    await h.says("This was changed to “50” in the meantime. Press Enter to put yours in its place.");
    expect(h.api().deals.get("a")?.value).toBe(50);
    c.key("Enter");
    await wait(() => expect(h.api().deals.get("a")).toMatchObject({ value: 40, stage: "Won" }));
    c.twice("Birch", "Value");
    h.api().deals.remove("b");
    await wait(() => expect(c.box()).toBeNull());
  });

  it("takes back one change after the other, with the button or by keyboard, and stays on the row", async () => {
    const { h } = await alone(FOUR);
    const c = boxOf(h), values = () => h.api().deals.all().map((d) => d.value);
    const put = async (row: string, v: string) => { c.twice(row, "Value"); c.type(v); c.key("Enter"); await h.says(`Value of ${row} is now ${v}.`); };
    await put("Acme", "10"); await put("Birch", "20"); await put("Cedar", "30");
    h.tick("Dune");
    await h.press("Archive");
    await h.says("1 deal was archived.");
    await h.press("Undo");
    await h.says("Value of Cedar is now 30.");
    expect(h.names()).toBe("Acme,Birch,Cedar,Dune");
    for (let i = 0; i < 3; i++) h.key("ArrowDown");
    h.key("z", { metaKey: true });
    await h.says("Value of Birch is now 20.");
    expect(values()).toEqual([10, 20, null, 2]);
    expect(h.dialog().querySelector(".sheet")?.getAttribute("aria-activedescendant")).toBe("r2");
    // One that was changed again since stays as it is, and the one before it can still be taken back.
    h.api().deals.update("b", { value: 99 });
    h.key("z", { ctrlKey: true });
    await h.says("1 record was changed since, so it stays.");
    await h.press("Undo");
    await wait(() => expect(values()).toEqual([3, 99, null, 2]));
    await wait(() => expect(h.text()).not.toContain("Undo"));
    h.key("z", { ctrlKey: true });
    expect(values()).toEqual([3, 99, null, 2]);
  });

  it("keeps the lines of a long text, and saves what was typed when the person goes elsewhere", async () => {
    const { p, h } = await alone([deal("a", "Acme", { notes: "One\nTwo" }), deal("b", "Birch")]);
    const c = boxOf(h);
    c.twice("Acme", "Notes");
    expect([c.box()?.tagName, c.box()?.value]).toEqual(["TEXTAREA", "One\nTwo"]);
    c.key("Enter", { shiftKey: true });
    c.type("One\nTwo\nThree");
    c.box()?.blur();
    c.box()?.dispatchEvent(new (p.win as unknown as { Event: typeof Event }).Event("focusout", { bubbles: true }));
    await wait(() => expect(h.api().deals.get("a")?.notes).toBe("One\nTwo\nThree"));
    expect(c.box()).toBeNull();
  });

  it("is not there for who may only look, and says so for a record that is not theirs", async () => {
    const o = office(draft, { levels: true }), sam = o.person("Sam"), kim = o.person("Kim");
    const says = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));
    await says(sam, "Only you"); sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with Sales"); await says(sam, "Shared with Sales");
    sam.add("One");
    await wait(() => expect(o.text()).toContain("One"));
    o.say("Sam", "add");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with");
    kim.add("Mine"); kim.add("Mine too");
    await wait(() => expect(sam.list()).toBe("One:New,Mine:New,Mine too:New"));
    const h = hand(kim), c = boxOf(h);
    await h.open();
    c.twice("One", "Value");
    await h.says("You can change the deals you added. This one is not yours.");
    expect(c.box()).toBeNull();
    c.twice("Mine", "Value");
    c.type("9");
    c.key("Enter");
    await wait(() => expect(hand(sam).api().deals.all().map((d) => d.value)).toEqual([null, 9, null]));
    o.say("Sam", "view");
    await wait(() => expect(h.text()).not.toContain("Press a value twice"));
    c.twice("Mine", "Value");
    await h.says("You can look at these records");
    expect(c.box()).toBeNull();
  });
});

describe("the same one twice, in the window", () => {
  const TWO = [deal("a", "Acme", { value: 3 }, 1), deal("b", " acme", { value: 5, notes: "Called" }, 2), deal("c", "Cedar", {}, 3), deal("e", "cedar", {}, 4)];
  it("shows them side by side, makes them one only when asked, and takes it back", async () => {
    const { h } = await alone(TWO);
    await h.press("Find the same deal twice");
    await h.title("The same deal twice");
    expect(h.text()).toContain("2 to look at. These 2 have the same name.");
    // The one with more in it is offered; what the other says and it does not is crossed out.
    expect([...h.dialog().querySelectorAll("del")].map((d) => d.textContent)).toEqual(["3"]);
    (h.dialog().querySelectorAll("input[type=radio]")[0] as HTMLInputElement).click();
    await wait(() => expect(h.dialog().querySelector("td.on .sub")?.textContent).toBe("From the other"));
    expect(h.stored("deals")).toHaveLength(4);
    await h.press("Join into one");
    await h.says('"Acme" is one deal now, joined from 2.');
    expect(h.api().deals.all().map((d) => [d.name, d.value, d.notes])).toEqual([["Acme", 3, "Called"], ["Cedar", null, ""], ["cedar", null, ""]]);
    await h.press("Leave them");
    await h.says("No two deals have the same name, apart from the ones you left.");
    await h.press("Undo");
    await wait(() => expect(h.api().deals.all()).toHaveLength(4));
    await h.says("These 2 have the same name.");
  });
  const DIFFER = [deal("a", "Acme", { value: 3, stage: "Won", notes: "Called" }, 1), deal("b", "Acme", { value: 5, notes: "Paid" }, 2), deal("c", "Cedar", {}, 3)];
  const picks = (h: Awaited<ReturnType<typeof alone>>["h"], name: string) => (h.dialog().querySelector(`input[aria-label="${name}"]`) as HTMLInputElement).click();
  it("lets the person choose each value, and what knew the other one finds the one that stays", async () => {
    const { h } = await alone(DIFFER);
    await h.press("Find the same deal twice");
    (h.dialog().querySelectorAll("input[name=keep]")[0] as HTMLInputElement).click();
    picks(h, "Value: 5");
    picks(h, "Notes: Keep both");
    // What was chosen is still chosen after the next choice, and only what goes is crossed out.
    await wait(() => expect([...h.dialog().querySelectorAll("del")].map((d) => d.textContent)).toEqual(["New", "3"]));
    await h.press("Join into one");
    await h.says('"Acme" is one deal now, joined from 2.');
    const one = { id: "a", name: "Acme", value: 5, stage: "Won", notes: "Called\n\nPaid" };
    expect(h.api().deals.get("b")).toMatchObject(one);
    // The app itself hears nothing of how that is kept.
    expect(Object.keys(h.api().deals.get("a") ?? {}).filter((k) => k.startsWith("~"))).toEqual([]);
    // Changed since: the rest goes back, the change stays, and both are there again.
    h.api().deals.update("a", { stage: "Talking" });
    await h.press("Undo");
    await wait(() => expect(h.api().deals.get("b")).toMatchObject({ id: "b", value: 5, notes: "Paid" }));
    expect(h.api().deals.get("a")).toMatchObject({ value: 3, stage: "Talking", notes: "Called" });
    await wait(() => expect(h.stored("deals").some((r) => JOINED_FROM in r)).toBe(false));
  });
  it("joins the ones that are ticked, and remembers the ones that were left", async () => {
    const { p, h } = await alone(DIFFER);
    h.tick("Cedar");
    expect(h.text()).not.toContain("Join into one");
    h.key("Home"); h.key(" ");
    await h.press("Join into one…");
    await h.title("Join 2 deals");
    await h.press("Back");
    await h.press("Join into one…");
    picks(h, "Name: Cedar");
    await h.press("Join into one");
    await h.says('"Cedar" is one deal now, joined from 2.');
    await h.title("Look after many at once");
    await h.press("Undo");
    await h.press("Back");
    await h.press("Find the same one twice");
    await h.title("The same deal twice");
    await h.press("Leave them");
    await wait(() => expect(JSON.stringify([...p.kv])).toContain('"left":["deals:a,b"]'));
    await h.press("Show the ones you left");
    await h.says("These 2 have the same name.");
    await h.press("Back");
    await h.title("Records");
  });
  it("draws them again when one of them changes meanwhile", async () => {
    const { h } = await alone(TWO);
    await h.press("Find the same deal twice");
    await h.says("Called");
    h.api().deals.update("b", { notes: "Called twice" });
    await h.says("Called twice");
    h.api().deals.remove("b");
    await wait(() => expect(h.text()).not.toContain("Acme"));
  });
});

describe("while a workspace shares the records", () => {
  it("changes them for everyone, and a person who may only look finds no acts", async () => {
    const o = office(draft), sam = o.person("Sam"), kim = o.person("Kim");
    const says = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));
    await says(sam, "Only you"); sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with Sales"); await says(sam, "Shared with Sales");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with");
    sam.add("One"); sam.add("Two");
    await wait(() => expect(kim.list()).toBe("One:New,Two:New"));
    const h = hand(sam);
    await h.open();
    h.key("a", { ctrlKey: true });
    await h.press("Change a field");
    h.choose("Stage", "Won");
    // Kim changes another field of one of them while the form is open here: both stay.
    const theirs = hand(kim).api().deals;
    theirs.update(theirs.all()[0]?.id ?? "", { value: 7 });
    await wait(() => expect(h.rows()[0]?.textContent).toContain("7"));
    await h.press("Change 2 deals");
    await wait(() => expect(kim.list()).toBe("One:Won,Two:Won"));
    await wait(() => expect(theirs.all().map((d) => d.value)).toEqual([7, null]));
    // Whose they are: the teammates' names, and not where a field is for something else.
    await h.press("Change a field");
    h.choose("Field to change", "Name");
    expect(h.dialog().querySelector("datalist")).toBeNull();
    h.choose("Field to change", "Owner");
    expect([...h.dialog().querySelectorAll("datalist option")].map((o) => (o as HTMLOptionElement).value)).toEqual(["Kim", "Sam"]);
    h.type("Owner", "Kim");
    await h.press("Change 2 deals");
    await wait(() => expect(theirs.all().map((d) => d.owner)).toEqual(["Kim", "Kim"]));
    const vi_ = o.person("Vi", "viewer");
    await says(vi_, "Sam shares"); vi_.press("Open the shared records"); await says(vi_, "You can look");
    await wait(() => expect(vi_.list()).toBe("One:Won,Two:Won"));
    const v = hand(vi_);
    await v.open();
    v.key("a", { ctrlKey: true });
    await v.says("You can look at these records but not change them.");
    expect(v.text()).not.toContain("Change a field");
  });

  it("hands them over together: the name goes in the field for it, and Mini's form opens on the first with a note", async () => {
    const o = office(draft), sam = o.person("Sam"), kim = o.person("Kim");
    const says = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));
    await says(sam, "Only you"); sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with Sales"); await says(sam, "Shared with Sales");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with");
    sam.add("One"); sam.add("Two"); sam.add("Three");
    await wait(() => expect(kim.list()).toBe("One:New,Two:New,Three:New"));
    const h = hand(sam);
    await h.open();
    h.tick("One"); h.tick("Three");
    await h.press("Hand over");
    const box = (name: string) => [...h.dialog().querySelectorAll("select")].find((x) => x.getAttribute("aria-label") === name) as HTMLSelectElement;
    expect([...box("Teammate").options].map((x) => x.textContent)).toEqual(["Kim"]);
    expect(box("Field for their name").selectedOptions[0]?.textContent).toBe("Owner");
    await h.press("Hand over 2 deals…");
    await wait(() => expect(h.dialog().open).toBe(false));
    await wait(() => expect(hand(kim).api().deals.all().map((d) => d.owner)).toEqual(["Kim", "", "Kim"]));
    const item = () => sam.toShell.filter((m) => m.type === "shared.show").at(-1)?.item as { key: string; title: string } | undefined;
    await wait(() => expect(item()?.title).toContain("One"));
    sam.send({ type: "shared.info", key: item()?.key, available: true });
    await wait(() => expect(sam.toShell.filter((m) => m.type === "shared.ask")).toEqual([expect.objectContaining({ act: "handOver", to: { id: "Kim", name: "Kim" }, note: "Also yours now: Three." })]));
    // The change of the field can be taken back; Mini's form is Mini's.
    sam.el("#name").focus();
    await h.open();
    await h.press("Undo");
    await wait(() => expect(hand(kim).api().deals.all().map((d) => d.owner)).toEqual(["", "", ""]));
    // The person's own records go to nobody.
    const h2 = await alone([deal("a", "Acme")]);
    h2.h.key("a", { ctrlKey: true });
    await h2.h.says("Change a field");
    expect(h2.h.text()).not.toContain("Hand over");
  }, 15_000);

  it("lets a person who may only add change and delete their own among the ticked ones, and says how many stay", async () => {
    const o = office(draft, { levels: true }), sam = o.person("Sam"), kim = o.person("Kim");
    const says = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));
    await says(sam, "Only you"); sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with Sales"); await says(sam, "Shared with Sales");
    sam.add("One"); sam.add("Two");
    await wait(() => expect(o.text()).toContain("Two"));
    o.say("Sam", "add");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with");
    await wait(() => expect(kim.list()).toBe("One:New,Two:New"));
    const h = hand(kim), key = kim.el("[data-k=several]");
    // Nothing here is Kim's: there is nothing to select for.
    await wait(() => expect(key.hidden).toBe(true));
    kim.add("Mine"); kim.add("Mine too");
    await wait(() => expect(key.hidden).toBe(false));
    await wait(() => expect(sam.list()).toBe("One:New,Two:New,Mine:New,Mine too:New"));
    key.click();
    await h.title("Select several deals");
    h.tick("One");
    await h.says("You can change the deals you added. The ticked one is not yours.");
    expect(h.text()).not.toContain("Change a field");
    h.key("a", { ctrlKey: true });
    await h.says("2 of them are not yours, so they stay as they are.");
    await h.press("Change a field");
    h.choose("Stage", "Won");
    await h.press("Change 2 deals");
    await wait(() => expect(sam.list()).toBe("One:New,Two:New,Mine:Won,Mine too:Won"));
    await h.says("Stage is now Won in 2 deals.");
    await h.press("Delete");
    await h.press("Delete 2 deals");
    await wait(() => expect(sam.list()).toBe("One:New,Two:New"));
    await h.press("Undo");
    await wait(() => expect(sam.list()).toBe("One:New,Two:New,Mine:Won,Mine too:Won"));
  });
  it("joins for everyone, and only when both and what is linked to them are this person's to change", async () => {
    const o = office(draft, { levels: true }), sam = o.person("Sam"), kim = o.person("Kim");
    const says = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));
    await says(sam, "Only you"); sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with Sales"); await says(sam, "Shared with Sales");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with");
    const s = hand(sam), k = hand(kim);
    const ann = s.api().people.add({ name: "Ann Lee" });
    await wait(() => expect(k.api().people.all()).toHaveLength(1));
    // Kim may add, and change what is Kim's.
    o.say("Sam", "add");
    await wait(() => expect(k.api().can("edit", "people", ann.id)).toBe(false));
    const other = k.api().people.add({ name: "Ann Lee", email: "ann@x.com" });
    await wait(() => expect(s.api().people.all()).toHaveLength(2));
    await k.open();
    await k.press("Find the same person twice");
    await k.says("1 of these is not yours to change");
    const go = [...k.dialog().querySelectorAll("button")].find((b) => b.textContent === "Join into one") as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    const work = s.api().deals.add({ name: "Roof", who: other.id });
    await s.open();
    await s.press("Find the same person twice");
    (s.dialog().querySelectorAll("input[name=keep]")[0] as HTMLInputElement).click();
    await s.press("Join into one");
    await s.says("1 link was moved to it.");
    await wait(() => expect(k.api().people.all()).toHaveLength(1));
    await wait(() => expect(k.api().deals.get(work.id)?.who).toBe(ann.id));
    expect(k.api().people.get(other.id)).toMatchObject({ id: ann.id, email: "ann@x.com" });
    await s.press("Undo");
    await wait(() => expect(k.api().people.all()).toHaveLength(2));
    await wait(() => expect(k.api().deals.get(work.id)?.who).toBe(other.id));
  });
});

describe("while somebody has no connection", () => {
  it("what they write for the one that went belongs to the one that stays, for everybody", async () => {
    const o = office(draft), sam = o.person("Sam"), kim = o.person("Kim"), s = hand(sam), k = hand(kim);
    const says = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));
    await says(sam, "Only you"); sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with Sales"); await says(sam, "Shared with Sales");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with");
    const ann = s.api().people.add({ name: "Ann Lee" }), other = s.api().people.add({ name: "Ann Lee", email: "ann@x.com" });
    await wait(() => expect(k.api().people.all()).toHaveLength(2));
    kim.portal = "down";
    const work = k.api().deals.add({ name: "Roof", who: other.id });
    await s.open();
    await s.press("Find the same person twice");
    (s.dialog().querySelectorAll("input[name=keep]")[0] as HTMLInputElement).click();
    await s.press("Join into one");
    await s.says('"Ann Lee" is one person now, joined from 2.');
    expect(k.api().deals.get(work.id)?.who).toBe(other.id);
    kim.portal = "up";
    kim.win.dispatchEvent(new kim.win.Event("online"));
    for (const p of [s, k]) await vi.waitFor(() => expect(p.api().deals.all().map((d) => d.who)).toEqual([ann.id]), { timeout: 12_000, interval: 50 });
    // Apart again, it is with the one it was written for.
    await s.press("Undo");
    for (const p of [s, k]) await wait(() => expect(p.api().deals.get(work.id)?.who).toBe(other.id));
  }, 20_000);
});

describe("while somebody has no connection, and what they changed was joined into another", () => {
  it("is changed in the one that stays, and only what both changed is asked", async () => {
    const o = office(draft, { merges: true }), sam = o.person("Sam"), kim = o.person("Kim"), s = hand(sam), k = hand(kim);
    const says = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));
    await says(sam, "Only you"); sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with Sales"); await says(sam, "Shared with Sales");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with");
    const ann = s.api().people.add({ name: "Ann Lee" }), other = s.api().people.add({ name: "Ann Lee" });
    await wait(() => expect(k.api().people.all()).toHaveLength(2));
    kim.portal = "down";
    k.api().people.update(other.id, { email: "ann@x.com" });
    await says(kim, "You are offline");
    await s.open();
    await s.press("Find the same person twice");
    (s.dialog().querySelectorAll("input[name=keep]")[0] as HTMLInputElement).click();
    await s.press("Join into one");
    await s.says('"Ann Lee" is one person now, joined from 2.');
    kim.portal = "up";
    kim.win.dispatchEvent(new kim.win.Event("online"));
    for (const p of [s, k]) await vi.waitFor(() => expect(p.api().people.all().map((x) => [x.id, x.email])).toEqual([[ann.id, "ann@x.com"]]), { timeout: 12_000, interval: 50 });
    expect(kim.bar()).not.toContain("both changed");
  }, 20_000);
});

describe("from the app's own list", () => {
  const start = async (kv: [string, unknown][]) => {
    const p = office(draft).person("Me", "member", { team: false, kv });
    await wait(() => expect(p.el("[data-started]")).toBeTruthy());
    return { p, h: hand(p), key: p.el("[data-k=several]") as unknown as HTMLButtonElement };
  };
  it("opens with just what the list shows, in its order, and Done goes back to the button", async () => {
    const { p, h, key } = await start([...FOUR, deal("e", "Elm", { stage: "Won" }, 5)]);
    expect([key.textContent, key.hidden]).toEqual(["Select several", false]);
    key.click();
    await h.title("Select several deals");
    await wait(() => expect(h.names()).toBe("Dune,Cedar,Birch,Acme"));
    expect(h.text()).toContain("4 deals, as in the app");
    // Only this table, and nothing that is about all of it.
    expect(h.text()).not.toContain("Find the same");
    expect(h.dialog().querySelector('select[aria-label="Show"]')).toBeNull();
    h.tick("Cedar"); h.tick("Acme");
    await h.press("Change a field");
    h.choose("Stage", "Talking");
    await h.press("Change 2 deals");
    await wait(() => expect(p.list()).toBe("Acme:Talking,Birch:New,Cedar:Talking,Dune:New,Elm:Won"));
    await h.press("Show all 5");
    await wait(() => expect(h.names()).toContain("Elm"));
    await h.press("Done");
    expect(h.dialog().open).toBe(false);
    await wait(() => expect(p.win.document.activeElement === (key as never)).toBe(true));
    // The Undo is there again from wherever the window is opened.
    await h.open();
    await h.title("Look after many at once");
    await h.says("Stage is now Talking in 2 deals.");
    await h.press("Undo");
    await wait(() => expect(p.list()).toBe("Acme:New,Birch:New,Cedar:New,Dune:New,Elm:Won"));
  });
  it("joins two that were ticked there, and comes back to the list with the Undo", async () => {
    const { p, h, key } = await start(FOUR);
    key.click();
    await h.title("Select several deals");
    h.tick("Acme"); h.tick("Birch");
    await h.press("Join into one…");
    await h.press("Join into one");
    await wait(() => expect(p.list().split(",")).toHaveLength(3));
    await h.title("Select several deals");
    await h.press("Undo");
    await wait(() => expect(p.list()).toBe("Acme:New,Birch:New,Cedar:New,Dune:New"));
  });
  it("stays open on what was there when all of it was deleted, with its Undo", async () => {
    const { p, h, key } = await start(FOUR);
    key.click();
    await h.title("Select several deals");
    h.key("a", { ctrlKey: true });
    await h.press("Delete");
    await h.press("Delete 4 deals");
    await h.says("4 deals were deleted.");
    await h.title("Select several deals");
    expect(h.text()).toContain("No deal is left here.");
    expect(key.hidden).toBe(true);
    await h.press("Undo");
    await wait(() => expect(p.list()).toBe("Acme:New,Birch:New,Cedar:New,Dune:New"));
    await wait(() => expect(h.names()).toBe("Dune,Cedar,Birch,Acme"));
  });
  it("is in the ready-made apps, and follows their search", async () => {
    const made = await makeReady("jobsearch");
    const ready: Draft = { ...withApp(draftOf("focus"), { html: made.html, header: made.header, turns: [], head: -1, snapshots: {} }), name: made.header.name };
    const job = (id: string, name: string, company: string, n: number): [string, unknown] => [`tb:applications:${id}`, { id, job: name, company, stage: "Applied", nextStep: "", nextDate: null, appliedOn: null, place: "", advert: "", about: "", createdAt: n, updatedAt: n }];
    const p = office(ready).person("Me", "member", { team: false, kv: [job("a", "Baker", "Cedar", 1), job("b", "Cook", "Birch", 2), job("c", "Night baker", "Birch", 3), job("d", "Waiter", "Dune", 4)] });
    const bar = await vi.waitFor(() => { const b = p.el("#all-bar"); if (!b?.querySelector("[data-k=several]")) throw new Error("not up yet"); return b; }, { timeout: 4000 });
    const key = bar.querySelector("[data-k=several]") as HTMLButtonElement;
    (p.el('[data-view="all"]') as HTMLElement).click();
    await wait(() => expect(key.hidden).toBe(false));
    const box = bar.querySelector("input") as HTMLInputElement;
    box.value = "birch";
    box.dispatchEvent(new p.win.Event("input", { bubbles: true }) as never);
    key.click();
    const h = hand(p);
    await h.title("Select several jobs");
    await wait(() => expect(h.names().split(",").sort()).toEqual(["Cook", "Night baker"]));
    h.key("a", { ctrlKey: true });
    await h.press("Change a field");
    h.choose("Stage", "Closed");
    await h.press("Change 2 jobs");
    await wait(() => expect(h.stored("applications").filter((r) => r.stage === "Closed").map((r) => r.id).sort()).toEqual(["b", "c"]));
  });
  it("is not there for one record", async () => {
    const { key } = await start([FOUR[0] as [string, unknown]]);
    expect(key.hidden).toBe(true);
  });
});
