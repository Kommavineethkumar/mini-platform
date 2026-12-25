// "Coming up" on a project's home page (labs.projects, docs/design/home.md): the next events that were made from the project's notes,
// canvases, sessions, files and chats. Pure: what Schedule is asked about a thing, how its answers become one list, and the words.
// homeWorkStore.ts asks, frame/HomeComing.tsx draws.
//
// Schedule knows an event's thing by the way back its app gave with "Send to…", so only a thing with such a way back is asked about. An
// event only the person can see comes without its title and is "Busy", as in "Today across your workspaces" (acrossDay.ts).
import * as MINI from "@mini/types/appIds";
import { plainName } from "@mini/types/projectNames";
import { clock } from "./acrossDay";
import type { Got } from "./askApp";
import { NOTES_APP } from "./crossSearch";
import { dayWords } from "./crossSources";
import { dateWords } from "./dateWords";
import { dayKey } from "./dayGlance";
import { CANVAS_APP, CREATIVE_APP, NOTE_ID, OWN_BOARD, SESSION_ID, type AskThing } from "./homeWork";
import { EDITOR_APP, FILES_APP, READER_APP, afterOpen } from "./projects";
import { startOfDay } from "./quickAdd";

/** What `schedule.origin.events.v1` takes. */
export const ORIGIN_EVENTS = "schedule.origin.events.v1";
export const COMING_SHOWN = 3;
/** The most events one answer holds, and the longest value one ask may name (apps/schedule/src/originEvents.ts). */
const EVENTS_MAX = 20, VALUE_MAX = 256;
const DAY = 24 * 60 * 60_000;

// ---------------------------------------------------------------- what to ask

export interface ComingAsk { app: string; params: Record<string, string> }

const file = (id: string) => ({ path: afterOpen(id) });
/** The part of the way back that names the thing, from its row's id. The board everyone here shares has no name in it, so it is not asked about. */
const WAY: Readonly<Record<string, (id: string) => Record<string, string> | null>> = {
  [NOTES_APP]: (id) => (NOTE_ID.test(id) ? { noteId: id } : null),
  [CANVAS_APP]: (id) => (OWN_BOARD.test(id) ? { board: id } : null),
  [CREATIVE_APP]: (id) => (SESSION_ID.test(id) ? { session: id } : null),
  [MINI.agent]: (id) => ({ conversationId: id }),
  // A folder's row ends with a slash; the way back of what was sent from it does not.
  [FILES_APP]: (id) => (id.endsWith("/") ? { folder: afterOpen(id).slice(0, -1) } : file(id)),
  [READER_APP]: file,
  [EDITOR_APP]: file,
};

export function comingAsk(app: string, id: string): ComingAsk | null {
  const params = Object.hasOwn(WAY, app) ? WAY[app]?.(id) : null;
  return params && Object.values(params).every((v) => v && v.length <= VALUE_MAX) ? { app, params } : null;
}

// ---------------------------------------------------------------- what Schedule answers

export interface MadeEvent { id: string; title: string; start: number; end: number }

export function readMade(out: unknown): Got<MadeEvent[]> {
  const list = (out as { events?: unknown } | null)?.events;
  if (!Array.isArray(list)) return "failed";
  return list.slice(0, EVENTS_MAX).flatMap((x: unknown): MadeEvent[] => {
    const { id, title, start, end, private: mine } = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    if (typeof id !== "string" || !id || typeof start !== "number" || typeof end !== "number" || !(end > start)) return [];
    return [{ id, start, end, title: mine === true ? "Busy" : plainName(title) || "An event" }];
  });
}

// ---------------------------------------------------------------- one list

export interface ComingRow extends MadeEvent { sub: string; /** The day its mark shows: the one it starts on, or today while it is on. */ day: number }

/** The events made from the things that are not over, soonest first, or null when there is none. */
export function comingOf(things: readonly Pick<AskThing<unknown>, "key" | "title">[], said: ReadonlyMap<string, MadeEvent[]>, now: number): ComingRow[] | null {
  const rows = things.flatMap((t) => (said.get(t.key) ?? []).filter((e) => e.end > now)
    .map((e): ComingRow => ({ ...e, sub: `${comingWords(e, now)} · for ${t.title}`, day: Math.max(e.start, now) })));
  return rows.length ? rows.sort((a, b) => a.start - b.start || a.end - b.end) : null;
}

// ---------------------------------------------------------------- words

/** A day inside a sentence: "tomorrow", "Friday". */
const inside = (t: number, now: number): string => dayWords(t, now).replace(/^To/, "to");

/** "Tomorrow, 10:00 AM to 11:00 AM", "Today, all day", "On now, until 11:00 AM". An end a day or more away says its day. */
export function comingWords({ start, end }: Pick<MadeEvent, "start" | "end">, now: number): string {
  const on = start <= now, day = dayWords(on ? now : start, now);
  if (start === startOfDay(start) && end === startOfDay(end)) {
    const last = end - 1;
    if (dayKey(last) === dayKey(on ? now : start)) return `${day}, all day`;
    return on ? `On now, until ${inside(last, now)}` : `${day} to ${inside(last, now)}`;
  }
  const until = end - Math.max(start, now) < DAY ? clock(end) : `${inside(end, now)} at ${clock(end)}`;
  return on ? `On now, until ${until}` : `${day}, ${clock(start)} to ${until}`;
}

/** The two lines of a row's day mark. */
export const markDay = dateWords({ weekday: "short" });
export const markDate = dateWords({ day: "numeric" });
