// @vitest-environment happy-dom
// An app about the person's own things (core/ready/own.ts): from a few fields it writes a whole app that passes what every app has to
// pass, in the person's own words and any script, with the views its fields are good for.
import { describe, expect, it } from "vitest";
import { isGlyph } from "../src/core/appIcon";
import { checkApp } from "../src/core/app/check";
import { fieldSchema, readTables, RECORD_LIMITS, recordTools, type TableField } from "../src/core/app/records";
import { sanitize } from "../src/core/app/sanitize";
import { FRESH_SEED } from "../src/core/app/smoke";
import { widgetData } from "../src/core/app/surfaces";
import { composeApp, planOf } from "../src/core/ready/compose";
import { type OwnApp, ownApp, ownFields, plural } from "../src/core/ready/own";
import { runApp } from "./smokeRun";

const APPS: Record<string, OwnApp> = {
  members: { name: "Members", one: "member", fields: [
    { label: "Name", type: "text", required: true }, { label: "E-mail", type: "email" }, { label: "Phone", type: "text" }, { label: "Kind", type: "choice", options: ["Adult", "Junior"] },
    { label: "Status", type: "choice", options: ["Left", "Active", "Paused"] }, { label: "Renewal date", type: "date" }, { label: "Fee", type: "number" }, { label: "Age", type: "number" }, { label: "Notes", type: "long" }] },
  stock: { name: "Lagerliste", one: "Artikel", many: "Artikel", fields: [
    { label: "Artikel-Nr.", type: "text" }, { label: "Bezeichnung", type: "text" }, { label: "Bestand", type: "number" }, { label: "Preis", type: "number" }, { label: "Kategorie", type: "choice", options: ["Schrauben", "Holz"] }, { label: "Geändert am", type: "date" }] },
  hindi: { name: "सदस्य", one: "सदस्य", fields: [{ label: "नाम", type: "text" }, { label: "स्थिति", type: "choice", options: ["सक्रिय", "पूरा"] }, { label: "राशि", type: "number" }, { label: "तारीख", type: "datetime" }] },
  japanese: { name: "在庫", one: "品目", fields: [{ label: "名前", type: "text" }, { label: "数量", type: "number" }, { label: "期限", type: "date" }, { label: "完了", type: "yesno" }] },
  odd: { name: 'A "strange" <b>one</b>', one: "it", fields: [
    { label: "ID", type: "text" }, { label: "Search", type: "choice", options: ["A|b", "Yes!", "yes", '"c"'] }, { label: "Name", type: "text" }, { label: "name", type: "text" }, { label: "", type: "url" },
    { label: "</script><b>", type: "list" }, { label: "class", type: "yesno" }, { label: "addedBy", type: "text" }, { label: "Photo", type: "file" }, { label: "2024", type: "number" }, { label: "One word", type: "choice", options: ["only"] }] },
  plants: { name: "House plants", one: "house plant", many: "house plants", fields: [{ label: "Name", type: "text" }, { label: "Watered on", type: "date" }, { label: "Status", type: "choice", options: ["New", "Done"] }, { label: "Cost", type: "number" }] },
  jobs: { name: "Jobs", one: "job", fields: [
    { label: "What", type: "text", required: true }, { label: "Customer", type: "record", required: true }, { label: "Van", type: "record", kind: "vehicles" }, { label: "Day", type: "date" },
    { label: "Status", type: "choice", options: ["Planned", "Done"] }, { label: "Price", type: "number" } ] },
  tiny: { name: "Ages", one: "age", fields: [{ label: "Age", type: "number" }] },
};

