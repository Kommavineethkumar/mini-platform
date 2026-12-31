// What "Tidy up" finds in tables as people send them, and above all what it leaves alone.
import { describe, expect, it } from "vitest";
import { withCells } from "../src/file/index";
import { answer } from "../src/ask/index";
import { apart, atFirst, examples, fixOf, look, marks, say, size, unadded, uncounted } from "../src/tidy/index";
import { seen } from "../src/tidy/dates";
import { reading } from "../src/tidy/numbers";
import { slipOf } from "../src/tidy/spelling";
import { cells, changes, column, csv, fixed, only, times, titles } from "./tidyKit";

describe("the same thing written in different ways", () => {
  it("suggests the way most rows have it, and a slip of the finger only unticked", async () => {
    const s = await column("Category", [...times(6, "Travel"), "travel ", "TRAVEL", "TRAVEL", "Travell", ...times(5, "Food")]), [f, ...rest] = await only(s, "spelling");
    expect(rest).toEqual([]);
    expect(changes(f ? [f] : [])).toEqual(["TRAVEL > Travel", "travel  > Travel", "Travell > Travel?"]);
    expect([say.title(f), say.where(s, f)]).toEqual(["“Travel” is written 4 ways", "Category, 10 rows"]);
    expect([say.button(f, atFirst(f)), size(f, atFirst(f))]).toEqual(["Fix 3 cells", 3]);
    expect(cells(fixed(s, f), 1).filter((t) => t === "Travel")).toHaveLength(9);
  });

  it("lets the person choose another spelling, and then the usual one changes", async () => {
    const s = await column("City", [...times(4, "chennai"), "Chennai", "Chennai", ...times(3, "Pune")]), [f] = await only(s, "spelling");
    expect(cells(fixed(s, f, { ...atFirst(f), to: "Chennai" }), 1)).toEqual([...times(6, "Chennai"), ...times(3, "Pune")]);
    expect(size(f, { ...atFirst(f), to: "Chennai" })).toBe(4);
  });

  it("compares accents, Tamil and Arabic without taking a letter for a slip", async () => {
    expect(changes(await only(await column("Kind", [...times(4, "Café"), "Cafe\u0301", "CAFÉ", "Cafe", ...times(3, "Büro")]), "spelling"))).toEqual(["Cafe\u0301 > Café", "CAFÉ > Café", "Cafe > Café?"]);
    // Two towns, two fruits: one sign apart in Tamil and in Arabic is another word.
    expect(changes(await only(await column("ஊர்", [...times(5, "சென்னை"), "சென்னை ", ...times(3, "மதுரை"), "மதுரா"]), "spelling"))).toEqual([]);
    expect(changes(await only(await column("ஊர்", [...times(5, "சென்னை"), "சென்னை ", ...times(3, "மதுரை")]), "spaces"))).toEqual(["சென்னை  > சென்னை"]);
    expect(changes(await only(await column("الفئة", [...times(5, "الإيجار"), "الايجار", ...times(5, "سفر"), "سعر"]), "spelling"))).toEqual(["الايجار > الإيجار?"]);
  });

  it("leaves alone what may be another thing", async () => {
    const alone = async (name: string, ...list: string[]) => expect(changes(await only(await column(name, list.flatMap((t, i) => times(i ? 2 : 9, t))), "spelling")), list.join()).toEqual([]);
    await alone("SKU", "AB-12x", "AB-12X", "ab-12x");
    await alone("Item code", "abc", "ABC");
    await alone("Plate", "KA01AB", "ka01ab", "KA01Ab");
    await alone("Phase", "Phase I", "Phase II", "Phase III");
    await alone("Place", "Room 101", "Room 102", "Room 1O1");
    await alone("Team", "Group A East", "Group B East");
    await alone("Doc", "Invoice", "Invoices", "Invoiced");
    await alone("Sex", "Male", "Female");
    await alone("Name", "Daniel", "Daniela");
    await alone("Name", "Anna", "Anne", "Ana");
    await alone("Trade", "Import", "Export");
    await alone("Mark", "A", "A-", "B", "B-");
    await alone("Link", "https://x.org/Ab", "https://x.org/ab");
  });

  it("only suggests it where capitals may tell two units apart", async () => {
    expect(changes(await only(await column("Unit", [...times(4, "mg"), "Mg", ...times(3, "ml")]), "spelling"))).toEqual(["Mg > mg?"]);
  });

  it("says nothing of a column of names and notes that are all different", async () => {
    expect(await titles(await column("Note", ["met Ann", "Called Bo", "wrote to Cy", "paid", "Rent for May", "rent for June"]))).toEqual([]);
  });

  it("puts many such words of one column into one finding", async () => {
    const towns = ["Chennai", "Madurai", "Salem", "Erode", "Karur", "Theni"], s = await column("Town", [...towns.flatMap((t) => times(3, t)), ...towns.map((t) => t.toUpperCase())]), list = await only(s, "spelling");
    expect(list.map((f) => say.title(f))).toEqual(["6 values are written in more than one way"]);
    expect(changes(list)).toHaveLength(6);
  });

  it("knows a slip from another word", () => {
    for (const [a, b] of [["travel", "travell"], ["travel", "trvael"], ["travel", "trvel"], ["travel", "trabel"], ["office rent", "ofice rent"], ["качество", "качествo".replace("o", "оо").slice(0, 9)]]) expect(slipOf(a, b), `${a} ${b}`).toBe(true);
    for (const [a, b] of [["travel", "travels"], ["travel", "gravel"], ["maria", "mario"], ["rent", "rant"], ["office rent", "office rents"], ["juli", "julia"], ["travel", "travel"], ["north road", "north lane"]]) expect(slipOf(a, b), `${a} ${b}`).toBe(false);
  });
});

