// @vitest-environment node
// A field that got another name or another kind (docs/design/builder-updates.md, "When a field changes"): two versions of one app over
// the same storage, as when a teammate has not taken the update yet or the maker puts the earlier version back.
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { commit } from "../src/core/app/history";
import { keepAsk, lossesBetween } from "../src/core/app/keeps";
import { carryMoved, movedTo } from "../src/core/app/moved";
import { type AppRecord, RECORD_LIMITS, recordManifestActions, recordTools, readTables, sharedManifestActions, tablesOf } from "../src/core/app/records";
import { appBootSource } from "../src/core/app/runtime";
import { readOfferedSharedData, sharedDataWorkerSource } from "../src/core/app/sharedData";
import { surfacesOf } from "../src/core/app/surfaces";
import { alongside, declaredKinds, settled } from "../../../ui/shell/src/state/appRecordsModel";
import { asksOf } from "../../../sdk/js/src/teamJoin";
import type { TableWords } from "../../../sdk/js/src/teamBar";
import { readsOf } from "../../../sdk/js/src/teamRecordsPage";

const page = (fields: Record<string, string>, more: object = {}) =>
  `<!doctype html><html><head><title>Leads</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify({ leads: { one: "lead", title: "company", ...more, fields } })}</script><script>const leads = mini.table("leads"); leads.all();</script></body></html>`;
const V1 = page({ company: "text!", phone: "text", notes: "long" });
const V2 = page({ company: "text!", mobile: "text", notes: "long" }, { moved: { mobile: "phone" } });

type Rec = Record<string, unknown> & { id: string };
interface Table { all(): Rec[]; get(id: string): Rec; add(r: object): Rec; update(id: string, patch: object, opened?: object): Rec; remove(id: string): Rec | null; restore(r: object): Rec }
/** One storage that every version works over, as a teammate's device or the maker's own does. */
function kept() {
  const kv = new Map<string, unknown>();
  const copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  return {
    kv,
    of: (id: string) => kv.get(`tb:leads:${id}`) as Record<string, unknown>,
    host: { watch: () => undefined, cap: async (_c: string, op: string, args: Record<string, unknown> = {}) => {
      const starts = [...kv.keys()].filter((k) => k.startsWith(String(args.prefix ?? ""))).sort();
      if (op === "getPrefix") return { entries: starts.map((key) => ({ key, value: copy(kv.get(key)) })) };
      if (op === "list") return { keys: starts };
      if (op === "get") return { value: copy(kv.get(String(args.key))) };
      if (op === "getMany") return { values: Object.fromEntries((args.keys as string[]).filter((k) => kv.has(k)).map((k) => [k, copy(kv.get(k))])) };
      if (op === "set") kv.set(String(args.key), copy(args.value));
      if (op === "setMany") for (const [k, v] of Object.entries(args.entries as object)) kv.set(k, copy(v));
      if (op === "delete") kv.delete(String(args.key));
      return { ok: true };
    } },
  };
}
/** Opens a version, does something in it and closes it again. */
async function run<T>(mini: ReturnType<typeof kept>, html: string, act: (leads: Table) => T): Promise<T> {
  const win = new Window();
  Object.defineProperty(win, "parent", { value: { postMessage: () => undefined } });
  new Function("window", "document", appBootSource(surfacesOf(html)))(win, win.document);
  const mb = (win as unknown as { __mb: { kv(h: unknown): void; start(fn: (l: unknown, s: unknown, m: { table(n: string): Table }) => void): Promise<void>; flush(): Promise<void> } }).__mb;
  mb.kv(mini.host);
  let out: T | undefined;
  await mb.start((_l, _s, m) => { out = act(m.table("leads")); });
  await mb.flush();
  return out as T;
}
const only = (leads: Table) => leads.all()[0] as Rec;

