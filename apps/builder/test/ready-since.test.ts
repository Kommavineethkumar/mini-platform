// @vitest-environment happy-dom
// What a ready-made app has gained since somebody took it (core/ready/since.ts): put into the copy they use, with what they keep left as
// it is. The earlier copies are today's specs without what came later.
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { checkApp } from "../src/core/app/check";
import { readTables, tablesOf } from "../src/core/app/records";
import { appBootSource } from "../src/core/app/runtime";
import { surfacesOf } from "../src/core/app/surfaces";
import { linkWorkerConfig } from "../src/core/app/madeLinks";
import { lossesBetween } from "../src/core/app/keeps";
import { applyFields, readFields } from "../src/core/fieldsEdit";
import { newRow } from "../src/core/fieldRows";
import { makeReady, READY, readyById } from "../src/core/ready";
import { composeApp } from "../src/core/ready/compose";
import { gainedSince, SCRIPT_STEPS } from "../src/core/ready/since";
import type { ReadySpec } from "../src/core/ready/spec";
import { SPECS } from "../src/core/ready/specs";
import old from "./fixtures/ready-list-script.txt?raw";

const spec = (id: string): ReadySpec => { const s = SPECS.find((x) => x.id === id); if (!s) throw new Error(id); return s; };
const name = (id: string) => readyById(id)?.name ?? id;
/** The app as it was before the fields named here (`table.field`); `as`: a field that had another kind. */
function earlier(id: string, without: readonly string[], as: Record<string, string> = {}): string {
  const s = spec(id), gone = (t: string, f: unknown) => without.includes(`${t}.${String(f)}`);
  return composeApp({
    ...s,
    tables: Object.fromEntries(Object.entries(s.tables).map(([t, { labels: _l, ...d }]) => [t, { ...d, fields: Object.fromEntries(Object.entries(d.fields).filter(([f]) => !gone(t, f)).map(([f, type]) => [f, as[`${t}.${f}`] ?? type])) }])),
    pages: Object.fromEntries(Object.entries(s.pages).map(([t, p]) => [t, { ...p, facts: p.facts.filter((f) => !gone(t, f)), texts: p.texts.filter((f) => !gone(t, f)) }])),
  } as ReadySpec).html;
}
const today = (id: string) => composeApp(spec(id)).html;
const fieldsOf = (html: string, table: string) => tablesOf(html).find((t) => t.name === table)?.fields ?? [];
type Rec = Record<string, unknown> & { id: string };
interface Table { all(): Rec[]; get(id: string): Rec; add(r: object): Rec; update(id: string, patch: object): Rec; next(id: string): Rec | null }
/** Opens a version of the app over what an earlier one kept, does something in it and closes it again. */
async function run<T>(kv: Map<string, unknown>, html: string, act: (table: (name: string) => Table) => T): Promise<T> {
  const win = new Window(), copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  Object.defineProperty(win, "parent", { value: { postMessage: () => undefined } });
  new Function("window", "document", appBootSource(surfacesOf(html)))(win, win.document);
  const mb = (win as unknown as { __mb: { kv(h: unknown): void; start(fn: (l: unknown, s: unknown, m: { table(n: string): Table }) => void): Promise<void>; flush(): Promise<void> } }).__mb;
  mb.kv({ watch: () => undefined, cap: async (_c: string, op: string, args: Record<string, unknown> = {}) => {
    const starts = [...kv.keys()].filter((k) => k.startsWith(String(args.prefix ?? ""))).sort();
    if (op === "getPrefix") return { entries: starts.map((key) => ({ key, value: copy(kv.get(key)) })) };
    if (op === "list") return { keys: starts };
    if (op === "get") return { value: copy(kv.get(String(args.key))) };
    if (op === "getMany") return { values: Object.fromEntries((args.keys as string[]).filter((k) => kv.has(k)).map((k) => [k, copy(kv.get(k))])) };
    if (op === "set") kv.set(String(args.key), copy(args.value));
    if (op === "setMany") for (const [k, v] of Object.entries(args.entries as object)) kv.set(k, copy(v));
    if (op === "delete") kv.delete(String(args.key));
    return { ok: true };
  } });
  let out: T | undefined;
  await mb.start((_l, _s, m) => { out = act((n) => m.table(n)); });
  await mb.flush();
  return out as T;
}
const DESK = ["requests.photos", "requests.repeats"];

