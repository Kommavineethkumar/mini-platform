// `mini.widgets`: the widgets installed apps offer (CONTRACT § 3.7), and a checker for `WidgetData`.
//
//   const all = await mini.widgets.list();            // GET /api/v1/widgets?context=current (needs actions.invoke)
//   const data = await mini.widgets.data(all[0]);      // runs the widget's action, checks the result
//
// In an app that offers widgets, test each widget action with `checkWidgetData(output)` (null = valid).
import type { WidgetData, WidgetInfo, WidgetState, WidgetUsage } from "@mini/types";
import type { CapCaller } from "./caps";
import { MiniApiError } from "./errors";

export const WIDGET_KINDS: readonly WidgetData["kind"][] = ["metric", "list", "chart", "table", "markdown", "progress", "timeline", "empty"];
export const WIDGET_TINTS = ["accent", "agent", "ok", "warn", "danger"] as const;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const optStr = (o: Record<string, unknown>, k: string) => o[k] === undefined || o[k] === null || typeof o[k] === "string";
const isNum = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const goodOpen = (v: unknown) => v === undefined || v === null || (isObj(v) && typeof v.app === "string" && !!v.app);
const goodAction = (v: unknown) => v === undefined || v === null || (isObj(v) && typeof v.id === "string" && !!v.id && typeof v.label === "string" && !!v.label
  && optStr(v, "icon") && optStr(v, "done") && (v.undo === undefined || v.undo === null || (isObj(v.undo) && typeof v.undo.id === "string" && !!v.undo.id)));
/** Most buttons a widget may have for itself (`WidgetData.actions`). */
export const WIDGET_ACTIONS_MAX = 3;
/** The latest `endsAt` (year 2100), as for an activity's times. */
const WIDGET_ENDS_AT_MAX = 4_102_444_800_000;
/** What an IANA zone looks like. Whether it exists is asked where the time is drawn. */
const WIDGET_CLOCK = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/;
/** Most entries a row's "More" menu may have (`items[].more`). */
export const WIDGET_ROW_MORE_MAX = 4;
/** Longest `hint` of such an entry, in characters. */
export const WIDGET_HINT_MAX = 24;
/** The same limits as `mini-contract/src/widgets.rs`: a value past one of them is refused by the host, so it is refused here too. */
export const WIDGET_TEXT_MAX = 300;
/** The last moment a `Date` can hold, in milliseconds either side of 1970. */
const WIDGET_TIME_MAX = 8_640_000_000_000_000;
const chars = (s: string) => Array.from(s).length;
const shortStr = (o: Record<string, unknown>, k: string) => optStr(o, k) && !(typeof o[k] === "string" && (o[k] as string).length > WIDGET_TEXT_MAX && chars(o[k] as string) > WIDGET_TEXT_MAX);
const isTime = (v: unknown) => isNum(v) && Math.abs(v as number) <= WIDGET_TIME_MAX;
/** Why a row's `avatar` is refused, or null. `seed` 1 to 64 characters, a whole `hue` from 0 to 359, a `glyph` of at most 16, an `icon` name of at most 24. */
function avatarProblem(v: unknown): string | null {
  if (!isObj(v)) return "avatar must be an object";
  if (typeof v.seed !== "string" || !v.seed || chars(v.seed) > 64) return "avatar.seed must be 1 to 64 characters";
  if (v.hue !== undefined && v.hue !== null && !(Number.isInteger(v.hue) && (v.hue as number) >= 0 && (v.hue as number) < 360)) return "avatar.hue must be a whole number from 0 to 359";
  if (v.glyph !== undefined && v.glyph !== null && !(typeof v.glyph === "string" && chars(v.glyph) <= 16)) return "avatar.glyph must be at most 16 characters";
  if (v.icon !== undefined && v.icon !== null && !(typeof v.icon === "string" && new TextEncoder().encode(v.icon).length <= 24)) return "avatar.icon must be a name of at most 24 characters";
  return null;
}
const goodHint = (v: unknown) => v === undefined || v === null || (typeof v === "string" && Array.from(v).length <= WIDGET_HINT_MAX);

