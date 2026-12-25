// A web page's table put into a file that follows it (pageMerge.ts): what the person wrote, added, moved or took out is never undone,
// and a page laid out in another way fills nothing.
import { openCsvOnly } from "@mini/tables/csv";
import { describe, expect, it } from "vitest";
import { follow, type Followed, keyOf, MARK, merge, type PageRows, saidBy } from "../src/pageMerge";

const enc = new TextEncoder(), dec = new TextDecoder();
const page = (text: string, more: Partial<PageRows> = {}): PageRows => { const [columns, ...rows] = text.trim().split("\n").map((l) => l.trim().split("|").map((c) => c.trim())); return { columns, rows, header: true, ...more }; };
const csv = (p: PageRows, by = ",") => `${[p.columns, ...p.rows].map((r) => r.map((c) => (c.includes(by) ? `"${c}"` : c)).join(by)).join("\n")}\n`;
const SHOP = page(`Item | Price | Left
  Lamp | $12.00 | 4
  Chair | $80.00 | 2
  Table | $1,204.50 | 1
  Rug | $45.00 | 9
  Vase | $9.50 | 3`);
const but = (p: PageRows, f: ((rows: string[][]) => string[][]) | ((rows: string[][]) => void), more: Partial<PageRows> = {}): PageRows => { const rows = p.rows.map((r) => [...r]); return { ...p, rows: f(rows) ?? rows, ...more }; };

/** A file that follows `first`. `now` is one update; the file is saved as Tables saves it. */
async function link(first: PageRows, text = csv(first)) {
  const t = { text, state: follow(first, first.columns.map((_, c) => c), first.columns) as Followed };
  const now = async (p: PageRows, stamp = "2026-12-24 16:58", anyway = false) => {
    const table = await openCsvOnly(enc.encode(t.text), false), r = merge(await table.sheet(0), t.state, p, stamp, anyway);
    if (r.why !== undefined) return r;
    if (r.changes) t.text = dec.decode(await table.save([r.changes]));
    // As it is kept: through storage and back.
    t.state = JSON.parse(JSON.stringify(r.next));
    return r;
  };
  return { t, now };
}
const line = (text: string, starts: string) => text.split("\n").find((l) => l.startsWith(starts));

describe("an update", () => {
  it("changes only the cells the page changed, and says what they were", async () => {
    const { t, now } = await link(SHOP), was = t.text;
    const same = await now(SHOP);
    expect([t.text, "said" in same && same.changes]).toEqual([was, null]);
    const r = await now(but(SHOP, (rows) => { rows[1][1] = "$75.00"; }));
    expect(r).toMatchObject({ said: { changed: 1, added: 0, gone: 0, kept: 0, alike: 0 } });
    expect(t.text).toBe(`Item,Price,Left,${MARK}\nLamp,$12.00,4,\nChair,$75.00,2,2026-12-24 16:58 Changed: Price was $80.00\nTable,"$1,204.50",1,\nRug,$45.00,9,\nVase,$9.50,3,\n`);
    // The same page once more has nothing to say, so the marks of the last change stay.
    const once = t.text;
    await now(but(SHOP, (rows) => { rows[1][1] = "$75.00"; }), "2026-12-25 16:58");
    expect(t.text).toBe(once);
  });

  it("leaves a mark alone once the person wrote something behind it", async () => {
    const { t, now } = await link(SHOP);
    await now(but(SHOP, (rows) => { rows[0][1] = "$11.00"; rows[1][1] = "$75.00"; }));
    t.text = t.text.replace("Price was $12.00", "Price was $12.00. Ravi knows");
    expect(await now(but(SHOP, (rows) => { rows[0][1] = "$10.00"; rows[1][1] = "$70.00"; }), "2026-12-25 08:00")).toMatchObject({ said: { changed: 2 } });
    expect([line(t.text, "Lamp"), line(t.text, "Chair")]).toEqual(["Lamp,$10.00,4,2026-12-24 16:58 Changed: Price was $12.00. Ravi knows", "Chair,$70.00,2,2026-12-25 08:00 Changed: Price was $75.00"]);
  });

  it("puts new rows at the end and keeps those that are gone, and goes on when they are back", async () => {
    const { t, now } = await link(SHOP);
    expect(await now(but(SHOP, (rows) => [["Sofa", "$300.00", "1"], ...rows.filter((r) => r[0] !== "Rug")]))).toMatchObject({ said: { added: 1, gone: 1, changed: 0 } });
    expect(t.text.trim().split("\n").slice(-3)).toEqual(['Rug,$45.00,9,2026-12-24 16:58 Not on the page', "Vase,$9.50,3,", "Sofa,$300.00,1,2026-12-24 16:58 New"]);
    // Still gone: nothing more is said of it.
    const after = t.text;
    expect(await now(but(SHOP, (rows) => [["Sofa", "$300.00", "1"], ...rows.filter((r) => r[0] !== "Rug")]), "2026-12-25 08:00")).toMatchObject({ said: { added: 0, gone: 0 } });
    expect(t.text).toBe(after);
    expect(await now(but(SHOP, (rows) => { rows[3][1] = "$40.00"; rows.push(["Sofa", "$300.00", "1"]); }), "2026-12-26 08:00")).toMatchObject({ said: { back: 1, changed: 1, gone: 0 } });
    expect(line(t.text, "Rug")).toBe("Rug,$40.00,9,2026-12-26 08:00 Back on the page. Changed: Price was $45.00");
  });

  it("follows columns that moved, and does not take in a new one unasked", async () => {
    const { t, now } = await link(SHOP);
    const moved = page(`Left | New one | Item | Price
      4 | a | Lamp | $11.00
      2 | b | Chair | $80.00
      1 | c | Table | $1,204.50
      9 | d | Rug | $45.00
      3 | e | Vase | $9.50`);
    expect(await now(moved)).toMatchObject({ said: { changed: 1, fresh: ["New one"] } });
    expect(line(t.text, "Lamp")).toBe("Lamp,$11.00,4,2026-12-24 16:58 Changed: Price was $12.00");
    // Said once.
    expect(await now(moved)).toMatchObject({ said: { changed: 0, fresh: [] } });
  });

  it("says nothing is gone when the page was not read to its end", async () => {
    const { t, now } = await link(SHOP), was = t.text;
    expect(await now(but(SHOP, (rows) => rows.slice(0, 3), { part: true }))).toMatchObject({ said: { gone: 0 } });
    expect(t.text).toBe(was);
    // And a row that is read again later goes on from what it said before.
    await now(but(SHOP, (rows) => { rows[4][1] = "$9.00"; }));
    expect(line(t.text, "Vase")).toMatch(/^Vase,\$9\.00,3,.*Price was \$9\.50$/);
  });
});

