// Handing work over (docs/design/project-starters.md, "Hand over your work"), for the records of the apps the team made in Builder:
// which of them are with somebody, and what one says once somebody else has it. An app keeps a person in a field by name, as text, so
// this is about names: whose they are, and where they say that work waits for that person. A record that only says who did something
// is what happened, and stays as it is. Pure. What is read and written is handRecords.ts.
import { dueFieldsOf } from "@mini/sdk/recordDue";
import { isArchived } from "@mini/types/archivedRecords";
import { atLeast, isOwn, levelOf, type TeamLevel, type TeamRoles } from "@mini/sdk/team-roles";
import type { AppField, AppRecordKind } from "@mini/types/appRecords";
import { doneIn, statusFieldOf } from "@mini/types/recordLinks";
import { settled, type Declared } from "./appRecordsModel";
import type { CoreEntry } from "./coreRooms";

/** One table of an app that shares its records here. */
export interface TableOf extends Declared { key: string; roles: TeamRoles | null }
/** A record that is with somebody: `fields` are those that name them. */
export interface HeldRecord { of: TableOf; id: string; title: string; fields: readonly string[] }
/** A table as it was read. `can`: how far this person goes in it, where the Portal says that. */
export interface TableRead { of: TableOf; entries: readonly CoreEntry[]; can?: TeamLevel }

const plain = (s: string): string => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
const wordsOf = (f: Pick<AppField, "name">): string => f.name.replace(/[_-]+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().trim();

// ------------------------------------------------------------------ which fields

/** Words for the person something waits for, whatever state it is in. */
const HOLDS = /\b(?:owners?|assignees?|assigned|responsible|leads?|leaders?|reviewers?|approvers?|hosts?|teammates?|buddy|handler|agent|driver|keeper|coordinator|organi[sz]ers?|manager|mentor|coach|trainer|technician|engineer|designer|editor|helpers?|volunteers?|in charge|(?:taken|handled|looked after|run) by)\b|^with$/;
/** Words for anybody: whom work waits for where a record can be finished, is due, or happens at some time. */
const ANYONE = /^(?:who|whom|person|people|members?)$/;
/** With one of these beside it, "who" may just as well be whom something was asked for. */
const ASKS = /^(?:asked|requested) (?:by|for)$|^requesters?$/;
const DUE = /^(?:due(?: (?:date|by|on))?|deadline)$/;
const PAST = /\b(?:previous|former|last|old|past|not)\b/;

/** The fields of a table that say who has the work. */
export function holderFields(kind: AppRecordKind): AppField[] {
  const open = (statusFieldOf(kind.fields) !== null || kind.fields.some((f) => f.type === "datetime" || (f.type === "date" && (DUE.test(wordsOf(f)) || dueFieldsOf({ fields: [f] })[0]?.words === "due")))) && !kind.fields.some((f) => ASKS.test(wordsOf(f)));
  return kind.fields.filter((f) => {
    const w = wordsOf(f);
    // "other" is a list of names, or something that is no name: its value tells.
    return !f.fixed && f.name !== kind.title && (f.type === "text" || f.type === "other") && !PAST.test(w) && (HOLDS.test(w) || (open && ANYONE.test(w)));
  });
}

/** Whether a record says that its work is finished. One that only says when it happens is over once that has been. */
export function isOver(kind: AppRecordKind, value: Readonly<Record<string, unknown>>, now = Date.now()): boolean {
  const f = statusFieldOf(kind.fields), v = f && value[f.name];
  if (!f) return kind.fields.some((x) => x.type === "datetime" && typeof value[x.name] === "string" && Date.parse(value[x.name] as string) < now);
  return f.kind === "yesno" ? v === true : doneIn(f, v);
}

// ------------------------------------------------------------------ which names

const first = (s: string): string => s.split(" ")[0];
/**
 * Whether a name in a record is this person's. `names`: what they are and were called. `others`: everybody else that is known, here or
 * not. A first name alone is theirs when nobody else has it. Nothing is, when somebody else has the whole name.
 */
export function namesThem(names: readonly string[], others: readonly string[]): (name: string) => boolean {
  const elsewhere = new Set(others.map(plain)), mine = new Set(names.map(plain).filter((n) => n && !elsewhere.has(n)));
  if (names.some((n) => elsewhere.has(plain(n)))) return () => false;
  const taken = new Set([...elsewhere].map(first));
  for (const n of [...mine]) if (n.includes(" ") && !taken.has(first(n)) && first(n).length > 1) mine.add(first(n));
  return (name) => mine.has(plain(name));
}

const BETWEEN = /(\s*[,;/&\n]\s*|\s+and\s+)/;
/** What a field says once `to` has the place of the person in it. Null when it does not name them. Others who are named stay. */
export function swapped(v: unknown, isThem: (name: string) => boolean, to: string): unknown {
  if (typeof v === "string") {
    if (isThem(v)) return to;
    // Names at the even places, what is between them at the odd ones.
    const bits = v.split(BETWEEN), names = bits.filter((_, i) => i % 2 === 0), next = swapIn(names, isThem, to);
    return next?.map((n, i) => (i ? `${bits[next.length === names.length ? i * 2 - 1 : 1]}${n}` : n)).join("") ?? null;
  }
  return Array.isArray(v) && v.every((n): n is string => typeof n === "string") ? swapIn(v, isThem, to) : null;
}
/** Each person once, in their place. */
function swapIn(names: readonly string[], isThem: (name: string) => boolean, to: string): string[] | null {
  if (!names.some(isThem)) return null;
  let has = names.some((n) => plain(n) === plain(to));
  return names.flatMap((n) => { if (!isThem(n)) return [n]; if (has) return []; has = true; return [to]; });
}

// ------------------------------------------------------------------ what is with somebody

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** Whether `me` may change this record. The Portal decides; nobody is offered what it would refuse. */
export const mayChange = (can: TeamLevel | undefined, e: Pick<CoreEntry, "value" | "by">, me: string): boolean =>
  atLeast(can ?? "edit", "edit") || (can === "add" && isObj(e.value) && isOwn(e.value, e.by, me));

/** The open records that are with somebody and that `me` may give to somebody else, by name. */
export function heldIn({ of, entries, can }: TableRead, isThem: (name: string) => boolean, me: string): HeldRecord[] {
  const fields = holderFields(of.kind);
  if (!fields.length) return [];
  return entries.flatMap((e): HeldRecord[] => {
    const v = settled(e, of).value;
    // The app's own examples are nobody's work, and what is archived waits for nobody.
    if (!isObj(v) || v.demo === true || isArchived(v) || isOver(of.kind, v) || !mayChange(can, e, me)) return [];
    const named = fields.filter((f) => swapped(v[f.name], isThem, "") !== null).map((f) => f.name), title = v[of.kind.title];
    return named.length ? [{ of, id: e.id, title: typeof title === "string" && title.trim() ? title.replace(/\s+/g, " ").trim().slice(0, 160) : `${of.kind.one.charAt(0).toUpperCase()}${of.kind.one.slice(1)} without a name`, fields: named }] : [];
  }).sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
}
export const recordKey = (r: Pick<HeldRecord, "of" | "id">): string => `record:${r.of.kind.app}:${r.of.kind.table}:${r.id}`;

/** Whether somebody could go on with records they are given. `runs`: they run the workspace, so they may do everything in its apps. */
export const canTakeOn = (of: Pick<TableOf, "roles">, who: { id: string; runs?: boolean }): boolean => !!who.runs || atLeast(levelOf(of.roles, who.id), "edit");
