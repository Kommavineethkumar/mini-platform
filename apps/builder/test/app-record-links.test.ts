// @vitest-environment happy-dom
// A field that holds a record of another app (src/core/app/sharedRecordLinks.ts): what it is in the declaration and the manifest, how
// it is chosen, shown and opened in the page, and what the Agent and other apps read and write of it.
import { checkManifest } from "@mini/sdk/vite";
import { Window } from "happy-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { blocksFor } from "../src/core/app/kit";
import { readTables, tablesOf } from "../src/core/app/records";
import { appBootSource } from "../src/core/app/runtime";
import { SHOW_RECORD } from "../src/core/app/sharedRecordLinks";
import { surfacesOf } from "../src/core/app/surfaces";
import { draftOf } from "../src/core/blueprints";
import { type FieldRow, looksForWords, newRow, rowProblem, withKind } from "../src/core/fieldRows";
import { applyFields, readFields } from "../src/core/fieldsEdit";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import { composeApp } from "../src/core/ready/compose";
import { WORK } from "../src/core/ready/work";
import type { Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";

const TABLES = { jobs: { one: "job", title: "what", fields: { what: "text!", customer: "record: client", day: "date" } } };
const page = (tables: unknown = TABLES) => `<!doctype html><html><head><title>Jobs</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script><script>mini.table("jobs");</script></body></html>`;
const draft = (html = page()): Draft => ({ ...draftOf("live"), id: "com.acme.jobs", name: "Jobs", app: { html, header: { name: "Jobs", description: "Jobs", icon: "list", permissions: [] }, turns: [], head: 0 } }) as unknown as Draft;
const CRM = { app: "local.crm", appName: "Clients", set: "customers", title: "Customers", fields: [{ id: "name", name: "Name", kind: "text" }, { id: "city", name: "City", kind: "text" }, { id: "vip", name: "Vip", kind: "flag" }], record: { kind: "customer", one: "customer", name: "name" }, allowed: true };
const CHOSEN = { "records/v1/customer": { apps: [{ app: "local.crm", set: "customers", appName: "Clients" }] } };
const ACME = "local.crm/customers/c1";
const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));

type Row = Record<string, unknown> & { id: string };
interface Mini {
  table(n: string): { all(): Row[]; add(r: object): Row; update(id: string, r: object): Row; onChange(fn: (rows: Row[]) => void): void };
  records(kind: string): { pick(now?: unknown): Promise<unknown>; at(v: unknown): { state: string; name: string; says: string }; show(v: unknown): void; open(v: unknown): Promise<string> };
}
const wins: Window[] = [];
afterEach(async () => { await Promise.all(wins.splice(0).map((w) => w.happyDOM.close())); });