describe("what is the person's", () => {
  it("keeps their columns, their order, their notes and their own figures", async () => {
    const { t, now } = await link(SHOP, 'Note,Price,Item,Left\n"for Mum, maybe",$9.50,Vase,3\n,$80.00,Chair,2\nmeasure it,"$1,204.50",Table,1\n,$44.00,Rug,9\nmy own row,,Own thing,\n,$12.00,Lamp,4\n');
    const r = await now(but(SHOP, (rows) => { rows[4][1] = "$8.00"; rows[3][1] = "$41.00"; rows[0][2] = "5"; }));
    expect(r).toMatchObject({ said: { changed: 2, kept: 1, gone: 0 } });
    expect(t.text).toBe(`Note,Price,Item,Left,${MARK}\n"for Mum, maybe",$8.00,Vase,3,2026-12-24 16:58 Changed: Price was $9.50\n,$80.00,Chair,2,\nmeasure it,"$1,204.50",Table,1,\n,$44.00,Rug,9,2026-12-24 16:58 Yours kept: Price on the page is $41.00\nmy own row,,Own thing,,\n,$12.00,Lamp,5,2026-12-24 16:58 Changed: Left was 4\n`);
    // Their figure stays however often the page changes, and one they make the page's again is followed again.
    t.text = t.text.replace("$44.00", "$41.00");
    await now(but(SHOP, (rows) => { rows[4][1] = "$8.00"; rows[3][1] = "$39.00"; rows[0][2] = "5"; }));
    expect(t.text).toContain(",$39.00,Rug,9,2026-12-24 16:58 Changed: Price was $41.00");
  });

  it("does not bring back a row, a column or the marks they took out", async () => {
    const { t, now } = await link(SHOP);
    await now(but(SHOP, (rows) => { rows[0][1] = "$1.00"; }));
    // The rug, the column Left and the marks are taken out.
    t.text = "Item,Price\nLamp,$1.00\nChair,$80.00\nTable,\"$1,204.50\"\nVase,$9.50\n";
    expect(await now(but(SHOP, (rows) => { rows[0][1] = "$2.00"; rows[3][1] = "$2.00"; rows[1][2] = "7"; }))).toMatchObject({ said: { changed: 1, added: 0 }, next: { mark: "" } });
    expect(t.text).toBe("Item,Price\nLamp,$2.00\nChair,$80.00\nTable,\"$1,204.50\"\nVase,$9.50\n");
    await now(but(SHOP, (rows) => { rows[0][1] = "$3.00"; rows[3][1] = "$3.00"; }));
    expect(t.text).toContain("Lamp,$3.00");
    expect(t.text).not.toContain("Rug");
  });

  it("goes on in a column they renamed, and leaves their words among the marks", async () => {
    const { t, now } = await link(SHOP);
    await now(but(SHOP, (rows) => { rows[0][1] = "$1.00"; rows[1][1] = "$1.00"; }));
    t.text = t.text.replace("Price", "Cost").replace(MARK, "What happened").replace(/2026-12-24 16:58 Changed: Price was \$12.00/, "I told Sam");
    expect(await now(but(SHOP, (rows) => { rows[0][1] = "$2.00"; rows[1][1] = "$2.00"; }), "2026-12-25 09:00")).toMatchObject({ said: { changed: 2 }, next: { mark: "What happened" } });
    expect([line(t.text, "Lamp"), line(t.text, "Chair")]).toEqual(["Lamp,$2.00,4,I told Sam", "Chair,$2.00,2,2026-12-25 09:00 Changed: Cost was $1.00"]);
  });

  it("fills only what they left empty in a row they had written first", async () => {
    const { t, now } = await link(SHOP);
    t.text += "Sofa,,2\n";
    await now(but(SHOP, (rows) => { rows.push(["Sofa", "$300.00", "1"]); }));
    expect(line(t.text, "Sofa")).toBe("Sofa,$300.00,2");
  });
});

