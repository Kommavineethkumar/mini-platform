// A small live view of an app that keeps records, for Mini's Dashboard, Home and sidebar, without a line in the app's code
// (docs/design/made-app-widgets.md). One widget, `live`, says what is open, what comes next, what is new, or how many stand where, in the
// words of the app's own tables, and the person picks which. It reads the person's own records, or the workspace's while those are
// shared, always as the person, so nobody sees here what the app would not show them. A press opens the app, a row opens its record.
//
// `liveAnswers` is serialised into the worker with `toString()`: it may reference nothing outside its own body.
// Pure: no DOM, no Preact.
import { dueFieldsOf } from "@mini/sdk/recordDue";
import { doneIn, saysDropped, statusFieldOf } from "@mini/types/recordLinks";
import { type DateFields, dateFieldsOf } from "./madeLinks";
import type { kvRecordStore, recordTools, TableField, TableSpec } from "./records";

export const LIVE_WIDGET = "live";
/** At most this many rows are sent: the largest card shows fewer, and says how many more there are. */
const ROWS = 12;
/** What a choice of a widget may be called (crates/mini-contract/src/widget_options.rs), less room for the sheet's own mark. */
const LABEL = 78;
const CHOICES = 40;
/** The choice that lets the widget say what matters by itself, where it starts. */
const NOW = "now";

export type LiveKind = "open" | "next" | "by" | "new";
/** One thing the widget can show. `id` is what is kept when the person picks it, so it follows the table's own name. */
export interface LiveView { id: string; kind: LiveKind; table: string; label: string }

