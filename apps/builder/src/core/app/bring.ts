// Many records at once, in and out (docs/design/builder-app-import.md): rows checked against a table as `mini.table` checks one,
// a spreadsheet's cells made into values, and a copy of everything written and read back.
//
// Each of these is one closed function, serialised with `toString()` like recordTools (records.ts): `rowTaker` into the page of a
// made app and into its worker, the other two into the page. None may reference anything outside its own body.
// Pure: no DOM, no Preact.
import type { columnReader, SheetColumn } from "../sheet/columns";
import type { AppRecord, recordTools, TableField, TableSpec } from "./records";

type Tools = ReturnType<typeof recordTools>;

/** Records one import action takes in one call. */
export const IMPORT_ROWS = 500;

export interface RowProblem {
  /** The row as the person counts it: its number in their spreadsheet, or its place in what a caller sent. */
  row: number;
  message: string;
}
/** What taking rows in comes to. Nothing is saved by it. */
export interface Taken {
  /** Records to write, new ones and changed ones, by table. The table itself comes last: its links are there before it is. */
  put: { table: string; records: AppRecord[] }[];
  added: AppRecord[];
  /** Changed records, as they were and as they will be. */
  updated: { from: AppRecord; to: AppRecord }[];
  /** What comes after records that come back and that a row finished. Not in `put`: they were made here, not brought in. */
  after: AppRecord[];
  skipped: number;
  problems: RowProblem[];
}

export interface TakeOptions {
  /** The field that says a row is about a record that is here already. */
  match?: string;
  /** What happens to such a row. */
  found?: "update" | "skip";
  /** Rows are compared with each other too: the second row of the same name changes the first. */
  each?: boolean;
  /** A row may say which record it changes, by an `id` of its own (the Agent, changing many at once). */
  ids?: boolean;
  /** Records the table may hold. */
  limit: number;
  /** For rows of a file: a long text whose lines are still those of the record, in plain words, keeps what was typed (sdk/types/plainLong.ts). */
  again?: ((given: string, was: string, plain: Tools["plain"]) => string) | null;
  /** Words that do not fit are refused rather than cut: a person is there to read it (records.ts `make`). */
  whole?: boolean;
}