/** The page's boot over a Mini whose other app keeps `rows`. */
async function open(o: { kv?: Record<string, unknown>; sets?: unknown[]; refuse?: boolean; preview?: boolean; html?: string } = {}) {
  const html = o.html ?? page();
  const win = new Window();
  wins.push(win);
  let root: ShadowRoot | undefined;
  const attach = win.Element.prototype.attachShadow;
  (win.Element.prototype as { attachShadow: unknown }).attachShadow = function (this: never, init: never) { const r = (attach as (i: never) => unknown).call(this, init) as ShadowRoot; if ((this as { localName: string }).localName === "mini-linked") root = r; return r; };
  new Function("window", "document", appBootSource(surfacesOf(html), html))(win, win.document);
  const kv = new Map<string, unknown>(Object.entries(o.kv ?? { ...CHOSEN }));
  const rows: { now: unknown[] } = { now: [{ _id: "c1", name: "Acme", city: "Rome", vip: true }, { _id: "c2", name: "Birch", city: "Oslo", vip: false }] };
  const shown: unknown[] = [];
  let push: (ev: unknown) => void = () => {};
  const mb = (win as unknown as { __mb: { kv(h: unknown): void; start(fn: (l: unknown, s: unknown, m: Mini) => void): Promise<void>; flush(): Promise<void> } }).__mb;
  mb.kv({
    ...(o.preview ? { dump: () => ({}) } : {}),
    watch: () => undefined,
    show: async (...args: unknown[]) => { shown.push(args); return { ok: true, status: "opened" }; },
    onSharedEvent: (fn: typeof push) => { push = fn; return () => {}; },
    cap: async (c: string, op: string, args: Record<string, unknown>) => {
      if (c === "storage.kv") {
        if (op === "get") return { value: kv.get(String(args.key)) ?? null };
        if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(String(args.prefix))).map(([key, value]) => ({ key, value })) };
        if (op === "getMany") return { values: Object.fromEntries((args.keys as string[]).map((k) => [k, kv.get(k)])) };
        if (op === "set") kv.set(String(args.key), args.value);
        if (op === "setMany") for (const [k, v] of Object.entries(args.entries as object)) kv.set(k, v);
        return { ok: true };
      }
      if (op === "find") return { sets: o.sets ?? [CRM] };
      if (op === "watch" && o.refuse) throw Object.assign(new Error("The request was denied."), { status: 403, code: "request_denied" });
      if (op === "watch") return { watchId: "w", leaseMs: 60_000, data: { rows: rows.now } };
      return { rows: rows.now };
    },
  });
  let mini!: Mini;
  await mb.start((_l, _s, m) => { mini = m; });
  await settle();
  const dialog = () => root?.querySelector("dialog") as HTMLElement | null;
  return {
    win, mini, kv, shown, dialog, flush: () => mb.flush(),
    /** The other app changed. */
    change: async (now: unknown[]) => { rows.now = now; push({ watchId: "w", changed: true }); await settle(); },
    input: () => dialog()?.querySelector("input") as HTMLInputElement,
    options: () => [...(dialog()?.querySelectorAll("[role=option]") ?? [])].map((n) => n.textContent),
    press: (name: string) => {
      const b = [...(dialog()?.querySelectorAll("button") ?? [])].find((x) => x.textContent === name || x.getAttribute("aria-label") === name);
      if (!b) throw new Error(`no button ${name} in ${dialog()?.textContent}`);
      const e = new win.MouseEvent("click", { bubbles: true, composed: true });
      Object.defineProperty(e, "isTrusted", { value: true });
      b.dispatchEvent(e as unknown as Event);
    },
    type: (words: string) => { const i = dialog()?.querySelector("input") as HTMLInputElement; i.value = words; i.dispatchEvent(new win.Event("input", { bubbles: true }) as unknown as Event); },
    key: (k: string) => dialog()?.querySelector("input")?.dispatchEvent(new win.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }) as unknown as Event),
  };
}

describe("the field", () => {
  it("names the kind it looks for, whatever word the app has for it", () => {
    expect(tablesOf(page())[0]?.fields.find((f) => f.name === "customer")).toMatchObject({ type: "record", kind: "customer" });
    expect(tablesOf(page({ jobs: { title: "what", fields: { what: "text!", customer: "record!: Customers" } } }))[0]?.fields[1]).toMatchObject({ required: true, kind: "customer" });
    expect(readTables(page({ jobs: { title: "what", fields: { what: "text!", customer: "record" } } })).problems.join()).toContain('"record: customer"');
  });

  it("asks Mini for that kind alone, and keeps the choice of apps", () => {
    const manifest = draftToManifest(draft()) as { capabilities: Array<{ id: string; kinds?: string[] }>; intents?: unknown };
    expect(checkManifest(manifest as never)).toEqual([]);
    expect(manifest.capabilities.find((c) => c.id === "shared.data")?.kinds).toEqual(["customer"]);
    expect(manifest.capabilities.map((c) => c.id)).toContain("storage.kv");
    // Other apps open its own records the same way.
    expect(manifest.intents).toEqual([{ intent: SHOW_RECORD, title: "Open in Jobs", view: "main" }]);
    expect(checkManifest(draftToManifest(draft(page({ jobs: { title: "what", fields: { what: "text!" } } }))) as never)).toEqual([]);
  });
});

