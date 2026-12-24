// A frame or a board as a table, read back and brought up to date (copyTable.ts, copyBoard.ts): what is written, what is read out of files
// people have gone on working in, that an edit touches only its own cells, and the whole way round on real boards and real CSV.
import { describe, expect, it } from "vitest";
import { openTable } from "../../../ui/tables/src/file/index";
import { boardOps, holdsBesides, readBoardWords } from "../src/copyBoard";
import type { CopyColumns, CopyLine } from "../src/copies";
import { compareTable, editTable, guard, nextLines, overSticky, partsIn, PLAIN_COLUMNS, readTable, sameInTable, unguard, writeTable, type TableRead } from "../src/copyTable";
import { boardEdits, changeCount, changeSign, firstPicks, otherEdits, type InStep, type Picks } from "../src/inStep";
import { transact, type BoxShape, type Doc, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";

const id = (s: string) => s as ShapeId;
let pos = 0;
const box = (kind: BoxShape["kind"], x: number, y: number, text: string, more: Partial<BoxShape> & { in?: string } = {}): BoxShape => {
  const { in: parent, ...rest } = more;
  return { kind, parent: { id: parent ? id(parent) : "root", pos: `V${String(++pos).padStart(6, "0")}V` }, x, y, w: 200, h: 120, rot: 0, fill: "accent", stroke: "accent", text, ...rest };
};
const doc = (shapes: Record<string, Shape>): Doc => new Map(Object.entries(shapes).map(([k, v]) => [id(k), v]));
/** A board of two frames and one note on its own. */
const plan = () => doc({
  "f:1": box("frame", 0, 0, "Now", { w: 500, h: 600 }),
  "a:1": box("sticky", 24, 32, "Book the venue\nOwner: Ann\nDue: Friday", { in: "f:1" }),
  "a:2": box("sticky", 248, 32, "Call the caterer\nask about nuts\nOwner: Ben", { in: "f:1" }),
  "a:3": box("text", 24, 200, "Doors open, at nine", { in: "f:1" }),
  "g:1": box("frame", 700, 0, "Later", { w: 500, h: 300 }),
  "b:1": box("sticky", 24, 32, "Thank everyone\nDue: June\nOwner: Ann", { in: "g:1" }),
  "r:1": box("sticky", 1400, 0, "=1+1"),
});
const HEAD = "\ufeffGroup,Note,Owner,Due\r\n";
const PLAN = `${HEAD},'=1+1,,\r\nNow,Book the venue,Ann,Friday\r\nNow,"Call the caterer\nask about nuts",Ben,\r\nNow,"Doors open, at nine",,\r\nLater,Thank everyone,Ann,June\r\n`;
function reading(d: Doc, scope: ShapeId | null, was: readonly CopyLine[] = []) {
  const layout = new Layout(d);
  return { layout, read: readBoardWords({ doc: d, tree: layout.tree, bounds: (s) => layout.bounds(s), sourceOf: () => null, frameName: () => "Frame 2" }, scope, was) };
}
interface Both { lines: CopyLine[]; table: CopyColumns }
const write = (d: Doc, scope: ShapeId | null) => writeTable(reading(d, scope).read.groups, scope);
function look(d: Doc, scope: ShapeId | null, was: Both, text: string) {
  const { layout, read } = reading(d, scope, was.lines), table = readTable(text, was.table, was.lines, scope);
  if (!table) throw new Error("the table does not read");
  return { layout, read, table, step: compareTable(table, { base: was.lines, read, top: scope, holds: (f) => holdsBesides(d, layout.tree, read.items, f) }) };
}
let made = 0;
function bring(d: Doc, scope: ShapeId | null, was: Both, text: string, pick: (s: InStep) => Picks) {
  const l = look(d, scope, was, text), picks = pick(l.step), next = editTable(l.table, otherEdits(l.step, picks));
  const out = boardOps({ doc: d, tree: l.layout.tree, bounds: (s) => l.layout.bounds(s), sourceOf: () => null, scope, edits: boardEdits(l.step, picks), nextId: () => id(`n:${++made}`), over: (a, b) => overSticky(l.table, a, b) });
  return { text: next.text, ops: out.ops, doc: transact(d, out.ops).doc, step: l.step, both: { lines: nextLines(l.step, picks, out.made), table: next.columns } };
}
const all = (s: InStep): Picks => new Map(s.changes.filter((c) => !c.blocked).map((c) => [c.id, c.to ? true : "board"] as const));
const textAt = (d: Doc, s: string) => (d.get(id(s)) as BoxShape | undefined)?.text;
const told = (s: InStep) => s.changes.map((c) => [c.kind, c.to, c.before, c.after]);
const change = (d: Doc, s: string, patch: Partial<BoxShape>) => new Map(d).set(id(s), { ...(d.get(id(s)) as BoxShape), ...patch });
const cells = (t: TableRead) => t.rows.map((r) => r.cells.map((c) => t.text.slice(c.from, c.to)));

describe("What is written", () => {
  it("a row for each line in reading order, with a column for what most stickies name", () => {
    const { text, lines, table } = write(plan(), null);
    expect(text).toBe(PLAN);
    expect(table).toEqual({ words: "Note", group: "Group", parts: [{ name: "Owner", head: "Owner" }, { name: "Due", head: "Due" }] });
    // Both sides are kept in one order, so naming Due first is not a change.
    expect(lines.find((l) => l.shape === "b:1")).toEqual({ shape: "b:1", frame: "g:1", words: "Thank everyone\nOwner: Ann\nDue: June" });
    expect(look(plan(), null, { lines, table }, text).step.changes).toEqual([]);
  });

  it("one frame has no Group column until a frame stands in it", () => {
    const { text, lines, table } = write(plan(), id("g:1"));
    expect([text, table]).toEqual(["\ufeffNote\r\n\"Thank everyone\nDue: June\nOwner: Ann\"\r\n", { words: "Note", group: null, parts: [] }]);
    expect(lines.map((l) => l.shape)).toEqual(["g:1", "b:1"]);
  });

  it("names become columns only when at least three stickies, and half of them, carry one that comes back", () => {
    const with_ = (n: number) => Array.from({ length: n }, (_, i) => `Task ${i}\nOwner: P${i}`);
    expect(partsIn(with_(3))).toEqual(["Owner"]);
    expect(partsIn(with_(2))).toEqual([]);
    expect(partsIn([...with_(3), "a", "b", "c"])).toEqual(["Owner"]);
    expect(partsIn([...with_(3), "a", "b", "c", "d"])).toEqual([]);
    // Each name once; an address, a time, a first row and the table's own headings are not parts.
    expect(partsIn(["a\nOne: 1", "b\nTwo: 2", "c\nThree: 3"])).toEqual([]);
    expect(partsIn(["Owner: Ann", "Owner: Ben", "Owner: Cy"])).toEqual([]);
    expect(partsIn(["a\nhttps://x.y\nat 9:30\nNote: x", "b\nhttps://x.z\nat 9:30\nNote: y", "c\nhttps://x.y\nat 9:30\ngroup: z"])).toEqual([]);
    expect(partsIn(["a\nOwner: 1\nowner: 1", "b\nOwner: 2\nowner: 1", "c\nOwner: 2"])).toEqual(["Owner"]);
    const many = Array.from({ length: 20 }, (_, i) => `N${i}: v`).join("\n");
    expect(partsIn([`a\n${many}`, `b\n${many}`, `c\n${many}`])).toHaveLength(12);
  });

  it("what looks like a formula cannot run, a plain number stays one, and all of it reads back", () => {
    const odd = ["=1+1", "+1", "-1.5%", "@you", "- one", "-2+3+cmd|' /C calc'!A0", "+44 20 7946", "'=quoted", "''=twice", "' =spaced", "'tis", "a,b", "a;b", "a\tb", "say \"hi\"", "\"", "\"quoted\"", "Big\nsmall\n\nafter", "日本語", "x|y", "＝1", "sep=;", "Note", "Group", "Owner: Ann", "a\r\nb"];
    for (const w of odd) expect(unguard(guard(w)), w).toBe(w);
    expect(odd.filter((w) => guard(w) !== w)).toEqual(["=1+1", "@you", "- one", "-2+3+cmd|' /C calc'!A0", "+44 20 7946", "'=quoted", "''=twice", "' =spaced", "＝1"]);
    const d = doc({ "f:1": box("frame", 0, 0, "=Odd"), ...Object.fromEntries(odd.map((w, i) => [`o:${i}`, box("sticky", 20, 150 * i, w, { in: "f:1" })])) });
    for (const scope of [null, id("f:1")]) {
      const { text, lines, table } = write(d, scope), t = look(d, scope, { lines, table }, text);
      expect(told(t.step)).toEqual([]);
      expect(lines).toHaveLength(odd.length + 1);
      for (const row of cells(t.table)) for (const c of row) expect(c.replace(/^"/, "")).not.toMatch(/^[=@＝]/);
    }
  });

  it("two frames of one name stay two, whichever is read first", () => {
    const d = doc({ "f:1": box("frame", 0, 0, "Ideas"), "a:1": box("sticky", 0, 0, "One", { in: "f:1" }), "f:2": box("frame", 900, 0, "Ideas"), "a:2": box("sticky", 0, 0, "Two", { in: "f:2" }) });
    const was = write(d, null);
    expect(was.text).toBe("\ufeffGroup,Note\r\nIdeas,One\r\nIdeas (2),Two\r\n");
    expect(look(change(d, "f:2", { x: -900 }), null, was, was.text).step.changes).toEqual([]);
  });

  it("an empty frame has no row and is not a change", () => {
    const d = new Map(plan()).set(id("e:1"), box("frame", 0, 900, "Someday")), was = write(d, null);
    expect(was.text).toBe(PLAN);
    expect(look(d, null, was, was.text).step.changes).toEqual([]);
  });

  it("Tables reads the same cells out of it", async () => {
    const file = await openTable(new TextEncoder().encode(PLAN), "Plan.csv"), sheet = await file.sheet(0);
    expect(sheet.columns.map((c) => c.name)).toEqual(["Group", "Note", "Owner", "Due"]);
    expect(Array.from({ length: sheet.rows }, (_, r) => sheet.columns.map((_, c) => sheet.text(r, c)))).toEqual([["", "'=1+1", "", ""], ["Now", "Book the venue", "Ann", "Friday"], ["Now", "Call the caterer\nask about nuts", "Ben", ""], ["Now", "Doors open, at nine", "", ""], ["Later", "Thank everyone", "Ann", "June"]]);
    // And what a person types there is read here.
    const saved = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await file.save([{ sheet: 0, cells: [{ row: 1, col: 1, text: "Book the \"big\" venue, now" }, { row: 5, col: 1, text: "New one" }, { row: 5, col: 0, text: "Later" }] }]));
    expect(told(look(plan(), null, write(plan(), null), saved).step)).toEqual([["changed", "board", "Book the venue\nOwner: Ann\nDue: Friday", "Book the \"big\" venue, now\nOwner: Ann\nDue: Friday"], ["new", "board", "", "New one"]]);
  });
});

describe("What people do to the file", () => {
  const was = () => write(plan(), null);
  const steps = (text: string) => look(plan(), null, was(), text).step;

  it("sorting it, moving columns, another separator, other line ends, no mark, quotes everywhere: no change", () => {
    const [head = "", ...rows] = PLAN.split("\r\n").filter(Boolean);
    expect(steps([head, ...rows.reverse()].join("\r\n")).changes).toEqual([]);
    expect(steps(PLAN.slice(1).replace(/\r\n/g, "\n").trimEnd()).changes).toEqual([]);
    expect(steps("Due;Owner;Price;Note;Group\nFriday;Ann;12;Book the venue;Now\n;Ben;;\"Call the caterer\nask about nuts\";Now\n;;;Doors open, at nine;Now\nJune;Ann;;Thank everyone;Later\n;;;'=1+1;").changes).toEqual([]);
    expect(steps(PLAN.replace(/,/g, "\t").replace("Doors open\t at nine", "Doors open, at nine")).changes).toEqual([]);
    expect(steps(`sep=,\r\n${PLAN.slice(1)}`).changes).toEqual([]);
    expect(steps(`Our plan,,,\r\n,,,\r\n${PLAN.slice(1)}`).changes).toEqual([]);
    expect(steps(PLAN.replace("Now,Book the venue,Ann,Friday", '"Now","Book the venue","Ann","Friday"').replace("Group,Note", " group ,NOTE")).changes).toEqual([]);
  });

  it("a column and rows of their own are left alone; a row with no words is no line", () => {
    const text = PLAN.replace("Owner,Due\r\n", "Owner,Due,Price\r\n").replace("Ann,Friday", "Ann,Friday,120").concat("Later,,Ann,,7\r\n,,,,\r\n\r\n");
    expect(steps(text).changes).toEqual([]);
    const moved = change(plan(), "a:1", { text: "Book the hall\nOwner: Ann\nDue: Monday" });
    expect(bring(moved, null, was(), text, firstPicks).text).toBe(text.replace("Book the venue,Ann,Friday,120", "Book the hall,Ann,Monday,120"));
  });

  it("a renamed column is known by what is under it, and keeps its new heading", () => {
    const text = PLAN.replace("Group,Note,Owner,Due", "Stage,What to do,Who,Due");
    expect(steps(text).changes).toEqual([]);
    const r = bring(change(plan(), "a:1", { text: "Book the venue\nOwner: Cy\nDue: Friday" }), null, was(), text, firstPicks);
    expect(r.text).toBe(text.replace("venue,Ann", "venue,Cy"));
    expect(r.both.table).toEqual({ words: "What to do", group: "Stage", parts: [{ name: "Owner", head: "Who" }, { name: "Due", head: "Due" }] });
    expect(look(r.doc, null, r.both, r.text).step.changes).toEqual([]);
  });

  it("a column taken away changes nothing on the board, now or later", () => {
    const rows = [["Note", "Owner"], ["'=1+1", ""], ["Book the venue", "Ann"], ['"Call the caterer\nask about nuts"', "Ben"], ['"Doors open, at nine"', ""], ["Thank everyone", "Ann"]].map((r) => r.join(",")).join("\r\n");
    expect(steps(rows).changes).toEqual([]);
    // A new line and a changed one go over without what the file no longer says; the sticky keeps its own.
    const d = change(new Map(plan()).set(id("b:2"), box("sticky", 248, 32, "Rest", { in: "g:1" })), "a:1", { text: "Book the hall\nOwner: Ann\nDue: Friday" });
    const r = bring(d, null, was(), rows.replace("Thank everyone,Ann", "Thank them all,Ann"), all);
    expect(r.text).toBe(rows.replace("Book the venue", "Book the hall").replace("Thank everyone,Ann", "Thank them all,Ann\r\nRest,"));
    expect(textAt(r.doc, "b:1")).toBe("Thank them all\nDue: June\nOwner: Ann");
    expect(look(r.doc, null, r.both, r.text).step.changes).toEqual([]);
    // Moved between frames on the board, there is no cell to say it in.
    expect(look(change(r.doc, "b:2", { parent: { id: id("f:1"), pos: "Z" } }), null, r.both, r.text).step.changes).toEqual([]);
  });

  it("without its words, or its headings, it cannot be compared and does not guess", () => {
    const w = was(), read = (text: string) => readTable(text, w.table, w.lines, null);
    expect(read("Group,Owner,Due\r\nNow,Ann,Friday\r\n")).toBeNull();
    expect(read("")).toBeNull();
    expect(read("\r\n\r\n")).toBeNull();
    expect(read("Something else entirely")).toBeNull();
    // The heading row deleted: the first row of words is not taken for headings.
    expect(read(PLAN.slice(HEAD.length))).toBeNull();
    // Emptied, headings and all rows but one kept.
    expect(changeCount(steps(HEAD))).toBe(7);
    expect(firstPicks(steps(HEAD)).size).toBe(0);
  });

  it("a group no frame has is a new frame, a renamed one renames it, an emptied one goes only when it is ticked", () => {
    const r = bring(plan(), null, was(), PLAN.replace("Later,", "Afterwards,").concat("Money,Ask for a quote,,\r\n"), firstPicks);
    expect(textAt(r.doc, "g:1")).toBe("Afterwards");
    const frame = [...r.doc.entries()].find(([, s]) => (s as BoxShape).text === "Money");
    expect(frame?.[1].kind).toBe("frame");
    expect([...r.doc.values()].find((s) => (s as BoxShape).text === "Ask for a quote")?.parent.id).toBe(frame?.[0]);
    expect(look(r.doc, null, r.both, r.text).step.changes).toEqual([]);

    const moved = bring(plan(), null, was(), PLAN.replace("Later,", "Now,"), firstPicks);
    expect(moved.doc.get(id("b:1"))?.parent.id).toBe("f:1");
    // The frame that is empty now stays, and is not told of again and again.
    expect(moved.doc.has(id("g:1"))).toBe(true);
    expect(look(moved.doc, null, moved.both, moved.text).step.changes).toEqual([]);

    const gone = PLAN.slice(0, PLAN.indexOf("Later,"));
    expect(bring(plan(), null, was(), gone, firstPicks).ops).toEqual([]);
    expect(["g:1", "b:1"].some((k) => bring(plan(), null, was(), gone, all).doc.has(id(k)))).toBe(false);
  });

  it("the same row twice is two lines", () => {
    const d = doc({ "a:1": box("sticky", 0, 0, "Call"), "a:2": box("sticky", 0, 200, "Call"), "a:3": box("sticky", 0, 400, "Rest") }), w = write(d, null);
    expect(told(look(d, null, w, "Note\nCall\nCall\nCall\nRest").step)).toEqual([["new", "board", "", "Call"]]);
    expect(told(look(d, null, w, "Note\nCall\nRest").step)).toEqual([["gone", "board", "Call", ""]]);
  });

  it("another case or a space more in a cell is what the person wrote; a break in a column of its own is a space", () => {
    expect(told(steps(PLAN.replace("venue,Ann", "venue,  Ann ").replace("everyone,Ann", 'everyone,"Ann\nand Ben"')))).toEqual([["changed", "board", "Thank everyone\nOwner: Ann\nDue: June", "Thank everyone\nOwner: Ann and Ben\nDue: June"]]);
  });
});

describe("Changing the file", () => {
  // A person's own file by now: another separator, a column in between, quotes, a comment row, no break at the end.
  const MINE = "Group;Price;Note;Owner;Due\n\"Now\";1,50;\"Book the venue\";Ann;Friday\n\nNow;;\"Call the caterer\nask about nuts\";Ben;;;a remark\nNow;;Doors open, at nine\nLater;  9 ;Thank everyone;Ann;June\n;;'=1+1";
  const was = () => write(plan(), null);

  it("nothing chosen, nothing written", () => {
    expect(look(plan(), null, was(), MINE).step.changes).toEqual([]);
    expect(bring(change(plan(), "a:1", { text: "x" }), null, was(), MINE, () => new Map()).text).toBe(MINE);
  });

  it("replaces only the cells that say something else", () => {
    const now = (d: Doc) => bring(d, null, was(), MINE, all).text;
    expect(now(change(plan(), "a:1", { text: "Book the venue\nOwner: Ann; Cy\nDue: Friday" }))).toBe(MINE.replace("Ann;Friday", '"Ann; Cy";Friday'));
    expect(now(change(plan(), "a:2", { text: "Call the caterer\nask about \"nuts\"\nOwner: Ben" }))).toBe(MINE.replace("nuts", '""nuts""'));
    // A row too short to have the cell gets it.
    expect(now(change(plan(), "a:3", { text: "Doors open, at nine\nDue: Today" }))).toBe(MINE.replace("at nine", "at nine;;Today"));
    expect(now(change(plan(), "a:1", { text: "Book the venue" }))).toBe(MINE.replace("Ann;Friday", ";"));
    expect(now(change(plan(), "g:1", { text: "=Soon" }))).toBe(MINE.replace("Later", "'=Soon"));
    expect(now(change(plan(), "a:3", { parent: { id: id("g:1"), pos: "Z" } }))).toBe(MINE.replace("Now;;Doors", "Later;;Doors"));
  });

  it("a new row goes after its neighbour, a removed one takes its whole row, and the end stays as it was", () => {
    const more = new Map(plan()).set(id("a:4"), box("sticky", 24, 100, "Print badges\nDue: Monday", { in: "f:1", w: 100 })).set(id("r:2"), box("sticky", 1400, 300, "Last"));
    expect(bring(more, null, was(), MINE, all).text).toBe(`${MINE.replace("\nNow;;Doors", "\nNow;;Print badges;;Monday\nNow;;Doors")}\n;;Last;;`);
    const less = new Map(plan());
    for (const k of ["a:2", "r:1"]) less.delete(id(k));
    expect(bring(less, null, was(), MINE, all).text).toBe(MINE.replace(/Now;;"Call[\s\S]*?a remark\n/, "").replace(/\n;;'=1\+1$/, ""));
    // Not ticked by itself.
    expect(bring(less, null, was(), MINE, firstPicks).text).toBe(MINE);
  });

  it("the first frame inside gives the table a Group column, after every other", () => {
    const d = plan(), w = write(d, id("f:1")), { text } = w;
    const e = new Map(d).set(id("h:1"), box("frame", 24, 400, "Shortlist", { in: "f:1" })).set(id("h:2"), box("sticky", 10, 10, "Old mill", { in: "h:1" }));
    const r = bring(e, id("f:1"), w, text.replace("\r\n", ",Group\r\n"), all);
    // "Group" is a column of their own here, so ours is the next name.
    expect(r.text).toBe(`${text.replace("\r\n", ",Group,Group 2\r\n")}Old mill,,Shortlist\r\n`);
    expect(r.both.table.group).toBe("Group 2");
    expect(look(r.doc, id("f:1"), r.both, r.text).step.changes).toEqual([]);
  });

  it("a cell that says a part among its words is put right once, not twice", () => {
    const text = PLAN.replace("Doors open, at nine\",,", "Doors open\nOwner: Cy\",,"), r = bring(plan(), null, was(), text, firstPicks);
    expect(textAt(r.doc, "a:3")).toBe("Doors open\nOwner: Cy");
    const next = bring(change(r.doc, "a:3", { text: "Doors open\nOwner: Dee" }), null, r.both, text, firstPicks);
    expect(next.text).toBe(PLAN.replace("\"Doors open, at nine\",,", "\"Doors open\",Dee,"));
    expect(look(next.doc, null, next.both, next.text).step.changes).toEqual([]);
  });

  it("a sticky keeps the order and the empty rows it was written with", () => {
    const w = was(), t = readTable(PLAN, w.table, w.lines, null) as TableRead;
    expect(overSticky(t, "Title\nDue: June\n\nmore\nOwner:  Ann", "Title\nmore\nOwner: Ann\nDue: July")).toBe("Title\nDue: July\n\nmore\nOwner:  Ann");
    expect(overSticky(t, "Title\nDue: June", "New title\nOwner: Ann")).toBe("New title\nOwner: Ann");
    expect(overSticky(t, "**Title**", "**Title** two\n- [ ] x")).toBe("**Title** two\n- [ ] x");
    expect(overSticky(t, "", "A")).toBe("A");
  });
});

describe("The whole way round", () => {
  it("over many made-up boards and files: both sides end the same, and a person's own cells are untouched", () => {
    let a = 11;
    const rnd = (n: number) => { a = (Math.imul(a, 1103515245) + 12345) >>> 0; return Math.floor((a / 4294967296) * n); };
    const W = "venue,band;badge|in\"voice|=slides|coffee, signs|'photos|- budget|sur;vey|stage\tlights|日本|a\"\"b".split("|"), word = () => W[rnd(W.length)] ?? "", say = () => Array.from({ length: 1 + rnd(4) }, word).join(" ");
    const sticky = () => `${say()}${rnd(3) ? "" : `\n${say()}`}${rnd(4) ? `\nOwner: ${word()}` : ""}${rnd(3) ? "" : `\nDue: ${rnd(28)} May`}${rnd(6) ? "" : `\nOwner: ${word()}`}`;
    let withParts = 0, changed = 0;
    for (let seed = 0; seed < 500; seed++) {
      const shapes: Record<string, Shape> = { "f:1": box("frame", 0, 0, say(), { w: 500, h: 900 }), "f:2": box("frame", 600, 0, rnd(5) ? say() : "Same", { w: 500, h: 900 }), "f:3": box("frame", 1200, 0, "Same", { w: 500, h: 900 }) };
      for (let i = 0; i < 9; i++) shapes[`s:${i}`] = box(rnd(4) ? "sticky" : "text", 24, 150 * i, sticky(), i % 4 ? { in: `f:${i % 4}` } : { x: 1900 });
      const d = doc(shapes), scope = seed % 3 ? null : id("f:1"), first = write(d, scope), was: Both = first, now = new Map(d);
      if (first.table.parts.length) withParts++;
      expect(look(d, scope, was, first.text).step.changes, `seed ${seed}`).toEqual([]);

      // The file, as a person leaves it: cells changed, rows sorted, added and taken away, a column of their own, another separator.
      const t = readTable(first.text, first.table, first.lines, scope) as TableRead, raw = (c: string) => (/^"[\s\S]*"$/.test(c) ? c.slice(1, -1).replaceAll('""', '"') : c);
      let rows = cells(t).map((r) => r.map(raw));
      const wide = rows[0]?.length ?? 1, at = first.table.group ? 1 : 0;
      for (let k = rnd(5); k > 0; k--) {
        const i = 1 + rnd(Math.max(1, rows.length - 1)), row = rows[i];
        if (!row) continue;
        switch (rnd(6)) {
          case 0: row[at] = `${row[at] ?? ""} ${word()}`; break;
          case 1: if (at) row[0] = rnd(2) ? "New group" : rows[1]?.[0] ?? ""; break;
          case 2: rows.splice(i, 0, Array.from({ length: wide }, (_, c) => (c === at ? guard(say()) : ""))); break;
          case 3: rows.splice(i, 1); break;
          case 4: if (wide > at + 1) row[at + 1] = word(); break;
          default: rows = [rows[0] ?? [], ...rows.slice(1).reverse()];
        }
      }
      const theirs = rows.map((r, i) => [`own ${i}, "x"`, ...r]), order = seed % 2 ? theirs : theirs.map((r) => [...r].reverse()), delim = [",", ";", "\t"][seed % 3] ?? ",", eol = seed % 5 ? "\r\n" : "\n";
      const text = `${seed % 4 ? "\ufeff" : ""}${order.map((r) => r.map((c) => (rnd(3) && !/[",;\t\n|]|^\s|\s$/.test(c) ? c : `"${c.replaceAll('"', '""')}"`)).join(delim)).join(eol)}${seed % 7 ? eol : ""}`;

      for (let k = rnd(4); k > 0; k--) {
        const s = id(`s:${rnd(9)}`), old = now.get(s) as BoxShape | undefined;
        if (!old) continue;
        switch (rnd(5)) {
          case 0: now.set(s, { ...old, text: `${old.text} ${word()}` }); break;
          case 1: now.delete(s); break;
          case 2: now.set(s, { ...old, parent: { ...old.parent, id: id(`f:${1 + rnd(3)}`) } }); break;
          case 3: now.set(s, { ...old, text: sticky() }); break;
          default: now.set(id(`t:${k}`), box("sticky", 260, 140 * rnd(9), sticky(), { in: `f:${1 + rnd(3)}` }));
        }
      }
      const r = bring(now, scope, was, text, all), again = look(r.doc, scope, r.both, r.text), say_ = `seed ${seed}\n${text}\n=====\n${r.text}`;
      if (r.step.changes.length) changed++;
      expect(again.step.changes.map(changeSign), say_).toEqual([]);
      // Every row a person's own cell stood in still has it, to the letter.
      const own = (s: string) => new Set(s.match(/"own \d+, ""x"""/g) ?? []), left = own(r.text), before = own(text), gone = r.step.changes.filter((c) => c.kind === "gone" && c.to === "other").length;
      expect([...left].every((o) => before.has(o)), say_).toBe(true);
      expect(before.size - left.size, say_).toBe(gone);
      expect(r.text.startsWith("\ufeff")).toBe(text.startsWith("\ufeff"));
      expect(r.text.endsWith("\n"), say_).toBe(text.endsWith("\n"));
      // The board and the file hold the same words.
      const b = reading(r.doc, scope).read.lines.filter((l) => l.shape !== l.frame).map((l) => sameInTable(l.words).split("\n").sort().join("\n")).sort(), f = again.step.inner.other.map((l) => sameInTable(l.words).split("\n").sort().join("\n")).sort();
      expect(b, say_).toEqual(f);
      const none = bring(now, scope, was, text, () => new Map());
      expect([none.text, none.ops]).toEqual([text, []]);
    }
    // The boards made up here do have columns, and do change.
    expect([withParts > 200, changed > 300]).toEqual([true, true]);
  });

  it("a file nobody can have meant does not break it", () => {
    const w = write(plan(), null);
    for (const text of ["Note", "Note,,,,,,", "\"Note", "Note\n\"never closed\nx", "sep=;\n", ",,,\n,,,", "Note\r\r\rx\r", `Note\n${"x,".repeat(5000)}`, "\ufeff"]) {
      const t = readTable(text, PLAIN_COLUMNS, w.lines, null);
      if (t) { const s = compareTable(t, { base: w.lines, read: reading(plan(), null).read, top: null }); expect(editTable(t, []).text).toBe(text); expect(() => editTable(t, otherEdits(s, all(s)))).not.toThrow(); }
    }
  });
});
