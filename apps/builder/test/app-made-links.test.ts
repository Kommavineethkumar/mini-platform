// @vitest-environment node
// What Mini's own apps can ask of an app that keeps records (core/app/madeLinks.ts), run as it ships in the package's worker and read
// with the SDK's own readers, as Schedule and Mini read it.
import { describe, expect, it } from "vitest";
import { movedTo, parseDatesList } from "@mini/sdk/dates";
import { changesFor, madeTables, recordName } from "@mini/sdk/madeRecords";
import { dateFieldsOf } from "../src/core/app/madeLinks";
import { tablesOf } from "../src/core/app/records";
import { draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import type { Draft } from "../src/core/types";
import { manifestProblems } from "../src/core/validate";
import { unzipStored } from "../src/core/zip";

const TABLES = {
  leads: { one: "lead", title: "company", fields: { company: "text!", stage: "choice: New | Talking | Won", followUp: "date", notes: "long" } },
  trips: { one: "trip", title: "to", fields: { to: "text!", start: "date", end: "date", booked: "yesno" } },
  calls: { one: "call", title: "who", fields: { who: "text!", starts: "datetime", ends: "datetime", done: "yesno" } },
  notes: { one: "note", title: "text", fields: { text: "text!" } },
};
const parseDates = (raw: unknown) => { const l = parseDatesList(raw); if (!l) throw new Error("not dates"); return l; };
const TEAM = "k3y9k3y9", ID = "local.crm";
const html = (tables: object = TABLES) => `<!doctype html><html><head><title>Crm</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script><script>const leads = mini.table("${Object.keys(tables)[0]}");</script></body></html>`;
const draft = (tables: object = TABLES): Draft => ({ ...draftOf("live"), id: ID, name: "Crm", teamKey: TEAM, app: { html: html(tables), header: { name: "Crm", description: "Leads", icon: "users", permissions: [] }, turns: [], head: 0 } }) as unknown as Draft;

type Rows = Record<string, Record<string, object>>;
function answers(shared: Rows | null, mine: Rows = {}, d = draft(), joined = shared !== null, levels?: object, barred = false) {
  const text = unzipStored(installPackage(d))["worker.js"] ?? "";
  const table = new Function(`return ${text.replace(/^\/\/.*\nexport default /, "").replace(/;\s*$/, "")}`)() as Record<string, (i: unknown, c: unknown) => Promise<unknown>>;
  const kv = new Map<string, unknown>(Object.entries(mine).flatMap(([t, rows]) => Object.entries(rows).map(([id, v]) => [`tb:${t}:${id}`, { id, createdAt: 1, updatedAt: 1, ...v }] as const)));
  const cap = async (c: string, op: string, a: Record<string, unknown> = {}) => {
    if (c === "collab.room") {
      if (!shared) return { live: false, entries: [] };
      if (a.room === `${TEAM}.sharing` && levels) return { live: true, entries: Object.entries(levels).map(([id, value]) => ({ id, value, seq: 1, by: "u", at: 1 })) };
      if (barred && a.room !== `${TEAM}.sharing`) throw Object.assign(new Error("no"), { code: "forbidden" });
      const t = /^k3y9k3y9\.t-(.+)$/.exec(String(a.room))?.[1];
      const rows = a.room === `${TEAM}.sharing` ? { sharing: { on: true, by: { id: "u", name: "Sam" }, at: 1 } } : t ? (shared[t] ?? {}) : {};
      return { live: true, entries: Object.entries(rows).map(([id, value]) => ({ id, value, seq: 1, by: "u", at: 1 })) };
    }
    if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(String(a.prefix))).map(([key, value]) => ({ key, value })) };
    if (op === "get") return { value: a.key === "team/v1/in-use" && joined ? { at: "team/v1/ws/" } : kv.get(String(a.key)) };
    if (op === "getMany") return { values: {} };
    if (op === "list") return { keys: [...kv.keys()] };
    if (op === "set") kv.set(String(a.key), a.value);
    return { ok: true };
  };
  const call = (name: string, input: unknown, actor: object = { kind: "user" }, task?: string) => (table[`${ID}.${name}.v1`] as (i: unknown, c: unknown) => Promise<unknown>)(input, { cap, actor, ...(task ? { task } : {}) });
  return { call, has: (name: string) => `${ID}.${name}.v1` in table, kv };
}
const MARCH = { from: "2027-03-01", to: "2027-03-31" };
const ROWS: Rows = {
  leads: { a: { company: "Acme", stage: "Talking", followUp: "2027-03-04" }, b: { company: "Birch", stage: "Won", followUp: "2027-04-04" }, x: { company: "Example", demo: true, followUp: "2027-03-05" } },
  trips: { t: { to: "Oslo", start: "2027-02-27", end: "2027-03-02" } },
  calls: { c: { who: "Jo", starts: "2027-03-08T10:00", ends: "2027-03-08T10:45" }, d: { who: "Late", starts: "2027-03-09T23:00", ends: "2027-03-10T01:00", done: true } },
};

