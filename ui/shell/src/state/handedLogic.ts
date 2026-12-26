// "Handed to you" in the island (docs/design/collaboration-framework.md, "Discussions"): which hand-over shows, and its words. Pure;
// state/handed.ts feeds it from the discussions' index and draws the entry.
import type { ActivityEventBody } from "@mini/sdk/activities";
import { teamLine } from "./homeTeam";
import type { DiscussionEntry } from "./itemDiscussionsLogic";

export const HANDED_OWNER = "core.handed";
export const HANDED_ID = "handed";
export const HANDED_KEY = `${HANDED_OWNER}/${HANDED_ID}`;
export const OPEN = "open", NOT_NOW = "later";

/** The home page and the discussions keep an older one; the island is for what is new. */
export const HANDED_FOR_MS = 7 * 86_400_000;
/** The most answers kept on this computer; past it the oldest go. */
export const ANSWERS_MAX = 200;

export type Handed = DiscussionEntry & { with: NonNullable<DiscussionEntry["with"]> };
/** Hand-overs the person opened or put away here: which one (`handedRef`), and the moment it was handed. */
export type Answered = Readonly<Record<string, number>>;
/** The same item in another account or workspace is another one. */
export const handedRef = (place: string, e: Pick<DiscussionEntry, "id">): string => `${place}|${e.id}`;

/**
 * What teammates handed to this person and is still news, the newest first: not settled, not read, and not answered from the island.
 * Handing the same item over again is news again.
 */
export function handedNow(entries: Iterable<DiscussionEntry>, i: { me: string; place: string; unread(e: DiscussionEntry): number; answered: Answered; now: number }): Handed[] {
  const out: Handed[] = [];
  for (const e of entries) {
    const w = e.with;
    if (!w || w.to.id !== i.me || w.by.id === i.me || e.resolved || i.now - w.at >= HANDED_FOR_MS || !i.unread(e)) continue;
    if ((i.answered[handedRef(i.place, e)] ?? -1) >= w.at) continue;
    out.push(e as Handed);
  }
  return out.sort((a, b) => b.with.at - a.with.at || (a.id < b.id ? -1 : 1));
}

/** One more answer. The last ones are kept: an answer given again goes to the end. */
export function answer(all: Answered, ref: string, at: number): Answered {
  const { [ref]: old, ...rest } = all;
  return Object.fromEntries([...Object.entries(rest), [ref, Math.max(at, old ?? 0)] as const].slice(-ANSWERS_MAX));
}
/** As stored on this computer; anything else in there is dropped. */
export function parseAnswered(raw: unknown): Answered {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter((x): x is [string, number] => typeof x[1] === "number" && Number.isFinite(x[1])).slice(-ANSWERS_MAX));
}

export const cut = (s: string, max: number): string => { const c = [...s]; return c.length > max ? `${c.slice(0, max - 1).join("").trimEnd()}…` : s; };
const by = (h: Handed): string => cut(teamLine(h.with.by.name, "A teammate"), 40);
/** An agent that did it for them is named too, as the discussion does. */
export const handedBy = (h: Handed): string => (h.with.via ? `${by(h)} via ${cut(h.with.via, 24)}` : by(h));
/** "Launch plan in Canvas". An app that is not here has no name to give. */
const what = (h: Handed, app: string | undefined): string => (app ? `${cut(h.title, 80)} in ${app}` : cut(h.title, 80));

/** One entry, for the newest; how many more wait stands beside it. */
export function handedActivity(all: readonly [Handed, ...Handed[]], app: string | undefined): Extract<ActivityEventBody, { op: "start" }> {
  const [h] = all, more = all.length - 1;
  return {
    v: 1, op: "start", id: HANDED_ID,
    activity: {
      id: HANDED_ID, kind: "generic", title: `${handedBy(h)} handed you ${cut(h.title, 80)}`, subtitle: [app && `In ${app}`, more && `${more} more`].filter(Boolean).join(" · ") || undefined, icon: "users", priority: "normal",
      actions: [{ id: OPEN, label: "Open" }, { id: NOT_NOW, label: "Not now" }],
    },
  };
}
/** The same for a screen reader. */
export const handedSays = (h: Handed, app: string | undefined): string => `${handedBy(h)} handed ${what(h, app)} to you.`;
