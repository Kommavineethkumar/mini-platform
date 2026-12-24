// What Mini's Agent gets when the person asks it something that needs what they follow or saved (docs/design/articles.md, "Mini's Agent").
// Two answers: short rows, and the plain text of one of them, a part at a time.
//
// It only reads. Nothing is marked as read, no place is moved, no site is asked and no words are made for the search. Posts that the
// person's words leave out are not in it, nor are their highlights, their words, or a list of the sites they follow.
//
// Every word of it but the ids and dates was written by strangers. `untrusted` says so in the way the Browser and Schedule do, so the
// Agent fences it as somebody else's text and keeps the site it came from (apps/agent/src/core/guard.ts). `private` is the mark Schedule
// puts on events only the person can see: the Agent keeps such a run out of what it shares and out of its memory of finished tasks.
import { itemLink } from "@mini/types/itemLink";
import { isNew } from "./cadence";
import { shownPost } from "./chosenStore";
import { blocksText } from "./cleanBlocks";
import { fail, type Ctx } from "./net";
import { newPosts } from "./newPosts";
import { pageList } from "./saved";
import { search } from "./search";
import { chosenNow, get, postsOf, siteList, type StoredPage } from "./store";
import { cutAtWord, fold, plainText } from "./text";
import { ARTICLES_APP, KEYS, type Look, type LookRow, type LookText, type Post, type PostBody, type SavedBody, type SavedPage, type SearchMore, type Site } from "./types";
import { siteOf, withoutSecrets } from "./url";

const ROWS = 8, ROWS_MOST = 20, QUERY_MAX = 200, URL_MAX = 400;
/** The Agent keeps an answer whole up to 8000 characters of JSON. Both answers stay under that. */
const JSON_MOST = 7000;
/** A search goes on for so long. Only needed before the words of everything are kept (core/search.ts). */
const LOOK_MS = 2500;
/** Whose words the rows are, for the Agent. A single post or page names its site instead. */
export const FROM_ARTICLES = "Articles";
const GONE = "That post or page is not in Articles any more, or your words leave it out.";

const line = (s: string | undefined, max: number): string => cutAtWord(fold((s ?? "").slice(0, max * 4)), max);
const day = (at: number): string => new Date(Number.isFinite(at) ? Math.min(Math.max(at, 0), 8e15) : 0).toISOString().slice(0, 10);
const address = (url: string): { url?: string } => { const u = withoutSecrets(url); return u && u.length <= URL_MAX ? { url: u } : {}; };
/** What a link in an answer opens it by (ui/params.ts `ofItem`). */
const opens = (key: string): { id: string; link: string } => ({ id: key, link: itemLink({ app: ARTICLES_APP, view: "main", key }) ?? "" });

const postRow = (p: Post, site: string, found?: string): LookRow => {
  const words = line(found || p.summary, 280);
  return { ...opens(`post:${p.siteId}:${p.id}`), title: line(p.title, 200) || "Untitled", site: line(site, 80) || siteOf(p.url), date: day(p.at), ...address(p.url), ...(words ? { line: words } : {}), ...(p.partial || p.bare ? { firstLinesOnly: true as const } : {}) };
};
const pageRow = (p: SavedPage, found?: string): LookRow => {
  const words = line(found || p.excerpt, 280);
  return { ...opens(`page:${p.id}`), title: line(p.title, 200) || "Untitled", site: line(p.site, 80) || siteOf(p.url), date: day(p.savedAt), ...address(p.url), ...(words ? { line: words } : {}), saved: true };
};

/** As many rows as fit, in their order. */
function fitting(rows: readonly LookRow[], limit: number): { items: LookRow[]; more?: true } {
  const items: LookRow[] = [];
  let size = 0;
  for (const r of rows) {
    size += JSON.stringify(r).length;
    if (items.length >= limit || size > JSON_MOST) return { items, more: true };
    items.push(r);
  }
  return { items };
}

async function searched(ctx: Ctx, query: string, where: Look["where"], limit: number): Promise<{ rows: LookRow[]; incomplete: boolean }> {
  const until = Date.now() + LOOK_MS, now = Date.now(), chosen = await chosenNow(ctx);
  const sites = new Map((await siteList(ctx)).map((s) => [s.id, s])), lists = new Map<string, Map<string, Post>>();
  const postOf = async (siteId: string, id: string): Promise<Post | undefined> => {
    let list = lists.get(siteId);
    if (!list) { list = new Map((await postsOf(ctx, siteId)).map((p) => [p.id, shownPost(p, chosen, now)])); lists.set(siteId, list); }
    return list.get(id);
  };
  const got: { row: LookRow; score: number; same: string }[] = [];
  let more: SearchMore | undefined;
  for (;;) {
    const r = await search(ctx, { query, ...(more ? { more } : {}) }, { until, pages: where === "saved" });
    for (const f of r.found) {
      if (f.kind === "page") {
        if (where === "new") continue;
        const page = await get<StoredPage>(ctx, KEYS.saved(f.id));
        if (page) got.push({ row: pageRow(page, f.line), score: f.score, same: f.same });
        continue;
      }
      const post = f.siteId ? await postOf(f.siteId, f.id) : undefined;
      if (post && !post.left && (where !== "new" || isNew(post, now))) got.push({ row: postRow(post, sites.get(post.siteId)?.title ?? "", f.line), score: f.score, same: f.same });
    }
    more = r.more;
    if (!more || (!r.looking && got.length > limit) || Date.now() >= until) break;
  }
  // A post and the page saved from it are one row, the better one.
  const seen = new Set<string>();
  const rows = got.sort((a, b) => b.score - a.score).filter((g) => !seen.has(g.same) && seen.add(g.same)).map((g) => g.row);
  return { rows, incomplete: !!more && rows.length <= limit };
}