describe("which dates a table has", () => {
  it("a start and an end are one, whatever they are called; the rest stand by themselves", () => {
    const of = (t: string) => dateFieldsOf(tablesOf(html()).find((x) => x.name === t) as never);
    expect(of("leads")).toEqual([{ day: "followUp", timed: false, label: "Follow up" }]);
    expect(of("trips")).toEqual([{ day: "start", until: "end", timed: false, label: "Start" }]);
    expect(of("calls")).toEqual([{ day: "starts", until: "ends", timed: true, label: "Starts" }]);
    expect(of("notes")).toEqual([]);
    const both = dateFieldsOf({ fields: [{ name: "startDate", type: "date" }, { name: "endsAt", type: "datetime" }] as never });
    expect(both.map((f) => [f.day, f.until])).toEqual([["startDate", undefined], ["endsAt", undefined]]);
  });
});

describe("a date of a course", () => {
  const tables = {
    courses: { one: "course", title: "name", fields: { name: "text!" } },
    sessions: { one: "date", title: "title", fields: { title: "text", course: "link!: courses", at: "datetime!", until: "text", off: "yesno" } },
  };
  const row = (o: object) => ({ title: "First aid", course: "c", at: "2027-03-08T10:00", ...o });
  const read = async (sessions: Record<string, object>) => parseDates(await answers({ courses: { c: { name: "First aid" } }, sessions }, {}, draft(tables)).call("dates.list", { ...MARCH, shared: true })).dates;

  it("is as long as the time in its end says, keeps that length where it is moved, and is not called the same twice", async () => {
    const [it0] = await read({ a: row({ until: "12:30" }) });
    expect(it0).toMatchObject({ title: "First aid", day: "2027-03-08", time: "10:00", minutes: 150 });
    expect(movedTo(it0 as never, { day: "2027-03-09", time: "14:00" })).toEqual({ at: "2027-03-09T14:00", until: "16:30" });
  });
  it("is as it was when the end is no time, and is moved in its own app when it ends before it starts", async () => {
    const [words, wrong] = [(await read({ a: row({ until: "late" }) }))[0], (await read({ a: row({ until: "09:00" }) }))[0]];
    expect(words).not.toHaveProperty("minutes");
    expect(movedTo(words as never, { day: "2027-03-09" })).toEqual({ at: "2027-03-09T10:00" });
    expect(wrong).not.toHaveProperty("move");
  });
  it("is not on the calendar once it is called off", async () => {
    expect((await read({ a: row({ off: true }), b: row({ off: false, at: "2027-03-10T10:00" }) })).map((d) => d.day)).toEqual(["2027-03-10"]);
  });
});

