// The person's words, in the worker: keeping them, looking for a new one in the posts that are here already, and counting what each one
// caught. Which words a post mentions is kept with the post (`hits`), so showing New reads no texts, and taking a word away is instant.
import { fateOf, finds, formsOf, hitsOf, inReach, WORD_DAYS, type Chosen } from "./chosen";
import { hash } from "./hash";
import { fail, type Ctx } from "./net";
import { all, change, chosenNow, get, postsOf, PREFIX, publicPost, wordsKept, wordsToChange, type StoredPost, type StoredSite } from "./store";
import { fold, plainText } from "./text";
import { KEYS, LIMITS, type Post, type PostBody, type Word, type WordKind, type WordSeen } from "./types";
import { needleOf, wordProblem, type Needle } from "./wordMatch";

const DAY = 86_400_000;
/** Characters of a post's text that are looked through. */
const LOOKED = 30_000;
/** Texts looked through for one new word, and the time kept back to write down what was found. */
const TEXTS = 1500, SPARE = 12_000;

/** A post as a person sees it, with what their words do with it. */
export const shownPost = (p: StoredPost, c: Chosen, now = Date.now()): Post => ({ ...publicPost(p), ...fateOf(c, p, now) });

// ------------------------------------------------------------------ counting

/** By word id, then by day: a busy site's posts of two weeks are more than we keep, so they are counted as they come. */
type Caught = Record<string, Record<string, number>>;
const dayOf = (at: number): number => Math.floor(at / DAY);
const lately = (days: Record<string, number> | undefined, now: number): Record<string, number> =>
  Object.fromEntries(Object.entries(days ?? {}).filter(([d]) => Number(d) > dayOf(now) - WORD_DAYS));

/** Which words caught a post for the first time, to be added up and written once. */
export class Tally {
  private readonly days: Caught = {};
  add(words: readonly Word[], seenAt: number): void {
    const day = dayOf(seenAt);
    for (const { id } of words) this.days[id] = { ...this.days[id], [day]: (this.days[id]?.[day] ?? 0) + 1 };
  }
  /** `whole`: this is all there is of these words, not more of them. What was counted before and is gone since still counts. */
  async write(ctx: Ctx, now: number, whole = false): Promise<void> {
    if (!Object.keys(this.days).length) return;
    await change<Caught>(ctx, KEYS.caught, (cur) => {
      const next: Caught = {};
      for (const id of new Set([...Object.keys(cur ?? {}), ...Object.keys(this.days)])) {
        const days = lately(cur?.[id], now);
        for (const [d, n] of Object.entries(this.days[id] ?? {})) days[d] = whole ? Math.max(days[d] ?? 0, n) : (days[d] ?? 0) + n;
        if (Object.keys(days).length) next[id] = days;
      }
      return next;
    });
  }
}

const seen = (w: Word, caught: Caught | null, now: number): WordSeen => ({ ...w, caught: Object.values(lately(caught?.[w.id], now)).reduce((n, x) => n + x, 0) });
/** The words with what they caught, the newest first. */
export async function wordsSeen(ctx: Ctx, now = Date.now()): Promise<WordSeen[]> {
  const caught = await get<Caught>(ctx, KEYS.caught);
  return (await wordsKept(ctx)).map((w) => seen(w, caught, now)).sort((a, b) => b.addedAt - a.addedAt);
}

// ------------------------------------------------------------------ looking

const textIn = (html: string): string => plainText(html.slice(0, LOOKED * 4)).slice(0, LOOKED);
/** The keys of the words a new or edited post mentions. */
export const hitsIn = (c: Chosen, p: Pick<Post, "title" | "summary" | "plays"> & { topics?: string[] }, html: string): string[] => (c.words.length ? hitsOf(formsOf(p, textIn(html)), c.needles.values()) : []);

