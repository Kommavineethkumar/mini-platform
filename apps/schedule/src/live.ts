// "Join in Mini": a live event is held as a session in the Creative app. This is the one place that opens it.
import { mini } from "@mini/sdk";
import { dayKey, type ScheduleEvent } from "./model";

export const CREATIVE_APP = "dev.mini.creative";
/** The host's list of the apps installed in the workspace the person is in. */
export const APPS_PATH = "/api/v1/apps?context=current";

/** What a session id has to look like for Creative. */
const SESSION_ID = /^[a-z0-9][a-z0-9._-]{0,60}$/;

/**
 * The id of the live session of one occurrence: the event's id for a single event, `<id>.<yyyymmdd>` for a series, so
 * every day of a series is its own session and the same occurrence is always the same session. Ids made by another
 * client are folded into what Creative accepts (lower case, `-` for anything else); they stay distinct enough because
 * the day is appended after the cut.
 */
export function sessionId(eventId: string, repeating: boolean, occurrenceStart: number): string {
  const day = dayKey(occurrenceStart).replace(/-/g, "");
  const room = repeating ? day.length + 1 : 0;
  const folded = eventId.toLowerCase().replace(/[^a-z0-9._-]/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 61 - room) || "event";
  const id = repeating ? `${folded}.${day}` : folded;
  // Unreachable with the folding above; kept so a change to it cannot hand Creative an id it refuses.
  return SESSION_ID.test(id) ? id : `event.${day}`;
}

export interface LiveParams {
  session: string; title: string; kind: ScheduleEvent["kind"]; starts: number; ends: number;
  /** Who hosts and who is invited, ids and names only: Creative's waiting room seats them before they arrive. */
  host: { id: string; name: string }; invited: { id: string; name: string }[];
}

/** What Creative is opened with, for the occurrence `value` (an event whose start and end are those of the occurrence). */
export function liveParams(eventId: string, repeating: boolean, value: ScheduleEvent): LiveParams {
  const person = (p: { id: string; name: string }) => ({ id: p.id, name: p.name });
  return {
    session: sessionId(eventId, repeating, value.start), title: value.title, kind: value.kind, starts: value.start, ends: value.end,
    host: person(value.host), invited: value.attendees.filter((p) => p.id !== value.host.id).map(person),
  };
}

/** The little the function needs of `mini`, so a test can stand in for the shell. */
export interface LiveHost {
  request(method: string, path: string): Promise<unknown>;
  ui: { openView(o: { app: string; view: string; params: LiveParams }): void };
}

export type Joined = { ok: true } | { ok: false; message: string };

const NOT_INSTALLED = "Live sessions open in the Creative app, and it is not installed here. Install Creative from the Library, then try again.";
const DISABLED = "Live sessions open in the Creative app, and it is turned off. Turn it on in the Library, then try again.";

/**
 * Open the live session of an occurrence in Creative. The shell does not tell an app whether `openView` worked (a view it
 * cannot open shows the shell's own toast), so the app asks which apps are installed first and says so in its own words
 * when Creative is missing. When the list cannot be read the view is opened anyway.
 */
export async function joinInMini(eventId: string, repeating: boolean, value: ScheduleEvent, host: LiveHost = mini as unknown as LiveHost, current: () => boolean = () => true): Promise<Joined> {
  try {
    const apps = await host.request("GET", APPS_PATH).catch(() => null);
    if (!current()) return { ok: false, message: "The workspace changed. Open the session again from its schedule." };
    if (Array.isArray(apps)) {
      const creative = apps.find((a) => typeof a === "object" && a !== null && (a as { id?: unknown }).id === CREATIVE_APP) as { enabled?: unknown } | undefined;
      if (!creative) return { ok: false, message: NOT_INSTALLED };
      if (creative.enabled === false) return { ok: false, message: DISABLED };
    }
    host.ui.openView({ app: CREATIVE_APP, view: "main", params: liveParams(eventId, repeating, value) });
    return { ok: true };
  } catch (e) {
    return { ok: false, message: `Could not open the live session: ${e instanceof Error ? e.message : String(e)}` };
  }
}
