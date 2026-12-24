// Which shared items are a person's own to hear about, as pure functions (docs/design/collaboration-framework.md, "What is yours"):
// what they chose, what they wrote in, how that is kept on this computer, and how the list "Yours" is ordered. No signals and no
// storage here; `itemYours.ts` feeds these.
import type { DiscussionEntry } from "@mini/types/discussionIndex";

/** `asked`: they pressed the button. `said`: they wrote a comment. `off`: they do not want it, whatever else holds. */
const WHY = ["asked", "said", "off"] as const;
export type Why = (typeof WHY)[number];
export type Choice = readonly [why: Why, at: number];
/** By the item's id in the index of discussions (`discussionEntryId`). No name and no key of an item is in here. */
export type Choices = Readonly<Record<string, Choice>>;

/** Items kept for one workspace or project, and the places kept: the ones left longest ago go first. */
export const CHOICES_MAX = 200;
export const PLACES_MAX = 40;
/** An item nobody has a discussion about, or whose discussion is gone, is forgotten after this long. */
export const FORGET_MS = 90 * 86_400_000;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** What is stored on this computer; anything else in there is dropped. */
export function parseYours(raw: unknown): Record<string, Choices> {
  const out: Record<string, Choices> = {};
  if (isObj(raw)) for (const [place, all] of Object.entries(raw)) {
    if (!isObj(all)) continue;
    const kept = Object.entries(all).flatMap(([id, c]): [string, Choice][] => {
      const why = Array.isArray(c) ? WHY.find((w) => w === c[0]) : undefined, at: unknown = Array.isArray(c) ? c[1] : null;
      return why && typeof at === "number" && Number.isFinite(at) ? [[id, [why, at]]] : [];
    });
    if (kept.length) out[place] = Object.fromEntries(kept);
  }
  return out;
}

/** Past the most, what came by itself goes before what somebody chose, and the oldest of either first. */
function capped(all: Choices): Choices {
  const list = Object.entries(all), over = list.length - CHOICES_MAX;
  if (over <= 0) return all;
  const chosen = (c: Choice) => (c[0] === "said" ? 0 : 1);
  const gone = new Set([...list].sort((a, b) => chosen(a[1]) - chosen(b[1]) || a[1][1] - b[1][1]).slice(0, over).map(([id]) => id));
  return Object.fromEntries(list.filter(([id]) => !gone.has(id)));
}

const put = (all: Record<string, Choices>, place: string, next: Choices): Record<string, Choices> => {
  const { [place]: _old, ...rest } = all;
  return Object.fromEntries([...Object.entries(rest), ...(Object.keys(next).length ? [[place, next] as const] : [])].slice(-PLACES_MAX));
};

/** One choice more. A comment never takes the place of what the person chose. `all` itself when nothing changes. */
export function withChoice(all: Record<string, Choices>, place: string, id: string, why: Why, at: number): Record<string, Choices> {
  const mine = all[place] ?? {}, had = mine[id]?.[0];
  if (had === why || (why === "said" && had)) return all;
  return put(all, place, capped({ ...mine, [id]: [why, at] }));
}

/** The index of a place was read whole: what it has no discussion of is forgotten, once it is old. */
export function tidied(all: Record<string, Choices>, place: string, has: (id: string) => boolean, now: number): Record<string, Choices> {
  const mine = Object.entries(all[place] ?? {}), left = mine.filter(([id, c]) => has(id) || now - c[1] < FORGET_MS);
  return left.length === mine.length ? all : put(all, place, Object.fromEntries(left));
}

/** Theirs by choice or by a comment; else while it is with them, and while the newest comment is their own (written elsewhere). */
export function isYours(choice: Choice | undefined, e: Pick<DiscussionEntry, "with" | "last"> | undefined, me: string | undefined): boolean {
  if (choice) return choice[0] !== "off";
  return !!me && !!e && (e.with?.to.id === me || e.last.id === me);
}

/** The list "Yours": what has new comments first, then the newest. A resolved one is there only while it has something new. */
export function yoursRows(entries: Iterable<DiscussionEntry>, yours: (e: DiscussionEntry) => boolean, unread: (e: DiscussionEntry) => number): { rows: DiscussionEntry[]; fresh: number } {
  const all = [...entries].filter(yours).map((e) => ({ e, n: unread(e) > 0 })).filter(({ e, n }) => n || !e.resolved);
  all.sort((a, b) => Number(b.n) - Number(a.n) || b.e.lastAt - a.e.lastAt || (a.e.id < b.e.id ? -1 : 1));
  return { rows: all.map((x) => x.e), fresh: all.filter((x) => x.n).length };
}
