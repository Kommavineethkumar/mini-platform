// @vitest-environment happy-dom
// Totals of a list, dates that are worked out, and plain words where there is no answer (docs/design/builder-worked-out.md): the sums
// alone, in an app's own page, in Mini's Records window, and with two people who change the same record at once or without a connection.
import { describe, expect, it, vi } from "vitest";
import { blocksFor } from "../src/core/app/kit";
import { withApp } from "../src/core/app/history";
import { jobTables } from "../src/core/app/jobs";
import { type AppRecord, readTables, RECORD_LIMITS, recordTools, type TableField, type TableSpec } from "../src/core/app/records";
import { draftOf } from "../src/core/blueprints";
import type { Draft } from "../src/core/types";
import { office } from "./office";

const tools = recordTools(RECORD_LIMITS);
const FIELDS = {
  item: "text!", price: "number", amount: "number", rating: "number", year: "number", sent: "date", terms: "number",
  total: "worked: price times amount", each: "worked: total divided by amount", due: "worked: terms days after sent", left: "worked: today days until due",
};
const html = (fields: object = FIELDS, script = "") => `<!doctype html><html><head><title>Orders</title></head><body><main class="page"><p id="list"></p><input id="name"><button id="add">Add</button></main><script type="application/json" data-mini-tables>${JSON.stringify({ orders: { one: "order", title: "item", fields } })}</script><script>${script}</script></body></html>`;
const table = (fields: object = FIELDS) => { const got = readTables(html(fields)); if (got.problems.length) throw new Error(got.problems.join(" ")); return got.tables[0] as TableSpec; };
const t = table();
const field = (name: string) => t.fields.find((f) => f.name === name) as TableField;
const rec = (values: object) => tools.work(t, { item: "x", price: null, amount: null, rating: null, year: null, sent: null, terms: null, ...values } as Record<string, unknown>);
const why = (name: string, values: object = {}) => tools.unworked(t, rec(values), name);

describe("a date that is worked out", () => {
  const day = (op: string, n: number, from: string, kind = "date") => tools.work(table({ item: "text", n: "number", d: kind, x: `worked: n ${op} d` }), { n, d: from } as Record<string, unknown>).x;
  it("is a date field, so days until it can be counted from it", () => {
    expect([field("due").type, field("left").type]).toEqual(["date", "number"]);
    expect(rec({ sent: "2026-01-15", terms: 30 }).due).toBe("2026-02-14");
  });
  it("counts over the ends of months, years and clock changes", () => {
    expect(day("days after", 1, "2028-02-28")).toBe("2028-02-29");
    expect(day("days before", 60, "2026-04-01")).toBe("2026-01-31");
    expect(day("days after", 2, "2026-12-31T23:30", "datetime")).toBe("2027-01-02");
    expect(day("months after", 1, "2026-01-31")).toBe("2026-02-28");
    expect(day("months after", 14, "2026-12-31")).toBe("2028-02-29");
    expect(day("months after", -3, "2026-01-15")).toBe("2025-10-15");
    expect(day("days after", 2.4, "2026-01-01")).toBe("2026-01-03");
  });
  it("has none that no calendar here holds", () => {
    expect([day("days after", 1e12, "2026-01-01"), day("days after", 1e300, "2026-01-01"), day("months after", 1e6, "2026-01-01")]).toEqual([null, null, null]);
    expect(why("due", { sent: "2026-01-01", terms: 1e12 })).toBe("That date is too far away");
  });
  it("takes a number first and a date second, and says so", () => {
    const said = (work: string) => readTables(html({ item: "text", n: "number", d: "date", x: work })).problems.join(" ");
    expect(said("worked: d days after n")).toContain("days after, days before and months after take a number and then a date");
    expect(said("worked: n days after d") + said("worked: 30 days after d") + said("worked: n days after today")).toBe("");
  });
});

describe("why there is no answer", () => {
  it("names what is empty, however deep it lies", () => {
    expect(why("total")).toBe("Price and amount are empty");
    expect(why("total", { price: 2 })).toBe("Amount is empty");
    expect(why("left", { terms: 3 })).toBe("Sent is empty");
  });
  it("says what cannot be done", () => {
    expect(why("each", { price: 2, amount: 0 })).toBe("Amount is 0, and nothing can be divided by 0");
    expect(why("total", { price: 1e300, amount: 1e300 })).toBe("The answer is too large");
  });
  it("is nothing where there is an answer, or no sum", () => {
    expect([why("total", { price: 2, amount: 0 }), why("price"), why("nothing")]).toEqual(["", "", ""]);
  });
});

