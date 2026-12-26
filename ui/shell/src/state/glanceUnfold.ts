// A widget's row in the menu bar, unfolded: what is under it (a few rows with their buttons, the widget's own buttons, its one-line
// box) as it may leave the main shell. Only the one unfolded widget is published, while its window is up, and never while Mini is
// locked or Presenting (glanceModel.ts `buildGlance`). The person opened it, so it follows the sidebar's level, with one rule of the
// menu bar's own: a name marked private is never here (a private chat's title is not either), only how many there are. Buttons go by
// id and label, never with what they act on: the main shell finds them again in the data it holds (`rowOf`). Pure.
import type { WidgetAction, WidgetData, WidgetDays, WidgetItem, WidgetOpen } from "@mini/types";
import { glanceOf } from "@mini/types";

export const UNFOLD_ROWS_MAX = 4;
export const UNFOLD_ACTIONS_MAX = 3;
/** The most a box takes, as in the kit's own (widgets.tsx `AddBox`). */
export const UNFOLD_ADD_MAX = 500;
const TITLE_MAX = 120, SUB_MAX = 80, WORD_MAX = 24, ADD_LABEL_MAX = 60, ID_MAX = 200;
/** A row this long past its time is over (widgets.tsx `nowIndex`). */
const OVER_MS = 15 * 60_000;

export interface GlanceUnfoldButton { id: string; label: string; icon?: string }
export interface GlanceUnfoldRow {
  /** Names the row in a press. */
  key: string;
  title: string; sub?: string; badge?: string; tint?: string; icon?: string; at?: number; /** It counts down to this, or up from `since`. */ endsAt?: number; since?: number;
  /** `icon: "check"` is a tick box. */
  button?: GlanceUnfoldButton;
  /** A press on its title opens the thing itself. Where that is stays with the main shell (`rowTarget`). */
  opens?: true;
  days?: WidgetDays;
}
export interface GlanceUnfolded {
  appId: string; widget: string; appName: string;
  rows: GlanceUnfoldRow[];
  /** The rows are points in time, soonest first. */
  timeline?: true;
  /** How many there are beyond `rows`, and how many of all have a private name. */
  more?: number; hidden?: number;
  /** The widget's own strip of days: only counts, in a widget whose body is not marked private and that is not `secret`. Left out where the rows have their own. */
  days?: WidgetDays;
  actions: GlanceUnfoldButton[];
  add?: { id: string; label: string; placeholder?: string; /** It has a field for a day, for a time with its repeat, or for a length. */ day?: true; when?: true; minutes?: true };
}

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= ID_MAX;
/** One line without control characters, cut to fit. */
const line = (v: unknown, max: number): string => {
  const t = typeof v === "string" ? v.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim() : "";
  const all = Array.from(t);
  return all.length > max ? `${all.slice(0, max - 1).join("").trimEnd()}…` : t;
};
const known = (v: unknown): string | undefined => (typeof v === "string" && /^[a-z0-9-]{1,40}$/.test(v) ? v : undefined);
const DAYS_TEXT_MAX = 120, DAYS_MAX = 31, DAY_VALUE_MAX = 40;
/** A strip as it may leave: its own fields and nothing else. What is no strip the kit draws as nothing. */
function daysOf(v: unknown): WidgetDays | undefined {
  const d = v && typeof v === "object" ? (v as Partial<WidgetDays>) : undefined, text = line(d?.text, DAYS_TEXT_MAX);
  if (!d || !text || typeof d.from !== "string" || !(Array.isArray(d.marks) || Array.isArray(d.bars))) return undefined;
  const marks = Array.isArray(d.marks) ? d.marks.slice(0, DAYS_MAX) : undefined, bars = marks ? undefined : d.bars?.slice(0, DAYS_MAX);
  return {
    text, from: line(d.from, 10), ...(marks ? { marks } : { bars }), ...(typeof d.today === "number" ? { today: d.today } : {}),
    ...(bars && Array.isArray(d.values) ? { values: d.values.slice(0, DAYS_MAX).map((x) => line(x, DAY_VALUE_MAX)) } : {}),
  };
}
const tintOf = (v: unknown) => glanceOf({ glance: { tint: v } }).tint;

/** What the person typed, as one line; null when there is nothing, or more than the box takes. */
export function parseAddText(v: unknown): string | null {
  if (typeof v !== "string" || v.length > UNFOLD_ADD_MAX) return null;
  return v.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim() || null;
}

/** A button as it is shown: its label cut like the row's own (24 characters). None for one that is malformed or not `allowed`. */
function buttonOf(a: unknown, allowed: (id: string) => boolean): GlanceUnfoldButton | undefined {
  const { id, label, icon } = (a && typeof a === "object" ? a : {}) as Partial<WidgetAction>;
  const words = line(label, WORD_MAX);
  if (!isId(id) || !words || !allowed(id)) return undefined;
  const ic = known(icon);
  return { id, label: words, ...(ic ? { icon: ic } : {}) };
}
/** Each once: two that read and run the same could not be told apart by a press. */
const buttonsOf = (list: unknown, allowed: (id: string) => boolean): { shown: GlanceUnfoldButton; action: WidgetAction }[] =>
  (Array.isArray(list) ? (list as WidgetAction[]) : []).flatMap((action) => { const shown = buttonOf(action, allowed); return shown ? [{ shown, action }] : []; })
    .filter((b, i, all) => all.findIndex((x) => x.shown.id === b.shown.id && x.shown.label === b.shown.label) === i);