describe("what is in the package", () => {
  it("each action only where the app has something to answer, in a manifest Mini takes", () => {
    const of = (d: Draft) => (draftToManifest(d) as { actions: { id: string; sideEffect: string }[] }).actions.filter((a) => /dates\.list|linked\.items/.test(a.id)).map((a) => [a.id, a.sideEffect]);
    expect(of(draft())).toEqual([["local.crm.dates.list.v1", "none"], ["local.crm.linked.items.v1", "none"]]);
    expect(manifestProblems(draftToManifest(draft()) as never)).toEqual([]);
    expect(of(draft({ notes: TABLES.notes }))).toEqual([["local.crm.linked.items.v1", "none"]]);
  });
  it("what the app declares reads back as the table Mini changes records of", () => {
    const list = (draftToManifest(draft()) as { actions: object[] }).actions.map((a) => ({ ...a, appId: ID, appName: "Crm" }));
    const leads = madeTables(list as never).find((t) => t.table === "leads");
    expect(leads).toMatchObject({ app: "Crm", team: TEAM, title: "company" });
    expect(leads?.fields.find((f) => f.name === "stage")?.options).toEqual(["New", "Talking", "Won"]);
    expect(leads && recordName(leads, { company: " Acme " })).toBe("Acme");
  });
  it("what a record does by itself is told too, without what only the app can set, or what somebody else wrote there", () => {
    const list = (draftToManifest(draft({ jobs: { one: "job", title: "name", rules: { "stage: Won": { owner: "me", "due?": "in 3 days", photo: "" } }, fields: { name: "text!", stage: "choice: New | Won", owner: "text", due: "date", photo: "file" } } })) as { actions: { output: object }[] }).actions.map((a) => ({ ...a, appId: ID, appName: "Crm" }));
    const rules = () => madeTables(list as never).find((t) => t.table === "jobs")?.rules;
    expect(rules()).toEqual([{ field: "stage", is: "Won", set: [{ field: "owner", to: { me: true } }, { field: "due", empty: true, to: { day: { n: 3, unit: "day" } } }] }]);
    for (const a of list) { const said = (a.output as { "x-record"?: { rules?: unknown } })["x-record"]; if (said) said.rules = { "stage: Lost": { owner: "x" }, "name: a": 4, "stage: Won": { id: "x" } }; }
    expect(rules()).toBeUndefined();
  });
  it("a field that holds a record of another app reads as its name, and only the app chooses another", () => {
    const list = (draftToManifest(draft({ deals: { one: "deal", title: "name", fields: { name: "text!", customer: "record: customer" } } })) as { actions: object[] }).actions.map((a) => ({ ...a, appId: ID, appName: "Crm" }));
    const deals = madeTables(list as never).find((t) => t.table === "deals");
    expect(deals?.fields.map((f) => [f.name, f.type, f.fixed])).toEqual([["name", "text", undefined], ["customer", "text", true]]);
    expect(deals && changesFor(deals, { customer: "Birch" })).toBeNull();
    expect(deals && changesFor(deals, { name: "Birch" })).toEqual({ name: "Birch" });
  });
  it("what an app works out itself is not asked for, and what fits, starts or may be there once is said with the field", () => {
    const tables = { jobs: { one: "job", title: "name", fields: { name: "text! unique", hours: "number", rate: "number", total: "worked: hours times rate", day: "date", back: "date" }, checks: { hours: "more than 0", back: "day or later" }, defaults: { rate: 40, day: "today", back: "in 7 days" } } };
    const jobs = madeTables((draftToManifest(draft(tables)) as { actions: object[] }).actions.map((a) => ({ ...a, appId: ID, appName: "Crm" })) as never).find((t) => t.table === "jobs");
    expect(Object.fromEntries((jobs?.fields ?? []).map(({ name, words, type, ...more }) => [name, more]))).toEqual({
      name: { unique: true }, hours: {}, rate: {}, total: { fixed: true }, day: {}, back: {},
    });
    expect(jobs?.says).toEqual({ hours: { checks: [{ op: ">", to: { number: 0 } }] }, rate: { start: 40 }, day: { start: "today" }, back: { checks: [{ op: ">=", to: { field: "day" } }], start: "in 7 days" } });
    expect(jobs && changesFor(jobs, { total: 5 })).toBeNull();
  });
  it("a link says what it leads to, and a record named by its long text can be given one line", () => {
    const more = draftToManifest(draft({ requests: { one: "request", title: "what", fields: { what: "text!" } }, notes: { one: "note", title: "text", fields: { text: "long!", request: "link!: requests", more: "long" } } })) as { actions: object[] };
    const notes = madeTables(more.actions.map((a) => ({ ...a, appId: ID, appName: "Desk" })) as never).find((t) => t.table === "notes");
    expect(notes?.fields.find((f) => f.name === "request")).toMatchObject({ type: "link", to: "request" });
    expect(notes?.required).toEqual(["text", "request"]);
    expect(notes && changesFor(notes, { text: "Lamp swapped" })).toEqual({ text: "Lamp swapped" });
    for (const bad of [{ text: "a\nb" }, { more: "x" }, { request: "r1" }]) expect(notes && changesFor(notes, bad), JSON.stringify(bad)).toBeNull();
  });
});

