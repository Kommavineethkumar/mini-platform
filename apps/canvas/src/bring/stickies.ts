// Sticky notes that another board can only save as a table. Miro ("Export", "Save as CSV") writes the words of a board with no names over
// its columns, and does not say which are the names of its frames; FigJam ("Export stickies to CSV") writes "Content" and "Created by"
// (help.figma.com, "Export your FigJam board"). Other tools and spreadsheets name their columns, so a column of words, one of groups and one
// of colours are looked for. Miro's shape is from memory: its help does not show the file. Pure.
import { columnKey, parseCsv, unguard } from "@mini/bring/csv";
import { FileRefusal } from "@mini/bring/text";
import type { Fill } from "../model";
import { heightFor } from "../textFit";
import { FRAME_GAP, GAP, NOTE_MIN, NOTE_W } from "../stickyRows";
import { TEXT_SIZE } from "../textLayout";
import { fillFor } from "./colours";
import { amount, Making, plainWords, type ReadBoard } from "./making";

const WORDS = ["content", "text", "stickynote", "stickynotes", "sticky", "note", "notes", "stickytext", "idea", "title", "comment", "card", "description"];
const GROUPS = ["frame", "framename", "frametitle", "section", "sectionname", "group", "cluster", "theme", "topic", "category", "column", "list"];
const COLOURS = ["color", "colour", "backgroundcolor", "fillcolor", "stickycolor"];
const WHO = ["createdby", "author", "createdbyname", "modifiedby", "user", "votes", "tags"];
const ROWS_MAX = 20_000;

const COLOUR_WORDS: readonly (readonly [RegExp, Fill])[] = [[/yellow|orange|gold/i, "accent"], [/green|lime|teal/i, "ok"], [/blue|cyan/i, "progress"], [/red|pink/i, "danger"], [/purple|violet/i, "private"], [/gr[ae]y|white|black/i, "neutral"]];
const colourOf = (raw: string): Fill => { const f = fillFor(raw, "progress"); return f === "none" ? "progress" : f !== "progress" ? f : COLOUR_WORDS.find(([re]) => re.test(raw))?.[1] ?? f; };

interface Note { text: string; fill: Fill }
export interface NoteTable { groups: { title: string; notes: Note[] }[]; count: number; /** Its columns had names. */ named: boolean; people: boolean; more: number }

/** What a table says as notes, or null when it holds no words. */
export function notesIn(text: string): NoteTable | null {
  const { rows } = parseCsv(text), head = (rows[0] ?? []).map(columnKey);
  const find = (names: readonly string[]): number => names.reduce((at, n) => (at >= 0 ? at : head.indexOf(n)), -1);
  const words = find(WORDS), group = find(GROUPS), colour = find(COLOURS), named = words >= 0 && rows.length > 1;
  const groups = new Map<string, Note[]>();
  let count = 0;
  const add = (title: string, raw: string, fill: Fill): void => {
    const t = plainWords(unguard(raw)).trim();
    if (!t) return;
    const list = groups.get(title);
    if (list) list.push({ text: t, fill }); else groups.set(title, [{ text: t, fill }]);
    count++;
  };
  const read = rows.slice(named ? 1 : 0, ROWS_MAX);
  for (const r of read) {
    if (named) add(group < 0 ? "" : plainWords(unguard(r[group] ?? "")).trim().slice(0, 200), r[words] ?? "", colour < 0 ? "progress" : colourOf(r[colour] ?? ""));
    else for (const cell of r) add("", cell, "progress");
  }
  return count ? { groups: [...groups].map(([title, notes]) => ({ title, notes })), count, named, people: named && find(WHO) >= 0, more: Math.max(0, rows.length - ROWS_MAX) } : null;
}

const measure = (t: string): number => t.length * TEXT_SIZE * 0.56;
/** As wide as it is tall, about, and never a strip. */
const columnsFor = (n: number, most: number): number => Math.max(1, Math.min(most, Math.ceil(Math.sqrt(n * 1.3))));

/** The notes in tidy rows: a frame for each group, or one grid when there are no groups. */
export function readStickies(text: string): ReadBoard {
  const table = notesIn(text);
  if (!table) throw new FileRefusal("This table has no words to put on notes.", "damaged");
  const m = new Making(), framed = table.groups.some((g) => g.title);
  let x = 0;
  for (const g of table.groups) {
    const cols = columnsFor(g.notes.length, framed ? 6 : 12), pad = g.title ? GAP : 0, w = cols * (NOTE_W + GAP) - GAP + 2 * pad;
    const rows: { h: number; notes: Note[] }[] = [];
    for (let i = 0; i < g.notes.length; i += cols) { const notes = g.notes.slice(i, i + cols); rows.push({ notes, h: Math.max(...notes.map((n) => heightFor("sticky", n.text, NOTE_W, NOTE_MIN, measure))) }); }
    const h = rows.reduce((sum, r) => sum + r.h + GAP, -GAP) + 2 * pad;
    const frame = g.title ? m.box("frame", { x, y: 0, w, h }, "root", { fill: "neutral", stroke: "neutral", text: g.title }) : null;
    let y = pad;
    for (const r of rows) {
      r.notes.forEach((note, c) => { m.box("sticky", { x: (frame ? 0 : x) + pad + c * (NOTE_W + GAP), y, w: NOTE_W, h: r.h }, frame ?? "root", { fill: note.fill, stroke: "none", text: note.text }); });
      y += r.h + GAP;
    }
    x += w + FRAME_GAP;
  }
  return {
    what: "Sticky notes from a table", title: null, doc: m.doc, pictures: [], left: [],
    notes: [
      "The table does not say where each note stood, so they are laid out in rows.",
      ...(table.named ? [] : ["It does not say which words are the names of frames, so those become notes too."]),
      ...(table.people ? ["Who wrote each note stays behind."] : []),
      ...(table.more ? [`${amount(table.more, "row is", "rows are")} past what Canvas reads, and left out.`] : []),
      ...m.lastNotes(),
    ],
  };
}
