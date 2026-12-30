// How a generated html app becomes part of Mini (docs/design/builder-app-surfaces.md). An app is one page; each convention
// here switches on only when the page's script uses it, and an app that uses none ships exactly as before (no worker):
//
//   widget     the app writes a small summary to localStorage "app:widget"; the package gains a worker action with side
//              effect `none` that reads it and answers WidgetData, and a `widgets` entry.
//   inbox      the app calls `mini.inbox(fn)`; the package gains a `local` action ("Add to <app>") that the Agent, search
//              and shortcuts can call with `{ text }`. Each line waits in the app's own storage until the app is open.
//   reminders  the app keeps `[{ at, text }]` in localStorage "app:reminders"; the package gains a `background` block
//              whose worker action notifies for the due ones, also while the app is closed.
//   tools      the page holds `<script type="text/mini-tool">` blocks (tools.ts); the package gains one action for each, for
//              the Agent and other apps.
//   jobs       the page holds `<script type="text/mini-job">` blocks (jobs.ts); the package gains one action and two
//              `background` triggers for each.
//   tables     the app declares its records and uses `mini.table(name)` (records.ts); the package gains, per table, actions
//              that list, add, change and remove them, for the Agent and other apps.
//   setup      the page holds a `<script type="application/json" data-mini-setup>` block (agentSetup.ts); the package gains one
//              read-only action with it, for the Agent.
//
// The worker is one plain script with no imports (developer/kinds.md "A small service can be one plain script"), written
// here as functions and serialised with `toString()`, like the page runtime: none of the serialised functions
// (`bootSurfaces`, `appWorkerTable`, `reminderTools`, `widgetDataOf`) may reference anything outside its own body.
// Everything an app stores is treated as untrusted: it is checked, cut to size and stripped of control characters before
// it reaches a widget, a notification or the app's own callback.
// Pure: no DOM at module level, no Preact.
import type { AppDraft, Draft } from "../types";
import { daysSource } from "./days";
import { agentSetupAction, agentSetupNote, agentSetupOf, agentSetupWorkerSource } from "./agentSetup";
import { jobManifest, jobNotes, jobWorkerSource, pagelessScripts } from "./jobs";
import { toolManifestActions, toolNotes, toolWorkerSource } from "./tools";
import { OPEN_USE } from "./links";
import { opensLink } from "./press";
import { hasLong, longBootSource } from "./longText";
import { openRecordBootSource, recordWords } from "./openRecord";
import { SHOW_RECORD } from "./sharedRecordLinks";
import { isEnglish, pageLanguage, wordsFor } from "./language";
import { LAUNCH_LIMITS, type LaunchWorkerConfig, launcherActionId, launcherManifest, launcherNote, recordScreens } from "./launch";
import { quickActs, quickPlans } from "./quickActs";
import { tongueOf } from "./quickTongue";
import { quickWords } from "./quickWords";
import { SEND_USE } from "./sends";
import { pagelessSource } from "./sources";
import { SHOW_USE } from "./shows";
import { WATCH_USE } from "./watch";
import { pagelessSites } from "./siteCalls";
import { pagelessWeb, WEB_USE } from "./webData";
import { recordsNotes, usesRecords } from "./sharedRecords";
import { sharedDataManifest, sharedDataNotes, sharedDataWorkerSource, usesSharedDataRead } from "./sharedData";
import {
  type kvRecordStore, numberKeeper, recordActions, recordBootSource, recordManifestActions, recordNotes, recordStoreSource, type recordTools, recordToolsSource, recordWorkerConfig, sharedManifestActions,
  type RecordWorkerConfig, TABLE_USE, type TableSpec, tablesOf,
} from "./records";
import { rowTaker } from "./bring";
import { ASKED_LIMITS, recordSums, recordUndo } from "./asked";
import { teamKeyFor } from "./team";
import { linkAnswers, linkManifestActions, linkWorkerConfig } from "./madeLinks";
import { liveAnswers, liveManifest, liveWorkerConfig } from "./liveWidget";
import { workWords } from "./workWords";

/** The kv prefix the storage shim keeps localStorage under (runtime.ts `KV_PREFIX`; a test pins that they agree). */
export const LS_PREFIX = "ls:";
/** localStorage key of the widget summary. */
export const WIDGET_KEY = "app:widget";
/** localStorage key of the reminder list. */
export const REMINDERS_KEY = "app:reminders";
/** kv prefix of lines waiting for the app. Outside `ls:`, so the app's localStorage never sees or overwrites them. */
export const INBOX_PREFIX = "mb:inbox:";
/** kv prefix of the marks that say a reminder was already shown. */
export const REMINDED_PREFIX = "mb:reminded:";

export const SURFACE_LIMITS = {
  /** Lines that may wait for the app; one more is refused until the app has taken them in. */
  inboxMax: 50,
  /** Characters of one line. */
  inboxText: 500,
  /** Reminders read from the list; the rest are ignored. */
  remindersMax: 100,
  /** Characters of one reminder's text. */
  reminderText: 200,
  /** Notifications one background run may send; the rest wait for the next run. */
  remindersPerRun: 5,
  /** A reminder due longer ago than this is marked done without a notification. */
  reminderStaleMs: 24 * 60 * 60 * 1000,
  /** How far ahead the open app leaves out the reminders Mini gives itself (ms), and how many looks it waits for the shared records. */
  reminderAheadMs: 7 * 24 * 60 * 60 * 1000,
  reminderWaitTurns: 3,
  /** Seconds between background runs (the contract's floor is 60). Each run is a row in Activity, so this stays modest. */
  remindersEverySec: 300,
  /** How often the open app looks for due reminders and waiting lines (ms). */
  pollMs: 20_000,
  widgetValue: 40,
  widgetLabel: 60,
  widgetCaption: 120,
  widgetItems: 8,
  widgetItemText: 80,
  /** Points of a chart; the newest are kept. */
  widgetPoints: 31,
} as const;

