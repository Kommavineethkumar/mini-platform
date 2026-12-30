// @vitest-environment happy-dom
// Fields (core/fieldsEdit.ts): what a composed app keeps, changed by hand. The changed page has to pass Builder's own checks, run,
// and lose nothing people put in it.
import { describe, expect, it } from "vitest";
import { checkApp } from "../src/core/app/check";
import { lossesBetween } from "../src/core/app/keeps";
import { movedTo } from "../src/core/app/moved";
import { applyLook } from "../src/core/look";
import { readTables, recordTools, RECORD_LIMITS, tablesOf } from "../src/core/app/records";
import { sanitize } from "../src/core/app/sanitize";
import { applyFields, fieldKey, fieldsAsk, fieldsChanged, fieldsModelAsk, readFields, SHARED_WORDS, takenIn, type TableRows } from "../src/core/fieldsEdit";
import { type FieldRow, moved, newRow, newWord, rowProblem, withKind } from "../src/core/fieldRows";
import { composeApp } from "../src/core/ready/compose";
import { HOME } from "../src/core/ready/home";
import { WORK } from "../src/core/ready/work";
import script from "../src/core/ready/app.txt?raw";
import { openApp } from "./smokeRun";

const spec = (id: string) => { const s = [...WORK, ...HOME].find((x) => x.id === id); if (!s) throw new Error(id); return s; };
const pageOf = (id: string) => composeApp(spec(id)).html;
const read = (html: string): TableRows[] => { const f = readFields(html); if (!f) throw new Error("no fields"); return [...f.tables]; };
const edit = (tables: readonly TableRows[], table: string, to: (rows: readonly FieldRow[]) => readonly FieldRow[]): TableRows[] => tables.map((t) => (t.name === table ? { ...t, rows: to(t.rows) } : t));
const row = (id: string, to: Partial<FieldRow>) => (rows: readonly FieldRow[]) => rows.map((r) => (r.id === id ? { ...r, ...to } : r));
const word = (field: string, from: string, to: string) => (rows: readonly FieldRow[]) => rows.map((r) => (r.id === field ? { ...r, options: r.options?.map((o) => (o.word === from ? { ...o, word: to } : o)) } : r));
const done = (html: string, tables: readonly TableRows[], taken?: ReadonlySet<string>): string => { const got = applyFields(html, tables, taken); if ("problem" in got) throw new Error(got.problem); return got.html; };
const problem = (html: string, tables: readonly TableRows[]) => { const got = applyFields(html, tables); return "problem" in got ? got.problem : null; };
const tools = recordTools(RECORD_LIMITS);

describe.each([...WORK, ...HOME].map((s) => [s.id, composeApp(s).html] as const))("%s", (_id, html) => {
  it("can be read, and is the same page when nothing is changed", () => {
    const f = readFields(html);
    expect(f?.byHand).toBe(true);
    expect(applyFields(html, f?.tables ?? [])).toEqual({ html });
    expect(fieldsChanged(f?.tables ?? [], f?.tables ?? [])).toBe(false);
  });
  it("takes every kind of field, and every word of its choices renamed", () => {
    let tables = read(html);
    const kinds = ["text", "number", "date", "choice", "yesno", "email", "url", "long", "file", "files"] as const;
    for (const t of tables) tables = edit(tables, t.name, (rows) => [...rows.map((r) => ({ ...r, options: r.options?.map((o) => ({ ...o, word: `${o.word} "it's" \`$\{1}\`` })) })), ...kinds.map((k) => newRow(`Extra ${k}`, k, ["One", "Two"]))]);
    const out = done(html, tables);
    expect(checkApp(out, { icon: "users" }).filter((p) => p.severity === "error")).toEqual([]);
    expect(sanitize(out).html).toBe(out);
    expect(lossesBetween(html, out)).toEqual([]);
    for (const t of tablesOf(out)) expect(t.fields.length).toBe((tablesOf(html).find((x) => x.name === t.name)?.fields.length ?? 0) + kinds.length);
    // No old word is left where the script compares or sorts.
    const js = out.slice(out.indexOf("// ---- What this app keeps"));
    for (const t of tablesOf(html)) for (const f of t.fields) for (const o of f.options ?? []) if (!SHARED_WORDS.has(o)) expect(js.includes(`=== "${o}"`), o).toBe(false);
    for (const code of [...out.matchAll(/<script(?![^>]*json)[^>]*>([\s\S]*?)<\/script>/g)]) expect(() => new Function(code[1] ?? "")).not.toThrow();
  });
  it("hides what may be hidden, says so as Publish would, and brings it back", () => {
    const before = read(html);
    const cut = before.map((t) => ({ ...t, rows: t.rows.filter((r) => r.stays), hidden: t.rows.filter((r) => !r.stays) }));
    const out = done(html, cut);
    const gone = before.flatMap((t) => t.rows).filter((r) => !r.stays).length;
    expect(lossesBetween(html, out)).toHaveLength(gone);
    const again = read(out);
    expect(again.flatMap((t) => t.hidden)).toHaveLength(gone);
    const back = done(out, again.map((t) => ({ ...t, rows: before.find((b) => b.name === t.name)?.rows ?? [], hidden: [] })));
    expect(back).toBe(html);
  });
});