/** Takes rows for one table, one after the other, so a page can stop to breathe between them. */
export function rowTaker(tools: Tools, tables: readonly TableSpec[], t: TableSpec, rowsOf: (table: string) => AppRecord[], o: TakeOptions) {
  const key = (v: unknown) => String(v ?? "").trim().toLowerCase();
  /** A table by id and by name; null: several have that name. */
  const indexes = new Map<string, { ids: Map<string, AppRecord>; names: Map<string, AppRecord | null> }>();
  const indexOf = (spec: TableSpec) => {
    let found = indexes.get(spec.name);
    if (!found) {
      found = { ids: new Map(), names: new Map() };
      indexes.set(spec.name, found);
      const rows = rowsOf(spec.name);
      for (const r of rows) found.ids.set(r.id, r);
      for (const r of tools.newest(spec, rows)) note(spec, found, r);
    }
    return found;
  };
  const note = (spec: TableSpec, at: { ids: Map<string, AppRecord>; names: Map<string, AppRecord | null> }, r: AppRecord) => {
    at.ids.set(r.id, r);
    const name = key(tools.title(spec, r));
    if (name) at.names.set(name, at.names.has(name) ? null : r);
  };
  /** The record a link's value names, by id or by its name when only one has it. */
  const linked = (f: TableField, v: unknown): AppRecord => {
    const spec = tables.find((x) => x.name === f.table);
    if (!spec) throw new Error(`The ${tools.say(f)} cannot be set.`);
    const at = indexOf(spec);
    const wanted = tools.text(v && typeof v === "object" ? (v as { id?: unknown }).id : v, 200, false);
    const r = at.ids.get(wanted) ?? at.names.get(key(wanted)) ?? (typeof v === "string" ? at.names.get(key(tools.title(spec, { [spec.title]: v }))) : undefined);
    if (r === null) throw new Error(`Several ${spec.many} are called "${wanted}".`);
    if (!r) throw new Error(`There is no ${spec.one} called "${wanted}".`);
    return r;
  };

  const by = t.fields.find((f) => f.name === o.match);
  /** What a value of that field is found by. A long one goes by its words: a .csv has it without its marks. */
  const sign = (v: unknown) => key(by?.type === "long" ? tools.plain(v, true) : v);
  const matches = new Map<string, AppRecord[]>();
  if (by) for (const r of rowsOf(t.name)) {
    const said = sign(r[by.name]), all = matches.get(said);
    if (all) all.push(r);
    else if (said) matches.set(said, [r]);
  }
  /** What a record stands under is part of which one it is: two customers can each have a "Team plan". A row that does not name it means any. */
  const under = t.fields.filter((f) => f.type === "link" && f.required && f !== by);
  const belongs = (r: AppRecord, values: Record<string, unknown>) => under.every((f) => tools.blank(values[f.name]) || r[f.name] === values[f.name]);
  /** The one a row means. Of a record that came back it is the one with the row's date, and else the newest: null when it is not clear. */
  const meant = (all: AppRecord[], values: Record<string, unknown>): AppRecord | null => {
    if (all.length < 2 || !t.repeats) return all.length === 1 ? (all[0] ?? null) : null;
    const f = t.fields.find((x) => x.name === t.repeats?.date);
    const on = f && !tools.blank(values[f.name]) ? tools.value([...tables], f, values[f.name], () => []) : null;
    const then = on ? all.filter((r) => f && r[f.name] === on) : [], last = then.length === 1 ? then : tools.newest(t, all);
    return last.length === 1 ? (last[0] ?? null) : null;
  };

  const out: Taken = { put: [], added: [], updated: [], after: [], skipped: 0, problems: [] };
  const made = new Map<string, AppRecord[]>();
  const now = Date.now();
  const own = rowsOf(t.name);
  const last = own.reduce((n, r) => Math.max(n, r.createdAt), 0);
  // In the order of the rows, after what is here: a list drawn by age shows them as the spreadsheet does.
  let at = Math.max(now, last < now + 60_000 ? last + 1 : now);
  const fresh = new Map<string, AppRecord[]>();
  const changed = new Map<string, { from: AppRecord; to: AppRecord }>();
  /** The table as it will be, for the fields no two records may share: a row is compared with the rows before it as well. */
  const next = new Map(own.map((r) => [r.id, r] as const));
  const held = tools.holder(t, () => next);
  const keep = (r: AppRecord) => {
    next.set(r.id, r);
    held.note(r);
  };

  return {
    linked,
    belongs,
    sign,
    /** A new record of another table, for a link to point at. */
    link: (spec: TableSpec, values: Record<string, unknown>): AppRecord => {
      const r = { ...tools.make([...tables], spec, values, null, () => []), id: tools.id(), createdAt: now + (made.get(spec.name)?.length ?? 0), updatedAt: now } as AppRecord;
      made.set(spec.name, [...(made.get(spec.name) ?? []), r]);
      note(spec, indexOf(spec), r);
      return r;
    },
    /** Answers with the record as it will be, or with what becomes of the row without one. */
    take: (row: number, given: unknown): AppRecord | "skipped" | "problem" => {
      try {
        if (!given || typeof given !== "object" || Array.isArray(given)) throw new Error("This is not a record.");
        const values = { ...given } as Record<string, unknown>;
        const id = o.ids && !tools.blank(values.id) ? tools.text(values.id, 200, false) : "";
        if (o.ids) delete values.id;
        const same = id ? next.get(id) : undefined;
        if (id && !same) throw new Error(`There is no ${t.one} with the id "${tools.text(id, 60, false)}".`);
        for (const k of Object.keys(values)) tools.settable(t, k);
        const can = t.fields.filter((f) => f.type !== "file" && !f.works);
        const extra = Object.keys(values).find((k) => !can.some((f) => f.name === k));
        if (extra !== undefined) throw new Error(`There is no "${tools.text(extra, 40, false)}" on the ${t.many}. A field you can set is one of ${tools.or(can.map((f) => f.name))}.`);
        // `make` looks a link up among the records it is given: only the right one, so many rows do not mean many searches.
        const found = new Map<string, AppRecord[]>();
        for (const f of t.fields) {
          if (f.type !== "link" || tools.blank(values[f.name])) continue;
          const r = linked(f, values[f.name]);
          values[f.name] = r.id;
          found.set(r.id, [r]);
        }
        const near = (name: string) => [...found.values()].flat().filter((r) => indexes.get(name)?.ids.get(r.id) === r);
        let from: AppRecord | null = same ?? null;
        if (by && !same) {
          const said = tools.blank(values[by.name]) ? "" : sign(tools.value([...tables], by, values[by.name], near));
          const there = (matches.get(said) ?? []).filter((r) => belongs(r, values));
          if (said && o.found === "skip" && there.length > 0) {
            out.skipped++;
            return "skipped";
          }
          const has = there.length > 0 ? meant(there, values) : fresh.get(said)?.find((r) => belongs(r, values));
          if (has === null) throw new Error(`Several ${t.many} have the ${tools.say(by)} "${tools.text(values[by.name], 80, false)}", so it is not clear which one is meant.`);
          from = has ?? null;
        }
        if (from) {
          // It is the same one, however the row writes its name.
          if (by && !same) delete values[by.name];
          const before = changed.get(from.id);
          const start = before?.to ?? from;
          for (const f of o.again ? can : []) if (f.type === "long" && typeof values[f.name] === "string" && typeof start[f.name] === "string") values[f.name] = o.again?.(values[f.name] as string, start[f.name] as string, tools.plain);
          const made = tools.make([...tables], t, values, start, near, o.whole, held.find);
          // Changed by its id, it is held to what a change of one is: the table's checks, and the steps before it is finished.
          const fields = same ? tools.rules(t, made, start) : made;
          if (t.fields.every((f) => JSON.stringify(fields[f.name]) === JSON.stringify(start[f.name]))) {
            out.skipped++;
            return "skipped";
          }
          const to = { ...start, ...fields, updatedAt: now } as AppRecord;
          keep(to);
          const mine = out.added.findIndex((r) => r.id === start.id);
          if (mine >= 0) {
            out.added[mine] = to;
            const rows = by && fresh.get(sign(start[by.name]));
            if (rows) rows[rows.indexOf(start)] = to;
          } else changed.set(from.id, { from: before?.from ?? from, to });
          return to;
        }
        // A choice always says something. Where the row does not, it is what the form for a new one begins with.
        for (const f of can) if (f.type === "choice" && f.options?.includes(String(f.start)) && tools.blank(values[f.name])) values[f.name] = f.start;
        const r = { ...tools.make([...tables], t, values, null, near, o.whole, held.find), id: tools.id(), createdAt: at++, updatedAt: now } as AppRecord;
        keep(r);
        out.added.push(r);
        const said = by && o.each ? sign(r[by.name]) : "", rows = fresh.get(said);
        if (rows) rows.push(r);
        else if (said) fresh.set(said, [r]);
        return r;
      } catch (err) {
        out.problems.push({ row, message: err instanceof Error ? err.message : String(err) });
        return "problem";
      }
    },
    done: (): Taken => {
      // Finished here like anywhere else. Set back, it is set back alone.
      for (const [id, u] of t.repeats || (o.ids && t.rules?.length) ? changed : []) {
        const got = tools.roll(t, u.from, u.to, (k) => next.get(k));
        changed.set(id, { from: u.from, to: got.stays ?? got.to });
        if (got.next) out.after.push(got.next);
      }
      const full = own.length + out.added.length + out.after.length;
      if (full > o.limit) throw new Error(`There is room for ${o.limit.toLocaleString("en-US")} ${t.many}, and this would make ${full.toLocaleString("en-US")}. Take fewer rows, or remove some ${t.many} first.`);
      for (const [name, records] of made) {
        const spec = tables.find((x) => x.name === name) as TableSpec;
        if (rowsOf(name).length + records.length > o.limit) throw new Error(`There is room for ${o.limit.toLocaleString("en-US")} ${spec.many}. Remove some first.`);
      }
      out.updated = [...changed.values()];
      const records = [...out.updated.map((u) => u.to), ...out.added];
      out.put = [...made].map(([table, rows]) => ({ table, records: rows }));
      // A table that links to itself got new ones of its own above.
      if (records.length > 0) out.put.push({ table: t.name, records });
      return out;
    },
  };
}

