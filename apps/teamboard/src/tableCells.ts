// The cells of the table as values and as words: what an edit sets, what a cell is on the clipboard, and what words typed or pasted into
// it mean. Every reading either gives a value the board can hold or says why not; nothing is guessed. Pure.
import { dayAlone } from "@mini/kit/src/quickAdd";
import { readDay } from "./bringDates";
import { assigneeFromValue, assigneeName, assigneeValue, cutTo, dayString, isEmptyValue, isWebUrl, optionById, parseLabels, resolveAssignee, resolveColumn, assigneeInValue } from "./core";
import type { AssigneeIn, Column, FieldDef, FieldValue, Milestone, Person, Task } from "./core";
import type { GridColumn } from "./tableSetup";

/** What an edit gives one task. `assignee` is as the assignee picker has it ("" is nobody); a field is null when it is emptied. */
export interface CellSet { title?: string; column?: string; assignee?: string; assigneeLabel?: string | null; due?: string | null; labels?: string[]; milestoneId?: string | null; fields?: Record<string, FieldValue> }
export interface TaskEdit { id: string; set: CellSet }
export interface CellFacts { columns: Column[]; people: Person[]; milestones: readonly Milestone[]; /** Free-text agents already on the board. */ agents: readonly string[]; meId: string; today: string; /** 03/04 is the third of April. */ dayFirst?: boolean }

export const TITLE_MAX = 200, TEXT_MAX = 200, LONG_MAX = 10_000, LABEL_MAX = 40;

// ---------------------------------------------------------------- values

const same = (a: unknown, b: unknown): boolean => (Array.isArray(a) || Array.isArray(b) ? JSON.stringify(a ?? []) === JSON.stringify(b ?? []) : (isEmptyValue(a) || a === false) && (isEmptyValue(b) || b === false) ? true : a === b);
/** What a task has now in the parts `set` changes: what puts it back. */
export function backOf(t: Task, set: CellSet): CellSet {
  return {
    ...(set.title !== undefined ? { title: t.title } : {}), ...(set.column !== undefined ? { column: t.column } : {}),
    ...(set.assignee !== undefined ? { assignee: assigneeValue(t), assigneeLabel: t.assigneeLabel } : {}), ...(set.due !== undefined ? { due: t.due ?? null } : {}),
    ...(set.labels !== undefined ? { labels: [...t.labels] } : {}), ...(set.milestoneId !== undefined ? { milestoneId: t.milestoneId ?? null } : {}),
    ...(set.fields ? { fields: Object.fromEntries(Object.keys(set.fields).map((id) => [id, isEmptyValue(t.fields?.[id]) ? null : t.fields?.[id]])) } : {}),
  };
}
/** The part of `set` that a task does not have yet, or null when nothing would change. */
export function changesOf(t: Task, set: CellSet): CellSet | null {
  const was = backOf(t, set), fields = Object.entries(set.fields ?? {}).filter(([id, v]) => !same(v, was.fields?.[id]));
  const out: CellSet = {
    ...(set.title !== undefined && set.title !== was.title ? { title: set.title } : {}), ...(set.column !== undefined && set.column !== was.column ? { column: set.column } : {}),
    ...(set.assignee !== undefined && set.assignee !== was.assignee ? { assignee: set.assignee, ...(set.assigneeLabel !== undefined ? { assigneeLabel: set.assigneeLabel } : {}) } : {}),
    ...(set.due !== undefined && set.due !== was.due ? { due: set.due } : {}), ...(set.labels !== undefined && !same(set.labels, was.labels) ? { labels: set.labels } : {}),
    ...(set.milestoneId !== undefined && set.milestoneId !== was.milestoneId ? { milestoneId: set.milestoneId } : {}), ...(fields.length ? { fields: Object.fromEntries(fields) } : {}),
  };
  return Object.keys(out).length ? out : null;
}
/** The task as it is with the change made, for the moment it is on its way. */
export function withSet(t: Task, set: CellSet, people: readonly Person[]): Task {
  const { assignee, assigneeLabel, fields, ...rest } = set, to: AssigneeIn | null = assignee === undefined ? null : assigneeFromValue(assignee);
  const named = typeof to === "string" ? { assignee: to, assigneeLabel: assigneeLabel ?? people.find((p) => `user:${p.id}` === to)?.name ?? t.assigneeLabel } : { assignee: null, assigneeLabel: to?.name ?? null };
  return { ...t, ...rest, ...(assignee === undefined ? {} : named), ...(fields ? { fields: { ...t.fields, ...fields } } : {}) };
}
/** What to send for it. The column is not in it: a move has rules of its own. */
export function patchFor(set: CellSet) {
  const { column: _, assignee, assigneeLabel, fields, ...rest } = set;
  return { ...rest, ...(assignee === undefined ? {} : { assignee: assigneeFromValue(assignee), ...(assignee.startsWith("bot:") && assigneeLabel ? { assigneeLabel } : {}) }),
    ...(fields ? { fields: Object.fromEntries(Object.entries(fields).map(([id, v]) => [id, isEmptyValue(v) || v === false ? null : v])) } : {}) };
}
/** Several edits of the same task as one, so that a row is saved once. */
export function joinEdits(all: readonly TaskEdit[]): TaskEdit[] {
  const by = new Map<string, CellSet>();
  for (const { id, set } of all) { const was = by.get(id); by.set(id, { ...was, ...set, ...(was?.fields || set.fields ? { fields: { ...was?.fields, ...set.fields } } : {}) }); }
  return [...by].map(([id, set]) => ({ id, set }));
}
export const cellsIn = (set: CellSet): number => Object.keys(set).filter((k) => k !== "fields" && k !== "assigneeLabel").length + Object.keys(set.fields ?? {}).length;