describe("numbers", () => {
  it("does not take a figure a spreadsheet program rewrote for an edit, and writes the new one its way", async () => {
    const { t, now } = await link(SHOP, "Item;Price;Left\nLamp;12;4\nChair;80;2\nTable;1204,5;1\nRug;45;9\nVase;9,5;3\n");
    expect(await now(but(SHOP, (rows) => { rows[2][1] = "$1,300.75"; rows[0][1] = "$13.00"; }))).toMatchObject({ said: { changed: 2, kept: 0 } });
    expect(t.text).toContain("Table;1300,75;1;");
    expect(t.text).toMatch(/Lamp;13(,00)?;4;/);
  });

  it("knows the same thing in two writings, and not two things in one", () => {
    expect([saidBy("1,204.50"), saidBy("1204.5"), saidBy(" 1 204.50")]).toEqual(["#1204.5", "#1204.5", "#1204.5"]);
    expect(saidBy("1.204,50", ",")).toBe("#1204.5");
    expect(saidBy("$5")).not.toBe(saidBy("€5"));
    expect(saidBy("24 Dec 2026")).toBe(saidBy("2026-12-24"));
    // Could be two days.
    expect(saidBy("03/04/2026")).not.toBe(saidBy("2026-04-03"));
  });
});

describe("when the page is not as before", () => {
  const paused = async (p: PageRows, why: string, words: RegExp, first = SHOP) => {
    const { t, now } = await link(first), was = t.text, state = JSON.stringify(t.state), r = await now(p);
    expect([r.why, "words" in r && r.words]).toEqual([why, expect.stringMatching(words)]);
    expect([t.text, JSON.stringify(t.state)]).toEqual([was, state]);
  };
  it("pauses when a column is gone or has another name", async () => {
    await paused({ ...SHOP, columns: ["Item", "Cost", "Left"] }, "columns", /^The table on the page has no column “Price” any more\. It has “Cost” now\.$/);
    await paused(page("Item|Left\nLamp|4\nChair|2\nTable|1\nRug|9\nVase|3"), "columns", /no column “Price”/);
  });
  it("pauses when the names stayed and what is under them changed places", async () => {
    await paused(but(SHOP, (rows) => rows.map(([a, b, c]) => [b, a, c])), "kind", /“Item” held words .* and holds numbers now/);
  });
  it("pauses when a table without names has other columns", async () => {
    const plain = { ...SHOP, header: false, columns: ["Column 1", "Column 2", "Column 3"] };
    await paused({ ...plain, columns: [...plain.columns, "Column 4"], rows: plain.rows.map((r) => ["x", ...r]) }, "columns", /had 3 columns and has 4 now/, plain);
    await paused(SHOP, "columns", /names its columns now/, plain);
  });
  it("pauses when the money or the way of writing numbers is another", async () => {
    await paused(but(SHOP, (rows) => rows.map(([a, b, c]) => [a, b.replace("$", "€"), c])), "money", /“Price” was in \$ .* in € now/);
    await paused(but(SHOP, (rows) => rows.map(([a, b, c]) => [a, b.replace(/[.,]/g, (x) => (x === "." ? "," : ".")), c])), "numbers", /writes the numbers in “Price” another way now/);
  });
  it("pauses when it is another list, or none", async () => {
    await paused(but(SHOP, (rows) => rows.map(([a, b, c]) => [`Other ${a}`, b, c])), "rows", /Almost none of the rows/);
    await paused(but(SHOP, () => []), "rows", /has no rows now/);
  });
  it("pauses when the file is another table by now", async () => {
    const { t, now } = await link(SHOP);
    t.text = "Day,Weight\n1,80\n2,79\n";
    expect(await now(SHOP)).toMatchObject({ why: "file" });
    t.text = "Item,Price,Left\nSomething,1,1\n";
    expect(await now(SHOP)).toMatchObject({ why: "file", words: expect.stringMatching(/^Most of the rows/) });
  });
  it("goes on with the page as it is now when the person says so", async () => {
    const { t, now } = await link(SHOP), euro = but(SHOP, (rows) => rows.map(([a, b, c]) => [a, b.replace("$", "€"), c]));
    expect(await now(euro)).toMatchObject({ why: "money" });
    expect(await now(euro, "2026-12-24 17:00", true)).toMatchObject({ said: { changed: 5 } });
    expect(await now(but(euro, (rows) => { rows[0][1] = "€13.00"; }))).toMatchObject({ said: { changed: 1 } });
    // A column that is gone for good stays in the file and is no longer followed.
    const less = page("Item|Left\nLamp|7\nChair|2\nTable|1\nRug|9\nVase|3");
    expect(await now(less)).toMatchObject({ why: "columns" });
    expect(await now(less, "2026-12-25 17:00", true)).toMatchObject({ said: { changed: 1 }, next: { columns: [{ page: "Item" }, { page: "Left" }] } });
    expect(line(t.text, "Lamp")).toMatch(/^Lamp,€13\.00,7,/);
    expect(await now(less)).toMatchObject({ said: { changed: 0 } });
    // Without what the rows go by there is no going on.
    expect(await now(page("Price|Left\n1|2\n3|4"), "", true)).toMatchObject({ why: "key" });
  });
});