/** Looks for one word in the posts of these sites, writes down which mention it, and counts them. */
async function lookFor(ctx: Ctx, word: Word, needle: Needle, siteIds: readonly string[], now: number): Promise<void> {
  const tally = new Tally();
  let texts = TEXTS;
  for (const siteId of siteIds) {
    const posts = (await postsOf(ctx, siteId)).filter((p) => inReach(p, now));
    const has = new Set(posts.filter((p) => p.hits?.includes(needle.key) || finds(formsOf(p), needle)).map((p) => p.id));
    const rest = posts.filter((p) => !has.has(p.id));
    // The texts too, while there is time: a few at a time, because one can be long.
    for (let i = 0; i < rest.length && texts > 0 && !(ctx.deadlineAt !== undefined && ctx.deadlineAt - Date.now() < SPARE); i += 8) {
      const some = rest.slice(i, i + 8);
      texts -= some.length;
      const bodies = (await ctx.cap<{ values?: Record<string, PostBody> }>("storage.kv", "getMany", { keys: some.map((p) => KEYS.body(siteId, p.id)) }))?.values ?? {};
      for (const p of some) { const html = bodies[KEYS.body(siteId, p.id)]?.html; if (html && finds(formsOf({ title: "", summary: "" }, textIn(html)), needle)) has.add(p.id); }
    }
    if (!has.size) continue;
    for (const p of posts) if (has.has(p.id)) tally.add([word], p.seenAt);
    await change<StoredPost[]>(ctx, KEYS.posts(siteId), (cur) => {
      const lacks = (p: StoredPost) => has.has(p.id) && !p.hits?.includes(needle.key);
      return cur?.some(lacks) ? cur.map((p) => (lacks(p) ? { ...p, hits: [...(p.hits ?? []), needle.key] } : p)) : undefined;
    });
  }
  await tally.write(ctx, now, true);
}

/** A site that comes back after it was unfollowed: its posts have not been looked at for the words of the time between. */
export async function lookAgain(ctx: Ctx, siteId: string, now = Date.now()): Promise<void> {
  const chosen = await chosenNow(ctx), posts = (await postsOf(ctx, siteId)).filter((p) => inReach(p, now));
  if (!chosen.words.length || !posts.length) return;
  const hits = new Map<string, string[]>();
  for (const p of posts) hits.set(p.id, hitsIn(chosen, p, (await get<PostBody>(ctx, KEYS.body(siteId, p.id)))?.html ?? ""));
  await change<StoredPost[]>(ctx, KEYS.posts(siteId), (cur) => cur?.map((p) => { const has = hits.get(p.id); return has?.length ? { ...p, hits: [...new Set([...(p.hits ?? []), ...has])] } : p; }));
}

// ------------------------------------------------------------------ changing them

const KINDS: readonly WordKind[] = ["watched", "left", "only"];

export async function addWord(ctx: Ctx, input: { kind: WordKind; text: string; siteId?: string }): Promise<{ word: WordSeen; had: boolean; sites: string[] }> {
  const now = Date.now(), { kind, siteId } = input;
  if (!KINDS.includes(kind)) throw fail("invalid_input", "kind is watched, left or only.");
  if (kind === "only" ? siteId === undefined : kind === "watched" && siteId !== undefined) throw fail("invalid_input", kind === "only" ? "Say for which site." : "A word is watched for at every site.");
  if (siteId !== undefined && !(await get<StoredSite>(ctx, KEYS.site(siteId)))) throw fail("not_found", "You do not follow this site any more.");
  const text = typeof input.text === "string" ? fold(input.text.slice(0, 500)) : "", problem = wordProblem(text);
  if (problem) throw fail("invalid_input", problem);
  const needle = needleOf(text), id = `w${hash(`${kind}\n${siteId ?? ""}\n${needle.key}`)}`;
  const word: Word = { id, kind, text, ...(siteId !== undefined ? { siteId } : {}), addedAt: now };
  let had: Word | undefined;
  // The word goes in before it is looked for: a check that brings posts meanwhile looks for it too (takePosts).
  await change<Word[]>(ctx, KEYS.chosen, (cur) => {
    const { words, rest } = wordsToChange(cur);
    // Left out everywhere is left out here.
    had = words.find((w) => w.id === id) ?? words.find((w) => w.kind === kind && w.siteId === undefined && needleOf(w.text).key === needle.key);
    if (had) return undefined;
    if (words.length >= LIMITS.words) throw fail("conflict", `You have ${LIMITS.words} words, which is the most Articles can keep. Remove one first.`);
    return [...rest, ...words, word];
  });
  const sites = siteId !== undefined ? [siteId] : (await all<StoredSite>(ctx, PREFIX.site)).map((e) => e.value.id);
  if (!had) await lookFor(ctx, word, needle, sites, now);
  return { word: seen(had ?? word, await get<Caught>(ctx, KEYS.caught), now), had: !!had, sites };
}

export async function removeWord(ctx: Ctx, id: string): Promise<{ word: Word; sites: string[] } | null> {
  let gone: Word | undefined;
  await change<Word[]>(ctx, KEYS.chosen, (cur) => {
    const { words, rest } = wordsToChange(cur);
    gone = words.find((w) => w.id === id);
    return gone ? [...rest, ...words.filter((w) => w.id !== id)] : undefined;
  });
  if (!gone) return null;
  return { word: gone, sites: gone.siteId !== undefined ? [gone.siteId] : (await all<StoredSite>(ctx, PREFIX.site)).map((e) => e.value.id) };
}