describe("an app taken before", () => {
  it("is offered what came since, by name, and gets it in its declaration alone", () => {
    const was = earlier("desk", DESK), got = gainedSince(was, today("desk"), name("desk"));
    expect(got?.idea.ask).toBe("Keep photos with each request and let a request come back every day, week or month");
    expect(got?.idea.why).toContain("Request desk");
    const html = got?.html ?? "";
    expect(readTables(html).problems).toEqual([]);
    expect(fieldsOf(html, "requests").find((f) => f.name === "photos")).toMatchObject({ type: "file", many: true });
    expect(tablesOf(html).find((t) => t.name === "requests")?.repeats).toMatchObject({ date: "due", status: "status", done: ["Done"] });
    const script = (h: string) => h.replace(/<script[^>]*data-mini-tables[\s\S]*?<\/script>/, "");
    expect(script(html)).toBe(script(was));
    expect(lossesBetween(was, html)).toEqual([]);
    expect(checkApp(html, { icon: "support" }).filter((p) => p.severity === "error")).toEqual([]);
    // Once it is there, nothing is offered again.
    expect(gainedSince(html, today("desk"), name("desk"))).toBeNull();
  });
  it("shows what was kept, and keeps a photo as the first of several", async () => {
    const was = earlier("feedback", [], { "reports.photo": "file" }), got = gainedSince(was, today("feedback"), name("feedback"));
    expect(got?.idea.ask).toBe("Keep several photos with each report");
    const photo = { id: "f1", name: "door.png", type: "image/png", size: 12 };
    const kv = new Map<string, unknown>();
    const id = await run(kv, was, (t) => { t("reports").add({ title: "No picture" }); return t("reports").add({ title: "The door sticks", photo }).id; });
    await run(kv, got?.html ?? "", (t) => {
      expect(t("reports").get(id)).toMatchObject({ title: "The door sticks", photo: [photo] });
      expect(t("reports").all().find((r) => r.title === "No picture")?.photo).toEqual([]);
      t("reports").update(id, { photo: [photo, { ...photo, id: "f2", name: "hinge.png" }] });
    });
    // Somebody who still has the earlier copy sees the first.
    await run(kv, was, (t) => expect(t("reports").get(id).photo).toMatchObject({ id: "f1" }));
  });
  it("lets work kept before come back", async () => {
    const kv = new Map<string, unknown>(), was = earlier("follow", ["followups.repeats", "meetings.papers"]);
    const id = await run(kv, was, (t) => t("followups").add({ what: "Send the order", who: "Asha", due: "2027-01-04" }).id);
    await run(kv, gainedSince(was, today("follow"), name("follow"))?.html ?? "", (t) => {
      const rows = t("followups");
      expect(rows.get(id)).toMatchObject({ repeats: "Does not repeat", done: false });
      rows.update(id, { repeats: "Every week" });
      rows.update(id, { done: true });
      expect(rows.next(id)).toMatchObject({ what: "Send the order", who: "Asha", due: "2027-01-11", done: false, repeats: "Every week" });
    });
  });
});

describe("the script it was taken with", () => {
  it("counts what is archived in a summary since, and only where there is one", () => {
    const step = SCRIPT_STEPS.find((s) => s.key === "archived");
    const now = today("stock"), was = (step?.lines ?? []).reduceRight((out, [gone, line]) => { expect(out.split(line)).toHaveLength(2); return out.replace(line, () => gone); }, now);
    expect(was).not.toMatch(/withOld|countOld/);
    const got = gainedSince(was, now, name("stock"));
    expect(got?.idea.ask).toBe("Count archived records in the summary when you want to");
    expect(got?.html).toBe(now);
    expect(gainedSince(got?.html ?? "", now, name("stock"))).toBeNull();
    expect(today("equipment")).not.toContain("countOld");
  });
  // The list of these apps as it was before views, word for word; every one of them had this text.
  const shown = "  now.views.shown(found);\n";
  const LIST = /function drawList\([\s\S]*?\n\}\n[\s\S]*?function startList\([\s\S]*?\n\}\n/;
  const asBefore = (html: string) => { expect(html).toMatch(LIST); return html.replace(LIST, () => `const PART = 100;\n${old}`).replace("  savedViews.pin?.(table, id);\n", ""); };
  /** Taken before a list could be put in order by hand. */
  const unordered = (html: string) => (SCRIPT_STEPS.find((s) => s.key === "hand")?.lines ?? []).reduce((out, [gone, line]) => { expect(out.split(line)).toHaveLength(2); return out.replace(line, () => gone); }, html);
  it.each(SPECS.filter((s) => Object.values(s.views).some((v) => v.kind === "list")).map((s) => s.id))("%s gets views and selecting several, and has both once", (id) => {
    const now = today(id), was = asBefore(now);
    expect(was).not.toContain("now.views");
    const got = gainedSince(was, now, name(id));
    expect(got?.idea.ask).toBe("Save a list's search and filters as a view, select several at once and order a list by hand");
    const plain = unordered(got?.html ?? "");
    for (const s of SCRIPT_STEPS.filter((x) => x.key !== "hand" && x.key !== "archived")) for (const [gone, line] of s.lines) {
      expect(plain).not.toContain(line.includes(gone) ? "\0" : gone);
      if (line) expect(plain.split(line)).toHaveLength(2);
    }
    expect(gainedSince(got?.html ?? "", now, name(id))).toBeNull();
    // Taken when it had views but no selecting yet.
    const later = gainedSince(plain.replace(shown, ""), now, name(id));
    expect(later?.html).toBe(got?.html);
    expect(later?.idea.ask).toBe("Select several from a list at once and order a list by hand");
    expect(gainedSince(unordered(now), now, name(id))?.html).toBe(now);
  });
  it("is left alone where a line of it was changed, or it had them once", () => {
    const was = asBefore(today("desk"));
    expect(gainedSince(was.replace("v.quick ? 15 : 4", "v.quick ? 15 : 0"), today("desk"), name("desk"))).toBeNull();
    expect(gainedSince(was, today("desk"), name("desk"), [today("desk")])).toBeNull();
  });
});

