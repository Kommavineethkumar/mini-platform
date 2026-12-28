// @vitest-environment happy-dom
// Work that comes back in an app made in Builder (sdk/types/recordRepeat.ts): the declaration, and one finished in the page, by the
// Agent, by a job, for many at once in Mini's Records window, and by two people of a team at the same moment.
import { describe, expect, it, vi } from "vitest";
import { recordBulk } from "../src/core/app/bulk";
import { readFields } from "../src/core/fieldsEdit";
import { withApp } from "../src/core/app/history";
import { type AppRecord, readTables, RECORD_LIMITS, recordManifestActions, recordTools, type TableSpec, tableProblems, tablesOf } from "../src/core/app/records";
import { draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import type { AppDraft, Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";
import { readRepeatPlan, repeatRules } from "@mini/types/recordRepeat";
import { office } from "./office";

const VISITS = { one: "visit", title: "what", fields: { what: "text!", due: "date", status: "choice: Planned | Doing | Done", outcome: "text", who: "text", repeats: "repeat: due | outcome" } };
const NOTES = { one: "note", title: "text", fields: { text: "text!", visit: "link: visits" } };
const html = (tables: object = { visits: VISITS, notes: NOTES }, more = "") => `<!doctype html><html><head><title>Upkeep</title></head><body><main class="page"><ul id="list"></ul><input id="name"><button id="add">Add</button></main>
<script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script>${more}<script>
const visits = mini.table("visits"), notes = mini.table("notes"), list = document.getElementById("list");
window.api = { visits, notes, can: (what, id) => mini.can(what, "visits", id) };
const draw = () => { list.textContent = visits.all().map((v) => v.what + ":" + v.status + ":" + v.due).join(","); };
visits.onChange(draw); draw();
document.getElementById("add").addEventListener("click", () => { visits.add({ what: document.getElementById("name").value, due: "2030-01-07", repeats: "Every week" }); });
document.body.setAttribute("data-started", "");
</script></body></html>`;
const draftFor = (page: string): Draft => ({ ...withApp(draftOf("focus"), { html: page, header: { name: "Upkeep", description: "Visits.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} } as AppDraft), name: "Upkeep" }) as Draft;
const visit = (id: string, o: object = {}): AppRecord => ({ id, createdAt: 1, updatedAt: 1, what: "Boiler", due: "2030-01-07", status: "Planned", outcome: "", who: "Priya", repeats: "Every week", ...o });
const key = (id: string) => `tb:visits:${id}`;
const wait = (what: () => void) => vi.waitFor(what, { timeout: 4000, interval: 10 });
interface Table { all(): AppRecord[]; get(id: string): AppRecord | null; next(id: string): AppRecord | null; update(id: string, v: object): AppRecord; remove(id: string): AppRecord; restore(r: object | null, saved?: object): AppRecord | null; add(v: object): AppRecord; examples(l: object[]): void }
type Person = ReturnType<ReturnType<typeof office>["person"]>;
const api = (p: Person) => (p.win as unknown as { api: { visits: Table; notes: Table; can(what: string, id?: string): boolean } }).api;
const alone = async (kv: AppRecord[], page = html()) => {
  const p = office(draftFor(page)).person("Me", "member", { team: false, kv: kv.map((r) => [key(r.id), r] as [string, unknown]) });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  return p;
};
const says = (t: Table) => t.all().map((v) => `${v.id} ${v.status} ${v.due} ${v.repeats}`);

describe("photos of a record that comes back", () => {
  it("stay with the one they were taken for, one or several", async () => {
    const page = html({ visits: { ...VISITS, fields: { ...VISITS.fields, photos: "files", report: "file" } }, notes: NOTES });
    expect(tablesOf(page)[0]?.repeats?.clear).toEqual({ outcome: "", photos: [], report: null });
    const file = (id: string) => ({ id, name: `${id}.pdf`, type: "application/pdf", size: 3 });
    const p = await alone([visit("a", { photos: [file("f_one"), file("f_two")], report: file("f_rep") })], page), { visits } = api(p);
    expect(visits.get("a")?.photos).toHaveLength(2);
    visits.update("a", { status: "Done" });
    expect(visits.next("a")).toMatchObject({ photos: [], report: null, status: "Planned" });
    expect(visits.get("a")?.photos).toHaveLength(2);
    visits.update("a", { status: "Planned" });
    expect(visits.all().map((v) => v.id)).toEqual(["a"]);
  });
});

describe("the declaration", () => {
  const problems = (fields: object, more = {}) => readTables(html({ visits: { ...VISITS, fields, ...more } })).problems;
  it("is a choice of how often, with the plan beside it for whoever else finishes a record", () => {
    const [t] = tablesOf(html());
    expect(t?.fields.find((f) => f.name === "repeats")).toMatchObject({ type: "choice", options: ["Does not repeat", "Every day", "Every weekday", "Every week", "Every 2 weeks", "Every month", "Every 3 months", "Every year"] });
    expect(t?.repeats).toEqual({ field: "repeats", date: "due", status: "status", done: ["Done"], open: "Planned", clear: { outcome: "" } });
    const list = recordManifestActions("a", "Upkeep", tablesOf(html())).find((a) => a.id === "a.visits.list.v1");
    expect(JSON.stringify(list)).toContain('"repeats":{"field":"repeats"');
    expect(tableProblems(html(), "mini.table('visits').next('a')")).toEqual([]);
  });
  it("says what is wrong with one, with the field", () => {
    const { repeats: _r, ...rest } = VISITS.fields;
    expect(problems({ ...rest, again: "repeat: outcome" })).toEqual(['"visits.again" moves "outcome" on, which is not a date or datetime field of the table.']);
    expect(problems({ ...VISITS.fields, again: "repeat: due" }).join()).toMatch(/says twice/);
    expect(problems({ what: "text!", due: "date", repeats: "repeat: due" }).join()).toMatch(/way to say that one is finished/);
  });
  it("a field somebody took away stops it only when it goes by that field", () => {
    const plan = (hidden: string[]) => { const r = readTables(html({ visits: { ...VISITS, hidden } })); expect(r.problems).toEqual([]); return r.tables[0]?.repeats; };
    expect(plan(["outcome"])?.clear).toEqual({ outcome: "" });
    for (const f of ["due", "repeats"]) expect(plan([f]), f).toBeUndefined();
  });
  it("is read back from what the app declares, so Mini goes by the same plan outside the app", () => {
    const list = (draftToManifest(draftFor(html())) as { actions: { output?: { "x-record"?: { table: string; repeats?: unknown; fields: object } } }[] }).actions.flatMap((x) => x.output?.["x-record"] ?? []).find((t) => t.table === "visits");
    expect(readRepeatPlan(list?.repeats, (n) => n in (list?.fields ?? {}))).toEqual(readTables(html()).tables[0]?.repeats);
    expect(readRepeatPlan(list?.repeats, () => false)).toBeNull();
  });
  it("brings no rules into an app whose records do not come back", () => {
    const { repeats: _r, ...fields } = VISITS.fields, plain = draftFor(html({ visits: { ...VISITS, fields }, notes: NOTES }));
    const files = (d: Draft) => Object.values(unzipStored(installPackage(d))).join();
    expect(files(plain)).not.toContain("Every weekday");
    expect(files(draftFor(html()))).toContain("Every weekday");
  });
});

describe("changing the fields by hand", () => {
  it("shows how often as words of Mini's own, and keeps the fields it goes by", () => {
    const page = html(), read = readFields(page), rows = read?.tables[0]?.rows ?? [], row = (id: string) => rows.find((r) => r.id === id);
    expect(row("repeats")).toMatchObject({ kindWords: "How often it comes back", fixed: true });
    expect(row("repeats")).not.toHaveProperty("options");
    expect([row("due")?.stays, row("status")?.stays]).toEqual(["It says when the next visit comes", "It says when the next visit comes"]);
  });
});

describe("in the page", () => {
  it("finished, the next one is there at once and kept; opened again, it goes", async () => {
    const p = await alone([visit("a", { outcome: "Fine" })]), { visits } = api(p);
    expect(visits.update("a", { status: "Done", outcome: "New valve" })).toMatchObject({ repeats: "Does not repeat", outcome: "New valve" });
    expect(says(visits)).toEqual(["a Done 2030-01-07 Does not repeat", "a_r2 Planned 2030-01-14 Every week"]);
    expect(visits.next("a")).toMatchObject({ outcome: "", who: "Priya", what: "Boiler" });
    expect([visits.next("a_r2"), visits.next("nope")]).toEqual([null, null]);
    await wait(() => expect(p.kv.get(key("a_r2"))).toMatchObject({ due: "2030-01-14" }));
    expect(p.list()).toBe("Boiler:Done:2030-01-07,Boiler:Planned:2030-01-14");
    visits.update("a", { status: "Doing" });
    expect(says(visits)).toEqual(["a Doing 2030-01-07 Every week"]);
    await wait(() => expect(p.kv.has(key("a_r2"))).toBe(false));
  });
  it("one that somebody worked on or points at stays when the first is opened again", async () => {
    const p = await alone([visit("a")]), { visits, notes } = api(p);
    visits.update("a", { status: "Done" });
    const n = notes.add({ text: "Bring the key", visit: "a_r2" });
    visits.update("a", { status: "Planned" });
    expect(says(visits)).toEqual(["a Planned 2030-01-07 Does not repeat", "a_r2 Planned 2030-01-14 Every week"]);
    notes.remove(n.id); visits.update("a", { status: "Done" }); visits.update("a_r2", { who: "Ben" }); visits.update("a", { status: "Planned" });
    expect(visits.get("a_r2")).toMatchObject({ who: "Ben" });
  });
  it("Undo takes the next one away too, and leaves a single one that comes back where it has to stay", async () => {
    const p = await alone([visit("a")]), { visits, notes } = api(p), was = visits.get("a");
    expect(visits.restore(was, visits.update("a", { status: "Done" }))).toMatchObject({ status: "Planned", repeats: "Every week" });
    expect(says(visits)).toEqual(["a Planned 2030-01-07 Every week"]);
    const saved = visits.update("a", { status: "Done" });
    notes.add({ text: "Bring the key", visit: "a_r2" });
    expect(visits.restore(was, saved)).toMatchObject({ status: "Planned" });
    expect(says(visits)).toEqual(["a Planned 2030-01-07 Does not repeat", "a_r2 Planned 2030-01-14 Every week"]);
  });
  it("examples come back too, and nothing of them is kept", async () => {
    const p = await alone([]), { visits } = api(p);
    visits.examples([{ what: "Filter", due: "2030-01-01", repeats: "Every month" }]);
    visits.update(visits.all()[0]?.id ?? "", { status: "Done" });
    expect(visits.all().map((v) => [v.due, v.status, v.demo])).toEqual([["2030-01-01", "Done", true], ["2030-02-01", "Planned", true]]);
    expect([...p.kv.keys()].filter((k) => k.startsWith("tb:"))).toEqual([]);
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
  const d = draftFor(page), text = unzipStored(installPackage(d))["worker.js"] ?? "";
  const table = new Function(`return ${text.replace(/^\/\/.*\nexport default /, "").replace(/;\s*$/, "")}`)() as Record<string, (i: unknown, c: unknown) => Promise<Record<string, never>>>;
  return (name: string, input: unknown = {}) => { const id = Object.keys(table).find((k) => k.endsWith(`.${name}.v1`)); if (!id) throw new Error(`no ${name}`); return table[id]?.(input, { cap, log: () => {} }) as Promise<Record<string, AppRecord>>; };
}

describe("while the app is closed", () => {
  it("the Agent finishes one and hears what comes next, and takes it back", async () => {
    const kv = new Map<string, unknown>([[key("a"), visit("a")]]), run = worker(kv);
    expect(await run("visits.update", { id: "a", status: "Done" })).toMatchObject({ item: { status: "Done" }, next: { id: "a_r2", due: "2030-01-14", status: "Planned" } });
    expect(kv.get(key("a_r2"))).toMatchObject({ repeats: "Every week" });
    expect(await run("visits.update", { id: "a", outcome: "Fine" })).not.toHaveProperty("next");
    await run("visits.update", { id: "a", status: "Planned" });
    expect([...kv.keys()].filter((k) => k.startsWith("tb:"))).toEqual([key("a")]);
    expect(kv.get(key("a"))).toMatchObject({ repeats: "Every week", outcome: "Fine" });
  });
  it("keeps the names the fields had before right as well, so an older version of the app shows the same", async () => {
    const moved = html({ visits: { ...VISITS, moved: { due: "when: date", repeats: "often: repeat: due" } }, notes: NOTES }), { due: when, repeats: often, ...old } = visit("a");
    const kv = new Map<string, unknown>([[key("a"), { ...old, when, often }]]), run = worker(kv, moved);
    expect(await run("visits.update", { id: "a", status: "Done" })).toMatchObject({ item: { due: "2030-01-07", repeats: "Does not repeat" }, next: { due: "2030-01-14", repeats: "Every week" } });
    expect(kv.get(key("a"))).toMatchObject({ when: "2030-01-07", often: "Does not repeat" });
    expect(kv.get(key("a_r2"))).toMatchObject({ when: "2030-01-14", often: "Every week" });
    await run("visits.update", { id: "a", status: "Planned" });
    expect(kv.has(key("a_r2"))).toBe(false); expect(kv.get(key("a"))).toMatchObject({ often: "Every week" });
  });
  it("leaves the next one when a note points at it", async () => {
    const kv = new Map<string, unknown>([[key("a"), visit("a")]]), run = worker(kv);
    await run("visits.update", { id: "a", status: "Done" });
    await run("notes.add", { text: "Key", visit: "a_r2" });
    await run("visits.update", { id: "a", status: "Planned" });
    expect(kv.has(key("a_r2"))).toBe(true);
  });
  it("a job finishes one like anybody else", async () => {
    const kv = new Map<string, unknown>([[key("a"), visit("a")]]);
    const job = `<script type="text/mini-job" id="tidy" data-title="Finish what is over" data-daily="08:30">const v = mini.table("visits"); v.update("a", { status: "Done" }); return v.all().length + " visits";</script>`;
    expect(await worker(kv, html(undefined, job))("job-tidy", { why: "time" })).toMatchObject({ text: "2 visits" });
    expect(kv.get(key("a_r2"))).toMatchObject({ due: "2030-01-14", status: "Planned" });
  });
});

describe("many at once in the Records window", () => {
  it("adds the next of each, as part of the same step", () => {
    const tools = recordTools(RECORD_LIMITS, repeatRules()), specs = tablesOf(html()), t = specs[0] as TableSpec, rows = [visit("a"), visit("b", { repeats: "Does not repeat" }), visit("c", { status: "Done" })];
    const plan = recordBulk(tools, specs, (name) => (name === "visits" ? rows : [])).change(t, ["a", "b", "c"], t.fields.find((f) => f.name === "status") as never, "Done");
    expect(plan.moves.map((m) => [m.from?.id ?? null, m.to?.id, m.to?.status])).toEqual([["a", "a", "Done"], [null, "a_r2", "Planned"], ["b", "b", "Done"]]);
    expect(plan.already).toBe(1);
  });
});

describe("in a team", () => {
  const team = async (on: { levels?: true } = {}) => {
    const o = office(draftFor(html()), on), sam = o.person("Sam"), kim = o.person("Kim");
    const bar = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));
    await bar(sam, "Only you"); sam.press("Share"); await bar(sam, "Share this app"); sam.press("Share with Sales"); await bar(sam, "Shared with Sales");
    await bar(kim, "Sam shares"); kim.press("Open the shared records"); await bar(kim, "Shared with");
    sam.add("Boiler");
    await wait(() => expect(kim.list()).toBe("Boiler:Planned:2030-01-07"));
    return { o, sam, kim, id: api(sam).visits.all()[0]?.id ?? "" };
  };
  const BOTH = "Boiler:Done:2030-01-07,Boiler:Planned:2030-01-14";
  it("one person finishes it, everyone has the next one, and only one of them has to", async () => {
    const { sam, kim, id } = await team();
    api(kim).visits.update(id, { status: "Done", outcome: "Fine" });
    for (const p of [sam, kim]) await wait(() => expect(p.list()).toBe(BOTH));
    expect(api(sam).visits.next(id)).toMatchObject({ outcome: "", addedBy: "Kim" });
    // Opened again by somebody else, the next one goes for both.
    api(sam).visits.update(id, { status: "Planned" });
    for (const p of [sam, kim]) await wait(() => expect(p.list()).toBe("Boiler:Planned:2030-01-07"));
  });
  it("who may not change a record makes no next one of it, and of their own they do", async () => {
    const { o, sam, kim, id } = await team({ levels: true });
    o.say("Sam", "add");
    await wait(() => expect(api(kim).can("edit", id)).toBe(false));
    api(kim).visits.update(id, { status: "Done" });
    await new Promise((r) => setTimeout(r, 300));
    for (const p of [sam, kim]) await wait(() => expect(p.list()).toBe("Boiler:Planned:2030-01-07"));
    const own = api(kim).visits.add({ what: "Lift", due: "2030-01-07", repeats: "Every week" }).id;
    api(kim).visits.update(own, { status: "Done" });
    await wait(() => expect(api(sam).visits.next(own)).toMatchObject({ what: "Lift", addedBy: "Kim" }));
  });
  it("two who finish it at the same moment make one next visit, and nobody is told that something went wrong with it", async () => {
    const { o, sam, kim, id } = await team();
    api(sam).visits.update(id, { status: "Done" });
    api(kim).visits.update(id, { status: "Done" });
    for (const p of [sam, kim]) await wait(() => expect(p.list()).toBe(BOTH));
    await new Promise((r) => setTimeout(r, 300));
    for (const p of [sam, kim]) { expect(p.list()).toBe(BOTH); expect(p.bar()).toContain("Shared with Sales"); }
    const room = [...o.rooms].find(([name]) => name.endsWith(".t-visits"))?.[1];
    expect(Object.keys(room?.entries ?? {}).sort()).toEqual([id, `${id}_r2`].sort());
  });
  /** What a teammate's version that does not know "comes back" writes: the record done, everything else as it was. */
  const finishedBefore = (o: Awaited<ReturnType<typeof team>>["o"], by: string, id: string, more: object = {}) => {
    const [name, room] = [...o.rooms].find(([n]) => n.endsWith(".t-visits")) ?? [], was = room?.entries[id];
    if (!name || !room || !was) throw new Error("not shared");
    room.entries[id] = { ...was, value: { ...(was.value as object), status: "Done", ...more }, seq: ++room.head, at: Date.now(), by };
    o.changed(name, room.head, "older");
  };
  const slow = (what: () => void) => vi.waitFor(what, { timeout: 8000, interval: 20 });
  it("one finished with an earlier version of the app comes back too, once, and stays with whom it was", async () => {
    const { o, sam, kim, id } = await team();
    finishedBefore(o, "Ana", id, { outcome: "Fine" });
    for (const p of [sam, kim]) await slow(() => expect(p.list()).toBe(BOTH));
    await new Promise((r) => setTimeout(r, 500));
    for (const p of [sam, kim]) {
      expect(says(api(p).visits)).toEqual([`${id} Done 2030-01-07 Does not repeat`, `${id}_r2 Planned 2030-01-14 Every week`]);
      expect(api(p).visits.get(id)).toMatchObject({ outcome: "Fine", addedBy: "Sam" });
      expect(api(p).visits.next(id)).toMatchObject({ outcome: "", addedBy: "Sam", addedById: "Sam" });
      expect(p.bar()).toContain("Shared with Sales");
    }
  }, 15_000);
  it("not one that is opened again at once, nor by somebody who may not change it", async () => {
    const { o, sam, kim, id } = await team({ levels: true });
    finishedBefore(o, "Ana", id);
    await wait(() => expect(kim.list()).toContain("Done"));
    finishedBefore(o, "Ana", id, { status: "Planned" });
    await new Promise((r) => setTimeout(r, 3500));
    for (const p of [sam, kim]) expect(says(api(p).visits)).toEqual([`${id} Planned 2030-01-07 Every week`]);
    o.say("Sam", "view");
    await wait(() => expect(api(kim).can("edit", id)).toBe(false));
    sam.portal = "down";
    finishedBefore(o, "Ana", id);
    await wait(() => expect(kim.list()).toContain("Done"));
    await new Promise((r) => setTimeout(r, 3500));
    expect(kim.list()).toBe("Boiler:Done:2030-01-07");
  }, 15_000);
  it("one finished while nobody looked comes back when the app is opened; old work that was brought in finished does not", async () => {
    const p = await alone([visit("a", { status: "Done", updatedAt: 9_000_000 }), visit("b", { status: "Done" })]), { visits } = api(p);
    await slow(() => expect(says(visits)).toContain("a_r2 Planned 2030-01-14 Every week"));
    expect(says(visits).sort()).toEqual(["a Done 2030-01-07 Does not repeat", "a_r2 Planned 2030-01-14 Every week", "b Done 2030-01-07 Every week"]);
  }, 15_000);
});
