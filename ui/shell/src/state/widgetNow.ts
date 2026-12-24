// "Show one at a time" in the sidebar's widget block: which widget matters now, and when the card may change. Pure, so all of it is
// tested on its own (widgetNow.test.ts); frame/sidebar/WidgetStack.tsx draws it and state/widgets.ts keeps the switch.
//
// What matters, in this order: something running with time left, an event about to start (or just started), rows that are late, failed
// or waiting for the person, and otherwise the person's own order. It reads only what the widget already shows this person: the caller
// passes no data for a widget that is hidden or redacted (locked, presenting), so the choice says nothing the card does not.
import { countsDownTo, leftText } from "@mini/kit";
import type { WidgetData } from "@mini/types";

/** The core setting: the sidebar's widgets as one card that changes, instead of a list of cards. */
export const SIDEBAR_STACK_KEY = "sidebar.widgetsOneAtATime";
/** An event this close, before or after it starts, is the thing in front. */
export const SOON_MS = 15 * 60_000;
/** Longer than this is a day or a deadline, not something running. */
const RUNNING_MAX_MIN = 240;
/** The card changes by itself at most this often. */
export const STACK_CHANGE_MS = 60_000;
/** A card the person flipped to stays this long before the block chooses again. */
export const STACK_HOLD_MS = 10 * 60_000;

export interface StackWidget { id: string; /** What the person may see of it in full, or nothing. */ data?: WidgetData | null }
/** The widget in front, and why in a few words. No `why`: nothing matters more than the person's order. */
export interface Matters { id: string; why?: string }

const min = (n: number): string => { const h = Math.floor(n / 60), m = n % 60; return h ? `${h} h${m ? ` ${m} min` : ""}` : `${m} min`; };

/** "12 min left", "1 h 5 min left": minutes, or null for words that say no time or say it is paused. "5 min left to read" is not running. */
export function minutesLeft(text: string | undefined): number | null {
  if (!text || /\bpaused\b/i.test(text)) return null;
  const m = /(?:(\d+)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?\s+left\b(?!\s+to\b)/i.exec(text);
  return m && (m[1] || m[2]) ? Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0) : null;
}

/** Words for the time until something begins ("8 min to go", "Next in 8 min"), rather than until it ends. */
const TO_COME = /\bto go\b|\bin \d/i;
/**
 * The end a widget gave (`WidgetData.endsAt`), and whether that is when something begins or when what is on ends. Its figure and its own
 * line say which; its glance only when they do not. Null when it gave none, or shows no time left: its words are read then.
 */
function given(d: WidgetData): { at: number; toCome: boolean } | null {
  const at = countsDownTo(d);
  if (at === null) return null;
  const line = `${d.unit ?? ""} ${d.subtitle ?? ""} ${d.progress?.label ?? ""}`;
  return { at, toCome: TO_COME.test(line) || (!/\bleft\b/i.test(line) && TO_COME.test(d.glance?.text ?? "")) };
}

/** Minutes still to go on what this widget runs, less the minutes since it was read. Null when nothing runs. */
function running(d: WidgetData, now: number): number | null {
  if (d.progress && d.kind === "progress" && d.progress.value >= d.progress.max) return null;
  if ([d.subtitle, d.progress?.label, d.glance?.text].some((t) => t && /\bpaused\b/i.test(t))) return null;
  const figure = typeof d.value === "number" ? `${d.value} ${d.unit ?? d.subtitle ?? ""}` : undefined;
  for (const t of [d.progress?.label, figure, d.subtitle, d.glance?.text]) {
    const said = minutesLeft(t);
    if (said === null) continue;
    const left = said - (typeof d.updatedAt === "number" ? Math.max(0, Math.floor((now - d.updatedAt) / 60_000)) : 0);
    return left > 0 && left <= RUNNING_MAX_MIN ? left : null;
  }
  return null;
}

/** Whether something with that long to go is running, and not a day or a deadline. */
const runs = (ms: number): boolean => ms > 0 && ms <= RUNNING_MAX_MIN * 60_000;