describe.each(Object.entries(APPS))("%s", (_id, app) => {
  const spec = ownApp(app);
  const { html, header } = composeApp(spec);
  it("is a whole app that passes every check, and that the sanitiser leaves as it is", () => {
    expect(checkApp(html, header)).toEqual([]);
    expect(sanitize(html)).toEqual({ html, notes: [] });
    expect(readTables(html).problems).toEqual([]);
    expect(isGlyph(spec.icon)).toBe(true);
    expect(planOf(spec)).toContain(spec.name);
    expect(html).not.toMatch(/\/\/#|\/\*#|: undefined|\[object Object\]/);
  });
  it("starts empty, and nothing breaks when everything is pressed", { timeout: 40_000 }, async () => {
    const pass = await runApp(html, { ...FRESH_SEED });
    expect(pass.syntax).toBeUndefined();
    expect(pass.errors).toEqual([]);
    if (pass.saved["app:widget"]) expect(widgetData(pass.saved["app:widget"], spec.name).kind).not.toBe("empty");
  });
});

describe("what it makes of the fields", () => {
  const views = (id: string) => Object.values(ownApp(APPS[id] as OwnApp).views).map((v) => `${v.kind} ${v.label}`);
  it("picks the views the fields are good for", () => {
    expect(views("members")).toEqual(["list Members", "board Board", "list Coming up", "summary Summary"]);
    expect(views("stock")).toEqual(["list Artikel", "month Calendar", "summary Summary"]);
    expect(views("hindi")).toEqual(["list सदस्य", "board Board", "month Calendar", "summary Summary"]);
    expect(views("japanese")).toEqual(["list 品目", "list Coming up", "month Calendar", "summary Summary"]);
    expect(views("tiny")).toEqual(["list Ages"]);
  });
  it("puts a status in the order work goes, and reminds of a date that comes back", () => {
    const spec = ownApp({ ...APPS.members as OwnApp, fields: [{ label: "Job", type: "text" }, { label: "Status", type: "choice", options: ["Done", "New", "Doing"] }, { label: "Due", type: "date" }] });
    expect(spec.tables.members?.fields.status).toBe("choice: Done | New | Doing");
    expect(spec.reminders?.js).toContain("Due is today");
    expect(ownApp(APPS.stock as OwnApp).reminders).toBeUndefined();
  });
  it("keeps the person's words, with keys that are safe and tell two of a name apart", () => {
    const keys = ownFields((APPS.odd as OwnApp).fields);
    expect(keys.map((k) => k.label)).toEqual(["ID", "Search", "Name", "name 2", "Column 5", "/script b", "class", "addedBy", "Photo", "2024", "One word"]);
    expect(new Set(keys.map((k) => k.key.toLowerCase())).size).toBe(keys.length);
    expect(keys[1]).toMatchObject({ type: "choice", options: ["A/b", "yes", "c"] });
    expect(keys[10]?.type).toBe("text");
    const table = readTables(composeApp(ownApp(APPS.stock as OwnApp)).html).tables[0];
    expect(table?.fields.map((f) => f.label ?? f.name)).toEqual(["Artikel-Nr.", "bezeichnung", "bestand", "preis", "kategorie", "Geändert am"]);
    expect(table?.title).toBe("bezeichnung");
  });
  it("holds 30 fields and leaves out the rest", () => {
    const spec = ownApp({ name: "Wide", one: "row", fields: Array.from({ length: 45 }, (_, i) => ({ label: `欄 ${i}`, type: "text" as const })) });
    expect(Object.keys(Object.values(spec.tables)[0]?.fields ?? {})).toHaveLength(30);
    expect(checkApp(composeApp(spec).html, composeApp(spec).header)).toEqual([]);
    expect(() => ownApp({ name: "x", one: "x", fields: [] })).toThrow("at least one");
  });
  it("tells Mini's Agent the person's words too", () => {
    const { tables } = readTables(composeApp(ownApp(APPS.japanese as OwnApp)).html);
    expect(fieldSchema(tables, tables[0]?.fields[1] as TableField)).toMatchObject({ type: "number", description: "数量" });
    expect(recordTools(RECORD_LIMITS).say(tables[0]?.fields[1] as TableField)).toBe("数量");
  });
  it("makes English plurals only", () => {
    expect(["member", "company", "box", "person", "Schlüssel"].map(plural)).toEqual(["members", "companies", "boxes", "people", "Schlüssel"]);
  });
});