// ---------------------------------------------------------------- a cell in words, for the clipboard

export function cellText(c: GridColumn, t: Task, f: Pick<CellFacts, "columns" | "people" | "milestones">): string {
  switch (c.type) {
    case "title": return t.title;
    case "column": return f.columns.find((x) => x.id === t.column)?.name ?? "";
    case "assignee": return assigneeValue(t) ? assigneeName(t) : "";
    case "due": return t.due ?? "";
    case "labels": return t.labels.join(", ");
    case "milestone": return f.milestones.find((m) => m.id === t.milestoneId)?.title ?? "";
    case "field": break;
  }
  const def = c.def as FieldDef, v = t.fields?.[def.id];
  if (def.type === "checkbox") return v === true ? "Yes" : "No";
  if (isEmptyValue(v)) return "";
  if (def.type === "select") return optionById(def, v)?.label ?? "";
  if (def.type === "multiselect") return (Array.isArray(v) ? v : []).flatMap((x) => optionById(def, x)?.label ?? []).join(", ");
  if (def.type === "person") return f.people.find((p) => p.id === v)?.name ?? "";
  return Array.isArray(v) ? v.join(", ") : String(v);
}

// ---------------------------------------------------------------- words into a cell

export type Read = { set: CellSet } | { why: string };
const quoted = (s: string): string => `“${s.length > 40 ? `${cutTo(s, 39)}…` : s}”`;
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

/** A day as written in a spreadsheet, or as said: 2026-12-03, 3 Dec 2026, 12/3/2026, tomorrow, Friday. */
export function readWhen(text: string, f: Pick<CellFacts, "today" | "dayFirst">): string | null {
  const s = oneLine(text), written = readDay(s, { today: f.today, dayFirst: !!f.dayFirst });
  if (written) return written.day;
  const [y = 1970, m = 1, d = 1] = f.today.split("-").map(Number), said = dayAlone(s, { now: new Date(y, m - 1, d, 12).getTime(), order: f.dayFirst ? "dmy" : "mdy" });
  return said === null ? null : dayString(new Date(said));
}