describe("rows that are there twice", () => {
  const head = "Date,Shop,Item,Cost\n";
  it("keeps the first of each and says so", async () => {
    const s = await csv(`${head}1 May 2026,Aldi,Milk,2\n2 May 2026,Aldi,Milk,2\n1 May 2026,Aldi,Milk,2\n3 May 2026,Spar,Tea,4\n1 May 2026,Aldi,Milk,2\n`), [f] = await only(s, "repeated");
    expect([say.title(f), say.button(f, atFirst(f))]).toEqual(["2 rows are there more than once", "Remove 2 rows"]);
    expect([f.parts[0]?.kept, fixOf(f, atFirst(f))]).toEqual([0, { is: "rows", rows: [2, 4] }]);
    expect(say.why(s, f)).toContain("The first of each stays");
  });
  it("is not said of rows that differ in anything, or of a table that counts things", async () => {
    expect(await only(await csv(`${head}1 May 2026,Aldi,Milk,2\n1 May 2026,Aldi,Milk,2.5\n1 May 2026,aldi,Milk,2\n`), "repeated")).toEqual([]);
    expect(await only(await csv(`Colour,Size\n${times(5, "red,L\n", "blue,M\n").join("")}`), "repeated")).toEqual([]);
  });
  it("does not tick two short rows, which can both be right", async () => {
    const s = await csv("Item,Cost\nCoffee,3\nTea,2\nCoffee,3\nCake,4\nMilk,1\n"), [f] = await only(s, "repeated");
    expect([f.parts.length, size(f, atFirst(f)), say.button(f, atFirst(f))]).toEqual([1, 0, "Remove"]);
  });
});