describe("the dates, for Schedule", () => {
  it("say which date it is where a record has several, and what else it is about", async () => {
    const tables = { items: { one: "item", title: "name", fields: { name: "text!" } }, loans: { one: "loan", title: "who", fields: { who: "text!", item: "link: items", since: "date", dueBack: "date" } } };
    const rows = { items: { i: { name: "ThinkPad 14" } }, loans: { a: { who: "Ben", item: "i", since: "2027-03-01", dueBack: "2027-03-09" }, b: { who: "Priya", item: "gone", dueBack: "2027-03-10" } } };
    const said = ["Ben, ThinkPad 14: since", "Ben, ThinkPad 14: due back", "Priya: due back"];
    for (const a of [answers(rows, {}, draft(tables)), answers(null, rows, draft(tables))]) expect(parseDates(await a.call("dates.list", MARCH)).dates.map((d) => d.title)).toEqual(said);
    // The same name where its record is linked, found by either word.
    const a = answers(rows, {}, draft(tables)), named = async (query: string) => ((await a.call("linked.items", { query })) as { items: { title: string }[] }).items.map((i) => i.title);
    expect(await named("ben")).toEqual(["Ben, ThinkPad 14"]);
    expect(await named("thinkpad")).toEqual(["ThinkPad 14", "Ben, ThinkPad 14"]);
    expect(await named("priya")).toEqual(["Priya"]);
  });
  it("of the workspace's records: each opens its record, and is moved and finished as the person", async () => {
    const read = parseDates(await answers(ROWS).call("dates.list", MARCH));
    expect(read.dates.map((d) => [d.day, d.title, d.detail, d.until ?? d.time ?? ""])).toEqual([
      ["2027-02-27", "Oslo", "Start", "2027-03-02"],
      ["2027-03-04", "Acme", "Follow up, Talking", ""],
      ["2027-03-08", "Jo", "Starts, Not done", "10:00"],
      ["2027-03-09", "Late", "Starts, Done", "2027-03-10"],
    ]);
    const [oslo, acme, jo, late] = read.dates;
    expect(acme).toMatchObject({ open: { view: "main", params: { sharedItem: "record:leads:a" } }, move: { record: "record:leads:a", day: "followUp" }, done: { record: "record:leads:a", set: { stage: "Won" } } });
    expect(oslo && movedTo(oslo, { day: "2027-03-01" })).toEqual({ start: "2027-03-01", end: "2027-03-04" });
    expect(jo?.minutes).toBe(45);
    expect(jo && movedTo(jo, { day: "2027-03-09", time: "09:30" })).toEqual({ starts: "2027-03-09T09:30", ends: "2027-03-09T10:15" });
    expect([late?.move, late?.done]).toEqual([undefined, undefined]);
  });

  it("of the person's own records, when nothing is shared: moved by the app itself", async () => {
    const a = answers(null, ROWS), read = parseDates(await a.call("dates.list", MARCH)), acme = read.dates.find((d) => d.title === "Acme");
    expect(acme).toMatchObject({ open: { params: { table: "leads", record: "a" } }, move: { action: "local.crm.leads.update.v1", input: { id: "a" }, day: "followUp" }, done: { action: "local.crm.leads.update.v1", input: { id: "a", stage: "Won" } } });
    if (!acme?.move || !("action" in acme.move)) throw new Error("no way to move it");
    await a.call(acme.move.action.slice("local.crm.".length, -".v1".length), { ...acme.move.input, ...movedTo(acme, { day: "2027-03-11" }) });
    expect(parseDates(await a.call("dates.list", MARCH)).dates.find((d) => d.title === "Acme")?.day).toBe("2027-03-11");
  });

  it("for someone who has not opened the app: their own, or the workspace's when Schedule asks for those", async () => {
    const a = answers(ROWS, { leads: { p: { company: "Mine", followUp: "2027-03-07" } } }, draft(), false), titles = async (o: object) => parseDates(await a.call("dates.list", { ...MARCH, ...o })).dates.map((d) => d.title);
    expect(await titles({})).toEqual(["Mine"]);
    expect(await titles({ shared: true })).toEqual(["Oslo", "Acme", "Jo", "Late"]);
  });

  it("a shared one says when it is the asker's: by the name in its field for that, else by who added it", async () => {
    const tables = { leads: { ...TABLES.leads, fields: { ...TABLES.leads.fields, takenBy: "text" } }, trips: TABLES.trips };
    const rows: Rows = {
      leads: { a: { company: "Acme", followUp: "2027-03-04", takenBy: "sam  lee", addedById: "u2" }, b: { company: "Birch", followUp: "2027-03-05", takenBy: "Ben", addedById: "u1" }, c: { company: "Cedar", followUp: "2027-03-06", addedById: "u1" } },
      trips: { t: { to: "Oslo", start: "2027-03-07", addedById: "u1" }, v: { to: "Rome", start: "2027-03-08", addedById: "u2" } },
    };
    const theirs = async (input: object, a = answers(rows, {}, draft(tables))) => parseDates(await a.call("dates.list", { ...MARCH, ...input })).dates.filter((d) => d.yours).map((d) => d.title);
    expect(await theirs({ me: { id: "u1", name: "Sam Lee" } })).toEqual(["Acme", "Oslo"]);
    expect(await theirs({ me: { id: "", name: "" } })).toEqual([]);
    expect(await theirs({})).toEqual([]);
    // Nothing is shared: what is there is the person's own, and nobody needs telling.
    expect(await theirs({ me: { id: "u1", name: "Sam Lee" } }, answers(null, { leads: { a: { company: "Acme", followUp: "2027-03-04", takenBy: "Sam Lee" } } }, draft(tables)))).toEqual([]);
  });
  it("only for the person and their Schedule, and never the example records", async () => {
    const a = answers(ROWS);
    for (const actor of [{ kind: "agent" }, { kind: "app", appId: "local.other" }, { kind: "external" }]) await expect(a.call("dates.list", MARCH, actor)).rejects.toMatchObject({ code: "forbidden" });
    await expect(a.call("dates.list", MARCH, { kind: "user" }, "job1")).rejects.toMatchObject({ code: "forbidden" });
    await expect(a.call("dates.list", { from: "2027-03-01" })).rejects.toMatchObject({ code: "invalid_input" });
    expect(JSON.stringify(await a.call("dates.list", MARCH, { kind: "app", appId: "dev.mini.schedule" }))).not.toContain("Example");
  });
});