/** What the words mean in that column. Empty words empty it, where it can be empty. */
export function readCell(c: GridColumn, raw: string, f: CellFacts): Read {
  const text = c.def?.type === "longtext" ? raw.trim() : oneLine(raw), l = text.toLowerCase();
  switch (c.type) {
    case "title": return text ? { set: { title: cutTo(text, TITLE_MAX) } } : { why: "A task needs a title." };
    case "column": {
      if (!text) return { why: "A task is always in one of the columns." };
      try { return { set: { column: resolveColumn(f.columns, text) as string } }; } catch { return { why: `There is no column called ${quoted(text)}.` }; }
    }
    case "assignee": {
      const agent = f.agents.find((a) => a.toLowerCase() === l);
      if (agent) return { set: { assignee: `agent:${agent}` } };
      if (l === "me" && !f.meId) return { why: "It is not known who you are here." };
      try { return { set: { assignee: assigneeInValue(resolveAssignee(text, f.people, f.meId) ?? null) } }; }
      catch { return { why: f.people.filter((p) => p.name.toLowerCase() === l || p.name.toLowerCase().split(/\s+/)[0] === l).length > 1 ? `More than one person is called ${quoted(text)}. Use an email address.` : `There is nobody called ${quoted(text)} on this board.` }; }
    }
    case "due": { const due = text ? readWhen(text, f) : null; return text && !due ? { why: `${quoted(text)} is not a date.` } : { set: { due } }; }
    case "labels": return { set: { labels: parseLabels(text).map((x) => cutTo(x, LABEL_MAX)) } };
    case "milestone": {
      if (!text) return { set: { milestoneId: null } };
      const found = f.milestones.filter((m) => m.title.trim().toLowerCase() === l), m = found.find((x) => x.status === "open") ?? found[0];
      return m ? { set: { milestoneId: m.id } } : { why: `There is no milestone called ${quoted(text)}.` };
    }
    case "field": return readField(c.def as FieldDef, text, f);
  }
}
function readField(def: FieldDef, text: string, f: CellFacts): Read {
  const l = text.toLowerCase(), to = (v: FieldValue): Read => ({ set: { fields: { [def.id]: v } } });
  if (def.type === "checkbox") return ["", "no", "false", "0", "n", "off"].includes(l) ? to(null) : ["yes", "true", "1", "x", "y", "on", "✓", "☑"].includes(l) ? to(true) : { why: `${def.name} is yes or no.` };
  if (!text) return def.required ? { why: `${def.name} cannot be empty on this board.` } : to(null);
  switch (def.type) {
    case "number": {
      const n = readNumber(text);
      if (n === null) return { why: `${quoted(text)} is not a number.` };
      if ((def.min !== undefined && n < def.min) || (def.max !== undefined && n > def.max)) return { why: def.min !== undefined && def.max !== undefined ? `${def.name} is from ${def.min} to ${def.max}.` : def.min !== undefined ? `${def.name} is at least ${def.min}.` : `${def.name} is at most ${def.max}.` };
      return to(n);
    }
    case "select": { const o = def.options?.find((x) => x.label.trim().toLowerCase() === l) ?? optionById(def, text); return o ? to(o.id) : { why: `${quoted(text)} is not a choice of ${def.name}.` }; }
    case "multiselect": {
      const ids: string[] = [];
      for (const word of parseLabels(text)) { const o = def.options?.find((x) => x.label.trim().toLowerCase() === word.toLowerCase()) ?? optionById(def, word); if (!o) return { why: `${quoted(word)} is not a choice of ${def.name}.` }; ids.push(o.id); }
      return to((def.options ?? []).map((o) => o.id).filter((id) => ids.includes(id)));
    }
    case "date": { const day = readWhen(text, f); return day ? to(day) : { why: `${quoted(text)} is not a date.` }; }
    case "person": { const p = f.people.filter((x) => x.name.toLowerCase() === l || x.email?.toLowerCase() === l); return p.length === 1 && p[0] ? to(p[0].id) : { why: p.length ? `More than one person is called ${quoted(text)}. Use an email address.` : `There is nobody called ${quoted(text)} on this board.` }; }
    case "url": return isWebUrl(text) ? to(text) : { why: "A link starts with https://" };
    case "tags": return to(parseLabels(text).map((x) => cutTo(x, LABEL_MAX)).slice(0, 12));
    case "agent": return to(cutTo(text, 60));
    case "longtext": return to(cutTo(text, LONG_MAX));
    default: return to(cutTo(text, TEXT_MAX));
  }
}
/** "1,234.5", "1 234", "12%", "$40": the number in it. A comma with one or two digits after it and no point is a decimal comma. */
export function readNumber(text: string): number | null {
  let s = text.replace(/[\s\u00a0\u202f']/g, "").replace(/^([-+]?)[$€£¥₹]/, "$1").replace(/[%$€£¥₹]$/, "");
  if (/^[-+]?\d+,\d{1,2}$/.test(s)) s = s.replace(",", ".");
  else if (/^[-+]?\d{1,3}(,\d{2,3})*,\d{3}(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : null;
}

// ---------------------------------------------------------------- cells of a spreadsheet

/** What a spreadsheet would work out instead of showing: a teammate, a form or an imported file can have written it. A number, a dash or a phone number is none. */
const FORMULA = /^[\s']*[=+\-@＝＋－＠]/, HARMLESS = /^'*[-+][-+\d\s().,/]*$/;
const risky = (s: string): boolean => FORMULA.test(s) && !HARMLESS.test(s) && readNumber(s.replace(/^'+/, "")) === null;
/** An apostrophe in front keeps such words as words, as in Board's CSV file. Pasted back here, that one is taken off again. */
const guard = (s: string): string => (risky(s) ? `'${s}` : s);
const unguard = (s: string): string => (s.startsWith("'") && risky(s.slice(1)) ? s.slice(1) : s);

/** Rows of cells as spreadsheets write them on the clipboard. */
export const toCells = (rows: readonly (readonly string[])[]): string => rows.map((r) => r.map(guard).map((c) => (/["\t\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join("\t")).join("\n");
export function fromCells(text: string): string[][] {
  const s = text.replace(/\r\n?/g, "\n").replace(/\n$/, ""), rows: string[][] = [[]];
  for (let i = 0; ;) {
    const row = rows[rows.length - 1] as string[];
    let cell = "", end = i;
    // A quote opens a cell only when the cell is closed again right before the next one: “5" screen” is just words.
    const shut = s[i] === '"' ? /^"((?:[^"]|"")*)"(?=\t|\n|$)/.exec(s.slice(i)) : null;
    if (shut) { cell = (shut[1] ?? "").replace(/""/g, '"'); end = i + shut[0].length; }
    else { while (end < s.length && s[end] !== "\t" && s[end] !== "\n") end++; cell = s.slice(i, end); }
    row.push(unguard(cell));
    if (end >= s.length) return rows;
    if (s[end] === "\n") rows.push([]);
    i = end + 1;
  }
}

/** A block of cells from one corner to the other, whichever way it was drawn. */
export interface Block { top: number; left: number; bottom: number; right: number }
export const blockOf = (a: { row: number; col: number }, b: { row: number; col: number }): Block => ({ top: Math.min(a.row, b.row), bottom: Math.max(a.row, b.row), left: Math.min(a.col, b.col), right: Math.max(a.col, b.col) });

export interface Pasted { edits: TaskEdit[]; /** Cells that were left as they are, each with why. */ left: string[]; /** Rows and columns that found no place. */ over: { rows: number; cols: number } }
/** What the cells of the clipboard change. One cell fills the whole block; more go in from its corner, as many as there are. */
export function pasteCells(cells: readonly (readonly string[])[], at: Block, rows: readonly Task[], cols: readonly GridColumn[], f: CellFacts): Pasted {
  const wide = Math.max(1, ...cells.map((r) => r.length)), one = cells.length === 1 && wide === 1;
  const fits = (at.bottom - at.top + 1) % cells.length === 0 && (at.right - at.left + 1) % wide === 0; // a block that holds it a whole number of times is filled
  const high = one || fits ? at.bottom - at.top + 1 : cells.length, across = one || fits ? at.right - at.left + 1 : wide;
  const edits: TaskEdit[] = [], left: string[] = [];
  for (let r = 0; r < high; r++) {
    const t = rows[at.top + r];
    if (!t) break;
    const from = cells[r % cells.length] ?? [];
    for (let k = 0; k < across; k++) {
      const c = cols[at.left + k], text = from[k % wide];
      if (!c || text === undefined) continue;
      const read = readCell(c, text, f);
      if ("why" in read) { if (cellText(c, t, f) !== text.trim()) left.push(read.why); }
      else if (changesOf(t, read.set)) edits.push({ id: t.id, set: read.set });
    }
  }
  return { edits: joinEdits(edits), left, over: { rows: Math.max(0, at.top + high - rows.length), cols: Math.max(0, at.left + across - cols.length) } };
}