describe("a field with another name", () => {
  it("shows what was put in, there and back", async () => {
    const mini = kept();
    const { id } = await run(mini, V1, (l) => l.add({ company: "Acme", phone: "555 100", notes: "Call" }));
    expect(await run(mini, V2, only)).toMatchObject({ company: "Acme", mobile: "555 100", notes: "Call" });
    // The app sees its own fields, and nothing of how they are kept.
    expect(Object.keys(await run(mini, V2, only)).sort()).toEqual(["company", "createdAt", "id", "mobile", "notes", "updatedAt"]);
    await run(mini, V2, (l) => { l.update(id, { mobile: "555 200" }); l.add({ company: "Birch", mobile: "555 300" }); });
    // The maker puts the earlier version back: nothing that people added since is gone.
    expect((await run(mini, V1, (l) => l.all())).map((r) => [r.company, r.phone])).toEqual([["Acme", "555 200"], ["Birch", "555 300"]]);
  });

  it("goes back to what a teammate wrote before, in both versions", async () => {
    // Mini's history (sdk/js/src/teamPast.ts `putValue`) puts a field back with what else the record holds of it.
    const mini = kept(), mobile = tablesOf(V2)[0]?.fields[1];
    if (!mobile) throw new Error("no field");
    const { id } = await run(mini, V1, (l) => l.add({ company: "Acme", phone: "1" }));
    const was = structuredClone(mini.of(id));
    await run(mini, V2, (l) => l.update(id, { mobile: "2", notes: "Seen" }));
    const now = structuredClone(mini.of(id));
    for (const k of ["mobile", ...recordTools(RECORD_LIMITS).beside(mobile)]) { if (k in was) now[k] = was[k]; else delete now[k]; }
    mini.kv.set(`tb:leads:${id}`, now);
    expect(await run(mini, V2, only)).toMatchObject({ mobile: "1", notes: "Seen" });
    expect((await run(mini, V1, only)).phone).toBe("1");
  });

  it("takes a change that someone with the earlier version makes, and one from the later version", async () => {
    const mini = kept();
    const { id } = await run(mini, V1, (l) => l.add({ company: "Acme", phone: "1" }));
    await run(mini, V2, (l) => l.update(id, { notes: "Seen" }));
    await run(mini, V1, (l) => l.update(id, { phone: "2" }));
    expect((await run(mini, V2, only)).mobile).toBe("2");
    await run(mini, V2, (l) => l.update(id, { mobile: "3" }));
    await run(mini, V1, (l) => l.update(id, { notes: "Later" }));
    expect((await run(mini, V2, only)).mobile).toBe("3");
    await run(mini, V1, (l) => l.update(id, { phone: "" }));
    expect((await run(mini, V2, only)).mobile).toBe("");
    await run(mini, V2, (l) => l.update(id, { mobile: "4" }));
    expect((await run(mini, V1, only)).phone).toBe("4");
  });

  it("keeps what was put in when a form is saved with the field left alone, and through Undo of a removal", async () => {
    const mini = kept();
    const { id } = await run(mini, V1, (l) => l.add({ company: "Acme", phone: "  +44 20 " }));
    await run(mini, V2, (l) => { const opened = l.get(id); l.update(id, { ...opened, notes: "x" }, opened); });
    await run(mini, V2, (l) => l.restore(l.remove(id) as Rec));
    expect(await run(mini, V1, only)).toMatchObject({ phone: "+44 20", notes: "x" });
  });

  it("follows a field through several names, also for a record nobody opened since the first", async () => {
    const V3 = page({ company: "text!", cell: "text", notes: "long" }, { moved: { cell: ["mobile: text", "phone: text"] } });
    const mini = kept();
    const { id } = await run(mini, V1, (l) => l.add({ company: "Acme", phone: "1" }));
    expect((await run(mini, V3, only)).cell).toBe("1");
    await run(mini, V3, (l) => l.update(id, { cell: "2" }));
    expect((await run(mini, V2, only)).mobile).toBe("2");
    expect((await run(mini, V1, only)).phone).toBe("2");
    await run(mini, V1, (l) => l.update(id, { phone: "3" }));
    expect((await run(mini, V3, only)).cell).toBe("3");
    await run(mini, V2, (l) => l.update(id, { mobile: "4" }));
    expect((await run(mini, V3, only)).cell).toBe("4");
  });

  it("does not put an old value over one that was put in while both were fields of their own", async () => {
    const mini = kept();
    const between = page({ company: "text!", mobile: "text", notes: "long" });
    const a = await run(mini, V1, (l) => l.add({ company: "Acme", phone: "1" }));
    const b = await run(mini, V1, (l) => l.add({ company: "Birch", phone: "2" }));
    await run(mini, between, (l) => { l.update(a.id, { mobile: "9" }); l.update(b.id, { notes: "x" }); });
    const now = await run(mini, V2, (l) => l.all());
    expect(now.map((r) => r.mobile)).toEqual(["9", "2"]);
  });

  it("can have another kind as well; an old name that cannot say it keeps what it said", async () => {
    const V2n = page({ company: "text!", budget: "number", notes: "long" }, { moved: { budget: "phone: text" } });
    const mini = kept();
    const a = await run(mini, V1, (l) => l.add({ company: "Acme", phone: "$1,200" }));
    const b = await run(mini, V1, (l) => l.add({ company: "Birch", phone: "ask Ann" }));
    expect((await run(mini, V2n, (l) => l.all())).map((r) => r.budget)).toEqual([1200, null]);
    await run(mini, V2n, (l) => l.update(b.id, { notes: "x" }));
    expect((await run(mini, V1, (l) => l.all())).map((r) => r.phone)).toEqual(["$1,200", "ask Ann"]);
    await run(mini, V2n, (l) => l.update(a.id, { budget: 1300.5 }));
    expect((await run(mini, V1, only)).phone).toBe("1300.5");

    // From a number to words, and a word that is no number.
    const W1 = page({ company: "text!", age: "number" }), W2 = page({ company: "text!", years: "text" }, { moved: { years: "age: number" } });
    const other = kept();
    const c = await run(other, W1, (l) => l.add({ company: "Acme", age: 4 }));
    await run(other, W2, (l) => l.update(c.id, { years: "about five" }));
    expect((await run(other, W1, only)).age).toBe(4);
    await run(other, W1, (l) => l.update(c.id, { company: "Acme Ltd" }));
    expect((await run(other, W2, only)).years).toBe("about five");
    await run(other, W1, (l) => l.update(c.id, { age: 6 }));
    expect((await run(other, W2, only)).years).toBe("6");
  });
});