describe("a change by hand", () => {
  const html = pageOf("customers");
  it("adds a field with a name of its own, in its place", () => {
    const out = done(html, edit(read(html), "customers", (rows) => [rows[0] as FieldRow, newRow("Birthday", "date"), ...rows.slice(1)]));
    const t = tablesOf(out)[0];
    expect(t?.fields.map((f) => `${f.name} ${f.type}`).slice(0, 3)).toEqual(["name text", "birthday date", "company text"]);
    expect(out).toContain('"added": ["birthday"]');
  });
  it("keeps the name of a field that is renamed, so nothing is lost", () => {
    const out = done(html, edit(read(html), "customers", row("phone", { label: "Mobile <b>number</b>" })));
    const f = tablesOf(out)[0]?.fields.find((x) => x.name === "phone");
    expect(f?.label).toBe("Mobile b number /b");
    expect(lossesBetween(html, out)).toEqual([]);
    expect(read(out)[0]?.rows.find((r) => r.id === "phone")?.label).toBe("Mobile b number /b");
    // Its own name again leaves no label behind.
    expect(done(out, edit(read(out), "customers", row("phone", { label: "Phone" })))).toBe(html);
  });
  it("keeps how often a record comes back as it was written, also under another name, and stops it when that is hidden", () => {
    const page = pageOf("tracker"), named = done(page, edit(read(page), "tasks", row("repeats", { label: "Comes back" })));
    expect(named).toMatch(/"repeats": ?"repeat: due"/);
    expect(tablesOf(named)[1]).toMatchObject({ repeats: { date: "due" } });
    expect(tablesOf(named)[1]?.fields.find((f) => f.name === "repeats")?.label).toBe("Comes back");
    const off = done(page, read(page).map((t) => ({ ...t, rows: t.rows.filter((r) => r.id !== "repeats"), hidden: t.rows.filter((r) => r.id === "repeats") })));
    expect(tablesOf(off)[1]).not.toHaveProperty("repeats");
    expect(done(off, read(off).map((t) => ({ ...t, rows: [...t.rows, ...t.hidden], hidden: [] })))).toMatch(/"repeats": ?"repeat: due"/);
  });
  it("keeps what happens by itself in step with the words and fields it names", () => {
    const plain = pageOf("tracker"), rules = { "status: Done": { due: "today", "owner?": "me" }, "status: Waiting": { due: "in 1 week" } };
    const page = plain.replace('"projects": {', () => `"projects": {"rules": ${JSON.stringify(rules)},`), at = (h: string) => { expect(readTables(h).problems).toEqual([]); return tablesOf(h)[0]?.rules ?? []; };
    expect(at(page)).toHaveLength(2);
    expect(applyFields(page, read(page))).toEqual({ html: page });
    const worded = done(page, edit(read(page), "projects", word("status", "Done", "Closed")));
    expect(at(worded)).toHaveLength(2);
    expect(worded).toContain("status: Done");
    // A field that is hidden rests, and is set again once it is back.
    const off = done(page, read(page).map((t) => (t.name !== "projects" ? t : { ...t, rows: t.rows.filter((r) => r.id !== "owner"), hidden: t.rows.filter((r) => r.id === "owner") })));
    expect(at(off)).toHaveLength(2);
    expect(JSON.stringify(at(off))).not.toContain("owner");
    const back = done(off, read(off).map((t) => ({ ...t, rows: [...t.rows, ...t.hidden], hidden: [] })));
    expect(JSON.stringify(at(back))).toContain("owner");
    // A word that can no longer be chosen takes its part along.
    const less = done(page, edit(read(page), "projects", (rows) => rows.map((r) => (r.id === "status" ? { ...r, options: r.options?.filter((o) => o.word !== "Waiting") } : r))));
    expect(at(less)).toHaveLength(1);
  });
  it("carries what records say over to a word that was typed over, also twice and back", () => {
    const one = done(html, edit(read(html), "customers", word("stage", "Talking", "In talks")));
    expect(one).toContain('"was": {"stage":{"Talking":"In talks"}}');
    expect(one).not.toContain('"Talking" }');
    const stored = { id: "a", createdAt: 1, updatedAt: 1, name: "Ada", stage: "Talking" };
    const spec1 = tablesOf(one)[0];
    if (!spec1) throw new Error();
    expect(tools.read(spec1, stored)?.stage).toBe("In talks");
    expect(tools.make([spec1], spec1, { name: "B", stage: "Talking" }, null, () => []).stage).toBe("In talks");
    const two = done(one, edit(read(one), "customers", word("stage", "In talks", "Warm")));
    const spec2 = tablesOf(two)[0];
    if (!spec2) throw new Error();
    expect(["Talking", "In talks", "Warm", "New"].map((stage) => tools.read(spec2, { ...stored, stage })?.stage)).toEqual(["Warm", "Warm", "Warm", "New"]);
    const back = done(two, edit(read(two), "customers", word("stage", "Warm", "Talking")));
    const spec3 = tablesOf(back)[0];
    if (!spec3) throw new Error();
    expect(["Talking", "In talks", "Warm"].map((stage) => tools.read(spec3, { ...stored, stage })?.stage)).toEqual(["Talking", "Talking", "Talking"]);
    expect(lossesBetween(html, two)).toEqual([]);
  });
  it("follows a word into what the app works out, and into what it says of an empty list", () => {
    const desk = pageOf("desk");
    const out = done(desk, edit(read(desk), "requests", word("status", "Done", "Closed")));
    expect(out).toContain('const isOpen = (r) => r.status !== "Closed";');
    expect(out).toContain('"Closed": 150'); // its colour goes with it
    expect(out).toContain("A request moves here when its status is Closed.");
    // A tick's word is not the choice.
    const tracker = pageOf("tracker");
    expect(done(tracker, edit(read(tracker), "projects", word("status", "Done", "Closed")))).toContain('tickWord: "Done"');
  });
  it("does not take a word for another that records may still say", () => {
    const swap = edit(edit(read(html), "customers", word("stage", "New", "x")), "customers", (rows) => rows.map((r) => (r.id === "stage" ? { ...r, options: r.options?.map((o) => (o.word === "Past" ? { ...o, word: "New" } : o)) } : r)));
    expect(problem(html, swap)).toMatch(/“New” is what “x” was called before/);
    const one = done(html, edit(read(html), "customers", word("stage", "Talking", "In talks")));
    expect(problem(one, edit(read(one), "customers", (rows) => rows.map((r) => (r.id === "stage" ? { ...r, options: [...(r.options ?? []), newWord("talking")] } : r))))).toMatch(/Choose another word/);
  });
  it("says what Publish says about a word that can no longer be chosen", () => {
    const out = done(html, edit(read(html), "customers", (rows) => rows.map((r) => (r.id === "stage" ? { ...r, options: r.options?.filter((o) => o.word !== "Past") } : r))));
    expect(lossesBetween(html, out).map((l) => l.what)).toEqual(["The stage of each customer where it says “Past”, which can no longer be chosen"]);
  });
  it("keeps what Style and a model did to the page", () => {
    const look = applyLook(html, { accent: "#2563eb" });
    if (!("html" in look)) throw new Error();
    const changed = look.html.replace("const headline = ", "// changed by asking\nconst headline = ");
    const out = done(changed, edit(read(changed), "customers", (rows) => [...rows, newRow("Birthday", "date")]));
    expect(out).toContain("// changed by asking");
    expect(applyLook(out, { accent: "#2563eb" })).toEqual({ html: out });
  });
  it("gives a first web address the button that opens one, once", () => {
    expect(html).not.toContain("mini.open");
    const out = done(html, edit(read(html), "customers", (rows) => [...rows, newRow("Site", "url"), newRow("Shop", "url")]));
    expect(out.split("function website(")).toHaveLength(2);
    expect(done(out, edit(read(out), "customers", (rows) => [...rows, newRow("Blog", "url")])).split("function website(")).toHaveLength(2);
  });
  it("never gives a new field the name of one that held something else", () => {
    const other = done(html, edit(read(html), "customers", (rows) => [...rows, newRow("Budget", "text")]));
    const out = done(html, edit(read(html), "customers", (rows) => [...rows, newRow("Budget", "number")]), takenIn([html, other]));
    expect(tablesOf(out)[0]?.fields.at(-1)).toMatchObject({ name: "budget2", label: "Budget", type: "number" });
    for (const [label, key] of [["Date of birth", "dateOfBirth"], ["id", "id2"], ["電話", "field"], ["2nd phone", "ndPhone"], ["Find", "find2"]] as const) expect(fieldKey(label, () => false)).toBe(key);
  });
  it("is one line in the chat, and whole sentences for the model", () => {
    const from = read(html);
    const to = edit(edit(edit(from, "customers", (rows) => [...rows.filter((r) => r.id !== "email"), newRow("Birthday", "date")]), "customers", row("phone", { label: "Mobile" })), "customers", word("stage", "Past", "Left"));
    expect(fieldsAsk(from, to)).toBe("Change what it keeps: rename Phone to Mobile in customers, in Stage, Past is now Left, add Birthday in customers, hide Email in customers");
    expect(fieldsModelAsk(from, to).split("\n")).toContain("Add a field “Birthday” to customers, of the kind date.");
  });
});

