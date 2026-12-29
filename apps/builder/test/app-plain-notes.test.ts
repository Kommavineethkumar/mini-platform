// @vitest-environment node
// A long text in plain words (sdk/types/plainLong.ts): that it says what the page draws, where it is shown, and what a .csv that comes
// back does to what was typed. docs/design/builder-app-long-text.md
import { plainLong, typedAgain } from "@mini/types/plainLong";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { cellReader, rowTaker } from "../src/core/app/bring";
import { longBootSource } from "../src/core/app/longText";
import { type AppRecord, RECORD_LIMITS, recordTools, recordToolsSource, tablesOf } from "../src/core/app/records";
import { sheetWriter } from "../src/core/app/takeOut";
import { layOut, planImport } from "../src/core/savedImport";
import { readSheetText, sheetTable } from "../src/core/sheet";
import { columnReader } from "../src/core/sheet/columns";

const block = (spec: unknown) => `<script type="application/json" data-mini-tables>${JSON.stringify(spec)}</script>`;
const SPEC = { visits: { one: "visit", title: "place", fields: { place: "text!", notes: "long" } }, ideas: { one: "idea", title: "words", fields: { words: "long!", votes: "number" } }, plans: { one: "plan", title: "name", fields: { name: "text!", idea: "link: ideas" } } };
const tables = tablesOf(block(SPEC)), tools = recordTools(RECORD_LIMITS);
const tableOf = (name: string) => tables.find((t) => t.name === name) as (typeof tables)[number];
const visits = tableOf("visits"), ideas = tableOf("ideas"), plans = tableOf("plans");
const rec = (id: string, v: Record<string, unknown>): AppRecord => ({ id, createdAt: 1, updatedAt: 1, ...v });

const NOTE = "# Visit to Ben ##\nAll well, #1 again.\n\n## Bring\n- cups\n  * [the menu](https://menu.example/today)\n2) Call @Asha\n-5 degrees outside\n[mini.example](https://other.example/a)\n[no address](here)";
const SHOWN = "Visit to Ben\nAll well, #1 again.\n\nBring\n• cups\n  • the menu\n2) Call @Asha\n-5 degrees outside\nhttps://other.example/a\n[no address](here)";

describe("a long text in plain words", () => {
  it("has no mark that the page would draw, and every other sign as it was typed", () => {
    expect(plainLong(NOTE)).toBe(SHOWN);
    expect(plainLong(NOTE, true)).toContain("• the menu (https://menu.example/today)");
    for (const s of ["", "#1 on the list", "a - b", "3 * 4 * 5", "#no", "#### four", "[a](https://ben:pw@x.example/)", "--- cut", "-"]) expect(plainLong(s, true)).toBe(s);
    // Said twice, it is the same.
    expect(plainLong(plainLong(NOTE, true), true)).toBe(plainLong(NOTE, true));
  });
  it("says the words the page shows", () => {
    const win = new Window({ url: "https://app.test/" });
    let api: any = null;
    (win as any).__mb = { plug: (fn: any) => { api = fn(null, null, null, () => ({ people: () => [{ name: "Asha", me: false }] })); } };
    new Function("window", longBootSource(tables))(win);
    const bare = (s: string) => s.replace(/^\s*(?:•|\d+[.)])\s+/gm, "").replace(/\s+/g, "");
    for (const s of [NOTE, "Hi\n# A # b ##\n  ## [x](www.x.example/a) and [y.example](https://y.example)\n– one\n\t* two\n# #", "[www.a.example](https://b.example/p) [a.example/x](a.example/x)", "* a\n\n* b [c](https://d.example/(e))"])
      expect(bare(plainLong(s))).toBe(bare(api.long(s).textContent));
  });
  it("goes into an app only where a table has one", () => {
    expect(recordToolsSource([visits])).toContain("username");
    const none = tablesOf(block({ a: { one: "a", title: "name", fields: { name: "text!" } } }));
    expect(recordToolsSource(none)).not.toContain("username");
    const made = new Function(`return ${recordToolsSource(tables)}`)() as typeof tools;
    expect(made.plain(NOTE)).toBe(SHOWN);
    expect(made.title(ideas, { words: "## A *bigger* sign" })).toBe("A *bigger* sign");
    // A name that is one short text is not a note.
    expect(made.title(visits, { place: "# 5" })).toBe("# 5");
    expect((new Function(`return ${recordToolsSource(none)}`)() as typeof tools).plain("# a")).toBe("# a");
  });
});

