// How new posts of a site are said, and where they open (docs/design/new-posts.md). Apart from posts.ts, so that a screen that only names
// them does not load what reads feeds. Pure.
import { cut } from "../core/text";
import type { PostsFound } from "../core/types";

/** Posts named in what the person is told. The rest is a number. */
export const POSTS_TOLD = 6;
/** What the form offers on a page that lists posts. */
export const NEW_POSTS = "When there are new posts";

/** Several finds since the person looked, as one. Oldest first in, newest first out. */
export function together(finds: readonly PostsFound[]): PostsFound | undefined {
  return finds.length ? { n: finds.reduce((n, f) => n + f.n, 0), list: [...finds].reverse().flatMap((f) => f.list).slice(0, POSTS_TOLD), ...(finds.some((f) => f.more) ? { more: true as const } : {}) } : undefined;
}

// ------------------------------------------------------------------ the words

const KINDS: readonly [RegExp, string, string][] = [
  [/\bjobs?\b|\bvacanc|\bopenings?\b|\broles?\b/i, "job", "jobs"], [/\bepisodes?\b/i, "episode", "episodes"], [/\bvideos?\b/i, "video", "videos"],
  [/\breleases?\b/i, "release", "releases"], [/\b(?:articles?|stories|story)\b/i, "article", "articles"],
];
const kindOf = (ask: string): readonly [string, string] => { const k = KINDS.find(([re]) => re.test(ask)); return k ? [k[1], k[2]] : ["post", "posts"]; };
/** "posts", "jobs", "episodes": what the person asked for. */
export const postsWord = (ask: string): string => kindOf(ask)[1];
/** "1 new post", "3 new jobs", "40 or more new posts": in the word the person asked with. */
export function newWords(found: Pick<PostsFound, "n" | "more">, ask: string): string {
  const [one, many] = kindOf(ask);
  if (found.more) return `${found.n} or more new ${many}`;
  return `${found.n} new ${found.n === 1 ? one : many}`;
}
const quoted = (s: string, max: number): string => `“${cut(s.replace(/[“”]/g, '"'), max)}”`;
/** "New post: “Winter hours”", "3 new posts, the newest “Winter hours”". The headline is the site's own words. */
export function foundWords(found: PostsFound, ask: string, max = 90): string {
  const first = found.list[0]?.title, words = newWords(found, ask);
  if (!first) return words;
  return found.n === 1 && !found.more ? `${words.replace("1 new", "New")}: ${quoted(first, max)}` : `${words}, the newest ${quoted(first, max)}`;
}
/** Where new posts open: a single one at its own page, several at the page that lists them, with the newest one's name to go to. */
export function opensAt(found: PostsFound, w: { url: string; posts?: { home?: string } }): { url: string; quote?: string } {
  const [first] = found.list;
  return found.n === 1 && !found.more && first?.url ? { url: first.url } : { url: w.posts?.home ?? w.url, ...(first ? { quote: first.title } : {}) };
}
