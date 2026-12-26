// Where highlights are kept: one record per article (KEYS.marks), never dropped when a post ages out, a site is unfollowed or a page is
// removed from Saved, because they are the person's own. A removed one stays in its record for KEPT_DAYS so that it can come back.
import type { Anchor } from "./anchor";
import { articleId, cleanNote, COLORS, HIGHLIGHTS, inOrder, isColor, type Highlight, type HighlightColor, type MarkedArticle } from "./highlights";
import { hash } from "./hash";
import { fail, type Ctx } from "./net";
import { all, change, get, KEPT_DAYS, rowsToChange, type StoredPage } from "./store";
import { cutAtWord, fold } from "./text";
import { KEYS, LIMITS } from "./types";
import { absolute, siteOf, withoutTracking } from "./url";

interface StoredHighlight extends Highlight { goneAt?: number }
interface StoredArticle extends Omit<MarkedArticle, "items"> { items: StoredHighlight[] }

const PREFIX = "marks:";
const GONE = "This highlight is not here any more.";
const FULL = `This article has ${HIGHLIGHTS.perArticle} highlights, which is the most Articles can keep for one. Remove one first.`;
/** Removed ones kept in a record, so that it stays small. */
const MOST_GONE = 50;

/** One that cannot be read is not shown and never hides the rest; a change leaves it in its record. */
const reads = (h: StoredHighlight | null): h is StoredHighlight => typeof h?.id === "string" && typeof h.text === "string";
const live = (a: StoredArticle): Highlight[] => a.items.filter((h) => reads(h) && h.goneAt === undefined);
const shown = (a: StoredArticle): MarkedArticle => ({ ...a, items: inOrder(live(a)) });
/** The highlights of a record that is about to be written over: they must have been read. */
const toChange = (cur: StoredArticle | null): StoredHighlight[] => (cur ? rowsToChange<StoredHighlight>(cur.items ?? "", "The highlights of this article") : []);
const line = (v: unknown, max: number): string => (typeof v === "string" ? cutAtWord(fold(v.slice(0, max * 4)), max) : "");

/** Every article with highlights, the one marked last first. */
export async function markedArticles(ctx: Ctx): Promise<MarkedArticle[]> {
  return (await all<StoredArticle>(ctx, PREFIX)).map((e) => e.value).filter((a) => Array.isArray(a.items) && live(a).length > 0).map(shown).sort((a, b) => b.changedAt - a.changedAt);
}

export interface AddInput { url: string; title: string; site?: string; fromPost?: { siteId: string; id: string }; highlight: Anchor & { color?: HighlightColor; note?: string }; /** The ones it lies over: it takes their place, and their notes. */ instead?: string[] }

export async function addHighlight(ctx: Ctx, input: AddInput, now = Date.now()): Promise<{ article: MarkedArticle; id: string }> {
  const url = absolute(input.url), key = articleId(input.url), h = input.highlight;
  if (!url || !key) throw fail("invalid_input", "Only an article with a web address can have highlights.");
  const text = typeof h?.text === "string" ? h.text.trim().slice(0, HIGHLIGHTS.text) : "";
  if (!text) throw fail("invalid_input", "There are no words to highlight.");
  const side = (v: unknown) => (typeof v === "string" ? v.slice(0, 80) : "");
  const place = typeof h.place === "number" && Number.isInteger(h.place) && h.place >= 0 ? h.place : 0;
  const id = hash(`${key}\n${place}\n${text}\n${now}`);
  const there = await get<StoredArticle>(ctx, KEYS.marks(key));
  if (!there && (await all<unknown>(ctx, PREFIX)).length >= HIGHLIGHTS.articles) throw fail("conflict", `You have highlights in ${HIGHLIGHTS.articles} articles, which is the most Articles can keep. Remove some first.`);
  // A saved page knows which post it is a copy of.
  const from = input.fromPost ?? (await get<StoredPage>(ctx, KEYS.saved(key)))?.from;
  const instead = new Set(Array.isArray(input.instead) ? input.instead : []);
  const kept = await change<StoredArticle>(ctx, KEYS.marks(key), (cur) => {
    const items = toChange(cur), under = inOrder(items.filter((x) => reads(x) && instead.has(x.id) && x.goneAt === undefined));
    const rest = items.filter((x) => !under.includes(x));
    if (rest.filter((x) => x?.goneAt === undefined).length >= HIGHLIGHTS.perArticle) throw fail("conflict", FULL);
    const note = cleanNote([h.note, ...under.map((x) => x.note)].filter(Boolean).join("\n"));
    const color: HighlightColor = isColor(h.color) ? h.color : under[0]?.color ?? COLORS[0];
    const made: StoredHighlight = { id, color, text, before: side(h.before), after: side(h.after), place, at: now, ...(note ? { note } : {}) };
    const post = from ?? cur?.post;
    return { id: key, url: withoutTracking(url), title: line(input.title, LIMITS.title) || cur?.title || siteOf(url), site: line(input.site, 120) || cur?.site || siteOf(url), items: [...rest, made], changedAt: now, ...(post ? { post } : {}) };
  });
  if (!kept) throw fail("conflict", "Could not keep the highlight. Try again.");
  return { article: shown(kept), id };
}

