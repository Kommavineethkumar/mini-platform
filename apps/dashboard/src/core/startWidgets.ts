// What the Dashboard hands to another app's start page (`dashboard.widgets.read.v1`): the first few widgets it last drew, as
// drawable data. A headless worker cannot read an app's widget itself (the host's widget runtime answers over HTTP only; a worker
// has storage.kv, actions.invoke and activity.read), so the open Dashboard keeps this note as it draws, and the worker hands the
// note back. Pure functions only: the publisher decides when to write.
import { storableWidgetStyle, type WidgetStyle } from "@mini/types";
import { activityWidget } from "./activityWidget";
import { normalizeWidgetData } from "./data";
import type { WidgetData } from "./types";

export const START_KEY = "dashboard.start.v1";
/** Most widgets one start page shows, and so the most the note holds. */
export const START_MAX = 4;
/**
 * A note older than this is not handed out: the note is only written while the Dashboard is open, so a start page would otherwise show
 * numbers from some hours ago as if they were live. The Browser holds the same limit on its side.
 */
export const START_MAX_AGE_MS = 3 * 60 * 60 * 1000;
/** As large as a widget an app pushes may be (CONTRACT § 3.7). */
const MAX_BYTES = 50_000;

export interface StartWidget {
  id: string;
  title: string;
  /** Normalized `WidgetData`, drawn by the kit's widget renderer. */
  data: WidgetData;
  /** The widget's `privacy` (CONTRACT § 3.7); the one drawing it calls `mini.redactWidget` with it. */
  privacy?: string;
  /** How the widget looks on the Dashboard (a non-default `WidgetStyle`), so the start page draws it the same way. */
  style?: WidgetStyle;
  /** When the data was read, in milliseconds since epoch. */
  at: number;
}

export interface StartNote { v: 1; widgets: StartWidget[] }

/** The answer of `dashboard.widgets.read.v1`. `stale` (additive, optional) is true only when the person has used the Dashboard and had widgets to show, but none is fresh enough to hand over. */
export interface StartAnswer { widgets: StartWidget[]; stale?: true }

/** A widget as the Dashboard has it on screen. */
export interface DrawnWidget { id: string; title: string; data: unknown; privacy?: string; style?: unknown; at: number }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const invalid = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });

/** The most widgets asked for: 1 to `START_MAX`, `START_MAX` when it is not said. Anything else is refused. */
export function startLimit(input: unknown): number {
  if (input === undefined || input === null) return START_MAX;
  if (!isObj(input)) throw invalid(`The input must be an object like {"limit": ${START_MAX}}.`);
  const limit = input.limit;
  if (limit === undefined) return START_MAX;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > START_MAX) throw invalid(`"limit" must be a whole number from 1 to ${START_MAX}.`);
  return limit;
}

/** One widget, read defensively. Null for what cannot be drawn: a broken entry, an empty widget, an old one, one too large. */
function readOne(raw: unknown, now: number): StartWidget | null {
  if (!isObj(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id.slice(0, 200) : "";
  const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 120) : "";
  const at = raw.at;
  if (!id || !title || typeof at !== "number" || !Number.isFinite(at) || now - at > START_MAX_AGE_MS || at - now > 60_000) return null;
  if (!isObj(raw.data)) return null;
  const data = normalizeWidgetData(raw.data);
  if (data.kind === "empty" || JSON.stringify(data).length > MAX_BYTES) return null;
  const privacy = typeof raw.privacy === "string" && raw.privacy ? raw.privacy.slice(0, 40) : undefined;
  const style = storableWidgetStyle(raw.style); // read as untrusted; the default look is not stored
  return { id, title, data, ...(privacy ? { privacy } : {}), ...(style ? { style } : {}), at };
}

/** The widgets to hand out from a stored note: at most `limit`, in the stored order, each one checked on its own. */
export function readStart(raw: unknown, limit: number, now: number): StartWidget[] {
  const list = isObj(raw) && raw.v === 1 && Array.isArray(raw.widgets) ? raw.widgets : [];
  const out: StartWidget[] = [];
  for (const item of list) {
    if (out.length >= limit) break;
    const one = readOne(item, now);
    if (one) out.push(one);
  }
  return out;
}

/** The note for what is on screen, in the Dashboard's order: the first `START_MAX` that can be handed out. */
export function noteOf(drawn: DrawnWidget[], now: number): StartNote {
  return { v: 1, widgets: readStart({ v: 1, widgets: drawn }, START_MAX, now) };
}

/** The built-in Recent activity as the Dashboard has it on screen, built here from the rows `activity.read` gave (null when they could not be read). */
export function activityCard(inst: { id: string; title?: string; style?: unknown }, rows: unknown | null, now: number): DrawnWidget | null {
  if (rows === null) return null;
  const data = activityWidget(rows, 5, now);
  return { id: inst.id, title: inst.title ?? data.title ?? "Recent activity", data, privacy: "private", ...(inst.style ? { style: inst.style } : {}), at: now };
}

/** What the Dashboard's layout says now: its widgets' ids in order, and the Recent activity one with its fresh card (null: it could not be built). */
export interface StartLayout { order: string[]; activity?: { id: string; card: DrawnWidget | null } }

/**
 * The answer: the note's fresh cards, with Recent activity always the freshly built one (never the note's copy) and, when the layout is
 * known, only widgets still on it, in its order. When nothing can be handed over but the note says the person has had widgets to show,
 * `stale` says so, so the new tab page can ask them to open the Dashboard instead of showing nothing, or old numbers.
 */
export function answerStart(raw: unknown, limit: number, now: number, layout?: StartLayout): StartAnswer {
  let cards = readStart(raw, START_MAX, now);
  if (layout) {
    const byId = new Map(cards.map((c) => [c.id, c]));
    if (layout.activity) {
      byId.delete(layout.activity.id);
      for (const c of readStart({ v: 1, widgets: layout.activity.card ? [layout.activity.card] : [] }, 1, now)) byId.set(c.id, c);
    }
    cards = layout.order.flatMap((id) => byId.get(id) ?? []);
  }
  const widgets = cards.slice(0, limit);
  const hadSome = isObj(raw) && raw.v === 1 && Array.isArray(raw.widgets) && raw.widgets.length > 0;
  return !widgets.length && hadSome ? { widgets, stale: true } : { widgets };
}