describe("which row is which", () => {
  it("goes by a name, not by a place in the list or a figure", () => {
    const key = (text: string) => { const p = page(text); return keyOf(p.columns, p.rows); };
    expect(key("#|Team|Points\n1|Ajax|30\n2|PSV|28\n3|AZ|20")).toEqual([1]);
    expect(key("Rate|Currency\n1.1|Euro\n0.8|Pound\n150|Yen")).toEqual([1]);
    expect(key("Note about it|Code|Name\na|x1|Ann\nb|x2|Ann\nc|x3|Bo")).toEqual([1]);
    expect(key("City|Day|High\nRome|Mon|12\nRome|Tue|13\nOslo|Mon|1")).toEqual([0, 1]);
    expect(key("Year|People\n2020|5\n2021|7\n2022|6")).toEqual([0]);
  });
  it("leaves rows it cannot tell apart alone, and adds one that is new even so", async () => {
    const list = page("Name|Score\nAnn|1\nAnn|2\nBo|3\nCy|4\nDi|5\nEd|6"), { t, now } = await link(list);
    t.state = follow(list, [0, 1], list.columns, [0]);
    expect(await now(but(list, (rows) => { rows[0][1] = "9"; rows[2][1] = "7"; }))).toMatchObject({ said: { alike: 2, changed: 1 } });
    expect(t.text).toContain("Ann,1,\nAnn,2,\nBo,7,");
  });
  it("keeps up with two thousand rows", async () => {
    const long: PageRows = { header: true, columns: ["Code", "Name", "Price", "Change", "Day"], rows: Array.from({ length: 2000 }, (_, i) => [`C${i}`, `Thing number ${i}`, `$${(i * 1.37 + 1).toFixed(2)}`, `${(i % 7) - 3}%`, "2026-12-24"]) };
    const { t, now } = await link(long), from = Date.now();
    expect(await now(but(long, (rows) => { for (let i = 0; i < 2000; i += 2) rows[i][2] = `$${(i * 1.37 + 2).toFixed(2)}`; return rows.reverse(); }))).toMatchObject({ said: { changed: 1000, added: 0, gone: 0 } });
    expect(Date.now() - from).toBeLessThan(4000);
    expect(t.text.split("\n")[1]).toMatch(/^C0,Thing number 0,\$2\.00,-3%,2026-12-24,2026-12-24 16:58 Changed: Price was \$1\.00$/);
  });
});