/** Milliseconds to the event in front (negative once it began), when that is within `SOON_MS`. A log, whose times are all past, has none. */
function event(d: WidgetData, now: number): number | null {
  if (d.kind !== "timeline") return null;
  const times = (d.items ?? []).flatMap((i) => (typeof i.time === "number" ? [i.time - now] : []));
  const ahead = times.filter((t) => t > 0);
  if (!ahead.length) return null;
  // The next one to start goes before one that has already begun.
  const next = Math.min(...ahead);
  if (next <= SOON_MS) return next;
  const began = times.filter((t) => t <= 0 && t >= -SOON_MS);
  return began.length ? Math.max(...began) : null;
}

const eventWords = (ms: number): string => {
  const n = Math.round(Math.abs(ms) / 60_000);
  return n < 1 ? "Starting now" : ms > 0 ? `Starts in ${n} min` : `Started ${n} min ago`;
};

/** Rows that need the person: the worst tint and the words for it. The widget's own glance says it best ("2 need you"); it never holds a name. */
function wants(d: WidgetData): { danger: boolean; why: string } | null {
  const rows = (d.items ?? []).filter((i) => i.tint === "danger" || i.tint === "warn");
  if (!rows.length) return null;
  const g = d.glance;
  const said = g?.text && (g.tint === "danger" || g.tint === "warn") ? g.text : null;
  return { danger: rows.some((i) => i.tint === "danger"), why: said ?? `${rows.length} ${rows.length === 1 ? "needs" : "need"} a look` };
}

/** Which of the person's widgets matters now. `list` is in their order; null only when it is empty. */
export function whatMattersNow(list: readonly StackWidget[], now: number): Matters | null {
  let best: { rank: number; by: number; m: Matters } | null = null;
  for (const w of list) {
    const d = w.data;
    if (!d) continue;
    const end = given(d);
    const ms = end && !end.toCome && runs(end.at - now) ? end.at - now : null;
    const left = ms !== null ? Math.ceil(ms / 60_000) : end ? null : running(d, now);
    const toCome = end?.toCome && end.at > now && end.at - now <= SOON_MS ? end.at - now : null;
    const soon = left === null ? toCome ?? event(d, now) : null;
    const rows = left === null && soon === null ? wants(d) : null;
    const here = left !== null ? { rank: 0, by: left, m: { id: w.id, why: `${ms === null ? min(left) : leftText(ms)} left` } }
      : soon !== null ? { rank: 1, by: Math.abs(soon), m: { id: w.id, why: eventWords(soon) } }
      : rows ? { rank: rows.danger ? 2 : 3, by: 0, m: { id: w.id, why: rows.why } } : null;
    // Only a strictly better one takes the place, so two that matter the same stay in the person's order.
    if (here && (!best || here.rank < best.rank || (here.rank === best.rank && here.by < best.by))) best = here;
  }
  return best?.m ?? (list[0] ? { id: list[0].id } : null);
}

export interface StackAt { id: string | null; /** When the card last changed by itself. */ changedAt: number; /** A card flipped to by hand stays until then. */ heldUntil: number }
export const STACK_START: StackAt = { id: null, changedAt: 0, heldUntil: 0 };

/** The card to show next. It never changes under the person (`busy`), while a flip by hand holds, or more than once a minute. */
export function nextInStack(at: StackAt, list: readonly StackWidget[], now: number, busy: boolean): StackAt {
  const best = whatMattersNow(list, now);
  if (!best) return at.id === null ? at : STACK_START;
  // The card in front was taken off the sidebar: there is nothing to keep.
  if (!list.some((w) => w.id === at.id)) return { id: best.id, changedAt: list.some((w) => w.data) ? now : 0, heldUntil: 0 };
  if (best.id === at.id || busy || now < at.heldUntil || now - at.changedAt < STACK_CHANGE_MS) return at;
  return { id: best.id, changedAt: now, heldUntil: 0 };
}

/** Flipped to by hand. */
export const flipTo = (id: string, now: number): StackAt => ({ id, changedAt: now, heldUntil: now + STACK_HOLD_MS });