describe("a field of another kind", () => {
  const N = page({ company: "text!", phone: "number", notes: "long" });
  it("reads what fits, and gives every word back in the earlier version", async () => {
    const mini = kept();
    const said = ["12", "$1,200", "ask Ann", "", "0044"];
    for (const [i, phone] of said.entries()) await run(mini, V1, (l) => l.add({ company: `c${i}`, phone }));
    expect((await run(mini, N, (l) => l.all())).map((r) => r.phone)).toEqual([12, 1200, null, null, null]);
    // Everything is saved again by the version of the other kind.
    await run(mini, N, (l) => { for (const r of l.all()) l.update(r.id, { notes: "x" }); });
    expect((await run(mini, V1, (l) => l.all())).map((r) => r.phone)).toEqual(said);
    const [first, , third] = await run(mini, N, (l) => { const all = l.all(); l.update(all[0]?.id ?? "", { phone: 13 }); l.update(all[2]?.id ?? "", { phone: 7 }); return l.all(); });
    expect([first?.phone, third?.phone]).toEqual([13, 7]);
    expect((await run(mini, V1, (l) => l.all())).map((r) => r.phone)).toEqual(["13", "$1,200", "7", "", "0044"]);
    // And what is put in after going back is what counts from then on.
    await run(mini, V1, (l) => l.update(first?.id ?? "", { phone: "ask Bo" }));
    expect((await run(mini, N, only)).phone).toBe(null);
    expect((await run(mini, V1, only)).phone).toBe("ask Bo");
  });

  const tools = recordTools(RECORD_LIMITS);
  const read = (type: string, v: unknown) => tools.read(tablesOf(page({ company: "text!", x: type }))[0] as never, { id: "a", company: "Acme", x: v })?.x;
  it("never guesses", () => {
    expect([read("number", "1,20,000"), read("number", "-3.5"), read("number", "+44 20"), read("number", "12 kg"), read("number", "1,5"), read("number", true)]).toEqual([120000, -3.5, null, null, null, null]);
    expect([read("text", 12), read("text", true), read("text", ["a", "b"]), read("long", null)]).toEqual(["12", "Yes", "a, b", ""]);
    expect([read("date", "2026-03-31T09:00"), read("date", "2026-03-31"), read("date", "31 March"), read("date", 20260331)]).toEqual(["2026-03-31", "2026-03-31", null, null]);
    expect([read("datetime", "2026-03-31"), read("datetime", "noon")]).toEqual(["2026-03-31T00:00", null]);
    expect([read("yesno", "yes"), read("yesno", "No"), read("yesno", "maybe"), read("yesno", 1), read("yesno", 5)]).toEqual([true, false, false, true, false]);
    expect([read("list", "red, blue"), read("list", 3), read("list", "")]).toEqual([["red", "blue"], ["3"], []]);
    expect([read("choice: New | Won", "Paid"), read("choice: New | Won", 3)]).toEqual(["Paid", "3"]);
    expect([read("text", { id: "abcdefgh1", name: "a.png" }), read("file", "a.png")]).toEqual(["", null]);
  });

  it("leaves a record of the same kinds exactly as it is", () => {
    const t = tablesOf(page({ company: "text!", n: "number", d: "date", at: "datetime", ok: "yesno", s: "choice: A | B", tags: "list", who: "email", f: "file" }))[0] as never;
    const r = { id: "a", createdAt: 1, updatedAt: 2, company: "Acme", n: 0, d: "2026-03-31", at: "2026-03-31T09:30", ok: false, s: "Old word", tags: [], who: "a@b", f: { id: "abcdefgh1", name: "a", type: "", size: 1 }, extra: 5 };
    expect(tools.read(t, r)).toEqual(r);
  });
});

