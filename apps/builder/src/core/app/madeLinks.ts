// What Mini's own apps can ask of an app that keeps records, without a line in the app's code (docs/design/made-app-links.md):
//   - `<ns>.dates.list.v1`: the dates in its records, for a layer on Schedule, each with the way to move it (sdk/js/src/dates.ts).
//   - `<ns>.linked.items.v1`: what a shared record is called and how it stands, for a card on a Canvas board, a line in a note, a task
//     or the inbox (sdk/js/src/linked.ts).
// Both only read. A shared record is changed by Mini's window as the person using it, never from here.
// `linkAnswers` is serialised into the worker with `toString()`: it may reference nothing outside its own body.
// Pure: no DOM, no Preact.
import { doneOptions, type StatusField, statusFieldOf, whoFieldOf } from "@mini/types/recordLinks";
import { SPAN_END as END, SPAN_START as START } from "@mini/types/recordRepeat";
import { JOINED_FROM } from "./joined";
import type { kvRecordStore, recordTools, TableSpec } from "./records";

/** The builder's lines (prompt.ts, below the other lines about records). Kept short: everything else here needs no code. */
export const MADE_LINKS_BUILD_TEXT = `- Give tracked work a choice "status" with one for finished ("Done") and dated things a date field: the Board and Schedule use both, and Mini reminds the "owner" of a "due".`;

/** The segments an action of these two interfaces may have (sdk/js/src/dates.ts, linked.ts). */
const NAMESPACE = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/;

