// Other apps' dates, shown beside the events and never mixed into them. Read-only: each source is asked through the action
// its own app publishes (the way Check-ins gathers them), shaped here into items that carry a day, or a day and a time.
// Pure apart from `gatherOverlays`, which only calls the client it is given.
import { MiniApiError } from "@mini/sdk";
import type { DateDone, DateMove, DateRecordDone } from "@mini/sdk/dates";
import { MINUTE, addDays, atMinute, clock, dayFromKey, dayKey, rangeLabel, spanInDay, startOfDay, type ScheduleEvent, type Span } from "./model";

export const OVERLAY_SOURCES = ["board", "focus", "capital", "notes"] as const;
export type OverlaySource = (typeof OVERLAY_SOURCES)[number];
export const OVERLAY_LABEL: Record<OverlaySource, string> = { board: "Tasks due", focus: "Focus sessions", capital: "Capital hours", notes: "To-dos from Notes" };
export const OVERLAY_ICON: Record<OverlaySource, string> = { board: "kanban", focus: "clock", capital: "chart", notes: "note" };
/** The words for the app an item comes from, as a person says them. */
export const OVERLAY_APP: Record<OverlaySource, string> = { board: "Board", focus: "Focus", capital: "Capital", notes: "Notes" };

export interface OpenTarget { app: string; view: string; params?: Record<string, string> }
/** One of the four apps read here says its params as words; an app that offers its dates may say more (appDates.ts). */
type OwnItem = OverlayItem & { open: OpenTarget };

export interface OverlayItem {
  /** Unique across sources. */
  id: string;
  /** One of the four apps read here, or "app": any app that offers its dates (appDates.ts), which says its name and icon itself. */
  source: OverlaySource | "app";
  from?: string;
  icon?: string;
  title: string;
  /** The local day, `YYYY-MM-DD`. */
  day: string;
  /** The last day, included, of one that has no time and runs over several. */
  until?: string;
  /** A to-do whose note only the person changes, in Notes: it is not ticked from here. */
  locked?: true;
  /** Both set when the item has a time; neither for one that has only a date. */
  start?: number;
  end?: number;
  /** It has a time and no end of its own: `end` is only how much room it takes on the grid, and is never said. */
  noEnd?: true;
  /**
   * A Team board task whose due date also says a time of day: that minute of `day`. Left out for a date alone (and for a
   * time of midnight, which is how many tools write a bare date). The item still has only a date: it is not timed.
   */
  dueMinute?: number;
  detail?: string;
  open: { app: string; view: string; params?: Record<string, unknown> };
  /** The project of the Board a task is on, as the Board says it (model.ts `EventAbout`). */
  project?: string;
  /** How it is ticked off without opening its app (appDates.ts). */
  done?: DateDone | DateRecordDone;
  /** How it is put on another day without opening its app (appDates.ts). Left out: it stands where its app put it. */
  move?: DateMove;
  /** Stands here for everyone with this schedule, not because this person picked its app (appDates.ts). */
  team?: true;
}
export type Timed = OverlayItem & Span;

/** The app an item comes from, as a person says it, and the icon it is drawn with. */
export const overlayApp = (i: Pick<OverlayItem, "source" | "from">): string => (i.source === "app" ? i.from ?? "another app" : OVERLAY_APP[i.source]);
export const overlayIcon = (i: Pick<OverlayItem, "source" | "icon">): string => (i.source === "app" ? i.icon ?? "cal" : OVERLAY_ICON[i.source]);

export const isTimed = (i: OverlayItem): i is Timed => i.start !== undefined && i.end !== undefined;
/** "4 – 4:30 PM", or "4 PM" for one with no end of its own. */
export const itemTime = (i: Timed, hour12: boolean): string => (i.noEnd ? clock(i.start, hour12) : rangeLabel(i.start, i.end, hour12));

// ------------------------------------------------------------------ which sources are shown

export type Shown = Record<OverlaySource, boolean>;
export const DEFAULT_SHOWN: Shown = { board: true, focus: true, capital: true, notes: true };
/** The `storage.kv` key the choice is remembered under. */
export const SHOWN_KEY = "schedule:show";

/** What was remembered, with anything missing or not a yes/no taken as the default. */
export function parseShown(v: unknown): Shown {
  const o = typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
  return Object.fromEntries(OVERLAY_SOURCES.map((s) => [s, typeof o[s] === "boolean" ? o[s] : DEFAULT_SHOWN[s]])) as Shown;
}

