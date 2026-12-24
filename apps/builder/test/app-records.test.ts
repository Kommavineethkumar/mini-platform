// @vitest-environment node
// Records (core/app/records.ts): the declaration, the page's `mini.table`, and the worker's actions, run as they ship:
// both are evaluated from the package's own text, over one pretend Mini storage.
import { Window } from "happy-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkApp } from "../src/core/app/check";
import { readCatalog } from "../src/core/app/crossApp";
import { deriveCaps } from "../src/core/app/permissions";
import { FILE_LIMITS } from "../src/core/app/files";
import { readTables, recordNotes, tableProblems, tablesOf } from "../src/core/app/records";
import { appBootSource } from "../src/core/app/runtime";
import { sampleOf } from "../src/core/app/smoke";
import { surfaceNotes, surfacesOf } from "../src/core/app/surfaces";
import { draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import type { Draft } from "../src/core/types";
import { manifestProblems } from "../src/core/validate";
import { unzipStored } from "../src/core/zip";

const TABLES = {
  contacts: { one: "contact", title: "name", fields: { name: "text!", email: "email" } },
  leads: {
    one: "lead",
    title: "company",
    fields: { company: "text!", stage: "choice: New | Talking | Won", value: "number", followUp: "date", hot: "yesno", contact: "link: contacts", tags: "list", notes: "long" },
  },
};
const page = (tables: unknown, script: string) =>
  `<!doctype html><html><head><title>Pipeline</title></head><body><main></main>${tables === null ? "" : `<script type="application/json" data-mini-tables>${typeof tables === "string" ? tables : JSON.stringify(tables)}</script>`}<script>${script}</script></body></html>`;
const SCRIPT = 'const leads = mini.table("leads"); const contacts = mini.table("contacts"); window.app = { leads, contacts };';
const APP = page(TABLES, SCRIPT);

function draft(html = APP): Draft {
  return { ...draftOf("live"), id: "com.acme.pipeline", name: "Pipeline", app: { html, header: { name: "Pipeline", description: "Leads", icon: "users", permissions: [] }, turns: [], head: 0 } } as unknown as Draft;
}

/** Mini's storage for the app: what the page and the worker both talk to, telling watchers about each write. */
function fakeMini(seed: Record<string, unknown> = {}) {
  const kv = new Map<string, unknown>(Object.entries(seed));
  const watchers: Array<(keys: string[] | null) => void> = [];
  const copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const tell = (keys: string[]) => {
    for (const w of watchers) w(keys);
  };
  let broken = 0;
  return {
    kv,
    tell,
    lagged: () => watchers.forEach((w) => w(null)),
    breakWrites: (times: number) => { broken = times; },
    host: {
      watch: (fn: (keys: string[] | null) => void) => void watchers.push(fn),
      cap: async (capability: string, op: string, args: Record<string, unknown> = {}) => {
        expect(capability).toBe("storage.kv");
        const starts = [...kv.keys()].filter((k) => k.startsWith(String(args.prefix ?? ""))).sort();
        if (op === "getPrefix") return { entries: starts.slice(0, Number(args.limit)).map((key) => ({ key, value: copy(kv.get(key)) })) };
        if (op === "list") return { keys: starts };
        if (op === "get") return { value: copy(kv.get(String(args.key))) };
        if (op === "getMany") return { values: Object.fromEntries((args.keys as string[]).filter((k) => kv.has(k)).map((k) => [k, copy(kv.get(k))])) };
        if (broken > 0) {
          broken -= 1;
          throw new Error("Mini is restarting.");
        }
        if (op === "set") { kv.set(String(args.key), copy(args.value)); tell([String(args.key)]); }
        if (op === "setMany") for (const [k, v] of Object.entries(args.entries as object)) { kv.set(k, copy(v)); tell([k]); }
        if (op === "delete") { kv.delete(String(args.key)); tell([String(args.key)]); }
        if (op === "deleteMany") for (const k of args.keys as string[]) { kv.delete(k); tell([k]); }
        return { ok: true };
      },
    },
  };
}

type Rec = Record<string, unknown> & { id: string };
interface Table {
  all(): Rec[];
  get(id: string): Rec | null;
  add(r: object): Rec;
  update(id: string, patch: object): Rec;
  remove(id: string): Rec | null;
  restore(r: object): Rec;
  onChange(fn: (rows: Rec[]) => void): () => void;
  examples(list: object[]): void;
}

/** Runs the page's boot and the app's script over `mini`'s storage. */
async function open(mini: ReturnType<typeof fakeMini>, html = APP, script = SCRIPT) {
  const win = new Window();
  const posted: Array<{ type: string; message?: string }> = [];
  Object.defineProperty(win, "parent", { value: { postMessage: (m: { type: string }) => posted.push(m) } });
  new Function("window", "document", appBootSource(surfacesOf(html)))(win, win.document);
  const mb = (win as unknown as { __mb: { kv(h: unknown): void; start(fn: unknown): Promise<void>; flush(): Promise<void> } }).__mb;
  mb.kv(mini.host);
  await mb.start(new Function("localStorage", "sessionStorage", "mini", "window", script).bind(null) as never);
  return { win, mb, posted };
}
async function app(mini: ReturnType<typeof fakeMini>, html = APP) {
  const box: { leads?: Table; contacts?: Table } = {};
  const win = new Window();
  const posted: Array<{ type: string; message?: string }> = [];
  Object.defineProperty(win, "parent", { value: { postMessage: (m: { type: string }) => posted.push(m) } });
  new Function("window", "document", appBootSource(surfacesOf(html)))(win, win.document);
  const mb = (win as unknown as { __mb: { kv(h: unknown): void; start(fn: (l: unknown, s: unknown, m: { table(n: string): Table }) => void): Promise<void>; flush(): Promise<void> } }).__mb;
  mb.kv(mini.host);
  await mb.start((_l, _s, m) => {
    box.leads = m.table("leads");
    box.contacts = m.table("contacts");
  });
  return { leads: box.leads as Table, contacts: box.contacts as Table, flush: () => mb.flush(), posted };
}

/** The package's worker.js, read as the host reads it. */
function worker(mini: ReturnType<typeof fakeMini>, d = draft()) {
  const text = unzipStored(installPackage(d))["worker.js"] ?? "";
  const table = new Function(`return ${text.replace(/^\/\/.*\nexport default /, "").replace(/;\s*$/, "")}`)() as Record<string, (i: unknown, c: unknown) => Promise<any>>;
  return (name: string, input: unknown = {}) => {
    const run = table[`com.acme.pipeline.${name}.v1`];
    if (!run) throw new Error(`no action ${name}`);
    // Two calls are never in the same millisecond in Mini, where each starts the worker.
    return new Promise((r) => setTimeout(r, 2)).then(() => run(input, { cap: mini.host.cap }));
  };
}
const settle = () => new Promise((r) => setTimeout(r, 90));

describe("the declaration", () => {
  it("reads types, required fields, choices and links", () => {
    const [contacts, leads] = tablesOf(APP);
    expect(contacts).toMatchObject({ name: "contacts", one: "contact", many: "contacts", title: "name" });
    expect(leads?.fields.find((f) => f.name === "company")).toEqual({ name: "company", type: "text", required: true });
    expect(leads?.fields.find((f) => f.name === "stage")).toEqual({ name: "stage", type: "choice", required: false, options: ["New", "Talking", "Won"] });
    expect(leads?.fields.find((f) => f.name === "contact")).toMatchObject({ type: "link", table: "contacts" });
    expect(readTables(page({ timeEntries: { fields: { what: "text!", kind: "choice!: A | B", at: "datetime" } } }, "")).tables[0]).toMatchObject({ name: "timeentries", one: "time entry", many: "time entries", title: "what" });
  });

  it("says in plain words what is wrong, and leaves that part out", () => {
    const wrong = (t: unknown) => readTables(page(t, "")).problems.join(" ");
    expect(wrong("{nope")).toContain("not valid JSON");
    expect(wrong({ "my leads": { fields: { a: "text" } } })).toContain("cannot be a table name");
    expect(wrong({ leads: { fields: { a: "money" } } })).toContain("Use one of text, long, number");
    expect(wrong({ leads: { fields: { stage: "choice" } } })).toContain("list what it can be");
    expect(wrong({ leads: { fields: { name: "text", who: "link: people" } } })).toContain("not a table of this app");
    expect(wrong({ leads: { fields: { id: "text" } } })).toContain("a name Mini uses itself");
    expect(wrong({ leads: { title: "nope", fields: { a: "text" } } })).toContain('"title"');
  });

  it("is checked against the script, and the problems reach the checks as errors", () => {
    expect(tableProblems(APP, SCRIPT)).toEqual([]);
    expect(tableProblems(page(null, ""), 'mini.table("leads")')[0]).toContain("declares no tables");
    expect(tableProblems(APP, 'mini.table("deals")')[0]).toContain('mini.table("deals")');
    expect(tableProblems(APP, "document.title = 1")[0]).toContain("never calls mini.table()");
    const found = checkApp(page(null, 'mini.table("leads").all();'), { icon: "users" });
    expect(found.filter((p) => p.code === "app.tables" && p.severity === "error")).toHaveLength(1);
    expect(checkApp(APP, { icon: "users" }).filter((p) => p.severity === "error")).toEqual([]);
  });

  it("needs only the app's own storage, and switches on only when the script uses it", () => {
    expect(deriveCaps(APP, [], []).caps).toEqual(["storage.kv"]);
    expect(surfacesOf(page(TABLES, "document.title = 'x';")).tables).toBeUndefined();
    expect(surfacesOf(page(null, "document.title = 'x';"))).toEqual({ widget: false, inbox: false, reminders: false });
  });
});

describe("mini.table in the page", () => {
  it("adds, reads, changes, removes and puts back, one stored key per record", async () => {
    const mini = fakeMini();
    const a = await app(mini);
    const jo = a.contacts.add({ name: "Jo Park", email: "jo@example.com" });
    const acme = a.leads.add({ company: "Acme", value: "$1,200", contact: jo.id, tags: "big, new" });
    expect(acme).toMatchObject({ company: "Acme", stage: "New", value: 1200, followUp: null, hot: false, contact: jo.id, tags: ["big", "new"], notes: "" });
    a.leads.update(acme.id, { stage: "won", followUp: "2026-03-31" });
    await a.flush();
    expect(mini.kv.get(`tb:leads:${acme.id}`)).toMatchObject({ id: acme.id, stage: "Won", followUp: "2026-03-31", value: 1200 });
    const gone = a.leads.remove(acme.id);
    await a.flush();
    expect(a.leads.all()).toEqual([]);
    expect(mini.kv.has(`tb:leads:${acme.id}`)).toBe(false);
    a.leads.restore(gone as Rec);
    await a.flush();
    expect(a.leads.get(acme.id)).toMatchObject({ company: "Acme", stage: "Won" });
    const again = await app(mini);
    expect(again.leads.all().map((r) => r.company)).toEqual(["Acme"]);
  });

  it("keeps the order records were made in, and hands out copies", async () => {
    const a = await app(fakeMini());
    for (const company of ["C", "A", "B"]) a.leads.add({ company });
    expect(a.leads.all().map((r) => r.company)).toEqual(["C", "A", "B"]);
    (a.leads.all()[0] as Rec).company = "Changed";
    expect(a.leads.all()[0]?.company).toBe("C");
  });

  it("refuses what does not fit, in a sentence the app can show", async () => {
    const a = await app(fakeMini());
    expect(() => a.leads.add({ company: " " })).toThrow("Give the company of the lead.");
    expect(() => a.leads.add({ company: "A", stage: "Lost" })).toThrow('"Lost" is not a stage. Use New, Talking or Won.');
    expect(() => a.leads.add({ company: "A", value: "lots" })).toThrow("The value must be a number.");
    expect(() => a.leads.add({ company: "A", followUp: "2026-02-31" })).toThrow("must be a date");
    expect(() => a.leads.add({ company: "A", contact: "Nobody" })).toThrow('There is no contact called "Nobody".');
    expect(() => a.contacts.add({ name: "Jo", email: "jo" })).toThrow("email address");
    expect(a.leads.all()).toEqual([]);
  });

  it("shows examples until there is a real record, and never saves them", async () => {
    const mini = fakeMini();
    const a = await app(mini);
    a.contacts.examples([{ id: "ex-jo", name: "Jo" }, { name: "Kim" }]);
    a.leads.examples([{ company: "Example Co", contact: "ex-jo" }]);
    expect(a.leads.all()[0]).toMatchObject({ company: "Example Co", demo: true, contact: "ex-jo" });
    a.leads.update(a.leads.all()[0]?.id as string, { stage: "Won" });
    expect(a.leads.all()[0]).toMatchObject({ stage: "Won", demo: true });
    await a.flush();
    expect([...mini.kv.keys()]).toEqual([]);
    a.leads.add({ company: "Real Co", contact: "ex-jo" });
    expect(a.leads.all().map((r) => [r.company, r.demo])).toEqual([["Real Co", undefined]]);
    // The example contact the new lead points at became real; the other went.
    expect(a.contacts.all().map((r) => [r.name, r.demo])).toEqual([["Jo", undefined]]);
    await a.flush();
    const again = await app(mini);
    again.leads.remove(again.leads.all()[0]?.id as string);
    again.contacts.remove("ex-jo");
    again.leads.examples([{ company: "Example Co" }]);
    expect(again.leads.all()).toEqual([]);
  });

  it("tells the app once per turn, for its own changes and the Agent's", async () => {
    const mini = fakeMini();
    const a = await app(mini);
    const heard = vi.fn();
    a.leads.onChange(heard);
    a.leads.add({ company: "A" });
    a.leads.add({ company: "B" });
    await settle();
    expect(heard).toHaveBeenCalledTimes(1);
    await worker(mini)("leads.add", { company: "From the Agent" });
    await settle();
    expect(a.leads.all().map((r) => r.company)).toEqual(["A", "B", "From the Agent"]);
    expect(heard).toHaveBeenCalledTimes(2);
    await worker(mini)("leads.remove", { id: "A" });
    await settle();
    expect(a.leads.all().map((r) => r.company)).toEqual(["B", "From the Agent"]);
    mini.kv.clear();
    mini.lagged();
    await settle();
    expect(a.leads.all()).toEqual([]);
  });

  it("keeps a change that could not be saved and tries again", async () => {
    const mini = fakeMini();
    const a = await app(mini);
    mini.breakWrites(2);
    const r = a.leads.add({ company: "A" });
    await a.flush();
    expect(mini.kv.has(`tb:leads:${r.id}`)).toBe(false);
    expect(a.posted.filter((m) => m.type === "app-storage-error").length).toBeGreaterThan(0);
    await a.flush();
    await a.flush();
    expect(mini.kv.get(`tb:leads:${r.id}`)).toMatchObject({ company: "A" });
  });

  it("reads every record of a large table", async () => {
    const seed: Record<string, unknown> = {};
    for (let i = 0; i < 2600; i++) seed[`tb:leads:r${i}`] = { id: `r${i}`, company: `C${i}`, createdAt: i, updatedAt: i };
    const mini = fakeMini(seed);
    expect((await app(mini)).leads.all()).toHaveLength(2600);
    expect((await worker(mini)("leads.list", { limit: 1 })).total).toBe(2600);
  });

  it("an error in the app's script does not come from the tables: the script runs with them ready", async () => {
    const { posted } = await open(fakeMini(), APP, 'if (mini.table("leads").all().length !== 0) throw new Error("no");');
    expect(posted.filter((m) => m.type === "app-error")).toEqual([]);
  });
});

describe("the actions the Agent and other apps call", () => {
  it("are in the manifest with their side effects, and the manifest is one Mini takes", () => {
    const m = draftToManifest(draft()) as { actions: Array<{ id: string; sideEffect: string; handler: string; input: any; title: string }>; entry: object; capabilities: unknown[] };
    expect(m.actions.map((a) => [a.id, a.sideEffect])).toEqual([
      ["com.acme.pipeline.contacts.list.v1", "none"],
      ["com.acme.pipeline.contacts.add.v1", "local"],
      ["com.acme.pipeline.contacts.update.v1", "local"],
      ["com.acme.pipeline.contacts.remove.v1", "destructive"],
      ["com.acme.pipeline.contacts.import.v1", "local"],
      ["com.acme.pipeline.leads.list.v1", "none"],
      ["com.acme.pipeline.leads.add.v1", "local"],
      ["com.acme.pipeline.leads.update.v1", "local"],
      ["com.acme.pipeline.leads.remove.v1", "destructive"],
      ["com.acme.pipeline.leads.import.v1", "local"],
    ]);
    expect(m.actions[6]?.title).toBe("Add a lead to Pipeline");
    expect(m.actions[6]?.input.required).toEqual(["company"]);
    expect(m.actions[6]?.input.properties.stage.enum).toEqual(["New", "Talking", "Won"]);
    expect(m.entry).toMatchObject({ worker: "worker.js" });
    expect(manifestProblems(m as never)).toEqual([]);
    expect(surfaceNotes({ html: APP })).toEqual(recordNotes(tablesOf(APP)));
    expect(surfaceNotes({ html: APP })[0]).toBe("The Agent and your other apps can look up its contacts and leads. The Agent can also add, change and remove them, and asks you first.");
  });

  it("list: filters, words, sorting, pages, and the name of what a record links to", async () => {
    const mini = fakeMini();
    const run = worker(mini);
    await run("contacts.add", { name: "Jo Park" });
    await run("leads.add", { company: "Acme", stage: "Talking", value: 500, contact: "jo park", followUp: "2026-04-02" });
    await run("leads.add", { company: "Birch", stage: "Won", value: 90, hot: true, followUp: "2026-03-01" });
    await run("leads.add", { company: "Cedar", notes: "met Jo at the fair" });
    const names = async (q: object) => (await run("leads.list", q)).items.map((r: Rec) => r.company);
    expect(await names({})).toEqual(["Acme", "Birch", "Cedar"]);
    expect(await names({ stage: "won" })).toEqual(["Birch"]);
    expect(await names({ hot: false })).toEqual(["Acme", "Cedar"]);
    expect(await names({ contact: "Jo Park" })).toEqual(["Acme"]);
    expect(await names({ find: "jo" })).toEqual(["Acme", "Cedar"]);
    expect(await names({ valueMin: 100 })).toEqual(["Acme"]);
    expect(await names({ followUpFrom: "2026-03-15", followUpTo: "2026-04-30" })).toEqual(["Acme"]);
    expect(await names({ sort: "value", descending: true })).toEqual(["Acme", "Birch", "Cedar"]);
    expect(await names({ sort: "followUp" })).toEqual(["Birch", "Acme", "Cedar"]);
    const page2 = await run("leads.list", { limit: 1, skip: 1 });
    expect(page2).toMatchObject({ total: 3, items: [{ company: "Birch" }] });
    expect((await run("leads.list", { id: "Acme" })).items[0]).toMatchObject({ contactName: "Jo Park", stage: "Talking" });
    await expect(run("leads.list", { stage: "Lost" })).rejects.toThrow("Use New, Talking or Won.");
  });

  it("import: many in one call, matched by a field, with what does not fit said by its place", async () => {
    const mini = fakeMini();
    const run = worker(mini);
    await run("contacts.add", { name: "Jo Park" });
    await run("leads.add", { company: "Acme", stage: "Talking" });
    const out = await run("leads.import", { match: "company", records: [{ company: "acme", value: 5 }, { company: "Birch", contact: "Jo Park", tags: ["a"] }, { value: 3 }, { company: "Cedar", stage: "Lost" }, { company: "birch", hot: true }, { company: "ACME", value: 5 }] });
    expect(out).toEqual({ added: 1, updated: 1, skipped: 1, problems: [{ row: 3, message: "Give the company of the lead." }, { row: 4, message: '"Lost" is not a stage. Use New, Talking or Won.' }] });
    const { items } = await run("leads.list");
    expect(items).toMatchObject([{ company: "Acme", stage: "Talking", value: 5 }, { company: "Birch", contactName: "Jo Park", hot: true }]);
    expect(await run("leads.import", { records: Array.from({ length: 500 }, (_, i) => ({ company: `C${i}` })) })).toMatchObject({ added: 500, problems: [] });
    expect((await run("leads.list", { limit: 200, skip: 2 })).items.map((r: Rec) => r.company).slice(0, 3)).toEqual(["C0", "C1", "C2"]);
    await expect(run("leads.import", { records: [] })).rejects.toThrow("Give the leads to bring in");
    await expect(run("leads.import", { records: Array(501).fill({ company: "x" }) })).rejects.toThrow("at most 500 leads at a time");
    await expect(run("leads.import", { records: [{ company: "x" }], match: "owner" })).rejects.toThrow("must be a field");
  });

  it("import: says how many were saved when Mini stops halfway, and never goes over what an app keeps", async () => {
    const seed: Record<string, unknown> = {};
    for (let i = 0; i < 4990; i++) seed[`tb:leads:r${i}`] = { id: `r${i}`, company: `C${i}`, createdAt: i, updatedAt: i };
    const mini = fakeMini(seed);
    await expect(worker(mini)("leads.import", { records: Array.from({ length: 11 }, (_, i) => ({ company: `N${i}` })) })).rejects.toThrow("There is room for 5,000 leads, and this would make 5,001.");
    expect(mini.kv.size).toBe(4990);
    mini.breakWrites(1);
    await expect(worker(mini)("leads.import", { records: [{ company: "N" }] })).rejects.toThrow("Nothing was saved. Mini is restarting.");
  });

  it("change and remove one record by id or by its exact name", async () => {
    const mini = fakeMini();
    const run = worker(mini);
    const { item } = await run("leads.add", { company: "Acme", value: 5 });
    expect((await run("leads.update", { id: "acme", stage: "Won" })).item).toMatchObject({ id: item.id, stage: "Won", value: 5 });
    expect((await run("leads.update", { id: item.id, value: "" })).item.value).toBeNull();
    await run("leads.add", { company: "Acme" });
    await expect(run("leads.remove", { id: "Acme" })).rejects.toThrow("There are 2 leads called");
    await expect(run("leads.update", { id: item.id })).rejects.toThrow("Say what to change");
    await expect(run("leads.update", { id: item.id, owner: "me" })).rejects.toThrow('There is no "owner" on the leads.');
    await expect(run("leads.remove", { id: "Nope" })).rejects.toThrow('There is no lead called "Nope".');
    expect((await run("leads.remove", { id: item.id })).removed).toMatchObject({ company: "Acme" });
    expect((await run("leads.list")).total).toBe(1);
  });

  it("let another built app read the records: the list says what it returns", () => {
    const m = draftToManifest(draft()) as { actions: any[] };
    const catalog = readCatalog(m.actions.map((a) => ({ ...a, appName: "Pipeline" })));
    expect(catalog.map((c) => c.id)).toEqual(["com.acme.pipeline.contacts.list.v1", "com.acme.pipeline.leads.list.v1"]);
    expect(catalog[1]?.returns).toContain("company");
  });
});

describe("the kit's save() names Mini's own keys", () => {
  it("so a widget or reminders saved with it are found, and reminders reach the background", () => {
    const html = page(null, 'save("reminders", [{ at: 1, text: "Claim" }]); save("app:widget", { value: 3 });');
    expect(surfacesOf(html)).toEqual({ widget: true, inbox: false, reminders: true });
    expect(deriveCaps(html, [], []).caps).toContain("notify");
    expect(surfacesOf(page(null, 'x.save("reminders", []); save("reminder", []);')).reminders).toBe(false);
  });
});

describe("trying the app", () => {
  it("is a UTF-8 page even when the model did not say so", () => {
    const html = unzipStored(installPackage(draft()))["ui/index.html"] ?? "";
    expect(html.indexOf('<meta charset="utf-8">')).toBeGreaterThan(html.indexOf("<head>"));
    expect(html.indexOf('<meta charset="utf-8">')).toBeLessThan(html.indexOf("<title>"));
  });

  it("takes the first records of each table as sample data", () => {
    const saved: Record<string, string> = { "app:seeded": "1" };
    for (let i = 0; i < 5; i++) saved[`tb:leads:${i}`] = "{}";
    saved["tb:contacts:1"] = "{}";
    expect(Object.keys(sampleOf(saved)).sort()).toEqual(["app:seeded", "tb:contacts:1", "tb:leads:0", "tb:leads:1", "tb:leads:2"]);
  });
});

describe("an edit form that saves every field", () => {
  it("keeps what someone else changed while it was open, and what the person changed", async () => {
    const mini = fakeMini({ "tb:leads:A": { id: "A", company: "Acme", stage: "New", value: 1, createdAt: 1, updatedAt: 1 } });
    const { leads, flush } = await app(mini);
    const opened = leads.get("A") as Rec;
    await worker(mini)("leads.update", { id: "A", stage: "Won" });
    await settle();
    // A form gives text, also for a number.
    const form = { company: "Acme", stage: "New", value: "2", hot: false, tags: [] };
    const edit = leads.update as unknown as (id: string, patch: object, opened?: object) => Rec;
    expect(edit("A", form, opened)).toMatchObject({ stage: "Won", value: 2, company: "Acme" });
    await flush();
    expect(mini.kv.get("tb:leads:A")).toMatchObject({ stage: "Won", value: 2 });
    // What a field left alone points to may be gone meanwhile: it is not looked at.
    const linked = { ...(leads.get("A") as Rec), contact: "gone" };
    expect(edit("A", { ...form, contact: "gone", value: "3" }, linked)).toMatchObject({ value: 3 });
    // Without it, everything given is what the person means; and going back on purpose works.
    expect(edit("A", { stage: "New" })).toMatchObject({ stage: "New" });
    expect(edit("A", { stage: "Talking", value: 2 }, leads.get("A") as Rec)).toMatchObject({ stage: "Talking" });
  });
});

describe("the actions while the records are shared (docs/design/builder-team-data.md)", () => {
  const shared = (over: Record<string, unknown> = {}) => fakeMini({
    "tb:leads:A": { id: "A", company: "Private", createdAt: 1, updatedAt: 1 },
    "team/v1/in-use": { at: "collab/v1/t/w:a/o/ws/k3y9.t-" },
    "collab/v1/t/w:a/o/ws/k3y9.t-leads/e/S": { value: { company: "Shared", stage: "Won", contact: "P", createdAt: 5, addedBy: "Kim", addedById: "u1" }, seq: 2, at: 9, by: "kim" },
    "collab/v1/t/w:a/o/ws/k3y9.t-leads/e/T": { tomb: true, seq: 3, at: 9, by: "kim" },
    "collab/v1/t/w:a/o/ws/k3y9.t-contacts/e/P": { value: { name: "Priya", createdAt: 5 }, seq: 1, at: 9, by: "kim" },
    ...over,
  });
  it("a look-up answers from the shared copy, never from the private records, and says how fresh it is", async () => {
    const run = worker(shared());
    const all = await run("leads.list");
    expect(all.items).toMatchObject([{ id: "S", company: "Shared", stage: "Won", contactName: "Priya", addedBy: "Kim" }]);
    expect(all.items[0]).not.toHaveProperty("addedById");
    expect(all.total).toBe(1);
    expect(all.note).toMatch(/shared with the workspace.*last time Pipeline was open/);
    expect((await run("leads.list", { id: "S" })).note).toBe(all.note);
  });

  it("a change is refused in words, and touches nothing", async () => {
    const mini = shared(), run = worker(mini), before = JSON.stringify([...mini.kv]);
    for (const [name, input] of [["leads.add", { company: "X" }], ["leads.update", { id: "S", company: "X" }], ["leads.remove", { id: "S" }]] as const)
      await expect(run(name, input)).rejects.toThrow(/^These leads are shared with the workspace\. Change them in Pipeline, or with com\.acme\.pipeline\.leads\.(change|remove)-shared\.v1\.$/);
    expect(JSON.stringify([...mini.kv])).toBe(before);
  });

  it("an import is refused like a single add", async () => {
    const mini = shared(), before = JSON.stringify([...mini.kv]);
    await expect(worker(mini)("leads.import", { records: [{ company: "X" }] })).rejects.toThrow("These leads are shared with the workspace.");
    expect(JSON.stringify([...mini.kv])).toBe(before);
  });

  it("with nothing shared, everything is as before", async () => {
    const mini = shared();
    mini.kv.delete("team/v1/in-use");
    const run = worker(mini), all = await run("leads.list");
    expect(all.items).toMatchObject([{ company: "Private" }]);
    expect(all).not.toHaveProperty("note");
    await run("leads.update", { id: "A", company: "Changed" });
    expect(mini.kv.get("tb:leads:A")).toMatchObject({ company: "Changed" });
  });
});

describe("files kept with a record (core/app/files.ts)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const FILES = page(
    { claims: { one: "claim", title: "what", fields: { what: "text!", receipt: "file!" } } },
    'const claims = mini.table("claims"); mini.keepFile;',
  );
  interface Files { keepFile(f: unknown): Promise<{ id: string; name: string; type: string; size: number }>; fileUrl(k: unknown): Promise<string> }
  /** The page over `mini`'s storage, with a browser's own file reading. */
  async function openFiles(mini: ReturnType<typeof fakeMini>, html = FILES) {
    const win = new Window();
    Object.defineProperty(win, "parent", { value: { postMessage: () => undefined } });
    vi.stubGlobal("FileReader", win.FileReader);
    vi.stubGlobal("Blob", win.Blob);
    new Function("window", "document", appBootSource(surfacesOf(html)))(win, win.document);
    const mb = (win as unknown as { __mb: { kv(h: unknown): void; start(fn: (l: unknown, s: unknown, m: Files & { table(n: string): Table }) => void): Promise<void>; flush(): Promise<void> } }).__mb;
    mb.kv(mini.host);
    let m = null as unknown as Files & { table(n: string): Table };
    await mb.start((_l, _s, given) => { m = given; });
    return { mini: m, claims: m.table("claims"), flush: () => mb.flush() };
  }
  const pdf = (words = "a receipt") => new Blob([words], { type: "application/pdf" });
  const keysOf = (mini: ReturnType<typeof fakeMini>) => [...mini.kv.keys()].filter((k) => k.startsWith("fl:"));

  it("is written only when a record names it, and read back after a restart", async () => {
    const mini = fakeMini();
    const a = await openFiles(mini);
    const kept = await a.mini.keepFile(Object.assign(pdf(), { name: "Taxi <1>.pdf" }));
    expect(kept).toMatchObject({ name: "Taxi 1 .pdf", type: "application/pdf", size: 9 });
    await settle();
    expect(keysOf(mini)).toEqual([]);
    const claim = a.claims.add({ what: "Taxi", receipt: kept });
    await a.flush();
    await settle();
    expect(keysOf(mini)).toEqual([`fl:${kept.id}:0`]);
    expect(mini.kv.get(`tb:claims:${claim.id}`)).toMatchObject({ receipt: kept });
    const again = await openFiles(mini);
    const src = await again.mini.fileUrl(again.claims.all()[0]?.receipt);
    expect(src).toMatch(/^data:application\/pdf;base64,/);
    expect(atob(src.split(",")[1] ?? "")).toBe("a receipt");
  });

  it("refuses what is no file or too large, in a sentence for the person", async () => {
    const a = await openFiles(fakeMini());
    await expect(a.mini.keepFile(undefined)).rejects.toThrow("Choose a file first.");
    await expect(a.mini.keepFile(new Blob([new Uint8Array(FILE_LIMITS.bytes + 10)], { type: "application/pdf" }))).rejects.toThrow('"File" is too large: a file can be up to 2 MB.');
    await expect(a.mini.fileUrl(null)).rejects.toThrow("There is no file here.");
    await expect(a.mini.fileUrl({ id: "abcdefgh12" })).rejects.toThrow("not on this computer");
    expect(() => a.claims.add({ what: "Taxi", receipt: "taxi.pdf" })).toThrow("The receipt must be a file, kept with mini.keepFile() first.");
    expect(a.claims.add({ what: "Taxi" }).receipt).toBeNull();
  });

  it("keeps a file near the limit in pieces Mini's storage takes, and reads it back whole", async () => {
    const mini = fakeMini();
    const a = await openFiles(mini);
    const big = new Uint8Array(FILE_LIMITS.bytes - 10).map((_, i) => i % 251);
    const kept = await a.mini.keepFile(new Blob([big], { type: "application/pdf" }));
    a.claims.add({ what: "Contract", receipt: kept });
    await a.flush();
    await settle();
    expect(keysOf(mini)).toHaveLength(3);
    for (const k of keysOf(mini)) expect(JSON.stringify(mini.kv.get(k)).length).toBeLessThan(1024 * 1024);
    const src = await (await openFiles(mini)).mini.fileUrl(kept);
    expect(atob(src.split(",")[1] ?? "").length).toBe(big.length);
  });

  it("goes a day after no record names it, and never once records were shared", async () => {
    const old = `${(Date.now() - 2 * FILE_LIMITS.spare).toString(36)}aaaaaa`;
    const fresh = `${Date.now().toString(36)}bbbbbb`;
    const used = `${(Date.now() - 2 * FILE_LIMITS.spare).toString(36)}cccccc`;
    const seed = {
      [`fl:${old}:0`]: "data:a/b;base64,", [`fl:${fresh}:0`]: "data:a/b;base64,", [`fl:${used}:0`]: "data:a/b;base64,",
      "tb:claims:c1": { id: "c1", createdAt: 1, updatedAt: 1, what: "Taxi", receipt: { id: used, name: "t.pdf", type: "a/b", size: 0 } },
    };
    const mini = fakeMini(seed);
    await openFiles(mini);
    await settle();
    expect(keysOf(mini).sort()).toEqual([`fl:${fresh}:0`, `fl:${used}:0`].sort());
    const shared = fakeMini({ ...seed, "team/v1/in-use": null });
    await openFiles(shared);
    await settle();
    expect(keysOf(shared)).toHaveLength(3);
  });

  it("is read, never set, by the Agent's actions", async () => {
    const kept = { id: "abcdefgh12", name: "taxi.pdf", type: "application/pdf", size: 9 };
    const mini = fakeMini({ "tb:claims:c1": { id: "c1", createdAt: 1, updatedAt: 1, what: "Taxi", receipt: kept } });
    const d = draft(FILES);
    const run = worker(mini, d);
    expect(await run("claims.list", { find: "taxi.pdf" })).toEqual({ items: [{ id: "c1", what: "Taxi", receipt: { name: "taxi.pdf", type: "application/pdf", size: 9 } }], total: 1 });
    await expect(run("claims.add", { what: "Bus", receipt: kept })).rejects.toThrow('There is no "receipt"');
    await run("claims.update", { id: "c1", what: "Taxi home" });
    expect(mini.kv.get("tb:claims:c1")).toMatchObject({ what: "Taxi home", receipt: kept });
    const add = (draftToManifest(d) as { actions: { id: string; input: { properties: object; required?: string[] } }[] }).actions.find((a) => a.id.endsWith("claims.add.v1"));
    expect(Object.keys(add?.input.properties ?? {})).toEqual(["what"]);
    expect(add?.input.required).toEqual(["what"]);
    expect(manifestProblems(draftToManifest(d))).toEqual([]);
  });

  it("is only there for an app whose table has a file field, and a script that forgets one is told", () => {
    expect(appBootSource(surfacesOf(APP))).not.toContain("readAsDataURL");
    expect(tableProblems(APP, 'mini.table("leads"); await mini.keepFile(f)').join(" ")).toContain('no table has a field of type "file"');
  });
});
