// "Who has checked in" (Labs, this app's `labsWhosIn` setting, off by default). Who has posted a check-in today or this week in a
// shared project, and who has not yet. Pure: WhoLine.tsx draws it.
//
// People are matched by the id the portal gives, never by name. Posts Mini makes by itself count for nobody, and nobody is called
// "not yet" unless the people could be read and the loaded updates reach back to the start of the day or week.
import { bare, type Update } from "./core";
import { authorId, isAutomatic, isCapped } from "./checkinBody";
import { weekStart } from "./weeks";

export type Span = "today" | "week";
/** `admin`: they run the organisation, so they can add to every project, theirs or not. */
export interface Member { id: string; name: string; admin?: true }
export interface WhosIn {
  /** Everyone who has checked in, by name; those on the project's list first counted against it. */
  posted: Member[]; notYet: Member[] | null;
  /** The project's people who are away all of that time and have not checked in: nobody waits for them, and they are not counted. */
  away: Member[];
  /** How many of the project's people have, and how many there are (null when that is not known). */
  count: number; of: number | null;
  /** Check-ins that do not say who wrote them, and whether earlier ones may not be loaded. */
  unsigned: number; partial: boolean;
}

export const readSpan = (saved: unknown): Span => (saved === "today" ? "today" : "week");

/** The people in the portal's answer for a project's board: those who can add to the project. Null when it holds no such list. */
export function readPeople(answer: unknown): Member[] | null {
  const list = (answer as { people?: unknown } | null | undefined)?.people;
  if (!Array.isArray(list)) return null;
  const out = new Map<string, Member>();
  for (const p of list as ({ id?: unknown; name?: unknown; kind?: unknown; bot?: unknown; role?: unknown } | null)[]) {
    if (typeof p?.id !== "string" || typeof p.name !== "string" || !p.name.trim() || p.id.startsWith("bot:") || p.kind === "bot" || p.bot === true) continue;
    const id = bare(p.id);
    if (id) out.set(id, { id, name: p.name.trim(), ...(p.role === "owner" || p.role === "admin" ? { admin: true as const } : {}) });
  }
  return out.size ? [...out.values()] : null;
}

const byName = (a: Member, b: Member) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

export function whosIn(feed: readonly Update[], people: readonly Member[] | null, span: Span, now: number, off?: ReadonlySet<string>): WhosIn {
  const d = new Date(now), start = span === "week" ? weekStart(now) : new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const posts = feed.filter(u => u.createdAt >= start && !isAutomatic(u));
  const found = new Map<string, Member>();
  let unsigned = 0;
  for (const u of posts) {
    const raw = (u.author as { id?: unknown } | undefined)?.id, id = authorId(u);
    if (!id) unsigned++;
    else if (!String(raw).startsWith("bot:") && !found.has(id)) found.set(id, { id, name: people?.find(p => p.id === id)?.name ?? (u.author?.name || "Someone") });
  }
  const partial = isCapped(feed, true) && start < Math.min(...feed.map(u => u.createdAt));
  const posted = [...found.values()].sort(byName);
  const gone = (people ?? []).filter(p => off?.has(p.id) && !found.has(p.id)).sort(byName), waited = people?.filter(p => !gone.includes(p)) ?? null;
  return {
    posted, unsigned, partial, away: gone,
    count: people ? people.filter(p => found.has(p.id)).length : posted.length, of: waited?.length ?? null,
    notYet: waited && !partial && !unsigned ? waited.filter(p => !found.has(p.id)).sort(byName) : null,
  };
}

const SPAN = { today: "today", week: "this week" } as const;
const NAMES = 3;
/** "Sam, Asha, Lee and 4 more"; one more is named, as it takes no more room than counting it. */
const names = (list: readonly Member[]): string => list.length <= NAMES + 1 ? list.map(m => m.name).join(", ") : `${list.slice(0, NAMES).map(m => m.name).join(", ")} and ${list.length - NAMES} more`;

/** The one line under the heading. */
export function whoLine(w: WhosIn, span: Span): string {
  const when = SPAN[span];
  if (w.of === null || !w.notYet) {
    if (!w.posted.length) return `No check-ins seen ${when} yet`;
    return `${w.of === null ? `${w.count}` : `At least ${w.count} of ${w.of}`} ${when}: ${names(w.posted)}`;
  }
  if (!w.of) return `No check-ins seen ${when} yet`;
  if (!w.count) return `0 of ${w.of} ${when} so far`;
  return w.notYet.length ? `${w.count} of ${w.of} ${when}. Not yet: ${names(w.notYet)}` : `${w.count} of ${w.of} ${when}${w.away.length ? "" : ". Everyone has checked in"}`;
}