describe("the declaration", () => {
  it("reads the old names, and says what is wrong with them", () => {
    expect(readTables(V2).tables[0]?.fields[1]).toEqual({ name: "mobile", type: "text", required: false, moved: [{ name: "phone", type: "text", required: false }] });
    const wrong = (fields: Record<string, string>, moved: unknown) => readTables(page(fields, { moved })).problems.join(" ");
    expect(wrong({ company: "text!", mobile: "text", phone: "text" }, { mobile: "phone" })).toContain('take "phone" out of "fields"');
    expect(wrong({ company: "text!" }, { mobile: "phone" })).toContain('"mobile", which is not one of its fields');
    expect(wrong({ company: "text!", a: "text", b: "text" }, { a: "phone", b: "phone" })).toContain("twice");
    expect(wrong({ company: "text!", a: "text" }, { a: "phone: money" })).toContain("Use one of text");
    expect(wrong({ company: "text!", a: "text" }, { a: "photo: file" })).toContain("cannot move");
    // The app still works without it.
    expect(readTables(page({ company: "text!", a: "text" }, { moved: { a: 5 } })).tables[0]?.fields).toHaveLength(2);
  });

  it("is carried on by a next version that leaves it out, under the names the field has then", async () => {
    const bare = V2.replace(/"moved":\{[^}]*\},/, "");
    expect(tablesOf(bare)[0]?.fields[1]?.moved).toBeUndefined();
    expect(tablesOf(carryMoved(V2, bare))[0]?.fields[1]?.moved?.map((o) => o.name)).toEqual(["phone"]);
    const cell = page({ company: "text!", cell: "text", notes: "long" }, { moved: { cell: "mobile: text" } });
    expect(tablesOf(carryMoved(V2, cell))[0]?.fields[1]?.moved?.map((o) => o.name)).toEqual(["mobile", "phone"]);
    // An earlier version that is put back has the old name as a field of its own.
    expect(carryMoved(V2, V1)).toBe(V1);
    const header = { name: "Leads", description: "", icon: "list", permissions: [] } as never;
    const app = await commit(await commit(undefined, { html: V2, header, ask: "a", status: "done" }), { html: bare, ask: "b", status: "done" });
    expect(tablesOf(app.html)[0]?.fields[1]?.moved?.[0]?.name).toBe("phone");
    expect(app.snapshots[app.turns[app.head]?.sha ?? ""]).toBe(app.html);
  });
});

