// @vitest-environment happy-dom
// What happens by itself in an app made in Builder (sdk/types/recordRules.ts): a record that reaches a stage gets a person, a date or a
// next step, whoever moves it there; the page says why and puts it back. Several invented people, alone and in a team.
import { describe, expect, it, vi } from "vitest";
import { recordBulk } from "../src/core/app/bulk";
import { withApp } from "../src/core/app/history";
import { type AppRecord, RECORD_LIMITS, recordTools, readTables, type TableSpec, tablesOf } from "../src/core/app/records";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import type { AppDraft, Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";
import { repeatRules } from "@mini/types/recordRepeat";
import { ruleTools } from "@mini/types/recordRules";
import { composeApp } from "../src/core/ready/compose";
import { HOME } from "../src/core/ready/home";
import { PEOPLE } from "../src/core/ready/people";
import { WORK } from "../src/core/ready/work";
import { office } from "./office";

const RULES = { "stage: Won": { owner: "me", followUp: "3 days after signed", "note?": "Send the contract" }, "stage: Lost": { followUp: "" } };
const DEALS = { one: "deal", title: "name", rules: RULES, fields: { name: "text!", stage: "choice: New | Won | Lost", owner: "text", signed: "date", followUp: "date", note: "long", again: "yesno" } };
const html = (deals: object = DEALS, more = "") => `<!doctype html><html><head><title>Deals</title></head><body><main class="page"><ul id="list"></ul><input id="name"><button id="add">Add</button></main>
<script type="application/json" data-mini-tables>${JSON.stringify({ deals })}</script>${more}<script>
const deals = mini.table("deals"), list = document.getElementById("list");
window.api = { deals, can: (what, id) => mini.can(what, "deals", id) };
const draw = () => { list.textContent = deals.all().map((d) => [d.name, d.stage, d.owner, d.followUp].join(":")).join(","); };
deals.onChange(draw); draw();
document.getElementById("add").addEventListener("click", () => { deals.add({ name: document.getElementById("name").value, signed: "2030-01-07" }); });
document.body.setAttribute("data-started", "");
</script></body></html>`;
const draftFor = (page: string): Draft => ({ ...withApp(draftOf("focus"), { html: page, header: { name: "Deals", description: "Deals.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} } as AppDraft), name: "Deals" }) as Draft;
const deal = (id: string, o: object = {}): AppRecord => ({ id, createdAt: 1, updatedAt: 1, name: "Roof", stage: "New", owner: "", signed: "2030-01-07", followUp: null, note: "", again: false, ...o });
const key = (id: string) => `tb:deals:${id}`;
const wait = <T>(what: () => T) => vi.waitFor(what, { timeout: 4000, interval: 10 });
interface Table { all(): AppRecord[]; get(id: string): AppRecord | null; why(id: string): { text: string; undo(): AppRecord | null } | null; update(id: string, v: object, opened?: object): AppRecord; remove(id: string): AppRecord; restore(r: object | null, saved?: object): AppRecord | null; add(v: object): AppRecord; examples(v: object[]): void }
type Person = ReturnType<ReturnType<typeof office>["person"]>;
const api = (p: Person) => (p.win as unknown as { api: { deals: Table; can(what: string, id?: string): boolean } }).api;
const alone = async (kv: AppRecord[], page = html()) => {
  const p = office(draftFor(page)).person("Me", "member", { team: false, kv: kv.map((r) => [key(r.id), r] as [string, unknown]) });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  return p;
};
/** Mini's line at the foot of the page. */
const line = (p: Person) => p.win.document.querySelector("[data-mini-acted]")?.shadowRoot?.querySelector("section") as unknown as HTMLElement | null | undefined;
const words = (p: Person) => line(p)?.querySelector("div")?.textContent ?? "";
const press = (p: Person, label: string) => ([...(line(p)?.querySelectorAll("button") ?? [])].find((b) => b.textContent === label) as HTMLElement).click();

describe("the declaration", () => {
  it("is read with the table, says what is wrong, and brings no code into an app without it", () => {
    expect(readTables(html()).problems).toEqual([]);
    expect(tablesOf(html())[0]?.rules).toHaveLength(2);
    expect(readTables(html({ ...DEALS, rules: { "stage: Sold": { owner: "me" } } })).problems).toEqual(['"rules" of the table "deals", "stage: Sold", says what "stage" never is. It is one of "New", "Won", "Lost".']);
    const { rules: _r, ...plain } = DEALS, files = (page: string) => Object.values(unzipStored(installPackage(draftFor(page)))).join();
    expect(files(html(plain))).not.toContain("data-mini-acted");
    expect(files(html())).toContain("data-mini-acted");
  });
  it("sets nothing that says when the next one comes", () => {
    const fields = { ...DEALS.fields, due: "date", again: "repeat: due" }, page = (rules: object) => readTables(html({ ...DEALS, fields: { ...fields, stage: "choice: New | Done" }, rules })).problems.join();
    expect(page({ "stage: Done": { due: "today" } })).toMatch(/when the next one comes/);
    expect(page({ "stage: Done": { followUp: "today" } })).toBe("");
  });
});

describe("in the page", () => {
  it("sets the fields in the same change, says why, and Undo leaves the stage", async () => {
    const p = await alone([deal("a")]), { deals } = api(p);
    const r = deals.update("a", { stage: "Won" });
    // Nobody's name is known in an app of one's own.
    expect(r).toMatchObject({ owner: "", followUp: "2030-01-10", note: "Send the contract" });
    expect(r).not.toHaveProperty("_auto");
    expect(deals.all()[0]).not.toHaveProperty("_auto");
    expect(words(p)).toBe("Stage became Won, so Follow up is 10 January 2030 and Note is “Send the contract”.");
    expect(deals.why("a")?.text).toBe(words(p));
    await wait(() => expect(p.kv.get(key("a"))).toMatchObject({ followUp: "2030-01-10", _auto: { did: [{ field: "stage" }] } }));
    press(p, "Undo");
    expect(deals.get("a")).toMatchObject({ stage: "Won", followUp: null, note: "" });
    expect([deals.why("a"), line(p)]).toEqual([null, undefined]);
    await wait(() => expect(p.kv.get(key("a"))).toMatchObject({ stage: "Won", followUp: null, _auto: null }));
  });
  it("leaves alone what the person says in the same change, also in a form of the app's own", async () => {
    const p = await alone([deal("a"), deal("b", { note: "Ask about the gutter" })]), { deals } = api(p);
    expect(deals.update("a", { stage: "Won", followUp: "2030-02-01" })).toMatchObject({ followUp: "2030-02-01", note: "Send the contract" });
    const opened = deals.get("b") as AppRecord;
    expect(deals.update("b", { ...opened, stage: "Won" }, opened)).toMatchObject({ followUp: "2030-01-10", note: "Ask about the gutter" });
  });
  it("the app's own Undo, a board's way back and a removal that is taken back all fit", async () => {
    const p = await alone([deal("a", { followUp: "2030-03-03" })]), { deals } = api(p), was = deals.get("a");
    expect(deals.restore(was, deals.update("a", { stage: "Won" }))).toMatchObject({ stage: "New", followUp: "2030-03-03", note: "" });
    await wait(() => expect(line(p)).toBeUndefined());
    deals.update("a", { stage: "Won" });
    expect(deals.update("a", { stage: "New" })).toMatchObject({ followUp: "2030-03-03", note: "" });
    expect(deals.why("a")).toBeNull();
    deals.update("a", { stage: "Won" });
    const text = deals.why("a")?.text;
    deals.restore(deals.remove("a"));
    expect(deals.why("a")?.text).toBe(text);
    // Put back by hand: that is why no more.
    deals.update("a", { followUp: null, note: "Mine" });
    expect(deals.why("a")).toBeNull();
  });
  it("goes with what the table checks: a value that does not fit is left out, and Undo puts back a day that has passed", async () => {
    const page = html({ ...DEALS, checks: { followUp: "today or later", signed: "followUp or earlier" }, defaults: { note: "Call first" }, rules: { "stage: Won": { followUp: "in 2 days", "note?": "Send the contract" }, "stage: Lost": { followUp: "2 days before signed", note: "Ask why" } } });
    const p = await alone([deal("a", { signed: null, followUp: "2020-05-01" }), deal("b", { signed: "2020-01-07" }), deal("c")], page), { deals } = api(p);
    expect(deals.update("a", { stage: "Won" }).followUp).not.toBe("2020-05-01");
    expect(deals.why("a")?.undo()).toMatchObject({ stage: "Won", followUp: "2020-05-01", note: "" });
    // The move goes through, and so does what does fit.
    expect(deals.update("b", { stage: "Lost" })).toMatchObject({ stage: "Lost", followUp: null, note: "Ask why" });
    expect(deals.why("b")?.text).toBe("Stage became Lost, so Note is “Ask why”.");
    // The day would come before the one it was signed: neither it nor a complaint about it reaches the person.
    expect(deals.update("c", { stage: "Won" })).toMatchObject({ stage: "Won", followUp: null, note: "Send the contract" });
    // What a new one starts with is already filled in.
    expect(deals.add({ name: "Shed", stage: "Won" })).toMatchObject({ note: "Call first" });
  });
  it("shows the maker the same with the examples, and with a new record", async () => {
    const p = await alone([], html({ ...DEALS, rules: { ...RULES, "stage: New": { followUp: "1 week after signed" } } })), { deals } = api(p);
    deals.examples([{ name: "Porch", signed: "2030-01-07" }]);
    const id = deals.all()[0]?.id ?? "";
    // Examples stand as they are given.
    expect(deals.get(id)).toMatchObject({ followUp: null });
    deals.update(id, { stage: "Won" });
    expect(words(p)).toContain("Stage became Won");
    press(p, "Undo");
    expect(deals.get(id)).toMatchObject({ stage: "Won", followUp: null, demo: true });
    const own = deals.add({ name: "Roof", signed: "2030-01-07", followUp: "" });
    expect(own).toMatchObject({ followUp: "2030-01-14" });
    expect(words(p)).toBe("Stage is New, so Follow up is 14 January 2030.");
    expect(deals.add({ name: "Wall", signed: "2030-01-07", followUp: "2030-05-05" })).toMatchObject({ followUp: "2030-05-05" });
  });
});

/** The package's worker over `kv`. */
function worker(kv: Map<string, unknown>, page = html()) {
  const cap = async (_c: string, op: string, a: Record<string, unknown> = {}) => {
    const starts = [...kv.keys()].filter((k) => k.startsWith(String(a.prefix ?? ""))).sort();
    if (op === "getPrefix") return { entries: starts.map((k) => ({ key: k, value: structuredClone(kv.get(k)) })) };
    if (op === "list") return { keys: starts };
    if (op === "get") return { value: structuredClone(kv.get(String(a.key)) ?? null) };
    if (op === "getMany") return { values: Object.fromEntries((a.keys as string[]).filter((k) => kv.has(k)).map((k) => [k, structuredClone(kv.get(k))])) };
    if (op === "set") kv.set(String(a.key), a.value);
    if (op === "setMany") for (const [k, v] of Object.entries(a.entries as object)) kv.set(k, v);
    if (op === "delete") kv.delete(String(a.key));
    if (op === "deleteMany") for (const k of a.keys as string[]) kv.delete(k);
    return { ok: true };
  };
  const text = unzipStored(installPackage(draftFor(page)))["worker.js"] ?? "";
  const table = new Function(`return ${text.replace(/^\/\/.*\nexport default /, "").replace(/;\s*$/, "")}`)() as Record<string, (i: unknown, c: unknown) => Promise<Record<string, never>>>;
  return (name: string, input: unknown = {}) => { const id = Object.keys(table).find((k) => k.endsWith(`.${name}.v1`)); if (!id) throw new Error(`no ${name}`); return table[id]?.(input, { cap, log: () => {} }) as Promise<Record<string, AppRecord>>; };
}

describe("while the app is closed", () => {
  it("the Agent moves one and hears what else it set; opened later, the app says why and takes it back", async () => {
    const kv = new Map<string, unknown>([[key("a"), deal("a")]]), run = worker(kv);
    const { item } = await run("deals.update", { id: "a", stage: "Won" });
    expect(item).toMatchObject({ followUp: "2030-01-10", note: "Send the contract" });
    expect(JSON.stringify([item, await run("deals.list")])).not.toContain("_auto");
    const p = await alone([kv.get(key("a")) as AppRecord]);
    expect(line(p)).toBeUndefined();
    expect(api(p).deals.why("a")?.undo()).toMatchObject({ stage: "Won", followUp: null });
    await run("deals.update", { id: "a", stage: "New" });
    expect(kv.get(key("a"))).toMatchObject({ followUp: null, note: "", _auto: null });
    expect((await run("deals.add", { name: "Wall", stage: "Won", signed: "2030-01-07" })).item).toMatchObject({ followUp: "2030-01-10" });
  });
  it("a job does the same, and an import sets nothing", async () => {
    const job = `<script type="text/mini-job" id="tidy" data-title="Close" data-daily="08:30">const d = mini.table("deals"); d.update("a", { stage: "Won" }); d.add({ name: "Porch", stage: "Won", signed: "2030-01-07" }); return d.all().map((x) => x.followUp).join();</script>`;
    const kv = new Map<string, unknown>([[key("a"), deal("a")]]), run = worker(kv, html(DEALS, job));
    expect(await run("job-tidy", { why: "time" })).toMatchObject({ text: "2030-01-10,2030-01-10" });
    await run("deals.import", { records: [{ name: "Old", stage: "Won", signed: "2020-01-07" }] });
    expect([...kv.values()].find((r) => (r as AppRecord).name === "Old")).toMatchObject({ followUp: null });
  });
  it("the Agent moves many at once: each does it, and one yes takes all of it back", async () => {
    const kv = new Map<string, unknown>([[key("a"), deal("a")], [key("b"), deal("b")]]), run = worker(kv);
    const { undo } = await run("deals.import", { records: [{ id: "a", stage: "Won" }, { id: "b", name: "Porch" }] }) as { undo?: { input: Record<string, unknown> } };
    expect([kv.get(key("a")), kv.get(key("b"))]).toMatchObject([{ stage: "Won", followUp: "2030-01-10" }, { name: "Porch", followUp: null }]);
    await run("records.undo", undo?.input ?? {});
    expect([kv.get(key("a")), kv.get(key("b"))]).toMatchObject([{ stage: "New", followUp: null, note: "" }, { name: deal("b").name }]);
  });
  it("keeps the names the fields had before right as well", async () => {
    const kv = new Map<string, unknown>([[key("a"), { ...deal("a"), followUp: undefined, callOn: null }]]), run = worker(kv, html({ ...DEALS, moved: { followUp: "callOn: date" } }));
    await run("deals.update", { id: "a", stage: "Won" });
    expect(kv.get(key("a"))).toMatchObject({ followUp: "2030-01-10", callOn: "2030-01-10" });
  });
});

describe("with records that come back", () => {
  const VISITS = { one: "visit", title: "what", rules: { "status: Done": { doneOn: "same as due", who: "Desk" } }, fields: { what: "text!", due: "date", status: "choice: Planned | Done", doneOn: "date", who: "text", repeats: "repeat: due" } };
  it("the next one starts as people filled the first in, and goes again when that is opened again", async () => {
    const page = html(VISITS), kv = new Map<string, unknown>([[key("a"), { id: "a", createdAt: 1, updatedAt: 1, what: "Boiler", due: "2030-01-07", status: "Planned", doneOn: null, who: "Ana", repeats: "Every week" }]]), run = worker(kv, page);
    const got = await run("deals.update", { id: "a", status: "Done" });
    expect(got).toMatchObject({ item: { doneOn: "2030-01-07", who: "Desk", repeats: "Does not repeat" }, next: { due: "2030-01-14", doneOn: null, who: "Ana", status: "Planned" } });
    expect(kv.get(key("a_r2"))).not.toHaveProperty("_auto");
    await run("deals.update", { id: "a", status: "Planned" });
    expect([...kv.keys()].filter((k) => k.startsWith("tb:"))).toEqual([key("a")]);
    expect(kv.get(key("a"))).toMatchObject({ doneOn: null, who: "Ana", repeats: "Every week", _auto: null });
  });
});

describe("many at once in the Records window", () => {
  it("sets the fields of each, by whoever does it", () => {
    const tools = recordTools(RECORD_LIMITS, repeatRules(), ruleTools()), specs = tablesOf(html()), t = specs[0] as TableSpec, rows = [deal("a"), deal("b", { stage: "Won" }), deal("c", { owner: "Ben" })];
    const plan = recordBulk(tools, specs, () => rows, undefined, () => "Asha").change(t, ["a", "b", "c"], t.fields.find((f) => f.name === "stage") as never, "Won");
    expect(plan.moves.map((m) => [m.to?.id, m.to?.owner, m.to?.followUp])).toEqual([["a", "Asha", "2030-01-10"], ["c", "Asha", "2030-01-10"]]);
    expect(plan.already).toBe(1);
  });
});

describe("in a team", () => {
  const bar = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));
  const team = async (on: { levels?: true } = {}) => {
    const o = office(draftFor(html()), on), asha = o.person("Asha"), ben = o.person("Ben"), chen = o.person("Chen");
    await bar(asha, "Only you"); asha.press("Share"); await bar(asha, "Share this app"); asha.press("Share with Sales"); await bar(asha, "Shared with Sales");
    for (const p of [ben, chen]) { await bar(p, "Asha shares"); p.press("Open the shared records"); await bar(p, "Shared with"); }
    asha.add("Roof");
    for (const p of [ben, chen]) await wait(() => expect(p.list()).toBe("Roof:New::"));
    return { o, asha, ben, chen, all: [asha, ben, chen], id: api(asha).deals.all()[0]?.id ?? "" };
  };
  it("one person moves it, it is theirs for everybody, only they get the line, and anybody can see why and undo it", async () => {
    const { asha, ben, chen, all, id } = await team();
    api(ben).deals.update(id, { stage: "Won" });
    for (const p of all) await wait(() => expect(p.list()).toBe("Roof:Won:Ben:2030-01-10"));
    expect(words(ben)).toBe("Stage became Won, so Owner is Ben, Follow up is 10 January 2030 and Note is “Send the contract”.");
    for (const p of [asha, chen]) expect(line(p)).toBeUndefined();
    expect(api(chen).deals.why(id)?.text).toBe(words(ben));
    api(chen).deals.why(id)?.undo();
    for (const p of all) await wait(() => expect(p.list()).toBe("Roof:Won::"));
    await wait(() => expect(line(ben)).toBeUndefined());
  });
  it("a teammate changes one of the fields it set: the line says what is left, and its Undo stays", async () => {
    const { ben, chen, all, id } = await team();
    api(ben).deals.update(id, { stage: "Won" });
    for (const p of all) await wait(() => expect(p.list()).toBe("Roof:Won:Ben:2030-01-10"));
    api(chen).deals.update(id, { followUp: "2030-02-01" });
    await wait(() => expect(words(ben)).toBe("Stage became Won, so Owner is Ben and Note is “Send the contract”."));
    press(ben, "Undo");
    for (const p of all) await wait(() => expect(p.list()).toBe("Roof:Won::2030-02-01"));
    expect(line(ben)).toBeUndefined();
  });
  it("the Agent moves many of theirs at once: each does it for whoever asked, and the old values put all of it back", async () => {
    const { ben, all, id } = await team();
    const ask = async (records: unknown) => {
      const re = `c${Math.random()}`;
      ben.send({ type: "command", id: re, name: `${draftFor(html()).id}.deals.change-many-shared.v1`, args: { records } });
      return wait(() => { const m = ben.toShell.find((x) => x.re === re) as { output?: { before: unknown[] } } | undefined; expect(m?.output).toBeDefined(); return m?.output; });
    };
    const said = await ask([{ id, stage: "Won" }, { name: "Porch" }]);
    for (const p of all) await wait(() => expect(p.list()).toContain("Roof:Won:Ben:2030-01-10"));
    await ask(said?.before);
    for (const p of all) await wait(() => expect(p.list()).toContain("Roof:New::"));
  });
  it("who may only look changes nothing, and gets no line", async () => {
    const { o, asha, ben, id } = await team({ levels: true });
    o.say("Asha", "view");
    await wait(() => expect(api(ben).can("edit", id)).toBe(false));
    api(asha).deals.update(id, { stage: "Won" });
    await wait(() => expect(ben.list()).toBe("Roof:Won:Asha:2030-01-10"));
    api(ben).deals.why(id)?.undo();
    await new Promise((r) => setTimeout(r, 300));
    for (const p of [asha, ben]) await wait(() => expect(p.list()).toBe("Roof:Won:Asha:2030-01-10"));
  });
  it("two who move it at the same moment end with one owner, and are asked nothing", async () => {
    const { ben, chen, all, id } = await team();
    api(ben).deals.update(id, { stage: "Won" });
    api(chen).deals.update(id, { stage: "Won" });
    await new Promise((r) => setTimeout(r, 600));
    const lists = all.map((p) => p.list());
    expect(new Set(lists).size).toBe(1);
    expect(lists[0]).toMatch(/^Roof:Won:(?:Ben|Chen):2030-01-10$/);
    for (const p of [ben, chen]) expect(p.bar()).not.toMatch(/keep|yours|both/i);
  });
  it("what somebody typed meanwhile stays when a move made with no connection arrives", async () => {
    const { ben, chen, all, id } = await team();
    chen.portal = "down";
    api(chen).deals.update(id, { stage: "Won" });
    expect(api(chen).deals.get(id)).toMatchObject({ owner: "Chen" });
    api(ben).deals.update(id, { owner: "Dana" });
    await wait(() => expect(all[0]?.list()).toBe("Roof:New:Dana:"));
    chen.portal = "up";
    chen.win.dispatchEvent(new chen.win.Event("online"));
    for (const p of all) await vi.waitFor(() => expect(p.list()).toBe("Roof:Won:Dana:2030-01-10"), { timeout: 12_000, interval: 50 });
    expect(chen.bar()).not.toMatch(/yours|both/i);
    expect(api(ben).deals.why(id)?.text).not.toContain("Owner");
  }, 20_000);
});

describe("in a ready-made app", () => {
  const page = (id: string) => { const spec = [...WORK, ...HOME, ...PEOPLE].find((s) => s.id === id); if (!spec) throw new Error(id); return composeApp(spec).html; };
  it("only one with rules has the line on a record's page", () => {
    for (const id of ["desk", "reading", "jobsearch"]) expect(page(id), id).toContain('id="record-why"');
    expect(page("customers")).not.toContain('id="record-why"');
  });
  it("a book that is finished gets today's date, once, and its page says why", async () => {
    const p = office(draftFor(page("reading"))).person("Me", "member", { team: false, kv: [["tb:books:b1", { id: "b1", createdAt: 1, updatedAt: 1, title: "Kitchen", shelf: "Reading", finished: null }]] });
    const press = async (what: () => HTMLElement | undefined) => { await wait(() => expect(what()).toBeTruthy()); what()?.click(); };
    const find = (selector: string, words: string) => ([...p.win.document.querySelectorAll(selector)] as unknown as HTMLElement[]).find((x) => x.textContent?.includes(words));
    await press(() => find("#shelves-board button", "Kitchen") ?? find("#shelves-board [data-id], #shelves-board .card", "Kitchen"));
    await wait(() => expect(p.win.document.querySelector("#record-quick select")).toBeTruthy());
    const shelf = p.win.document.querySelector("#record-quick select") as unknown as HTMLSelectElement;
    shelf.value = "Finished";
    shelf.dispatchEvent(new p.win.Event("change") as never);
    await wait(() => expect(p.win.document.querySelector("#record-why")?.textContent).toMatch(/^Shelf became Finished, so Finished is .* Undo$/));
    await press(() => find("#record-why button", "Undo"));
    await wait(() => expect(p.win.document.querySelector("#record-why")?.textContent).toBe(""));
    await wait(() => expect(p.kv.get("tb:books:b1")).toMatchObject({ shelf: "Finished", finished: null }));
  });
});