/** One date a record has: the field it starts in, and the one it ends in. `clock`: a field for words that holds the time it ends at, "12:30". */
export interface DateFields { day: string; until?: string; clock?: string; timed: boolean; label: string }
const OFF = /^(?:off|called off|cancell?ed)$/;
const wordsOf = (name: string) => name.replace(/[_-]/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The dates of a table: a start and an end of the same kind are one that runs from the first to the second. */
export function dateFieldsOf(t: Pick<TableSpec, "fields">): DateFields[] {
  const dates = t.fields.filter((f) => (f.type === "date" || f.type === "datetime") && !f.works);
  const starts = dates.filter((f) => START.test(wordsOf(f.name))), ends = dates.filter((f) => END.test(wordsOf(f.name)));
  const pair = starts.length === 1 && ends.length === 1 && starts[0]?.type === ends[0]?.type ? { from: starts[0], to: ends[0] } : null;
  const clocks = t.fields.filter((f) => f.type === "text" && !f.works && END.test(wordsOf(f.name))), clock = !pair && dates.length === 1 && dates[0]?.type === "datetime" && clocks.length === 1 ? { clock: clocks[0]?.name } : {};
  return dates.flatMap((f) => (pair && f === pair.to ? [] : [{ day: f.name, ...(pair && f === pair.from ? { until: pair.to?.name } : {}), ...clock, timed: f.type === "datetime", label: capital(f.label ?? wordsOf(f.name)) }]));
}

export interface LinkWorkerConfig {
  tables: TableSpec[];
  prefix: string;
  team?: string;
  /** Action ids; absent for what the app does not offer. */
  dates?: string;
  linked?: string;
  dated: Record<string, DateFields[]>;
  /** What says how far a record's work is, and the value for "finished". */
  status: Record<string, StatusField & { done: string | true; /** Every word of it that says finished. */ over?: string[] }>;
  /** Where a record says which others it was made one with. */
  joined?: string;
  /** What says that it does not take place after all, by table. */
  off: Record<string, string>;
  /** What says whose a shared record is, by table. */
  who?: Record<string, string>;
}

export function linkWorkerConfig(ns: string, tables: readonly TableSpec[], prefix: string, team?: string): LinkWorkerConfig | null {
  if (!NAMESPACE.test(ns)) return null;
  const dated = Object.fromEntries(tables.map((t) => [t.name, dateFieldsOf(t)] as const).filter(([, d]) => d.length > 0));
  const status = Object.fromEntries(tables.flatMap((t) => {
    const f = statusFieldOf(t.fields.filter((x) => !x.works));
    const over = doneOptions(t.fields.find((x) => x.name === f?.name));
    return f ? [[t.name, { ...f, done: f.kind === "yesno" ? (true as const) : (over[0] ?? ""), ...(f.kind === "choice" ? { over } : {}) }]] : [];
  }));
  const off = Object.fromEntries(tables.flatMap((t) => {
    const f = t.fields.find((x) => x.type === "yesno" && OFF.test(wordsOf(x.name)));
    return f ? [[t.name, f.name]] : [];
  }));
  const who = Object.fromEntries(team ? tables.flatMap((t) => {
    const f = whoFieldOf(t.fields.filter((x) => !x.works).map((x) => ({ name: x.name, type: x.type, words: x.label ?? wordsOf(x.name) })), t.title);
    return f ? [[t.name, f.name]] : [];
  }) : []);
  const dates = Object.keys(dated).length ? `${ns}.dates.list.v1` : undefined, linked = team ? `${ns}.linked.items.v1` : undefined;
  return dates || linked ? { tables: [...tables], prefix, dated, status, off, ...(team ? { team, who, joined: JOINED_FROM } : {}), ...(dates ? { dates } : {}), ...(linked ? { linked } : {}) } : null;
}

/** The two actions, as the manifest declares them. */
export function linkManifestActions(ns: string, app: string, tables: readonly TableSpec[], team?: string): Record<string, unknown>[] {
  const cfg = linkWorkerConfig(ns, tables, "", team), out: Record<string, unknown>[] = [];
  if (cfg?.dates) out.push({
    id: cfg.dates, title: `Dates in ${app}`, description: `The dates in what ${app} keeps, for the person's Schedule.`,
    input: { type: "object", properties: { from: { type: "string", description: "The first day, YYYY-MM-DD" }, to: { type: "string", description: "The last day, YYYY-MM-DD" }, ...(team ? { shared: { type: "boolean", description: "The records the workspace shares, also for someone who has not opened the app since" }, me: { type: "object", description: "Who asks, so that a shared record that is theirs says so", properties: { id: { type: "string", maxLength: 200 }, name: { type: "string", maxLength: 80 } }, additionalProperties: false } } : {}) }, required: ["from", "to"], additionalProperties: false },
    output: { type: "object", properties: { dates: { type: "array", items: { type: "object" } } } }, sideEffect: "none", handler: "worker",
  });
  if (cfg?.linked) out.push({
    id: cfg.linked, title: `What ${app} calls its shared records`, description: `The name of each shared record and how it stands, by its key or by words in its name.`,
    input: { type: "object", properties: { keys: { type: "array", maxItems: 100, items: { type: "string", maxLength: 300 } }, query: { type: "string", maxLength: 200 }, limit: { type: "integer", minimum: 1, maximum: 20 }, unattended: { type: "boolean" } }, additionalProperties: false },
    output: { type: "object", properties: { items: { type: "array", items: { type: "object" } }, live: { type: "boolean", description: "The workspace itself was read, not a copy on this device" }, closed: { type: "boolean", description: "The person who asks may not see these records" } } }, sideEffect: "none", handler: "worker",
  });
  return out;
}

interface WorkerCtx {
  actor?: { kind?: string; appId?: string };
  task?: unknown;
  cap(capability: string, op: string, args?: Record<string, unknown>): Promise<unknown>;
}

/** The worker's side. Serialised: it answers from the workspace's own records where they are shared, else from the person's. */
export function linkAnswers(cfg: LinkWorkerConfig, tools: ReturnType<typeof recordTools>, makeStore: typeof kvRecordStore): Record<string, (input: unknown, ctx: WorkerCtx) => Promise<unknown>> {
  const no = (message: string, code: string) => Object.assign(new Error(message), { code });
  const storeOf = (ctx: WorkerCtx) => makeStore(ctx as unknown as Parameters<typeof kvRecordStore>[0], cfg.prefix, undefined, cfg.team);
  type Row = NonNullable<ReturnType<typeof tools.read>>;
  const kept = (t: TableSpec, list: unknown[]) => list.map((v) => tools.read(t, v)).filter((r): r is Row => r !== null && r.demo !== true);
  const titled = (t: TableSpec, r: Row) => tools.called(t, r) || `${t.one.charAt(0).toUpperCase()}${t.one.slice(1)} without a name`;
  /** A loan is called "Ben" and a renewal "Team plan", so outside the app they say of what as well: "Ben, ThinkPad". */
  const ofWhat = async (t: TableSpec, load: (table: string) => Promise<unknown[]>) => {
    const links = t.fields.filter((f) => f.type === "link"), on = links.length === 1 ? cfg.tables.find((o) => o.name === links[0]?.table) : undefined;
    const names = new Map(!on ? [] : kept(on, await load(on.name).catch(() => [])).map((r) => [r.id, tools.title(on, r)] as const));
    const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
    // A date of a course is called as the course is, so that is said once.
    return (r: Row) => { const own = titled(t, r), other = on ? names.get(String(r[links[0]?.name ?? ""])) : ""; return other && !same(own, other) ? `${own}, ${other}` : own; };
  };
  const stands = (t: TableSpec, r: Row): { label: string; done: boolean } | null => {
    const s = cfg.status[t.name];
    if (!s) return null;
    const v = r[s.name];
    return s.kind === "yesno" ? { label: v === true ? "Done" : "Not done", done: v === true } : typeof v === "string" && v ? { label: v.slice(0, 24), done: v === s.done || s.over?.includes(v) === true } : null;
  };
  const dayOf = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : "");
  const out: Record<string, (input: unknown, ctx: WorkerCtx) => Promise<unknown>> = {};

  if (cfg.dates) out[cfg.dates] = async (input, ctx) => {
    // Only the person and their Schedule: another app, or an assistant, reads what the app's own lists give it.
    if ((typeof ctx.task === "string" && ctx.task) || !(ctx.actor?.kind === "user" || (ctx.actor?.kind === "app" && ctx.actor.appId === "dev.mini.schedule"))) throw no("These dates are only for the person and their Schedule.", "forbidden");
    const q = (input && typeof input === "object" ? input : {}) as { from?: unknown; to?: unknown; shared?: unknown; me?: { id?: unknown; name?: unknown } };
    const from = dayOf(q.from), to = dayOf(q.to), long = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    if (!from || !to || !(long >= 0 && long < 400)) throw no("Give from and to as days (YYYY-MM-DD), at most 400 days in all.", "invalid_input");
    const store = storeOf(ctx), shared = await store.shared(q.shared === true), dates: Record<string, unknown>[] = [];
    const plain = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().toLowerCase() : ""), me = plain(q.me?.name), self = typeof q.me?.id === "string" ? q.me.id : "";
    // Whose it is: the name in the field for it, and where the table has none, whoever added it.
    const yours = (t: TableSpec, r: Row) => { const f = cfg.who?.[t.name]; return f ? me !== "" && plain(r[f]) === me : self !== "" && (r as Record<string, unknown>).addedById === self; };
    for (const t of cfg.tables) {
      const fields = cfg.dated[t.name];
      if (!fields) continue;
      const s = cfg.status[t.name];
      // And which date it is where a record has several: "Ben, ThinkPad: due back".
      const name = await ofWhat(t, (n) => (shared ? shared(n) : store.load(n)));
      const called = (r: Row, f: DateFields) => {
        const which = fields.length > 1 ? `: ${f.label.charAt(0).toLowerCase()}${f.label.slice(1)}` : "";
        return name(r).slice(0, 120 - which.length) + which;
      };
      for (const r of kept(t, shared ? await shared(t.name) : await store.load(t.name))) {
        if (tools.old(r)) continue; // finished and out of the way, as on the app's own page
        if (r[cfg.off[t.name] ?? ""] === true) continue;
        for (const f of fields) {
          const ends = f.until ?? f.clock, start = r[f.day], day = dayOf(start), said = f.clock ? String(r[f.clock] ?? "").trim() : "";
          const end = f.until ? r[f.until] : /^([01]\d|2[0-3]):[0-5]\d$/.test(said) ? `${day}T${said}` : null, last = dayOf(end);
          if (!day || day > to || (day < from && last < from)) continue;
          const how = stands(t, r), key = `record:${t.name}:${r.id}`, time = f.timed ? String(start).slice(11, 16) : "", span = last > day && (Date.parse(last) - Date.parse(day)) / 86_400_000 < 366;
          const length = time && last === day ? Math.round((Date.parse(`${String(end)}:00Z`) - Date.parse(`${String(start)}:00Z`)) / 60_000) : 0, minutes = length >= 5 && length <= 1440 ? length : 0;
          // Whose word it is to change it: Mini's window, for what the workspace shares; the app's own worker, for the person's own.
          const by = shared ? { record: key } : { action: `${String(cfg.dates).replace(/dates\.list\.v1$/, t.name)}.update.v1`, input: { id: r.id } };
          dates.push({
            id: `${t.name}:${r.id}:${f.day}`.slice(0, 128), title: called(r, f), day,
            ...(span ? { until: last } : time ? { time, ...(minutes ? { minutes } : {}) } : {}),
            detail: [f.label, how?.label].filter(Boolean).join(", ").slice(0, 120),
            open: { view: "main", params: shared ? { sharedItem: key } : { table: t.name, record: r.id } },
            ...(shared && yours(t, r) ? { yours: true } : {}),
            // What ends at a time on another day, or before it starts, is moved in the app itself.
            ...(f.timed && end && !minutes ? {} : { move: { ...by, day: f.day, ...(ends && end ? { until: ends } : {}), ...(f.timed ? { timed: true, ...(f.clock && end ? { clock: true } : {}) } : {}) } }),
            ...(s && how && !how.done && s.done ? { done: { label: "Mark done", said: "Marked done", ...(shared ? { record: key, set: { [s.name]: s.done } } : { action: `${String(cfg.dates).replace(/dates\.list\.v1$/, t.name)}.update.v1`, input: { id: r.id, [s.name]: s.done } }) } } : {}),
          });
        }
      }
    }
    dates.sort((a, b) => (String(a.day) < String(b.day) ? -1 : String(a.day) > String(b.day) ? 1 : 0));
    return { dates: dates.slice(0, 300) };
  };

  if (cfg.linked) out[cfg.linked] = async (input, ctx) => {
    // The Board asks what the records on its tasks are called now; anybody else but the person and their assistants learns nothing.
    const run = typeof ctx.task === "string" && ctx.task !== "", kind = ctx.actor?.kind;
    if (!((!run && (kind === "user" || (kind === "app" && (ctx.actor?.appId === "dev.mini.platform" || ctx.actor?.appId === "dev.mini.teamboard")))) || kind === "agent" || kind === "external" || (run && kind === "user"))) throw no("Only you and your assistants can read what an item is called here.", "forbidden");
    const q = (input && typeof input === "object" ? input : {}) as { keys?: unknown; query?: unknown; limit?: unknown };
    const keys = Array.isArray(q.keys) ? q.keys.filter((k): k is string => typeof k === "string").slice(0, 100) : null;
    const words = tools.text(q.query ?? "", 200, false).toLowerCase().split(" ").filter(Boolean);
    if (!keys && !words.length) throw no("Give keys or a query.", "invalid_input");
    const read = await storeOf(ctx).shared(true), items: Record<string, unknown>[] = [], most = keys ? 100 : Math.min(20, typeof q.limit === "number" && q.limit > 0 ? q.limit : 20);
    // What is found by its name is put where the whole workspace reads: not by that name while somebody there may not see it.
    let limited = false;
    if (!keys && read) {
      const said = (await ctx.cap("collab.room", "read", { room: `${cfg.team}.sharing`, scope: "workspace" }).catch(() => null)) as { live?: unknown; entries?: { id?: unknown; tomb?: unknown; value?: { all?: unknown; can?: unknown } }[] } | null;
      limited = said?.live !== true || !Array.isArray(said.entries) || said.entries.some((e) => e.tomb !== true && ((e.id === "roles" && e.value?.all === "none") || (String(e.id).startsWith("role-") && e.value?.can === "none")));
    }
    for (const t of cfg.tables) {
      const start = `record:${t.name}:`;
      if (!read || items.length >= most || (keys && !keys.some((k) => k.startsWith(start)))) continue;
      const name = await ofWhat(t, (n) => read(n));
      for (const r of kept(t, await read(t.name))) {
        // Asked by the key of one that was made one with it, it answers to that key: a task keeps the one it was given.
        const from = keys && cfg.joined ? (r as Record<string, unknown>)[cfg.joined] : null, named = keys && [r.id, ...(Array.isArray(from) ? from : [])].map((id) => `${start}${String(id)}`).filter((k) => keys.includes(k));
        const title = name(r).slice(0, 120);
        if (named ? !named.length : !words.every((w) => `${title} ${t.one}`.toLowerCase().includes(w))) continue;
        const how = stands(t, r), facts = (cfg.dated[t.name] ?? []).flatMap((f) => (dayOf(r[f.day]) ? [{ label: f.label.slice(0, 24), value: dayOf(r[f.day]) }] : [])).slice(0, 4);
        for (const key of named ?? [`${start}${r.id}`]) items.push({ key, title, kind: (t.one.charAt(0).toUpperCase() + t.one.slice(1)).slice(0, 24), ...(how ? { state: { label: how.label, tone: how.done ? "ok" : "progress" } } : {}), ...(facts.length ? { facts } : {}), ...(limited ? { limited: true } : {}) });
        if (items.length >= most) break;
      }
    }
    // Whether that is the workspace's own word: only then is a key that is left out a record that is gone. Nor is it gone for someone who
    // may not see these records: nothing is said of it, but that.
    const closed = read !== null && (await read.can()) === "none";
    return { items, live: !closed && read?.live() === true, ...(closed ? { closed: true } : {}) };
  };
  return out;
}
