// Copying records from the trial of an app into the app in the person's Mini (docs/design/builder-saved-data.md): what is added, and
// what looks to be there already and is left alone. Nothing there is changed.
import type { AppRecord, Move, TableSpec } from "./app/records";
import { alike, nameOf, type Rows, tools } from "./savedData";

export interface CopyPlan {
  /** Only new records, with their links pointing at what is in Mini, or comes in with them. */
  moves: Move[];
  /** Of the list itself, by name. */
  added: string[];
  here: string[];
  /** Records of other lists that come too, because these link to them. */
  more: { table: TableSpec; names: string[] }[];
  /** Links left empty and files not taken. */
  emptied: number;
}

const same = (s: string) => s.trim().toLowerCase();

/** `ids`: the records of `from` to copy. `tables`: the lists of the app as it is in Mini. */
export function planCopy(tables: readonly TableSpec[], t: TableSpec, ids: ReadonlySet<string>, from: Rows, mini: Rows): CopyPlan {
  const out: CopyPlan = { moves: [], added: [], here: [], more: [], emptied: 0 };
  const now = Date.now();
  const names = new Map<string, Map<string, AppRecord>>();
  /** The one in Mini that this looks to be: the same name, or without a name the same in everything. */
  const there = (x: TableSpec, r: AppRecord): AppRecord | undefined => {
    const name = same(tools.title(x, r));
    if (!name) return (mini.get(x.name) ?? []).find((o) => x.fields.every((f) => f.works || f.type === "file" || f.type === "link" || alike(o[f.name], r[f.name])));
    let by = names.get(x.name);
    if (!by) { by = new Map((mini.get(x.name) ?? []).map((o) => [same(tools.title(x, o)), o])); names.set(x.name, by); }
    return by.get(name);
  };
  const rowsOf = new Map(tables.map((x) => [x.name, new Map((from.get(x.name) ?? []).map((r) => [r.id, r]))]));
  /** Where a record of the trial is in Mini, or will be. */
  const placed = new Map<string, string>();
  const take = (x: TableSpec, given: AppRecord, over: readonly string[]): string => {
    const at = `${x.name}:${given.id}`, had = placed.get(at);
    if (had) return had;
    // As the version in Mini has its fields: it may be older than the one on screen.
    const r = tools.read(x, given) ?? given;
    const old = there(x, r);
    if (old) { placed.set(at, old.id); if (x === t && ids.has(given.id)) out.here.push(nameOf(x, r)); return old.id; }
    // It gets a number of its own there.
    const { [tools.noMark]: _no, [tools.askMark]: _ask, ...as } = r;
    const to = { ...as, id: tools.id(), createdAt: now, updatedAt: now } as AppRecord;
    placed.set(at, to.id);
    for (const f of x.fields) {
      if (f.type === "file" && !tools.blank(r[f.name])) { to[f.name] = f.many ? [] : null; out.emptied++; }
      if (f.type !== "link" || !r[f.name]) continue;
      const o = tables.find((y) => y.name === f.table), linked = o && rowsOf.get(o.name)?.get(String(r[f.name]));
      const inMini = o && linked && there(o, linked);
      // Lists that link to each other in a ring go in one after the other: such a link cannot be made while they come in.
      if (inMini) to[f.name] = inMini.id;
      else if (o && linked && o !== x && !over.includes(o.name)) to[f.name] = take(o, linked, [...over, x.name]);
      else { to[f.name] = ""; out.emptied++; }
    }
    out.moves.push({ table: x.name, from: null, to });
    if (x === t && ids.has(given.id)) out.added.push(nameOf(x, r));
    else { let m = out.more.find((y) => y.table === x); if (!m) { m = { table: x, names: [] }; out.more.push(m); } m.names.push(nameOf(x, r)); }
    return to.id;
  };
  for (const r of from.get(t.name) ?? []) if (ids.has(r.id)) take(t, r, []);
  return out;
}