describe("a page that cannot be changed safely", () => {
  it("is read, and says that it is not changed by hand", () => {
    const html = pageOf("customers").replace("keeps(table).lines(r, about.facts)", "[]");
    expect(readFields(html)?.byHand).toBe(false);
    expect(problem(html, read(html))).toMatch(/way of its own/);
  });
  it("is not read at all without tables, or with a declaration that is broken", () => {
    expect(readFields("<main></main>")).toBeNull();
    expect(readFields(pageOf("customers").replace('"tables"', "").replace('"fields": {', '"fields": {{'))).toBeNull();
  });
  it("refuses a word two choices share when it cannot tell whose is meant", () => {
    const html = pageOf("customers").replace('"notes": {', '"calls": { "one": "call", "many": "calls", "title": "about",\n    "fields": { "about": "text!", "stage": "choice: New | Talking" } },\n  "notes": {');
    expect(problem(html, edit(read(html), "customers", word("stage", "Talking", "In talks")))).toMatch(/Ask for the change in the chat/);
  });
  it("passes over marks in the declaration that do not fit", () => {
    const html = '<script type="application/json" data-mini-tables>{"a":{"title":"n","fields":{"n":"text!","s":"choice: X | Y"},"hidden":["n","zz"],"labels":{"n":7,"s":"State"},"was":{"s":{"Old":"Z","X":"Y","P":"X"},"n":1}}}</script>';
    const { tables, problems } = readTables(html);
    expect(problems).toEqual([]);
    expect(tables[0]?.hidden).toBeUndefined();
    expect(tables[0]?.fields[1]).toMatchObject({ label: "State", was: { P: "X" } });
  });
});

