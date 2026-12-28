// @vitest-environment node
// Make an app from a spreadsheet (core/fromSheet.ts, core/keptRows.ts): what a sheet becomes, its rows as records, and their way into
// the installed app, once. docs/design/builder-from-sheet.md
import { describe, expect, it, vi } from "vitest";
import { rowTaker } from "../src/core/app/bring";
import { kvRecordStore, RECORD_LIMITS, recordActions, recordTools, recordWorkerConfig, tablesOf } from "../src/core/app/records";
import { appOf, askWith, kindsFor, nameFrom, NOT_SET, pastedSheet, planSheet, rowsOf, rowWords, type SheetPlan } from "../src/core/fromSheet";
import { bringRows, broughtWords, holdRows, partsOf, previewRows, RowsStore } from "../src/core/keptRows";
import { composeApp } from "../src/core/ready/compose";
import { ownApp } from "../src/core/ready/own";
import { readSheetText } from "../src/core/sheet";
import type { Draft } from "../src/core/types";
import { installPackage } from "../src/core/package";
import { unzipStored } from "../src/core/zip";
import { draftOf } from "../src/core/blueprints";

const STOCK = ["Artikel;Kategorie;Preis;Bestand;Geliefert am;Aktiv", ...Array.from({ length: 24 }, (_, i) => `Schraube M${i};${i % 3 ? "Eisen" : "Holz"};${i},50;${i === 5 ? "keine" : i * 10};${String((i % 27) + 1).padStart(2, "0")}.03.2026;${i % 2 ? "ja" : "nein"}`)].join("\n");
const plan = (text: string, file = "stock.csv"): SheetPlan => planSheet(readSheetText(text), file);
const made = (p: SheetPlan) => { const spec = ownApp(appOf(p)); return { spec, ...composeApp(spec) }; };

function kv(seed: Record<string, unknown> = {}) {
  const data = new Map<string, unknown>(Object.entries(seed));
  return {
    data,
    get: async (k: string) => data.get(k) ?? null, set: async (k: string, v: unknown) => { data.set(k, structuredClone(v)); },
    delete: async (k: string) => { data.delete(k); }, list: async (p = "") => [...data.keys()].filter((k) => k.startsWith(p)),
  };
}
/** The installed app: its worker's actions over storage of its own. `fail(n)`: the nth write breaks. */
function installed(html: string, id: string) {
  const store = kv();
  let writes = 0;
  const broken = { at: 0 };
  const ctx = { cap: async (_c: string, op: string, a: Record<string, unknown> = {}) => {
    if (op === "get") return { value: store.data.get(String(a.key)) ?? null };
    if (op === "set") { store.data.set(String(a.key), a.value); return {}; }
    if (op === "setMany") { if (++writes === broken.at) throw new Error("The disk is full."); for (const [k, v] of Object.entries(a.entries as object)) store.data.set(k, v); return {}; }
    if (op === "list") return { keys: [...store.data.keys()].filter((k) => k.startsWith(String(a.prefix))) };
    if (op === "getPrefix") return { entries: [...store.data].filter(([k]) => k.startsWith(String(a.prefix))).slice(0, 2000).map(([key, value]) => ({ key, value })) };
    if (op === "getMany") return { values: Object.fromEntries((a.keys as string[]).map((k) => [k, store.data.get(k)])) };
    return {};
  } };
  const actions = recordActions(recordWorkerConfig(id, tablesOf(html), "App"), recordTools(RECORD_LIMITS), kvRecordStore, rowTaker);
  const calls: string[] = [];
  return { store, calls, broken, rows: () => [...store.data].filter(([k]) => k.startsWith("tb:")).map(([, v]) => v as Record<string, unknown>), call: async (action: string, input: unknown) => { calls.push(action); const run = actions[action]; if (!run) throw new Error(`Unknown action ${action}`); return run(input, ctx); } };
}

