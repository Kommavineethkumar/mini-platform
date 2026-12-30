// What becomes of a change to a shared record that was made with no connection, when somebody changed the same record meanwhile
// (docs/design/builder-team-data.md). The Portal takes a change whole or not at all. So the part nobody else touched is sent again
// by itself, and only what both of them changed is kept here until this person says which of the two stays.
import { ARCHIVED, isArchived } from "@mini/types/archivedRecords";
import type { Acted } from "@mini/types/recordRules";
import { STEP_KEY } from "@mini/types/recordSteps";
import { mergeFields } from "./collab";
import { isRecord, sameData } from "./protocol";
import { ASK_MARK, NUMBER_MARK } from "./teamNumbers";
import type { RecordValue } from "./teamRecords";

/** One shared record two people changed at once. What is asked about it follows from this and from how the record is now. */
export interface Clash {
  table: string; id: string;
  op: "set" | "del";
  /** The record as this person made it; for one they removed, as they last had it. */
  mine: RecordValue;
  /** The fields that are still to be asked about. None of a record that was removed. */
  fields: string[];
  /** Those fields as they were before, for a record that somebody removed: it may have been joined into another. */
  base?: RecordValue;
  /** Who changed it too, and what they were called then. */
  by: string; name: string;
  at: number;
}

/** How an app reads what is stored. A field that was renamed is stored under its older names too, with a mark beside it. */
export interface TeamReads {
  /** The field that a stored value belongs to. */
  field(name: string): string;
  /** The record as the app shows it. */
  read(value: RecordValue): RecordValue;
}
const AS_STORED: TeamReads = { field: (name) => name, read: (value) => value };

/** One question: the same field, or one removed what the other changed. */
export interface TeamClash {
  key: string; table: string; id: string;
  /** `field`: both changed it. `gone`: they removed what this person changed. `removed`: they changed what this person removed. */
  kind: "field" | "gone" | "removed";
  field?: string;
  /** It is stored under older names too, so one of the two stays: what both wrote is not put together. */
  one?: true;
  /** The value of the field here and there; for `gone`, the record as this person made it. */
  mine?: unknown; theirs?: unknown;
  /** The record as it is to be named: as it is now, or as this person has it. */
  value: RecordValue;
  /** For `gone` and `removed`: the fields that were changed. */
  changed?: string[];
  by: string;
  at: number;
}

/** Undefined stands for a field that is not there: it is not stored. */
const tidy = (v: RecordValue): RecordValue => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined));
/** What Mini keeps beside a record starts with "_", which no field does: nobody is asked about it. */
const own = (name: string) => name.startsWith("_");
const changedIn = (from: RecordValue, to: RecordValue): string[] => [...new Set([...Object.keys(from), ...Object.keys(to)])].filter((k) => !own(k) && !sameData(from[k] ?? null, to[k] ?? null));
/** The fields that the app set by itself in a record, and that are still so (sdk/types/recordRules.ts). */
const bySelf = (v: RecordValue): string[] => {
  const did = (v._auto as Acted | null | undefined)?.did;
  return Array.isArray(did) ? did.flatMap((d) => Object.entries(d?.set ?? {}).filter(([k, s]) => sameData(v[k] ?? null, s?.is ?? null)).map(([k]) => k)) : [];
};

/** The most files one field of a record holds (Builder, `RECORD_LIMITS.files`). */
const FILES = 12;
/** Several files of one field (`FileNote`, teamFiles.ts); an empty list counts where the others have some. */
const areFiles = (v: unknown): v is { id: string }[] => Array.isArray(v) && v.every((k) => isRecord(k) && typeof k.id === "string" && typeof k.name === "string" && typeof k.size === "number");
/** The photos each of two people put on a record are both kept, and what either took away is gone. Undefined where that has to be asked. */
function joinFiles(before: unknown, mine: unknown, theirs: unknown): { id: string }[] | undefined {
  const was = before ?? []; // a record from before the field was there
  if (!areFiles(was) || !areFiles(mine) || !areFiles(theirs) || sameData(was, mine) || sameData(was, theirs)) return undefined;
  const has = (list: { id: string }[], k: { id: string }) => list.some((o) => o.id === k.id);
  const all = [...theirs.filter((k) => has(mine, k) || !has(was, k)), ...mine.filter((k) => !has(was, k) && !has(theirs, k))];
  return all.length > FILES ? undefined : all;
}