describe("spaces", () => {
  it("goes at the ends, doubled inside and where nobody sees anything", async () => {
    const s = await column("Name", ["Lin Wu ", " Bo Ek", "Ann  Lee", "Cy\u200b Orr", "\ufeffDi Fo", "Ed\u00a0\u00a0Go", "Flo Hu", "\u00a0"]);
    expect(changes(await only(s, "spaces"))).toEqual(["Lin Wu  > Lin Wu", " Bo Ek > Bo Ek", "Ann  Lee > Ann Lee", "Cy\u200b Orr > Cy Orr", "\ufeffDi Fo > Di Fo", "Ed\u00a0\u00a0Go > Ed Go", "\u00a0 > "]);
  });
  it("stays where it may be meant", async () => {
    for (const list of [
      ["10\u00a0€ net", "Mme\u00a0Roy", "a\u202fb"], ["Line one\n  Line two", "x\ty"], ["Ends here.  Starts here"], ["A  12", "B  7", "C  9"], ["040  1234", "044  9876"],
      ["ක්\u200dරීඩා", "می\u200cخواهم", "👩\u200d💻"], ["\u200fשלום (a)\u200f b", "مرحبا\u200e 5"], ["สวัส\u200bดี"],
      ["Costs", "  Rent", "    Office", "    Store", "  Food"],
    ]) expect(changes(await only(await column("Text", list), "spaces")), JSON.stringify(list)).toEqual([]);
    expect(changes(await only(await column("Code", ["A1  7", "B2  9", "C3  1 "]), "spaces"))).toEqual(["C3  1  > C3  1"]);
  });
  it("brings a space that does not break the line in step with the same words beside it", async () => {
    expect(changes(await only(await column("Kind", ["Food hall", "Food hall", "Food\u00a0hall", "Mme\u00a0Roy"]), "spaces"))).toEqual(["Food\u00a0hall > Food hall"]);
  });
  it("can be seen in what is shown", () => {
    expect(marks("a  b ").map((m) => (m.space ? `[${m.text}]` : m.text)).join("")).toBe("a [·]b[·]");
    expect(marks("a b").map((m) => m.text)).toEqual(["a b"]);
  });
});

describe("figures", () => {
  it("writes the few that are written another way as the others are", async () => {
    const s = await column("Amount", [...times(6, "450", "12.50"), "1,200", "₹450", "12.50 ", "1,20,000.75", "-₹3,000"]), [f] = await only(s, "numbers");
    expect(changes([f])).toEqual(["1,200 > 1200", "₹450 > 450", "12.50  > 12.50", "1,20,000.75 > 120000.75", "-₹3,000 > -3000"]);
    expect([say.title(f), say.why(s, f)]).toEqual(["5 numbers are written differently", "Most of Amount is written plainly. Other apps may not count these. The currency sign goes, as in the other rows."]);
    expect(changes(await only(s, "spaces"))).toEqual([]);
  });
  it("keeps the comma of a column that has one, in the way of much of Europe", async () => {
    expect(changes(await only(await column("Betrag", [...times(6, "450,5", "12,50"), "1.200,50", "1 300,25", "€ 7,10"]), "numbers"))).toEqual(["1.200,50 > 1200,50", "1 300,25 > 1300,25", "€ 7,10 > 7,10"]);
  });
  it("does not let one 8,40 turn every 1,200 into 1.2", async () => {
    const s = await column("Amount", [...times(5, "1,200", "3,450"), "8,40"]), [f] = await only(s, "numbers");
    expect([s.columns[1]?.kind, s.key(0, 1), s.key(1, 1), s.key(10, 1)]).toEqual(["number", 1200, 3450, null]);
    expect(changes([f])).toEqual(["1,200 > 1200", "3,450 > 3450", "8,40 > 8.40"]);
    expect([0, 1, 10].map((r) => fixed(s, f).key(r, 1))).toEqual([1200, 3450, 8.4]);
    // Typed into a file of whole thousands, it changes no other cell either; as many of its kind as of theirs do settle it.
    const t = await column("Amount", times(6, "1,200", "3,450"));
    expect(withCells(t, new Map([["3:1", "8,40"]])).key(0, 1)).toBe(1200);
    expect((await column("Betrag", ["1,200", "8,40", "2,75"])).key(0, 1)).toBe(1.2);
  });
  it("puts those that no answer counts first, and reads them as they were meant", async () => {
    const s = await column("Amount", [...times(20, "450", "1200.75"), "₹450/-", "1,200.-", "'99", "٤٥٠", "3\u200b1"]), [f] = await look(s);
    expect([f.uncounted, say.title(f)]).toEqual([5, "5 numbers are read as words"]);
    expect(changes([f])).toEqual(["₹450/- > 450", "1,200.- > 1200", "'99 > 99", "٤٥٠ > 450", "3\u200b1 > 31"]);
    const after = fixed(s, f);
    expect([0, 1, 2, 3, 4].map((i) => after.key(40 + i, 1))).toEqual([450, 1200, 99, 450, 31]);
  });
  it("makes a column of figures of one that was read as words because of a few", async () => {
    const s = await column("Amount", ["450", "300", "12.50", "80", "95", "7", "₹450/-", "₹20/-"]), [f] = await only(s, "numbers");
    expect([s.columns[1]?.kind, f.parts.length]).toEqual(["text", 2]);
    expect(fixed(s, f).columns[1]).toMatchObject({ kind: "number", adds: true });
  });
  it("tells about a figure that could be two and leaves it", async () => {
    const s = await column("Amount", [...times(8, "45.50"), ...times(3, "12,75"), "1,200", "3.000"]), [f] = await only(s, "numbers");
    expect(changes([f])).toEqual(["12,75 > 12.75"]);
    expect([f.unclear?.rows.length, say.unclear(f)]).toEqual([2, "2 numbers such as “1,200” could be thousands or decimals, so they stay as they are."]);
  });
  it("leaves alone what only looks like a number, and what a sign or a unit tells apart", async () => {
    const alone = async (name: string, list: string[]) => { const s = await column(name, list), found = (await look(s)).filter((f) => f.what === "numbers"); expect(changes(found), `${name}: ${list.at(-1)}`).toEqual([]); };
    await alone("Phone", [...times(8, "9876543210"), "98,765"]);
    await alone("Pincode", [...times(8, "600001"), "600 002"]);
    await alone("Amount", [...times(8, "450"), "00731", "1,200"]);
    await alone("Batch", [...times(8, "4501"), "1234567890123456", "1234 5678 9012 3456"]);
    await alone("Amount", [...times(8, "450"), "12%"]);
    await alone("Amount", [...times(8, "450"), "3 kg"]);
    await alone("Amount", [...times(8, "450"), "(450)", "450-", "1E+05", "~450", "450*", "4 or 5"]);
    await alone("Price", [...times(8, "450"), "$20", "€30"]);
    await alone("Price (INR)", [...times(8, "450"), "$20"]);
    await alone("Price", times(3, "₹1,200", "₹450", "₹99.50"));
    await alone("Size", ["S", "M", "L", "38", "40", "42", "XL", "S"]);
    await alone("Version", ["1.2.10", "1.2.11", "1.3.0", "2.0.0"]);
  });
  it("reads one cell only as one number", () => {
    expect([reading("1,20,000")?.point?.text, reading("1.200,50")?.comma?.text, reading("1.200,50")?.point, reading("௪௫௦")?.point?.text, reading("１２３")?.point?.text]).toEqual(["120000", "1200.50", null, "450", "123"]);
    for (const s of ["", "abc", "12 kg", "5%", "(3)", "1e5", "12-13", "1/2", "007", "+4", "12345678901234567", "1,2,3"]) expect(reading(s), s).toBeNull();
  });
});