describe("in the page", () => {
  it("is the record where one has that name, and only the name where none or two do", async () => {
    const p = await open();
    const jobs = p.mini.table("jobs");
    expect(jobs.add({ what: "Mow", customer: " acme " }).customer).toEqual({ ref: ACME, name: "Acme" });
    expect(jobs.add({ what: "Prune", customer: "Nobody" }).customer).toEqual({ ref: "", name: "Nobody" });
    expect(jobs.add({ what: "Dig" }).customer).toBeNull();
    await p.change([{ _id: "c1", name: "Twin" }, { _id: "c2", name: "Twin" }]);
    expect(jobs.add({ what: "Rake", customer: "Twin" }).customer).toEqual({ ref: "", name: "Twin" });
  });

  it("shows the name the other app has now, and does not write by looking", async () => {
    const p = await open({ kv: { ...CHOSEN, "tb:jobs:j1": { id: "j1", createdAt: 1, updatedAt: 1, what: "Mow", customer: { ref: ACME, name: "Acme" } } } });
    const jobs = p.mini.table("jobs"), seen: unknown[] = [];
    jobs.onChange((rows) => seen.push(rows[0]?.customer));
    await p.change([{ _id: "c1", name: "Acme Garden Care", city: "Rome" }]);
    expect(seen.at(-1)).toEqual({ ref: ACME, name: "Acme Garden Care" });
    await p.flush();
    expect(p.kv.get("tb:jobs:j1")).toMatchObject({ customer: { name: "Acme" }, updatedAt: 1 });
    // Gone there: the name it had stays.
    await p.change([]);
    expect(p.mini.records("customer").at({ ref: ACME, name: "Acme" })).toMatchObject({ state: "gone", says: "It is not in Clients here. It was removed, or a teammate keeps it and has not shared it." });
  });

  it("finds one by any of its words, with the keyboard, and gives what was picked", async () => {
    const p = await open();
    const picked = p.mini.records("customer").pick(null);
    expect(p.dialog()?.querySelector("h2")?.textContent).toBe("Choose a customer");
    expect(p.options()).toEqual(["AcmeRome · Vip: Yes", "BirchOslo · Vip: No"]);
    p.type("oslo");
    expect(p.options()).toEqual(["BirchOslo · Vip: No", "Use “oslo”Only the name, with no details"]);
    p.key("Enter");
    expect(await picked).toEqual({ ref: "local.crm/customers/c2", name: "Birch" });
    expect(p.win.document.querySelector("mini-linked")).toBeNull();

    const named = p.mini.records("customer").pick({ ref: ACME, name: "Acme" });
    p.type("New one");
    p.key("Enter");
    expect(await named).toEqual({ ref: "", name: "New one" });
    const off = p.mini.records("customer").pick({ ref: ACME, name: "Acme" });
    p.press("Take it off");
    expect(await off).toBeNull();
    const left = p.mini.records("customer").pick(null);
    p.press("Close");
    expect(await left).toBeUndefined();
  });

  it("says what to do before an app is chosen, and when none keeps any", async () => {
    const p = await open({ kv: {} });
    void p.mini.records("customer").pick(null);
    await settle();
    expect(p.dialog()?.textContent).toContain("Choose which app your customers come from.");
    expect([...p.dialog()!.querySelectorAll("footer button")].map((b) => b.textContent)).toEqual(["Look in Clients"]);
    const none = await open({ kv: {}, sets: [] });
    void none.mini.records("customer").pick(null);
    await settle();
    expect(none.dialog()?.textContent).toContain("None of your apps keeps customers yet.");
    none.type("Acme");
    expect(none.options()).toEqual(["Use “Acme”Only the name, with no details"]);
  });

  it("shows its details as they are there, and opens it in its app after a press", async () => {
    const p = await open();
    const records = p.mini.records("customer");
    records.show({ ref: ACME, name: "Acme" });
    await settle();
    expect(p.dialog()?.querySelector("dl")?.textContent).toBe("CityRomeVipYes");
    await p.change([{ _id: "c1", name: "Acme", city: "Paris", vip: true }]);
    expect(p.dialog()?.querySelector("dl")?.textContent).toContain("Paris");
    // Without a press an app opens nothing.
    expect(await records.open({ ref: ACME, name: "Acme" })).toBe("Something is opened only when you press a button for it.");
    expect(p.shown).toEqual([]);
    p.press("Open in Clients");
    await settle();
    expect(p.shown).toEqual([[SHOW_RECORD, { set: "customers", id: "c1" }, "local.crm"]]);
    expect(p.win.document.querySelector("mini-linked")).toBeNull();
  });

  it("is the one that stays where the other app joined it into another, by its name and its details", async () => {
    const p = await open();
    const records = p.mini.records("customer");
    expect(records.at({ ref: ACME, name: "Acme" }).name).toBe("Acme");
    await settle();
    await p.change([{ _id: "c2", _was: ["c0", "c1"], name: "Acme and Birch", city: "Oslo", vip: false }]);
    expect(records.at({ ref: ACME, name: "Acme" })).toMatchObject({ state: "here", name: "Acme and Birch" });
    records.show({ ref: ACME, name: "Acme" });
    await settle();
    expect(p.dialog()?.querySelector("dl")?.textContent).toContain("Oslo");
    // Taken back: each is its own again.
    await p.change([{ _id: "c2", name: "Birch" }, { _id: "c1", name: "Acme" }]);
    expect(records.at({ ref: ACME, name: "Acme" }).name).toBe("Acme");
  });

  it("says in plain words that the person said no, and how to say yes after all", async () => {
    const p = await open({ refuse: true });
    void p.mini.records("customer").pick(null);
    await settle();
    expect(p.dialog()?.textContent).toContain("Mini asks you before this app looks in Clients.");
    expect([...p.dialog()!.querySelectorAll("footer button")].map((b) => b.textContent)).toEqual(["Allow…"]);
    p.press("Close");
    p.mini.records("customer").show({ ref: ACME, name: "Acme" });
    await settle();
    expect(p.dialog()?.textContent).toContain("Mini asks you before this app looks in Clients.");
  });

  it("still reads with the other app gone, and offers no way in that does not work", async () => {
    const p = await open({ sets: [] });
    p.mini.records("customer").show({ ref: ACME, name: "Acme" });
    await settle();
    expect(p.dialog()?.querySelector("h2")?.textContent).toBe("Acme");
    expect(p.dialog()?.textContent).toContain("Clients is not here any more");
    expect(p.dialog()?.textContent).not.toContain("Open in");
  });

  it("never links a made-up record of the preview by its name, and opens nothing there", async () => {
    const p = await open({ preview: true });
    expect(p.mini.table("jobs").add({ what: "Mow", customer: "Sample customer one" }).customer).toEqual({ ref: "", name: "Sample customer one" });
    expect(await p.mini.records("customer").open({ ref: "sample.app/customer/one", name: "x" })).toContain("Nothing opens in this preview");
  });
});