/** Most marks and bars of a strip of days (`days`), and the longest sentence about it. */
export const WIDGET_DAY_MARKS_MAX = 14, WIDGET_DAY_BARS_MAX = 31, WIDGET_DAYS_TEXT_MAX = 120;
export const WIDGET_DAY_MARKS = ["done", "partly", "missed", "off", "today"] as const;
/** What is wrong with a strip of days, or null. The twin of `check_days` in `mini-contract/src/widgets.rs`; both run `contract/widget-days.cases.json`. */
export function checkWidgetDays(v: unknown, at = "days"): string | null {
  if (v === undefined || v === null) return null;
  if (!isObj(v)) return `${at} must be an object`;
  if (typeof v.text !== "string" || !v.text.trim() || Array.from(v.text).length > WIDGET_DAYS_TEXT_MAX) return `${at}.text must be a sentence of at most ${WIDGET_DAYS_TEXT_MAX} characters`;
  if (typeof v.from !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v.from)) return `${at}.from must be a day such as 2026-12-24`;
  const marks = v.marks ?? undefined, bars = v.bars ?? undefined;
  if ((marks === undefined) === (bars === undefined)) return `${at} needs marks or bars, and not both`;
  if (marks !== undefined && !(Array.isArray(marks) && marks.length >= 2 && marks.length <= WIDGET_DAY_MARKS_MAX && marks.every((m) => (WIDGET_DAY_MARKS as readonly unknown[]).includes(m)))) return `${at}.marks must be 2 to ${WIDGET_DAY_MARKS_MAX} of ${WIDGET_DAY_MARKS.join(", ")}`;
  if (bars !== undefined && !(Array.isArray(bars) && bars.length >= 2 && bars.length <= WIDGET_DAY_BARS_MAX && bars.every((n) => isNum(n) && n >= 0))) return `${at}.bars must be 2 to ${WIDGET_DAY_BARS_MAX} numbers from 0`;
  const count = ((marks ?? bars) as unknown[]).length;
  if (v.today !== undefined && v.today !== null && !(Number.isInteger(v.today) && (v.today as number) >= 0 && (v.today as number) < count)) return `${at}.today must be the place of one of its days, from 0`;
  return null;
}