async function edit(ctx: Ctx, article: string, id: string, next: (h: StoredHighlight) => StoredHighlight, gone: boolean): Promise<StoredArticle> {
  let found = false;
  const kept = await change<StoredArticle>(ctx, KEYS.marks(article), (cur) => {
    const items = toChange(cur);
    found = items.some((h) => reads(h) && h.id === id && (h.goneAt !== undefined) === gone);
    return cur && found ? { ...cur, items: items.map((h) => (h?.id === id ? next(h) : h)), changedAt: Date.now() } : undefined;
  });
  if (!found || !kept) throw fail("not_found", GONE);
  return kept;
}

/** Another colour, or another note (an empty one takes it away). */
export async function changeHighlight(ctx: Ctx, input: { article: string; id: string; color?: HighlightColor; note?: string }): Promise<MarkedArticle> {
  if (input.color !== undefined && !isColor(input.color)) throw fail("invalid_input", "color is yellow, blue, pink or green.");
  return shown(await edit(ctx, input.article, input.id, ({ note: was, ...h }) => {
    const note = input.note === undefined ? was : cleanNote(input.note);
    return { ...h, ...(input.color ? { color: input.color } : {}), ...(note ? { note } : {}) };
  }, false));
}

export async function removeHighlight(ctx: Ctx, article: string, id: string, now = Date.now()): Promise<{ article: MarkedArticle; text: string } | null> {
  try {
    const kept = await edit(ctx, article, id, (h) => ({ ...h, goneAt: now }), false);
    return { article: shown(kept), text: kept.items.find((h) => h?.id === id)?.text ?? "" };
  } catch (e) { if ((e as { code?: string }).code === "not_found") return null; throw e; }
}

export async function restoreHighlight(ctx: Ctx, article: string, id: string): Promise<MarkedArticle> {
  const there = await get<StoredArticle>(ctx, KEYS.marks(article));
  if (toChange(there).some((h) => reads(h) && h.id === id && h.goneAt === undefined)) return shown(there as StoredArticle); // put back already
  if (there && live(there).length >= HIGHLIGHTS.perArticle) throw fail("conflict", FULL);
  return shown(await edit(ctx, article, id, ({ goneAt: _goneAt, ...h }) => h, true));
}

/** Deletes for good what was removed more than KEPT_DAYS ago, and the record of an article that has none left. */
export async function sweepHighlights(ctx: Ctx, now = Date.now()): Promise<void> {
  for (const { key, value } of await all<StoredArticle>(ctx, PREFIX)) {
    if (!Array.isArray(value.items) || !value.items.some((h) => typeof h?.goneAt === "number")) continue;
    await change<StoredArticle>(ctx, key, (cur) => {
      if (!Array.isArray(cur?.items)) return undefined;
      const newest = new Set(cur.items.filter((h) => typeof h?.goneAt === "number").sort((a, b) => (b.goneAt ?? 0) - (a.goneAt ?? 0)).slice(0, MOST_GONE));
      const items = cur.items.filter((h) => typeof h?.goneAt !== "number" || (newest.has(h) && now - h.goneAt <= KEPT_DAYS * 86_400_000));
      return items.length === cur.items.length ? undefined : items.length ? { ...cur, items } : null;
    });
  }
}
