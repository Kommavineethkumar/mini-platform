// What a week brought in the apps that people made in Builder and share with a workspace (docs/design/project-starters.md, "How the
// week went"): the records that were added, those that were finished, and those that are late. Pure; madeWeekStore.ts reads the rooms.
//
// A recap is read by everyone in the place, and an app may be open to some of them only. So a recap holds a mark for each app and kind
// of record its writer chose, and nothing else of them: no name, no number. Every reader's own Mini finds the app behind a mark among
// those that person may open, and works out the week from the records the Portal gives them. A mark it can't place is left alone.
import { sha256Hex } from "@mini/sdk/sha256";
import type { AppField, AppRecordKind } from "@mini/types/appRecords";
import { appWords } from "@mini/types/appRecords";
import { saysDone, statusFieldOf } from "@mini/types/recordLinks";
import { settled, toRecord, type Declared } from "./appRecordsModel";
import type { CoreEntry } from "./coreRooms";
import { dayFromKey, dayKey } from "./starterSets";
import { weekEnd, weekStart } from "./weekRecap";

/** The mark of an app's kind of record in the recap of one week. Another week has another one. */
export const madeMark = (workspace: string, week: string, of: { app: string; key: string; table: string }): string => sha256Hex(JSON.stringify([workspace, week, of.app, of.key, of.table])).slice(0, 16);

export interface MadeItem { id: string; name: string; /** The day it was due, of one that is late. */ due?: string }
export interface MadeWeek { added: MadeItem[]; finished: MadeItem[]; late: MadeItem[] }
export const isQuiet = (w: MadeWeek): boolean => !w.added.length && !w.finished.length && !w.late.length;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const split = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();
/** Nothing is left to do, though nobody finished it. */
const DROPPED = /^(?:cancell?ed|called off|archived|lost|rejected|declined|skipped|dropped|not needed|no longer needed|won ?t (?:do|fix)|duplicate)$/;
const DUE = /\b(?:due|deadline|follow ?up|by|target|next)\b/, BEHIND = /\b(?:last|previous|by whom|added|created|made|taken|assigned|reported|requested|approved|done|finished|completed|returned|paid|sent)\b/;
const isDate = (f: AppField): boolean => f.type === "date" || f.type === "datetime";

type End = "done" | "dropped" | null;
/** How a kind of record says that its work is over. Null when it never does: then nothing of it is finished, or late. */
export function endOf(kind: AppRecordKind): ((fields: Readonly<Record<string, unknown>>) => End) | null {
  const status = statusFieldOf(kind.fields);
  if (status) return (v) => { const at = v[status.name]; return at === true || (typeof at === "string" && saysDone(at)) ? "done" : typeof at === "string" && DROPPED.test(split(at)) ? "dropped" : null; };
  // "Returned on": the day that it was.
  const day = kind.fields.find((f) => isDate(f) && saysDone(split(f.name).replace(/ (?:date|day|on|at)$/, "")));
  return day ? (v) => (typeof v[day.name] === "string" && v[day.name] !== "" ? "done" : null) : null;
}
/** The date that says when something has to be done; none where the names do not say so. */
export const dueFieldOf = (kind: AppRecordKind): string | null => {
  const dates = kind.fields.filter((f) => isDate(f) && DUE.test(split(f.name)) && !(BEHIND.test(split(f.name)) && !/\bdue\b/.test(split(f.name))));
  return (dates.find((f) => /\b(?:due|deadline)\b/.test(split(f.name))) ?? dates[0])?.name ?? null;
};

/** A change to a record as the Portal keeps it (crates/mini-portal/src/service/collab_past.rs). */
export interface MadeChange { id: string; at: number; before: unknown; after: unknown }
export function changesIn(v: unknown): { changes: MadeChange[]; before?: number } {
  const said = isObj(v) ? v : {}, all = Array.isArray(said.changes) ? said.changes : [];
  return { changes: all.flatMap((c) => (isObj(c) && typeof c.id === "string" && typeof c.at === "number" ? [{ id: c.id, at: c.at, before: c.before, after: c.after }] : [])), ...(typeof said.before === "number" ? { before: said.before } : {}) };
}