describe("what the Agent and other apps get", () => {
  const worker = (kv: Map<string, unknown>, read: () => unknown = () => ({ rows: [{ _id: "c1", name: "Acme" }, { _id: "c3", name: "Twin" }, { _id: "c4", name: "Twin" }], record: { name: "name" } })) => {
    const text = unzipStored(installPackage(draft()))["worker.js"] ?? "";
    const table = new Function(`return ${text.replace(/^\/\/.*\nexport default /, "").replace(/;\s*$/, "")}`)() as Record<string, (i: unknown, c: unknown) => Promise<any>>;
    const cap = async (c: string, op: string, args: Record<string, any>) => {
      if (c === "shared.data") return read();
      if (op === "get") return { value: kv.get(args.key) };
      if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(args.prefix)).map(([key, value]) => ({ key, value })) };
      if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(args.prefix)) };
      if (op === "getMany") return { values: Object.fromEntries(args.keys.filter((k: string) => kv.has(k)).map((k: string) => [k, kv.get(k)])) };
      if (op === "set") kv.set(args.key, args.value);
      if (op === "setMany") for (const [k, v] of Object.entries(args.entries)) kv.set(k, v);
      return { ok: true };
    };
    return (name: string, input: unknown) => (table[`com.acme.jobs.${name}.v1`] as (i: unknown, c: unknown) => Promise<any>)(input, { cap });
  };

  it("takes a name and links it, gives the name with its ref, and asks which of two", async () => {
    const kv = new Map<string, unknown>(Object.entries(CHOSEN));
    const run = worker(kv);
    const { item } = await run("jobs.add", { what: "Mow", customer: "acme" });
    expect(item).toMatchObject({ customer: "Acme", customerRef: ACME });
    expect([...kv].filter(([k]) => k.startsWith("tb:")).at(-1)?.[1]).toMatchObject({ customer: { ref: ACME, name: "Acme" } });
    await expect(run("jobs.add", { what: "Dig", customer: "Twin" })).rejects.toThrow('There are 2 called "Twin". Give the ref of the right one: local.crm/customers/c3 or local.crm/customers/c4.');
    expect((await run("jobs.add", { what: "Rake", customer: "Someone new" })).item).toMatchObject({ customer: "Someone new" });
  });

  it("takes the ref of a record that was joined into another, and links the one that stays", async () => {
    const run = worker(new Map(Object.entries(CHOSEN)), () => ({ rows: [{ _id: "c2", _was: ["c1"], name: "Acme and Birch" }], record: { name: "name" } }));
    expect((await run("jobs.add", { what: "Mow", customer: { ref: ACME } })).item).toMatchObject({ customer: "Acme and Birch", customerRef: "local.crm/customers/c2" });
  });

  it("keeps the name when the other app may not be read", async () => {
    const run = worker(new Map(Object.entries(CHOSEN)), () => { throw new Error("Not allowed."); });
    expect((await run("jobs.add", { what: "Mow", customer: "Acme" })).item).toMatchObject({ customer: "Acme" });
  });
});