it("says in plain words what work that comes back cannot do without", () => {
  const page = today("desk"), tables = readFields(page)?.tables ?? [];
  const less = (row: (r: (typeof tables)[number]["rows"][number]) => boolean, word = "") => applyFields(page, tables.map((t) => ({ ...t, rows: t.rows.filter(row).map((r) => (word ? { ...r, options: r.options?.filter((o) => o.word !== word) } : r)) })));
  const says = { problem: "“Repeats” needs “Due”, and a word of “Status” for one that is finished, like Done. Keep both, or hide “Repeats” too." };
  expect(less(() => true, "Done")).toEqual(says);
  expect(less((r) => r.id !== "due")).toEqual(says);
  expect(less((r) => r.id !== "repeats", "Done")).toHaveProperty("html");
});

it("work comes back under another word for done", async () => {
  const kv = new Map<string, unknown>(), page = today("desk");
  const got = applyFields(page, (readFields(page)?.tables ?? []).map((t) => ({ ...t, rows: t.rows.map((r) => ({ ...r, options: r.options?.map((o) => (o.word === "Done" ? { ...o, word: "Sorted out" } : o)) })) })));
  if ("problem" in got) throw new Error(got.problem);
  expect(tablesOf(got.html).find((t) => t.name === "requests")?.repeats).toMatchObject({ done: ["Sorted out"], open: "New" });
  // Mini's own apps finish it with the same word (madeLinks.ts).
  expect(linkWorkerConfig("local.desk", tablesOf(got.html), "")?.status.requests).toMatchObject({ name: "status", done: "Sorted out" });
  await run(kv, got.html, (t) => {
    const { id } = t("requests").add({ request: "Test the alarm", due: "2027-01-31", repeats: "Every month" });
    t("requests").update(id, { status: "Sorted out" });
    expect(t("requests").next(id)).toMatchObject({ request: "Test the alarm", due: "2027-02-28", status: "New" });
  });
});

describe("what a person did to it stays", () => {
  const was = earlier("desk", DESK), tables = readFields(was)?.tables ?? [];
  const done = (r: ReturnType<typeof applyFields>) => { if ("problem" in r) throw new Error(r.problem); return r.html; };
  it("offers no photos to an app that has a field for them", () => {
    const html = done(applyFields(was, tables.map((t) => (t.name === "requests" ? { ...t, rows: [...t.rows, newRow("Pictures", "file")] } : t))));
    expect(gainedSince(html, today("desk"), name("desk"))?.idea.ask).toBe("Let a request come back every day, week or month");
  });
  it("does not bring back what was hidden, or was there in an earlier version", () => {
    const full = today("desk"), all = readFields(full)?.tables ?? [];
    const hidden = done(applyFields(full, all.map((t) => ({ ...t, rows: t.rows.filter((r) => r.id !== "photos" && r.id !== "repeats") }))));
    expect(gainedSince(hidden, full, name("desk"))).toBeNull();
    expect(gainedSince(was, full, name("desk"), [full])).toBeNull();
  });
  it("leaves out work that comes back when the app no longer has the date it goes by", () => {
    // Before there was anything that comes back, the date could be hidden.
    const less = done(applyFields(was, tables.map((t) => ({ ...t, rows: t.rows.filter((r) => r.id !== "due") }))));
    expect(gainedSince(less, today("desk"), name("desk"))?.idea.ask).toBe("Keep photos with each request");
  });
  it("leaves a single file alone where the script reads it", () => {
    const own = earlier("feedback", [], { "reports.photo": "file" }).replace("\nconst CHECK", "\nconst has = (r) => r.photo;\nconst CHECK");
    expect(gainedSince(own, today("feedback"), name("feedback"))).toBeNull();
  });
  it("leaves out a page that draws its fields itself", async () => {
    const page = (await makeReady("purchases")).html;
    expect(gainedSince(page, page, "Purchases")).toBeNull();
  });
});

it("offers nothing to an app of today", async () => {
  for (const r of READY) { const { html } = await makeReady(r.id); expect(gainedSince(html, html, r.name), r.id).toBeNull(); }
});
