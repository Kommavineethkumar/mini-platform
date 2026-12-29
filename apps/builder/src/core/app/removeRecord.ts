// Removing one record of a made app, with what hangs on it said first (docs/design/builder-app-ties.md): what goes with it, what stays
// without it, and what cannot do without it. `mini.removeRecord` asks in the window Mini draws around a record (openRecord.ts), and only
// when there is something to say; the `editor` block and Mini's ready-made apps remove through it. It reads what this page has, so it
// names nothing the person could not open here. Pure: no DOM, no Preact.
import type { recordWords } from "./openRecord";
import type { AppRecord, TableField, TableSpec } from "./records";

/** The records of one table that a removal does the same to. */
export interface Tied {
  t: TableSpec;
  rows: AppRecord[];
  /** What happens to them, in words. */
  says: string;
  /** They are lost with it. */
  lost?: boolean;
}
/** What is asked before a record goes. */
export interface Question {
  t: TableSpec;
  r: AppRecord;
  /** Records that must have it are in the way, so there is nothing to press yet. */
  held: boolean;
  groups: Tied[];
  lines: string[];
  /** How many go in all. */
  all: number;
  press(): void;
}
interface Kept {
  all(): AppRecord[];
  /** The ones out of the way: they hang on it as much as the rest. */
  archived?(): AppRecord[];
  get(id: string): AppRecord | null;
  update(id: string, patch: Record<string, unknown>): AppRecord;
  remove?(id: string): AppRecord | null;
  restore?(record: AppRecord, saved?: AppRecord): AppRecord | null;
}
interface Page {
  table(name: string): Kept;
  can?(what: string, table?: string, record?: string): boolean;
  comments?(table: string, id: string): { count: number } | null;
  links?(table: string, id: string): { task?: unknown } | null;
}
/** `done` hears the way back and the record, once it is gone. `parts`: what is removed with it, as [table, the link that says whose it is]. */
export type RemoveRecord = (table: unknown, id: unknown, done?: (undo: () => void, gone: AppRecord) => void, parts?: readonly (readonly [string, string])[]) => void;

