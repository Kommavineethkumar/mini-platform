// What Builder is handed for a note ("Make an app from this…"): its words, its list or its one table, and the way back.
import { describe, expect, it } from "vitest";
import { makeAppRequest } from "@mini/sdk";
import { makeAppFrom } from "../src/makeAppFrom";
import { opensAgain } from "../src/makeAppThis";

const types = (text: string) => makeAppFrom(text).table?.columns.map((c) => c.type);

describe("the words of a note", () => {
  it("go without the title line, with the way back by id alone", () => {
    expect(makeAppFrom("# Trip plan\n\nWe leave on Friday.\n\n- One thing", "n_1")).toEqual({ kind: "note", title: "Trip plan", text: "We leave on Friday.\n\n- One thing", back: { view: "main", params: { noteId: "n_1" } } });
  });
  it("carry no way back when Notes could not open it again", () => {
    expect(makeAppFrom("Plan\nwords")).toEqual({ kind: "note", title: "Plan", text: "words" });
  });
  it("send no text for a note that is only a title, and read the title as plain words", () => {
    expect(makeAppFrom("## **Plan** for [May](https://a.example)")).toEqual({ kind: "note", title: "Plan for May" });
  });
  it("keep a first line that says more than the title, or that starts a quote or code", () => {
    const long = `${"word ".repeat(40)}end`;
    expect(makeAppFrom(long).text).toBe(long);
    expect(makeAppFrom("> one\n> two").text).toBe("> one\n> two");
    expect(makeAppFrom("```js\n- a\n- b\n```")).toMatchObject({ text: "```js\n- a\n- b\n```" });
    expect(makeAppFrom("```js\n- a\n- b\n```").list).toBeUndefined();
  });
  it("name an empty title through the SDK", () => {
    expect(makeAppRequest(makeAppFrom("---")).data.title).toBe("Untitled note");
  });
});

describe("a note that is a list", () => {
  it("sends its items, ticked or not, and `done` only for a checkbox", () => {
    const made = makeAppFrom("# Packing\n\n## Clothes\n- [ ] **Socks**\n- [x] Coat\n\n## Other\n1. Call [the hotel](https://a.example)\n* Passport\n- [ ] ");
    expect(made.list).toEqual([{ text: "Socks", done: false }, { text: "Coat", done: true }, { text: "Call the hotel" }, { text: "Passport" }]);
    expect(made.text).toContain("## Clothes");
  });
  it("keeps the first item when the note has no title of its own", () => {
    const made = makeAppFrom("- [ ] Milk\n- [x] Eggs");
    expect(made).toMatchObject({ title: "Milk", list: [{ text: "Milk", done: false }, { text: "Eggs", done: true }] });
  });
  it("is no list with one item, or when most of the note is words", () => {
    expect(makeAppFrom("Plan\n- one").list).toBeUndefined();
    expect(makeAppFrom("Plan\nwords\nmore words\n- one\n- two").list).toBeUndefined();
    expect(makeAppFrom("Plan\nwords\n- one\n- two").list).toHaveLength(2);
    expect(makeAppFrom("Plan\n\n- - -\n\n* * *").list).toBeUndefined();
  });
});

describe("a note that is a table", () => {
  const TASKS = "# Tasks\n\nWho does what.\n\n| Task | Hours | Due | Done | Page | Owner | Status |\n|---|--:|---|:-:|---|---|---|\n| Paint | 3 | 2026-01-05 | yes | https://a.example/1 | a@b.example | Open |\n| Sand \\| wax | 1,200.5 | 2026-02-06 | no | [Site](https://a.example/2) | c@b.example | **Open** |\n| Clean | - | 2026-03-07 | yes | | d@b.example | Closed |\n| | | | | | | |\n";
  it("sends typed columns, the rows as shown and how many there are, and the words around it", () => {
    const made = makeAppFrom(TASKS, "n_1");
    expect(made.table).toEqual({
      columns: [{ name: "Task", type: "text" }, { name: "Hours", type: "number" }, { name: "Due", type: "date" }, { name: "Done", type: "yesno" }, { name: "Page", type: "link" }, { name: "Owner", type: "email" }, { name: "Status", type: "choice", choices: ["Open", "Closed"] }],
      rows: [["Paint", "3", "2026-01-05", "yes", "https://a.example/1", "a@b.example", "Open"], ["Sand | wax", "1,200.5", "2026-02-06", "no", "Site", "c@b.example", "Open"], ["Clean", "-", "2026-03-07", "yes", "", "d@b.example", "Closed"]],
      count: 3,
    });
    expect(made.text).toBe("Who does what.");
    expect(made.list).toBeUndefined();
  });
  it("counts every row, though the SDK sends the first few", () => {
    const rows = Array.from({ length: 12 }, (_, i) => `| Thing ${i} | ${i} |`).join("\r\n");
    const { data } = makeAppRequest(makeAppFrom(`Stock\r\n| Name | Left |\r\n| --- | --- |\r\n${rows}`));
    expect(data.title).toBe("Stock");
    expect(data.table?.count).toBe(12);
    expect(data.table?.rows).toHaveLength(5);
    expect(data.text).toBeUndefined();
  });
  it("is still the table when it has no title over it", () => {
    for (const text of ["| Name | Due |\n|---|---|\n| A | 5 Jan |", "Name | Due\n---|---\nA | 5 Jan"]) expect(makeAppFrom(text).table).toMatchObject({ columns: [{ name: "Name" }, { name: "Due", type: "date" }], count: 1 });
    expect(makeAppFrom("| Name | Due |\n|---|---|\n| A | 5 Jan |").title).toBe("Name, Due");
  });
  it("guesses a type only when every cell is one", () => {
    const col = (...cells: string[]) => types(`T\n| A | B |\n|---|---|\n${cells.map((c, i) => `| row ${i} | ${c} |`).join("\n")}`)?.[1];
    expect(col("$5", "₹1,200", "12.5%", "-3")).toBe("number");
    expect(col("5", "five")).toBe("text");
    expect(col("007", "012")).toBe("text");
    expect(col("+1 555 0100", "+1 555 0101")).toBe("text");
    expect(col("Jan 5, 2026", "Mon 6 Feb", "7/3/2026")).toBe("date");
    expect(col("May be", "Mark")).toBe("text");
    expect(col("x", "", "x")).toBe("yesno");
    expect(col("Red", "Blue")).toBe("text");
    expect(col("", "")).toBe("text");
    expect(col("a", "b", "c", "d", "e", "f", "g", "h", "i", "a")).toBe("text");
  });
  it("is not one with two tables, in code, or when the note is mostly words", () => {
    const table = "| A | B |\n|---|---|\n| 1 | 2 |";
    expect(makeAppFrom(`T\n${table}\n\n${table}`).table).toBeUndefined();
    expect(makeAppFrom(`T\n\`\`\`\n${table}\n\`\`\``).table).toBeUndefined();
    const wordy = makeAppFrom(`T\none\ntwo\nthree\nfour\n\n${table}`);
    expect(wordy.table).toBeUndefined();
    expect(wordy.text).toContain("| 1 | 2 |");
  });
});

it("knows which notes Notes opens again by id", () => {
  expect(opensAgain({ inRoom: false, team: false, personalCopy: false })).toBe(true);
  expect(opensAgain({ inRoom: true, team: true, personalCopy: false })).toBe(true);
  expect(opensAgain({ inRoom: true, team: true, personalCopy: true })).toBe(false);
  expect(opensAgain({ inRoom: true, team: false, personalCopy: true })).toBe(false);
  expect(opensAgain({ inRoom: false, team: true, personalCopy: false })).toBe(false);
});
