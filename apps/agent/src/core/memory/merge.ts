// Two writers of one scope's notes. An engine reads the notes, works on them and writes them back whole; another window, a run
// or a bot may have written in between. What this writer did since it read is then done again on what is there now: a note
// added, changed or forgotten by either stays added, changed or forgotten.
import { normalize } from "./helpers";

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** What names a row: its id, or a mark's own words (`[mark, until]`). A row that cannot be read is its own name. */
const nameOf = (v: unknown): string => (isRow(v) && typeof v.id === "string" ? v.id : Array.isArray(v) && typeof v[0] === "string" ? v[0] : JSON.stringify(v));
const byName = (v: unknown) => new Map(list(v).map((x) => [nameOf(x), x]));

/** `theirs` with the fields this writer changed since `base`. */
function fields(base: Row, ours: Row, theirs: Row): Row {
  const out: Row = { ...theirs };
  for (const k of new Set([...Object.keys(base), ...Object.keys(ours)])) {
    if (same(base[k], ours[k])) continue;
    if (ours[k] === undefined) delete out[k];
    else out[k] = ours[k];
  }
  return out;
}

/** What this writer did to a list, done to `theirs`: rows it took out go, rows it changed keep its changes. Answers the rows it added too. */
function rows(base: unknown, ours: unknown, theirs: unknown): { left: unknown[]; added: unknown[] } {
  const was = byName(base), mine = byName(ours), now = byName(theirs);
  const left = list(theirs).flatMap((t) => {
    const name = nameOf(t), b = was.get(name), o = mine.get(name);
    if (b === undefined) return [t];
    if (o === undefined) return [];
    return [isRow(b) && isRow(o) && isRow(t) ? fields(b, o, t) : same(b, o) ? t : o];
  });
  return { left, added: list(ours).filter((o) => !was.has(nameOf(o)) && !now.has(nameOf(o))) };
}

/** The same thing noted twice at the same moment is one note. */
const twin = (a: Row) => (b: unknown) =>
  isRow(b) && b.type === a.type && b.status === a.status && b.room === a.room && same(b.digest, a.digest) && normalize(String(b.text)) === normalize(String(a.text));

/**
 * One stored shard (types.ts `Shard`, as storage keeps it) out of three: what this writer read, what it would write, and what
 * is stored now. The order stays theirs, with this writer's new notes first, as a save puts them.
 */
export function mergeShard(base: unknown, ours: object, theirs: unknown): Row {
  const b = isRow(base) ? base : {}, o = ours as Row, t = isRow(theirs) ? theirs : {};
  const items = rows(b.items, o.items, t.items), log = rows(b.log, o.log, t.log);
  const fresh = items.added.filter((x) => !(isRow(x) && items.left.some(twin(x))));
  const kept = new Set([...fresh, ...items.left].map(nameOf));
  const known = byName(b.items), own = byName(o.items), told = byName(b.log), mine = byName(o.log);
  /** This writer took the note out. */
  const gone = (e: unknown) => isRow(e) && typeof e.itemId === "string" && known.has(e.itemId) && !own.has(e.itemId);
  // A new line about a note that the other writer took out, or that turned out to be there already, says nothing any more: with
  // it would come back the words of a forgotten note.
  const lines = log.added.filter((e) => !isRow(e) || typeof e.itemId !== "string" || kept.has(e.itemId) || gone(e));
  // This writer's own line, already stored by an earlier try, is not another's.
  const theirLines = log.left.filter((e) => told.has(nameOf(e)) || mine.has(nameOf(e)) || !gone(e));
  const marks = (k: string) => { const m = rows(b[k], o[k], t[k]), all = [...m.left, ...m.added]; return all.length ? { [k]: all } : {}; };
  const { items: _i, log: _l, declined: _d, forgotten: _f, ...rest } = fields(b, o, t);
  return { ...rest, items: [...fresh, ...items.left], log: [...theirLines, ...lines], ...marks("declined"), ...marks("forgotten") };
}
