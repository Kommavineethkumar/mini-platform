// What the Agent is asked about an app's records, and what it changed in them (docs/design/builder-agent-records.md):
//
//   recordSums   "how much is won per month", "which stage has the most": the list action adds the records up itself, so a
//                question about thousands of them takes one short answer, not a page of records at a time
//   recordUndo   every change an action makes to the person's own records can be taken back, for a day, as long as nobody
//                changed the same record since: by the person, from the notice or the Agent's answer, or by the Agent when asked
//
// Records shared with a workspace are not touched by `recordUndo`: the Portal keeps what they were.
//
// Both are one closed function, serialised into worker.js with `toString()` like recordTools (records.ts): nothing outside their
// own body. Pure: no DOM.
import type { AppRecord, kvRecordStore, RecordWorkerConfig, recordTools, TableField, TableSpec } from "./records";

export const ASKED_LIMITS = {
  /** Groups of one answer. */
  groups: 60,
  /** Changes that can be taken back, the newest ones. */
  changes: 30,
  /** How long one can be taken back (ms). */
  keep: 24 * 60 * 60 * 1000,
  /** Characters of what is kept for one change. A larger one, a long spreadsheet brought in again, has no way back. */
  size: 1_500_000,
} as const;

/** kv prefix of what a change can be taken back with. Outside `tb:`: it is no record. */
export const UNDO_PREFIX = "tb-undo:";
export const recordUndoId = (ns: string): string => `${ns}.records.undo.v1`;

const GROUPED = ["choice", "yesno", "link", "record", "list", "date", "datetime", "text", "email"];
/** The fields the records can be put together by, and the numbers that can be added up. */
export const groupFields = (t: TableSpec): string[] => t.fields.filter((f) => GROUPED.includes(f.type)).map((f) => f.name);
export const sumFields = (t: TableSpec): string[] => t.fields.filter((f) => f.type === "number").map((f) => f.name);

/** What a list action takes besides its filters. A field of the app's own that has one of these names keeps it. */
export function askedInput(t: TableSpec, shares: boolean): Record<string, unknown> {
  const numbers = sumFields(t);
  const day = (what: string) => ({ type: "string", description: `${what}, YYYY-MM-DD` });
  return {
    missing: { type: "string", enum: t.fields.filter((f) => f.type !== "yesno").map((f) => f.name), description: "Only those with nothing in this field" },
    createdFrom: day("Added on or after"),
    createdTo: day("Added on or before"),
    changedFrom: day("Last changed on or after"),
    changedTo: day("Last changed on or before"),
    ...(shares ? { addedBy: { type: "string", maxLength: 200, description: "Only those this teammate added, by name. For shared ones" } } : {}),
    groupBy: { type: "string", enum: [...groupFields(t), "createdAt", "updatedAt", ...(shares ? ["addedBy"] : [])], description: "Count them per value of this, as \"groups\", instead of listing them" },
    per: { type: "string", enum: ["day", "week", "month", "year"], description: "For a groupBy that is a date. Without it: month" },
    ...(numbers.length ? { totalOf: { type: "string", enum: numbers, description: "Add this number up, over all that match and per group" } } : {}),
  };
}

const NUMBERS = { count: { type: "integer" }, sum: { type: "number" }, average: { type: "number" }, smallest: { type: "number" }, largest: { type: "number" } };
/** Beside those, where a table keeps amounts in more than one currency. */
const IN = { currency: { type: "string" }, currencies: { type: "array", description: "Instead of a sum, when the amounts are in several currencies: each by itself. Never add them together", items: { type: "object", properties: { currency: { type: "string" }, ...NUMBERS } } } };
/** What a list action answers when it was asked to add up. */
export const askedOutput = (t: TableSpec, moneys: boolean): Record<string, unknown> => ({
  groups: { type: "array", items: { type: "object", properties: { value: { type: "string" }, records: { type: "integer" }, ...(sumFields(t).length ? { ...NUMBERS, ...(moneys ? IN : {}) } : {}) } } },
  moreGroups: { type: "integer", description: "Groups left out of a long answer" },
  ...(sumFields(t).length ? { numbers: { type: "object", description: "Of totalOf, over all that match. \"count\" is how many have the number", properties: { ...NUMBERS, ...(moneys ? IN : {}) } } } : {}),
});

export const undoOutput = { type: "object", properties: { action: { type: "string" }, input: { type: "object" }, title: { type: "string" } } } as const;

