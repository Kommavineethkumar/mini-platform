// Sessions in your other projects (Labs, `labsElsewhere`): from the list of sessions, one press looks at the sessions of
// the person's other projects and workspaces, and a press on one opens it there. The shell does the reading
// (`mini.places`) and says when it will not. What is Mini's own:
// - nothing is read before the press, and nothing that comes back is kept: putting it away, moving to another place or
//   turning the lab off forgets it;
// - everything that comes back is data from outside, so it goes through the same strict reading as the list here
//   (`listSessions`), and a place whose shape is wrong counts as one that could not be read;
// - each place says what is happening there in one line of words: live now, else what is next, else when the last was.
//   Pointing at a place brings that line out, from vibrant.design's "Scrolling World Clock List" by Swami
//   (https://vibrant.design/feed/tjt6iz3-scrolling-world-clock-list). Nothing is copied.
// Pure: the screen (ElsewhereList.tsx) and the tests share these functions.
import type { Context } from "@mini/types";
import type { OtherPlace, PlacesAnswer } from "@mini/sdk";
import { dateText, LIMITS, listSessions, sessionCount, type Entry, type Listed, type SessionInfo, type SessionList } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const ELSEWHERE_SETTING = "labsElsewhere";
/** The lab is on only when the setting is exactly `true`. */
export function elsewhereLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[ELSEWHERE_SETTING] === true;
}

export const LOOK = "Look in your other projects";
export const LOOK_HINT = "Reads the lists of sessions there, once, when you press";
export const ELSEWHERE_TITLE = "In your other projects";
export const OPENING_HINT = "Opening one takes you to its project.";
export const NONE_THERE = "No sessions in your other projects yet.";
export const NONE_MATCH = "None of these match.";

/** A place shows this many sessions until the person asks for the rest. */
export const PLACE_CAP = 4;

/** One place that answered: its name as people know it, where that is, and its entries, still to be read strictly. */
export interface Place { key: string; name: string; where: string; context: Context; entries: Entry<SessionInfo>[] }
/** Everything one look brought back. `failed` places could not be read; `more` were not looked at. */
export interface Seen { places: Place[]; failed: number; more: number }
export type Refusal = "hidden" | "refused" | "failed";
export type Looked = { ok: true; seen: Seen } | { ok: false; reason: Refusal };

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const words = (x: unknown): string => (typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, LIMITS.name) : "");

/** The context as `openView` takes it: its own four names and nothing else, or null when it names no workspace. */
function contextOf(x: unknown): Context | null {
  if (!isRecord(x) || typeof x.workspace !== "string" || x.workspace === "") return null;
  const out: Context = { workspace: x.workspace };
  for (const k of ["account", "org", "project"] as const) {
    const v = x[k];
    if (v === undefined || v === null || v === "") continue;
    if (typeof v !== "string") return null;
    out[k] = v;
  }
  return out;
}

/** A place's name and, muted beside it, where that is: a project says its organisation and workspace. */
export function placeWords(kind: OtherPlace["kind"], label: OtherPlace["label"]): { name: string; where: string } {
  const workspace = words(label.workspace), project = words(label.project), org = words(label.org);
  if (kind === "project") return { name: project || "A project", where: [org, workspace].filter(Boolean).join(" · ") };
  return { name: workspace || "A workspace", where: kind === "personal" ? "On this device" : org };
}

function placeOf(x: unknown): Place | null {
  if (!isRecord(x) || !isRecord(x.label) || !Array.isArray(x.entries)) return null;
  const { kind } = x;
  if (kind !== "personal" && kind !== "workspace" && kind !== "project") return null;
  const context = contextOf(x.context);
  if (!context) return null;
  // One entry an id: a repeated one would draw the same row twice.
  const entries = new Map<string, Entry<SessionInfo>>();
  for (const e of x.entries) {
    // The value is still anyone's: listSessions reads it strictly before anything of it shows.
    if (isRecord(e) && typeof e.id === "string") entries.set(e.id, { id: e.id, value: e.value as SessionInfo });
  }
  return {
    key: [context.account, context.org, context.workspace, context.project].map((s) => s ?? "").join("\u0001"),
    ...placeWords(kind, x.label as unknown as OtherPlace["label"]), context, entries: [...entries.values()],
  };
}

