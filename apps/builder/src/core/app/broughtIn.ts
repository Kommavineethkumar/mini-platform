// What came in together from a spreadsheet, and the way to take it back later (docs/design/builder-app-import.md, "Taking it back").
//
// Each record says so itself, in `broughtIn` beside its fields: nothing else has to be kept, in Mini or in the Portal, and it goes
// where the record goes when the records are shared or a copy of them is kept. A record that was only changed by it holds what those
// fields said before. The app never sees it (records.ts `copy`). One closed function, serialised with `toString()` into the window's file.
import type { AppRecord, Move, recordTools, TableSpec } from "./records";

/** The field, beside those of the app. An app with a field of that name keeps its own, and can take an import back only until it is closed. */
export const BROUGHT_IN = "broughtIn";

/** What a record says of the spreadsheet it came from. Short names: it is kept with every record. */
export interface BroughtIn {
  /** Which import. */
  i: string;
  /** When, by the clock of whoever did it. */
  t: number;
  /** Who, where the records are shared. */
  by?: { id: string; name: string };
  /** A record that is new by it: a sum of what it held, to see whether it was changed since. */
  s?: string;
  /** A record that was here already: each field that it changed, as it was, and a sum of what it became. */
  w?: Record<string, [was: unknown, now: string]>;
  /** What stood here before. One step back, not the whole past. */
  p?: BroughtIn;
}

export interface Import {
  id: string;
  at: number;
  by?: { id: string; name: string };
  /** Per table: the records that are there because of it, and those it changed. */
  tables: { t: TableSpec; added: AppRecord[]; changed: AppRecord[] }[];
}
/** What taking an import back comes to. Nothing is saved by it. */
export interface TakenBack {
  moves: Move[];
  removed: number;
  restored: number;
  /** Changed since: they stay as they are, or what was changed since does. */
  later: { t: TableSpec; r: AppRecord }[];
  /** Another record that stays needs these. */
  needed: { t: TableSpec; r: AppRecord }[];
  /** Not this person's to change. */
  theirs: number;
}