describe("dates", () => {
  it("are written the way most are, where the day is certain", async () => {
    const s = await column("When", [...times(6, "2026-04-03"), "3 Apr 2026", "April 25, 2026", "25/04/2026", "04.05.2026", "25/04/2026 14:30", "3/4/2026"]), [f] = await only(s, "dates");
    expect(changes([f])).toEqual(["3 Apr 2026 > 2026-04-03", "April 25, 2026 > 2026-04-25", "25/04/2026 > 2026-04-25", "04.05.2026 > 2026-05-04", "25/04/2026 14:30 > 2026-04-25 14:30"]);
    expect(say.unclear(f)).toBe("“3/4/2026” could be day first or month first, so it stays as it is.");
  });
  it("takes short dates as the way to write them only where the others show which comes first", async () => {
    expect(changes(await only(await column("When", [...times(4, "25/04/2026", "03/04/2026"), "2026-05-09"]), "dates"))).toEqual(["2026-05-09 > 09/05/2026"]);
    expect(changes(await only(await column("When", [...times(4, "4/25/2026", "3/4/2026"), "2026-05-09"]), "dates"))).toEqual(["2026-05-09 > 5/9/2026"]);
    expect(await only(await column("When", [...times(4, "03/04/2026"), "2026-05-09"]), "dates")).toEqual([]);
  });
  it("says so where some are day first and others month first, and guesses at none", async () => {
    const s = await column("When", [...times(4, "25/04/2026", "03/04/2026"), ...times(3, "04/25/2026")]), [f] = await look(s);
    expect([f.what, f.parts.length, f.unclear?.rows.length, say.title(f)]).toEqual(["dates", 0, 4, "4 dates can be read in two ways"]);
  });
  it("gives a year of two figures its century only where the other dates are of that time", async () => {
    expect(changes(await only(await column("When", [...times(5, "2026-04-03"), "4-Mar-26"]), "dates"))).toEqual(["4-Mar-26 > 2026-03-04"]);
    expect(changes(await only(await column("Born", [...times(5, "1961-04-03"), "4-Mar-45", "4-Mar-26"]), "dates"))).toEqual([]);
  });
  it("leaves one way of writing alone, a nought more or less among it", async () => {
    for (const list of [["3/4/2026", "25/04/2026", "03/12/2026"], ["2026-1-3", "2026-01-04"], ["2026-01-03", "2026-01-03 10:00"], ["Q1 2026", "2026", "March"]]) expect(await only(await column("When", list), "dates"), list.join()).toEqual([]);
  });
  it("reads each way of writing one", () => {
    const day = (s: string) => { const t = seen(s)?.day; return t === undefined || t === null ? t : new Date(t).toISOString().slice(0, 10); };
    expect(["2026/4/3", "3-Apr-2026", "3rd April 2026", "Apr 3, 2026", "13/04/2026", "04/13/2026", "4/4/2026", "3.4.2026", "04/25/26"].map(day)).toEqual(["2026-04-03", "2026-04-03", undefined, "2026-04-03", "2026-04-13", "2026-04-13", "2026-04-04", "2026-04-03", "2026-04-25"]);
    expect(["3/4/2026", "13/04/26", "31/02/2026", "1.2.10", "45"].map(day)).toEqual([null, null, undefined, undefined, undefined]);
  });
});