const goodEnd = (v: unknown): boolean => Number.isInteger(v) && (v as number) > 0 && (v as number) <= WIDGET_ENDS_AT_MAX;
/** Why `v` is not valid `WidgetData`, or null when it is. Mirrors `validate_data` in `mini-contract/src/widgets.rs`; both run `sdk/js/contract/widget-data.cases.json`. */
export function checkWidgetData(v: unknown): string | null {
  if (!isObj(v)) return "WidgetData must be an object";
  if (!WIDGET_KINDS.includes(v.kind as WidgetData["kind"])) return `kind must be one of ${WIDGET_KINDS.join(", ")}`;
  for (const k of ["title", "subtitle", "caption", "unit"]) if (!shortStr(v, k)) return `${k} must be a string of at most ${WIDGET_TEXT_MAX} characters`;
  if (v.updatedAt !== undefined && v.updatedAt !== null && !(isTime(v.updatedAt) && (v.updatedAt as number) >= 0)) return "updatedAt must be a time in milliseconds";
  if (v.endsAt !== undefined && v.endsAt !== null && !goodEnd(v.endsAt)) return "endsAt must be a time in milliseconds";
  const items = v.items;
  if (items !== undefined && items !== null) {
    if (!Array.isArray(items) || items.length > 100) return "items must be a list of at most 100";
    for (const [i, it] of items.entries()) {
      if (!isObj(it)) return `items[${i}] must be an object`;
      if (typeof it.title !== "string" || !it.title) return `items[${i}].title is required`;
      for (const k of ["subtitle", "icon", "badge", "id"]) if (!shortStr(it, k)) return `items[${i}].${k} must be a string of at most ${WIDGET_TEXT_MAX} characters`;
      if (it.tint !== undefined && it.tint !== null && !(WIDGET_TINTS as readonly unknown[]).includes(it.tint)) return `items[${i}].tint must be one of ${WIDGET_TINTS.join(", ")}`;
      if (it.time !== undefined && it.time !== null && !isTime(it.time)) return `items[${i}].time must be a time in milliseconds`;
      if (it.clock !== undefined && it.clock !== null && !(typeof it.clock === "string" && it.clock.length <= 64 && WIDGET_CLOCK.test(it.clock))) return `items[${i}].clock must be a time zone such as Asia/Tokyo`;
      for (const k of ["endsAt", "since"]) if (it[k] !== undefined && it[k] !== null && !goodEnd(it[k])) return `items[${i}].${k} must be a time in milliseconds`;
      if (!goodOpen(it.open)) return `items[${i}].open needs app`;
      if (!goodAction(it.action)) return `items[${i}].action needs id and label`;
      const face = it.avatar === undefined || it.avatar === null ? null : avatarProblem(it.avatar);
      if (face) return `items[${i}].${face}`;
      const days = checkWidgetDays(it.days, `items[${i}].days`);
      if (days) return days;
      if (it.more !== undefined && it.more !== null) {
        if (!Array.isArray(it.more) || it.more.length > WIDGET_ROW_MORE_MAX) return `items[${i}].more must be a list of at most ${WIDGET_ROW_MORE_MAX}`;
        for (const [j, a] of it.more.entries()) {
          if (!isObj(a) || !goodAction(a)) return `items[${i}].more[${j}] needs id and label`;
          if (!goodHint(a.hint)) return `items[${i}].more[${j}].hint must be at most ${WIDGET_HINT_MAX} characters`;
        }
      }
    }
  }
  switch (v.kind) {
    case "metric": if (!(typeof v.value === "string" || isNum(v.value))) return "a metric needs a value"; break;
    case "list": case "timeline": if (!Array.isArray(items)) return `a ${v.kind} needs items`; break;
    case "chart": {
      if (!Array.isArray(v.series)) return "a chart needs series";
      for (const [i, s] of v.series.entries()) {
        if (!isObj(s) || typeof s.name !== "string" || !Array.isArray(s.points)) return `series[${i}] needs a name and points`;
        if (!s.points.every((p) => Array.isArray(p) && p.length === 2 && (typeof p[0] === "string" || isNum(p[0])) && isNum(p[1]))) return `series[${i}] points are [x, y]`;
      }
      if (v.chart !== undefined && v.chart !== null && !["line", "bar", "area"].includes(v.chart as string)) return "chart must be line, bar or area";
      break;
    }
    case "table":
      if (!Array.isArray(v.columns) || !v.columns.every((c) => typeof c === "string")) return "a table needs columns";
      if (!Array.isArray(v.rows) || !v.rows.every((r) => Array.isArray(r) && r.every((c) => typeof c === "string" || isNum(c)))) return "a table needs rows of strings and numbers";
      break;
    case "markdown": if (typeof v.markdown !== "string") return "a markdown widget needs markdown"; break;
    case "progress": if (!isObj(v.progress) || !isNum(v.progress.value) || !isNum(v.progress.max)) return "progress needs value and max"; break;
    case "empty":
      if (!isObj(v.empty) || typeof v.empty.text !== "string") return "an empty widget needs empty.text";
      if (!optStr(v.empty, "icon")) return "empty.icon must be the name of an icon";
      if (!goodAction(v.empty.action)) return "empty.action needs id and label";
      break;
  }
  const days = checkWidgetDays(v.days);
  if (days) return days;
  if (v.actions !== undefined && v.actions !== null) {
    if (!Array.isArray(v.actions) || v.actions.length > WIDGET_ACTIONS_MAX) return `actions must be a list of at most ${WIDGET_ACTIONS_MAX}`;
    for (const [i, a] of v.actions.entries()) if (!isObj(a) || !goodAction(a)) return `actions[${i}] needs id and label`;
  }
  if (v.add !== undefined && v.add !== null) {
    const a = v.add;
    if (!isObj(a) || !["id", "label", "field"].every((k) => typeof a[k] === "string" && !!a[k]) || !optStr(a, "placeholder") || !optStr(a, "done") || !(a.input === undefined || a.input === null || isObj(a.input))) return "add needs id, label and field";
    const reads = ["day", "when", "minutes"].filter((k) => a[k] !== undefined && a[k] !== null);
    for (const k of reads) if (typeof a[k] !== "string" || !a[k] || a[k] === a.field) return `add.${k} must name another field than add.field`;
    if (reads.length > 1) return "add takes one of day, when and minutes";
  }
  if (v.footer !== undefined && v.footer !== null) {
    if (!isObj(v.footer) || typeof v.footer.text !== "string") return "footer needs text";
    if (!goodOpen(v.footer.open)) return "footer.open needs app";
  }
  if (v.chosen !== undefined && v.chosen !== null && !(isObj(v.chosen) && optStr(v.chosen, "text") && optStr(v.chosen, "gone") && optStr(v.chosen, "ask"))) return "chosen needs text, gone or ask";
  return null;
}