const itemsOf = (d: WidgetData): WidgetItem[] => (Array.isArray(d.items) ? d.items.filter((x) => !!x && typeof x === "object") : []);
/** A `secret` widget names nothing here, and one whose body is private has private rows. */
const namesPrivate = (d: WidgetData, privacy: string | undefined, it: WidgetItem) => privacy === "secret" || (d as { private?: unknown }).private === true || it.private === true;
const keyOf = (it: WidgetItem) => (isId(it.id) ? it.id : `=${line(it.title, TITLE_MAX)}`);

/** The rows with names that may be shown. One whose key another shares has none, so no press on it can reach the other. */
function openItems(d: WidgetData, privacy: string | undefined): { key?: string; it: WidgetItem }[] {
  const keys = new Map<string, number>();
  for (const it of itemsOf(d)) keys.set(keyOf(it), (keys.get(keyOf(it)) ?? 0) + 1);
  return itemsOf(d).filter((it) => !namesPrivate(d, privacy, it) && line(it.title, TITLE_MAX))
    .map((it) => (keys.get(keyOf(it)) === 1 ? { key: keyOf(it), it } : { it }));
}

export interface UnfoldInput {
  appId: string; widget: string; appName: string;
  /** Already through the shared redaction function for the sidebar, at the level where its buttons work. */
  data: WidgetData;
  /** The manifest's word for the widget. */
  privacy?: string;
  /** Its app declares this action. */
  allowed: (id: string) => boolean;
  /** How many rows there are in all, when the data holds only the first. */
  total?: number;
  now: number;
}

export function unfoldOf(o: UnfoldInput): GlanceUnfolded {
  const d = o.data, all = itemsOf(d), open = openItems(d, o.privacy);
  const timeline = d.kind === "timeline";
  // A timeline with no room for all starts at what is on now or next.
  const next = timeline ? open.findIndex((x) => typeof x.it.time === "number" && x.it.time >= o.now - OVER_MS) : 0;
  const from = Math.max(0, Math.min(next, open.length - UNFOLD_ROWS_MAX));
  const rows = open.slice(from, from + UNFOLD_ROWS_MAX).map(({ key, it }, i): GlanceUnfoldRow => {
    const sub = line(it.subtitle, SUB_MAX), badge = line(it.badge, WORD_MAX), tint = tintOf(it.tint), icon = known(it.icon);
    const days = daysOf(it.days);
    const button = key === undefined ? undefined : buttonOf(it.action, o.allowed);
    return {
      key: key ?? `#${i}`, title: line(it.title, TITLE_MAX), ...(sub ? { sub } : {}), ...(badge ? { badge } : {}), ...(tint ? { tint } : {}), ...(icon ? { icon } : {}),
      ...(typeof it.time === "number" && Number.isFinite(it.time) ? { at: it.time } : {}), ...(typeof it.endsAt === "number" ? { endsAt: it.endsAt } : {}), ...(typeof it.since === "number" ? { since: it.since } : {}), ...(button ? { button } : {}),
      ...(key !== undefined && it.open && isId(it.open.app) ? { opens: true as const } : {}), ...(days ? { days } : {}),
    };
  });
  const more = Math.max(all.length, o.total ?? 0) - rows.length;
  const hidden = all.filter((it) => namesPrivate(d, o.privacy, it)).length;
  const add = d.add && isId(d.add.id) && isId(d.add.field) && o.allowed(d.add.id) ? line(d.add.label, ADD_LABEL_MAX) : "";
  const own = o.privacy === "secret" || (d as { private?: unknown }).private === true || rows.some((r) => r.days) ? undefined : daysOf(d.days);
  const hint = line(d.add?.placeholder, ADD_LABEL_MAX);
  return {
    appId: o.appId, widget: o.widget, appName: line(o.appName, 40), rows,
    ...(timeline ? { timeline: true as const } : {}), ...(more > 0 ? { more } : {}), ...(hidden ? { hidden } : {}), ...(own ? { days: own } : {}),
    actions: buttonsOf(d.actions, o.allowed).slice(0, UNFOLD_ACTIONS_MAX).map((b) => b.shown),
    ...(add && d.add ? { add: { id: d.add.id, label: add, ...(hint ? { placeholder: hint } : {}), ...(isId(d.add.day) ? { day: true as const } : {}), ...(isId(d.add.when) ? { when: true as const } : {}), ...(isId(d.add.minutes) ? { minutes: true as const } : {}) } } : {}),
  };
}

/** There is something under the row that is not on it: a name, a second button, the box. Else a press opens the app, as it always did. */
export const canUnfold = (u: GlanceUnfolded): boolean => u.rows.length > 0 || u.actions.length > 1 || !!u.add;

/** The action behind a button that was pressed, found again in the data the shell holds: a row's (`row`), or the widget's own. */
export function pressedAction(o: Pick<UnfoldInput, "data" | "privacy" | "allowed">, press: { id: string; label: string; row?: string }): WidgetAction | undefined {
  const list = press.row === undefined ? o.data.actions : openItems(o.data, o.privacy).filter((x) => x.key === press.row).map((x) => x.it.action);
  return buttonsOf(list, o.allowed).find((b) => b.shown.id === press.id && b.shown.label === press.label)?.action;
}

/** Where a row's title leads, found again in the data the shell holds. */
export function rowTarget(o: Pick<UnfoldInput, "data" | "privacy">, row: string): WidgetOpen | undefined {
  const open = openItems(o.data, o.privacy).find((x) => x.key === row)?.it.open;
  return open && isId(open.app) ? open : undefined;
}
