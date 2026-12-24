// What people of a workspace write about themselves, as the shell says it (docs/design/project-starters.md, "Meet your team"): their
// hours in the reader's own time, and the list of teammates. What is kept, and the check on who wrote it, is @mini/types/aboutPeople.
// Pure. The reads, the writes and the signals are aboutStore.ts, the dialog is frame/MeetTeamDialog.tsx.
import { offsetIn, thereNow, wrapDay, type About, type Hours } from "@mini/types/aboutPeople";
import { dateWords } from "./dateWords";

export * from "@mini/types/aboutPeople";

const clockAt = dateWords({ hour: "numeric", minute: "2-digit", timeZone: "UTC" }, true);
/** A minute of the day as the reader writes a time. */
export const clockOf = (m: number): string => clockAt(wrapDay(m) * 60_000);
/** "Europe/Berlin" as "Berlin". */
export const zoneName = (zone: string): string => (zone.split("/").pop() ?? zone).replaceAll("_", " ");
export const myZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

export interface HoursSaid {
  /** Their hours in the reader's time. */ yours: string;
  /** The same hours as they wrote them; only when the reader's clock shows another time. */ theirs?: string;
  /** What time it is for them now; only when it is another time than the reader's. */ clock?: string;
  /** They are usually here now. */ inside: boolean;
}
/** Somebody's hours for a reader in `mine`. The two clocks are compared as they are now, so it holds when one of them changes for summer. */
export function hoursSaid(h: Hours, now: number, mine = myZone()): HoursSaid | null {
  const there = offsetIn(h.zone, now), here = offsetIn(mine, now), is = thereNow(h, now);
  if (there === null || here === null || !is) return null;
  const by = there - here, span = (from: number, to: number) => `${clockOf(from)} to ${clockOf(to)}`;
  return {
    yours: span(h.from - by, h.to - by),
    ...(wrapDay(by) !== 0 && { theirs: `${span(h.from, h.to)} in ${zoneName(h.zone)}`, clock: clockOf(is.at) }),
    inside: is.inside,
  };
}
/** One short line for a list: "It is 9:40 PM for them, after their usual hours". "" when there is nothing a reader would not know. */
export function nowSaid(h: Hours | undefined, now: number, mine = myZone()): string {
  const s = h ? hoursSaid(h, now, mine) : null;
  if (!s) return "";
  return s.clock ? `It is ${s.clock} for them${s.inside ? "" : ", outside their usual hours"}` : s.inside ? "" : "Outside their usual hours now";
}

// ------------------------------------------------------------------ the list

export interface Teammate { id: string; name: string; about?: About }
const fold = (v: string): string => v.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
/** Everybody in the place but the reader: who is here now first, then who wrote something, then by name. */
export function teammates(members: readonly { userId: string; name: string }[], abouts: readonly About[], me: string, here: ReadonlySet<string>): Teammate[] {
  const of = new Map(abouts.map((a) => [a.who, a]));
  const rank = (t: Teammate) => (here.has(t.id) ? 0 : 2) + (t.about ? 0 : 1);
  return members.filter((m) => m.userId !== me && m.name.trim()).map((m): Teammate => ({ id: m.userId, name: m.name.trim(), ...(of.has(m.userId) && { about: of.get(m.userId) }) }))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
/** Those whose name, words or topics hold each word that is looked for. */
export function findMates(all: readonly Teammate[], q: string, topics: (id: string) => string = () => ""): Teammate[] {
  const want = fold(q).split(/\s+/).filter(Boolean);
  return want.length ? all.filter((t) => { const said = fold([t.name, t.about?.does, t.about?.reach, t.about?.note, topics(t.id)].filter(Boolean).join(" ")); return want.every((w) => said.includes(w)); }) : [...all];
}