describe("a total", () => {
  const of = (...values: unknown[]) => tools.total("price", values.map((price) => ({ price })));
  it("adds up without dust, and counts what has none", () => {
    expect(of(0.1, 0.2, 0.3)).toEqual({ sum: 0.6, average: 0.2, lowest: 0.1, highest: 0.3, count: 3, missing: 0 });
    expect(of(5, null, -2, "", "7")).toMatchObject({ sum: 3, average: 1.5, count: 2, missing: 3 });
    expect(of(...Array.from({ length: 10_000 }, () => 0.01)).sum).toBe(100);
    expect(of(1e16, 1, -1e16).sum).toBe(1);
  });
  it("of nothing is nothing, and one that is too large says so", () => {
    // An average is said to the cent, or as finely as the numbers themselves.
    expect(of(24.5, 39.9, 7.25, 9.9).average).toBe(20.39);
    expect(of(0.125, 0.25).average).toBe(0.188);
    expect(of()).toEqual({ sum: 0, average: null, lowest: null, highest: null, count: 0, missing: 0 });
    expect(of(1e308, 1e308)).toMatchObject({ sum: null, average: null });
    expect([tools.totalWords(field("price"), of(null)), tools.totalWords(field("price"), of(1e308, 1e308)), tools.totalWords(field("price"), of(1200, 40)), tools.totalWords(field("price"), of(1, null)), tools.totalWords(field("price"), of(1, null, null))])
      .toEqual(["No price yet", "Too large to add up", (1240).toLocaleString(), "1 (1 has no price)", "1 (2 have no price)"]);
  });
  it("is of what is worth adding up", () => {
    expect(["price", "amount", "rating", "year", "sent", "total", "left"].map((n) => tools.adding(t, field(n)))).toEqual(["average", "sum", "average", "", "", "sum", "average"]);
  });
  it("in an app in another language is the number and what is empty, without English around it", () => {
    const rows = [rec({ id: "a", price: 2, amount: 3 }), rec({ id: "b", price: 5 }), rec({ id: "c", price: 5, amount: 0 })] as AppRecord[];
    document.documentElement.lang = "de";
    try {
      const said = tools.counting(t, () => rows);
      expect([said.total("total").text, said.total("rating").text, said.total("total").missing]).toEqual(["6", "–", 1]);
      expect([said.reason(rows[0], "total"), said.reason(rows[1], "total"), said.reason(rows[2], "each")]).toEqual(["", "amount: –", "–"]);
    } finally { document.documentElement.lang = ""; }
    expect(tools.counting(t, () => rows).total("total").text).toBe("6 (1 has no total)");
  });
  it("is there for a job as for a page", () => {
    const rows = [{ id: "a", item: "A", price: 2, amount: 3 }, { id: "b", item: "B", price: 2, amount: null }].map((r, i) => tools.read(t, { ...r, createdAt: i, updatedAt: i }) as AppRecord);
    const orders = jobTables([t], tools, new Map([["orders", rows]]), 100).table("orders") as { all(): object[]; total(f: string, l?: object[]): { text: string }; reason(r: object | undefined, f: string): string };
    expect(orders.total("total")).toMatchObject({ sum: 6, missing: 1, text: "6 (1 has no total)" });
    expect(orders.reason(orders.all()[1], "total")).toBe("Amount is empty");
    expect(() => orders.total("item")).toThrow('The orders have no number called "item".');
  });
});

// ---- the page, the window and two people -----------------------------------------------------------------------