// ---- a spreadsheet's cells ----------------------------------------------------------------------------

/** What the person said about a word that is not a choice of the field, or not a record it can link to. */
export type WordMeans = { option: string } | { empty: true } | { add: true };
/** One field, from one column, or from several joined with a space (a first and a last name). */
export interface Goes {
  field: TableField;
  columns: number[];
}

/** Which column goes to which field, and a cell as a value of its field. */
export function cellReader(tools: Tools, columns: ReturnType<typeof columnReader>) {
  const bare = (s: string) => tools.say(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  /** What a record is called when it is about something: surer than a name, which can be somebody else's. */
  const CALLED = ["title", "subject", "summary", "headline", "name", "question"];
  const ALIKE = [
    ["name", "full name", "title", "customer", "client", "contact"],
    ["company", "organisation", "organization", "business", "account", "firm"],
    ["email", "e mail", "mail", "email address", "e mail address"],
    ["phone", "telephone", "tel", "mobile", "cell", "phone number", "mobile number"],
    ["url", "website", "web", "link", "site", "homepage"],
    ["notes", "note", "comment", "comments", "remarks", "description", "details", "about", "text", "message", "body"],
    ["amount", "value", "price", "total", "cost", "sum"],
    ["quantity", "qty", "count", "units", "stock"],
    ["due", "due date", "deadline", "due on"],
    ["date", "day", "when", "on"],
    ["from", "customer", "client", "contact", "requester", "requested by", "reporter", "reported by", "raised by", "submitted by", "asked by", "sender", "user"],
    ["reach", "email", "e mail", "mail", "email address", "e mail address", "phone", "telephone", "mobile", "phone number", "mobile number", "address"],
    ["came", "created", "created at", "created on", "date created", "opened", "opened at", "opened on", "received", "received at", "received on", "submitted", "submitted at", "reported at", "requested at", "asked on"],
    ["ended", "closed", "closed at", "closed on", "date closed", "solved at", "resolved", "resolved at", "resolved on", "completed at", "completed on", "finished", "finished on", "done on", "end"],
    ["status", "state", "stage"],
    ["category", "type", "kind", "group", "topic"],
    ["group", "section", "class", "team", "squad", "troop", "patrol", "year group", "form", "grade"],
    ["parent or carer", "parent", "parents", "family", "guardian", "mother", "father", "mum", "mom", "dad", "mother father", "parent guardian", "next of kin", "emergency contact"],
    ["joined", "joined on", "member since", "since", "date joined", "join date"],
    ["tags", "labels", "keywords"],
    ["owner", "assignee", "assigned", "assigned to", "responsible", "taken by", "who", "agent", "handled by", "answered by", "account manager", "csm"],
    ["yearly value", "annual value", "arr", "acv", "contract value", "annual contract value", "annual recurring revenue"],
    ["priority", "urgency", "importance", "urgent", "important"],
    ["job", "position", "role", "vacancy", "job title"],
    ["source", "found through", "how they found us", "came through", "heard through", "channel"],
  ];
  // Words of a list that say the same in most tools. The person sees where each one goes, and can change it.
  const HIGH = [["urgent", "critical", "highest", "blocker", "emergency", "p0", "p1"], ["high", "important", "major"]];
  const LOW = [["normal", "medium", "moderate", "p2"], ["low", "lowest", "minor", "can wait", "p3", "p4"]];
  const SAME = [
    ["new", "open", "to do", "todo", "to answer", "not started", "backlog", "unanswered", "received"],
    ["in progress", "doing", "started", "working on it", "under way", "active"],
    ["waiting", "pending", "on hold", "hold", "blocked", "awaiting reply", "paused"],
    ["done", "closed", "solved", "resolved", "completed", "complete", "finished", "answered", "over"],
    ["good", "green", "healthy"], ["watch", "amber", "yellow"], ["at risk", "red", "unhealthy"], ["left", "churned"],
    ["money", "billing", "invoice", "invoices", "payment", "payments", "finance"],
    ["bug", "something broken", "broken", "problem", "incident", "error", "fault", "defect", "issue"],
    ["how to", "question", "questions"],
    ["wish", "feature request", "feature", "idea", "suggestion", "enhancement"],
    ["member", "active", "current", "full member"],
    ["trying it out", "trial", "taster", "on trial", "prospect"],
    ["left", "former", "former member", "ex member", "lapsed", "inactive", "resigned", "cancelled"],
    ...HIGH, ...LOW,
  ];
  const isOf = (list: readonly string[], word: string) => list.includes(word) || list.some((w) => word.startsWith(`${w} `));

  /** How sure it is that a column belongs to a field, 0 when it cannot. */
  const score = (t: TableSpec, f: TableField, c: SheetColumn): number => Math.max(scoreAs(f.name, t, f, c), f.label ? scoreAs(f.label, t, f, c) : 0, ...(f.moved ?? []).map((o) => scoreAs(o.name, t, f, c) - 10));
  const scoreAs = (name: string, t: TableSpec, f: TableField, c: SheetColumn): number => {
    if (f.type === "file" || f.works) return 0;
    const a = bare(name);
    const b = bare(c.header);
    // "Requester email" is an email address, and "Customer name" is the customer.
    const [, whose = "", what = ""] = /^(requester|customer|client|contact|reporter|sender|user) (.+)$/.exec(b) ?? [];
    const plain = what === "name" ? whose : what;
    let n = 0;
    if (a.replace(/ /g, "") === b.replace(/ /g, "")) n = 100;
    else if (f.name === t.title && CALLED.includes(a) && CALLED.includes(b)) n = 75;
    else if (ALIKE.some((list) => list.includes(a) && (list.includes(b) || list.includes(plain)))) n = 70;
    else if (f.name === t.title && (b === bare(t.one) || b === `${bare(t.one)} name`)) n = 80;
    else if (` ${b} `.includes(` ${a} `) || ` ${a} `.includes(` ${b} `)) n = 50;
    // An email address goes to an email field whatever the column is called.
    if (c.filled > 0 && n < 100 && (f.type === "email" || f.type === "url")) n = c.type === f.type ? Math.max(n, 40) : 0;
    if (n > 0 && c.filled > 0) {
      const figures = f.type === "number" && c.type !== "number" && c.type !== "text";
      const time = (f.type === "date" || f.type === "datetime") && c.type !== "date" && c.type !== "datetime" && c.type !== "text";
      if (figures || time) n = n === 100 ? 60 : 0;
    }
    return n;
  };

  /** The first guess, best matches first; each column goes to one field, and each field gets one. */
  const guess = (t: TableSpec, cols: readonly SheetColumn[]): (string | null)[] => {
    const out: (string | null)[] = cols.map(() => null);
    // A column that a field here works out by itself, as in a file this app saved: it goes nowhere, not to another field like it.
    const sum = (c: SheetColumn) => t.fields.some((f) => f.works && [f.name, f.label ?? f.name].some((n) => bare(n) === bare(c.header)));
    const pairs = cols.flatMap((c, i) => (sum(c) ? [] : t.fields).map((f) => ({ i, f, n: score(t, f, c) }))).filter((p) => p.n > 0).sort((a, b) => b.n - a.n || a.i - b.i);
    const used = new Set<string>();
    for (const p of pairs) {
      if (out[p.i] || used.has(p.f.name)) continue;
      out[p.i] = p.f.name;
      used.add(p.f.name);
    }
    // One column of dates and one field for a date: they belong together, whatever they are called.
    for (const kind of ["date", "email"] as const) {
      const from = cols.flatMap((c, i) => (out[i] === null && (c.type === kind || (kind === "date" && c.type === "datetime")) ? [i] : []));
      const to = t.fields.filter((f) => !used.has(f.name) && !f.works && (f.type === kind || (kind === "date" && f.type === "datetime")));
      if (from.length === 1 && to.length === 1) out[from[0] ?? 0] = to[0]?.name ?? null;
    }
    // A column that only holds words of one free list belongs to that list, when no other column and no other list would do.
    const lists = t.fields.filter((f) => f.type === "choice" && !used.has(f.name) && !out.includes(f.name) && !f.works);
    const suits = cols.flatMap((c, i) => (out[i] === null && c.samples.length > 1 ? lists.filter((f) => c.samples.every((w) => (f.options ?? []).some((o) => wordOf(o) === wordOf(w)))).map((f) => ({ i, f })) : []));
    for (const m of suits) if (suits.filter((o) => o.i === m.i || o.f === m.f).length === 1) out[m.i] = m.f.name;
    const title = t.fields.find((f) => f.name === t.title);
    if (title?.type === "text") {
      // "First name" and "Last name" make one name.
      const first = cols.findIndex((c) => /^(first|given|fore)\s?name$/.test(bare(c.header)));
      const family = cols.findIndex((c) => /^(last|family|sur|second)\s?name$/.test(bare(c.header)));
      const free = (i: number) => i >= 0 && (out[i] === null || out[i] === title.name);
      if (free(first) && free(family) && !out.some((name, i) => name === title.name && i !== first && i !== family)) out[first] = out[family] = title.name;
      // Nothing for the name of the record: the first column of words that is still free.
      if (!out.includes(title.name)) {
        // A number or a code tells records apart, but nobody knows one by it: only when there is nothing else.
        const free = cols.flatMap((c, at) => (out[at] === null && c.filled > 0 && (c.type === "text" || c.type === "choice") ? [at] : []));
        const i = free.find((at) => !/#|(^| )(id|no|nr|number|key|ref|reference|code)$/.test(`${cols[at]?.header.includes("#") ? "#" : ""}${bare(cols[at]?.header ?? "")}`)) ?? free[0] ?? -1;
        if (i >= 0 && title.required) out[i] = title.name;
      }
    }
    return out;
  };

  const goes = (t: TableSpec, map: readonly (string | null)[]): Goes[] =>
    t.fields.flatMap((field) => {
      const from = map.flatMap((name, i) => (name === field.name ? [i] : []));
      return from.length > 0 ? [{ field, columns: from }] : [];
    });
  /** Without what `sheetWriter` (takeOut.ts) puts in front so that a spreadsheet does not run it. */
  const own = (s: string) => (/^'+[=+\-@]/.test(s) ? s.slice(1) : s);
  /** What a row says for a field. The word of a choice or the name of a record is looked for as it is; `value` reads the others. */
  const cellOf = (g: Goes, row: readonly string[]) => g.columns.map((c) => row[c] ?? "").filter((c) => c.trim()).map((c) => (g.field.type === "choice" || g.field.type === "link" ? own(c) : c)).join(" ");
  const wordOf = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

  /** The words of a choice or link column that mean nothing to the app yet, most used first, with the closest option. */
  const unknown = (g: Goes, rows: readonly (readonly string[])[], known: (word: string) => boolean): { word: string; times: number; near?: string }[] => {
    const seen = new Map<string, { word: string; times: number; near?: string }>();
    for (const row of rows) {
      const cell = cellOf(g, row).trim();
      if (!cell || known(cell)) continue;
      const had = seen.get(wordOf(cell));
      if (had) had.times++;
      else {
        const w = bare(cell);
        const near = g.field.options?.find((o) => bare(o) === w) ?? (w.length > 2 ? g.field.options?.find((o) => bare(o).startsWith(w) || w.startsWith(bare(o))) : undefined) ?? SAME.filter((list) => isOf(list, w)).map((list) => g.field.options?.find((o) => isOf(list, bare(o)))).find(Boolean);
        seen.set(wordOf(cell), { word: cell, times: 1, ...(near ? { near } : {}) });
      }
    }
    return [...seen.values()].sort((a, b) => b.times - a.times);
  };

  /** A cell as its field takes it; undefined when there is nothing in it. Throws what is wrong with it, for the person. */
  const value = (f: TableField, cell: string, how: { order: "day" | "month"; comma: boolean; dates?: boolean }): unknown => {
    const s = cell.trim();
    if (!s) return undefined;
    const short = `"${s.length > 40 ? `${s.slice(0, 39)}…` : s}"`;
    if (f.type === "number") {
      const n = columns.number(s, how.comma);
      if (n === null) throw new Error(`${short} is not a number.`);
      return n;
    }
    if (f.type === "date" || f.type === "datetime") {
      const d = columns.date(s, how.order);
      if (!d) throw new Error(`${short} is not a date.`);
      return f.type === "date" ? d.day : `${d.day}T${d.time || "00:00"}`;
    }
    if (f.type === "yesno") {
      const b = columns.yesNo(s) ?? (/^(urgent|important|urgency|priority)$/.test(bare(f.name)) ? (HIGH.some((list) => isOf(list, bare(s))) ? true : LOW.some((list) => isOf(list, bare(s))) ? false : null) : null);
      if (b === null) throw new Error(`${short} is not yes or no.`);
      return b;
    }
    if (f.type === "email" && !/^[^\s@]+@[^\s@]+$/.test(s)) throw new Error(`${short} is not an email address.`);
    if (f.type === "list") {
      // "a;b" in quotation marks is one word with a semicolon, as `sheetWriter` (takeOut.ts) writes it.
      const words = own(s), all: string[] = /[;\n]/.test(words) ? (words.match(/\s*"(?:[^"]|"")*"\s*(?=[;\n]|$)|[^;\n]+/g) ?? []) : words.split(",");
      return all.map((x) => x.trim()).map((x) => (/^".*;.*"$/.test(x) ? x.slice(1, -1).replace(/""/g, '"') : x)).filter(Boolean);
    }
    // A column of dates in a field of words: written the one way that everybody and every app reads the same.
    if (how.dates && f.type === "text") {
      const d = columns.date(s, how.order);
      if (d) return `${d.day}${d.time ? ` ${d.time}` : ""}`;
    }
    return own(s);
  };

  /** What is still missing before the rows can come in, as words for the person. */
  const needs = (t: TableSpec, missing: readonly TableField[]) => `Choose a column for ${tools.or(missing.map((f) => `"${tools.say(f)}"`)).replace(" or ", " and ")}: each ${t.one} needs ${missing.length === 1 ? "one" : "them"}.`;

  return { guess, goes, cellOf, wordOf, unknown, value, needs };
}

// ---- out ------------------------------------------------------------------------------------------------

export const COPY_KIND = "mini-app-records";

/** A copy of everything, as it stands in its file. */
export interface RecordsCopy {
  kind: string;
  version: 1;
  app: string;
  savedAt: string;
  tables: Record<string, AppRecord[]>;
  /** The kept files the records name, by their id, as data addresses. */
  files?: Record<string, string>;
}

export function recordWriter(tools: Tools, kind: string) {
  const copy = (app: string, tables: readonly TableSpec[], rowsOf: (table: string) => AppRecord[], files: Record<string, string>): string => {
    const out: RecordsCopy = { kind, version: 1, app, savedAt: new Date().toISOString(), tables: Object.fromEntries(tables.map((t) => [t.name, rowsOf(t.name)])) };
    if (Object.keys(files).length > 0) out.files = files;
    return JSON.stringify(out);
  };

  /** Reads a copy back, checking all of it: every record comes out as a record of this app, or is counted as not fitting. */
  const read = (text: string, tables: readonly TableSpec[], limit: number) => {
    const wrong = new Error("This is not a copy of an app's records. Choose the file that Save a copy made.");
    let v: Partial<RecordsCopy>;
    try {
      v = JSON.parse(text) as Partial<RecordsCopy>;
    } catch {
      throw wrong;
    }
    if (!v || typeof v !== "object" || v.kind !== kind || !v.tables || typeof v.tables !== "object" || Array.isArray(v.tables)) throw wrong;
    if (v.version !== 1) throw new Error("This copy was made by a newer Mini. Update Mini, then try again.");
    const at = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : Date.now());
    const out: { table: TableSpec; records: AppRecord[] }[] = [];
    let odd = 0;
    for (const t of tables) {
      const given = (Object.hasOwn(v.tables, t.name) ? (v.tables[t.name] as unknown) : undefined) ?? [];
      if (!Array.isArray(given)) throw wrong;
      if (given.length > limit) throw new Error(`This copy has ${given.length.toLocaleString("en-US")} ${t.many}. There is room for ${limit.toLocaleString("en-US")}.`);
      const records = new Map<string, AppRecord>();
      for (const item of given as unknown[]) {
        // As one that is stored is read: a field may have got another name since the copy was made, and a choice another word.
        const r = typeof item === "string" ? null : (tools.read(t, item) as Record<string, unknown> | null);
        if (!r || typeof r.id !== "string" || !/^[\w.:-]{1,80}$/.test(r.id)) {
          odd++;
          continue;
        }
        const fields: Record<string, unknown> = {};
        for (const f of t.fields) {
          if (f.works) continue;
          fields[f.name] = tools.empty(f);
          const given = r[f.name];
          if (tools.blank(given)) continue;
          try {
            // A link may lead to a record that is gone, as it may in the app.
            fields[f.name] = f.type === "link" ? tools.text(given, 80, false) : tools.value([...tables], f, given, () => []);
          } catch {
            // An older copy: a choice that is no longer one, a field that changed its type.
          }
        }
        if (JSON.stringify(fields).length > 64_000) {
          odd++;
          continue;
        }
        const who = Object.fromEntries(["addedBy", "addedById"].flatMap((k) => (typeof r[k] === "string" && !t.fields.some((f) => f.name === k) ? [[k, tools.text(r[k], 120, false)]] : [])));
        // The day that a short month moved: without it, work of the 31st stays on the 28th.
        const day = t.repeats && Number.isInteger(r._repeatDay) && !t.fields.some((f) => f.name === "_repeatDay") ? { _repeatDay: r._repeatDay } : {};
        // What stands beside the fields is the record too: its number, that it is archived, its steps, its place, what was joined into it,
        // and a field that was taken away. Not the clock of whoever wrote a time in a shared one: here it is this person's.
        const plain = (v: unknown) => !v || typeof v !== "object" || Array.isArray(v) || typeof (v as { id?: unknown }).id === "string" || typeof (v as { ref?: unknown }).ref === "string";
        // Which spreadsheet it came from (broughtIn.ts), so that an import can still be taken back once the copy is put back.
        const came = t.fields.some((f) => f.name === "broughtIn") ? [] : ["broughtIn"];
        const fits = (k: string, v: unknown) => v !== undefined && (came.includes(k) ? typeof (v as { i?: unknown } | null)?.i === "string" : k === "_auto" ? Array.isArray((v as { did?: unknown } | null)?.did) : k.startsWith("~:") || (!k.startsWith("~at:") && plain(v)));
        const beside = Object.fromEntries([...tools.aside(r, t), ...came, ...(t.hidden ?? []).map((f) => f.name)].filter((k) => fits(k, r[k])).map((k) => [k, r[k]]));
        if (JSON.stringify(beside).length > 64_000) for (const k of came) delete beside[k];
        if (JSON.stringify(beside).length > 64_000) {
          odd++;
          continue;
        }
        records.set(r.id, { ...beside, ...who, ...day, ...fields, id: r.id, createdAt: at(r.createdAt), updatedAt: at(r.updatedAt) } as AppRecord);
      }
      out.push({ table: t, records: [...records.values()].sort(tools.order) });
    }
    const files: Record<string, string> = {};
    for (const [id, address] of Object.entries(v.files && typeof v.files === "object" ? v.files : {})) if (/^[a-z0-9]{8,40}$/.test(id) && typeof address === "string" && address.length < 3_000_000 && /^data:[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[\w.=-]+)*;base64,[A-Za-z0-9+/=]*$/i.test(address)) files[id] = address;
    return {
      app: tools.text(v.app ?? "", 80, false),
      savedAt: typeof v.savedAt === "string" && !Number.isNaN(Date.parse(v.savedAt)) ? Date.parse(v.savedAt) : null,
      tables: out,
      /** Records that could not be read, and lists in the copy that this app does not have. */
      odd,
      strange: Object.keys(v.tables).filter((name) => !tables.some((t) => t.name === name)).length,
      files,
    };
  };

  return { copy, read };
}
