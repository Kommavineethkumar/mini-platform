// @vitest-environment node
// Records (core/app/records.ts): the declaration, the page's `mini.table`, and the worker's actions, run as they ship:
// both are evaluated from the package's own text, over one pretend Mini storage.
import { Window } from "happy-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkApp } from "../src/core/app/check";
import { readCatalog } from "../src/core/app/crossApp";
import { deriveCaps } from "../src/core/app/permissions";
import { FILE_LIMITS } from "../src/core/app/files";
import { JOINED_FROM } from "../src/core/app/joined";
import { launcherNote } from "../src/core/app/launch";
import { readTables, RECORD_LIMITS, recordManifestActions, recordNotes, recordTools, sharedManifestActions, tableProblems, tablesOf } from "../src/core/app/records";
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
  restore(r: object, saved?: object): Rec;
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
  return { leads: box.leads as Table, contacts: box.contacts as Table, flush: () => mb.flush(), leave: () => win.dispatchEvent(new win.Event("pagehide")), posted, away: (on: boolean) => win.document.documentElement.toggleAttribute("data-frame-hidden", on) };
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

  it("takes a change back only while nobody changed the same since", async () => {
    const a = await app(fakeMini());
    const jo = a.contacts.add({ name: "Jo" });
    const lead = a.leads.add({ company: "Acme", value: 5, contact: jo.id });
    const was = a.leads.get(lead.id) as Rec;
    const saved = a.leads.update(lead.id, { stage: "Won", contact: null });
    a.leads.update(lead.id, { notes: "From Ben" });
    expect(a.leads.restore(was, saved)).toMatchObject({ stage: "New", contact: jo.id, notes: "From Ben", value: 5 });
    const later = a.leads.update(lead.id, { stage: "Talking", value: 7 });
    a.leads.update(lead.id, { stage: "Won" });
    expect(a.leads.restore(was, later)).toBeNull();
    expect(a.leads.get(lead.id)).toMatchObject({ stage: "Won", value: 7, notes: "From Ben" });
    a.leads.remove(lead.id);
    expect(a.leads.restore(was, saved)).toBeNull();
    expect(a.leads.all()).toEqual([]);
  });

  it("keeps the order records were made in, and hands out copies", async () => {
    const a = await app(fakeMini());
    for (const company of ["C", "A", "B"]) a.leads.add({ company });
    expect(a.leads.all().map((r) => r.company)).toEqual(["C", "A", "B"]);
    (a.leads.all()[0] as Rec).company = "Changed";
    expect(a.leads.all()[0]?.company).toBe("C");
  });

  it("shows every change at once, though it keeps the order it read a table in", async () => {
    const mini = fakeMini();
    const a = await app(mini);
    const names = () => a.leads.all().map((r) => r.company);
    const [one, two] = ["A", "B"].map((company) => a.leads.add({ company }));
    expect(names()).toEqual(["A", "B"]);
    a.leads.update(one?.id as string, { company: "A2" });
    expect(names()).toEqual(["A2", "B"]);
    const gone = a.leads.remove(one?.id as string);
    expect(names()).toEqual(["B"]);
    a.leads.restore(gone as Rec);
    expect(names()).toEqual(["A2", "B"]);
    // A list taken from it is the app's own: putting it in another order changes nothing here.
    a.leads.all().reverse().pop();
    expect(names()).toEqual(["A2", "B"]);
    await a.flush();
    await worker(mini)("leads.update", { id: two?.id, company: "B2" });
    await settle();
    expect(names()).toEqual(["A2", "B2"]);
  });

  it("takes a number as it is written with a decimal comma, and no sign alone for one", async () => {
    const a = await app(fakeMini());
    const kept = (value: unknown) => a.leads.add({ company: "A", value }).value;
    expect(["12,5", "12,50 €", "1.234,50", "1.234.567,8", "0,125", "-0,5", "−3"].map(kept)).toEqual([12.5, 12.5, 1234.5, 1234567.8, 0.125, -0.5, -3]);
    expect(["1,234", "₹1,23,456", "$1,234.50", "1,234,567", "1.234", "1 200"].map(kept)).toEqual([1234, 123456, 1234.5, 1234567, 1.234, 1200]);
    for (const none of ["€", "12,5,5.5.5", "1-2"]) expect(() => kept(none)).toThrow("The value must be a number.");
  });

  it("takes a year typed as 26 in a box for a date for 2026", async () => {
    const mini = fakeMini(), a = await app(mini);
    const kept = (followUp: string) => a.leads.add({ company: "A", followUp }).followUp;
    expect(["0026-12-31", "0024-02-29", "0099-12-31", "2026-12-31", "0126-12-31"].map(kept)).toEqual(["2026-12-31", "2024-02-29", "1999-12-31", "2026-12-31", "0126-12-31"]);
    expect(() => kept("0026-02-29")).toThrow("must be a date");
    const call = { name: "call", type: "datetime" as const, required: false };
    expect(recordTools(RECORD_LIMITS).value([], call, "0026-12-31T23:30", () => [])).toBe("2026-12-31T23:30");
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
    // The shell is told that this page holds something unsaved.
    expect(a.posted.filter((m) => m.type === "unsaved")).toEqual([{ mini: 1, type: "unsaved", on: true }]);
    await a.flush();
    await a.flush();
    expect(mini.kv.get(`tb:leads:${r.id}`)).toMatchObject({ company: "A" });
    expect(a.posted.at(-1)).toEqual({ mini: 1, type: "unsaved", on: false });
  });

  it("refuses text that is too long rather than keeping part of it; a job keeps what fits", async () => {
    const mini = fakeMini();
    const a = await app(mini);
    expect(() => a.leads.add({ company: "x".repeat(501) })).toThrow("The company can have up to 500 characters. This has 501.");
    const r = a.leads.add({ company: "A", notes: "n".repeat(20_000) });
    expect(() => a.leads.update(r.id, { notes: "n".repeat(20_001) })).toThrow("The notes can have up to 20,000 characters. This has 20,001.");
    expect(() => a.leads.update(r.id, { tags: Array(101).fill("t") })).toThrow("The tags can hold up to 100. This has 101.");
    expect(a.leads.get(r.id)?.notes).toHaveLength(20_000);
    expect((await worker(mini)("leads.add", { company: "y".repeat(501) })).item.company).toHaveLength(500);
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
      ["com.acme.pipeline.records.undo.v1", "local"],
      ["com.acme.pipeline.dates.list.v1", "none"],
      ["com.acme.pipeline.live.v1", "none"],
      ["com.acme.pipeline.launcher.records.v1", "none"],
    ]);
    expect(m.actions[6]?.title).toBe("Add a lead to Pipeline");
    expect(m.actions[6]?.input.required).toEqual(["company"]);
    expect(m.actions[6]?.input.properties.stage.enum).toEqual(["New", "Talking", "Won"]);
    expect(m.entry).toMatchObject({ worker: "worker.js" });
    expect(manifestProblems(m as never)).toEqual([]);
    expect(surfaceNotes({ html: APP })).toEqual([
      "It can show its contacts on your Dashboard, on Home or in the sidebar, kept up to date while it is closed.",
      ...recordNotes(tablesOf(APP)),
      ...launcherNote(tablesOf(APP)),
      "Your other apps can use its contacts and leads. Mini asks you about each app first.",
      "It can open websites in your browser when you press a link.",
    ]);
    expect(surfaceNotes({ html: APP })[1]).toBe("The Agent and your other apps can look up its contacts and leads. The Agent can also add, change and remove them, and asks you first.");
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
    expect(out).toEqual({ added: 1, updated: 1, skipped: 1, problems: [{ row: 3, message: "Give the company of the lead." }, { row: 4, message: '"Lost" is not a stage. Use New, Talking or Won.' }], undo: { action: "com.acme.pipeline.records.undo.v1", input: { changeId: expect.any(String) }, title: "Take back 2 leads" } });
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
    for (let i = 0; i < 19_990; i++) seed[`tb:leads:r${i}`] = { id: `r${i}`, company: `C${i}`, createdAt: i, updatedAt: i };
    const mini = fakeMini(seed);
    await expect(worker(mini)("leads.import", { records: Array.from({ length: 11 }, (_, i) => ({ company: `N${i}` })) })).rejects.toThrow("There is room for 20,000 leads, and this would make 20,001.");
    expect(mini.kv.size).toBe(19_990);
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

  it("says once what is there now when both changed the same field, and saving again uses the person's own", async () => {
    const mini = fakeMini({ "tb:leads:A": { id: "A", company: "Acme", stage: "New", value: 1, createdAt: 1, updatedAt: 1 } });
    const { leads, flush } = await app(mini);
    const edit = leads.update as unknown as (id: string, patch: object, opened?: object) => Rec;
    const opened = leads.get("A") as Rec;
    await worker(mini)("leads.update", { id: "A", company: "Acme Ltd", stage: "Won" });
    await settle();
    // The same new value is no clash, and neither is a field that only the other one changed.
    const form = { company: "Acme Group", stage: "Won", value: "2" };
    expect(() => edit("A", form, opened)).toThrow("Changed since you opened this: company (now “Acme Ltd”). Save again to use yours instead.");
    expect(leads.get("A")).toMatchObject({ company: "Acme Ltd", stage: "Won", value: 1 });
    // Changed once more before the person saves again: that one is new to them too.
    await worker(mini)("leads.update", { id: "A", company: "Acme Inc" });
    await settle();
    expect(() => edit("A", form, opened)).toThrow("(now “Acme Inc”)");
    expect(edit("A", form, opened)).toMatchObject({ company: "Acme Group", stage: "Won", value: 2 });
    await flush();
    expect(mini.kv.get("tb:leads:A")).toMatchObject({ company: "Acme Group", value: 2 });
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
  it("a link to one that was joined into another has the name of the one that stays", async () => {
    const was = { value: { name: "Priya", createdAt: 5, [JOINED_FROM]: ["P"] }, seq: 1, at: 9, by: "kim" };
    const run = worker(shared({ "collab/v1/t/w:a/o/ws/k3y9.t-contacts/e/P": { tomb: true, seq: 2, at: 9, by: "kim" }, "collab/v1/t/w:a/o/ws/k3y9.t-contacts/e/Q": was }));
    expect((await run("leads.list")).items).toMatchObject([{ id: "S", contactName: "Priya" }]);
    expect((await run("contacts.list")).total).toBe(1);
  });

  it("a look-up reads what the workspace has now, and a word that is no choice is refused", async () => {
    const mini = shared(), { cap } = mini.host;
    const lead = (company: string, stage: string) => ({ company, stage, createdAt: 5 });
    mini.host.cap = async (capability, op, args) =>
      capability !== "collab.room" ? cap(capability, op, args) : { live: true, entries: String(args?.room).endsWith(".t-leads") ? [{ id: "S", value: lead("Acme", "Talking"), seq: 4 }, { id: "N", value: lead("New Co", "Won"), seq: 5 }] : [] } as never;
    const run = worker(mini, { ...draft(), teamKey: "k3y9k3y9" });
    expect((await run("leads.list", { stage: "Talking" })).items).toMatchObject([{ id: "S", company: "Acme", stage: "Talking" }]);
    expect((await run("leads.list")).note).toBe("These leads are shared with the workspace.");
    await expect(run("leads.list", { stage: "Chatting" })).rejects.toThrow(/Talking/);
  });

  it("once sharing was stopped each person's own records answer, also before the app is opened again", async () => {
    const mini = shared(), { cap } = mini.host;
    let on: boolean | null = false;
    mini.host.cap = async (capability, op, args) => {
      if (capability !== "collab.room") return cap(capability, op, args);
      if (on === null) throw new Error("offline");
      return { live: true, entries: String(args?.room).endsWith(".sharing") ? [{ id: "sharing", value: { on } }] : [{ id: "S", value: { company: "Acme", createdAt: 5 }, seq: 4 }] } as never;
    };
    const run = worker(mini, { ...draft(), teamKey: "k3y9k3y9" }), names = async () => (await run("leads.list")).items.map((r: { company: string }) => r.company);
    expect(await names()).toEqual(["Private"]);
    on = true;
    expect(await names()).toEqual(["Acme"]);
    on = null;
    expect(await names()).toEqual(["Shared"]);
  });

  it("what the workspace has now also says its times on this person's clock", async () => {
    vi.stubEnv("TZ", "Europe/London");
    try {
      const mini = shared(), { cap } = mini.host;
      const value = { company: "2026-12-29T02:30", "~at:company": "2026-12-29T02:30+05:30", createdAt: 5 };
      mini.host.cap = async (capability, op, args) =>
        capability !== "collab.room" ? cap(capability, op, args) : { live: true, entries: String(args?.room).endsWith(".t-leads") ? [{ id: "S", value, seq: 4 }] : [] } as never;
      const run = worker(mini, { ...draft(), teamKey: "k3y9k3y9" });
      expect((await run("leads.list")).items).toMatchObject([{ company: "2026-12-28T21:00" }]);
    } finally { vi.unstubAllEnvs(); }
  });

  it("a look-up finds nothing where the workspace says no; the copy stands in only while it cannot be asked", async () => {
    const mini = shared(), { cap } = mini.host;
    let code = "forbidden";
    mini.host.cap = async (capability, op, args) => { if (capability === "collab.room") throw Object.assign(new Error("no"), { code }); return cap(capability, op, args); };
    const run = worker(mini, { ...draft(), teamKey: "k3y9k3y9" });
    expect(await run("leads.list")).toMatchObject({ items: [], total: 0 });
    code = "upstream_error";
    expect((await run("leads.list")).items).toMatchObject([{ id: "S" }]);
  });

  it("the actions tell the Agent whose the records are and which one changes shared ones", () => {
    const said = (team?: string) => Object.fromEntries(recordManifestActions("a", "App", tablesOf(APP), team).map((a) => [a.id, String(a.description)]));
    expect(said("k3y9")["a.leads.list.v1"]).toMatch(/the same for everyone in it, and a name in one may be a teammate's/);
    for (const id of ["a.leads.add.v1", "a.leads.update.v1"]) {
      expect(said("k3y9")[id]).toContain("a.leads.change-shared.v1 does it");
      expect(said()[id]).not.toContain("shared");
    }
  });

  it("a look-up says the times as this person's clock has them, whoever wrote them where", async () => {
    vi.stubEnv("TZ", "Europe/London");
    try {
      const run = worker(shared({ "collab/v1/t/w:a/o/ws/k3y9.t-leads/e/S": { value: { company: "2026-12-29T02:30", "~at:company": "2026-12-29T02:30+05:30", createdAt: 5 }, seq: 2, at: 9, by: "kim" } }));
      expect((await run("leads.list")).items).toMatchObject([{ company: "2026-12-28T21:00" }]);
    } finally { vi.unstubAllEnvs(); }
  });

  it("a change is refused in words, and touches nothing", async () => {
    const mini = shared(), run = worker(mini), before = JSON.stringify([...mini.kv]);
    for (const [name, input] of [["leads.add", { company: "X" }], ["leads.update", { id: "S", company: "X" }], ["leads.remove", { id: "S" }]] as const)
      await expect(run(name, input)).rejects.toThrow(/^These leads are shared with the workspace\. Open Pipeline to add or change them\. The Agent does it with com\.acme\.pipeline\.leads\.(change|remove)-shared\.v1\.$/);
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

  it("several in one field: a list, each written once, and the Agent reads their names", async () => {
    const mini = fakeMini();
    const html = page({ claims: { one: "claim", title: "what", fields: { what: "text!", papers: "files" } } }, 'const claims = mini.table("claims"); mini.keepFile;');
    const a = await openFiles(mini, html);
    const [one, two] = [await a.mini.keepFile(pdf("one")), await a.mini.keepFile(Object.assign(pdf("two"), { name: "taxi.pdf" }))];
    expect(a.claims.add({ what: "None" }).papers).toEqual([]);
    const claim = a.claims.add({ what: "Taxi", papers: [one, two, one] });
    expect(claim.papers).toEqual([one, two]);
    expect(a.claims.add({ what: "One", papers: two }).papers).toEqual([two]);
    await a.flush();
    await settle();
    expect(keysOf(mini).sort()).toEqual([`fl:${one.id}:0`, `fl:${two.id}:0`].sort());
    expect(() => a.claims.update(claim.id, { papers: Array.from({ length: 13 }, (_, i) => ({ ...one, id: `abcdefgh${i + 10}` })) })).toThrow("can hold up to 12");
    expect(() => a.claims.add({ what: "No", papers: ["taxi.pdf"] })).toThrow("must be a file");
    const run = worker(mini, draft(html));
    const found = await run("claims.list", { find: "taxi.pdf" });
    expect((found.items as { what: string }[]).map((r) => r.what).sort()).toEqual(["One", "Taxi"]);
    expect((found.items as { papers: unknown }[])[0]?.papers).toContainEqual({ name: "taxi.pdf", type: "application/pdf", size: 3 });
    // A record from before, when the field held one file, and the way back.
    const was = html.replace('"files"', '"file"');
    mini.kv.set("tb:claims:old", { id: "old", what: "Old", papers: two, createdAt: 1, updatedAt: 1 });
    expect((await openFiles(mini, html)).claims.get("old")?.papers).toEqual([two]);
    expect((await openFiles(mini, was)).claims.get(claim.id)?.papers).toEqual(one);
  });

  it("a version of the app that shows one file changes that one, and the others are still there for a later version", async () => {
    const file = (id: string) => ({ id: `abcdefgh${id}`, name: `${id}.pdf`, type: "application/pdf", size: 1 });
    const app = (type: string) => page({ claims: { one: "claim", title: "what", fields: { what: "text!", papers: type } } }, 'const claims = mini.table("claims"); mini.keepFile;');
    const mini = fakeMini({ "tb:claims:A": { id: "A", what: "Taxi", papers: [file("1"), file("2"), file("3")], createdAt: 1, updatedAt: 1 } });
    /** What a person with the version of one file does, and what one with the version of several has then. */
    const then = async (patch: object) => {
      const one = await openFiles(mini, app("file"));
      const shown = one.claims.update("A", patch).papers;
      await one.flush();
      await settle();
      return [shown, (await openFiles(mini, app("files"))).claims.get("A")?.papers];
    };
    expect(await then({ what: "Taxi home" })).toEqual([file("1"), [file("1"), file("2"), file("3")]]);
    expect(await then({ papers: file("4") })).toEqual([file("4"), [file("4"), file("2"), file("3")]]);
    expect(await then({ papers: null })).toEqual([null, [file("2"), file("3")]]);
    expect(await then({ papers: file("5") })).toEqual([file("5"), [file("5"), file("2"), file("3")]]);
    // One from before a file could be several knows nothing of the others, and puts its own in: it is with them.
    mini.kv.set("tb:claims:A", { ...(mini.kv.get("tb:claims:A") as object), papers: file("6") });
    expect((await openFiles(mini, app("files"))).claims.get("A")?.papers).toEqual([file("6"), file("5"), file("2"), file("3")]);
    // The later version has the last word about all of them.
    const many = await openFiles(mini, app("files"));
    many.claims.update("A", { papers: [file("3")] });
    await many.flush();
    await settle();
    expect(await then({ papers: null })).toEqual([null, []]);
  });

  it("two people who change the files of one record both keep what they did", async () => {
    const file = (id: string) => ({ id: `abcdefgh${id}`, name: `${id}.pdf`, type: "application/pdf", size: 1 });
    const mini = fakeMini({ "tb:claims:A": { id: "A", what: "Taxi", papers: [file("1"), file("2")], createdAt: 1, updatedAt: 1 } });
    const a = await openFiles(mini, page({ claims: { one: "claim", title: "what", fields: { what: "text!", papers: "files" } } }, 'const claims = mini.table("claims"); mini.keepFile;'));
    const save = a.claims.update as unknown as (id: string, patch: object, opened?: object) => Rec;
    const opened = a.claims.get("A") as Rec;
    save("A", { papers: [file("2"), file("3")] }, opened);
    expect(save("A", { papers: [file("1"), file("2"), file("4")] }, opened).papers).toEqual([file("2"), file("3"), file("4")]);
    expect(save("A", { papers: [] }, a.claims.get("A") as Rec).papers).toEqual([]);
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
    expect(await run("claims.list", { find: "taxi.pdf" })).toEqual({ items: [{ id: "c1", createdAt: expect.any(Number), updatedAt: expect.any(Number), what: "Taxi", receipt: { name: "taxi.pdf", type: "application/pdf", size: 9 } }], total: 1 });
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

const STOCK = page({
  clients: { one: "client", title: "name", fields: { name: "text!" } },
  projects: { one: "project", title: "name", fields: { name: "text!", client: "link!: clients", phase: "choice: Plan | Build | Done", serial: "text unique", backup: "link: clients" } },
  invoices: { one: "invoice", title: "number", fields: { number: "text! unique", client: "link!: clients" } },
}, 'mini.table("projects").all();');
type Api = { table(n: string): Table };
/** The page of any app, with every one of its tables. */
async function pageOf(mini: ReturnType<typeof fakeMini>, html = STOCK) {
  const win = new Window();
  Object.defineProperty(win, "parent", { value: { postMessage: () => undefined } });
  new Function("window", "document", appBootSource(surfacesOf(html)))(win, win.document);
  const mb = (win as unknown as { __mb: { kv(h: unknown): void; start(fn: (l: unknown, s: unknown, m: Api) => void): Promise<void>; flush(): Promise<void> } }).__mb;
  mb.kv(mini.host);
  let api: Api | undefined;
  await mb.start((_l, _s, m) => { api = m; });
  return { table: (n: string) => (api as Api).table(n), flush: () => mb.flush() };
}

describe("shared records from before a rule", () => {
  const NOW = page({ visits: { one: "visit", title: "what", fields: { what: "text!", phone: "text!", mail: "email", weight: "number", rating: "number", client: "link: clients" }, checks: { rating: "1 to 5" } }, clients: { one: "client", title: "name", fields: { name: "text!" } } }, 'mini.table("visits").all();mini.table("clients").all();');
  /** Ben's page, over the records he shares with Asha, who added this one with the version before. */
  const bens = async () => {
    const mini = fakeMini({ "tb:visits:V": { id: "V", what: "Garden", mail: "asha at home", weight: "12 kg", rating: 9, client: "gone", createdAt: 1, updatedAt: 1 } });
    const asked: Array<(name: string, args: unknown) => Promise<any>> = [];
    const put = async (table: string, id: string, r: unknown) => { mini.kv.set(`tb:${table}:${id}`, JSON.parse(JSON.stringify(r))); mini.tell([`tb:${table}:${id}`]); await settle(); };
    Object.assign(mini.host, { onCommand: (fn: (typeof asked)[number]) => asked.push(fn), share: async (own: object) => ({ ...own, sharedNow: async () => true, changeShared: put, saveAll: async (list: any[], saved: (part: unknown[]) => void) => { for (const m of list) await put(m.table, m.to.id, m.to); saved(list); } }) });
    const p = await pageOf(mini, NOW);
    return { p, visit: () => mini.kv.get("tb:visits:V") as Record<string, unknown>, agent: (what: string, args: unknown) => (asked[0] as (typeof asked)[number])(`com.acme.shop.visits.${what}-shared.v1`, args) };
  };
  const WAS = { mail: "asha at home", "~weight": "12 kg", rating: 9, client: "gone" };

  it("are changed whole by a teammate and by the Agent, and nothing of them is lost", async () => {
    const { p, visit, agent } = await bens(), visits = p.table("visits") as any;
    visits.update("V", { ...visits.get("V"), what: "Garden and shed" });
    await p.flush();
    expect(visit()).toMatchObject({ ...WAS, what: "Garden and shed" });
    await agent("change", { ...visits.get("V"), what: "Shed", createdAt: undefined, updatedAt: undefined });
    expect(visit()).toMatchObject({ ...WAS, what: "Shed" });
    await expect(agent("change", { id: "V", mail: "ben at home" })).rejects.toThrow("The mail must be an email address, like name@example.com.");
    await expect(agent("change", { id: "V", rating: 8 })).rejects.toThrow("The rating must be from 1 to 5.");
  });

  it("are as they were after the Agent's change is taken back, one or many", async () => {
    const { visit, agent } = await bens(), change = { id: "V", phone: "5550100", mail: "asha@example.com", weight: 12, rating: 4 };
    const one = await agent("change", change);
    expect(visit()).toMatchObject({ phone: "5550100", weight: 12, rating: 4 });
    await agent("change", one.before);
    expect(visit()).toMatchObject({ ...WAS, phone: "", weight: null });
    const many = await agent("change-many", { records: [change] });
    expect(many).toMatchObject({ changed: 1, leftCount: 0 });
    expect(await agent("change-many", { records: many.before })).toMatchObject({ changed: 1, leftCount: 0 });
    expect(visit()).toMatchObject({ ...WAS, phone: "", weight: null });
  });
});

describe("an app that nobody sees", () => {
  /** A change made elsewhere, as Mini tells of it. */
  const elsewhere = async (mini: ReturnType<typeof fakeMini>, value: number) => {
    mini.kv.set("tb:leads:L", { id: "L", company: "Acme", stage: "New", value, notes: "", followUp: null, hot: false, contact: null, tags: [], createdAt: 1, updatedAt: value });
    mini.tell(["tb:leads:L"]);
    await settle();
  };
  const open = async () => {
    const mini = fakeMini(), a = await app(mini), drawn: unknown[] = [];
    a.leads.onChange((all) => drawn.push(all[0]?.value));
    await elsewhere(mini, 1);
    drawn.length = 0;
    return { mini, a, drawn };
  };

  it("draws again for each change while it is on screen", async () => {
    const { mini, drawn } = await open();
    await elsewhere(mini, 2);
    await elsewhere(mini, 3);
    expect(drawn).toEqual([2, 3]);
  });

  it("holds changes made elsewhere while out of sight, has the records right all the same, and draws once the moment it is shown", async () => {
    const { mini, a, drawn } = await open();
    a.away(true);
    await elsewhere(mini, 2);
    await elsewhere(mini, 3);
    expect(drawn).toEqual([]);
    expect(a.leads.get("L")?.value).toBe(3);
    a.away(false);
    await settle();
    expect(drawn).toEqual([3]);
    a.away(true);
    a.away(false);
    await settle();
    expect(drawn).toEqual([3]);
  });

  it("draws again when it is looked at on another day, so that what is due today is today's", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 31, 23, 50) });
    try {
      const { a, drawn } = await open();
      a.away(true);
      vi.setSystemTime(new Date(2027, 0, 1, 8, 0));
      await settle();
      expect(drawn).toEqual([]);
      a.away(false);
      await settle();
      expect(drawn).toEqual([1]);
      a.away(true);
      vi.setSystemTime(new Date(2027, 0, 1, 18, 0));
      a.away(false);
      await settle();
      expect(drawn).toEqual([1]);
    } finally { vi.useRealTimers(); }
  });

  it("draws by itself after a while, for what it shows in other places, and at once for what its own page does", async () => {
    const { mini, a, drawn } = await open();
    a.away(true);
    await elsewhere(mini, 2);
    await new Promise((r) => setTimeout(r, 1000));
    expect(drawn).toEqual([2]);
    await elsewhere(mini, 3);
    a.leads.update("L", { value: 4 });
    await Promise.resolve();
    await Promise.resolve();
    expect(drawn).toEqual([2, 4]);
    await a.flush();
  });
});

describe("fields a person changed by hand", () => {
  const CHANGED = page({
    contacts: TABLES.contacts,
    leads: { ...TABLES.leads, labels: { value: "Worth", followUp: "Call on" }, hidden: ["notes", "stage", "value"], was: { stage: { Lost: "Won" } } },
  }, SCRIPT);
  const RENAMED = page({ contacts: TABLES.contacts, leads: { ...TABLES.leads, fields: { ...TABLES.leads.fields, stage: "choice: New | In talks | Won" }, was: { stage: { Talking: "In talks" } } } }, SCRIPT);
  const old = { id: "L", company: "Acme", stage: "Talking", value: 12, notes: "Ring twice", followUp: null, hot: false, contact: null, tags: [], createdAt: 1, updatedAt: 1 };
  const seed = () => fakeMini({ "tb:leads:L": old });
  const kept = (mini: ReturnType<typeof fakeMini>) => mini.kv.get("tb:leads:L");

  it("a hidden field reads as empty, is written by nobody, and stays in the record", async () => {
    const mini = seed(), a = await app(mini, CHANGED);
    expect(a.leads.get("L")).toMatchObject({ company: "Acme", stage: "", value: null, notes: "" });
    a.leads.update("L", { company: "Acorn", notes: "gone", value: 3 });
    await a.flush();
    expect(kept(mini)).toMatchObject({ company: "Acorn", stage: "Talking", value: 12, notes: "Ring twice" });
    // Undo of an edit gives back the whole record as the app saw it.
    a.leads.update("L", { ...(a.leads.get("L") as Rec), company: "Acme" });
    await a.flush();
    expect(kept(mini)).toMatchObject({ company: "Acme", value: 12, notes: "Ring twice" });
  });
  it("comes back with a record that was removed, when Undo puts it back", async () => {
    const mini = seed(), a = await app(mini, CHANGED);
    const gone = a.leads.remove("L");
    await a.flush();
    expect(kept(mini)).toBeUndefined();
    expect(a.leads.restore(gone as Rec)).toMatchObject({ notes: "", stage: "" });
    await a.flush();
    expect(kept(mini)).toMatchObject({ stage: "Talking", value: 12, notes: "Ring twice" });
  });
  it("is not there for the Agent, whose words follow the person's", async () => {
    const mini = seed(), run = worker(mini, draft(CHANGED));
    const item = (await run("leads.list")).items[0];
    expect(item).toMatchObject({ company: "Acme" });
    for (const k of ["stage", "value", "notes"]) expect(item).not.toHaveProperty(k);
    await expect(run("leads.update", { id: "L", notes: "x" })).rejects.toThrow('There is no "notes" on the leads');
    await run("leads.update", { id: "L", hot: true });
    expect(kept(mini)).toMatchObject({ hot: true, notes: "Ring twice" });
    await expect(run("leads.update", { id: "L", followUp: "soon" })).rejects.toThrow("The Call on must be a date");
  });
  it("a word that was typed over is read as the new one, in the page and by the Agent, and saved as it when the record changes", async () => {
    const mini = seed(), a = await app(mini, RENAMED), run = worker(mini, draft(RENAMED));
    expect(a.leads.get("L")?.stage).toBe("In talks");
    expect((await run("leads.list", { stage: "In talks" })).total).toBe(1);
    expect((await run("leads.list", { stage: "Talking" })).total).toBe(1);
    expect(() => a.leads.update("L", { stage: "constructor" })).toThrow('"constructor" is not a stage');
    expect(kept(mini)).toMatchObject({ stage: "Talking" });
    a.leads.update("L", { hot: true });
    await a.flush();
    expect(kept(mini)).toMatchObject({ stage: "In talks", hot: true });
  });
});

describe("a choice whose word is no longer in the list", () => {
  const old = { id: "P", name: "Site", client: "C", phase: "Sketch", createdAt: 1, updatedAt: 1 };
  const seed = () => fakeMini({ "tb:clients:C": { id: "C", name: "Acorn", createdAt: 1, updatedAt: 1 }, "tb:projects:P": old });
  it("stays when a form saves it blank or as it was, in the page and from the Agent", async () => {
    const mini = seed(), projects = (await pageOf(mini)).table("projects");
    // An empty menu gives "", also in a form that says what it opened with.
    expect(projects.update("P", { name: "Site 2", phase: "" }).phase).toBe("Sketch");
    const edit = projects.update as unknown as (id: string, patch: object, opened: object) => Rec;
    expect(edit("P", { name: "Site 3", phase: "" }, projects.get("P") as Rec).phase).toBe("Sketch");
    expect(projects.update("P", { phase: "Sketch", name: "Site 4" })).toMatchObject({ phase: "Sketch", name: "Site 4" });
    expect((await worker(seed(), draft(STOCK))("projects.update", { id: "P", phase: "" })).item.phase).toBe("Sketch");
    expect(() => projects.update("P", { phase: "Other" })).toThrow("Use Plan, Build or Done.");
    expect(projects.update("P", { phase: "done" }).phase).toBe("Done");
    expect(projects.update("P", { phase: null }).phase).toBe("Done");
    expect(projects.add({ name: "New", client: "C", phase: "" }).phase).toBe("Plan");
  });
});

describe("removing a record others must have", () => {
  const seed = (over: Record<string, unknown> = {}) => fakeMini({
    "tb:clients:C": { id: "C", name: "Acorn Books", createdAt: 1, updatedAt: 1 },
    "tb:clients:D": { id: "D", name: "Birch", createdAt: 2, updatedAt: 2 },
    "tb:projects:1": { id: "1", name: "Site", client: "C", backup: "D", createdAt: 1, updatedAt: 1 },
    "tb:projects:2": { id: "2", name: "Shop", client: "C", backup: null, createdAt: 2, updatedAt: 2 },
    "tb:invoices:1": { id: "1", number: "INV-1", client: "C", createdAt: 1, updatedAt: 1 },
    ...over,
  });
  it("is refused to the Agent in one sentence with counts; an optional link does not hold it, and the page decides for itself", async () => {
    const mini = seed(), run = worker(mini, draft(STOCK));
    await expect(run("clients.remove", { id: "Acorn Books" })).rejects.toThrow(/^"Acorn Books" still has 2 projects and 1 invoice, so it was not removed\. Remove those first, or give them another client\.$/);
    expect(mini.kv.has("tb:clients:C")).toBe(true);
    expect((await run("clients.remove", { id: "D" })).removed).toMatchObject({ name: "Birch" });
    await run("projects.remove", { id: "1" });
    await run("projects.remove", { id: "2" });
    await expect(run("clients.remove", { id: "C" })).rejects.toThrow('still has 1 invoice, so it was not removed. Remove that first, or give it another client.');
    expect((await pageOf(mini)).table("clients").remove("C")).toMatchObject({ name: "Acorn Books" });
  });
  it("is refused for shared records too, and the actions say so", async () => {
    const mini = seed();
    const asked: Array<(name: string, args: unknown) => Promise<unknown>> = [];
    const changed = vi.fn(async () => undefined);
    Object.assign(mini.host, { onCommand: (fn: (typeof asked)[number]) => asked.push(fn), share: async (own: object) => ({ ...own, changeShared: changed }) });
    await pageOf(mini);
    await expect(asked[0]?.("com.acme.pipeline.clients.remove-shared.v1", { id: "C" })).rejects.toThrow('"Acorn Books" still has 2 projects and 1 invoice');
    expect(changed).not.toHaveBeenCalled();
    await asked[0]?.("com.acme.pipeline.clients.remove-shared.v1", { id: "D" });
    expect(changed).toHaveBeenCalledWith("clients", "D", null);
    const actions = [...recordManifestActions("a", "App", tablesOf(STOCK)), ...sharedManifestActions("a", "App", tablesOf(STOCK), "k3y1")];
    const said = (id: string) => actions.find((a) => a.id === id)?.description;
    for (const id of ["a.clients.remove.v1", "a.clients.remove-shared.v1"]) expect(said(id)).toContain("Refused while it still has projects or invoices: remove or move those first.");
    expect(said("a.projects.remove.v1")).not.toContain("Refused");
  });
});

describe("a value no two records may have", () => {
  it("is declared with a word after the type, and only where it means something", () => {
    const field = (type: string) => readTables(page({ things: { fields: { name: "text!", x: type } } }, ""));
    expect(field("text! unique").tables[0]?.fields[1]).toEqual({ name: "x", type: "text", required: true, unique: true });
    expect(field("Number Unique").tables[0]?.fields[1]).toEqual({ name: "x", type: "number", required: false, unique: true });
    expect(field("yesno unique").problems[0]).toContain("cannot be unique: only text, number");
    // Read as before: a word of the list.
    expect(field("choice: Same | Mostly unique").tables[0]?.fields[1]?.options).toEqual(["Same", "Mostly unique"]);
    expect(field("text").tables[0]?.fields[1]).toEqual({ name: "x", type: "text", required: false });
  });
  it("is held by the page, for one, for many, and after a change or a removal", async () => {
    const mini = fakeMini({ "tb:clients:C": { id: "C", name: "Acorn", createdAt: 1, updatedAt: 1 } });
    const p = await pageOf(mini), projects = p.table("projects");
    const a = projects.add({ name: "Laptop", client: "C", serial: "SN-1" });
    expect(() => projects.add({ name: "Phone", client: "C", serial: " sn-1 " })).toThrow('There is already a project with the serial "sn-1": Laptop.');
    expect(() => p.table("invoices").add({ number: "INV-1", client: "C" })).not.toThrow();
    expect(() => p.table("invoices").add({ number: "inv-1", client: "C" })).toThrow('There is already an invoice with the number "inv-1".');
    const b = projects.add({ name: "Phone", client: "C", serial: "" });
    projects.add({ name: "Desk", client: "C" });
    expect(() => projects.update(b.id, { serial: "SN-1" })).toThrow("Laptop");
    expect(projects.update(a.id, { serial: "sn-1", name: "Laptop 2" })).toMatchObject({ serial: "sn-1", name: "Laptop 2" });
    projects.update(a.id, { serial: "SN-9" });
    expect(projects.update(b.id, { serial: "SN-1" }).serial).toBe("SN-1");
    projects.remove(b.id);
    expect(projects.add({ name: "Tablet", client: "C", serial: "SN-1" }).serial).toBe("SN-1");
    await p.flush();
    await settle();
    // What came from the Agent counts at once.
    await worker(mini, draft(STOCK))("projects.add", { name: "Screen", client: "C", serial: "SN-5" });
    await settle();
    expect(() => projects.add({ name: "Screen 2", client: "C", serial: "sn-5" })).toThrow("Screen.");
  });
  it("is held by the Agent's actions, and leaves records that shared one before alone", async () => {
    const mini = fakeMini({
      "tb:clients:C": { id: "C", name: "Acorn", createdAt: 1, updatedAt: 1 },
      "tb:projects:1": { id: "1", name: "A", client: "C", serial: "X", createdAt: 1, updatedAt: 1 },
      "tb:projects:2": { id: "2", name: "B", client: "C", serial: "x", createdAt: 2, updatedAt: 2 },
    });
    const run = worker(mini, draft(STOCK));
    await expect(run("projects.add", { name: "C", client: "C", serial: "x" })).rejects.toThrow('There is already a project with the serial "x": A.');
    expect((await run("projects.update", { id: "2", name: "B2", serial: "x" })).item.name).toBe("B2");
    expect((await run("projects.update", { id: "2", serial: "Y" })).item.serial).toBe("Y");
    await expect(run("projects.update", { id: "2", serial: "X" })).rejects.toThrow("already");
  });
  it("is not taken by an example, which goes with the first record of the person's own", async () => {
    const p = await pageOf(fakeMini());
    p.table("clients").examples([{ id: "ex", name: "Example" }]);
    p.table("invoices").examples([{ number: "INV-1", client: "ex" }]);
    expect(p.table("invoices").add({ number: "INV-1", client: "ex" }).number).toBe("INV-1");
    expect(p.table("invoices").all()).toHaveLength(1);
  });
});

describe("two open copies that change one record at the same moment", () => {
  it("both keep what they changed, and both show it", async () => {
    const mini = fakeMini({ "tb:leads:A": { id: "A", company: "Acme", stage: "New", value: 1, createdAt: 1, updatedAt: 1 } });
    const one = await app(mini), two = await app(mini);
    one.leads.update("A", { stage: "Won" });
    two.leads.update("A", { value: 7 });
    two.leads.update("A", { notes: "called" });
    await settle();
    await settle();
    expect(mini.kv.get("tb:leads:A")).toMatchObject({ stage: "Won", value: 7, notes: "called" });
    for (const each of [one, two]) expect(each.leads.get("A")).toMatchObject({ stage: "Won", value: 7, notes: "called" });
  });
  it("a second change made to what this page still showed keeps the other's too, also when the first try failed", async () => {
    const mini = fakeMini({ "tb:leads:A": { id: "A", company: "Acme", stage: "New", value: 1, createdAt: 1, updatedAt: 1 } });
    const one = await app(mini);
    const cap = mini.host.cap;
    let down = true;
    mini.host.cap = (c, op, args) => (down && op === "setMany" ? Promise.reject(new Error("no answer")) : cap(c, op, args));
    one.leads.update("A", { stage: "Won" });
    mini.kv.set("tb:leads:A", { id: "A", company: "Acme", stage: "New", value: 7, createdAt: 1, updatedAt: 5 });
    await one.flush();
    down = false;
    one.leads.update("A", { notes: "called" });
    await one.flush();
    expect(mini.kv.get("tb:leads:A")).toMatchObject({ stage: "Won", value: 7, notes: "called" });
    // Before this page has read what the other one wrote.
    one.leads.update("A", { company: "Acme Ltd" });
    await one.flush();
    expect(mini.kv.get("tb:leads:A")).toMatchObject({ company: "Acme Ltd", stage: "Won", value: 7, notes: "called" });
  });
  it("the page that goes away saves at once, without looking first", async () => {
    const mini = fakeMini({ "tb:leads:A": { id: "A", company: "Acme", createdAt: 1, updatedAt: 1 } });
    const one = await app(mini);
    const ops: string[] = [];
    const cap = mini.host.cap;
    mini.host.cap = (c, op, args) => { ops.push(op); return cap(c, op, args); };
    one.leads.update("A", { value: 7 });
    one.leave();
    expect(ops).toContain("setMany");
    expect(ops).not.toContain("getMany");
  });
});

describe("a table as large as it may be", () => {
  it("is read whole, adds without reading every record, and is refused beyond that", async () => {
    const seed: Record<string, unknown> = { "tb:clients:C": { id: "C", name: "Acorn", createdAt: 1, updatedAt: 1 } };
    const n = RECORD_LIMITS.rows - 1000;
    for (let i = 0; i < n; i++) seed[`tb:projects:r${i}`] = { id: `r${i}`, name: `Part ${i}`, client: "C", serial: `S-${i}`, createdAt: i, updatedAt: i };
    const p = await pageOf(fakeMini(seed)), projects = p.table("projects");
    expect(projects.all()).toHaveLength(n);
    const from = performance.now();
    for (let i = 0; i < 1000; i++) projects.add({ name: `New ${i}`, client: "C", serial: `N-${i}` });
    // Reading the table for each one takes many times this.
    expect(performance.now() - from).toBeLessThan(3000);
    expect(projects.all().slice(-2).map((r) => r.name)).toEqual(["New 998", "New 999"]);
    expect(() => projects.add({ name: "One more", client: "C" })).toThrow(`This app can keep ${RECORD_LIMITS.rows} projects.`);
  }, 30_000);
});

describe("samples another open copy put in", () => {
  it("show here at once, and go here too", async () => {
    const mini = fakeMini();
    const { leads } = await app(mini);
    leads?.examples([{ company: "Example" }]);
    const sample = { id: "s1", company: "Birch", stage: "New", createdAt: 1, updatedAt: 1 };
    mini.kv.set("samples/v1", { v: 1, rows: { leads: [sample] }, changed: [] });
    mini.tell(["samples/v1"]);
    await vi.waitFor(() => expect(leads?.all()).toMatchObject([{ id: "s1", demo: true }]));
    mini.kv.delete("samples/v1");
    mini.tell(["samples/v1"]);
    await vi.waitFor(() => expect(leads?.all()).toEqual([]));
  });
});