/** Stringified into the page: nothing outside its own body may be used. `ask` shows a question until it is answered, and `close` ends it. */
export function recordRemoval(tables: readonly TableSpec[], words: ReturnType<typeof recordWords>, mini: () => Page, sheet: () => { ask(read: () => Question | null): void; close(): void }): RemoveRecord {
  const { say } = words;
  const spec = (name: unknown) => tables.find((o) => o.name === String(name).trim().toLowerCase());
  type Tie = { t: TableSpec; r: AppRecord; fields: TableField[] };
  const key = (t: string, id: unknown) => `${t} ${String(id)}`;

  const look = (t: TableSpec, r: AppRecord, parts: readonly (readonly [string, string])[]) => {
    const may = (what: string, o: TableSpec, x: AppRecord) => mini().can?.(what, o.name, x.id) ?? true;
    const read = new Map<string, AppRecord[]>();
    // An example belongs to examples only, and the person's own to their own.
    const all = (o: TableSpec) => read.get(o.name) ?? read.set(o.name, [...mini().table(o.name).all(), ...(mini().table(o.name).archived?.() ?? [])].filter((x) => x.demo === r.demo)).get(o.name) as AppRecord[];
    const going = new Map<string, { t: TableSpec; r: AppRecord }>([[key(t.name, r.id), { t, r }]]);
    const along = parts.flatMap(([name, field]) => {
      const o = spec(name), f = o?.fields.find((x) => x.type === "link" && x.name === field);
      if (!o || !f) return [];
      const whose = new Map<string, AppRecord[]>();
      for (const x of all(o)) if (x[f.name]) (whose.get(String(x[f.name])) ?? whose.set(String(x[f.name]), []).get(String(x[f.name])) as AppRecord[]).push(x);
      return [{ o, f, whose }];
    });
    // It grows while it is gone through: what belongs to a part of it goes too.
    for (const up of going.values())
      for (const { o, f, whose } of along) if (f.table === up.t.name) for (const x of whose.get(up.r.id) ?? []) if (!going.has(key(o.name, x.id)) && may("remove", o, x)) going.set(key(o.name, x.id), { t: o, r: x });
    const held: Tie[] = [], freed: Tie[] = [], left: Tie[] = [];
    for (const o of tables) {
      const links = o.fields.filter((f) => f.type === "link");
      for (const x of links.length ? all(o) : []) {
        const to = links.filter((f) => x[f.name] && going.has(key(String(f.table), x[f.name])));
        if (!to.length || going.has(key(o.name, x.id))) continue;
        // One of the same kind that must have one never holds it: two could hold each other for good.
        const must = to.some((f) => f.required && f.table !== o.name);
        (must ? held : to.some((f) => f.required) || !may("edit", o, x) ? left : freed).push({ t: o, r: x, fields: to });
      }
    }
    return { going: [...going.values()], held, freed, left };
  };
  type Look = ReturnType<typeof look>;
  const sign = (l: Look) => [l.going, l.held, l.freed, l.left].map((list) => list.map((x) => key(x.t.name, x.r.id)).join()).join("|");

  const groups = (list: { t: TableSpec; r: AppRecord; fields?: TableField[] }[], says: (first: TableField[]) => string, lost = false): Tied[] => {
    const by = new Map<string, Tied & { fields: Set<TableField> }>();
    for (const { t, r, fields } of list) {
      const g = by.get(t.name) ?? by.set(t.name, { t, rows: [], says: "", lost, fields: new Set() }).get(t.name) as Tied & { fields: Set<TableField> };
      g.rows.push(r);
      for (const f of fields ?? []) g.fields.add(f);
    }
    return [...by.values()].map(({ t, rows, fields }) => ({ t, rows: rows.sort((a, b) => b.updatedAt - a.updatedAt), lost, says: says([...fields]) }));
  };

  // What a table calls a part ("partOf") goes along without the app saying so on each press.
  const own = tables.flatMap((o) => (o.partOf ? [[o.name, o.partOf] as const] : []));
  return (table, id, done, more = []) => {
    const parts = [...own, ...more];
    const t = spec(table);
    if (!t) throw new Error(`This app has no table called "${String(table)}".`);
    const find = () => mini().table(t.name).get(String(id));
    const go = (l: Look, asked = false) => {
      // What belongs to it first, and back the other way round: stopped halfway, nothing belongs to one that is not there.
      const gone = [...l.going].reverse().flatMap(({ t: o, r }) => { const was = mini().table(o.name).remove?.(r.id); return was ? [[o.name, was] as const] : []; });
      const emptied: (readonly [string, AppRecord, AppRecord])[] = [];
      if (asked) sheet().close();
      const own = gone[gone.length - 1]?.[1];
      if (!own) return;
      done?.(() => {
        for (const [o, r] of [...gone].reverse()) mini().table(o).restore?.(r);
        // Null: somebody changed it since, and theirs stays.
        for (const [o, was, now] of emptied) if (mini().table(o).get(now.id)) mini().table(o).restore?.(was, now);
      }, own);
      // The app has had its say: what it moved or removed by itself just now is left as it is.
      for (const { t: o, r, fields } of l.freed) {
        const was = mini().table(o.name).get(r.id);
        const now = was ? fields.filter((f) => was[f.name] === r[f.name]) : [];
        if (!was || !now.length) continue;
        try {
          emptied.push([o.name, was, mini().table(o.name).update(was.id, Object.fromEntries(now.map((f) => [f.name, null])))]);
        } catch { /* It does not fit its own checks any more, so it stays as it was. */ }
      }
    };
    const start = find();
    if (!start) return;
    // Not theirs to remove: nothing to ask. The shared records refuse it, and Mini says why.
    if (mini().can?.("remove", t.name, start.id) === false) {
      mini().table(t.name).remove?.(start.id);
      return;
    }
    const read = (): (Question & { l: Look }) | null => {
      const r = find();
      if (!r) return null;
      const l = look(t, r, parts);
      const said = mini().comments?.(t.name, r.id)?.count ?? 0;
      const lines = [said === 1 ? say("Its comment goes out of sight with it.") : said ? say("Its {0} comments go out of sight with it.", said) : "", mini().links?.(t.name, r.id)?.task ? say("Its task on the Board stays.") : ""].filter(Boolean);
      const held = l.held.length > 0;
      return {
        t, r, l, held, all: l.going.length,
        lines: held ? [] : lines,
        groups: held
          ? groups(l.held, () => say("They need it. Move or remove them first."))
          : [
              ...groups(l.going.slice(1), () => say("Removed with it."), true),
              ...groups(l.freed, (fields) => say("Stay, with “{0}” empty.", fields.map((f) => words.label(f)).join(", "))),
              ...groups(l.left, () => say("Stay as they are, and still name it.")),
            ],
        press: () => {
          // Worked out again: somebody may have added one while this was on the screen. Then that is said first.
          const now = read();
          if (now && !now.held && sign(now.l) === sign(l)) go(now.l, true);
          else sheet().ask(read);
        },
      };
    };
    const first = read();
    if (first && (first.groups.length || first.lines.length)) sheet().ask(read);
    else if (first) go(first.l);
  };
}