describe("what a sheet becomes", () => {
  it("reads names, kinds and the way numbers and dates are written", () => {
    const p = plan(STOCK, "Artikel_2026 (1).csv");
    expect(p.name).toBe("Artikel 2026");
    expect(p.columns.map((c) => [c.label, c.kind])).toEqual([["Artikel", "text"], ["Kategorie", "choice"], ["Preis", "number"], ["Bestand", "number"], ["Geliefert am", "date"], ["Aktiv", "choice"]]);
    const { records, odd, at } = rowsOf(p);
    expect(records).toHaveLength(24);
    expect(records[2]).toEqual({ artikel: "Schraube M2", kategorie: "Eisen", preis: 2.5, bestand: 20, geliefertAm: "2026-03-03", aktiv: "nein" });
    expect(odd).toEqual([{ row: 7, message: 'Bestand: "keine" is not a number.' }]);
    expect(at[0]).toBe(2);
  });
  it("names the app and one row in the words that are there", () => {
    expect([nameFrom("members_2026.xlsx", "Sheet1"), nameFrom("export.csv"), nameFrom("team-members.csv"), nameFrom("Book1.xlsx", "Jobs"), nameFrom("会員.xlsx")]).toEqual(["Members 2026", "My list", "Team members", "Jobs", "会員"]);
    expect(rowWords("Members 2026", "Name")).toEqual({ one: "member", many: "members" });
    expect(rowWords("Companies", "Name").one).toBe("company");
    expect(rowWords("Stock list", "Item")).toEqual({ one: "item" });
    expect(rowWords("Address book", "Name")).toEqual({ one: "entry" });
    expect(rowWords("在庫", "品目")).toEqual({ one: "品目", many: "品目" });
  });
  it("takes rows copied from a spreadsheet, and nothing that is only words", () => {
    expect(pastedSheet("Name\tPhone\nAna\t0123\nBo\t0456")?.rows).toHaveLength(3);
    expect(pastedSheet("one line\twith a tab")).toBeNull();
    expect(pastedSheet("A rota app\nwith shifts\nand names")).toBeNull();
    expect(pastedSheet("some words\nand more\na\tb\nthe end of it\nreally")).toBeNull();
  });
  it("asks when the first row could be a row, and follows the answer", () => {
    const text = "Ana\tParis\nBo\tRome\nCy\tOslo";
    const sheet = readSheetText(text);
    expect(planSheet(sheet, "x").unsure).toBe(true);
    expect(planSheet(sheet, "x", false).table.rows).toHaveLength(3);
    expect(planSheet(sheet, "x", false).columns.map((c) => c.label)).toEqual(["Column 1", "Column 2"]);
    expect(planSheet(sheet, "x", true).columns.map((c) => c.label)).toEqual(["Ana", "Paris"]);
    expect(plan(STOCK).unsure).toBe(false);
  });
  it("changes a kind, and says what does not fit; leaves columns out", () => {
    const p = plan(STOCK);
    expect(kindsFor(p, 0)).not.toContain("choice");
    expect(kindsFor(p, 1)).toContain("choice");
    const other = { ...p, columns: p.columns.map((c, i) => (i === 0 ? { ...c, kind: "number" as const } : i === 2 ? { ...c, kind: null } : i === 4 ? { ...c, kind: "text" as const } : c)) };
    const { records, odd } = rowsOf(other);
    expect(odd).toHaveLength(25);
    expect(Object.keys(records[1] ?? {})).not.toContain("preis");
    expect(records[1]?.geliefertAm).toBe("02.03.2026");
  });
  it("never puts a word in a row that said nothing", () => {
    const p = plan(["Job,State", ...Array.from({ length: 9 }, (_, i) => `Job ${i},${i === 4 ? "" : i % 2 ? "Done" : "Open"}`)].join("\n"));
    expect(made(p).spec.tables.jobs ?? made(p).spec.tables[made(p).spec.main]).toMatchObject({ fields: { state: "choice: Not set | Open | Done" } });
    const t = tablesOf(made(p).html)[0] as ReturnType<typeof tablesOf>[number];
    expect(recordTools(RECORD_LIMITS).make([t], t, rowsOf(p).records[4], null, () => []).state).toBe(NOT_SET);
  });
  it("keeps names of people among the rows, not among the words of a choice, which are part of the app", () => {
    const p = plan(["Job,Owner,Kind", ...Array.from({ length: 12 }, (_, i) => `Job ${i},${i % 2 ? "Ana Ruiz" : "Bo Lind"},${i % 3 ? "Repair" : "Visit"}`)].join("\n"));
    expect(p.columns.map((c) => c.kind)).toEqual(["text", "text", "choice"]);
    const { html, spec } = made(p);
    expect(html).not.toMatch(/Ana Ruiz|Bo Lind/);
    expect(Object.values(spec.views)[0]).toMatchObject({ filters: { Kind: expect.anything(), Owner: expect.anything() } });
  });
  it("tells a model the names and kinds, never a word of the rows", () => {
    const ask = askWith("A rota app", plan(STOCK));
    expect(ask).toContain("- Kategorie (choice)");
    expect(ask).not.toMatch(/Schraube|Eisen|2026/);
  });
});

