// @vitest-environment happy-dom
// Numbers that name records, like INV-0042 (docs/design/builder-record-numbers.md): each is given once, in one person's own records
// and in a team's, also to two people who add at the same moment and to one without a connection.
import { describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { type AppRecord, readTables, RECORD_LIMITS, recordTools, type TableSpec } from "../src/core/app/records";
import { draftOf } from "../src/core/blueprints";
import { readFields } from "../src/core/fieldsEdit";
import type { Draft } from "../src/core/types";
import { office } from "./office";

const tools = recordTools(RECORD_LIMITS);
const FIELDS = { number: "numbered: INV-0001", client: "text!", amount: "number" };
const html = (fields: object = FIELDS, script = "") => `<!doctype html><html><head><title>Invoices</title></head><body><main class="page"><p id="list"></p></main><script type="application/json" data-mini-tables>${JSON.stringify({ invoices: { one: "invoice", title: "client", fields } })}</script><script>${script}</script></body></html>`;
const table = (fields: object) => { const got = readTables(html(fields)); if (got.problems.length) throw new Error(got.problems.join(" ")); return got.tables[0] as TableSpec; };
const t = table({ number: "numbered: INV-0001", client: "text!", amount: "number" });
const said = (fields: object) => readTables(html(fields)).problems.join(" ");

describe("what an app may say", () => {
  it("is the first number, with what stands before it", () => {
    expect(t.fields[0]).toMatchObject({ name: "number", type: "text", works: { op: "numbered", lead: "INV-", width: 4, first: 1 } });
    expect(table({ client: "text", no: "numbered: 1000" }).fields[1]?.works).toMatchObject({ lead: "", width: 4, first: 1000 });
    expect(said({ client: "text", no: "numbered: INV" })).toContain('Write the first one: "numbered: INV-0001"');
    expect(said({ client: "text", no: "numbered: A-1", other: "numbered: B-1" })).toContain("numbers its records twice");
  });
  it("is kept by the fields a person edits, and nobody types a number", () => {
    const page = html({ number: "numbered: INV-0001", client: "text!", amount: "number" });
    const rows = readFields(page)?.tables[0]?.rows;
    expect(rows?.[0]).toMatchObject({ id: "number", type: "numbered", kinds: [] });
    // A field beside it is renamed by hand: how the records are numbered stays letter for letter.
    const now = readFields(html({ number: "numbered: INV-0001", client: "text!", state: "choice: Draft | Sent" }))?.tables ?? [];
    expect(now[0]?.rows.map((r) => r.type)).toEqual(["numbered", "text", "choice"]);
    expect(() => tools.settable(t, "number")).toThrow("Mini gives each invoice its number, once, so it cannot be set.");
  });
});

const rec = (id: string, createdAt: number, more: object = {}) => ({ id, client: id, createdAt, updatedAt: createdAt, ...more }) as AppRecord;
const no = (r: AppRecord | undefined) => tools.numberOf(t, r ?? {});

describe("giving numbers", () => {
  it("goes on from the highest that was ever given, oldest first, and mends two that are alike", () => {
    const high = { "INV-": 6 };
    const got = tools.giveNumbers(t, [rec("c", 3), rec("a", 1), rec("b", 2, { "~:no": "INV-0002" }), rec("d", 4, { "~:no": "INV-0002" })], high);
    expect(got.map((r) => [r.id, no(r)])).toEqual([["a", "INV-0007"], ["c", "INV-0008"], ["d", "INV-0009"]]);
    expect(high).toEqual({ "INV-": 9 });
  });
  it("starts again each year where the year is in it", () => {
    const y = table({ client: "text", no: "numbered: YYYY/001" });
    expect(tools.giveNumbers(y, [rec("a", Date.UTC(2025, 5, 1)), rec("b", Date.UTC(2026, 5, 1)), rec("c", Date.UTC(2026, 6, 1))], {}).map((r) => tools.numberOf(y, r))).toEqual(["2025/001", "2026/001", "2026/002"]);
  });
  it("leaves examples alone, and finds a record by its number", () => {
    expect(tools.giveNumbers(t, [rec("a", 1, { demo: true })], {})).toEqual([]);
    const all = [rec("a", 1, { "~:no": "INV-0001" }), rec("b", 2, { "~:no": "INV-0002" })];
    expect([tools.pick(t, all, "INV-0002").id, tools.pick(t, all, "inv-0001 a").id, tools.called(t, all[0] as AppRecord)]).toEqual(["b", "a", "INV-0001 a"]);
  });
});

// ---- the page, and two people -----------------------------------------------------------------------------------

interface Invoices { all(): AppRecord[]; add(v: object): AppRecord; get(id: string): AppRecord; update(id: string, v: object): AppRecord; remove(id: string): void; reason(r: object, f: string): string }
const draft: Draft = {
  ...withApp(draftOf("focus"), { html: html({ number: "numbered: INV-0001", client: "text!", amount: "number" }, `const invoices = mini.table("invoices"), list = document.getElementById("list"); window.api = invoices; window.kept = localStorage;
const draw = () => { list.textContent = invoices.all().map((r) => (r.number || "?") + " " + r.client).sort().join(", "); }; invoices.onChange(draw); draw();
document.body.setAttribute("data-started", "");`), header: { name: "Invoices", description: "Invoices.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} }),
  name: "Invoices",
};
type Office = ReturnType<typeof office>;
type Person = ReturnType<Office["person"]>;
const wait = (what: () => void, timeout = 5000) => vi.waitFor(what, { timeout, interval: 10 });
const api = (p: Person) => (p.win as unknown as { api: Invoices }).api;
const says = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));
const alone = async (kv: [string, unknown][] = []) => {
  const p = office(draft).person("Me", "member", { team: false, kv });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  return p;
};
const kept = (id: string, n: number, more: object = {}): [string, unknown] => [`tb:invoices:${id}`, { id, client: id, amount: null, createdAt: n, updatedAt: n, ...more }];
const share = async (p: Person, how = "Share with Sales") => { await says(p, "Only you"); p.press("Share"); await says(p, "Share this app"); p.press(how); await says(p, "Shared with Sales"); };

describe("one person", () => {
  it("has the number at once, and one that was removed never comes again", async () => {
    const p = await alone(), a = api(p).add({ client: "Harbor" });
    expect([a.number, api(p).add({ client: "Quarry" }).number]).toEqual(["INV-0001", "INV-0002"]);
    api(p).remove(api(p).all().find((r) => r.client === "Quarry")?.id ?? "");
    await wait(() => expect(p.list()).toBe("INV-0001 Harbor"));
    await new Promise((r) => setTimeout(r, 400));
    const again = await alone([...p.kv]);
    expect(again.list()).toBe("INV-0001 Harbor");
    expect(api(again).add({ client: "Third" }).number).toBe("INV-0003");
    expect(api(again).update(a.id, { amount: 5 }).number).toBe("INV-0001");
    // Like a field that is worked out: what a script gives for it changes nothing.
    expect(api(again).update(a.id, { number: "INV-0007" }).number).toBe("INV-0001");
  });
  it("does not give a number again that the Agent, or another computer, gave to one that is gone", async () => {
    const p = await alone();
    api(p).add({ client: "Harbor" });
    // They write how far the numbers went where this page keeps it, and it hears of that while it is open.
    (p.win as unknown as { kept: Storage }).kept.setItem("app:numbers", JSON.stringify({ invoices: { "INV-": 4 } }));
    expect(api(p).add({ client: "Quarry" }).number).toBe("INV-0005");
  });
  it("gets numbers for the records that were there before the table had any", async () => {
    const p = await alone([kept("b", 2), kept("a", 1)]);
    await wait(() => expect(p.list()).toBe("INV-0001 a, INV-0002 b"));
    await wait(() => expect(JSON.stringify(p.kv.get("tb:invoices:b"))).toContain("INV-0002"));
  });
});

describe("two people", () => {
  const both = async (on: object = {}, kv: [string, unknown][] = []) => {
    const o = office(draft, { merges: true, ...on }), sam = o.person("Sam", "member", { kv }), kim = o.person("Kim");
    await share(sam, kv.length ? `Share with my ${kv.length} records` : undefined);
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with");
    return { o, sam, kim };
  };
  const numbersOf = (p: Person) => api(p).all().map((r) => String(r.number ?? "")).sort();
  it("who add at the same moment get two numbers, and both see the same", async () => {
    const { sam, kim } = await both();
    for (let i = 0; i < 4; i++) { api(sam).add({ client: `S${i}` }); api(kim).add({ client: `K${i}` }); }
    for (const p of [sam, kim]) await wait(() => expect(numbersOf(p)).toEqual(["INV-0001", "INV-0002", "INV-0003", "INV-0004", "INV-0005", "INV-0006", "INV-0007", "INV-0008"]));
    expect(sam.list()).toBe(kim.list());
  }, 20_000);
  it("one of them without a connection: no number until it is back, and then the next", async () => {
    const { sam, kim } = await both();
    sam.portal = "down";
    const a = api(sam).add({ client: "Train" });
    expect(a.number).toBeFalsy();
    expect(api(sam).reason(a, "number")).toContain("when Mini reaches the workspace");
    api(kim).add({ client: "Desk" });
    await wait(() => expect(kim.list()).toBe("INV-0001 Desk"));
    sam.portal = "up";
    sam.win.dispatchEvent(new sam.win.Event("online"));
    for (const p of [sam, kim]) await wait(() => expect(p.list()).toBe("INV-0001 Desk, INV-0002 Train"), 20_000);
  }, 30_000);
  it("what a person had before keeps its number when they share, and a number is not given twice after a removal", async () => {
    const { sam, kim } = await both({}, [kept("a", 1, { "~:no": "INV-0007" }), kept("b", 2)]);
    for (const p of [sam, kim]) await wait(() => expect(p.list()).toMatch(/^INV-0007 a, INV-0008 b$/));
    api(kim).remove("b");
    await wait(() => expect(sam.list()).toBe("INV-0007 a"));
    api(sam).add({ client: "New" });
    for (const p of [sam, kim]) await wait(() => expect(p.list()).toBe("INV-0007 a, INV-0009 New"));
  }, 20_000);
  it("whoever stops sharing can keep a copy, with the numbers the team gave", async () => {
    const { sam } = await both({}, [kept("a", 1, { "~:no": "INV-0007" }), kept("b", 2)]);
    await wait(() => expect(sam.list()).toBe("INV-0007 a, INV-0008 b"));
    sam.press("Manage"); await says(sam, "Stop sharing for everyone"); sam.press("Stop sharing for everyone");
    await says(sam, "keep a copy"); sam.press("Stop and keep a copy for me");
    await says(sam, "Only you");
    await wait(() => expect(sam.list()).toBe("INV-0007 a, INV-0008 b"));
    expect(api(sam).add({ client: "Next" }).number).toBe("INV-0009");
  }, 20_000);
  it("somebody who may only add gets numbers for their own", async () => {
    const { o, sam, kim } = await both({ levels: true });
    o.say("Sam", "add", "Kim");
    api(sam).add({ client: "Sam's" });
    await wait(() => expect(kim.list()).toBe("INV-0001 Sam's"));
    api(kim).add({ client: "Kim's" });
    for (const p of [sam, kim]) await wait(() => expect(p.list()).toBe("INV-0001 Sam's, INV-0002 Kim's"));
  }, 20_000);
});
