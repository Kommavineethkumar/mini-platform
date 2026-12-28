// Many records at once, without a screen (docs/design/builder-app-records-table.md): what a search looks through, a sorted column,
// one field changed in many, many deleted, and records that are likely the same made into one. Each act comes to a list of `Move`s
// worked out from the records as they are at that moment; the window (bulkPanel.ts) saves them and can take them back.
//
// One closed function, serialised with `toString()` into the file of the Records window: nothing outside its own body. No DOM.
import type { AppRecord, Move, recordTools, TableField, TableSpec } from "./records";

type Tools = ReturnType<typeof recordTools>;

/** What an act comes to. Nothing is saved by it. */
export interface BulkPlan {
  moves: Move[];
  /** Records it leaves as they are, because they would not fit, and why. */
  left: { id: string; message: string }[];
  /** Records that had the value already. */
  already: number;
  /** Links to what goes that are emptied, or point at the kept record instead. */
  links: number;
}
export interface Twins {
  ids: string[];
  /** The fields that say they are the same. */
  by: TableField[];
}

export function recordBulk(tools: Tools, tables: readonly TableSpec[], rowsOf: (table: string) => AppRecord[]) {
  /** Kinds a person can set here. Any other (a file, one worked out from others, one newer than this) is only shown. */
  const CAN = ["text", "long", "number", "date", "datetime", "yesno", "choice", "link", "email", "url", "list"];
  const canSet = (f: TableField) => CAN.includes(f.type) && !f.works;
  /** Records with what works itself out filled in, for as long as each is the same one. */
  const whole = new WeakMap<AppRecord, AppRecord>();
  /** What a record has in a field, also in one that works itself out. */
  const value = (t: TableSpec, r: AppRecord, f: TableField): unknown => {
    if (!f.works) return r[f.name];
    let full = whole.get(r);
    if (!full) {
      full = tools.work(t, r);
      whole.set(r, full);
    }
    return full[f.name];
  };
  /** Small letters, no accents, single spaces: how two people write one name. */
  const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  const specOf = (name: string | undefined) => tables.find((t) => t.name === name);

  /** Names of linked records, until one of them changes. */
  const names = new Map<string, Map<string, string>>();
  const nameOf = (table: string | undefined, id: unknown) => {
    const spec = specOf(table);
    if (!spec || !id) return "";
    let known = names.get(spec.name);
    if (!known) {
      known = new Map(rowsOf(spec.name).map((r) => [r.id, tools.title(spec, r)]));
      names.set(spec.name, known);
    }
    return known.get(String(id)) ?? "";
  };
  const numbers = new Intl.NumberFormat(undefined, { maximumFractionDigits: 10 });
  const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
  const moment = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
  const dates = new Map<string, string>();
  /** A value as a person reads it. */
  const show = (f: TableField, v: unknown): string => {
    if (v === null || v === undefined || v === "") return "";
    if (f.type === "yesno") return v === true ? "Yes" : "No";
    if (f.type === "link") return nameOf(f.table, v);
    if (typeof v === "number") return numbers.format(v);
    if ((f.type === "date" || f.type === "datetime") && typeof v === "string") {
      let words = dates.get(v);
      if (words === undefined) {
        const d = new Date(f.type === "date" ? `${v}T00:00` : v);
        words = Number.isNaN(d.getTime()) ? v : (f.type === "date" ? day : moment).format(d);
        dates.set(v, words);
      }
      return words;
    }
    if (Array.isArray(v)) return v.map((x) => (x && typeof x === "object" ? String((x as { name?: unknown }).name ?? "") : String(x))).join(", ");
    if (typeof v === "object") return typeof (v as { name?: unknown }).name === "string" ? (v as { name: string }).name : "";
    return typeof v === "boolean" ? (v ? "Yes" : "No") : String(v);
  };

  // ---- finding

  /** What a search looks through, kept for as long as the record is the same one: a changed record is a new object. */
  let texts = new WeakMap<AppRecord, string>();
  const text = (t: TableSpec, r: AppRecord): string => {
    let out = texts.get(r);
    if (out === undefined) {
      const parts: string[] = [];
      for (const f of t.fields) {
        const v = value(t, r, f);
        const words = show(f, v);
        if (words) parts.push(words);
        // "1200" and "2026-03" find what is shown as "1,200" and "Mar 1, 2026".
        if (typeof v === "number" || f.type === "date" || f.type === "datetime") parts.push(String(v ?? ""));
      }
      out = fold(parts.join("\n"));
      texts.set(r, out);
    }
    return out;
  };
  /** Call it when records changed. True when names of linked records did, and what is prepared starts over. */
  const changed = () => {
    let other = false;
    for (const [table, was] of Array.from(names)) {
      const spec = specOf(table) as TableSpec;
      const now = new Map(rowsOf(table).map((r) => [r.id, tools.title(spec, r)]));
      if (now.size !== was.size || Array.from(now).some(([id, name]) => was.get(id) !== name)) other = true;
      names.set(table, now);
    }
    if (other) texts = new WeakMap();
    return other;
  };
  const search = (t: TableSpec, rows: AppRecord[], words: string) => {
    const all = fold(words).split(" ").filter(Boolean);
    return all.length === 0 ? rows : rows.filter((r) => { const s = text(t, r); return all.every((w) => s.includes(w)); });
  };
  /** Empty ones last, whichever way round. */
  const sort = (rows: AppRecord[], f: TableField, down: boolean) => {
    const order = new Map((f.options ?? []).map((o, i) => [o, i] as const));
    const t = tables.find((x) => x.fields.includes(f));
    const key = (r: AppRecord): string | number | null => {
      const v = t ? value(t, r, f) : r[f.name];
      if (f.type === "choice") return order.get(String(v)) ?? (tools.blank(v) ? null : order.size);
      if (typeof v === "number") return v;
      if (typeof v === "boolean") return v ? 0 : 1;
      return (f.type === "date" || f.type === "datetime" ? String(v ?? "") : fold(show(f, v))) || null;
    };
    const keyed = rows.map((r) => [key(r), r] as const);
    const way = down ? -1 : 1;
    const words = new Intl.Collator(undefined, { numeric: true });
    keyed.sort(([a], [b]) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : way * (typeof a === "number" && typeof b === "number" ? a - b : words.compare(String(a), String(b)))));
    return keyed.map(([, r]) => r);
  };

  // ---- acts

  const byId = (table: string) => new Map(rowsOf(table).map((r) => [r.id, r]));
  const overAll = () => {
    const maps = new Map<string, ReturnType<Tools["over"]>>();
    return (table: string) => {
      let rows = maps.get(table);
      if (!rows) {
        rows = tools.over(byId(table));
        maps.set(table, rows);
      }
      return rows;
    };
  };
  const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const said = (err: unknown) => (err instanceof Error ? err.message : String(err));

  /** Sets one field of many. It throws when the value itself is no good; a record it would not fit is left. */
  const change = (t: TableSpec, ids: Iterable<string>, f: TableField, given: unknown): BulkPlan => {
    if (!canSet(f)) throw new Error(`The ${tools.say(f)} cannot be changed here.`);
    const over = overAll();
    const empty = tools.blank(given);
    if (empty && f.required) throw new Error(`Each ${t.one} must have ${/^[aeiou]/i.test(tools.say(f)) ? "an" : "a"} ${tools.say(f)}.`);
    const to = empty ? null : tools.value([...tables], f, given, over, true);
    const now = byId(t.name);
    const plan: BulkPlan = { moves: [], left: [], already: 0, links: 0 };
    for (const id of ids) {
      const from = now.get(id);
      if (!from) continue;
      try {
        const next = tools.rules(t, tools.make([...tables], t, { [f.name]: to }, from, over, true), from);
        // Only this field: the others are not even written down again.
        if (same(next[f.name], from[f.name])) plan.already++;
        else {
          const to = { ...from, ...tools.along(t, { [f.name]: next[f.name] }, from), updatedAt: Date.now() };
          // Finished here like anywhere else. Set back, it is set back alone: Undo takes both.
          const got = tools.roll(t, from, to, (k) => now.get(k));
          plan.moves.push({ table: t.name, from, to: got.stays ?? got.to });
          if (got.next) plan.moves.push({ table: t.name, from: null, to: got.next });
        }
      } catch (err) {
        plan.left.push({ id, message: said(err) });
      }
    }
    return plan;
  };

  /** Every link to `t`, in any table. */
  const linksTo = (t: TableSpec) => tables.flatMap((o) => o.fields.filter((f) => f.type === "link" && f.table === t.name).map((f) => ({ o, f })));

  /**
   * Deletes many, and empties the links to them. One that another record must have stays, as with Mini's Agent (`needed`). `may`:
   * whether this person may change that record; a link in one that is not theirs is left, as when the app deletes one by itself.
   */
  const remove = (t: TableSpec, ids: Iterable<string>, may: (table: string, id: string) => boolean = () => true): BulkPlan => {
    const now = byId(t.name);
    const gone = new Map(Array.from(ids).flatMap((id): [string, AppRecord][] => { const r = now.get(id); return r ? [[id, r]] : []; }));
    const plan: BulkPlan = { moves: [], left: [], already: 0, links: 0 };
    const links = linksTo(t);
    for (const { o, f } of links)
      if (f.required && o.name !== t.name)
        for (const r of rowsOf(o.name)) {
          const id = String(r[f.name] ?? "");
          if (gone.delete(id)) plan.left.push({ id, message: o.many });
        }
    const cleared = new Map<string, Move>();
    for (const { o, f } of links)
      if (!f.required)
        for (const r of rowsOf(o.name)) {
          if (!gone.has(String(r[f.name] ?? "")) || (o.name === t.name && gone.has(r.id)) || !may(o.name, r.id)) continue;
          const had = cleared.get(`${o.name}:${r.id}`);
          cleared.set(`${o.name}:${r.id}`, { table: o.name, from: r, to: { ...(had?.to ?? r), [f.name]: null, updatedAt: Date.now() } });
          plan.links++;
        }
    // The links first: stopped halfway, none points at nothing.
    plan.moves.push(...cleared.values(), ...Array.from(gone.values(), (from): Move => ({ table: t.name, from, to: null })));
    return plan;
  };

  // ---- the same one twice

  const isPhone = (f: TableField) => f.type === "text" && /phone|mobil|m[oó]vil|\bcell|\btel(?!l)|whatsapp/i.test(tools.say(f));
  /** What tells that two are the same: email addresses, phone numbers and the name. */
  const marks = (t: TableSpec) => t.fields.filter((f) => f.type === "email" || isPhone(f) || (f.name === t.title && (f.type === "text" || f.type === "long")));
  const mark = (f: TableField, v: unknown): string => {
    if (typeof v !== "string") return "";
    if (!isPhone(f)) return fold(v).replace(/ /g, "");
    // With and without the country in front is one number.
    const digits = v.replace(/\D/g, "").replace(/^0+/, "");
    return digits.length < 6 ? "" : digits.slice(-9);
  };
  const twins = (t: TableSpec): Twins[] => {
    // One that comes back is there once for each time: only the newest can be the same one as another.
    const rows = tools.newest(t, rowsOf(t.name));
    const up = rows.map((_, i) => i);
    const top = (i: number): number => {
      while (up[i] !== i) i = up[i] = up[up[i] as number] as number;
      return i;
    };
    const by = marks(t);
    const shared = new Map<number, Set<TableField>>();
    const hits: [number, TableField][] = [];
    // An email address in one field is the same address in another; a name is not.
    const seen = new Map<string, number>();
    for (const f of by) {
      const kind = f.type === "email" ? "e" : isPhone(f) ? "p" : "n";
      rows.forEach((r, i) => {
        const key = mark(f, r[f.name]);
        if (!key) return;
        const first = seen.get(kind + key);
        if (first === undefined) seen.set(kind + key, i);
        else if (first !== i) {
          up[Math.max(top(i), top(first))] = Math.min(top(i), top(first));
          hits.push([i, f]);
        }
      });
    }
    for (const [i, f] of hits) shared.set(top(i), (shared.get(top(i)) ?? new Set()).add(f));
    const groups = new Map<number, string[]>();
    rows.forEach((r, i) => {
      if (!shared.has(top(i))) return;
      const ids = groups.get(top(i));
      if (ids) ids.push(r.id);
      else groups.set(top(i), [r.id]);
    });
    const out = Array.from(groups, ([i, ids]): Twins => ({ ids, by: by.filter((f) => shared.get(i)?.has(f)) }));
    // An address or a number says more than a name.
    const weak = (g: Twins) => (g.by.every((f) => f.type !== "email" && !isPhone(f)) ? 1 : 0);
    return out.sort((a, b) => weak(a) - weak(b));
  };
  /** The one to offer: with the most in it, then the oldest. */
  const best = (t: TableSpec, group: AppRecord[]) => {
    const full = (r: AppRecord) => t.fields.filter((f) => !tools.blank(r[f.name])).length;
    return group.reduce((a, b) => (full(b) > full(a) ? b : a));
  };
  /** What the kept one gets from the others: the first that has something, and only where that keeps to the records' own checks. */
  const fill = (t: TableSpec, kept: AppRecord, others: AppRecord[]): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    const going = new Set(others.map((r) => r.id));
    const over = overAll();
    // The others are deleted in the same act, so what only one may have is free.
    const held = (f: TableField, v: unknown) => rowsOf(t.name).find((r) => r.id !== kept.id && !going.has(r.id) && fold(String(r[f.name] ?? "")) === fold(String(v)));
    for (const f of t.fields) {
      if ((!canSet(f) && f.type !== "file" && f.type !== "record") || !tools.blank(kept[f.name])) continue;
      for (const r of others) {
        const v = r[f.name];
        if (tools.blank(v) || (f.type === "link" && f.table === t.name && (v === kept.id || going.has(String(v))))) continue;
        try {
          out[f.name] = tools.make([...tables], t, { ...out, [f.name]: v }, kept, over, true, held)[f.name];
          break;
        } catch {
          // What does not fit there stays out, and is in the note of what goes (the others are on the screen).
        }
      }
    }
    return out;
  };
  /** Keeps one of them: its empty fields are filled, links to the others point at it, and the others go. */
  const join = (t: TableSpec, keep: string, ids: string[]): BulkPlan & { filled: Record<string, unknown> } => {
    const now = byId(t.name);
    const kept = now.get(keep);
    const others = ids.flatMap((id) => { const r = id === keep ? undefined : now.get(id); return r ? [r] : []; });
    if (!kept || others.length === 0) throw new Error(`One of these ${t.many} is not there any more.`);
    const filled = fill(t, kept, others);
    const going = new Set(others.map((r) => r.id));
    const edits = new Map<string, Move>();
    const edit = (table: string, r: AppRecord, fields: Record<string, unknown>) => {
      const now = edits.get(`${table}:${r.id}`)?.to ?? r;
      const spec = tables.find((o) => o.name === table);
      edits.set(`${table}:${r.id}`, { table, from: r, to: { ...now, ...(spec ? tools.along(spec, { ...fields }, now) : fields), updatedAt: Date.now() } });
    };
    if (Object.keys(filled).length > 0) edit(t.name, kept, filled);
    let links = 0;
    for (const { o, f } of linksTo(t))
      for (const r of rowsOf(o.name)) {
        if (!going.has(String(r[f.name] ?? "")) || (o.name === t.name && going.has(r.id))) continue;
        // A record does not belong to itself.
        edit(o.name, r, { [f.name]: o.name === t.name && r.id === keep && !f.required ? null : keep });
        links++;
      }
    return { moves: [...edits.values(), ...others.map((from): Move => ({ table: t.name, from, to: null }))], left: [], already: 0, links, filled };
  };

  return { canSet, value, fold, show, text, changed, search, sort, change, remove, marks, twins, best, join };
}
