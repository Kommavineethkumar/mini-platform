// "Where was I": the one thing most worth going back to, for the greeting. Pure. It reads the widgets the apps already offer (Focus,
// Reader, Notes, Editor) and never more than one line of any of them: a focus block that is on, else what was touched last.
// Of the Editor it reads the files the person opened, not the ones that changed: a file that Mini, an agent or a build wrote is
// not where the person was.
import type { OpenTarget, WidgetData } from "./types";

export const RESUME_SOURCES = [
  { k: "focus", app: "dev.mini.focus", widget: "active" }, { k: "pdf", app: "dev.mini.reader", widget: "continue" },
  { k: "note", app: "dev.mini.notes", widget: "recent" }, { k: "file", app: "dev.mini.editor", widget: "recent" },
] as const;
export type ResumeKind = (typeof RESUME_SOURCES)[number]["k"];
/** `title`: what it is. `say`: the muted words after it. `time`: when it was touched last. */
export interface Resume { k: ResumeKind; app: string; title: string; say?: string; time?: number; open: OpenTarget }

/** Left longer ago than this, it is not where the person was. */
const WEEK = 7 * 86_400_000;

function from(k: ResumeKind, app: string, d: WidgetData, now: number, skip: ReadonlySet<string>): Resume | undefined {
  if (k === "focus") {
    // A ring is a block that is on or paused; what it is about is not in the widget, and needs not be.
    return d.kind === "progress" && d.subtitle ? { k, app, title: "your focus block", say: d.subtitle.toLowerCase(), open: { app, view: "main" } } : undefined;
  }
  const i = (d.items ?? []).find((x) => x.open && x.title.trim() && typeof x.time === "number" && x.time <= now + 60_000 && now - x.time < WEEK && !(x.id && skip.has(x.id)));
  if (!i?.open) return undefined;
  const page = k === "pdf" ? /^Page \d+ of \d+/.exec(i.subtitle ?? "")?.[0].toLowerCase() : undefined;
  return { k, app, title: i.title.trim(), ...(page ? { say: page } : {}), time: i.time, open: i.open };
}

/** The one to offer, or undefined. `skip`: ids of what was only just written down in the box, which stands under it already. */
export function whereWasI(read: { k: ResumeKind; app: string; data: WidgetData | null }[], now: number, skip: ReadonlySet<string> = new Set()): Resume | undefined {
  const all = read.flatMap((r) => { const one = r.data && from(r.k, r.app, r.data, now, skip); return one ? [one] : []; });
  return all.find((r) => r.k === "focus") ?? all.sort((a, b) => (b.time ?? 0) - (a.time ?? 0))[0];
}
