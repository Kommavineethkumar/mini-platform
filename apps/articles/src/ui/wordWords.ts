// What the screens say about the person's words. Pure.
import type { Post, Word } from "../core/types";
import { plural } from "./words";

export const quoted = (w: string): string => `\u201c${w}\u201d`;
/** "tide", "tide and ferry", "tide, ferry and 3 more". */
export function listed(words: readonly string[], most = 3, and = "and"): string {
  const all = [...new Set(words)];
  if (all.length < 2) return all[0] ?? "";
  if (all.length <= most) return `${all.slice(0, -1).join(", ")} ${and} ${all[all.length - 1]}`;
  return `${all.slice(0, most).join(", ")} ${and} ${all.length - most} more`;
}
/** Why a post is where it is, for the line under it. */
export function whyWords(p: Pick<Post, "watched" | "left">): string | null {
  if (p.watched?.length) return `You watch for: ${listed(p.watched)}`;
  if (!p.left) return null;
  return p.left.length ? `Left out: ${listed(p.left)}` : "Has none of your words for this site";
}
export const caughtWords = (n: number): string => (n ? `${plural(n, "post")} in two weeks` : "No posts in two weeks");

/** What a site's own words do, in a sentence, or null when it has none. */
export function siteSays(words: readonly Word[], siteId: string): string | null {
  const of = (kind: Word["kind"]) => words.filter((w) => w.siteId === siteId && w.kind === kind).map((w) => w.text);
  const only = of("only"), left = of("left");
  if (only.length) return `Only posts that mention ${listed(only, 3, "or")} come under New.${left.length ? ` Left out: ${listed(left)}.` : ""}`;
  return left.length ? `Posts that mention ${listed(left, 3, "or")} are left out of New.` : null;
}

const midnight = (now: number): number => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** The posts left out since midnight, and the ones before. */
export function leftByDay(left: readonly Post[], now = Date.now()): { today: Post[]; before: Post[] } {
  const from = midnight(now);
  return { today: left.filter((p) => p.seenAt >= from), before: left.filter((p) => p.seenAt < from) };
}
/** The quiet line at the end of New, or null when no word kept anything back. */
export function leftLine(left: readonly Post[], now = Date.now()): string | null {
  const n = leftByDay(left, now).today.length;
  return n ? `${n} left out by your words today` : left.length ? "See what your words left out" : null;
}