const fieldsOf = (of: Declared, id: string, value: unknown): Readonly<Record<string, unknown>> | null => toRecord(of.kind, settled({ id, value } as CoreEntry, of))?.fields ?? null;
/** The records that are over now and were changed since the week began: only what was before can tell which of them ended in it. */
export function unclear(of: Declared, entries: readonly CoreEntry[], week: string): ReadonlySet<string> {
  const end = endOf(of.kind), start = weekStart(week) ?? 0;
  return new Set(end ? entries.filter((e) => e.at >= start && end(fieldsOf(of, e.id, e.value) ?? {})).map((e) => e.id) : []);
}

/** A record put in as finished was never open: it only counts as added. Without its history, a change so soon after is part of putting it in. */
const AT_ONCE_MS = 3 * 60_000;
/**
 * A week of one kind of record, as it stands now. `changes`: what the Portal says of the records in `unclear`, the last change first;
 * null where it keeps no history, and then the last change to a record is taken for its end.
 */
export function madeWeek(of: Declared, entries: readonly CoreEntry[], changes: readonly MadeChange[] | null, week: string, now: number): MadeWeek {
  const start = weekStart(week), out: MadeWeek = { added: [], finished: [], late: [] };
  if (start === null) return out;
  const stop = weekEnd(start), inWeek = (t: number) => t >= start && t < stop, end = endOf(of.kind), due = end && dueFieldOf(of.kind), today = dayKey(Math.min(now, stop));
  const past = new Map<string, MadeChange[]>();
  for (const c of changes ?? []) past.set(c.id, [...(past.get(c.id) ?? []), c]);
  const endedAt = (e: CoreEntry, made: number): number | null => {
    const mine = past.get(e.id);
    if (!mine) return e.at - made > AT_ONCE_MS ? e.at : null;
    return mine.find((c) => { const was = fieldsOf(of, c.id, c.before), is = fieldsOf(of, c.id, c.after); return was && is && !end?.(was) && end?.(is); })?.at ?? null;
  };
  const found = entries.flatMap((e) => {
    const fields = fieldsOf(of, e.id, e.value);
    if (!fields || !isObj(e.value)) return [];
    const made = typeof e.value.createdAt === "number" ? e.value.createdAt : 0, over = end?.(fields) ?? null, name = appWords(fields[of.kind.title], 80) || `${/^[aeiou]/i.test(of.kind.one) ? "An" : "A"} ${of.kind.one} without a name`;
    return [{ item: { id: e.id, name }, made, over, ended: over ? endedAt(e, made) : null, due: due ? fields[due] : undefined }];
  });
  out.added = found.filter((r) => inWeek(r.made)).sort((a, b) => a.made - b.made).map((r) => r.item);
  out.finished = found.filter((r) => r.over === "done" && r.ended !== null && inWeek(r.ended)).sort((a, b) => (a.ended ?? 0) - (b.ended ?? 0)).map((r) => r.item);
  out.late = found.flatMap((r) => {
    const day = typeof r.due === "string" ? r.due.slice(0, 10) : "";
    // Of a week that is over: what was late as it ended, also when it is finished by now.
    return dayFromKey(day) && day < today && r.made < stop && (!r.over || (r.ended !== null && r.ended >= stop)) ? [{ ...r.item, due: day }] : [];
  }).sort((a, b) => a.due.localeCompare(b.due) || a.name.localeCompare(b.name));
  return out;
}

const count = (n: number, kind: AppRecordKind): string => `${n} ${n === 1 ? kind.one : kind.many}`;
/** "3 leads added, 2 finished, 1 late" */
export function madeCounts(kind: AppRecordKind, w: MadeWeek): string {
  const parts = ([["added", w.added], ["finished", w.finished], ["late", w.late]] as const).filter(([, all]) => all.length);
  return parts.map(([word, all], i) => `${i ? all.length : count(all.length, kind)} ${word}`).join(", ");
}
/** The lines of a kind of record as a reader has them: what happened, and the names, `most` of them. */
export function madeLines(kind: AppRecordKind, w: MadeWeek, most: number, on: (day: string) => string): { key: string; says: string; names: string; more: number }[] {
  return ([["added", w.added], ["finished", w.finished], ["late", w.late]] as const).flatMap(([word, all]) => {
    if (!all.length) return [];
    const shown = all.length > most + 1 ? all.slice(0, most) : all;
    return [{ key: word, says: `${count(all.length, kind)} ${word}`, names: shown.map((r) => (r.due ? `${r.name} (was due ${on(r.due)})` : r.name)).join(", "), more: all.length - shown.length }];
  });
}