describe("the rows", () => {
  const p = plan(STOCK);
  const { spec, html, header } = made(p);
  const rows = rowsOf(p);
  const draft = { ...draftOf("live"), id: "com.acme.stock", name: spec.name, app: { html, header, turns: [], head: 0 } } as unknown as Draft;

  it("are in no part of the app: not its page, not its package", () => {
    expect(html).not.toMatch(/Schraube/);
    const files = Object.values(unzipStored(installPackage(draft)));
    expect(files.length).toBeGreaterThan(3);
    for (const text of files) expect(text).not.toMatch(/Schraube/);
  });
  it("show in the preview as the app keeps records", () => {
    const held = holdRows(partsOf(rows) ?? [], spec.main, "x", "sheet-12345678");
    const seed = previewRows(html, held);
    vi.useFakeTimers({ now: Date.now() + 5_000 });
    expect(previewRows(html, held), "the same rows a while later").toEqual(seed);
    vi.useRealTimers();
    expect(Object.keys(seed)).toHaveLength(24);
    expect(Object.values(seed)[0]).toMatchObject({ artikel: "Schraube M0", id: "row0" });
    // A change to the app since: a field that is gone is left out, and with the list gone nothing shows.
    expect(Object.values(previewRows(html.replace('"preis": "number", ', ""), holdRows(partsOf(rows) ?? [], spec.main, "x", "o")))[0]).not.toHaveProperty("preis");
    expect(previewRows("<p>", holdRows(partsOf(rows) ?? [], spec.main, "x", "o"))).toEqual({});
  });
  it("go in parts of what the app takes, and are refused when there are too many", () => {
    const many = Array.from({ length: 1201 }, (_, i) => ({ name: `n${i}` }));
    expect(partsOf({ records: many, at: [] })?.map((x) => x.records.length)).toEqual([500, 500, 201]);
    expect(partsOf({ records: Array.from({ length: 90 }, () => ({ note: "é".repeat(10_000) })), at: [] })?.length).toBe(3);
    expect(partsOf({ records: Array.from({ length: 300 }, () => ({ note: "é".repeat(10_000) })), at: [] })).toBeNull();
  });
  it("are kept beside the draft, and go with it", async () => {
    const store = kv();
    const kept = new RowsStore(store);
    const held = holdRows(partsOf(rows) ?? [], spec.main, "x", "sheet-12345678");
    await kept.keep("p1", held);
    expect(await kept.read("p1")).toEqual(held);
    expect(await kept.waiting()).toEqual(["p1"]);
    await kept.drop("p1");
    expect([...store.data.keys()]).toEqual([]);
    // One that broke off while it was kept is not read as a whole list.
    await store.set("builder:rows:p2", held.kept);
    expect(await kept.read("p2")).toBeNull();
  });
  it("come into the installed app once, however often it is asked", async () => {
    const big = { records: Array.from({ length: 1234 }, (_, i) => (i === 700 ? { preis: 1 } : { artikel: `Teil ${i}`, preis: i })), at: Array.from({ length: 1234 }, (_, i) => i + 2) };
    const held = holdRows(partsOf(big) ?? [], spec.main, "x", "sheet-abcdefgh");
    const app = installed(html, draft.id);
    const first = await bringRows(draft, held, app.call);
    // The title may be missing in no row of this sheet, so the app needs one.
    expect(first.added).toBe(1233);
    expect(first.left).toEqual([{ row: 702, message: expect.stringContaining("Write what the artikel is") }]);
    expect(broughtWords(first, { many: "x" }, "Stock").text).toBe(`${(1233).toLocaleString()} rows are in Stock now`);
    expect(app.rows()).toHaveLength(1233);
    const removed = [...app.store.data.keys()].find((k) => k.startsWith("tb:")) as string;
    app.store.data.delete(removed);
    // A second publish, an update or another window: nothing twice, and what the person removed stays away.
    await bringRows(draft, held, app.call);
    expect(app.rows()).toHaveLength(1232);
  });
  it("goes on after it broke off, without a row twice", async () => {
    const big = { records: Array.from({ length: 900 }, (_, i) => ({ artikel: `Teil ${i}` })), at: [] };
    const held = holdRows(partsOf(big) ?? [], spec.main, "x", "sheet-abcdefgh");
    const app = installed(html, draft.id);
    app.broken.at = 5;
    await expect(bringRows(draft, held, app.call)).rejects.toThrow("Only 200 of 400");
    expect(app.rows().length).toBeGreaterThan(500);
    expect((await bringRows(draft, held, app.call)).added).toBe(900);
    expect(app.rows()).toHaveLength(900);
    expect(new Set(app.rows().map((r) => r.artikel)).size).toBe(900);
  });
  it("say so when the app has no list for them any more, and stop when the draft is deleted", async () => {
    const held = holdRows(partsOf(rows) ?? [], "gone", "parts", "sheet-abcdefgh");
    await expect(bringRows(draft, held, async () => null)).rejects.toThrow("no list for these parts");
    const app = installed(html, draft.id);
    await expect(bringRows(draft, { ...held, kept: { ...held.kept, table: spec.main } }, app.call, undefined, () => true)).rejects.toThrow();
    expect(app.rows()).toEqual([]);
  });
});