describe("what people would stop seeing", () => {
  it("is nothing for a field that moved, and offers the new field for one that did not", () => {
    expect(lossesBetween(V1, V2)).toEqual([]);
    expect(lossesBetween(V2, V1)).toEqual([]);
    const lost = page({ company: "text!", email: "email", mobilePhone: "text", notes: "long" });
    const [loss, ...rest] = lossesBetween(V1, lost);
    expect(rest).toEqual([]);
    expect(loss?.what).toBe("The phone of each lead");
    expect(loss?.move?.to.map((f) => f.label)).toEqual(["mobile phone", "email"]);
    expect(keepAsk([loss as never])).toContain('Keep the field "phone"');
    const done = movedTo(lost, "leads", loss?.move?.from as never, "mobilePhone");
    expect(readTables(done).problems).toEqual([]);
    expect(lossesBetween(V1, done)).toEqual([]);
  });

  it("says what may not fit another kind, and nothing where all of it does", () => {
    const what = (from: string, to: string) => lossesBetween(page({ company: "text!", x: from }), page({ company: "text!", x: to })).map((l) => l.what);
    expect(what("text", "number")).toEqual(["The x of each lead where it is not a number"]);
    expect(what("text", "date")).toEqual(["The x of each lead where it is not a date"]);
    expect(what("number", "text")).toEqual([]);
    expect(what("date", "datetime")).toEqual([]);
    expect(what("text", "list")).toEqual([]);
    expect(what("number", "date")).toEqual(["The x of each lead: it was a number and is now a date"]);
  });
});

describe("other places that read records", () => {
  it("gives another app the field under its new name", async () => {
    const html = V2.replace("</main>", `</main><script type="application/json" data-mini-shared>${JSON.stringify([{ id: "leads", title: "Leads", description: "Who to call", from: "leads", fields: [{ id: "company", name: "Company", kind: "text" }, { id: "mobile", name: "Mobile", kind: "text" }] }])}</script>`);
    const src = sharedDataWorkerSource(tablesOf(html), html) ?? "null";
    const host = new Function(`return ${src}`)() as Record<string, (i: unknown, c: unknown) => Promise<{ rows: unknown[] }>> | null;
    const mini = kept();
    await run(mini, V1, (l) => l.add({ company: "Acme", phone: "1" }));
    const got = await host?.["shared.data.host.v1"]?.({ set: "leads" }, { cap: mini.host.cap });
    expect(got?.rows).toMatchObject([{ company: "Acme", mobile: "1" }]);
  });
});

describe("what another app is offered by itself", () => {
  const two = (leads: Record<string, string>, more: object) => page(leads, more).replace('data-mini-tables>{', `data-mini-tables>{"visits":${JSON.stringify({ one: "visit", title: "day", fields: { day: "date!", lead: "link: leads" } })},`);
  it("gives the name of a linked record that is kept under its earlier name", async () => {
    const html = two({ name: "text!" }, { title: "name", moved: { name: "company" } });
    const mini = kept();
    mini.kv.set("tb:leads:l1", { id: "l1", createdAt: 1, updatedAt: 1, company: "Acme" });
    mini.kv.set("tb:visits:v1", { id: "v1", createdAt: 1, updatedAt: 1, day: "2026-12-01", lead: "l1" });
    const { sets } = readOfferedSharedData(html, tablesOf(html));
    const visits = sets.find((s) => s.from.kind === "table" && s.from.table === "visits");
    const host = new Function(`return ${sharedDataWorkerSource(tablesOf(html), html) ?? "null"}`)() as Record<string, (i: unknown, c: unknown) => Promise<{ rows: unknown[] }>>;
    const got = await host["shared.data.host.v1"]?.({ set: visits?.id }, { cap: mini.host.cap });
    expect(got?.rows).toMatchObject([{ lead: "Acme" }]);
  });
  it("leaves out a field that held something personal under its earlier name", () => {
    const offered = (html: string) => readOfferedSharedData(html, tablesOf(html)).sets.flatMap((s) => s.fields.map((f) => f.source ?? f.id));
    expect(offered(page({ company: "text!", reach: "text" }))).toContain("reach");
    expect(offered(page({ company: "text!", reach: "text" }, { moved: { reach: "phone" } }))).not.toContain("reach");
  });
});