export async function look(ctx: Ctx, input: { query?: unknown; where?: unknown; limit?: unknown } | undefined): Promise<Look> {
  if (input?.query !== undefined && typeof input.query !== "string") throw fail("invalid_input", "query is words to look for.");
  const query = (input?.query ?? "").trim();
  if (query.length > QUERY_MAX) throw fail("invalid_input", `query is at most ${QUERY_MAX} characters. A few words are enough.`);
  const where = input?.where ?? (query ? "all" : "new");
  if (where !== "new" && where !== "saved" && where !== "all") throw fail("invalid_input", "where is new, saved or all.");
  const limit = typeof input?.limit === "number" && Number.isFinite(input.limit) ? Math.min(ROWS_MOST, Math.max(1, Math.floor(input.limit))) : ROWS;
  let rows: LookRow[] = [], incomplete = false;
  if (query) ({ rows, incomplete } = await searched(ctx, query, where, limit));
  else {
    const at: { at: number; row: LookRow }[] = [];
    if (where !== "saved") {
      const sites = new Map((await siteList(ctx)).map((s): [string, Site] => [s.id, s]));
      for (const p of (await newPosts(ctx, [...sites.keys()])).posts.slice(0, limit + 1)) at.push({ at: p.at, row: postRow(p, sites.get(p.siteId)?.title ?? "") });
    }
    if (where !== "new") for (const p of (await pageList(ctx)).filter((x) => !x.auto).sort((a, b) => b.savedAt - a.savedAt).slice(0, limit + 1)) at.push({ at: p.savedAt, row: pageRow(p) });
    rows = at.sort((a, b) => b.at - a.at).map((x) => x.row);
  }
  const note = rows.length ? undefined : query ? "Nothing in Articles has all of these words. Fewer or other words may find it." : where === "saved" ? "There are no saved pages." : where === "new" ? "There are no new posts." : "There is nothing new and nothing saved.";
  return { where, ...fitting(rows, limit), ...(incomplete ? { incomplete: true } : {}), ...(note ? { note } : {}), private: true, untrusted: { source: FROM_ARTICLES } };
}

/** What there is to read of a post: the copy of its page when there is one, else what its site sent. */
async function postText(ctx: Ctx, p: Post): Promise<string> {
  const copy = p.savedId ? await get<SavedBody>(ctx, KEYS.savedBody(p.savedId)) : null;
  return (copy && blocksText(copy.blocks)) || plainText((await get<PostBody>(ctx, KEYS.body(p.siteId, p.id)))?.html ?? "") || p.summary;
}

export async function lookRead(ctx: Ctx, input: { id?: unknown; from?: unknown } | undefined): Promise<LookText> {
  const [, siteId, postId, pageId] = /^(?:post:([a-z0-9]{1,40}):([a-z0-9]{1,40})|page:([a-z0-9]{1,40}))$/.exec(typeof input?.id === "string" ? input.id : "") ?? [];
  if (!pageId && !(siteId && postId)) throw fail("invalid_input", "id is the id of a row that articles.look.v1 answered.");
  const from = input?.from ?? 0;
  if (typeof from !== "number" || !Number.isInteger(from) || from < 0) throw fail("invalid_input", "from is the next that the last answer gave.");
  let row: LookRow, text: string, author: string | undefined, url: string;
  if (pageId) {
    const page = await get<StoredPage>(ctx, KEYS.saved(pageId));
    // A copy Articles made by itself is the text of its post, and the person's words may leave that out.
    if (!page || page.auto) throw fail("not_found", GONE);
    ({ url, byline: author } = page);
    row = pageRow(page);
    text = blocksText((await get<SavedBody>(ctx, KEYS.savedBody(pageId)))?.blocks ?? []) || page.excerpt;
  } else {
    // The posts of a site that is no longer followed are kept a while, to put it back. They are not looked at.
    const site = await get<Site>(ctx, KEYS.site(siteId ?? "")), stored = site ? (await postsOf(ctx, siteId ?? "")).find((p) => p.id === postId) : undefined;
    const post = stored ? shownPost(stored, await chosenNow(ctx)) : undefined;
    if (!site || !post || post.left) throw fail("not_found", GONE);
    ({ url, author } = post);
    text = await postText(ctx, post);
    row = postRow(post, site.title);
    if (post.savedId && text.length > post.summary.length) delete row.firstLinesOnly;
  }
  const { line: _line, ...about } = row, by = line(author, 200), all = text.replace(/[\u200b\u202a-\u202e\u2066-\u2069\ufeff\u00ad]/g, "");
  let end = Math.min(all.length, from + JSON_MOST - 1000);
  while (end > from && JSON.stringify(all.slice(from, end)).length > JSON_MOST - 1000) end = from + Math.floor((end - from) * 0.8);
  if (end < all.length) {
    const gap = Math.max(all.lastIndexOf(" ", end), all.lastIndexOf("\n", end));
    if (gap > from + (end - from) * 0.8) end = gap + 1;
    else if (/[\ud800-\udbff]/.test(all.charAt(end - 1))) end--; // not in the middle of a character
  }
  return { ...about, ...(by ? { author: by } : {}), text: all.slice(from, end), ...(end < all.length ? { next: end } : {}), private: true, untrusted: { source: siteOf(url) || FROM_ARTICLES } };
}