/** The action that takes a change back: one for the whole app. */
export function undoManifestAction(ns: string, app: string): Record<string, unknown> {
  return {
    id: recordUndoId(ns),
    title: `Undo a change to the records of ${app}`,
    description: `Use this when the person wants a change taken back that was just made to the records of ${app}. The add, change, remove and bring-in actions answer with the input, as "undo". For a day, and never over a later change.`,
    input: { type: "object", properties: { changeId: { type: "string", pattern: "^[a-z0-9]{8,40}$", description: "Which change, from the \"undo\" of its answer" } }, required: ["changeId"], additionalProperties: false },
    output: { type: "object", properties: { restored: { type: "integer", description: "Records that are as they were before" }, leftCount: { type: "integer", description: "Records left alone, because they were changed since" }, message: { type: "string" } } },
    sideEffect: "local",
    card: { undo: { state: "no", note: "Ask for the change again" } },
    handler: "worker",
  };
}

type Tools = ReturnType<typeof recordTools>;
type Row = Record<string, unknown>;

export function recordSums(tools: Tools, groups: number) {
  const two = (n: number) => String(n).padStart(2, "0");
  const ymd = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  /** The day of a date, a date and time, or a time in ms, as it is here. */
  const dayOf = (v: unknown): string => (typeof v === "number" && v > 0 ? ymd(new Date(v)) : typeof v === "string" && /^\d{4}-\d\d-\d\d/.test(v) ? v.slice(0, 10) : "");
  const spanOf = (day: string, per: unknown): string => {
    if (!day || per === "day") return day;
    if (per === "year") return day.slice(0, 4);
    if (per !== "week") return day.slice(0, 7);
    // A week by its Monday.
    const d = new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return ymd(d);
  };
  const numbersOf = (rows: Row[], field: string): Row => {
    const all = rows.map((r) => r[field]).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    if (all.length === 0) return { count: 0 };
    let sum = 0;
    let smallest = all[0] as number;
    let largest = smallest;
    let places = 0;
    for (const n of all) {
      sum += n;
      if (n < smallest) smallest = n;
      if (n > largest) largest = n;
      const [digits, tens] = String(n).split("e");
      places = Math.max(places, (digits?.split(".")[1] ?? "").length - Number(tens ?? 0));
    }
    // 0.1 + 0.2 is 0.3: a sum has no more places than what went into it.
    const exact = places < 13 ? Number(sum.toFixed(Math.max(0, places))) : sum;
    return { count: all.length, sum: exact, average: Number((exact / all.length).toPrecision(12)), smallest, largest };
  };
  /** `numbersOf`, and each currency by itself where the amounts are in several: euros and rupees are no number together. */
  const amounts = (t: TableSpec, rows: Row[], field: string): Row => {
    const f = t.fields.find((x) => x.name === field);
    const by = f && tools.isMoney(t, f) ? tools.moneyIn(t) : undefined;
    const got = numbersOf(rows, field);
    if (!by || got.count === 0) return got;
    const kinds = new Map<string, { currency: string; rows: Row[] }>();
    for (const r of rows) {
      if (typeof r[field] !== "number") continue;
      const currency = tools.text(r[by.name] ?? "", 40, false);
      const at = kinds.get(currency.toLowerCase());
      if (at) at.rows.push(r);
      else kinds.set(currency.toLowerCase(), { currency, rows: [r] });
    }
    const all = Array.from(kinds.values());
    if (all.length < 2) return { ...got, ...(all[0]?.currency ? { currency: all[0].currency } : {}) };
    return { count: got.count, currencies: all.sort((a, b) => b.rows.length - a.rows.length || (a.currency < b.currency ? -1 : 1)).slice(0, 20).map((k) => ({ currency: k.currency, ...numbersOf(k.rows, field) })) };
  };
  /** How a value reads as the name of its group; "" for nothing. */
  const nameOf = (f: TableField | undefined, v: unknown, linked: (f: TableField, id: string) => string): string[] => {
    if (f?.type === "yesno") return [v === true ? "Yes" : "No"];
    if (tools.blank(v)) return [""];
    if (f?.type === "link") return [linked(f, String(v))];
    // One that says the same twice, "Red" and "red", is in that group once.
    if (Array.isArray(v)) return Array.from(new Map(v.map((x) => tools.text(x, 200, false)).reverse().map((x) => [x.toLowerCase(), x])).values()).reverse();
    return [tools.text(v && typeof v === "object" ? ((v as { name?: unknown }).name ?? "") : v, 200, false)];
  };
  return {
    dayOf,
    numbersOf,
    amounts,
    /** `by`: a field of `t`, or "createdAt", "updatedAt", "addedBy". Records with nothing there are the group "". */
    groupsOf(t: TableSpec, rows: Row[], by: string, per: unknown, total: string, linked: (f: TableField, id: string) => string): Row {
      const f = t.fields.find((x) => x.name === by);
      const dated = f ? f.type === "date" || f.type === "datetime" : by !== "addedBy";
      const found = new Map<string, { value: string; rows: Row[] }>();
      for (const r of rows)
        for (const value of dated ? [spanOf(dayOf(r[by]), per)] : nameOf(f, r[by], linked)) {
          // "Acme" and "acme" typed by hand are one.
          const key = value.toLowerCase();
          const at = found.get(key);
          if (at) at.rows.push(r);
          else found.set(key, { value, rows: [r] });
        }
      const all = Array.from(found.values()).map((g) => ({ value: g.value, records: g.rows.length, ...(total ? amounts(t, g.rows, total) : {}) }) as Row);
      // Groups in different currencies are not more or less than each other.
      const mixed = !!total && (all.some((g) => g.currencies) || new Set(all.filter((g) => g.sum !== undefined).map((g) => String(g.currency ?? "").toLowerCase())).size > 1);
      const place = new Map((f?.type === "choice" ? (f.options ?? []) : []).map((o, i) => [o.toLowerCase(), i] as const));
      all.sort((a, b) => {
        const [x, y] = [String(a.value), String(b.value)];
        // Records without a value come last.
        if (!x || !y) return Number(!x) - Number(!y);
        if (dated) return x < y ? -1 : x > y ? 1 : 0;
        if (place.size) return (place.get(x.toLowerCase()) ?? 99) - (place.get(y.toLowerCase()) ?? 99);
        const size = (g: Row) => Number(total && !mixed ? (g.sum ?? Number.NEGATIVE_INFINITY) : g.records);
        return size(b) - size(a) || (x < y ? -1 : 1);
      });
      // Of many days the latest ones say most.
      const shown = all.length > groups ? (dated ? all.slice(-groups) : all.slice(0, groups)) : all;
      return { groups: shown, ...(shown.length < all.length ? { moreGroups: all.length - shown.length } : {}) };
    },
  };
}

