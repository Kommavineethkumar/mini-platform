// A table laid out on a board (tableToBoard.ts, layPlan.ts): which columns are filled in, what would come and what stays, that right after it a
// comparison finds nothing for any CSV a person may have, and that a sticky moved to another frame is a new value in the file and the other
// way round, with every other byte of the file as it was.
import { describe, expect, it } from "vitest";
import { boardOps, holdsBesides, readBoardWords } from "../src/copyBoard";
import { readCopies, type CopyColumns, type CopyLine } from "../src/copies";
import { compareTable, editTable, nextLines, overSticky, readTable } from "../src/copyTable";
import { rowSub, TABLE_WORDS } from "../src/copyWords";
import { boardEdits, changeCount, changeSign, firstPicks, otherEdits, type InStep, type Picks } from "../src/inStep";
import { inPart, LAY_LIMITS, layPlan, planEmpty, planSize } from "../src/layPlan";
import { transact, type BoxShape, type Doc, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { firstChoice, planTable, surveyTable, type TableChoice, type TablePlan } from "../src/tableToBoard";

let made = 0;
const nextId = () => `n:${++made}` as ShapeId;
const survey = (text: string) => { const s = surveyTable(text); if (!s) throw new Error(`nothing to lay out in ${JSON.stringify(text)}`); return s; };
const chosen = (text: string) => { const s = survey(text), c = firstChoice(s), head = (at: number | null) => s.columns.find((x) => x.at === at)?.head ?? null; return [head(c.words), head(c.group)]; };
/** The choice by its headings; without any, the one that is filled in. */
function plan(text: string, words?: string, group: string | null = null, name = "Launch plan"): TablePlan {
  const s = survey(text), at = (head: string | null) => s.columns.find((c) => c.head === head)?.at ?? null;
  const p = planTable(s, name, words === undefined ? firstChoice(s) : { words: at(words) as number, group: at(group) });
  if ("trouble" in p) throw new Error(p.trouble);
  return p;
}
interface Both { frame: ShapeId; lines: CopyLine[]; table: CopyColumns; part?: ShapeId[] }
function lay(p: TablePlan): { doc: Doc; both: Both } {
  const doc: Doc = new Map(), layout = new Layout(doc), laid = layPlan(p, { doc, tree: layout.tree, beside: null, anchor: { x: 0, y: 0 }, nextId });
  return { doc: transact(doc, laid.ops).doc, both: { frame: laid.frame, lines: laid.lines, table: p.table, ...(laid.part ? { part: laid.part } : {}) } };
}
function look(d: Doc, b: Both, text: string) {
  const layout = new Layout(d), read = readBoardWords({ doc: d, tree: layout.tree, bounds: (s) => layout.bounds(s), sourceOf: () => null, frameName: () => "Frame 2" }, b.frame, b.lines), t = readTable(text, b.table, b.lines, b.frame);
  if (!t) throw new Error("the table does not read any more");
  return { layout, t, step: inPart(compareTable(t, { base: b.lines, read, top: b.frame, holds: (f) => holdsBesides(d, layout.tree, read.items, f), crowd: !!b.part }), b.part) };
}
function bring(d: Doc, b: Both, text: string, picks: (s: InStep) => Picks = firstPicks) {
  const { layout, t, step } = look(d, b, text), chose = picks(step), out = boardOps({ doc: d, tree: layout.tree, bounds: (s) => layout.bounds(s), sourceOf: () => null, scope: b.frame, edits: boardEdits(step, chose), nextId, over: (was, next) => overSticky(t, was, next) });
  const edited = editTable(t, otherEdits(step, chose));
  return { doc: transact(d, out.ops).doc, text: edited.text, both: { ...b, lines: nextLines(step, chose, out.made), table: edited.columns }, step };
}
const told = (s: InStep) => s.changes.filter((c) => !c.quiet).map(changeSign);
const boxes = (d: Doc) => [...d].map(([id, s]) => ({ id, s: s as BoxShape }));
const frameOf = (d: Doc, words: string) => { const s = boxes(d).find((b) => b.s.kind === "sticky" && b.s.text?.startsWith(words)); return (d.get(s?.s.parent.id as ShapeId) as BoxShape | undefined)?.text; };
const move = (d: Doc, words: string, to: string): Doc => {
  const s = boxes(d).find((b) => b.s.kind === "sticky" && b.s.text?.split("\n")[0] === words), f = boxes(d).find((b) => b.s.kind === "frame" && b.s.text === to);
  if (!s || !f) throw new Error(`no ${words} or no ${to}`);
  return new Map(d).set(s.id, { ...s.s, parent: { ...s.s.parent, id: f.id } });
};
const hit = (a: BoxShape, b: BoxShape) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
function tidyBoard(d: Doc, why = "") {
  const all = boxes(d);
  for (const { id, s } of all) {
    const parent = d.get(s.parent.id as ShapeId) as BoxShape | undefined;
    if (parent) expect(s.x >= 0 && s.y >= 0 && s.x + s.w <= parent.w && s.y + s.h <= parent.h, `${why}: "${s.text}" hangs out of "${parent.text}"`).toBe(true);
    for (const o of all) if (o.id > id && o.s.parent.id === s.parent.id) expect(hit(s, o.s), `${why}: "${s.text}" covers "${o.s.text}"`).toBe(false);
  }
}

const TASKS = "\ufeffID,Task,Status,Owner,Due\r\n1,Book the venue,To do,Ann,2027-01-04\r\n2,\"Call the caterer, twice\",Doing,Ben,2027-01-05\r\n3,Print the badges,To do,Ann,\r\n4,Send the invites,Done,,2027-01-02\r\n5,Hire a band,,Cy,\r\n";

describe("What is filled in", () => {
  it("the words, and a column with a few short values that come back", () => {
    expect(chosen(TASKS)).toEqual(["Task", "Status"]);
    // A code and a date are not words; Owner comes back too, and Status says how rows are sorted.
    expect(chosen("Key,Created,Owner,Summary,Status\nTASK-1,2027-01-01,Ann,Book the hall,Open\nTASK-2,2 Jan 2027,Ann,Call Ben,Open\nTASK-3,3/1/2027,Ben,Print,Shut\nTASK-4,2027-01-04T10:00:00Z,Ben,Send,Shut\n")).toEqual(["Summary", "Status"]);
    expect(chosen("Name,Team\nAnn,Red\nBen,Red\nCy,Blue\nDee,Blue\n")).toEqual(["Name", "Team"]);
    // What the board writes itself.
    expect(chosen("\ufeffGroup,Note,Owner\r\nNow,Book the venue,Ann\r\nNow,Call,Ben\r\nLater,Thank everyone,Ann\r\n")).toEqual(["Note", "Group"]);
  });
  it("no frames when nothing comes back, when there are more than eight, and for yes and no or numbers", () => {
    expect(chosen("Name,City\nAnn,Oslo\nBen,Rome\nCy,Paris\n")).toEqual(["Name", null]);
    expect(chosen(`Name,City\n${Array.from({ length: 27 }, (_, i) => `Person ${String.fromCharCode(97 + i % 26)}${i},City ${"abcdefghi"[i % 9]}`).join("\n")}\n`)[1]).toBeNull();
    expect(chosen("Item,Paid,Price\nMilk please,yes,3\nEggs please,no,3\nBread please,yes,3\nSalt please,no,4\n")).toEqual(["Item", null]);
    // Under such a heading they are what it is sorted by.
    expect(chosen("Item,Stage\nMilk,1\nEggs,1\nBread,2\nSalt,2\n")).toEqual(["Item", "Stage"]);
  });
  it("a file of numbers, of one column, and one that says the same everywhere still has a first choice", () => {
    expect(chosen("A,B\n1,2\n3,2\n")).toEqual(["A", null]);
    expect(chosen("Shopping\nmilk\neggs\n")).toEqual(["Shopping", null]);
    expect(chosen("What\nsame\nsame\nsame\n")).toEqual(["What", null]);
  });
  it("headings are found under a title, with any separator, and a column that could not be found again is not offered", () => {
    const heads = (text: string) => surveyTable(text)?.columns.map((c) => c.head);
    expect(heads("Our plan;;\n;;\nTask;Status;Price\nBook;Open;1,5\nCall;Open;2,5\n")).toEqual(["Task", "Status", "Price"]);
    expect(heads("sep=|\nTask|Status\nBook|Open\n")).toEqual(["Task", "Status"]);
    expect(heads("Task\tStatus\nBook, or not\tOpen\n")).toEqual(["Task", "Status"]);
    expect(heads("Task,,task,Empty,Owner\nBook,x,y,,Ann\n")).toEqual(["Task", "Owner"]);
    for (const none of ["", "\ufeff", "\n\n", "Task,Status\n", "Task\n\n", ",\n1,2\n"]) expect(heads(none), JSON.stringify(none)).toBeUndefined();
  });
});

describe("What would come", () => {
  it("a frame for each value, the words, and the other columns under them", () => {
    const p = plan(TASKS);
    expect(p).toMatchObject({ title: "Launch plan", notes: 5, left: 0, blank: 0, long: 0, columns: 0, part: false, table: { words: "Task", group: "Status", parts: [{ name: "ID", head: "ID" }, { name: "Owner", head: "Owner" }, { name: "Due", head: "Due" }] } });
    expect(p.groups.map((g) => [g.title, g.lines])).toEqual([
      ["To do", ["Book the venue\nID: 1\nOwner: Ann\nDue: 2027-01-04", "Print the badges\nID: 3\nOwner: Ann"]], ["Doing", ["Call the caterer, twice\nID: 2\nOwner: Ben\nDue: 2027-01-05"]], ["Done", ["Send the invites\nID: 4\nDue: 2027-01-02"]],
    ]);
    // A row with no Status stands in the outer frame.
    expect(p.top.lines).toEqual(["Hire a band\nID: 5\nOwner: Cy"]);
    expect(planSize(p)).toBe(9);
    expect(p.cells[0]).toEqual(["ID", "Task", "Status"]);
    const { doc, both } = lay(p);
    tidyBoard(doc);
    expect(both.lines).toHaveLength(planSize(p));
    // The record reads back, with its columns.
    const copy = { id: "c", board: "b", workspace: "w", frame: both.frame, kind: "table", ref: "Launch plan.csv", title: "Launch plan", at: 1, stamp: "", lines: both.lines, table: both.table };
    expect(readCopies({ v: 1, copies: [copy] })).toEqual([copy]);
  });
  it("four columns at most, none that is empty or holds long texts, and headings a sticky cannot write are made to fit", () => {
    const p = plan(`Task,# Seats,Due: when,Empty,Notes,Four,Five,Six,1\nBook,3,May,,${"long ".repeat(30)},4,5,6,7\nCall,4,June,,x,4,5,6,7\n`, "Task");
    expect(p.table.parts).toEqual([{ name: "Seats", head: "# Seats" }, { name: "Due when", head: "Due: when" }, { name: "Four", head: "Four" }, { name: "Five", head: "Five" }]);
    expect(p.columns).toBe(3);
    expect(p.top.lines[0]).toBe("Book\nSeats: 3\nDue when: May\nFour: 4\nFive: 5");
  });
  it("rows without words and rows too long for a sticky stay in the table", () => {
    const p = plan(`Task,Status\nBook,Open\n,Open\n  ,Shut\n${"w".repeat(401)},Open\n`, "Task", "Status");
    expect(p).toMatchObject({ notes: 1, blank: 2, long: 1, left: 0, part: false });
    expect(planEmpty(plan(`Task\n${"w".repeat(401)}\n`))).toBe(true);
  });
  it("150 rows and 40 frames at most: down the file, and only frames that hold all of theirs count as whole", () => {
    const p = plan(`Task,Status\n${Array.from({ length: 200 }, (_, i) => `Row ${i},${i < 10 ? "First" : i % 2 ? "Odd" : "Even"}`).join("\n")}\n`, "Task", "Status");
    expect(p).toMatchObject({ notes: LAY_LIMITS.notes, left: 50, part: true });
    expect(p.groups.map((g) => [g.title, g.lines.length, g.whole])).toEqual([["First", 10, true], ["Even", 70, false], ["Odd", 70, false]]);
    expect(plan(`Task,City\n${Array.from({ length: 60 }, (_, i) => `Row ${i},C${i}`).join("\n")}\n`, "Task", "City")).toMatchObject({ notes: 40, left: 20, part: true });
  });
  it("more rows than can be kept in step, and headings that cannot be told apart, are said", () => {
    const trouble = (text: string, c: TableChoice) => planTable(survey(text), "T", c);
    expect(trouble(`Task\n${"x\n".repeat(2001)}`, { words: 0, group: null })).toEqual({ trouble: "rows" });
    expect(trouble("Task,Status\nBook,Open\n", { words: 7, group: null })).toEqual({ trouble: "headings" });
    // A title over the table that is the same word as the heading would be taken for the row of headings from then on.
    expect(trouble("Status,,\nTask,Status,Owner\nBook,Open,Ann\n", { words: 1, group: null })).toEqual({ trouble: "headings" });
  });
});

describe("In step from there", () => {
  it("a sticky moved to another frame is a new Status in the file, that one cell and nothing else", () => {
    const { doc, both } = lay(plan(TASKS)), r = bring(move(doc, "Book the venue", "Done"), both, TASKS);
    expect(r.step.changes.map((c) => [c.kind, c.to, c.before, c.after])).toEqual([["moved", "other", "To do", "Done"]]);
    expect(r.text).toBe(TASKS.replace("venue,To do", "venue,Done"));
    expect(look(r.doc, r.both, r.text).step.changes).toEqual([]);
    // Out of every group: the cell is empty.
    const out = bring(move(r.doc, "Book the venue", "Launch plan"), r.both, r.text);
    expect(out.text).toBe(TASKS.replace("venue,To do", "venue,"));
    // And from there into one.
    expect(bring(move(doc, "Hire a band", "Doing"), both, TASKS).text).toBe(TASKS.replace("band,", "band,Doing"));
  });
  it("a Status changed in the file moves its sticky, into a new frame when there is none yet", () => {
    const { doc, both } = lay(plan(TASKS)), theirs = TASKS.replace("venue,To do", "venue,Doing").replace("invites,Done", "invites,Archived"), r = bring(doc, both, theirs);
    expect(changeCount(r.step)).toBe(2);
    expect([frameOf(r.doc, "Book the venue"), frameOf(r.doc, "Send the invites"), r.text]).toEqual(["Doing", "Archived", theirs]);
    expect(look(r.doc, r.both, r.text).step.changes.filter((c) => c.about === "line")).toEqual([]);
    tidyBoard(r.doc);
  });
  it("both at once, a sticky written under the words, a new one, and a frame renamed: each goes to its own cells", () => {
    const { doc, both } = lay(plan(TASKS)), done = boxes(doc).find((b) => b.s.text === "Done") as { id: ShapeId; s: BoxShape };
    const mine = new Map(move(doc, "Print the badges", "Doing")).set(done.id, { ...done.s, text: "Finished" });
    mine.set("x:1" as ShapeId, { ...(boxes(doc).find((b) => b.s.kind === "sticky") as { s: BoxShape }).s, parent: { id: done.id, pos: "z" }, y: 400, text: "Thank everyone\nOwner: Dee" });
    const r = bring(mine, both, TASKS.replace("Ben", "Bo"));
    expect(r.text).toBe(`${TASKS.replace("Ben", "Bo").replace("badges,To do", "badges,Doing").replace("invites,Done", "invites,Finished").replace("4,Send the invites,Finished,,2027-01-02\r\n", "4,Send the invites,Finished,,2027-01-02\r\n,Thank everyone,Finished,Dee,\r\n")}`);
    expect(boxes(r.doc).some((b) => b.s.text === "Call the caterer, twice\nID: 2\nOwner: Bo\nDue: 2027-01-05")).toBe(true);
    expect(look(r.doc, r.both, r.text).step.changes).toEqual([]);
  });
  it("with only the first rows on the board the rest is not told of, and an edited row is not taken for one of them", () => {
    const row = (i: number) => `Seat ${i},${i % 2 ? "Left" : "Right"}`, text = `Seat,Side\n${Array.from({ length: 400 }, (_, i) => row(i + 1)).join("\n")}\n`, p = plan(text, "Seat", "Side"), { doc, both } = lay(p);
    expect(both.part).toEqual([both.frame]);
    const s = look(doc, both, text).step;
    expect([told(s), firstPicks(s).size, s.changes.length]).toEqual([[], 0, 250]);
    expect(rowSub(s.changes[0] as never, TABLE_WORDS)).toContain("In a part of the table that is not on the board");
    // "Seat 12" was edited: said anew it is known by its place, and reworded altogether it is gone, never "Seat 121".
    expect(told(look(doc, both, text.replace("Seat 12,", "Seat 12 by the door,")).step)).toHaveLength(1);
    const gone = look(doc, both, text.replace("Seat 12,", "Piano,")).step.changes.filter((c) => !c.quiet);
    expect(gone.map((c) => [c.kind, c.to, c.before.split("\n")[0], c.tick])).toEqual([["gone", "board", "Seat 12", false]]);
    // The last one laid out, whose place nobody holds from behind.
    expect(look(doc, both, text.replace("Seat 150,", "Piano,")).step.changes.filter((c) => !c.quiet).map((c) => c.kind)).toEqual(["gone"]);
    // A move is still one cell.
    expect(bring(move(doc, "Seat 12", "Left"), both, text).text).toBe(text.replace("Seat 12,Right", "Seat 12,Left"));
  });
});

describe("Over many made-up tables", () => {
  it("nothing differs right after, whatever is chosen; then both sides are edited, and a person's own cells stay byte for byte", () => {
    let a = 29;
    const rnd = (n: number) => { a = (Math.imul(a, 1103515245) + 12345) >>> 0; return Math.floor((a / 4294967296) * n); }, pick = <T,>(list: readonly T[]) => list[rnd(list.length)] as T;
    const WORDS = ["venue", "band", "badge, big", "the \"old\" mill", "=1+1", "- budget", "a;b", "tab\there", "日本", "'quoted", "Owner: Zed", "12", "-3.5", "x\ny", "https://a.b/c", " padded ", "a|b", "Same", "Same"], STATES = ["To do", "Doing", "Done, almost", "\"Later\"", "", "Launch plan", "done"];
    const HEADS = ["Task", "Status", "Owner", "Due date", "Price (€)", "# seats", "a:b", "", "Owner", "Note", "Group", "Very long heading that goes on for more than forty letters"];
    let framed = 0, moved = 0, parts = 0, none = 0, unclear = 0;
    for (let seed = 0; seed < 600; seed++) {
      const wide = 1 + rnd(7), heads = ["Task", ...Array.from({ length: wide - 1 }, () => pick(HEADS))].sort(() => rnd(3) - 1), size = seed % 40 ? rnd(14) : 170, delim = pick([",", ";", "\t", "|"]), eol = pick(["\n", "\r\n"]);
      const state = heads.indexOf("Status"), raw = (c: string) => (/[",;\t|\r\n]|^\s|\s$/.test(c) || !rnd(6) ? `"${c.replaceAll('"', '""')}"` : c);
      const rows = Array.from({ length: size }, (_, i) => heads.map((h, c) => (c === state ? pick(STATES) : h === "Task" ? (rnd(12) ? Array.from({ length: 1 + rnd(3) }, () => pick(WORDS)).join(" ") + (rnd(2) ? ` ${i}` : "") : rnd(2) ? "" : "w ".repeat(210)) : rnd(4) ? pick(WORDS) : "")));
      const text = `${pick(["", "\ufeff", "sep=X"]).replace("sep=X", `sep=${delim}${eol}`)}${[heads, ...rows].map((r) => r.map(raw).join(delim)).join(eol)}${rnd(3) ? eol : ""}`, why = `seed ${seed}\n${text}`;
      const s = surveyTable(text);
      if (!s) { none++; continue; }
      const c = rnd(3) ? firstChoice(s) : { words: pick(s.columns).at, group: rnd(2) ? pick(s.columns).at : null }, choice = c.group === c.words ? { ...c, group: null } : c, p = planTable(s, "Launch plan", choice);
      // A heading that is also a word in the first rows of a file without a separator line may not be told apart; it is said, not guessed.
      if ("trouble" in p) { unclear++; continue; }
      const { doc, both } = lay(p);
      if (p.groups.length) framed++;
      if (p.part) parts++;
      const first = look(doc, both, text);
      expect(told(first.step), why).toEqual([]);
      expect(firstPicks(first.step).size, why).toBe(0);
      expect(editTable(first.t, otherEdits(first.step, firstPicks(first.step))).text, why).toBe(text);
      expect(boxes(doc), why).toHaveLength(planSize(p));
      if (seed % 3 === 0) tidyBoard(doc, why);

      // One sticky moves to another frame, one is reworded; in the file only cells of the board's own columns differ.
      const stickies = boxes(doc).filter((b) => b.s.kind === "sticky"), frames = boxes(doc).filter((b) => b.s.kind === "frame");
      if (!stickies.length) continue;
      const one = pick(stickies), other = pick(stickies), to = pick(frames), now = new Map(doc).set(one.id, { ...one.s, parent: { ...one.s.parent, id: to.id } });
      const was = now.get(other.id) as BoxShape;
      now.set(other.id, { ...was, text: `Said anew ${seed}\n${(was.text ?? "").split("\n").slice(1).join("\n")}`.trim() });
      if (one.s.parent.id !== to.id) moved++;
      const r = bring(now, both, text, (step) => new Map(step.changes.flatMap((x) => (x.quiet || x.to === null ? [] : [[x.id, true] as const])))), again = look(r.doc, r.both, r.text);
      expect(told(again.step), `${why}\n=====\n${r.text}`).toEqual([]);
      const cells = (x: string) => { const t = readTable(x, both.table, both.lines, both.frame); if (!t) throw new Error(why); return { t, rows: t.rows.map((row) => row.cells.map((q) => t.text.slice(q.from, q.to))) }; }, before = cells(text), after = cells(r.text), own = new Set([before.t.words, before.t.group, ...before.t.parts]);
      expect(after.rows, why).toHaveLength(before.rows.length);
      before.rows.forEach((row, i) => { row.forEach((q, k) => { if (!own.has(k)) expect(after.rows[i]?.[k], `${why}\n=====\n${r.text}`).toBe(q); }); });
    }
    // Most of them can be laid out, or this says little.
    expect(none + unclear).toBeLessThan(60);
    expect(framed).toBeGreaterThan(100);
    expect(moved).toBeGreaterThan(100);
    expect(parts).toBeGreaterThan(5);
  }, 30_000);
});