// ------------------------------------------------------------------ shaping what each app answers

const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const num = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) ? x : undefined);
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, 120);

const TARGET: Record<OverlaySource, OpenTarget> = {
  board: { app: "dev.mini.teamboard", view: "main" },
  focus: { app: "dev.mini.focus", view: "main" },
  capital: { app: "dev.mini.capital", view: "main" },
  notes: { app: "dev.mini.notes", view: "main" },
};

/** The most a focus session is drawn as lasting. */
const MAX_SESSION_MINUTES = 12 * 60;

/**
 * The minute of its own day at which a due date that also says a time falls: `2024-02-05T15:30` (or with a space, seconds,
 * or a zone). A zone is turned into local time, and the time is kept only when it still falls on the same local day as the
 * date the board wrote; midnight reads as a date alone. Undefined when there is no usable time.
 */
export function dueMinuteOf(due: string): number | undefined {
  const m = /^(\d{4}-\d{2}-\d{2})[T ]([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?(Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?$/.exec(due.trim());
  if (!m) return undefined;
  let minute = Number(m[2]) * 60 + Number(m[3]);
  if (m[4]) {
    const at = Date.parse(due.trim());
    if (!Number.isFinite(at) || dayKey(at) !== m[1]) return undefined;
    minute = new Date(at).getHours() * 60 + new Date(at).getMinutes();
  }
  return minute === 0 ? undefined : minute;
}

/**
 * Open tasks of the board that have a due date, as all-day items. `out` is what `teamboard.tasks.list.v1` answers:
 * `{ board: { columns, doneColumn? }, tasks }`. Leave out finished work by configured column, or the last column for older boards.
 * Returns null when the answer does not have that shape: the source is then unavailable, not empty.
 */
export function boardOverlays(out: unknown): OverlayItem[] | null {
  return boardRows(out)?.flatMap((t): OverlayItem[] => t.done || !t.due ? []
    : [{ id: `board:${t.id}`, source: "board", title: t.title, day: t.due, ...(t.dueMinute !== undefined ? { dueMinute: t.dueMinute } : {}), detail: t.column || undefined, open: { ...TARGET.board, params: { task: t.id } }, ...(t.project !== undefined ? { project: t.project } : {}) }]) ?? null;
}

/** A task as the Board tells it, whether or not it is finished or has a date. */
export interface BoardRow { id: string; title: string; column: string; done: boolean; assignee: string; due?: string; dueMinute?: number; /** The project whose board it is on, "" for the workspace's own; left out when the Board does not say. */ project?: string }

/** Every task in the Board's answer, finished ones too; null when the answer does not have that shape. */
export function boardRows(out: unknown): BoardRow[] | null {
  const r = rec(out);
  if (!r || !Array.isArray(r.tasks)) return null;
  const board = rec(r.board);
  const columns = Array.isArray(board?.columns) ? board.columns : [];
  const configured = str(board?.doneColumn);
  const done = configured ? columns.map(rec).find(c => c?.id === configured) : rec(columns.at(-1));
  const doneId = (configured || str(done?.id)).toLowerCase();
  const doneName = str(done?.name).toLowerCase();
  const at = typeof board?.projectId === "string" ? { project: board.projectId } : {};
  return r.tasks.flatMap((x): BoardRow[] => {
    const t = rec(x);
    const id = t && str(t.id), title = t && oneLine(str(t.title));
    if (!t || !id || !title) return [];
    const day = /^(\d{4}-\d{2}-\d{2})/.exec(str(t.due))?.[1];
    const due = day && dayFromKey(day) !== null ? day : undefined;
    const columnId = str(t.columnId).toLowerCase();
    const column = str(t.column).toLowerCase();
    const finished = columnId ? columnId === doneId : !!column && (column === doneId || column === doneName);
    const dueMinute = due ? dueMinuteOf(str(t.due)) : undefined;
    return [{ id, title, column: str(t.column), done: finished, assignee: str(t.assignee), ...(due ? { due } : {}), ...(dueMinute !== undefined ? { dueMinute } : {}), ...at }];
  });
}

/**
 * Finished Focus sessions (`focus.digest.list.v1`: `{ digests }`) and the one running now (`focus.session.status.v1`), as
 * timed items. Focus has no sessions in the future, so these are what was done, and what is being done.
 */
export function focusOverlays(digests: unknown, status?: unknown): OverlayItem[] | null {
  const list = rec(digests)?.digests;
  if (!Array.isArray(list)) return null;
  const items = list.flatMap((x): OverlayItem[] => {
    const d = rec(x);
    const id = d && str(d.id), title = d && oneLine(str(d.title)), start = Date.parse(str(d?.startedAt));
    if (!d || !id || !title || !Number.isFinite(start)) return [];
    const focused = num(d.focusedMin);
    const done = Date.parse(str(d.completedAt));
    const end = Number.isFinite(done) && done > start ? done : start + Math.max(5, focused ?? 25) * MINUTE;
    return [{ id: `focus:${id}`, source: "focus", title, day: dayKey(start), start, end: Math.min(end, start + MAX_SESSION_MINUTES * MINUTE), detail: focused !== undefined ? `${Math.round(focused)} min focused` : "Focus session", open: TARGET.focus }];
  });
  const s = rec(status);
  const live = rec(s?.session);
  if (live && (s?.status === "active" || s?.status === "paused")) {
    const start = Date.parse(str(live.startedAt)), end = Date.parse(str(live.endsAt));
    const title = oneLine(str(live.title));
    if (title && Number.isFinite(start) && Number.isFinite(end) && end > start) {
      items.push({ id: "focus:running", source: "focus", title, day: dayKey(start), start, end: Math.min(end, start + MAX_SESSION_MINUTES * MINUTE), detail: s.status === "paused" ? "Paused" : "Running now", open: TARGET.focus });
    }
  }
  return items;
}

/** Capital's planned and closed hours (`capital.hour.list.v1`: `{ hours }`, each a date and a start time) as one-hour items. */
export function capitalOverlays(out: unknown): OverlayItem[] | null {
  const list = rec(out)?.hours;
  if (!Array.isArray(list)) return null;
  return list.flatMap((x): OverlayItem[] => {
    const h = rec(x);
    const id = h && str(h.id), title = h && oneLine(str(h.intention) || str(h.actualActivity));
    const day = h ? dayFromKey(str(h.date)) : null;
    const time = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(str(h?.startTime));
    if (!h || !id || !title || day === null || !time) return [];
    const start = atMinute(day, Number(time[1]) * 60 + Number(time[2]));
    return [{ id: `capital:${id}`, source: "capital", title, day: str(h.date), start, end: atMinute(day, Number(time[1]) * 60 + Number(time[2]) + 60), detail: h.status === "completed" ? "Hour closed" : "Planned hour", open: TARGET.capital }];
  });
}

/** Without the Capital hours that are on this schedule as an event of their own at the same time ("Put on my schedule" there): the event stands for both. */
export function withoutPutHere(items: OverlayItem[], events: readonly { value: ScheduleEvent }[]): OverlayItem[] {
  const put = new Set(events.flatMap(({ value: e }) => (e.about?.app === TARGET.capital.app ? [`capital:${e.about.task}@${e.start}`] : [])));
  return put.size ? items.filter((i) => i.source !== "capital" || !put.has(`${i.id}@${i.start}`)) : items;
}

/**
 * "To-dos from your notes" (Labs): open checkboxes whose line names a date (`notes.todos.dated.v1`: `{ todos }`), as all-day
 * items on that date. Each opens its note at its line.
 */
export function notesOverlays(out: unknown): OwnItem[] | null {
  const list = rec(out)?.todos;
  if (!Array.isArray(list)) return null;
  return list.flatMap((x): OwnItem[] => {
    const t = rec(x);
    const id = t && str(t.id), noteId = t && str(t.noteId), title = t && oneLine(str(t.text)), day = str(t?.due);
    if (!t || !id || !noteId || !title || !/^\d{4}-\d{2}-\d{2}$/.test(day) || dayFromKey(day) === null) return [];
    const at = str(t.open);
    return [{ id: `notes:${id}`, source: "notes", title, day, detail: oneLine(str(t.note)) || undefined, ...(t.locked === true ? { locked: true as const } : {}), open: { ...TARGET.notes, params: { noteId, ...(at ? { todo: at } : {}) } } }];
  });
}
/** How far around today the to-dos of Notes are read, in days: a year back and a year on. */
const NOTES_DAYS = 366;

// ------------------------------------------------------------------ asking the apps

export interface OverlayClient {
  invoke<T = unknown>(action: string, input: unknown): Promise<T>;
  /** The ids of the apps that are installed and switched on, or null when that cannot be told. */
  installed?(): Promise<ReadonlySet<string> | null>;
}
/** Missing comes from the inventory, denied from its permission check, unavailable from a source that did not answer. */
export type SourceState = "ok" | "off" | "missing" | "unavailable" | "access-denied";
export interface Gathered { items: OverlayItem[]; state: Record<OverlaySource, SourceState> }

/** The ids of the installed, switched-on apps in the host's list of apps; null when it is not a list. */
export function installedApps(apps: unknown): Set<string> | null {
  if (!Array.isArray(apps)) return null;
  return new Set(apps.flatMap((a) => { const r = rec(a); return r && typeof r.id === "string" && r.enabled !== false ? [r.id] : []; }));
}

/**
 * Ask each shown source on its own. One that fails or answers something unexpected is `unavailable` and the others carry
 * on; a source that is switched off is not asked at all. When the client can tell which apps are installed, a source whose
 * app is not here is `missing` and is not asked either: asking it would only be a failed request, every refresh.
 */
export async function gatherOverlays(client: OverlayClient, shown: Shown): Promise<Gathered> {
  let here: ReadonlySet<string> | null = null;
  try { if (client.installed) here = await client.installed(); }
  catch (e) {
    // The host checks actions.invoke for the app inventory and reports its activity.read fallback when neither is allowed.
    // A definite denial is not a missing app or a temporary inventory failure. Don't try any of the optional actions.
    if (e instanceof MiniApiError && e.status === 403 && (e.code === "capability_not_granted" || e.code === "capability_not_declared")) {
      return { items: [], state: { board: "access-denied", focus: "access-denied", capital: "access-denied", notes: "access-denied" } };
    }
  }
  const attempt = async (source: OverlaySource, fn: () => Promise<OverlayItem[] | null>): Promise<OverlayItem[] | "off" | "missing" | null> => {
    if (here && !here.has(TARGET[source].app)) return "missing";
    if (!shown[source]) return "off";
    try { return await fn(); } catch { return null; }
  };
  const [board, focus, capital, notes] = await Promise.all([
    attempt("board", async () => boardOverlays(await client.invoke("teamboard.tasks.list.v1", { limit: 500 }))),
    attempt("focus", async () => {
      // The running session is a bonus: Focus answering the first question and not this one is still Focus.
      const [digests, status] = await Promise.all([
        client.invoke("focus.digest.list.v1", { sinceDays: 60, limit: 100 }),
        client.invoke("focus.session.status.v1", {}).catch(() => undefined),
      ]);
      return focusOverlays(digests, status);
    }),
    attempt("capital", async () => capitalOverlays(await client.invoke("capital.hour.list.v1", { limit: 300 }))),
    attempt("notes", async () => {
      const today = startOfDay(Date.now());
      return notesOverlays(await client.invoke("notes.todos.dated.v1", { today: dayKey(today), from: dayKey(addDays(today, -NOTES_DAYS)), to: dayKey(addDays(today, NOTES_DAYS)) }));
    }),
  ]);
  const parts = { board, focus, capital, notes } as const;
  const state = Object.fromEntries(OVERLAY_SOURCES.map((s) => [s, typeof parts[s] === "string" ? parts[s] : parts[s] ? "ok" : "unavailable"])) as Record<OverlaySource, SourceState>;
  return { items: OVERLAY_SOURCES.flatMap((s) => (Array.isArray(parts[s]) ? (parts[s] as OverlayItem[]) : [])), state };
}

// ------------------------------------------------------------------ on a day

/** What falls on one day: items with only a date, and items with a time that overlap it (a late one runs into the next day). */
export function overlaysOnDay(items: OverlayItem[], dayStart: number): { allDay: OverlayItem[]; timed: Timed[] } {
  const key = dayKey(dayStart);
  return {
    allDay: items.filter((i) => !isTimed(i) && (i.until ? i.day <= key && key <= i.until : i.day === key)),
    timed: items.filter(isTimed).filter((i) => spanInDay(i, dayStart) !== null),
  };
}