/** Which conventions an app uses. */
export interface AppSurfaces {
  widget: boolean;
  inbox: boolean;
  reminders: boolean;
  /** The tables the app keeps records in (records.ts). Absent when it has none. */
  tables?: TableSpec[];
  /** The app opens websites with `mini.open` (links.ts), itself or by a press given by hand (press.ts). Absent when it does not. It adds nothing to the package's manifest. */
  links?: true;
  /** The app hands things to other apps with `mini.send` (sends.ts). Absent when it does not. Nothing in the manifest either. */
  sends?: true;
  /** The app opens a note, a task, an event or a file in its own app with `mini.show` (shows.ts). Absent when it does not. Nothing in the manifest either. */
  shows?: true;
  /** The app keeps other apps' data up to date with `mini.watch` (watch.ts). Absent when it does not. The manifest names what it reads (crossApp.ts). */
  watches?: true;
  /** The app shows website data the person saved, with `mini.web` or `mini.webRead` (webData.ts). Absent when it does not. */
  web?: true;
  /** The app offers live data sets to other Mini apps (`sharedData.ts`). Absent when it offers none. */
  sharedOffer?: true;
  /** The app reads live data shared by other Mini apps with `mini.shared` (`sharedData.ts`). Absent when it does not. */
  sharedRead?: true;
  /** The app uses records of a kind that other apps keep, with `mini.records` (`sharedRecords.ts`). Absent when it does not. */
  recordsRead?: true;
}

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const TYPE_RE = /(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const JS_TYPES = new Set(["", "text/javascript", "application/javascript", "module", "text/ecmascript", "application/ecmascript"]);

/** The page's runnable inline scripts and its jobs, joined (the same reading as permissions.ts: a data block uses nothing). */
export function scriptText(html: string): string {
  const bodies: string[] = [];
  for (const m of html.matchAll(SCRIPT_RE)) {
    if ((m[1] ?? "").match(/(?:^|\s)src(?:\s*=|\s|$)/i)) continue;
    const t = TYPE_RE.exec(m[1] ?? "");
    if (JS_TYPES.has((t?.[1] ?? t?.[2] ?? t?.[3] ?? "").trim().toLowerCase())) bodies.push(m[2] ?? "");
  }
  bodies.push(...pagelessScripts(html).map((j) => j.body));
  return bodies.join("\n");
}

const quoted = (key: string) => new RegExp(`["'\`]${key}["'\`]`);
/** The kit's `save("reminders", …)` writes the same key (kit.ts `APP_HELPERS`), so it counts as a write that names it. */
const saves = (name: string) => new RegExp(`(?<![\\w$.])save\\s*\\(\\s*["'\`](?:app:)?${name}["'\`]`);
const WIDGET_USE = quoted(WIDGET_KEY);
const WIDGET_SAVE = saves("widget");
const REMINDERS_USE = quoted(REMINDERS_KEY);
const REMINDERS_SAVE = saves("reminders");
/** `mini.inbox` as a call or a test, never `somemini.inbox` or `x.mini.inbox`. */
export const INBOX_USE = /(?<![\w$.])mini\s*\.\s*inbox(?![\w$])/;
/** A script that names the reminders key (platform.ts adds this to what needs `notify`). */
export const REMINDERS_KEY_USE = new RegExp(`${REMINDERS_USE.source}|${REMINDERS_SAVE.source}`);

/**
 * The conventions `html` uses, from its script and nothing else. The widget and the reminders need the reserved key as a
 * string in the script together with a localStorage write, or the kit's `save()` with its name; the inbox needs `mini.inbox`.
 */
export function surfacesOf(html: string): AppSurfaces {
  const script = scriptText(html);
  const tables = TABLE_USE.test(script) ? tablesOf(html) : [];
  const writes = /(?<![\w$])localStorage\s*\.\s*setItem\s*\(|(?<![\w$])localStorage\s*\[/.test(script);
  const offersShared = sharedDataManifest(tables, html).length > 0;
  const readsShared = usesSharedDataRead(html);
  return {
    widget: (writes && WIDGET_USE.test(script)) || WIDGET_SAVE.test(script),
    inbox: INBOX_USE.test(script),
    reminders: (writes && REMINDERS_USE.test(script)) || REMINDERS_SAVE.test(script),
    ...(tables.length > 0 ? { tables } : {}),
    ...(OPEN_USE.test(script) || opensLink(html) || hasLong(tables) ? { links: true as const } : {}),
    ...(SEND_USE.test(script) ? { sends: true as const } : {}),
    ...(SHOW_USE.test(script) ? { shows: true as const } : {}),
    ...(WATCH_USE.test(script) ? { watches: true as const } : {}),
    ...(WEB_USE.test(script) ? { web: true as const } : {}),
    ...(offersShared ? { sharedOffer: true as const } : {}),
    ...(readsShared ? { sharedRead: true as const } : {}),
    ...(usesRecords(html) ? { recordsRead: true as const } : {}),
  };
}

/** Whether the app needs a worker and manifest entries. Opening websites and handing things to other apps need neither. */
export const usesAnySurface = (s: AppSurfaces) => s.widget || s.inbox || s.reminders || !!s.tables?.length || !!s.sharedOffer;

// ---- the widget summary ---------------------------------------------------------------------------

export interface WidgetLimits {
  value: number;
  label: number;
  caption: number;
  items: number;
  itemText: number;
  points: number;
}

const WIDGET_LIMITS: WidgetLimits = {
  value: SURFACE_LIMITS.widgetValue,
  label: SURFACE_LIMITS.widgetLabel,
  caption: SURFACE_LIMITS.widgetCaption,
  items: SURFACE_LIMITS.widgetItems,
  itemText: SURFACE_LIMITS.widgetItemText,
  points: SURFACE_LIMITS.widgetPoints,
};

/**
 * What the app saved under "app:widget" as the contract's WidgetData (crates/mini-contract/src/widgets.rs `validate_data`):
 * `{ value, label?, caption?, delta?, good? }` is a `metric`, `{ progress: { value, max }, … }` a ring, `{ points: [[x, y]…],
 * chart?, unit?, … }` a chart, `{ items: [{ title, subtitle?, badge?, icon?, tint?, time? }], … }` a `list`, or an agenda (`timeline`)
 * when every item has a time. An item with `{ table, record }` opens the app at that record of its own (openRecord.ts); `records` says
 * which tables it has. Anything else (nothing saved yet, a broken value) an `empty` widget with a plain sentence. Never throws. Serialised into the worker.
 */
export function widgetDataOf(saved: unknown, name: string, limits: WidgetLimits, records?: { app: string; tables: string[] }): Record<string, unknown> {
  const clean = (v: unknown, max: number): string => {
    if (typeof v !== "string" && typeof v !== "number") return "";
    let out = "";
    for (const ch of String(v)) {
      const c = ch.codePointAt(0) ?? 0;
      out += c < 32 || c === 127 ? " " : ch;
    }
    return Array.from(out.replace(/\s+/g, " ").trim()).slice(0, max).join("");
  };
  let summary: unknown = saved;
  if (typeof summary === "string") {
    try {
      summary = JSON.parse(summary);
    } catch {
      summary = null;
    }
  }
  const empty = { kind: "empty", title: name, empty: { text: `Open ${name} to get started.` } };
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) return empty;
  const s = summary as Record<string, unknown>;
  const title = clean(s.label, limits.label) || name;
  const caption = clean(s.caption, limits.caption);
  const amount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  const rowsOf = (): { rows: Array<Record<string, unknown>>; timed: number } => {
    const rows: Array<Record<string, unknown>> = [];
    let timed = 0;
    for (const it of Array.isArray(s.items) ? s.items.slice(0, limits.items) : []) {
      const row: Record<string, unknown> = it && typeof it === "object" && !Array.isArray(it) ? (it as Record<string, unknown>) : { title: it };
      const text = clean(row.title, limits.itemText);
      if (!text) continue;
      const out: Record<string, unknown> = { title: text };
      const subtitle = clean(row.subtitle, limits.itemText);
      const badge = clean(row.badge, 16);
      if (subtitle) out.subtitle = subtitle;
      if (badge) out.badge = badge;
      if (typeof row.icon === "string" && /^[a-z][a-z-]{0,23}$/.test(row.icon)) out.icon = row.icon;
      if (row.tint === "ok" || row.tint === "warn" || row.tint === "danger" || row.tint === "accent") out.tint = row.tint;
      if (amount(row.time) && row.time > 0) {
        out.time = row.time;
        timed++;
      }
      const table = typeof row.table === "string" ? row.table.toLowerCase() : "";
      if (records?.tables.includes(table) && typeof row.record === "string" && row.record && row.record.length <= 200) out.open = { app: records.app, view: "main", params: { table, record: row.record } };
      rows.push(out);
    }
    return { rows, timed };
  };
  const ring = s.progress && typeof s.progress === "object" ? (s.progress as Record<string, unknown>) : null;
  if (ring && amount(ring.value) && amount(ring.max) && ring.max > 0) {
    // "3 of 5 done" under a ring that says 3 of 5 is no caption. What is left, by name, is the pane beside it.
    const said = new RegExp(`^${ring.value} ?(?:of|/) ?${ring.max}(?: [^ ]+)?[.]?$`, "i").test(caption);
    const left = rowsOf().rows;
    return { kind: "progress", title, progress: { value: Math.max(0, ring.value), max: ring.max, ...(caption && !said ? { label: caption } : {}) }, ...(left.length ? { items: left } : {}) };
  }
  if (Array.isArray(s.points)) {
    const points: Array<[string | number, number]> = [];
    for (const p of s.points.slice(-limits.points)) {
      if (!Array.isArray(p) || !amount(p[1])) continue;
      points.push([amount(p[0]) ? p[0] : clean(p[0], 20), p[1]]);
    }
    const unit = clean(s.unit, 12);
    if (points.length > 1) {
      // The figure above the chart. Bars are separate days or things, so without one it is what they add up to. A unit may be a level
      // or a share (kg, %), which has no sum: then Mini shows the newest.
      const total = s.chart === "bar" && !unit ? Math.round(points.reduce((n, p) => n + p[1], 0) * 100) / 100 : "";
      const own = typeof s.value === "number" ? (amount(s.value) ? s.value : "") : clean(s.value, limits.value);
      const figure = own === "" ? total : own;
      return { kind: "chart", title, ...(figure === "" ? {} : { value: figure }), chart: s.chart === "bar" || s.chart === "line" ? s.chart : "area", series: [{ name: caption, points }], ...(unit ? { unit } : {}), ...(caption ? { caption } : {}) };
    }
  }
  const listed = rowsOf();
  if (listed.rows.length > 0) return { kind: listed.timed === listed.rows.length ? "timeline" : "list", title, items: listed.rows, ...(caption ? { caption } : {}) };
  const value = typeof s.value === "number" ? (Number.isFinite(s.value) ? s.value : "") : clean(s.value, limits.value);
  if (value === "") return empty;
  const delta = amount(s.delta) && s.delta !== 0 ? { delta: { value: s.delta, ...(typeof s.good === "boolean" ? { good: s.good } : {}) } } : {};
  return { kind: "metric", title, value, ...(caption ? { caption } : {}), ...delta };
}

/**
 * How the writer of an app picks the widget's form, below the page structure (prompt.ts `pageText`): the skill `design-widget` in few
 * words. A test holds every example here and in the skill to the contract.
 */
export const WIDGET_TEXT = `Home widget: one glance answers one question. Save the shape that answers it, as JSON under "${WIDGET_KEY}":
- how far along, with an end (a budget, a goal, a checklist): {"progress":{"value":340,"max":500},"label":"Spent in May","caption":"$160 left"}, and when the rest has names, "items":[{"title":"Kim","subtitle":"Roses"}] with what is still to do; the ring says 340 of 500 itself, so no word repeats it
- up or down (weight, sales, hours): {"points":[["Mon",3],["Tue",5],["Wed",4]],"chart":"bar","value":12,"label":"Orders this week","caption":"best on Tuesday"}, value is the figure above it and answers the label: the whole week's total for things that add up, the newest for a level like a weight; "bar" for 5 to 12 separate days or things, "area" for 7 to 30 points that flow
- what is next: {"items":[{"title":"Kim, haircut","time":1767258000000,"subtitle":"45 min"}],"label":"Today"}, soonest first, time in ms
- which ones need me: {"items":[{"title":"Studio lease","subtitle":"Due Friday","badge":"$900","icon":"clock","tint":"warn"}],"label":"Unpaid"}, worst first, tint ok, warn or danger only when it means that; a row for a record of a table also has "table":"leads","record":its id, so a press opens it
- one number alone, the last choice: {"value":"$1,240","label":"Owed to you","caption":"3 invoices"}
label is the question in two to four words, never the app's name; caption is the one fact that gives the number its meaning.`;

/** `widgetDataOf` with the shipped limits: what the widget shows for a saved summary. */
export const widgetData = (saved: unknown, name: string) => widgetDataOf(saved, name, WIDGET_LIMITS);

// ---- reminders ------------------------------------------------------------------------------------

/**
 * Shared by the page and the worker, so both read a reminder list and name a reminder's "already shown" mark the same way.
 * Serialised into both.
 */
export function reminderTools() {
  /** The valid reminders of a saved list, `at` in ms: `[{ at: number | date string, text }]`. */
  const read = (saved: unknown, max: number): Array<{ at: number; text: string }> => {
    let list: unknown = saved;
    if (typeof list === "string") {
      try {
        list = JSON.parse(list);
      } catch {
        return [];
      }
    }
    if (!Array.isArray(list)) return [];
    const out: Array<{ at: number; text: string }> = [];
    for (const item of list) {
      if (out.length >= max) break;
      if (!item || typeof item !== "object") continue;
      const r = item as { at?: unknown; text?: unknown };
      const at = typeof r.at === "number" ? r.at : typeof r.at === "string" ? Date.parse(r.at) : Number.NaN;
      if (!Number.isFinite(at) || at <= 0 || typeof r.text !== "string" || !r.text.trim()) continue;
      out.push({ at: Math.floor(at), text: r.text });
    }
    return out;
  };
  /** The kv key that says this reminder was shown. Changing its time or text makes it a new reminder. */
  const key = (prefix: string, at: number, text: string): string => {
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
    return `${prefix}${at}-${h.toString(36)}`;
  };
  /** One line, no control characters, at most `max` characters. */
  const clean = (v: unknown, max: number): string => {
    if (typeof v !== "string") return "";
    let out = "";
    for (const ch of v) {
      const c = ch.codePointAt(0) ?? 0;
      out += c < 32 || c === 127 ? " " : ch;
    }
    return Array.from(out.replace(/\s+/g, " ").trim()).slice(0, max).join("");
  };
  return { read, key, clean };
}

// ---- the page side ----------------------------------------------------------------------------------

interface SurfaceBootConfig {
  inbox: boolean;
  reminders: boolean;
  inboxPrefix: string;
  inboxMax: number;
  inboxText: number;
  remindersKey: string;
  remindedPrefix: string;
  remindersMax: number;
  reminderText: number;
  staleMs: number;
  aheadMs: number;
  waitTurns: number;
  pollMs: number;
}

type CapHost = { cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown> } | null;
type LocalShim = { getItem(key: string): string | null };
type Plug = (host: CapHost, local: LocalShim, fail: (err: unknown) => void, mini: () => { reminded?(): { title: string; day: string }[] | null }) => Record<string, unknown>;

/**
 * The source the generated page runs after the runtime (`bootRuntime`) and before the app's script, or "" for an app that
 * uses no tables, no inbox and no reminders. runtime.ts `appBootSource` appends it.
 */
export function surfaceBootSource(surfaces?: Pick<AppSurfaces, "inbox" | "reminders" | "tables">, html = "", panel = ""): string {
  const records = recordBootSource(surfaces?.tables ?? [], openRecordBootSource(surfaces?.tables ?? [], html), panel, wordsFor(pageLanguage(html)), workWords(html)) + longBootSource(surfaces?.tables ?? []);
  if (!surfaces || (!surfaces.inbox && !surfaces.reminders)) return records;
  const config: SurfaceBootConfig = {
    inbox: surfaces.inbox,
    reminders: surfaces.reminders,
    inboxPrefix: INBOX_PREFIX,
    inboxMax: SURFACE_LIMITS.inboxMax,
    inboxText: SURFACE_LIMITS.inboxText,
    remindersKey: REMINDERS_KEY,
    remindedPrefix: REMINDED_PREFIX,
    remindersMax: SURFACE_LIMITS.remindersMax,
    reminderText: SURFACE_LIMITS.reminderText,
    staleMs: SURFACE_LIMITS.reminderStaleMs,
    aheadMs: SURFACE_LIMITS.reminderAheadMs,
    waitTurns: SURFACE_LIMITS.reminderWaitTurns,
    pollMs: SURFACE_LIMITS.pollMs,
  };
  return `${records}\n(${bootSurfaces.toString()})(window,${JSON.stringify(config)},(${reminderTools.toString()}));`;
}

/**
 * Adds `mini.inbox(fn)` and the open app's own reminder check, through the runtime's `__mb.plug`. Both talk to the host the
 * storage shim is bound to: Mini in an installed app, the in-frame store in the preview and the smoke run (where nothing is
 * ever waiting and a notification goes nowhere).
 */
function bootSurfaces(win: Window & { __mb?: unknown }, cfg: SurfaceBootConfig, tools: typeof reminderTools) {
  const mb = win.__mb as { plug?: (plug: Plug) => void } | undefined;
  if (!mb || typeof mb.plug !== "function") return;
  const doc = win.document;
  const { read, key, clean } = tools();
  const hidden = () => doc.visibilityState === "hidden" || doc.documentElement.hasAttribute("data-frame-hidden");

  mb.plug((host, local, fail, mini) => {
    const extra: Record<string, unknown> = {};

    if (cfg.inbox) {
      let handler: ((text: string) => unknown) | null = null;
      let busy = false;
      let polling = false;
      // Lines are removed from the waiting list before they are handed over: a line the app's code fails on is lost rather
      // than handed over again every time the app looks.
      const drain = async () => {
        if (!handler || busy || !host) return;
        busy = true;
        try {
          const res = (await host.cap("storage.kv", "getPrefix", { prefix: cfg.inboxPrefix, limit: cfg.inboxMax })) as {
            entries?: Array<{ key?: unknown; value?: unknown }>;
          } | null;
          const rows = (res?.entries ?? [])
            .filter((r): r is { key: string; value: unknown } => typeof r?.key === "string" && r.key.startsWith(cfg.inboxPrefix))
            .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
          if (rows.length === 0) return;
          await host.cap("storage.kv", "deleteMany", { keys: rows.map((r) => r.key) });
          for (const row of rows) {
            const text = clean(row.value, cfg.inboxText);
            if (!text || !handler) continue;
            try {
              await handler(text);
            } catch (err) {
              // Reported like any error of the app's own code; the lines after it are still handed over.
              fail(err);
            }
          }
        } catch {
          // Mini could not be reached: the lines stay where they are for the next look.
        } finally {
          busy = false;
        }
      };
      extra.inbox = (fn: unknown) => {
        if (typeof fn !== "function") return;
        handler = fn as (text: string) => unknown;
        void drain();
        if (polling) return;
        polling = true;
        const look = () => {
          if (!hidden()) void drain();
        };
        doc.addEventListener("visibilitychange", look);
        win.addEventListener("focus", look);
        // The shell's "visible again" message is taken by the host connection before any listener of the page; it shows as
        // this attribute going away.
        const Observer = (win as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver;
        if (typeof Observer === "function") {
          new Observer(look).observe(doc.documentElement, { attributes: true, attributeFilter: ["data-frame-hidden"] });
        }
        setInterval(look, cfg.pollMs);
      };
    }

    if (cfg.reminders) {
      const shown = new Set<string>();
      let busy = false;
      // Looks that went by while the shared records were still opening.
      let waited = 0;
      const check = async () => {
        if (busy || !host) return;
        const saved = local.getItem(cfg.remindersKey);
        if (!saved) return;
        busy = true;
        try {
          const now = Date.now();
          const list = read(saved, cfg.remindersMax);
          // Mini itself reminds whoever a shared record is for, once. The app's own reminder of the same day is marked before its
          // time, so the background run leaves it out too, and everybody else's does.
          const said = mini().reminded?.();
          if (said === null && waited++ < cfg.waitTurns) return;
          const dayOf = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
          const theirs = said?.length ? list.filter((r) => r.at > now - cfg.staleMs && r.at < now + cfg.aheadMs && said.some((x) => x.day === dayOf(r.at) && r.text.toLowerCase().includes(x.title.toLowerCase()))) : [];
          const marks = theirs.map((r) => key(cfg.remindedPrefix, r.at, r.text)).filter((mark) => !shown.has(mark));
          if (marks.length) await host.cap("storage.kv", "setMany", { entries: Object.fromEntries(marks.map((mark) => [mark, now])) });
          for (const mark of marks) shown.add(mark);
          for (const r of list) {
            if (r.at > now) continue;
            const mark = key(cfg.remindedPrefix, r.at, r.text);
            if (shown.has(mark)) continue;
            // The background run may have shown it already (or will look next): the mark in storage is what both read.
            const res = (await host.cap("storage.kv", "getPrefix", { prefix: mark, limit: 1 })) as { entries?: Array<{ key?: unknown }> } | null;
            const marked = (res?.entries ?? []).some((e) => e?.key === mark);
            if (!marked) await host.cap("storage.kv", "setMany", { entries: { [mark]: now } });
            shown.add(mark);
            if (marked) continue;
            const text = clean(r.text, cfg.reminderText);
            if (text && now - r.at <= cfg.staleMs) await host.cap("notify", "toast", { text, deliver: true });
          }
        } catch {
          // Tried again on the next look.
        } finally {
          busy = false;
        }
      };
      setTimeout(() => void check(), 1500);
      setInterval(() => void check(), cfg.pollMs);
    }

    return extra;
  });
}

// ---- the manifest ------------------------------------------------------------------------------------

/** The ids of the actions a draft's worker answers. Action ids are global in Mini, so they start with the app's own id. */
export const namespaceOf = (appId: string) => appId.trim().toLowerCase().replace(/[^a-z0-9_.-]+/g, "-") || "app";
export function surfaceActionIds(appId: string) {
  const ns = namespaceOf(appId);
  return { widget: `${ns}.widget.v1`, add: `${ns}.add.v1`, reminders: `${ns}.reminders.v1` };
}

export interface SurfaceManifest {
  actions: Record<string, unknown>[];
  widgets?: Record<string, unknown>[];
  background?: Record<string, unknown>;
  /** The tables' commands in Mini's launcher, and the action its search asks (launch.ts). */
  launcher?: Record<string, unknown>;
  /** Live data sets offered by this app to other Mini apps (`sharedData.ts`). */
  sharedData?: Record<string, unknown>[];
  /** Opens one record of this app for another made app that keeps a link to it (sharedRecordLinks.ts). */
  intents?: Record<string, unknown>[];
}

/**
 * What the conventions add to an app's manifest, or null when it uses none. Field names follow the contract's structs:
 * `ActionDef` and `WidgetDef` (crates/mini-contract/src/lib.rs), `WidgetExt` (widgets.rs) and `BackgroundBlock` (background.rs).
 * `caps` are the app's derived capabilities: a narrowed list may only name what the manifest declares.
 */
export function surfaceManifest(d: Pick<Draft, "id" | "name" | "teamKey">, app: Pick<AppDraft, "html">, caps: readonly string[]): SurfaceManifest | null {
  const uses = surfacesOf(app.html);
  const name = d.name.trim() || "App";
  const jobs = jobManifest(namespaceOf(d.id), name, app.html, caps);
  const tools = toolManifestActions(namespaceOf(d.id), name, app.html);
  const setup = agentSetupOf(app.html);
  const shared = sharedDataManifest(uses.tables ?? [], app.html);
  if (!usesAnySurface(uses) && !jobs && tools.length === 0 && !setup && shared.length === 0) return null;
  const ids = surfaceActionIds(d.id);
  const out: SurfaceManifest = { actions: [...tools, ...(setup ? [agentSetupAction(namespaceOf(d.id), name)] : [])] };
  if (shared.length > 0) out.sharedData = shared;
  const only = (wanted: string[]) => wanted.filter((c) => caps.includes(c));
  if (uses.widget) {
    out.actions.push({
      id: ids.widget,
      title: `${name} widget`,
      description: `Widget data: the summary ${name} last saved.`,
      input: { type: "object", properties: {} },
      output: { type: "object" },
      sideEffect: "none",
      handler: "worker",
    });
    out.widgets = [
      {
        id: "summary",
        title: name,
        // Beside the live view, it says how the two differ.
        description: uses.tables?.length ? `What ${name} showed when it was last open` : `A glance at ${name}`,
        action: ids.widget,
        sizes: ["s", "m"],
        defaultSize: "s",
        refreshSec: 60,
        placements: ["dashboard", "sidebar"],
        preview: { kind: "metric", title: name, value: "12", caption: "Sample" },
        detail: { view: "main" },
        needs: only(["storage.kv"]),
      },
    ];
  }
  if (uses.inbox) {
    out.actions.push({
      id: ids.add,
      title: `Add to ${name}`,
      description: `Hands one line of text to ${name}. It shows up there the next time ${name} is open.`,
      input: {
        type: "object",
        properties: { text: { type: "string", minLength: 1, maxLength: SURFACE_LIMITS.inboxText, description: `What to add to ${name}` } },
        required: ["text"],
        additionalProperties: false,
      },
      output: { type: "object", properties: { ok: { type: "boolean" }, waiting: { type: "integer" } } },
      // It writes to the app's own storage: the person is not asked for their own call, an agent is (developer/actions-and-agents.md).
      sideEffect: "local",
      handler: "worker",
    });
  }
  if (uses.tables) {
    out.intents = [{ intent: SHOW_RECORD, title: `Open in ${name}`, view: "main" }];
    const team = teamKeyFor(d, uses), ns = namespaceOf(d.id);
    out.actions.push(...recordManifestActions(ns, name, uses.tables, team), ...(team ? sharedManifestActions(ns, name, uses.tables, team) : []), ...linkManifestActions(ns, name, uses.tables, team));
    const live = liveManifest(ns, name, uses.tables);
    if (live) {
      out.actions.push(live.action);
      out.widgets = [live.widget, ...(out.widgets ?? [])];
    }
  }
  const launch = launcherManifest(namespaceOf(d.id), name, uses.tables ?? [], app.html);
  if (launch) {
    out.actions.push(...launch.actions);
    out.launcher = launch.launcher;
  }
  if (uses.reminders) {
    out.actions.push({
      id: ids.reminders,
      title: `Send ${name} reminders`,
      description: `Shows a notification for each reminder of ${name} that is due.`,
      input: { type: "object", properties: {} },
      output: { type: "object", properties: { sent: { type: "integer" } } },
      sideEffect: "local",
      handler: "worker",
    });
    out.background = {
      triggers: [
        { id: "start", on: "startup", action: ids.reminders },
        { id: "reminders", on: "interval", action: ids.reminders, everySec: SURFACE_LIMITS.remindersEverySec },
      ],
      budget: { timeMs: 10_000, cpuMs: 500, memoryMb: 16 },
      capabilities: only(["storage.kv", "notify"]),
    };
  }
  // Scheduled jobs (jobs.ts) share the one background block with reminders.
  if (jobs) {
    out.actions.push(...jobs.actions);
    const had = out.background as { triggers: unknown[]; budget: { timeMs: number }; capabilities: string[] } | undefined;
    const capabilities = [...new Set([...(had?.capabilities ?? []), ...jobs.capabilities])];
    if (jobs.triggers.length > 0) out.background = { triggers: [...(had?.triggers ?? []), ...jobs.triggers], budget: jobs.budget, capabilities };
  }
  return out;
}

/**
 * Plain sentences for the person before they add the app to Mini: what each convention it uses does there, and that
 * reminders while it is closed wait for them to switch background work on (a package from outside Mini starts with it off).
 */
export function surfaceNotes(app: Pick<AppDraft, "html">): string[] {
  const uses = surfacesOf(app.html);
  // First what it does without being asked: the panels show the first few and fold the rest.
  const out: string[] = jobNotes(app.html);
  if (uses.tables?.length) out.push(`It can show its ${uses.tables[0]?.many} on your Dashboard, on Home or in the sidebar, kept up to date while it is closed.`);
  else if (uses.widget) out.push("It has a widget you can put on the Dashboard or in the sidebar.");
  out.push(...recordNotes(uses.tables ?? []), ...launcherNote(uses.tables ?? []));
  if (uses.inbox) out.push("The Agent, search and shortcuts can add to it. The Agent asks you first.");
  if (uses.reminders) out.push("Its reminders show while it is open. To get them while it is closed, turn them on: Mini offers it right after the app is added.");
  out.push(...toolNotes(app.html), ...agentSetupNote(app.html), ...sharedDataNotes(uses.tables ?? [], app.html), ...recordsNotes(app.html));
  if (uses.links) out.push("It can open websites in your browser when you press a link.");
  if (uses.sends) out.push("It can hand a task, a note or an event to another app. Mini asks you each time.");
  if (uses.shows) out.push("It can open a note, a task, an event or a file in its own app when you press it.");
  return out;
}

// ---- the worker --------------------------------------------------------------------------------------

interface WorkerConfig {
  name: string;
  ls: string;
  widget: { action: string; key: string; limits: WidgetLimits; records?: { app: string; tables: string[] } } | null;
  inbox: { action: string; prefix: string; max: number; text: number } | null;
  reminders: { action: string; key: string; prefix: string; max: number; text: number; perRun: number; staleMs: number } | null;
  tables?: RecordWorkerConfig;
}

interface WorkerCtx {
  cap(capability: string, op: string, args?: Record<string, unknown>): Promise<unknown>;
}

/** The package's `worker.js` for the conventions `app` uses, or null when it uses none. One file, no imports. `sites` are the manifest's, for a job that reads from the internet. */
export function appWorkerSource(d: Pick<Draft, "id" | "name" | "teamKey">, app: Pick<AppDraft, "html">, sites: readonly string[] = []): string | null {
  const uses = surfacesOf(app.html);
  const calls = pagelessSites(app.html, pagelessWeb(app.html, pagelessSource(app.html)));
  const jobs = jobWorkerSource(namespaceOf(d.id), d.name.trim() || "App", app.html, LS_PREFIX, sites, calls);
  const tools = toolWorkerSource(namespaceOf(d.id), d.name.trim() || "App", app.html, LS_PREFIX, sites, calls);
  const shared = sharedDataWorkerSource(uses.tables ?? [], app.html, LS_PREFIX, teamKeyFor(d, uses));
  const extra = [jobs, tools, agentSetupWorkerSource(namespaceOf(d.id), app.html), shared].filter((s): s is string => s !== null);
  if (!usesAnySurface(uses) && extra.length === 0) return null;
  const ids = surfaceActionIds(d.id);
  const config: WorkerConfig = {
    name: d.name.trim() || "App",
    ls: LS_PREFIX,
    widget: uses.widget ? { action: ids.widget, key: WIDGET_KEY, limits: WIDGET_LIMITS, ...(uses.tables ? { records: { app: d.id, tables: uses.tables.map((t) => t.name) } } : {}) } : null,
    inbox: uses.inbox ? { action: ids.add, prefix: INBOX_PREFIX, max: SURFACE_LIMITS.inboxMax, text: SURFACE_LIMITS.inboxText } : null,
    reminders: uses.reminders
      ? {
          action: ids.reminders,
          key: REMINDERS_KEY,
          prefix: REMINDED_PREFIX,
          max: SURFACE_LIMITS.remindersMax,
          text: SURFACE_LIMITS.reminderText,
          perRun: SURFACE_LIMITS.remindersPerRun,
          staleMs: SURFACE_LIMITS.reminderStaleMs,
        }
      : null,
    ...(uses.tables ? { tables: recordWorkerConfig(namespaceOf(d.id), uses.tables, d.name.trim() || "App", teamKeyFor(d, uses)) } : {}),
  };
  // The config is data inside a script: `<` is escaped only so the text reads the same wherever it is shown.
  const data = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  const base = (more: string) => `(${appWorkerTable.toString()})(${data(config)},(${reminderTools.toString()}),(${widgetDataOf.toString()})${more})`;
  let table = base("");
  if (config.tables) {
    const tongue = tongueOf(wordsFor(pageLanguage(app.html)));
    const launch: LaunchWorkerConfig = { action: launcherActionId(namespaceOf(d.id)), shares: !!teamKeyFor(d, uses), records: config.tables, limits: LAUNCH_LIMITS, quick: isEnglish(pageLanguage(app.html)) || tongue ? quickPlans(config.tables.tables, tongue) : {} };
    const links = linkWorkerConfig(namespaceOf(d.id), config.tables.tables, config.tables.prefix, teamKeyFor(d, uses));
    const live = liveWorkerConfig(namespaceOf(d.id), d.id, config.name, config.tables.tables, config.tables.prefix, teamKeyFor(d, uses));
    // The actions, the launcher's screens and what Mini's own apps ask go by the same checks and read the same store.
    table = `((tools,store)=>Object.assign(${base(`,(${recordActions.toString()}),tools,store,(${rowTaker.toString()}),{sums:(${recordSums.toString()})(tools,${ASKED_LIMITS.groups}),undo:(${recordUndo.toString()})(${data(config.tables)},tools,store,${data(ASKED_LIMITS)}),numbers:(${numberKeeper.toString()})(tools,${data(config.tables.numbers)})}`)},(${recordScreens.toString()})(${data(launch)},tools,store,(${recordWords.toString()})(tools),(${quickWords.toString()})(tools),(${quickActs.toString()}))${links ? `,(${linkAnswers.toString()})(${data(links)},tools,store)` : ""}${live ? `,(${liveAnswers.toString()})(${data(live)},tools,store)` : ""}))(${recordToolsSource(config.tables.tables)},${recordStoreSource()})`;
  }
  if (extra.length === 0) return `// Made by Builder. It reads and writes only this app's own storage.\nexport default ${table};\n`;
  // The days its jobs and tools work with (days.ts).
  const days = jobs || tools ? daysSource(pagelessScripts(app.html).map((s) => s.body).join("\n"), Boolean(uses.tables), "globalThis") : "";
  return `// Made by Builder. It saves only to this app's own storage; its jobs and tools reach outside only as the manifest says.\n${days ? `${days}\n` : ""}export default Object.assign(${table},\n${extra.join(",\n")});\n`;
}

/**
 * The worker's action table (`{ "<id>": (input, ctx) => ... }`, as the host's runtime reads a worker's default export).
 * Serialised into worker.js; runs in QuickJS with no window, where `ctx.cap` is the only way out.
 */
export function appWorkerTable(
  cfg: WorkerConfig,
  tools: typeof reminderTools,
  toWidget: typeof widgetDataOf,
  recordTable?: typeof recordActions,
  checks?: ReturnType<typeof recordTools>,
  makeStore?: typeof kvRecordStore,
  takeRows?: typeof rowTaker,
  asked?: Parameters<typeof recordActions>[4],
) {
  const { read, key, clean } = tools();
  const table: Record<string, (input: unknown, ctx: WorkerCtx) => Promise<unknown>> = {};
  /** A localStorage value of the app: the shim stores each one as a string under the `ls:` prefix. */
  const saved = async (ctx: WorkerCtx, name: string): Promise<unknown> => {
    const res = (await ctx.cap("storage.kv", "get", { key: cfg.ls + name })) as { value?: unknown } | null;
    return res && res.value !== undefined ? res.value : null;
  };
  const keysOf = async (ctx: WorkerCtx, prefix: string): Promise<string[]> => {
    const res = (await ctx.cap("storage.kv", "list", { prefix })) as { keys?: unknown } | null;
    return res && Array.isArray(res.keys) ? res.keys.filter((k): k is string => typeof k === "string") : [];
  };

  const widget = cfg.widget;
  if (widget) {
    table[widget.action] = async (_input, ctx) => {
      let value: unknown = null;
      try {
        value = await saved(ctx, widget.key);
      } catch {
        // Nothing readable is the same as nothing saved: the widget says so in words.
      }
      return toWidget(value, cfg.name, widget.limits, widget.records);
    };
  }

  const inbox = cfg.inbox;
  if (inbox) {
    table[inbox.action] = async (input, ctx) => {
      const text = clean(input && typeof input === "object" ? (input as { text?: unknown }).text : null, inbox.text);
      if (!text) throw new Error("Give the text to add.");
      const waiting = (await keysOf(ctx, inbox.prefix)).length;
      if (waiting >= inbox.max) throw new Error(`${cfg.name} has ${waiting} lines waiting. Open it so it can take them in, then try again.`);
      // One key per line, in time order: adding never reads and rewrites a list, so two callers cannot lose each other's line.
      const at = String(Date.now()).padStart(15, "0");
      await ctx.cap("storage.kv", "set", { key: `${inbox.prefix}${at}-${Math.random().toString(36).slice(2, 8)}`, value: text });
      return { ok: true, waiting: waiting + 1 };
    };
  }

  const reminders = cfg.reminders;
  if (reminders) {
    table[reminders.action] = async (_input, ctx) => {
      const list = read(await saved(ctx, reminders.key), reminders.max);
      const marks = new Set(await keysOf(ctx, reminders.prefix));
      const now = Date.now();
      const current = new Set<string>();
      let sent = 0;
      for (const r of list) {
        const mark = key(reminders.prefix, r.at, r.text);
        current.add(mark);
        if (r.at > now || marks.has(mark) || sent >= reminders.perRun) continue;
        // Marked first: a notification that fails is tried once more, never shown twice.
        await ctx.cap("storage.kv", "set", { key: mark, value: now });
        marks.add(mark);
        const text = clean(r.text, reminders.text);
        if (!text || now - r.at > reminders.staleMs) continue;
        try {
          await ctx.cap("notify", "toast", { text: `${cfg.name}: ${text}`, deliver: true });
          sent += 1;
        } catch (err) {
          await ctx.cap("storage.kv", "delete", { key: mark });
          throw err;
        }
      }
      // Marks of reminders the app has since removed or changed are cleared, so the storage does not grow.
      const gone = Array.from(marks).filter((m) => !current.has(m)).slice(0, 500);
      if (gone.length > 0) await ctx.cap("storage.kv", "deleteMany", { keys: gone });
      return { sent };
    };
  }

  if (cfg.tables && recordTable && checks && makeStore && takeRows && asked) Object.assign(table, recordTable(cfg.tables, checks, makeStore, takeRows, asked));

  return table;
}
