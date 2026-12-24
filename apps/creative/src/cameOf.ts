// What a person sent on from a session, for its recap (RecapSent.tsx): a follow-up, a board, a list of tasks, the recap itself. It is
// their own, so it is kept on this device (kept.ts), by session: which app, when, and a line of facts; never what was sent. The tasks the
// cards became on the Board are everyone's, and the recap says those from the room (taskOutcome.ts).
import { sentAppName } from "@mini/kit";
import { onDevice } from "./kept";

export type CameKind = "followUp" | "board" | "tasks" | "sent";
/** One thing the person sent on from this session. `n`: how many tasks. `start`: when the follow-up was proposed for, local time without a zone. */
export interface Came { what: CameKind; app: string; at: number; n?: number; start?: string }

const KINDS: readonly string[] = ["followUp", "board", "tasks", "sent"];
const APP = /^[a-z0-9][a-z0-9._-]{1,126}[a-z0-9]$/i;
const START = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;
export const CAME_MAX = 6;
const keyOf = (session: string): string => `creative.came.${session}`;

/** Read strictly: a value another version wrote shows what this one knows of it. */
export function readCame(session: string): Came[] {
  try {
    const list: unknown = JSON.parse(onDevice.getItem(keyOf(session)) ?? "[]");
    return (Array.isArray(list) ? list : []).flatMap((x: Partial<Came> | null) => (x && KINDS.includes(String(x.what)) && typeof x.app === "string" && APP.test(x.app) && typeof x.at === "number" && Number.isFinite(x.at)
      ? [{ what: x.what as CameKind, app: x.app, at: x.at, ...(Number.isSafeInteger(x.n) && (x.n as number) > 0 ? { n: x.n as number } : {}), ...(typeof x.start === "string" && START.test(x.start) ? { start: x.start } : {}) }] : [])).slice(0, CAME_MAX);
  } catch { return []; }
}
/** Keeps it, newest first; the same thing sent to the same app again takes the place of the one before. */
export function keepCame(session: string, c: Came): Came[] {
  const next = [c, ...readCame(session).filter((x) => x.what !== c.what || x.app !== c.app)].slice(0, CAME_MAX);
  onDevice.setItem(keyOf(session), JSON.stringify(next));
  return next;
}
/** The app a chosen handler belongs to: `dev.mini.notes/view:capture` is Notes. */
export const appOfHandler = (handler: string | null | undefined): string | null => { const app = String(handler ?? "").split("/")[0] ?? ""; return APP.test(app) ? app : null; };

const WHEN: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };
/** "Follow-up sent to Schedule, for Thu, Dec 31, 10:00 AM". It says what was sent: what the person then made of it there is that app's to say. */
export function cameWords(c: Came, locale?: string): string {
  const app = sentAppName(c.app) ?? "another app";
  if (c.what === "board") return `Put on a board in ${app}`;
  if (c.what === "tasks") return `${c.n === 1 ? "1 task" : `${c.n ?? "Its"} tasks`} sent to ${app}`;
  if (c.what === "sent") return `Recap sent to ${app}`;
  const at = c.start ? new Date(c.start) : null;
  return `Follow-up sent to ${app}${at && !Number.isNaN(at.getTime()) ? `, for ${new Intl.DateTimeFormat(locale, WHEN).format(at)}` : ""}`;
}