interface WorkerCtx { actor?: { kind?: string }; cap(capability: string, op: string, args?: Record<string, unknown>): Promise<unknown> }
/**
 * One record of a change: as it was before (null: it was added), and when it was last saved by the change (null: it was removed). `marks`:
 * what the change itself did beside the fields, like a pin that went on to the next one.
 */
interface Part { id: string; was: AppRecord | null; now: number | null; marks?: string[] }

export function recordUndo(cfg: RecordWorkerConfig, tools: Tools, makeStore: typeof kvRecordStore, limits: typeof ASKED_LIMITS) {
  /** An id starts with the time it was made. */
  const madeAt = (id: string) => Number.parseInt(id.slice(0, 8), 36);
  /** What stands beside the fields of either: its pin, its place, its number, the steps that were done. A pin does not count as a change of the record. */
  const beside = (...of: AppRecord[]) => Array.from(new Set(of.flatMap((r) => Object.keys(r).filter((k) => k.startsWith("~:")))));
  const get = async (ctx: WorkerCtx, key: string) => ((await ctx.cap("storage.kv", "get", { key })) as { value?: unknown } | null)?.value ?? null;
  return {
    /** Keeps what a change can be taken back with, and answers what its own answer says about it. Never in the way of the change. */
    async keep(ctx: WorkerCtx, table: string, saved: Array<Part & { to?: AppRecord }>, title: string): Promise<{ undo?: Row }> {
      try {
        const parts = saved.map(({ to, ...p }): Part => {
          const { was } = p, marks = was && to ? beside(was, to).filter((k) => JSON.stringify(was[k]) !== JSON.stringify(to[k])) : [];
          return marks.length ? { ...p, marks } : p;
        });
        const value = { table, parts };
        if (parts.length === 0 || JSON.stringify(value).length > limits.size) return {};
        const id = tools.id();
        await ctx.cap("storage.kv", "set", { key: `${cfg.undone}${id}`, value });
        const kept = ((await ctx.cap("storage.kv", "list", { prefix: cfg.undone })) as { keys?: string[] } | null)?.keys ?? [];
        const old = kept.map((k) => k.slice(cfg.undone.length)).sort((a, b) => madeAt(b) - madeAt(a)).filter((k, i) => i >= limits.changes || Date.now() - madeAt(k) > limits.keep);
        if (old.length) await ctx.cap("storage.kv", "deleteMany", { keys: old.map((k) => cfg.undone + k) });
        return { undo: { action: cfg.undo, input: { changeId: id }, title: tools.text(title, 80, false) } };
      } catch {
        return {};
      }
    },
    async run(input: unknown, ctx: WorkerCtx): Promise<unknown> {
      const change = String((input && typeof input === "object" ? (input as { changeId?: unknown }).changeId : "") ?? "");
      const key = `${cfg.undone}${change}`;
      const kept = (/^[a-z0-9]{8,40}$/.test(change) ? await get(ctx, key) : null) as { table?: unknown; parts?: Part[] } | null;
      const t = cfg.tables.find((o) => o.name === kept?.table);
      if (!t || !Array.isArray(kept?.parts) || Date.now() - madeAt(change) > limits.keep) throw new Error(`This change to ${cfg.app} cannot be taken back any more.`);
      const store = makeStore(ctx as unknown as Parameters<typeof kvRecordStore>[0], cfg.prefix, undefined, cfg.team);
      if (await store.shared()) throw new Error(`These ${t.many} are shared with the workspace now, so they were left as they are.`);
      const at = (id: string) => `${cfg.prefix}${t.name}:${id}`;
      const back: Record<string, AppRecord> = {};
      const gone: string[] = [];
      let left = 0;
      let why = "";
      let name = "";
      for (const p of kept.parts) {
        const now = tools.read(t, await get(ctx, at(p.id)));
        if ((now?.updatedAt ?? null) !== p.now) {
          left += 1;
          why ||= p.now !== null && !now ? `This ${t.one} is no longer in ${cfg.app}.` : `This ${t.one} was changed since, so it was left as it is.`;
          continue;
        }
        const r = p.was ?? now;
        if (r && t.fields.some((f) => f.name === t.title && (f.type === "text" || f.type === "long" || f.type === "record"))) name = tools.text(tools.title(t, r), 80, false);
        if (p.was) {
          const to: Record<string, unknown> = { ...p.was, updatedAt: Date.now() };
          for (const k of now ? beside(p.was, now).filter((k) => !p.marks?.includes(k)) : []) {
            if (now?.[k] === undefined) delete to[k];
            else to[k] = now[k];
          }
          back[at(p.id)] = to as AppRecord;
        }
        else gone.push(p.id);
      }
      // What was added goes only while nothing else belongs to it.
      for (const o of gone.length ? cfg.tables : [])
        for (const f of o.fields) {
          if (f.type !== "link" || f.table !== t.name) continue;
          const used = new Set((await store.load(o.name, (v) => { const r = tools.read(o, v); return r && !(o.name === t.name && gone.includes(r.id)) ? r[f.name] : null; })) as unknown[]);
          for (const id of gone.filter((g) => used.has(g))) {
            gone.splice(gone.indexOf(id), 1);
            left += 1;
            why ||= `Some ${o.many} belong to this ${t.one} now, so it was left as it is.`;
          }
        }
      const restored = Object.keys(back).length + gone.length;
      if (restored === 0) throw new Error(left > 1 ? `These ${t.many} were changed since, so they were left as they are.` : why);
      if (Object.keys(back).length) await ctx.cap("storage.kv", "setMany", { entries: back });
      if (gone.length) await ctx.cap("storage.kv", "deleteMany", { keys: gone.map(at) });
      await ctx.cap("storage.kv", "delete", { key });
      const only = kept.parts.length === 1 ? kept.parts[0] : undefined;
      name ||= `the ${t.one}`;
      const said = !only ? `${restored} ${restored === 1 ? t.one : t.many} in ${cfg.app} ${restored === 1 ? "is" : "are"} as before.` : !only.was ? `Took ${name} out of ${cfg.app} again.` : only.now === null ? `Put ${name} back in ${cfg.app}.` : `${name.charAt(0).toUpperCase()}${name.slice(1)} is as it was before.`;
      return { restored, leftCount: left, message: left ? `${said} ${left} ${left === 1 ? "was" : "were"} changed since and stayed.` : said };
    },
  };
}
