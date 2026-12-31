// Many records at once, without a screen (docs/design/builder-app-records-table.md): what a search looks through, a sorted column,
// one field changed in many, many deleted, and records that are likely the same made into one with the values the person picks. Each act comes to a list of `Move`s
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
  /** Records that go on naming what goes, because this person may not change them. */
  still?: number;
}
export interface Twins {
  ids: string[];
  /** The fields that say they are the same. */
  by: TableField[];
  /** Their names are nearly the same: another order of the words, "Ltd" or not, one letter. It is a guess. */
  near?: true;
}
/** What the person chose for a field: the record whose value stays, or "+" for all of them together. */
export type Picked = Record<string, string>;

/** One condition of a filter: a field (or `@added`, `@changed`, `@who`), how it is held against, and what. As it is kept on this device. */
export interface Sift { field: string; how: string; v: string }
/** What a condition can be about, and in which ways. `takes`: what the person gives with it. */
export interface SiftField { name: string; label: string; f?: TableField; hows: { how: string; label: string; takes: "pick" | "number" | "day" | "days" | "text" | "" }[] }

/** `joined`: where a record says which it was joined from (joined.ts). `me`: who is making the change, where records are shared. */
export function recordBulk(tools: Tools, tables: readonly TableSpec[], rowsOf: (table: string) => AppRecord[], joined?: { field: string; most: number }, me: () => string = () => "") {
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

  // ---- only those that…

  const two = (n: number) => String(n).padStart(2, "0");
  const dayOf = (at: number | Date) => { const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
  /** What the records of a table can be filtered by. `shared`: they say who added them. */
  const siftable = (t: TableSpec, shared: boolean): SiftField[] => {
    const none = [{ how: "empty", label: "is empty", takes: "" as const }, { how: "full", label: "is not empty", takes: "" as const }];
    const days = [{ how: "on", label: "is on", takes: "day" as const }, { how: "before", label: "is before", takes: "day" as const }, { how: "after", label: "is after", takes: "day" as const }, { how: "last", label: "is in the last", takes: "days" as const }];
    const pick = [{ how: "is", label: "is", takes: "pick" as const }, { how: "not", label: "is not", takes: "pick" as const }];
    const of = (f: TableField): SiftField["hows"] =>
      f.type === "yesno" ? pick.slice(0, 1)
      : f.type === "choice" || f.type === "link" ? [...pick, ...none]
      : f.type === "number" ? [{ how: "least", label: "is at least", takes: "number" }, { how: "most", label: "is at most", takes: "number" }, { how: "is", label: "is", takes: "number" }, ...none]
      : f.type === "date" || f.type === "datetime" ? [...days, { how: "next", label: "is in the next", takes: "days" }, ...none]
      : f.type === "file" ? none
      : [{ how: "has", label: "has", takes: "text" }, { how: "hasnt", label: "does not have", takes: "text" }, ...none];
    return [
      ...t.fields.map((f) => ({ name: f.name, label: tools.say(f).replace(/^./u, (c) => c.toUpperCase()), f, hows: of(f) })),
      { name: "@added", label: "Added", hows: days }, { name: "@changed", label: "Last changed", hows: days },
      ...(shared ? [{ name: "@who", label: "Added by", hows: pick }] : []),
    ];
  };
  /** The conditions that say something: one that is still being filled in holds nobody back, nor does one about a field that is gone. */
  const sifts = (t: TableSpec, shared: boolean, all: readonly Sift[]) => all.flatMap((c) => {
    const field = siftable(t, shared).find((x) => x.name === c.field), how = field?.hows.find((h) => h.how === c.how), v = c.v.trim();
    if (!field || !how || (how.takes && !v)) return [];
    const n = how.takes === "days" ? Number(v) : how.takes === "number" ? typed(v) : 0;
    return Number.isNaN(n) || (how.takes === "days" && (n < 1 || n > 36500)) ? [] : [{ field, how, v, n }];
  });
  /**
   * A condition that was kept, as the table says it now: a field and a choice may have got another name since, and a field another kind,
   * which has other ways to ask. It would leave everything out, or be shown and leave nothing out.
   */
  const siftNow = (t: TableSpec, shared: boolean, c: Sift): Sift => {
    const field = siftable(t, shared).find((x) => x.name === c.field || x.f?.moved?.some((o) => o.name === c.field));
    if (!field) return { ...c };
    const how = field.hows.find((h) => h.how === c.how);
    if (!how) return { field: field.name, how: field.hows[0]?.how ?? "", v: "" };
    const was = how.takes === "pick" && !field.f?.options?.includes(c.v) ? field.f?.was?.[c.v] : undefined;
    return { field: field.name, how: how.how, v: was ?? c.v };
  };
  /** A number as a person types it: "1,200.50" or "1 200,50". */
  const typed = (v: string): number => {
    const s = v.replace(/[\s'’]/g, ""), last = Math.max(s.lastIndexOf(","), s.lastIndexOf("."));
    if (last < 0) return Number(s);
    // One mark with three digits after it is for thousands, as is one that comes twice.
    const mark = s[last] as string, thousands = s.split(mark).length > 2 || (/^-?[1-9]\d{0,2}[.,]\d{3}$/.test(s) && mark === (numbers.formatToParts(1000).find((p) => p.type === "group")?.value ?? ","));
    return Number(thousands ? s.replace(/[.,]/g, "") : `${s.slice(0, last).replace(/[.,]/g, "")}.${s.slice(last + 1)}`);
  };
  /** A value as it stands in a box to change it: a number with the sign for decimals that `typed` takes it for again. */
  const box = (v: unknown): unknown => (typeof v === "number" ? String(v).replace(".", numbers.formatToParts(0.5).find((p) => p.type === "decimal")?.value ?? ".") : v);
  const sift = (t: TableSpec, rows: AppRecord[], all: readonly Sift[], shared = false, now = new Date()): AppRecord[] => {
    const conds = sifts(t, shared, all);
    if (conds.length === 0) return rows;
    const far = (n: number) => { const d = new Date(now); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return dayOf(d); };
    const today = far(0);
    const tests = conds.map(({ field: { name, f }, how: { how }, v, n }) => {
      const has = fold(v), from = how === "last" ? far(1 - n) : today, to = how === "next" ? far(n - 1) : today;
      return (r: AppRecord): boolean => {
        const got = name === "@added" ? r.createdAt : name === "@changed" ? r.updatedAt : name === "@who" ? r.addedBy : f ? value(t, r, f) : undefined;
        if (how === "empty" || how === "full") return tools.blank(got) === (how === "empty");
        if (how === "has" || how === "hasnt") return fold(f ? show(f, got) : String(got ?? "")).includes(has) === (how === "has");
        if (how === "least" || how === "most") return typeof got === "number" && (how === "least" ? got >= n : got <= n);
        if (how === "is" || how === "not") return (f?.type === "yesno" ? (got === true ? "yes" : "no") === v : f?.type === "number" ? got === n : f?.type === "link" ? got === v : fold(String(got ?? "")) === has) === (how === "is");
        const day = typeof got === "number" ? (got > 0 ? dayOf(got) : "") : String(got ?? "").slice(0, 10);
        return !!day && (how === "on" ? day === v : how === "before" ? day < v : how === "after" ? day > v : day >= from && day <= to);
      };
    });
    return rows.filter((r) => tests.every((is) => is(r)));
  };
  /** The filter as a person says it: `Stage is New and Value is at least 100`. */
  const siftWords = (t: TableSpec, all: readonly Sift[], shared = false): string => {
    const said = sifts(t, shared, all).map(({ field: { label, f }, how, v, n }) => {
      const what = !how.takes ? "" : how.takes === "days" ? `${numbers.format(n)} ${n === 1 ? "day" : "days"}` : how.takes === "day" ? show({ type: "date" } as TableField, v) : how.takes === "number" ? numbers.format(n) : f?.type === "link" ? nameOf(f.table, v) || "one that is gone" : f?.type === "yesno" ? (v === "yes" ? "Yes" : "No") : v;
      return `${label} ${how.label} ${what}`.trim();
    });
    return said.length < 2 ? said.join("") : `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}`;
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
    const figure = f.type === "number" && typeof given === "string" ? typed(given) : Number.NaN;
    const to = empty ? null : tools.value([...tables], f, Number.isFinite(figure) ? figure : given, over, true);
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
          const got = tools.roll(t, from, to, (k) => now.get(k), me());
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
          if (!gone.has(String(r[f.name] ?? "")) || (o.name === t.name && gone.has(r.id))) continue;
          if (!may(o.name, r.id)) {
            plan.still = (plan.still ?? 0) + 1;
            continue;
          }
          const had = cleared.get(`${o.name}:${r.id}`);
          cleared.set(`${o.name}:${r.id}`, { table: o.name, from: r, to: { ...(had?.to ?? r), [f.name]: null, updatedAt: Date.now() } });
          plan.links++;
        }
    // The links first: stopped halfway, none points at nothing.
    plan.moves.push(...cleared.values(), ...Array.from(gone.values(), (from): Move => ({ table: t.name, from, to: null })));
    return plan;
  };

  // ---- out of the way (archived.ts)

  /** Many archived by `by`, or with null brought back. What each says stays as it is, so nothing about it can be wrong. */
  const archive = (t: TableSpec, ids: Iterable<string>, by: string | null): BulkPlan => {
    const now = byId(t.name);
    const some = Array.from(ids).flatMap((id) => now.get(id) ?? []);
    const go = some.filter((r) => !!tools.old(r) !== (by !== null));
    return { moves: go.map((from): Move => ({ table: t.name, from, to: tools.shelve(from, by) })), left: [], already: some.length - go.length, links: 0 };
  };
  /** Finished work that nobody touched for so many days. A sample is not the person's own. */
  const idle = (t: TableSpec, over: (t: TableSpec, r: AppRecord) => boolean, days: number): AppRecord[] => {
    const since = Date.now() - days * 86_400_000;
    return rowsOf(t.name).filter((r) => r.updatedAt < since && !tools.old(r) && over(t, r));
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
  /** What a record stands under: the same words under another customer are another record. */
  const under = (t: TableSpec, r: AppRecord): string => t.fields.filter((f) => f.type === "link" && f.required).map((f) => ` ${String(r[f.name] ?? "")}`).join("");
  const twins = (t: TableSpec): Twins[] => {
    // One that comes back is there once for each time: only the newest can be the same one as another.
    const rows = tools.newest(t, rowsOf(t.name).filter((r) => !tools.old(r)));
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
        const said = mark(f, r[f.name]), key = kind === "n" ? said + under(t, r) : said;
        if (!said) return;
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
    return [...out.sort((a, b) => weak(a) - weak(b)), ...nearly(t, rows, by, (a, b) => top(a) === top(b))];
  };
  /** What a company calls itself after its name. */
  const FORMS = new Set("ltd limited inc incorporated llc llp plc pvt private corp corporation co company gmbh ag bv nv sa sas sarl srl spa oy ab as pty kg".split(" "));
  /** One letter more, less, another one, or two that changed places. */
  const slip = (a: string, b: string): boolean => {
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    const [x, y] = [a.slice(i), b.slice(i)];
    if (x.length === y.length) return x.slice(1) === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
    return x.length > y.length ? x.slice(1) === y : y.slice(1) === x;
  };
  /** Names that are nearly the same. Never where a number in them is another one: "Unit 12" is not "Unit 13". */
  const nearly = (t: TableSpec, rows: AppRecord[], by: TableField[], known: (a: number, b: number) => boolean): Twins[] => {
    const f = by.find((o) => o.name === t.title && !isPhone(o));
    if (!f) return [];
    const others = by.filter((o) => o !== f);
    /** An address and a number that are both other ones: two people with nearly the same name. */
    const apart = (a: AppRecord, b: AppRecord) => others.length > 1 && others.every((o) => { const [x, y] = [mark(o, a[o.name]), mark(o, b[o.name])]; return x !== "" && y !== "" && x !== y; });
    const out: Twins[] = [];
    const taken = new Set<number>();
    const names = rows.map((r) => (typeof r[f.name] === "string" ? fold(r[f.name] as string).replace(/[^\p{L}\p{N}]+/gu, " ").trim() : ""));
    const same = new Map<string, number[]>();
    names.forEach((name, i) => {
      const all = name.split(" ");
      const own = all.filter((w) => !FORMS.has(w));
      const key = (own.length > 0 ? own : all).sort().join(" ");
      if (key.length < 3) return;
      const at = key + under(t, rows[i] as AppRecord), had = same.get(at);
      if (had) had.push(i);
      else same.set(at, [i]);
    });
    for (const is of same.values()) {
      const first = is[0] as number;
      const others = is.filter((i) => i === first || !apart(rows[first] as AppRecord, rows[i] as AppRecord));
      if (others.length < 2 || others.every((i) => known(i, first))) continue;
      for (const i of others) taken.add(i);
      out.push({ ids: others.map((i) => (rows[i] as AppRecord).id), by: [f], near: true });
    }
    // Two names with one letter wrong are the same once that letter is left out of both.
    const seen = new Map<string, number>();
    names.forEach((name, i) => {
      if (name.replace(/ /g, "").length < 6 || name.length > 60 || taken.has(i)) return;
      const whose = under(t, rows[i] as AppRecord);
      for (let k = -1; k < name.length; k++) {
        const c = name.charAt(k);
        if (k >= 0 && !/\p{L}/u.test(c)) continue;
        const key = (k < 0 ? name : name.slice(0, k) + name.slice(k + 1)) + whose;
        const j = seen.get(key);
        if (j === undefined) seen.set(key, i);
        else if (j !== i && !taken.has(j) && !known(i, j)) {
          const [a, b] = [name.split(" "), (names[j] as string).split(" ")];
          const off = a.length === b.length ? a.flatMap((w, n): [string, string][] => (w === b[n] ? [] : [[w, b[n] as string]])) : [];
          const [x, y] = off[0] ?? ["", ""];
          if (off.length !== 1 || Math.min(x.length, y.length) < 4 || !slip(x, y) || apart(rows[i] as AppRecord, rows[j] as AppRecord)) continue;
          taken.add(i).add(j);
          out.push({ ids: [(rows[j] as AppRecord).id, (rows[i] as AppRecord).id], by: [f], near: true });
          return;
        }
      }
    });
    return out;
  };
  /** The one to offer: with the most in it, then the oldest. */
  const best = (t: TableSpec, group: AppRecord[]) => {
    const full = (r: AppRecord) => t.fields.filter((f) => !tools.blank(r[f.name])).length;
    return group.reduce((a, b) => (full(b) > full(a) ? b : a));
  };
  /** Whether the person can say which value of a field stays. */
  const canPick = (f: TableField) => canSet(f) || f.type === "file" || f.type === "record";
  /** Whether what several say in a field can stay together. */
  const canBoth = (f: TableField) => f.type === "long" || f.type === "list" || (f.type === "file" && !!f.many);
  /** What tells one value from another: two photos, or two linked records, can have the same name. */
  const sign = (f: TableField, v: unknown): string => {
    if (tools.blank(v)) return "";
    if (f.type === "link") return String(v);
    if (f.type === "file") return (Array.isArray(v) ? v : [v]).map((k) => (k as { id?: unknown }).id).join(" ");
    return (f.type === "record" && (v as { ref?: string }).ref) || fold(show(f, v));
  };
  /** What several records say in a field, once each. */
  const both = (f: TableField, group: AppRecord[]): unknown => {
    const all = group.map((r) => r[f.name]).filter((v) => !tools.blank(v));
    const once = (list: unknown[]) => list.filter((v, i) => list.findIndex((o) => fold(String(o)) === fold(String(v))) === i);
    return f.type === "file" ? all.flat() : f.type === "list" ? once(all.flat()) : once(all).map(String).join("\n\n");
  };
  /**
   * What the kept one gets from the others: what the person picked, and where it has nothing itself, the first that has something.
   * Only what keeps to the records' own checks; `wrong` is what was picked and does not.
   */
  const fill = (t: TableSpec, kept: AppRecord, others: AppRecord[], picked: Picked): { filled: Record<string, unknown>; wrong: { f: TableField; message: string }[] } => {
    const filled: Record<string, unknown> = {};
    const wrong: { f: TableField; message: string }[] = [];
    const going = new Set(others.map((r) => r.id));
    const over = overAll();
    // The others are deleted in the same act, so what only one may have is free.
    const held = (f: TableField, v: unknown) => rowsOf(t.name).find((r) => r.id !== kept.id && !going.has(r.id) && fold(String(r[f.name] ?? "")) === fold(String(v)));
    // An amount comes with its currency: 100 of one that says EUR is not 100 in the kept one's INR.
    const coin = tools.moneyIn(t);
    const moneys = coin ? t.fields.filter((f) => f.type === "number" && canPick(f) && tools.isMoney(t, f)) : [];
    const coinOf = (from: AppRecord, sofar: Record<string, unknown>): Record<string, unknown> => {
      const now = { ...kept, ...sofar } as Record<string, unknown>;
      if (!coin || tools.blank(from[coin.name]) || fold(String(from[coin.name])) === fold(String(now[coin.name] ?? ""))) return {};
      if (moneys.every((m) => tools.blank(now[m.name]) || (picked[m.name] && picked[m.name] === from.id))) return { [coin.name]: from[coin.name] };
      throw new Error(`This is in ${show(coin, from[coin.name])}. Choose the ${tools.say(coin)} too.`);
    };
    for (const f of t.fields) {
      if (!canPick(f)) continue;
      const pick = picked[f.name];
      const one = others.find((r) => r.id === pick);
      const own = !tools.blank(kept[f.name]);
      if (own && !one && pick !== "+") continue;
      for (const from of pick === "+" && canBoth(f) ? [null] : one ? [one] : own ? [] : others) {
        const v = from ? from[f.name] : both(f, [kept, ...others]);
        // A record does not belong to itself.
        if (tools.blank(v) || (f.type === "link" && f.table === t.name && (v === kept.id || going.has(String(v))))) continue;
        try {
          const with_ = from && !picked[coin?.name ?? ""] && moneys.includes(f) ? coinOf(from, filled) : {};
          const made = tools.make([...tables], t, { ...filled, ...with_, [f.name]: v }, kept, over, true, held);
          for (const name of [...Object.keys(with_), f.name]) filled[name] = made[name];
          break;
        } catch (err) {
          // What was not asked for and does not fit there stays out, and is in the note of what goes (the others are on the screen).
          if (pick) wrong.push({ f, message: err instanceof Error ? err.message : String(err) });
        }
      }
    }
    // The table's checks, for what no single one of them says already: the start of one with the end of another.
    const group = [kept, ...others];
    const broken = () => {
      const all = group.map((r) => { const found = new Map<string, string>(); tools.rules(t, { ...kept, ...filled }, r, (name, why) => { found.set(name, why); }); return found; });
      return t.fields.flatMap((f) => { const message = all[0]?.get(f.name); return message && all.every((o) => o.has(f.name)) ? [{ f, message }] : []; });
    };
    for (let now = broken(); now.length > 0; now = broken()) {
      // What only filled an empty field gives way; what the person picked is said.
      const loose = now.flatMap(({ f }) => [f.name, ...(f.rules?.all ?? []).flatMap((o) => ("field" in o.to ? [o.to.field] : []))]).filter((name) => name in filled && !picked[name]);
      for (const name of loose) delete filled[name];
      if (loose.length > 0) continue;
      wrong.push(...now.filter(({ f }) => !wrong.some((o) => o.f === f)));
      break;
    }
    return { filled, wrong };
  };
  /** Keeps one of them with the values the person picked, points what is linked to the others at it, and the others go. */
  const join = (t: TableSpec, keep: string, ids: string[], picked: Picked = {}): BulkPlan & { filled: Record<string, unknown>; wrong: { f: TableField; message: string }[] } => {
    const now = byId(t.name);
    const kept = now.get(keep);
    const others = ids.flatMap((id) => { const r = id === keep ? undefined : now.get(id); return r ? [r] : []; });
    if (!kept || others.length === 0) throw new Error(`One of these ${t.many} is not there any more.`);
    const { filled, wrong } = fill(t, kept, others, picked);
    const going = new Set(others.map((r) => r.id));
    const edits = new Map<string, Move>();
    const edit = (table: string, r: AppRecord, fields: Record<string, unknown>) => {
      const now = edits.get(`${table}:${r.id}`)?.to ?? r;
      const spec = tables.find((o) => o.name === table);
      edits.set(`${table}:${r.id}`, { table, from: r, to: { ...now, ...(spec ? tools.along(spec, { ...fields }, now) : fields), updatedAt: Date.now() } });
    };
    // Which it was joined from, and which those were: whatever knew one of them finds this one.
    const said = (r: AppRecord) => { const v = joined && (r as Record<string, unknown>)[joined.field]; return Array.isArray(v) ? v.filter((id): id is string => typeof id === "string") : []; };
    // What Mini keeps beside the fields of the others (a pin, a tick at a step, labels) is about this one now: lists stay whole, and
    // what this one says itself stands. What says where one record stands (its place, its number, put away) goes with that record.
    const beside: Record<string, unknown> = {};
    if (joined) for (const r of others) for (const [k, v] of Object.entries(r)) {
      if (!k.startsWith("~:") || k === joined.field || /^~:(at|no|old)$/.test(k)) continue;
      const own = beside[k] ?? (kept as Record<string, unknown>)[k];
      if (tools.blank(own)) beside[k] = v;
      else if (Array.isArray(own) && Array.isArray(v)) beside[k] = [...own, ...v.filter((x) => !own.some((o) => same(o, x)))];
    }
    if (joined) edit(t.name, kept, { ...filled, ...beside, [joined.field]: Array.from(new Set([...said(kept), ...others.flatMap((r) => [...said(r), r.id])])).slice(-joined.most) });
    else if (Object.keys(filled).length > 0) edit(t.name, kept, filled);
    let links = 0;
    for (const { o, f } of linksTo(t))
      for (const r of rowsOf(o.name)) {
        if (!going.has(String(r[f.name] ?? "")) || (o.name === t.name && going.has(r.id))) continue;
        // One of the two had this field point at the other: what was picked for it counts, and else it is emptied.
        if (o.name === t.name && r.id === keep && f.name in filled) continue;
        edit(o.name, r, { [f.name]: o.name === t.name && r.id === keep && !f.required ? null : keep });
        links++;
      }
    return { moves: [...edits.values(), ...others.map((from): Move => ({ table: t.name, from, to: null }))], left: [], already: 0, links, filled, wrong };
  };

  return { canSet, value, box, fold, show, text, changed, search, siftable, sift, siftNow, siftWords, sort, change, remove, archive, idle, marks, twins, best, canPick, canBoth, sign, both, join };
}