/** The most entries a field of the kind "list" holds (Builder, `RECORD_LIMITS.list`). */
const ENTRIES = 100;
const areWords = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string") && new Set(v).size === v.length;
/**
 * What each of two people put in one list (labels, the terms somebody paid) is kept, and what either took out is gone. Undefined where
 * that has to be asked: both changed one entry into something else, or one of them put the list in another order.
 */
function joinWords(before: unknown, mine: unknown, theirs: unknown): string[] | undefined {
  const was = before ?? [];
  if (!areWords(was) || !areWords(mine) || !areWords(theirs) || sameData(was, mine) || sameData(was, theirs) || sameData(mine, theirs)) return undefined;
  const added = mine.filter((x) => !was.includes(x)), others = theirs.filter((x) => !was.includes(x));
  if (added.length && others.length && was.some((x) => !mine.includes(x) && !theirs.includes(x))) return undefined;
  const moved = (list: string[]) => !sameData(list.filter((x) => was.includes(x)), was.filter((x) => list.includes(x)));
  if (moved(mine) || moved(theirs)) return undefined;
  const all = [...theirs.filter((x) => mine.includes(x) || !was.includes(x)), ...added.filter((x) => !theirs.includes(x))];
  return all.length > ENTRIES ? undefined : all;
}

/** Take apart what two people made of one record: what can be sent as it is, if anything, and the fields to ask about. */
export function takeApart(from: RecordValue, made: RecordValue, theirs: RecordValue): { send?: RecordValue; fields: string[] } {
  const base = { ...from }, mine = { ...made };
  for (const f of Object.keys(theirs)) {
    const all = joinFiles(from[f], made[f], theirs[f]) ?? joinWords(from[f], made[f], theirs[f]);
    if (all) { mine[f] = all; base[f] = theirs[f]; }
    // Both did the same step before the record is finished (sdk/types/recordSteps.ts): it is done, by whoever was first.
    else if (f.startsWith(STEP_KEY) && !sameData(from[f] ?? null, made[f] ?? null) && !sameData(from[f] ?? null, theirs[f] ?? null)) mine[f] = base[f] = theirs[f];
  }
  // Archived by both, or by one and brought back by the other: nothing to ask, the last one to say so has it.
  if (changedIn(from, made).includes(ARCHIVED) && changedIn(from, theirs).includes(ARCHIVED)) {
    if (isArchived(made) && isArchived(theirs)) mine[ARCHIVED] = theirs[ARCHIVED];
    if (ARCHIVED in theirs) base[ARCHIVED] = theirs[ARCHIVED]; else delete base[ARCHIVED];
  }
  const whole = mergeFields(base, mine, theirs);
  const fields = whole.ok ? [] : whole.fields;
  // Where they disagree the other's stays for now: everybody has seen that one.
  const same = (v: RecordValue) => ({ ...v, ...Object.fromEntries(fields.map((f) => [f, theirs[f]])) });
  const part = whole.ok ? whole : mergeFields(same(base), same(mine), theirs);
  const send = part.ok ? tidy(part.value) : undefined;
  // What the app set by itself is nobody's wish: beside what the other has there it is not worth a question. Nor is where a record
  // stands in the order they gave by hand, or that it is pinned: the first one stays.
  const itself = new Set([...bySelf(mine), ...LIGHT]);
  return { ...(send && !sameData(send, tidy(theirs)) ? { send } : {}), fields: fields.filter((f) => !own(f) && !itself.has(f)) };
}
/** What a record says of its place in a list (Builder, hand.ts). */
export const PLACED: readonly string[] = ["~:at", "~:pin"];
/** What says nothing of the record itself: its place, a pin, and the number that Mini gave it. */
const LIGHT: readonly string[] = [...PLACED, NUMBER_MARK, ASK_MARK];
/** Of these fields, the ones worth a question where somebody removed the record: neither its place nor that it was archived is. */
export const weighty = (fields: readonly string[]): string[] => fields.filter((f) => f !== ARCHIVED && !LIGHT.includes(f));
/** Whether a record was only moved, pinned or given its number: nobody is told of that as a change. */
export function onlyLight(was: RecordValue, now: RecordValue): boolean {
  const all = changedIn(was, now);
  return all.length > 0 && all.every((f) => LIGHT.includes(f));
}

