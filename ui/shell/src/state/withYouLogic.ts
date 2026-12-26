// "With you", as pure functions: who follows this person now, who asked to go on alone, and what the island says of it. withYou.ts
// feeds these. Both facts stand in the heartbeats of `core/people` (peopleHereLogic.ts `Live`): a window that follows someone names
// them in `with`, and one whose person wants to go on alone names whom in `alone`, for a minute.
import type { ActivityEventBody } from "@mini/sdk/activities";
import type { Context } from "@mini/types";
import { bare, PRESENCE_TTL_MS } from "./inboxLogic";
import type { PeopleBook } from "./peopleHereLogic";

/** The registry's owner name for the entry. No app has this id: a press is answered by the shell (`shellActivities`). */
export const WITH_OWNER = "core.withyou";
export const WITH_ID = "followers";
export const WITH_KEY = `${WITH_OWNER}/${WITH_ID}`;
export const ALONE = "alone";
/** How long "go on alone" stands, so a heartbeat that is lost does not matter and nobody is followed again in the same moment. */
export const ALONE_MS = 60_000;

export interface Follower { id: string; name: string }

/** Everybody with a window in exactly the active place whose heartbeat fits `says`, by name. */
function heardIn(book: PeopleBook, active: Context | undefined, now: number, says: (live: { with?: string; alone?: readonly string[] }) => boolean): Follower[] {
  if (!active?.account || !active.org) return [];
  const org = bare(active.org), ws = bare(active.workspace), project = bare(active.project), out = new Map<string, Follower>();
  for (const s of book.values()) {
    if (now - s.seenAt <= PRESENCE_TTL_MS && s.account === active.account && s.org === org && s.workspace === ws && s.project === project && s.live && says(s.live)) out.set(s.id, { id: s.id, name: s.name });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}
/** Who follows `me` now. */
export const followersIn = (book: PeopleBook, active: Context | undefined, now: number, me: string | undefined): Follower[] => (me ? heardIn(book, active, now, (l) => l.with === me) : []);
/** Who asked `me` to let them go on alone. */
export const aloneFrom = (book: PeopleBook, active: Context | undefined, now: number, me: string | undefined): Follower[] => (me ? heardIn(book, active, now, (l) => !!l.alone?.includes(me)) : []);

const cut = (s: string, max: number): string => { const c = [...s]; return c.length > max ? `${c.slice(0, max - 1).join("").trimEnd()}…` : s; };
/** "Ben is following you", "Ben and Priya are following you", "Ben and 3 more are following you". */
export function followersSay(all: readonly Follower[]): string {
  const [a, b] = all.map((f) => cut(f.name, 24));
  return all.length < 2 ? `${a ?? "Someone"} is following you` : `${a} and ${all.length === 2 ? b : `${all.length - 1} more`} are following you`;
}

export function withActivity(all: readonly Follower[]): Extract<ActivityEventBody, { op: "start" }> {
  return {
    v: 1, op: "start", id: WITH_ID,
    activity: {
      id: WITH_ID, kind: "generic", title: followersSay(all), subtitle: "They go to the shared items you open", icon: "users", priority: "low",
      compact: { icon: "users", text: all.length === 1 ? cut(all[0]?.name ?? "", 24) : `${all.length} with you` },
      actions: [{ id: ALONE, label: "Go on alone" }],
    },
  };
}