it("knows every word the shared script uses for itself", () => {
  const shared = new Set([...script.matchAll(/(["'`])([A-Z][A-Za-z0-9 ]*)\1/g)].map((m) => m[2] ?? ""));
  expect([...shared].filter((w) => !SHARED_WORDS.has(w))).toEqual([]);
});

describe("rows", () => {
  it("say what is wrong with them", () => {
    const a = newRow("Phone"), b = newRow(" phone "), c = newRow("Stage", "choice", ["One", " one "]), d = newRow("", "date"), e = newRow();
    const rows = [a, b, c, d, e];
    expect(rows.map((r) => rowProblem(r, rows))).toEqual([undefined, "There is a field with this name already.", "Two of its words are the same.", "Give it a name.", undefined]);
  });
  it("keep the words of a choice while another kind is tried", () => {
    const c = newRow("Stage", "choice", ["One", "Two"]);
    expect(withKind(withKind(c, "text"), "choice").options?.map((o) => o.word)).toEqual(["One", "Two"]);
    expect(withKind({ ...newRow("A"), required: true, unique: true }, "yesno")).not.toHaveProperty("required");
  });
  it("move only to a place that is there", () => {
    const l = [1, 2, 3];
    expect(moved(l, 0, 2)).toEqual([2, 3, 1]);
    expect(moved(l, 0, -1)).toBe(l);
  });

  it("a list is kept from other apps, and offered again as it was said, without another change to the page", () => {
    const page = '<h1>A</h1><script type="application/json" data-mini-tables>{"clients":{"one":"client","many":"clients","shareData":{"fields":["name"]},"fields":{"name":"text!","city":"text"}},"secrets":{"one":"secret","many":"secrets","fields":{"email":"email"}}}</script><p>B</p>';
    const [clients, secrets] = read(page) as [TableRows, TableRows];
    expect(clients.offer).toEqual({ on: true, says: "The name of each client." });
    const off = applyFields(page, [{ ...clients, offer: { on: false, says: "" } }, secrets]);
    if (!("html" in off)) throw new Error(off.problem);
    expect(off.html).toMatch(/^<h1>A<\/h1><script [^>]*>[\s\S]*"shareData": false[\s\S]*<\/script><p>B<\/p>$/);
    const again = read(off.html);
    expect(again[0]?.offer).toEqual({ on: false, says: "The name and city of each client." });
    expect(fieldsModelAsk([clients, secrets], again)).toBe("Keep clients away from my other apps.");
  });
});

describe("a field that has another name than before", () => {
  it("keeps saying so through a change by hand, until the old field is shown again", () => {
    const html = pageOf("customers");
    const t = read(html)[0] as TableRows, gone = t.rows.find((r) => r.type === "text" && r.id !== t.rows[0]?.id) as FieldRow;
    const out = done(html, edit(read(html), t.name, (rows) => [...rows.filter((r) => r.id !== gone.id), newRow("Extra words", "text")]));
    const [loss] = lossesBetween(html, out);
    if (!loss?.move) throw new Error("nothing to move");
    expect(loss.move.to[0]?.name).toBe("extraWords");
    const next = movedTo(out, t.name, loss.move.from, "extraWords");
    expect(lossesBetween(html, next)).toEqual([]);
    const field = (page: string, name: string) => tablesOf(page).find((x) => x.name === t.name)?.fields.find((f) => f.name === name);
    const more = done(next, edit(read(next), t.name, (rows) => [...rows, newRow("Later", "date")]));
    expect(field(more, "extraWords")?.moved?.[0]?.name).toBe(gone.id);
    const back = done(more, edit(read(more), t.name, (rows) => [...rows, gone]));
    expect(field(back, "extraWords")?.moved).toBeUndefined();
    expect(field(back, gone.id)).toBeDefined();
  });
});

describe("what a list needs to be ticked off", () => {
  it("the field that a tick sets stays, and so does a word that the app sets by itself, under any name", () => {
    expect(read(pageOf("equipment")).find((t) => t.name === "loans")?.rows.find((r) => r.id === "returned")?.stays).toBe("Ticking one off sets it");
    expect(read(pageOf("equipment")).find((t) => t.name === "loans")?.rows.find((r) => r.id === "since")?.stays).toBeUndefined();
    const budget = pageOf("budget"), without = (one: string) => edit(read(budget), "spending", (rows) => rows.map((r) => (r.id === "paid" ? { ...r, options: [...(r.options ?? []).filter((o) => o.word !== one), newWord("Owed")] } : r)));
    expect(problem(budget, without("To pay"))).toBe("“To pay” has to stay: the app sets it by itself. It can have another word.");
    expect(problem(budget, edit(read(budget), "spending", word("paid", "To pay", "Open")))).toBeNull();
    // Words that only sort or colour may go.
    const shop = pageOf("shopping");
    expect(problem(shop, edit(read(shop), "items", (rows) => rows.map((r) => (r.id === "aisle" ? { ...r, options: r.options?.slice(0, 3) } : r))))).toBeNull();
  });
  it("a shopping list without Other still takes what fits no aisle", async () => {
    const shop = pageOf("shopping"), html = done(shop, edit(read(shop), "items", (rows) => rows.map((r) => (r.id === "aisle" ? { ...r, options: r.options?.filter((o) => o.word !== "Other") } : r))));
    const { win, close } = await openApp(html, {});
    try {
      (win.document.getElementById("quick-text") as unknown as HTMLInputElement).value = "Dog food";
      (win.document.getElementById("quick-form") as unknown as HTMLElement).dispatchEvent(new win.Event("submit", { cancelable: true }) as unknown as Event);
      await new Promise((r) => setTimeout(r, 20));
      expect(win.document.querySelector("main")?.textContent).toContain("Dog food");
    } finally { await close(); }
  });
});
