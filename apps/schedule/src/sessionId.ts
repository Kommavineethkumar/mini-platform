// The id of the live session of an event (live.ts), apart from what opens it, so that Mini's own pages can tell which session is an
// event's without loading the SDK (ui/shell/src/state/storySoFar.ts).
import { dayKey } from "./model";

/** The app that holds live sessions. */
export const CREATIVE_APP = "dev.mini.creative";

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