interface Orders { all(): AppRecord[]; add(v: object): AppRecord; get(id: string): AppRecord; update(id: string, v: object, was?: object): AppRecord; total(f: string, list?: AppRecord[]): { sum: number | null; text: string }; reason(r: AppRecord, f: string): string }
const draft: Draft = {
  ...withApp(draftOf("focus"), { html: html(FIELDS, `const orders = mini.table("orders"), list = document.getElementById("list"); window.api = orders;
const draw = () => { list.textContent = orders.total("total").text; }; orders.onChange(draw); draw();
document.getElementById("add").addEventListener("click", () => { orders.add({ item: document.getElementById("name").value }); });
document.body.setAttribute("data-started", "");`), header: { name: "Orders", description: "Orders.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} }),
  name: "Orders",
};
type Person = ReturnType<ReturnType<typeof office>["person"]>;
const wait = (what: () => void) => vi.waitFor(what, { timeout: 4000, interval: 10 });
const api = (p: Person) => (p.win as unknown as { api: Orders }).api;
const says = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));
const order = (id: string, item: string, more: object = {}, n = 1): [string, unknown] => [`tb:orders:${id}`, { id, item, price: null, amount: null, rating: null, year: null, sent: null, terms: null, ...more, createdAt: n, updatedAt: n }];
const inside = (p: Person, s: string) => p.el(s)?.shadowRoot as unknown as ShadowRoot;
const windowOf = async (p: Person) => {
  await wait(() => expect(inside(p, "[data-mini-records]")).toBeTruthy());
  (inside(p, "[data-mini-records]").querySelector("button") as HTMLButtonElement).click();
  const dialog = () => inside(p, "[data-mini-records-window]").querySelector("dialog") as HTMLDialogElement;
  const event = (type: string, more = {}) => Object.assign(new p.win.Event(type, { bubbles: true, cancelable: true }), more) as never;
  await vi.waitFor(() => { const b = [...dialog().querySelectorAll("button")].find((x) => x.textContent?.startsWith("Open the table")); if (!b) throw new Error("no table yet"); b.click(); }, { timeout: 4000 });
  await wait(() => expect(dialog().querySelector(".foot")).toBeTruthy());
  const cells = (row: Element) => [...row.children].slice(1).map((c) => (c.querySelector("select") ? (c.querySelector("select") as HTMLSelectElement).selectedOptions[0]?.textContent : [...c.children].map((x) => x.textContent).filter(Boolean).join(" / ")));
  return {
    dialog, event,
    foot: () => { const f = dialog().querySelector<HTMLElement>(".foot"); return !f || f.hidden ? null : cells(f); },
    row: (i: number) => cells([...dialog().querySelectorAll(".rows .line")][i] as Element),
    names: () => [...dialog().querySelectorAll(".rows .line .f")].map((x) => x.textContent).join(),
    type: (words: string) => { const i = dialog().querySelector("input[aria-label='Search orders']") as HTMLInputElement; i.value = words; i.dispatchEvent(event("input")); },
    pick: (option: string) => { const s = dialog().querySelector(".foot select") as HTMLSelectElement; s.selectedIndex = [...s.options].findIndex((o) => o.textContent?.startsWith(option)); s.dispatchEvent(event("change")); },
    tick: (item: string) => [...dialog().querySelectorAll(".rows .line")].find((r) => r.querySelector(".f")?.textContent === item)?.querySelector("span")?.dispatchEvent(event("click")),
    head: (label: string) => ([...dialog().querySelectorAll("button")].find((b) => b.textContent?.startsWith(label)) as HTMLButtonElement).click(),
  };
};
const THREE = [order("a", "Soap", { price: 2.5, amount: 4 }, 1), order("b", "Brush", { price: 10, amount: 1, rating: 4 }, 2), order("c", "Cloth", { price: 3 }, 3)];
const alone = async (kv: [string, unknown][]) => {
  const p = office(draft).person("Me", "member", { team: false, kv });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  return p;
};

describe("Mini's Records window", () => {
  it("shows what is worked out, finds and sorts by it, and says why one is empty", async () => {
    const w = await windowOf(await alone(THREE));
    expect(w.row(0)).toEqual(["Soap", "2.5", "4", "", "", "", "", "10", "2.5", "Terms and sent are empty", "Terms and sent are empty"]);
    expect(w.row(2)[7]).toBe("Amount is empty");
    w.head("Total");
    expect(w.names()).toBe("Soap,Brush,Cloth");
    w.type("10");
    expect(w.names()).toBe("Soap,Brush");
  });
  it("has a line under the numbers: of all, of what is found, or of what is ticked", async () => {
    const w = await windowOf(await alone(THREE));
    expect(w.foot()).toEqual(["Total of 3", "5.17 / average", "5 / 1 empty", "4 / average, 2 empty", "", "", "", "20 / 1 empty", "6.25 / average, 1 empty", "", ""]);
    w.pick("Highest");
    expect(w.foot()?.slice(0, 3)).toEqual(["Highest of 3", "10", "4 / 1 empty"]);
    w.pick("Total");
    w.tick("Soap"); w.tick("Brush");
    expect(w.foot()?.slice(0, 3)).toEqual(["Total of 2", "6.25 / average", "5"]);
    w.tick("Brush");
    expect(w.foot()).toBeNull();
  });
  it("follows a change that is made elsewhere", async () => {
    const p = await alone(THREE), w = await windowOf(p);
    api(p).update("c", { amount: 2 });
    await wait(() => expect(w.foot()?.[7]).toBe("26"));
    expect(w.row(2)[7]).toBe("6");
  });
});

describe("two people", () => {
  const shared = async () => {
    const o = office(draft, { merges: true }), sam = o.person("Sam"), kim = o.person("Kim");
    await says(sam, "Only you"); sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with Sales"); await says(sam, "Shared with Sales");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with");
    const id = api(sam).add({ item: "Soap", price: 2, amount: 3 }).id;
    api(sam).add({ item: "Brush", price: 1, amount: 1 });
    await wait(() => expect(kim.list()).toBe("7"));
    return { o, sam, kim, id };
  };
  it("who change the two sides at once both get the sum of what is kept, and nothing of it is sent", async () => {
    const { o, sam, kim, id } = await shared();
    api(sam).update(id, { price: 5 });
    api(kim).update(id, { amount: 10 });
    for (const p of [sam, kim]) await wait(() => expect([p.list(), api(p).get(id).total]).toEqual(["51", 50]));
    expect(o.text()).not.toMatch(/"(?:total|each|due|left)":/);
  });
  it("one of them without a connection: the sum is right there, and for both once it is back", async () => {
    const { sam, kim, id } = await shared();
    sam.portal = "down";
    api(sam).update(id, { amount: 4 });
    expect(api(sam).get(id).total).toBe(8);
    await wait(() => expect(sam.list()).toBe("9"));
    api(kim).update(id, { price: 6 });
    await wait(() => expect(kim.list()).toBe("19"));
    sam.portal = "up";
    sam.win.dispatchEvent(new sam.win.Event("online"));
    for (const p of [sam, kim]) await vi.waitFor(() => expect([p.list(), api(p).get(id).total]).toEqual(["25", 24]), { timeout: 20_000, interval: 50 });
  }, 30_000);
  it("who may not see the records get no number of them", async () => {
    const o = office(draft, { levels: true }), sam = o.person("Sam"), kim = o.person("Kim");
    await says(sam, "Only you"); sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with Sales"); await says(sam, "Shared with Sales");
    api(sam).add({ item: "Soap", price: 987, amount: 3 });
    o.say("Sam", "none", "Kim");
    await wait(() => expect(sam.list()).toBe((2961).toLocaleString()));
    await new Promise((r) => setTimeout(r, 200));
    expect(api(kim).total("total")).toMatchObject({ sum: 0, count: 0, text: "No total yet" });
    expect(kim.win.document.documentElement.outerHTML).not.toMatch(/987|2,?961/);
  });
});

describe("the page of one record in a list made without a model", () => {
  it("says why a sum has no answer, where any other empty field stays out", () => {
    const tables = { invoices: { one: "invoice", title: "client", fields: { client: "text!", sent: "date", terms: "number", due: "worked: terms days after sent" }, added: ["due"] } };
    document.body.innerHTML = `<script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script>`;
    const make = (handle: object) => new Function("mini", `${blocksFor("tableFields();")}\nreturn tableFields;`)({ table: () => handle })("invoices", { date: String }) as { lines(r: object, own: string[]): string[][] };
    const r = { client: "Harbor Coffee", sent: "2026-12-01", terms: null, due: null }, reason = () => "Terms is empty";
    expect(make({ reason }).lines(r, ["sent", "terms"])).toEqual([["Sent", "2026-12-01"], ["Due", "Terms is empty"]]);
    expect(make({ reason: () => "" }).lines({ ...r, terms: 30, due: "2026-12-31" }, ["sent"])).toEqual([["Sent", "2026-12-01"], ["Due", "2026-12-31"]]);
    // A page that runs in an older Mini goes on without it.
    expect(make({}).lines(r, ["sent"])).toEqual([["Sent", "2026-12-01"]]);
  });
});