describe("the line beside an answer", () => {
  const by = async (cells: string[], costs?: string[]) => { const s = await csv(`Kind;Cost\n${cells.map((c, i) => `${c};${costs?.[i] ?? "5"}`).join("\n")}\n`); return { s, a: answer(s, { measure: { of: "sum", column: 1 }, by: { column: 0 }, only: [] }) }; };
  it("names groups that are most likely one, and none that answers put together already", async () => {
    const { s, a } = await by([...times(5, "Travel"), "Travell", "travel ", ...times(3, "Food")]), near = apart(s, a);
    expect(near && say.apartWords(near)).toBe("“Travell” is counted apart from “Travel”.");
    expect(apart(s, a, (column1, from) => column1 === "Kind" && from === "Travell")).toBeNull();
    const fine = await by([...times(5, "Travel"), "TRAVEL", "travel ", ...times(3, "Food"), "", ""]);
    expect(apart(fine.s, fine.a)).toBeNull();
  });
  it("counts the figures that were left out and can be read", async () => {
    const { s, a } = await by(times(20, "Food"), [...times(9, "5", "7.50"), "5/-", "unpaid"]);
    expect(uncounted(s, a)).toEqual({ column: 1, cells: 1 });
  });
});

describe("why a column of figures is not added up", () => {
  const costs = (...cells: string[]) => csv(`Kind;Amount\n${cells.map((c, i) => `${i % 2 ? "Food" : "Travel"};${c}`).join("\n")}\n`);
  const why = async (words: string, ...cells: string[]) => { const s = await costs(...cells), u = unadded(s, words); return u && say.unaddedWords(s, u); };
  it("names the cells that are no number like the others, by their rows, and passes over those that say nothing", async () => {
    expect(await why("total amount for each kind", "$1,240.50", "$38", "($120.00)", "€45,90", "$496.20", "n/a", "$61.00"))
      .toBe("Amount is not added up: “€45,90” in row 4 is no number like the others. Change it, then ask again.");
    expect(await why("how much on food", "10", "20", "30", "40", "about 5", "see Bo", "ask", "tbc"))
      .toBeNull();
    expect(await why("how much on food", "10", "20", "30", "40", "50", "about 5", "see Bo", "ask"))
      .toBe("Amount is not added up: “about 5” in row 6, “see Bo” in row 7 and 1 more cell are no numbers like the others. Change them, then ask again.");
  });
  it("says so of two currencies in one column", async () => {
    expect(await why("total amount", "$10", "€20", "$30", "€40")).toBe("Amount is not added up: it has $ and € in one column. Keep one currency in it, then ask again.");
  });
  it("says nothing of a column that can be added up, of words, of codes, or when no figure was asked for", async () => {
    expect(await why("total amount", "10", "20", "30", "40")).toBeNull();
    expect(await why("total amount", "red", "12 blue", "3", "4", "green", "white")).toBeNull();
    expect(await why("rows for each kind", "10", "20", "30", "40", "unpaid")).toBeNull();
    const codes = await csv("Kind,Room no\nA,12\nB,14\nA,15\nB,19\n");
    expect(unadded(codes, "total room no")).toBeNull();
  });
});

