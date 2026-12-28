// Whom a change to a record of a made app names that nobody named before (docs/design/made-app-links.md, "Named in a note"). Worked out
// from what the record's long texts said before the change and what they say now, apart from who is told and how (recordNames.ts).
import { joinedFrom } from "@mini/sdk/joinedRecords";
import { namedIn } from "@mini/sdk/atNames";

type Fields = Readonly<Record<string, unknown>>;
export interface NoteField { name: string; words: string }
export interface Person { id: string; name: string }
/** One change of a record, as the Portal keeps it. `began` stays the same while one person goes on with it. */
export interface Change { seq: number; kind: string; by: string; began: number; before: Fields | null; after: Fields | null }
/** `line`: what was written where they are named, with "@" and their name as it stands there. */
export interface NewName { person: Person; field: NoteField; line: string }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === "number" ? v : 0);
/** What the Portal answers about one record: its changes, the newest first, and the record as it is now. */
export function readPast(raw: unknown, id: string): { changes: Change[]; now: Fields | null } {
  const r = isObj(raw) ? raw : {}, value = (v: unknown) => (isObj(v) ? v : null);
  return {
    changes: (Array.isArray(r.changes) ? r.changes : []).flatMap((c: unknown): Change[] => (isObj(c) && c.id === id && typeof c.kind === "string" && typeof c.by === "string" ? [{ seq: num(c.seq), kind: c.kind, by: c.by, began: num(c.began), before: value(c.before), after: value(c.after) }] : [])),
    now: isObj(r.now) ? value(r.now.value) : null,
  };
}

/** Where a line begins as a list, a heading or a box to tick, that is how it looks and not what it says. */
const said = (line: string): string => line.trim().replace(/^(?:(?:[-*•]|#{1,6}|\d{1,3}[.)])\s+)?(?:\[[ xX]?\]\s+)?/, "").trim();
const linesOf = (v: Fields | null, fields: readonly NoteField[]): { field: NoteField; line: string }[] =>
  fields.flatMap((field) => { const text = v?.[field.name]; return typeof text === "string" ? text.split("\n").map((l) => ({ field, line: said(l) })).filter((l) => l.line) : []; });
/** Whether a long text can name anybody at all. */
export const mayName = (v: unknown, fields: readonly NoteField[]): boolean => isObj(v) && fields.some((f) => typeof v[f.name] === "string" && /@[\p{L}\p{N}]/u.test(v[f.name] as string));

/**
 * The people `change` names who were not named there before, each once, and the names it added that stand for more than one of them.
 * Whoever is named as often as before is not told again, and neither is anybody by a line that stood in the record at any time before:
 * text that was moved to another field, or that came back with an undo, was read long ago. `now`: a name taken out again since tells nobody.
 */
export function newNames(change: Change, older: readonly Change[], now: Fields | null, fields: readonly NoteField[], people: readonly Person[]): { named: NewName[]; unclear: string[] } {
  const none = { named: [], unclear: [] };
  // Put back, or made one of two records: nobody wrote that just now.
  if ((change.kind !== "add" && change.kind !== "edit") || joinedFrom(change.after).length > joinedFrom(change.before).length) return none;
  const after = linesOf(change.after, fields), before = linesOf(change.before, fields), there = linesOf(now, fields);
  const seen = new Set([...before, ...older.flatMap((c) => [...linesOf(c.before, fields), ...linesOf(c.after, fields)])].map((l) => l.line));
  const count = (lines: readonly { line: string }[]) => {
    const of = new Map<string, number>(), unclear = new Set<string>();
    for (const l of lines) { const r = namedIn(l.line, people); for (const n of r.named) of.set(n.person.id, (of.get(n.person.id) ?? 0) + 1); for (const u of r.unclear) unclear.add(u); }
    return { of, unclear };
  };
  const was = count(before), is = count(after), stands = there.filter((l) => !seen.has(l.line));
  return {
    named: people.flatMap((person): NewName[] => {
      if ((is.of.get(person.id) ?? 0) <= (was.of.get(person.id) ?? 0)) return [];
      const at = stands.find((l) => namedIn(l.line, people).named.some((n) => n.person.id === person.id));
      return at ? [{ person, ...at }] : [];
    }),
    unclear: [...is.unclear].filter((u) => !was.unclear.has(u)),
  };
}

/** The most of one line that goes along: the rest is in the record, one press away. */
const LINE = 300;
/** The line as `person` gets it. Only they are mentioned: whoever else it names has a message of their own, or was told before. */
export function wordsFor(line: string, person: Person, people: readonly Person[]): { body: string; plain: string } {
  const at = namedIn(line, people).named.find((n) => n.person.id === person.id), from = at && at.to > LINE ? Math.max(0, at.from - LINE / 2) : 0;
  // The Portal tells whoever a word that begins with "@" is the name or the address of, and the form a mention is kept in, typed by hand.
  const clean = (s: string) => s.replace(/(^|\s)@+(?=\S)/g, "$1").replace(/@\{/g, "@ {").replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, ""), head = `${from ? "…" : ""}${clean(line.slice(from, at?.from ?? 0))}`, to = at?.to ?? 0, end = from + LINE;
  const tail = `${clean(line.slice(to, Math.max(to, end)))}${line.length > Math.max(to, end) ? "…" : ""}`;
  return { body: `${head}@{user:${person.id}}${tail}`, plain: `${head}${line.slice(at?.from ?? 0, to)}${tail}` };
}