describe("a list of Mini's own over several apps", () => {
  it("reads and changes a moved field as the app does", () => {
    const [t1] = tablesOf(V1), [t2] = tablesOf(V2), tools = recordTools(RECORD_LIMITS);
    const d = declaredKinds("local.leads", "Leads", [...recordManifestActions("leads", "Leads", [t2 as never]), ...sharedManifestActions("leads", "Leads", [t2 as never], "k3y1")])[0];
    if (!d) throw new Error("The app says nothing of its records");
    expect(d.moved).toEqual({ mobile: ["phone"] });
    const start = { id: "a", createdAt: 1, updatedAt: 1, company: "Acme", phone: "a number that is longer than what is kept as it is", notes: "" };
    const list = (value: object) => settled({ id: "a", value, seq: 1, by: "u", at: 1 }, d).value as Record<string, unknown>;
    const made = (t: typeof t1, r: object, patch: object) => { const from = tools.read(t as never, r) as AppRecord; return { ...from, ...tools.make([t as never], t as never, patch, from, () => []) }; };
    const byList = { ...list(start), mobile: "2", ...alongside({ mobile: "2" }, d.moved) };
    for (const r of [start, byList, made(t2, start, { mobile: "3" }), made(t1, byList, { phone: "4" }), made(t2, byList, { mobile: "" }), made(t2, start, { notes: "x" })]) {
      expect(list(r).mobile).toBe(tools.read(t2 as never, r)?.mobile);
    }
    expect(tools.read(t2 as never, byList)?.mobile).toBe("2");
    expect(tools.read(t1 as never, byList)?.phone).toBe("2");
  });
});

describe("two people at once", () => {
  it("lets what each wrote stand, whichever version they have", () => {
    const tools = recordTools(RECORD_LIMITS);
    const [t1] = tablesOf(V1), [t2] = tablesOf(V2);
    const start = { id: "a", createdAt: 1, updatedAt: 1, company: "Acme", phone: "1", notes: "" };
    /** What a shared list does with two changes: field by field, the later one of the same field stands (sdk/js/src/teamRecords.ts). */
    const over = (now: Record<string, unknown>, from: Record<string, unknown>, to: Record<string, unknown>) => {
      const next = { ...now };
      for (const f of new Set([...Object.keys(from), ...Object.keys(to)])) if (JSON.stringify(from[f]) !== JSON.stringify(to[f])) next[f] = to[f];
      return next;
    };
    const change = (t: typeof t1, patch: object) => { const from = tools.read(t as never, start) as AppRecord; return { from, to: { ...from, ...tools.make([t as never], t as never, patch, from, () => []) } }; };
    const notes = change(t2, { notes: "From the new one" }), phone = change(t1, { phone: "2" }), mobile = change(t2, { mobile: "3" });
    expect(tools.read(t2 as never, over(over(start, notes.from, notes.to), phone.from, phone.to))).toMatchObject({ mobile: "2", notes: "From the new one" });
    expect(tools.read(t2 as never, over(over(start, phone.from, phone.to), notes.from, notes.to))).toMatchObject({ mobile: "2", notes: "From the new one" });
    // The same field in both versions: the later one, for everyone.
    for (const [a, b, last] of [[phone, mobile, "3"], [mobile, phone, "2"]] as const) {
      const now = over(over(start, a.from, a.to), b.from, b.to);
      expect(tools.read(t2 as never, now)?.mobile).toBe(last);
      expect(tools.read(t1 as never, now)?.phone).toBe(last);
    }
  });
});