describe("the whole table", () => {
  it("finds rows and columns with nothing in them", async () => {
    const s = await csv("Name,Fax,Town\nLin,,Pune\nBo,,Salem\n\u00a0,\u00a0,\u00a0\nCy,,Erode\n"), list = await look(s);
    expect(list.map((f) => [say.title(f), fixOf(f, atFirst(f))])).toEqual([["2 cells have extra spaces", expect.anything()], ["1 row is empty", { is: "rows", rows: [2] }], ["“Fax” is empty", { is: "columns", columns: [1] }]]);
  });
  it("says nothing of a tidy one", async () => {
    expect(await titles(await csv("Date,Shop,Cost\n2026-04-03,Aldi,2\n2026-04-04,Spar,3\n2026-04-05,Aldi,2.50\n"))).toEqual([]);
    expect(await titles(await csv("Name\n"))).toEqual([]);
  });
  it("shows some of the cells it would change, one of each kind first", async () => {
    const s = await column("Kind", [...times(3, "Food"), "food", "food", "FOOD"]), [f] = await only(s, "spelling");
    expect(examples(f, atFirst(f), 2)).toEqual([{ row: 3, column: 1, from: "food", to: "Food" }, { row: 5, column: 1, from: "FOOD", to: "Food" }]);
  });
  it("finds nothing more once everything was put right", async () => {
    let s = await csv(`Kind,Cost,When\n${times(3, "Food,450,2026-04-03\n", "Rent,12.50,2026-04-04\n").map((l, i) => l.replace("\n", `0${i + 1}\n`).replace(/(\d{4}-\d\d)-\d\d0(\d)/, "$1-0$2")).join("")}food ,"1,200",7 Apr 2026\nRENT ,₹3,8/13/2026\n`);
    for (let turn = 0; turn < 9; turn++) { const [f] = await look(s); if (!f) break; s = fixed(s, f); }
    expect(await titles(s)).toEqual([]);
    expect([cells(s, 0).slice(-2), cells(s, 1).slice(-2), cells(s, 2).slice(-2)]).toEqual([["Food", "Rent"], ["1200", "3"], ["2026-04-07", "2026-08-13"]]);
  });
  it("takes any text for text, however odd", async () => {
    const odd = ["<img src=x onerror=alert(1)>", "=1+1", "__proto__", "constructor", "\u0001a", "((((", "a".repeat(5000), "💸 rent", "\ud800", "١٬٢٠٠٫٥"], s = await csv(`Kind,Cost\n${odd.map((o) => `"${o}","${o}"`).join("\n")}\n`);
    for (const f of await look(s)) { expect(say.title(f)).toBeTruthy(); expect(say.button(f, atFirst(f))).toBeTruthy(); }
  });
  it("looks at 40,000 rows in short turns, one after the other", async () => {
    const s = await csv(`Id,Kind,Cost\n${Array.from({ length: 40_000 }, (_, i) => `o${i},${i % 5 ? "Food" : "food "},${i % 3 ? i : `"1,${100 + (i % 900)}"`}`).join("\n")}`);
    let turns = 0, on = true;
    const tick = (): void => { turns++; if (on) setImmediate(tick); };
    setImmediate(tick);
    const list = await look(s);
    on = false;
    expect(list.map((f) => f.what)).toEqual(["spelling", "numbers"]);
    expect(turns).toBeGreaterThan(3);
  });
  it("can be stopped", async () => {
    const stop = new AbortController(), s = await column("Kind", ["a", "b"]);
    stop.abort();
    await expect(look(s, { signal: stop.signal })).rejects.toMatchObject({ code: "stopped" });
  });
});
