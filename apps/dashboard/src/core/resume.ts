// "Where was I": what is worth going back to, for the greeting. Pure. It reads the widgets the apps already offer (Focus, Reader, Voice,
// Creative, Canvas, Notes, Editor, the Browser), one line of each, and Focus's own word on a block that was cut short. The first is the
// one offered; the others stand behind a small menu.
import type { OpenTarget, WidgetData } from "./types";

export const RESUME_SOURCES = [
  { k: "focus", app: "dev.mini.focus", widget: "active" }, { k: "pdf", app: "dev.mini.reader", widget: "continue" }, { k: "listen", app: "dev.mini.voice", widget: "reading" },
  { k: "session", app: "dev.mini.creative", widget: "sessions" }, { k: "board", app: "dev.mini.canvas", widget: "boards" },
  { k: "note", app: "dev.mini.notes", widget: "recent" }, { k: "file", app: "dev.mini.editor", widget: "project" }, { k: "page", app: "dev.mini.browser", widget: "recent" },
] as const;
export type ResumeKind = (typeof RESUME_SOURCES)[number]["k"] | "cut";
export const CUT_ACTION = "focus.session.cut.v1";
/** `title`: what it is. `say`: the muted words after it. `time`: when it was touched last. */
export interface Resume { k: ResumeKind; app: string; title: string; say?: string; time?: number; open: OpenTarget }

const MIN = 60_000, HOUR = 60 * MIN;
/** Left longer ago than this, it is not where the person was. */
const WEEK = 7 * 24 * HOUR;
/**
 * What was left in the middle (a text half heard, a PDF half read, a block cut short) comes before what was only looked at around the
 * same time, and a web page, of which there are always some, only when nothing else was touched for a while.
 */
const WEIGHT: Partial<Record<ResumeKind, number>> = { cut: HOUR, listen: HOUR / 2, pdf: HOUR / 2, page: -3 * HOUR };
export const PLACES_MAX = 6;

/** The words an app's own row gives for how far it is. */
const farOf = (k: ResumeKind, subtitle: string | undefined): string | undefined =>
  k === "pdf" ? /^Page \d+ of \d+/.exec(subtitle ?? "")?.[0].toLowerCase() : k === "listen" ? /^\d+% heard$/.exec(subtitle ?? "")?.[0] : undefined;

function from(k: ResumeKind, app: string, d: WidgetData, now: number, skip: ReadonlySet<string>): Resume | undefined {
  if (k === "focus") {
    // A ring is a block that is on or paused; what it is about is not in the widget, and needs not be.
    return d.kind === "progress" && d.subtitle ? { k, app, title: "your focus block", say: d.subtitle.toLowerCase(), open: { app, view: "main" } } : undefined;
  }
  // A page an agent opened is not one the person read.
  const i = (d.items ?? []).find((x) => x.open && x.title.trim() && typeof x.time === "number" && x.time <= now + MIN && now - x.time < WEEK && !(x.id && skip.has(x.id)) && !(k === "page" && x.icon === "agent"));
  if (!i?.open) return undefined;
  const say = farOf(k, i.subtitle);
  return { k, app, title: i.title.trim(), ...(say ? { say } : {}), time: i.time, open: i.open };
}

/** `focus.session.cut.v1`: the block that was cancelled today with time left, and Focus opened with its words. */
export function cutShort(out: unknown, now: number): Resume | undefined {
  const b = (out as { block?: { title?: unknown; minutesLeft?: unknown; at?: unknown } } | null | undefined)?.block, app = "dev.mini.focus";
  if (typeof b?.title !== "string" || !b.title.trim() || typeof b.minutesLeft !== "number" || !(b.minutesLeft > 0) || typeof b.at !== "number" || b.at > now + MIN) return undefined;
  const title = b.title.replace(/\s+/g, " ").trim().slice(0, 120), minutes = Math.round(b.minutesLeft);
  return { k: "cut", app, title, say: `focus cut short, ${minutes} min left`, time: b.at, open: { app, view: "main", params: { again: { title, minutes } } } };
}

type Read = { k: ResumeKind; app: string; data: WidgetData | null }[];
/** The places, the one most worth going back to first: a block that is on, then what was left last, with `WEIGHT`. `skip`: ids of what was only just written down in the box, which stands under it already. */
export function placesBack(read: Read, now: number, skip: ReadonlySet<string> = new Set(), cut?: Resume): Resume[] {
  const all = read.flatMap((r) => { const one = r.data && from(r.k, r.app, r.data, now, skip); return one ? [one] : []; });
  const on = all.some((r) => r.k === "focus"), rank = (r: Resume) => (r.k === "focus" ? Infinity : (r.time ?? 0) + (WEIGHT[r.k] ?? 0));
  return [...all, ...(cut && !on ? [cut] : [])].sort((a, b) => rank(b) - rank(a)).slice(0, PLACES_MAX);
}
export const whereWasI = (read: Read, now: number, skip?: ReadonlySet<string>, cut?: Resume): Resume | undefined => placesBack(read, now, skip, cut)[0];