/** What the shell answered, read strictly: a place out of shape counts as failed, an answer out of shape is a failed look. */
export function readLook(answer: PlacesAnswer | undefined): Looked {
  const a: unknown = answer;
  if (!isRecord(a)) return { ok: false, reason: "failed" };
  if (a.ok !== true) return { ok: false, reason: a.reason === "hidden" || a.reason === "refused" ? a.reason : "failed" };
  if (!Array.isArray(a.places)) return { ok: false, reason: "failed" };
  const places = new Map<string, Place>();
  let failed = 0;
  for (const p of a.places) {
    const place = isRecord(p) && p.state === "ready" ? placeOf(p) : null;
    // One that failed there and one that cannot be read here are the same to the person: it is counted, never guessed at.
    if (!place) failed++;
    else if (!places.has(place.key)) places.set(place.key, place);
  }
  const more = typeof a.more === "number" && Number.isSafeInteger(a.more) && a.more > 0 ? a.more : 0;
  return { ok: true, seen: { places: [...places.values()], failed, more } };
}

/** A place that has sessions, sorted as the list here is. */
export interface Group extends Place { list: SessionList }

/** The places that have a session to show, in the order the shell gave them. */
export function groupsOf(seen: Seen | null, now: number): Group[] {
  return (seen?.places ?? []).map((p) => ({ ...p, list: listSessions(p.entries, now) })).filter((g) => sessionCount(g.list) > 0);
}

/** A place's rows: on now, then coming up, then the newest. */
export const rowsOf = (list: SessionList): Listed[] => [...list.now, ...list.next, ...list.earlier];

const TIME: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
const DAY: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
const MIN = 60_000;
const daysAway = (at: number, now: number): number =>
  Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);

/** What is happening in a place, in a few words: "1 live now", else "Next: tomorrow 10:00", else "Last: 2 days ago". */
export function momentWords(list: SessionList, now: number, locale?: string): string {
  if (list.now.length > 0) return `${list.now.length} live now`;
  const next = list.next[0]?.starts;
  if (next !== undefined) {
    if (next - now <= 60 * MIN) return `Next: in ${Math.ceil((next - now) / MIN)} min`;
    const days = daysAway(next, now), time = dateText(next, TIME, locale);
    if (days <= 1) return `Next: ${days === 0 ? "today" : "tomorrow"} ${time}`;
    return `Next: ${days < 7 ? dateText(next, { weekday: "short", ...TIME }, locale) : dateText(next, DAY, locale)}`;
  }
  if (list.earlier.length === 0) return "";
  // A planned session was last on when it ended; one without times, when it was started.
  const last = Math.max(...list.earlier.map((r) => r.ends ?? r.at)), ago = now - last;
  if (ago < MIN) return "Last: just now";
  if (ago < 60 * MIN) return `Last: ${Math.floor(ago / MIN)} min ago`;
  const days = -daysAway(last, now);
  if (days === 0) return "Last: earlier today";
  if (days === 1) return "Last: yesterday";
  return days <= 30 ? `Last: ${days} days ago` : `Last: ${dateText(last, { ...DAY, ...(days > 300 ? { year: "numeric" as const } : {}) }, locale)}`;
}

const placesWord = (n: number): string => (n === 1 ? "1 place" : `${n} places`);

/** Why nothing could be shown, in plain words. */
export const REFUSED_WORDS: Record<Refusal, string> = {
  hidden: "Not shown while you are presenting or someone is beside you.",
  refused: "Mini did not let Creative look in your other projects.",
  failed: "Your other projects could not be read.",
};

/** What could not be read, and what was not looked at: "2 places could not be read.", or "" when everything was. */
export const failedWords = (seen: Seen): string => (seen.failed > 0 ? `${placesWord(seen.failed)} could not be read.` : "");
export const moreWords = (seen: Seen): string =>
  seen.more > 0 ? `Only the first ${placesWord(seen.places.length + seen.failed)} ${seen.places.length + seen.failed === 1 ? "was" : "were"} looked at.` : "";

/** What a finished look found, for a screen reader: "5 sessions in 2 places. 1 place could not be read." */
export function foundWords(groups: readonly Group[], seen: Seen): string {
  const n = groups.reduce((sum, g) => sum + sessionCount(g.list), 0);
  return [n > 0 ? `${n === 1 ? "1 session" : `${n} sessions`} in ${placesWord(groups.length)}.` : "", failedWords(seen), moreWords(seen)].filter(Boolean).join(" ");
}