describe("a field of words that now holds a record of another app", () => {
  const WORDS = page({ company: "text!", customer: "text" });
  const LINKED = page({ company: "text!", client: "record: customer" }, { moved: { client: "customer: text" } });
  const ACME = { ref: "local.crm/customers/c1", name: "Acme" };
  it("keeps the name that was typed, and an earlier version reads the one picked since", async () => {
    const mini = kept();
    const { id } = await run(mini, WORDS, (l) => l.add({ company: "Pump", customer: "Acme" }));
    expect((await run(mini, LINKED, only)).client).toMatchObject({ ref: "", name: "Acme" });
    await run(mini, LINKED, (l) => l.update(id, { client: ACME }));
    expect((await run(mini, LINKED, only)).client).toMatchObject(ACME);
    expect((await run(mini, WORDS, only)).customer).toBe("Acme");
    // Saved there for something else, it stays linked; another name typed there is the later one.
    await run(mini, WORDS, (l) => l.update(id, { company: "Pump 2" }));
    expect((await run(mini, LINKED, only)).client).toMatchObject(ACME);
    await run(mini, WORDS, (l) => l.update(id, { customer: "Bolt" }));
    expect((await run(mini, LINKED, only)).client).toMatchObject({ ref: "", name: "Bolt" });
  });
  it("reads as its name once it is a field of words again, and says what else would be lost", async () => {
    const mini = kept();
    const was = page({ company: "text!", client: "record: customer" });
    await run(mini, was, (l) => l.add({ company: "Pump", client: ACME }));
    expect((await run(mini, page({ company: "text!", client: "text" }), only)).client).toBe("Acme");
    expect(lossesBetween(was, page({ company: "text!", client: "record: supplier" })).length).toBeGreaterThan(0);
  });
  it("asks for a new name for it: a version made before such records would read one under the old name as words", () => {
    const [loss] = lossesBetween(WORDS, page({ company: "text!", customer: "record: customer" }));
    expect(loss).toMatchObject({ what: "The customer of each lead, for whoever still has the version before this one", keep: expect.stringContaining('"moved": {"<new name>": "customer: text"}') });
    expect(lossesBetween(WORDS, LINKED)).toEqual([]);
  });
  it("is shown by name in Mini's own list of a team's apps, which leaves choosing to the app", () => {
    const t = tablesOf(LINKED);
    const [d] = declaredKinds("com.acme.leads", "Leads", [...recordManifestActions("leads", "Leads", t), ...sharedManifestActions("leads", "Leads", t, "k3y1")]);
    expect(d?.kind.fields.find((f) => f.name === "client")).toMatchObject({ type: "text", fixed: true });
  });
});

describe("what the app says of its fields to what is beside its records", () => {
  it("reads a shared record, which is stored without its id, as the app shows it", async () => {
    const mini = kept();
    let words: TableWords = {};
    Object.assign(mini.host, { share: async (own: object, _tables: string[], said: TableWords) => { words = said; return own; } });
    await run(mini, V2, (l) => l.all());
    expect(words.leads?.read?.({ company: "Acme", phone: "1" })).toMatchObject({ mobile: "1" });
    expect(words.leads?.fields?.find((f) => f.name === "mobile")?.was).toEqual(["phone"]);
    // One person changed it in each version, one of them with no connection: one question, by the name it has now.
    const now = { company: "Acme", phone: "3", mobile: "2", "~~mobile": JSON.stringify("2") };
    const asked = asksOf({ table: "leads", id: "a", op: "set", mine: { ...now, phone: "2" }, fields: ["phone"], by: "u", name: "Asha", at: 1 }, now, "Asha", readsOf(words.leads));
    expect(asked).toMatchObject([{ kind: "field", field: "mobile", mine: "2", theirs: "3", one: true }]);
  });
});