/** Fields that say how to reach or pay a person, or what only they should tell: never on a card that stands open all day. */
const PERSONAL = /(?:^|[^a-z])(?:e-?mail|phone|mobile|tel|whatsapp|address|birth(?:day|date)?|dob|salary|wage|pay|iban|bank|account|card|passport|ssn|tax|password|passcode|pin|secret|token|health|medical|diagnosis|allerg(?:y|ies)|private)(?![a-z])/i;
/** A date that something has to be done by: past it, the record is late. Any other date just went by. */
const DEADLINE = /\b(?:due|deadline|by|until|expires?|expiry|renew(?:s|al)?|return(?:s)?|end(?:s)?|follow up)\b/i;
const wordsOf = (name: string): string => name.replace(/[_-]/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const personal = (f: TableField): boolean => PERSONAL.test(wordsOf(f.name)) || PERSONAL.test(f.label ?? "");

/** What the worker has to know of one table. */
interface LiveTable {
  spec: TableSpec;
  /** What says how far a record is, and the values that mean it is finished. */
  status?: { name: string; yes: boolean; done: string[] };
  dates: (DateFields & { late: boolean })[];
  /** The choice the records are counted by. */
  by?: { name: string; options: string[] };
  /** A few words of the record beside its name. */
  fact?: string;
}
export interface LiveWorkerConfig {
  action: string;
  app: string;
  name: string;
  prefix: string;
  team?: string;
  tables: LiveTable[];
  views: LiveView[];
  /** The table "what matters now" is about. */
  first: string;
  rows: number;
}

function liveTable(t: TableSpec): LiveTable {
  const own = t.fields.filter((f) => !f.works), s = statusFieldOf(own);
  const by = own.find((f) => f.type === "choice" && f.name === s?.name) ?? own.find((f) => f.type === "choice" && !personal(f) && (f.options?.length ?? 0) >= 2 && (f.options?.length ?? 0) <= 12);
  // The app's own words can be in any language, and an option may have got another one since.
  const due = new Set(dueFieldsOf({ fields: own.map((f) => ({ name: f.name, type: f.type, ...(f.label ? { words: f.label } : {}) })) }).flatMap((f) => (f.sure ? [f.name] : [])));
  const dates = dateFieldsOf(t).map((d) => ({ ...d, late: due.has(d.day) || DEADLINE.test(`${wordsOf(d.day)} ${d.label.toLowerCase()}`) }));
  const fact = own.find((f) => f.name !== t.title && f.name !== s?.name && (f.type === "text" || f.type === "choice") && !personal(f));
  return {
    spec: t, dates,
    ...(s ? { status: { name: s.name, yes: s.kind === "yesno", done: s.kind === "choice" ? s.options.filter((o) => doneIn(s, o) || saysDropped(o)) : [] } } : {}),
    ...(by?.options && by.options.length <= 12 ? { by: { name: by.name, options: [...by.options] } } : {}),
    ...(fact ? { fact: fact.name } : {}),
  };
}

/** Everything the widget of these tables can show, the most useful of each table first. */
export function liveViews(tables: readonly TableSpec[]): LiveView[] {
  const out: LiveView[] = [], cut = (s: string) => (s.length > LABEL ? `${s.slice(0, LABEL - 1)}…` : s);
  for (const t of tables) {
    const l = liveTable(t), add = (kind: LiveKind, label: string) => out.push({ id: `${t.name}:${kind}`, kind, table: t.name, label: cut(label) });
    if (l.status) add("open", `Open ${t.many}`);
    if (l.dates.length) add("next", `Upcoming ${t.many}`);
    if (l.by) add("by", `${capital(t.many)} by ${t.fields.find((f) => f.name === l.by?.name)?.label?.toLowerCase() ?? wordsOf(l.by.name)}`);
    add("new", `Newest ${t.many}`);
  }
  return out.slice(0, CHOICES);
}

/** The table a card starts with: the one with work to finish, else one with dates, else the first. */
const firstTable = (tables: readonly LiveTable[]): LiveTable | undefined => tables.find((t) => t.status) ?? tables.find((t) => t.dates.length > 0) ?? tables[0];

export function liveWorkerConfig(ns: string, app: string, name: string, tables: readonly TableSpec[], prefix: string, team?: string): LiveWorkerConfig | null {
  if (!tables.length) return null;
  const all = tables.map(liveTable);
  return { action: `${ns}.live.v1`, app, name, prefix, ...(team ? { team } : {}), tables: all, views: liveViews(tables), first: firstTable(all)?.spec.name ?? "", rows: ROWS };
}

/** The widget and the action it reads, as the manifest declares them. */
export function liveManifest(ns: string, name: string, tables: readonly TableSpec[]): { action: Record<string, unknown>; widget: Record<string, unknown> } | null {
  const cfg = liveWorkerConfig(ns, "", name, tables, ""), first = cfg?.tables.find((t) => t.spec.name === cfg.first);
  if (!cfg || !first) return null;
  const one = capital(first.spec.one), open = first.status ? (first.by?.options.filter((o) => !first.status?.done.includes(o)) ?? []) : [];
  const title = capital(first.spec.many).slice(0, 100);
  return {
    action: {
      id: cfg.action, title: `What is in ${name} now`, description: `Widget data: what is open, next or new in ${name}, as the person may see it.`,
      input: { type: "object", properties: { show: { type: "string", maxLength: 80, description: "Which of the widget's choices to show" } } },
      output: { type: "object" }, sideEffect: "none", handler: "worker",
    },
    widget: {
      id: LIVE_WIDGET, title, description: `What is in ${name} right now. A press opens it.`,
      action: cfg.action, sizes: ["s", "m", "l"], defaultSize: "m", refreshSec: 60, placements: ["dashboard", "sidebar"], detail: { view: "main" },
      options: [{ id: "show", label: "What it shows", kind: "choice", title: true, choices: [{ value: NOW, label: "What matters now" }, ...cfg.views.map((v) => ({ value: v.id, label: v.label }))] }],
      // Made-up rows in the app's own words, so the gallery shows what it will look like and nobody's records.
      preview: { kind: "list", title, value: 3, subtitle: first.status ? "open" : first.dates.length ? "coming up" : "in all", items: [1, 2, 3].map((n) => ({ title: `${one} ${n}`.slice(0, 60), ...(first.dates.length ? { subtitle: ["Today", "Tomorrow", "Next week"][n - 1] } : {}), ...(open.length ? { badge: (open[(n - 1) % open.length] ?? "").slice(0, 24) } : {}) })) },
    },
  };
}

interface WorkerCtx { cap(capability: string, op: string, args?: Record<string, unknown>): Promise<unknown> }

/** The worker's side. Serialised. */
export function liveAnswers(cfg: LiveWorkerConfig, tools: ReturnType<typeof recordTools>, makeStore: typeof kvRecordStore): Record<string, (input: unknown, ctx: WorkerCtx) => Promise<unknown>> {
  type Row = NonNullable<ReturnType<typeof tools.read>>;
  const up = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const two = (n: number) => String(n).padStart(2, "0");
  const dayOf = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : "");
  const dayAt = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  const noon = (day: string) => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), 12);

  return {
    [cfg.action]: async (input, ctx) => {
      const asked = (input && typeof input === "object" ? (input as { show?: unknown }).show : "") || "";
      const picked = cfg.views.find((v) => v.id === asked), gone = asked !== "" && asked !== "now" && !picked;
      const t = cfg.tables.find((x) => x.spec.name === (picked?.table ?? cfg.first));
      if (!t) return { kind: "empty", title: cfg.name, empty: { text: `Open ${cfg.name} to get started.` } };
      const spec = t.spec, now = new Date(), today = dayAt(now), clock = `${two(now.getHours())}:${two(now.getMinutes())}`;
      const store = makeStore(ctx as unknown as Parameters<typeof kvRecordStore>[0], cfg.prefix, undefined, cfg.team);

      // Only what a card can say is kept of each record as it comes: a widget has little room and little time.
      const wants = [spec.title, t.status?.name, t.by?.name, t.fact, ...t.dates.flatMap((d) => [d.day, d.until])].filter((n): n is string => !!n);
      const slim = (saved: unknown): Row | null => {
        const r = tools.read(spec, saved);
        if (!r || r.demo === true) return null;
        const out: Record<string, unknown> = { id: r.id, createdAt: r.createdAt, updatedAt: r.updatedAt, addedBy: r.addedBy };
        for (const n of wants) out[n] = r[n];
        return out as unknown as Row;
      };
      const taken = (list: unknown[]) => list.filter((r): r is Row => r !== null);

      // The workspace's records while those are what the person uses; their own otherwise, and the workspace's for someone who has none.
      let shared = await store.shared(), rows: Row[], away = false, closed = false;
      // Someone may have stopped sharing since the app was last open here: then it is each person's own again, as in the app.
      if (shared && !(await shared.on())) shared = null;
      if (shared) {
        rows = taken((await shared(spec.name)).map(slim));
        // Somebody the team's records are closed to keeps their own, as in the app.
        closed = shared.closed();
        if (closed) {
          shared = null;
          rows = taken((await store.load(spec.name, slim)) as unknown[]);
        }
      } else {
        rows = taken((await store.load(spec.name, slim)) as unknown[]);
        if (!rows.length && cfg.team) {
          const asked = await store.shared(true), team = asked && (await asked.on()) ? asked : null, theirs = team ? taken((await team(spec.name)).map(slim)) : [];
          if (team?.live() && theirs.length) { shared = team; rows = theirs; }
          away = team?.away() === true;
          closed = team?.closed() === true;
        }
      }

      const finished = (r: Row) => !!t.status && (t.status.yes ? r[t.status.name] === true : t.status.done.includes(String(r[t.status.name] ?? "")));
      /** The date of a record that counts now: what runs, else what comes first, else (for one with a deadline) the last that went by. */
      const when = (r: Row): { at: string; end: string; on: boolean; late: boolean; label: string } | null => {
        let next: ReturnType<typeof when> = null, past: ReturnType<typeof when> = null;
        for (const d of t.dates) {
          const day = dayOf(r[d.day]);
          if (!day) continue;
          const end = d.until ? dayOf(r[d.until]) : "", last = end > day ? end : day;
          const from = String(r[d.day]).slice(0, 16), to = String((d.until && r[d.until]) || r[d.day]).slice(0, 16);
          const over = last < today || (d.timed && last === today && to.length > 10 && to.slice(11) < clock);
          const it = { at: d.timed ? from : day, end: end > day ? end : "", on: !over && (day < today || (d.timed && day === today && from.slice(11) <= clock)), late: over && d.late, label: d.label };
          if (over) { if (d.late && (!past || it.at > past.at)) past = it; }
          else if (!next || it.at < next.at) next = it;
        }
        return past && !finished(r) ? past : next;
      };
      const says = (day: string) => {
        const away = Math.round((noon(day).getTime() - noon(today).getTime()) / 86_400_000);
        if (away === 0) return "Today";
        if (away === 1) return "Tomorrow";
        if (away === -1) return "Yesterday";
        const d = noon(day);
        return away > 1 && away < 7 ? d.toLocaleDateString([], { weekday: "long" }) : d.toLocaleDateString([], { month: "short", day: "numeric", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
      };
      const said = (w: NonNullable<ReturnType<typeof when>>, name: boolean) => {
        const time = w.at.length > 10 ? new Date(Number(w.at.slice(0, 4)), Number(w.at.slice(5, 7)) - 1, Number(w.at.slice(8, 10)), Number(w.at.slice(11, 13)), Number(w.at.slice(14, 16))).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
        const words = w.on ? (w.end ? `Now, until ${says(w.end) === "Tomorrow" ? "tomorrow" : says(w.end)}` : "Now") : `${says(w.at.slice(0, 10))}${time ? `, ${time}` : ""}`;
        return name && !w.on ? `${w.label}: ${/^(?:Today|Tomorrow|Yesterday)/.test(words) ? words.charAt(0).toLowerCase() + words.slice(1) : words}` : words;
      };
      const row = (r: Row, sub: string, more: Record<string, unknown> = {}) => {
        const at = t.status && !t.status.yes ? tools.text(r[t.status.name] ?? "", 24, false) : "";
        return {
          id: r.id.slice(0, 200), title: tools.title(spec, r) || `${up(spec.one)} without a name`, ...(sub ? { subtitle: sub.slice(0, 160) } : {}), ...(at ? { badge: at } : {}), ...more,
          open: { app: cfg.app, view: "main", params: shared ? { sharedItem: `record:${spec.name}:${r.id}` } : { table: spec.name, record: r.id } },
        };
      };
      const fact = (r: Row) => (t.fact ? tools.text(r[t.fact] ?? "", 80, false) : "");

      let coming: { r: Row; w: NonNullable<ReturnType<typeof when>> }[] | null = null;
      const upcoming = () => {
        coming ??= rows.flatMap((r) => { const w = finished(r) ? null : when(r); return w && !w.late ? [{ r, w }] : []; }).sort((a, b) => (a.w.at < b.w.at ? -1 : a.w.at > b.w.at ? 1 : 0));
        return coming;
      };
      const kind = picked?.kind ?? (t.status ? "open" : t.dates.length && upcoming().length ? "next" : "new");
      const title = cfg.views.find((v) => v.table === spec.name && v.kind === kind)?.label ?? up(spec.many);
      const head = { title, chosen: { text: title, ...(gone ? { gone: "show" } : {}) } };
      const nothing = (text: string, icon?: string) => ({ kind: "empty", ...head, empty: { text, ...(icon ? { icon } : {}) } });
      if (closed && !rows.length) return nothing(`The team's ${spec.many} are not shared with you. Open ${cfg.name} to add your own.`, "lock");
      // The workspace could not be asked: what this device has is shown as what it is, a copy.
      const old = shared && !shared.live() ? { footer: { text: "Offline. This is how it was last time." } } : {};
      if (!rows.length) return away || "footer" in old ? nothing(`${cfg.name} cannot reach your workspace right now.`) : nothing(`No ${spec.many} yet. Open ${cfg.name} to add one.`);

      if (kind === "by" && t.by) {
        const by = t.by, many = new Map(by.options.map((o) => [o, 0]));
        for (const r of rows) { const v = tools.text(r[by.name] ?? "", 40, false); if (many.has(v)) many.set(v, (many.get(v) ?? 0) + 1); }
        return { kind: "chart", ...head, value: rows.length, chart: "bar", series: [{ name: up(spec.many), points: [...many] }], glance: { text: `${rows.length}`, icon: "chart" }, ...old };
      }
      if (kind === "next") {
        const list = upcoming();
        if (!list.length) return nothing(`No ${spec.many} coming up.`, "calendar");
        const names = t.dates.length > 1;
        return { kind: "list", ...head, value: list.length, subtitle: "coming up", items: list.slice(0, cfg.rows).map(({ r, w }) => row(r, [said(w, names), names ? "" : fact(r)].filter(Boolean).join(", "), w.on ? { tint: "accent" } : {})), glance: { text: `${list.length} coming up`, icon: "calendar" }, ...old };
      }
      if (kind === "open") {
        const list = rows.filter((r) => !finished(r)).map((r) => ({ r, w: when(r) }));
        if (!list.length) return nothing(`No open ${spec.many}.`, "check");
        // Late ones first, then by date, then the newest.
        list.sort((a, b) => Number(b.w?.late ?? false) - Number(a.w?.late ?? false) || (a.w && b.w ? (a.w.at < b.w.at ? -1 : a.w.at > b.w.at ? 1 : 0) : Number(!!b.w) - Number(!!a.w)) || b.r.createdAt - a.r.createdAt);
        const late = list.filter((x) => x.w?.late).length;
        return { kind: "list", ...head, value: list.length, subtitle: late ? `open, ${late} late` : "open", items: list.slice(0, cfg.rows).map(({ r, w }) => row(r, w ? said(w, true) : fact(r), w?.late ? { tint: "warn" } : {})), glance: { text: late ? `${late} late` : `${list.length} open`, icon: "list", ...(late ? { tint: "warn" } : {}) }, ...old };
      }
      const list = [...rows].sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
      return { kind: "list", ...head, value: list.length, subtitle: "in all", items: list.slice(0, cfg.rows).map((r) => row(r, shared && typeof r.addedBy === "string" && r.addedBy ? tools.text(r.addedBy, 60, false) : fact(r), r.createdAt > 0 ? { time: r.createdAt } : {})), glance: { text: `${list.length} in all`, icon: "list" }, ...old };
    },
  };
}