/** The most records that wait for an answer. Older ones go first. */
const MOST = 100;
const keyOf = (c: Pick<Clash, "table" | "id">) => `${c.table}/${c.id}`;

export function readClashes(x: unknown, round: number): Map<string, Clash> {
  const out = new Map<string, Clash>();
  if (!isRecord(x) || x.round !== round || !Array.isArray(x.rows)) return out;
  for (const c of x.rows) {
    if (!isRecord(c) || typeof c.table !== "string" || typeof c.id !== "string" || !isRecord(c.mine) || typeof c.at !== "number" || !Array.isArray(c.fields)) continue;
    const clash: Clash = { table: c.table, id: c.id, op: c.op === "del" ? "del" : "set", mine: c.mine, fields: c.fields.filter((f): f is string => typeof f === "string"), by: String(c.by ?? ""), name: String(c.name ?? "").slice(0, 80), at: c.at, ...(isRecord(c.base) ? { base: c.base } : {}) };
    out.set(keyOf(clash), clash);
  }
  return out;
}

/** Keep one more. A second one about the same record adds to the first, and what was said last holds. */
export function addClash(all: ReadonlyMap<string, Clash>, c: Clash): Map<string, Clash> {
  const out = new Map(all), k = keyOf(c), had = out.get(k);
  out.delete(k);
  const older = had?.op === "set" && c.op === "set" ? had.fields.filter((f) => !c.fields.includes(f)) : [];
  // A field that was asked about before keeps what was wanted then: the later change started from the other's value.
  out.set(k, older.length ? { ...c, fields: [...older, ...c.fields], ...(had?.base && c.base ? { base: { ...had.base, ...c.base } } : {}), mine: { ...c.mine, ...Object.fromEntries(older.map((f) => [f, had?.mine[f]])) } } : c);
  for (const first of out.keys()) { if (out.size <= MOST) break; out.delete(first); }
  return out;
}

/** The fields this person changed, for a record that somebody removed. */
export const wantedIn = (base: RecordValue | undefined, mine: RecordValue): string[] => changedIn(base ?? {}, mine);

/**
 * What is to be asked about one record as it is now, or nothing any more: somebody made it what this person wanted, or it is gone
 * as they wanted.
 */
export function asksOf(c: Clash, now: RecordValue | undefined, name: string, as: TeamReads = AS_STORED): TeamClash[] {
  const shown = (names: readonly string[]) => [...new Set(names.map((n) => (n.startsWith(STEP_KEY) ? "steps" : as.field(n))))];
  const at = { table: c.table, id: c.id, by: name || c.name, at: c.at };
  if (c.op === "del") return now ? [{ ...at, key: keyOf(c), kind: "removed", value: now, changed: shown(weighty(changedIn(c.mine, now))) }] : [];
  if (!now) return c.fields.length ? [{ ...at, key: keyOf(c), kind: "gone", value: c.mine, mine: c.mine, changed: shown(c.fields) }] : [];
  const mine = as.read(c.mine), theirs = as.read(now), stored = Object.keys({ ...now, ...c.mine });
  return shown(c.fields).filter((f) => !sameData(theirs[f] ?? null, mine[f] ?? null)).map((field) => ({
    ...at, key: `${keyOf(c)}/${field}`, kind: "field" as const, field, mine: mine[field], theirs: theirs[field], value: now,
    ...(stored.some((n) => n !== field && as.field(n) === field) ? { one: true as const } : {}),
  }));
}

/** The record as it is now, with this person's own value of a field, under every name it is stored under. */
export function withMine(now: RecordValue, mine: RecordValue, field: string, as: TeamReads = AS_STORED): RecordValue {
  const of = (v: RecordValue, yes: boolean) => Object.entries(v).filter(([n]) => (as.field(n) === field) === yes);
  return { ...Object.fromEntries([...of(now, false), ...of(mine, true)]), ...(mine[field] === undefined && now[field] !== undefined && as.read(mine)[field] === undefined ? { [field]: null } : {}) };
}
