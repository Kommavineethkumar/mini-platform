// What "Fewer like this" offers: the labels a site gives a post, and the words of its title that say something. Only what is there is
// offered, and only a press leaves it out. Pure.
import { KIND } from "../core/plays";
import { EMPTY } from "../core/stories";
import type { Post } from "../core/types";
import { needleOf, wordProblem } from "../core/wordMatch";
import { UNSPACED } from "../core/words";

const LABELS = 6, WORDS = 8;
/** Labels that a site gives when nobody chose one. */
const NO_LABEL = new Set(["uncategorized", "uncategorised", "allgemein", "general", "other", "blog", "news", "post", "posts"]);
/** Words of Hindi and Tamil that join others and say nothing alone. */
const JOINING = new Set("और नहीं लिए यह वह था थी थे गया गई गए अब तक कि जो भी ही हैं रहा रही रहे करने वाले वाली बाद साथ अपने ஒரு இந்த அந்த என்று என்ற என மற்றும் இது அது இல்லை உள்ள போது பற்றி".split(" "));

/** Titles in a script without spaces: the engine knows its words. Where it does not, runs of one kind of letter are the nearest. */
function unspacedWords(title: string): string[] {
  const S = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  const parts = S ? [...new S(undefined, { granularity: "word" }).segment(title)].filter((s) => s.isWordLike).map((s) => s.segment) : title.match(/[\u30a1-\u30ff]{2,}|[\u3005\u3400-\u4dbf\u4e00-\u9fff]{2,4}|[\u0e00-\u0eff]{3,}|[A-Za-z0-9]{2,}/g) ?? [];
  // Two letters at least, and not only hiragana: those are mostly endings.
  return parts.filter((w) => [...w].length > 1 && !/^[\u3040-\u309f]+$/.test(w) && !(/^[\u0e00-\u0eff]+$/.test(w) && w.length < 3));
}

function spacedWords(title: string): string[] {
  const words = title.match(/[\p{L}\p{M}\p{N}]+(?:['\u2019-][\p{L}\p{M}\p{N}]+)*/gu) ?? [];
  const big = (w: string) => /^\p{Lu}/u.test(w), many = words.filter((w) => big(w)).length > words.length * 0.75;
  const names: string[] = [];
  // "New York" is one thing. A title that Writes Every Word So does not tell its names.
  if (!many) for (const m of title.matchAll(/\p{Lu}[\p{L}\p{M}\p{N}'\u2019-]*(?:\s\p{Lu}[\p{L}\p{M}\p{N}'\u2019-]*)+/gu)) {
    const name = m[0].split(/\s/);
    if (m.index === 0 && (EMPTY.has((name[0] ?? "").toLowerCase()) || (name[0] ?? "").length < 4)) name.shift(); // "The New York ..."
    if (name.length > 1) names.push(name.join(" "));
  }
  const inName = new Set(names.flatMap((n) => n.split(/\s/)));
  const telling = words.map((w) => w.replace(/['\u2019]s$/, "")).filter((w) => {
    const small = w.toLowerCase(), letters = small.replace(/\p{M}/gu, "").length;
    if (EMPTY.has(small) || JOINING.has(w) || inName.has(w) || /^\p{N}+$/u.test(w)) return false;
    return /^\p{Lu}{2,}$/u.test(w) || letters >= (/^\p{Script=Latin}/u.test(w) ? 4 : 2);
  });
  return [...names, ...telling];
}

export interface Offered { /** "Video" or "Podcast": every post of that kind is found by it. */ kind?: string; labels: string[]; words: string[] }
/** `taken`: keys of the words that are left out already. */
export function offeredBy(post: Pick<Post, "title" | "topics" | "plays">, taken: ReadonlySet<string> = new Set()): Offered {
  const had = new Set(taken);
  const once = (list: string[], most: number) => list.filter((w) => { const { key } = needleOf(w); return !wordProblem(w) && !had.has(key) && !!had.add(key); }).slice(0, most);
  const [kind] = once(post.plays ? [KIND[post.plays.kind]] : [], 1), labels = once((post.topics ?? []).filter((t) => !NO_LABEL.has(t.toLowerCase())), LABELS);
  return { ...(kind ? { kind } : {}), labels, words: once(UNSPACED.test(post.title) ? unspacedWords(post.title) : spacedWords(post.title), WORDS) };
}