describe("in a form", () => {
  const form = (mini: unknown, values: object = {}) => {
    document.body.innerHTML = `<script type="application/json" data-mini-tables>${JSON.stringify(TABLES)}</script><form><div id="host"></div></form>`;
    const { fields, tableFields } = new Function("mini", `${blocksFor("fields();tableFields();")}\nreturn { fields, tableFields };`)(mini) as { fields(el: Element, t: string, v: object): { read(): Record<string, unknown>; dirty(): boolean }; tableFields(n: string, say: object): { lines(r: object, own: string[]): [string, unknown][] } };
    return { form: fields(document.querySelector("#host") as Element, "jobs", values), of: tableFields("jobs", { date: String }) };
  };

  it("is a button that opens the lookup, and keeps what was picked", async () => {
    const pick = vi.fn(async () => ({ ref: ACME, name: "Acme" }) as unknown), show = vi.fn();
    const f = form({ table: () => ({ all: () => [] }), records: () => ({ pick, show }) });
    const b = document.querySelector("button.mk-far") as HTMLButtonElement;
    expect([b.textContent, b.getAttribute("aria-label")]).toEqual(["Choose", "Customer: none chosen"]);
    b.click();
    await settle(5);
    expect(b.textContent).toBe("Acme");
    expect([f.form.dirty(), f.form.read().customer]).toEqual([true, { ref: ACME, name: "Acme" }]);
    pick.mockResolvedValueOnce(undefined);
    b.click();
    await settle(5);
    expect(f.form.read().customer).toEqual({ ref: ACME, name: "Acme" });
    const [, link] = f.of.lines({ what: "Mow", customer: { ref: ACME, name: "Acme" } }, ["customer"])[0] as [string, HTMLElement];
    link.click();
    expect(show).toHaveBeenCalledWith({ ref: ACME, name: "Acme" });
  });

  it("is a name to type where Mini cannot look, and an untouched one stays linked", () => {
    const had = { ref: ACME, name: "Acme" };
    const f = form({ table: () => ({ all: () => [] }) }, { customer: had });
    expect((document.querySelector("[name=customer]") as HTMLInputElement).value).toBe("Acme");
    expect(f.form.read().customer).toBe(had);
  });
});

describe("in the Fields panel", () => {
  const html = composeApp(WORK[0] as (typeof WORK)[number]).html;
  it("finds what the field is called until another word is given, and is kept as it was made", () => {
    const row = withKind(newRow("Supplier"), "record");
    expect(looksForWords(row)).toBe("Finds suppliers in your other apps.");
    expect(looksForWords({ ...row, kind: "vendors" })).toBe("Finds suppliers in your other apps.");
    expect(rowProblem({ ...row, label: "名前" }, [])).toBe("Say what it finds in your other apps, like customer.");
    const was = readFields(html)!.tables;
    const got = applyFields(html, was.map((t, i) => (i === 0 ? { ...t, rows: [...t.rows, row] } : t)));
    if (!("html" in got)) throw new Error(got.problem);
    expect(tablesOf(got.html)[0]?.fields.at(-1)).toMatchObject({ name: "supplier", type: "record", kind: "supplier" });
    const again = readFields(got.html)!.tables[0]?.rows.at(-1) as FieldRow;
    expect([again.kindWords, again.kinds]).toEqual(["From another app", []]);
    expect(applyFields(got.html, readFields(got.html)!.tables)).toEqual({ html: got.html });
  });
});
