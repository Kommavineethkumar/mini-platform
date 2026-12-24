// Which posts of different sites are about the same thing, worked out on this device from their titles and first lines. A post joined
// to the wrong story is hidden under words that are not its own, so every doubt means "no": two posts must share words in their titles
// and in their texts, be published within days of each other, and not name different numbers, places or people. Pure.
//
// Words are compared as they are written. A script without spaces between words (Chinese, Japanese, Thai) gives none to compare, so
// posts with such a title are never joined.
import type { Post } from "./types";
import { numbersIn, UNSPACED, wordsIn } from "./words";

type Told = Pick<Post, "id" | "siteId" | "title" | "summary" | "at">;
export interface Story<P> { lead: P; also: P[] }

const DAYS = 3 * 86_400_000;
/** Posts compared with each other; past it each stands alone. */
const MOST = 400;

/** Long words that say nothing about what a post is about. Short ones (under four letters) are left out anyway. */
export const EMPTY = new Set(("about above after again against also always another around back because been before being below best better between both came come comes coming could "
  + "daily does doing done down during each edition even ever every first five four from full gets give gives goes going good great have having here here's high home into just keep "
  + "know last late latest least left less life like links live long look made make makes making many more morning most much must need never news next night nine note notes "
  + "once only open other over part people photo photos post posts read reading really report reports right said same says second seven several should show shows since site some "
  + "still such sure take takes tell than that their them then there these they thing things think this those three through time times today tomorrow tonight under until update "
  + "updated upon used using very video want ways week weekly weeks well were what when where which while whole will with within without words work world would year years yesterday your "
  + "aber alle auch auf dass dem denn des die diese doch durch eine einem einen einer eines f\u00fcr haben hier ihre immer jetzt kann kein mehr mit nach nicht noch oder schon sein seine sich sind "
  + "\u00fcber und unter viel vom von wenn werden wieder wird wurde zum zur zwei "
  + "avec aussi cette comme dans depuis deux elle encore entre fait leur leurs mais m\u00eame nous plus pour sans sont sous sur tout tous tr\u00e8s vous \u00eatre "
  + "algo ante como cuando desde donde ella esta este esto hace hasta m\u00e1s muy para pero porque puede qu\u00e9 seg\u00fan sobre tiene todo todos "
  + "anche alla alle come cosa dalla degli della delle dopo essere nella perch\u00e9 pi\u00f9 quando questa questo sono sulla tutti "
  + "ainda depois ent\u00e3o est\u00e1 isso mais mesmo n\u00e3o pela pelo quem ser\u00e1 seus tamb\u00e9m uma "
  + "deze door haar heeft hebben naar niet onze voor waar wordt zijn").split(" "));

function telling(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of wordsIn(text)) {
    if (/^\p{N}+$/u.test(w)) { if (w.length > 2) out.add(w); continue; }
    const latin = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{M}\p{N}]+$/u.test(w);
    if (w.length < (latin ? 4 : 3) || EMPTY.has(w)) continue;
    out.add(/^[a-z]{4,}s$/.test(w) && !/(?:ss|us|is)$/.test(w) ? w.slice(0, -1) : w);
  }
  return out;
}

/** Names in a title: words with a capital that do not start it. A title that writes Most Of Its Words So has none to tell. */
function namesIn(title: string): string[] {
  const words = title.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [], big = words.filter((w, i) => i > 0 && /^\p{Lu}/u.test(w));
  return big.length > words.length / 2 ? [] : big.flatMap((w) => [...telling(w)]);
}

interface Seen { site: string; at: number; title: Set<string>; all: Set<string>; numbers: Set<string>; names: string[]; bare: boolean }
const seen = (p: Told): Seen | null => {
  if (UNSPACED.test(p.title)) return null;
  const title = telling(p.title), text = telling(p.summary);
  return { site: p.siteId, at: p.at, title, all: new Set([...title, ...text]), numbers: numbersIn(p.title), names: namesIn(p.title), bare: text.size < 4 };
};
const common = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => { let n = 0; for (const w of a) if (b.has(w)) n++; return n; };

/** Storm in Porto, storm in Lisbon: each names something the other never does. */
const elsewhere = (a: Seen, b: Seen): boolean => a.names.some((w) => !b.all.has(w)) && b.names.some((w) => !a.all.has(w));

function same(a: Seen | null | undefined, b: Seen | null | undefined): boolean {
  if (!a || !b || a.site === b.site || Math.abs(a.at - b.at) > DAYS) return false;
  const inTitles = common(a.title, b.title);
  if (inTitles < 2 || (a.numbers.size && b.numbers.size && !common(a.numbers, b.numbers)) || elsewhere(a, b)) return false;
  // Without a text to compare, only a headline that went from one site to the other nearly word for word is the same.
  if (a.bare || b.bare) return inTitles >= 5 && inTitles / (a.title.size + b.title.size - inTitles) >= 0.8;
  const inAll = common(a.all, b.all);
  return inTitles / Math.min(a.title.size, b.title.size) >= 0.5 && inAll - inTitles >= 2 && inAll / Math.min(a.all.size, b.all.size) >= 0.35;
}

export const sameStory = (a: Told, b: Told): boolean => same(seen(a), seen(b));

/**
 * The posts as stories, in the order given: the first post about something leads, and later ones of other sites stand under it. A post
 * joins only when it is the same as every post there, so a chain of half-alike posts never becomes one story.
 */
export function storiesOf<P extends Told>(posts: readonly P[]): Story<P>[] {
  const out: { story: Story<P>; of: (Seen | null)[] }[] = [];
  posts.forEach((p, i) => {
    const mine = i < MOST ? seen(p) : null;
    const there = mine && out.find((s) => s.of.every((o) => same(o, mine)));
    if (there) { there.story.also.push(p); there.of.push(mine); } else out.push({ story: { lead: p, also: [] }, of: [mine] });
  });
  return out.map((o) => o.story);
}