export function importBook(tools: ReturnType<typeof recordTools>, tables: readonly TableSpec[], field: string) {
  /** What was in a record, in the fewest signs. */
  const sum = (v: unknown): string => {
    const s = JSON.stringify(v ?? null);
    let a = 7;
    let b = 5381;
    for (let i = 0; i < s.length; i++) {
      a = (Math.imul(a, 31) + s.charCodeAt(i)) | 0;
      b = (Math.imul(b, 33) ^ s.charCodeAt(i)) | 0;
    }
    return `${s.length.toString(36)}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
  };
  const own = (t: TableSpec) => t.fields.filter((f) => !f.works);
  /** Only what is filled in: a field that a later version of the app adds is empty and changes nothing. */
  const whole = (t: TableSpec, r: AppRecord) => sum(own(t).filter((f) => !tools.blank(r[f.name])).map((f) => [f.name, r[f.name]]));
  const alike = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  type Field = TableSpec["fields"][number];
  /** What the record said under a name that this field had before, while that is still what it says: a later version may use other words. */
  const before = (t: TableSpec, f: Field, r: AppRecord, name: string | undefined): unknown => {
    const old = name === undefined || name === f.name ? undefined : (r as Record<string, unknown>)[name];
    if (old !== undefined && alike(tools.read(t, { id: r.id, [String(name)]: old })?.[f.name], r[f.name])) return old;
    const words = Object.entries(f.was ?? {}).filter(([, now]) => now === r[f.name]);
    return words.length === 1 ? words[0]?.[0] : r[f.name];
  };
  /** The same as `whole`, by the first name and word of each field, so that a version that gives them others finds the record as it came. */
  const first = (t: TableSpec, r: AppRecord) => sum(own(t).filter((f) => !tools.blank(r[f.name])).map((f): [string, unknown] => {
    const name = f.moved?.[f.moved.length - 1]?.name;
    return [name ?? f.name, before(t, f, r, name)];
  }).sort(([a], [b]) => (a < b ? -1 : 1)));
  const takes = (t: TableSpec) => !t.fields.some((f) => f.name === field);
  const said = (r: AppRecord): BroughtIn | null => {
    const v = (r as Record<string, unknown>)[field] as BroughtIn | null | undefined;
    return v && typeof v === "object" && typeof v.i === "string" && typeof v.t === "number" && (v.w === undefined || (!!v.w && typeof v.w === "object")) ? v : null;
  };
  const without = (r: AppRecord): AppRecord => {
    const { [field]: _said, ...rest } = r as Record<string, unknown>;
    return rest as AppRecord;
  };

  /** The same changes, with each record saying where it came from. */
  const stamp = (moves: readonly Move[], by?: { id: string; name: string }): Move[] => {
    const at = { i: tools.id(), t: Date.now(), ...(by ? { by } : {}) };
    return moves.map((m) => {
      const t = tables.find((x) => x.name === m.table);
      const { from, to } = m;
      if (!t || !to || !takes(t)) return m;
      const had = from && said(from);
      const w = from && Object.fromEntries(own(t).filter((f) => !alike(from[f.name], to[f.name])).map((f) => [f.name, [from[f.name] ?? null, sum(to[f.name])] as [unknown, string]]));
      // Long texts twice would not fit in one record: then only Undo right after it brings them back.
      const { p: _before, ...last } = had ?? ({} as BroughtIn);
      const out = { ...without(to), [field]: { ...at, ...(w ? { w } : { s: first(t, to) }), ...(had ? { p: last } : {}) } } as AppRecord;
      return JSON.stringify(out).length > 60_000 ? m : { ...m, to: out };
    });
  };

  /** Every import that something is left of, the last one first. */
  const list = (rowsOf: (table: string) => AppRecord[]): Import[] => {
    const out = new Map<string, Import>();
    for (const t of tables)
      for (const r of takes(t) ? rowsOf(t.name) : [])
        for (const b of [said(r), said(r)?.p]) {
          if (!b?.i) continue;
          // Brought in before the records were shared: whoever shared them did it.
          const who = b.by ?? (!b.w && typeof r.addedBy === "string" ? { id: String(r.addedById ?? ""), name: r.addedBy } : undefined);
          const one = out.get(b.i) ?? { id: b.i, at: b.t, ...(who && typeof who.name === "string" ? { by: { id: String(who.id), name: who.name.slice(0, 80) } } : {}), tables: [] };
          out.set(b.i, one);
          let here = one.tables.find((x) => x.t === t);
          if (!here) {
            here = { t, added: [], changed: [] };
            one.tables.push(here);
          }
          (b.w ? here.changed : here.added).push(r);
        }
    return [...out.values()].sort((a, b) => b.at - a.at);
  };

  /** Leaves out of `moves` what would take away a record that one which stays points to. */
  const keepNeeded = (moves: Move[], rowsOf: (table: string) => AppRecord[]): { moves: Move[]; needed: TakenBack["needed"] } => {
    const going = new Map(moves.map((m): [string, Move] => [`${m.table}/${(m.from ?? m.to)?.id}`, m]));
    const kept = new Map(tables.map((t) => [t.name, rowsOf(t.name)] as const));
    const needed: TakenBack["needed"] = [];
    // A record that stays for another one needs its own in turn.
    for (let more = true; more; ) {
      more = false;
      for (const t of tables) {
        const links = t.fields.filter((f) => f.type === "link" && f.table);
        if (links.length === 0) continue;
        for (const r of kept.get(t.name) ?? []) {
          const m = going.get(`${t.name}/${r.id}`);
          const stays = m ? m.to : r;
          for (const f of stays ? links : []) {
            const key = `${f.table}/${String(stays?.[f.name] ?? "")}`;
            const other = going.get(key);
            if (!other || other.to || !other.from) continue;
            going.delete(key);
            needed.push({ t: tables.find((x) => x.name === f.table) as TableSpec, r: other.from });
            more = true;
          }
        }
      }
    }
    return { moves: [...going.values()], needed };
  };

  /** Works out what takes the import back. `all`: also the records that were changed since they came. */
  const back = (id: string, rowsOf: (table: string) => AppRecord[], may: (what: "edit" | "remove", table: string, id: string) => boolean, all = false): TakenBack => {
    const now = Date.now();
    const moves: Move[] = [];
    const later: TakenBack["later"] = [];
    let theirs = 0;
    for (const t of tables)
      for (const r of takes(t) ? rowsOf(t.name) : []) {
        const top = said(r);
        const b = top?.i === id ? top : top?.p?.i === id ? top.p : null;
        if (!top || !b) continue;
        if (!may(b.w ? "edit" : "remove", t.name, r.id)) {
          theirs++;
          continue;
        }
        if (!b.w) {
          if (all || b.s === first(t, r) || b.s === whole(t, r)) moves.push({ table: t.name, from: r, to: null });
          else later.push({ t, r });
          continue;
        }
        const was = b.w;
        // A field may have another name by now (records.ts, "A field that changed").
        const at = (n: string) => own(t).find((f) => f.name === n) ?? own(t).find((f) => f.moved?.some((o) => o.name === n));
        const names = Object.keys(was).filter(at);
        const same = names.filter((n) => { const f = at(n) as Field; return [r[f.name], before(t, f, r, n)].some((v) => sum(v) === was[n]?.[1]); });
        if (same.length < names.length) later.push({ t, r });
        if (same.length === 0) continue;
        const rest = without(r) as Record<string, unknown>;
        const last = b === top ? top.p : undefined;
        const put: Record<string, unknown> = {};
        for (const n of same) {
          const f = at(n) as Field;
          const v = was[n]?.[0];
          put[f.name] = tools.blank(v) ? tools.empty(f) : (tools.read(t, { id: r.id, [n]: v })?.[f.name] ?? tools.empty(f));
        }
        Object.assign(rest, tools.along(t, put, r));
        // What it said before this import is what it says again.
        if (last) rest[field] = last;
        else if (b !== top) {
          const { p: _gone, ...still } = top;
          rest[field] = still;
        }
        const to = { ...rest, updatedAt: now } as AppRecord;
        // The import finished one that comes back: the next one, which nobody has touched, goes with it.
        const got = t.repeats ? tools.roll(t, r, to, (k) => rowsOf(t.name).find((o) => o.id === k)) : { to };
        const next = got.drop && may("remove", t.name, got.drop) && !tools.linked([...tables], t, got.drop, (n) => tools.over(new Map(rowsOf(n).map((o) => [o.id, o])))) ? rowsOf(t.name).find((o) => o.id === got.drop) : undefined;
        moves.push({ table: t.name, from: r, to: !got.drop ? to : next ? got.to : (got.stays ?? to) });
        if (next) moves.push({ table: t.name, from: next, to: null });
      }
    const kept = keepNeeded(moves, rowsOf);
    return { ...kept, removed: kept.moves.filter((m) => !m.to).length, restored: kept.moves.filter((m) => m.to).length, later, theirs };
  };

  return { stamp, list, back, keepNeeded };
}