export const isWidgetData = (v: unknown): v is WidgetData => checkWidgetData(v) === null;

export interface MiniWidgets {
  /** Every installed app's widgets in the current context. Needs `actions.invoke` (or the shell). */
  list(): Promise<WidgetInfo[]>;
  /** Run a widget's action and return its checked `WidgetData` (throws `invalid_input` when it is not valid). */
  data(widget: Pick<WidgetInfo, "action">, input?: unknown): Promise<WidgetData>;
  /**
   * Push new `WidgetData` for one of THIS app's widgets (AK19). The host checks it like a pulled result (at most 50 KB), accepts it at
   * most once per 5 s per widget, and drops it while the widget is not on screen. Answers `{accepted, reason?}` where `reason` is
   * `hidden` or `rate_limited`. In a worker use `ctx.widgets.update(widget, data)`.
   */
  update(widget: string, data: WidgetData, input?: Record<string, unknown>): Promise<{ accepted: boolean; reason?: "hidden" | "rate_limited" }>;
  /** The state of one widget instance through the host's widget runtime (budgets, stale, paused). Needs `actions.invoke` (or the shell). */
  read(app: string, widget: string, opts?: { input?: Record<string, unknown>; force?: boolean }): Promise<WidgetState>;
  /** Say which widgets this holder shows now (an empty list: none). Only widgets on screen refresh. */
  watch(holder: string, keys: { app: string; widget: string; input?: Record<string, unknown> }[]): Promise<void>;
  /** The shell and the CLI only: resume a paused widget. */
  resume(app: string, widget: string, input?: Record<string, unknown>): Promise<WidgetState>;
  /** The shell and the CLI only: what each widget costs. */
  usage(): Promise<WidgetUsage>;
  /**
   * Suggest one of THIS app's widgets to the person (AK10, CONTRACT § 3.7 "Suggestions"). The shell decides whether to show it: on the
   * Suggested shelf of the Widget Gallery and the Dashboard, never as a pop-up, and never while locked or Presenting. `reason` is what the
   * person reads (at most 80 characters, no data of theirs); `level` is `glance` and is the only level accepted. Limits: 3 a day and 1 an
   * hour per app, one visible at a time, 6 a day across all apps, and a suggestion dismissed twice is dropped. Nothing is added without
   * a click. Answers `{accepted, reason?}`; a dropped suggestion says why in words.
   */
  suggest(s: { widget: string; reason: string; until?: number; level?: "glance" }): Promise<{ accepted: boolean; reason?: string }>;
}

export type SuggestSend = (type: string, payload: Record<string, unknown>, timeoutMs?: number) => Promise<Record<string, unknown>>;

export function makeWidgets(c: CapCaller, call: (action: string, input: unknown) => Promise<unknown>, send?: SuggestSend): MiniWidgets {
  return {
    async suggest(s) {
      if (!send) throw new MiniApiError("unsupported_role", "Widget suggestions need the Mini shell.");
      const r = await send("widgets.suggest", { widget: s.widget, reason: s.reason, ...(s.until !== undefined ? { until: s.until } : {}), level: s.level ?? "glance" }, 5000);
      return { accepted: r.accepted === true, ...(typeof r.reason === "string" ? { reason: r.reason } : {}) };
    },
    async list() {
      const r = await c.request<{ widgets?: WidgetInfo[] }>("GET", "/api/v1/widgets?context=current");
      return Array.isArray(r?.widgets) ? r.widgets : [];
    },
    update: (widget, data, input) => c.request("POST", "/api/v1/widgets/update", { widget, data, ...(input ? { input } : {}) }),
    read: (app, widget, opts) => c.request("POST", "/api/v1/widgets/read", { app, widget, ...(opts?.input ? { input: opts.input } : {}), ...(opts?.force ? { force: true } : {}) }),
    async watch(holder, keys) { await c.request("POST", "/api/v1/widgets/watch", { holder, keys }); },
    resume: (app, widget, input) => c.request("POST", "/api/v1/widgets/resume", { app, widget, ...(input ? { input } : {}) }),
    usage: () => c.request("GET", "/api/v1/widgets/usage"),
    async data(widget, input) {
      const out = await call(widget.action, input ?? {});
      const problem = checkWidgetData(out);
      if (problem) throw new MiniApiError("invalid_input", `${widget.action} did not return valid widget data: ${problem}`);
      return out as WidgetData;
    },
  };
}