describe("what a shared record is called", () => {
  it("found by its name, it says so when not everyone may see it, since a task is read by the whole board", async () => {
    const said = async (levels: object) => ((await answers(ROWS, {}, draft(), true, { sharing: { on: true, by: { id: "u", name: "Sam" }, at: 1 }, ...levels }).call("linked.items", { query: "acme" })) as { items: { limited?: true }[] }).items.map((i) => i.limited);
    expect(await said({})).toEqual([undefined]);
    expect(await said({ roles: { all: "view" }, "role-b": { can: "edit" } })).toEqual([undefined]);
    expect(await said({ roles: { all: "none" } })).toEqual([true]);
    expect(await said({ roles: { all: "edit" }, "role-v": { can: "none" } })).toEqual([true]);
  });
  it("to the Board, for the records on its tasks, and to no other app, and to the Board in nobody's run", async () => {
    const a = answers(ROWS), ask = { keys: ["record:leads:a"] };
    expect(await a.call("linked.items", ask, { kind: "app", appId: "dev.mini.teamboard" })).toMatchObject({ items: [{ title: "Acme", state: { label: "Talking" } }], live: true });
    for (const appId of ["dev.mini.teamboard.x", "local.teamboard", "dev.mini.notes"]) await expect(a.call("linked.items", ask, { kind: "app", appId }), appId).rejects.toMatchObject({ code: "forbidden" });
    await expect(a.call("linked.items", ask, { kind: "app", appId: "dev.mini.teamboard" }, "job1")).rejects.toMatchObject({ code: "forbidden" });
  });
  it("by its key or by words, with how it stands; nothing of what is private", async () => {
    const a = answers(ROWS, { leads: { p: { company: "Private Ltd" } } });
    expect(await a.call("linked.items", { keys: ["record:leads:a", "record:leads:gone", "record:trips:t"] })).toEqual({ items: [
      { key: "record:leads:a", title: "Acme", kind: "Lead", state: { label: "Talking", tone: "progress" }, facts: [{ label: "Follow up", value: "2027-03-04" }] },
      { key: "record:trips:t", title: "Oslo", kind: "Trip", facts: [{ label: "Start", value: "2027-02-27" }] },
    ], live: true });
    // One that was made one with another says what that one is called now, by the key that was asked.
    const one = answers({ ...ROWS, leads: { a: { company: "Acme", stage: "Won", "~:joined": ["old"] } } });
    expect(await one.call("linked.items", { keys: ["record:leads:old"] })).toMatchObject({ items: [{ key: "record:leads:old", title: "Acme", state: { label: "Won" } }], live: true });
    expect(((await one.call("linked.items", { keys: ["record:leads:old", "record:leads:a"] })) as { items: { key: string }[] }).items.map((i) => i.key)).toEqual(["record:leads:a", "record:leads:old"]);
    expect(((await one.call("linked.items", { query: "acme" })) as { items: { key: string }[] }).items.map((i) => i.key)).toEqual(["record:leads:a"]);
    expect(await a.call("linked.items", { query: "bir" })).toMatchObject({ items: [{ key: "record:leads:b", state: { label: "Won", tone: "ok" } }] });
    expect(await a.call("linked.items", { query: "private" })).toEqual({ items: [], live: true });
    await expect(a.call("linked.items", {})).rejects.toMatchObject({ code: "invalid_input" });
    await expect(a.call("linked.items", { query: "bir" }, { kind: "app", appId: "local.other" })).rejects.toMatchObject({ code: "forbidden" });
    // Not the workspace's own word: a key that is left out says nothing of the record.
    expect(await answers(null, ROWS).call("linked.items", { query: "acme" })).toEqual({ items: [], live: false });
    // Someone who may not see the records hears that, and not that they are gone.
    expect(await answers(ROWS, {}, draft(), true, undefined, true).call("linked.items", { keys: ["record:leads:a"] })).toEqual({ items: [], live: false, closed: true });
  });
  it("done is every word that says so, and names of fields in another language are understood", async () => {
    const tables = { faelle: { one: "Fall", many: "Fälle", title: "name", fields: { name: "text!", zustaendig: "text", von: "date", bis: "date", status: "choice: Open | Fixed | Closed" } } };
    const a = answers({ faelle: { a: { name: "Lift", status: "Closed", von: "2027-03-02", bis: "2027-03-04" }, b: { name: "Lampe", status: "Fixed", von: "2027-03-02" }, c: { name: "Tür", status: "Open", von: "2027-03-02" } } }, {}, draft(tables));
    const items = ((await a.call("linked.items", { keys: ["a", "b", "c"].map((k) => `record:faelle:${k}`) })) as { items: { title: string; state?: { tone?: string } }[] }).items;
    expect(items.map((i) => [i.title, i.state?.tone === "ok"])).toEqual([["Lift", true], ["Lampe", true], ["Tür", false]]);
    expect(dateFieldsOf(tablesOf(html(tables))[0] as never)).toMatchObject([{ day: "von", until: "bis" }]);
  });
});