describe("a .csv of notes that comes back", () => {
  const HERE = [rec("v1", { place: "Harbour", notes: NOTE }), rec("v2", { place: "Mill", notes: "- cups" })];
  const csvOf = (t = visits, rows = HERE) => sheetWriter(tools, tables, () => rows).csv({ t, fields: t.fields, records: rows });
  const back = (csv: string, t = visits, here = HERE) => {
    const cells = cellReader(tools, columnReader("en-GB")), sheet = sheetTable(readSheetText(csv));
    const taker = rowTaker(tools, tables, t, (n) => (n === t.name ? here : []), { limit: 5000, whole: true, match: t.title, found: "update", again: typedAgain });
    for (const [i, row] of sheet.rows.entries()) taker.take(i + 1, Object.fromEntries(cells.goes(t, t.fields.map((f) => f.name)).map((g) => [g.field.name, cells.value(g.field, cells.cellOf(g, row), { order: "day", comma: false })])));
    return taker.done();
  };
  it("reads as plain words, without a sign in front that a formula needs", () => {
    const csv = csvOf();
    expect(csv).toContain("Visit to Ben\nAll well");
    expect(csv).not.toMatch(/^"?#|\]\(https/m);
    expect(csv).toContain("Mill,• cups\r\n");
  });
  it("changes nothing when nobody changed it", () => {
    expect(back(csvOf())).toMatchObject({ added: [], updated: [], problems: [], skipped: 2 });
    // Also when a spreadsheet wrote the ends of lines its own way.
    expect(back(csvOf().replace(/(?<!\r)\n/g, "\r\n"))).toMatchObject({ added: [], updated: [], skipped: 2 });
  });
  it("keeps the marks of every line but the ones that were changed", () => {
    const got = back(csvOf().replace("All well", "Quite well").replace("• cups\n", "• cups\n• plates\n"));
    expect(got.updated.map((u) => u.to.notes)).toEqual([NOTE.replace("All well", "Quite well").replace("- cups\n", "- cups\n• plates\n")]);
  });
  it("takes a file with the marks in it at its word", () => {
    const one = [rec("v1", { place: "Harbour", notes: "# Plan\n## Later\nRest" })];
    expect(back('Place,Notes\nHarbour,"Plan\n## Later\nRest"\n', visits, one).updated[0]?.to.notes).toBe("Plan\n## Later\nRest");
  });
  it("finds a record that is named by a long text", async () => {
    const here = [rec("i1", { words: "# A bigger sign\n- red", votes: 2 })], csv = csvOf(ideas, here);
    const got = back(csv.replace(",2", ",3"), ideas, here);
    expect(got.added).toEqual([]);
    expect(got.updated.map((u) => [u.to.words, u.to.votes])).toEqual([["# A bigger sign\n- red", 3]]);
    const sheet = readSheetText(csv), job = layOut({ from: "ideas.csv", book: { names: [""], sheet: async () => sheet }, which: 0, sheet, t: ideas });
    expect((await planImport({ ...job, found: "update" }, tables, new Map([["ideas", here]]))).plan).toMatchObject({ here: 1, skipped: 1, moves: [] });
    // And a link to it, by its plain name or as it was typed.
    const link = rowTaker(tools, tables, plans, (n) => (n === "ideas" ? here : []), { limit: 10 });
    for (const idea of ["A bigger sign • red", "# A bigger sign\n- red", "i1"]) link.take(1, { name: "P", idea });
    expect(link.done().added.map((r) => r.idea)).toEqual(["i1", "i1", "i1"]);
  });
  it("leaves the words of the Agent alone", () => {
    const t = rowTaker(tools, tables, visits, () => HERE, { limit: 5000, ids: true });
    t.take(1, { id: "v2", notes: "• cups" });
    expect(t.done().updated[0]?.to.notes).toBe("• cups");
  });
});
