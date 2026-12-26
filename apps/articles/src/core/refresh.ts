// Asking sites for new posts, gently: only what changed, a few at a time, not a site that was just asked, and one that fails less and
// less often. What a person marked and named stays theirs whatever a site sends.
import { postsPerWeek } from "./cadence";
import { describePost, parseFeed, type ParsedFeed, type PostText } from "./feed";
import { ACCEPT_FEED, datesOf } from "./find";
import { hash } from "./hash";
import { ACCEPT_PAGE, LOST_AFTER, pageNews, pageRest } from "./pageCheck";
import { postsFromPage } from "./pagePosts";
import { samePlays } from "./playsIn";
import { willChange } from "./search";
import { caughtBy, inReach } from "./chosen";
import { hitsIn, Tally } from "./chosenStore";
import { ask, CANNOT_READ_LETTERS, NO_POSTS, PAGE_CHANGED, refusal, SiteProblem, textOfAnswer, type Ctx } from "./net";
import { change, chosenNow, deletePosts, set, siteList, syncFresh, type StoredPost, type StoredSite } from "./store";
import { KEYS, LIMITS } from "./types";
import { addressKey } from "./url";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** A site asked less than this ago is left alone, so opening Articles and the hourly check do not both ask. */
const REST = 30 * MINUTE;
const AT_ONCE = 4;
/** How long one site may take. */
const WAIT = 20_000;
/** No new site is started with less than this left of the call: one request, and time to write what it brought. */
const LAST_START = WAIT + 5_000;
/** Checks in a row that end at the same other address before we ask there directly. The host does not say whether a site moved for good
 * or only for now, and a move that lasts this long is one. */
const MOVED_AFTER = 5;
/** Posts of a site that come in as new when it is followed. The rest was there already. */
export const NEW_ON_FOLLOW = 3;
/** When a person brings many sites at once, each has at most its newest post under New, and only one this fresh. */
export const FRESH_ON_BRING = 2 * DAY;

/**
 * Puts what a site sent now into what is kept of it: new posts, edited ones, and none twice. Writes the texts of the newest posts and
 * lets go of those that fell out of reach. Answers how many posts are new to us.
 *
 * What of it is under New: on following, the three newest (`quiet`: the newest, when it is from the last two days). Later, what was published in the last LIMITS.newDays days. When Mini was
 * closed for longer than that, the three newest of what it missed; the rest waits under its site.
 */
export async function takePosts(ctx: Ctx, siteId: string, feed: ParsedFeed, o: { first: boolean; quiet?: boolean; /** Found on the site's page, not in a feed. */ page?: boolean; okAt?: number; now: number }): Promise<number> {
  const { now } = o;
  const texts = new Map<string, PostText>();
  const describe = (p: ParsedFeed["posts"][number]) => { const known = texts.get(p.id); if (known) return known; const t = describePost(p); texts.set(p.id, t); return t; };
  const addresses = feed.posts.map((p) => addressKey(p.url)), ownAddresses = new Set(addresses).size === addresses.length;
  let added = 0, dropped: string[] = [], tally = new Tally();
  await change<StoredPost[]>(ctx, KEYS.posts(siteId), async (stored) => {
    const cur = Array.isArray(stored) ? stored : [];
    const byId = new Map(cur.map((p) => [p.id, p]));
    // A site that renumbers its posts still has them at the same addresses.
    const byAddress = new Map(ownAddresses ? cur.map((p) => [addressKey(p.url), p]) : []);
    const full = cur.length >= LIMITS.postsPerSite, oldest = cur[cur.length - 1]?.at ?? 0;
    const news = o.page && !o.first ? pageNews(feed.posts, cur, o) : undefined;
    const next = new Map(byId), bodies = new Map<string, PostText>(), chosen = await chosenNow(ctx);
    let relabelled = false;
    added = 0;
    tally = new Tally();
    /** The post with the words it mentions, each counted the first time. */
    const withHits = (p: StoredPost, html: string): StoredPost => {
      const { hits: before = [], ...rest } = p, hits = inReach(p, now) ? hitsIn(chosen, p, html) : [];
      tally.add(caughtBy(chosen, siteId, hits.filter((h) => !before.includes(h))), p.seenAt);
      return hits.length ? { ...rest, hits } : rest;
    };
    let unseen = 0;
    feed.posts.forEach((p, i) => {
      const known = byId.get(p.id) ?? byAddress.get(addressKey(p.url)) ?? news?.moved.get(p.id);
      if (known) {
        // One kept before posts to watch or to hear were told apart is read again as what it is. It stays read, and is not new.
        const same = known.stamp === p.stamp && !news?.moved.has(p.id) && known.plays?.kind === p.plays?.kind;
        if (same && (known.topics ?? []).join("\n") === (p.topics ?? []).join("\n") && samePlays(known.plays, p.plays) && known.picture === p.picture) return;
        const { topics: _topics, plays: _plays, picture: _picture, ...unlabelled } = known, topics = { ...(p.topics ? { topics: p.topics } : {}), ...(p.plays ? { plays: p.plays } : {}), ...(p.picture ? { picture: p.picture } : {}) };
        if (same) { relabelled = true; next.set(known.id, withHits({ ...unlabelled, ...topics }, p.html)); return; }
        const t = describe(p);
        const { partial: _partial, author: _author, ...rest } = unlabelled;
        next.set(known.id, withHits({ ...rest, ...topics, title: t.title, url: p.url, ...(p.author ? { author: p.author } : {}), summary: t.summary, words: t.words, ...(t.partial ? { partial: true } : {}), stamp: p.stamp }, p.html));
        bodies.set(known.id, t);
        return;
      }
      // Without a date: when we first saw it, in the site's order.
      const at = p.at ?? now - i * 1000;
      if (full && at <= oldest) return; // it was here once, and made room for newer ones
      const rank = unseen++;
      const recent = news?.quiet.has(p.id) ? false : o.first ? (o.quiet ? rank === 0 && p.at !== undefined && now - p.at <= FRESH_ON_BRING : rank < NEW_ON_FOLLOW) : now - at <= LIMITS.newDays * DAY || (at > (o.okAt ?? 0) && rank < NEW_ON_FOLLOW);
      const t = describe(p);
      next.set(p.id, withHits({ id: p.id, siteId, ...(p.topics ? { topics: p.topics } : {}), ...(p.plays ? { plays: p.plays } : {}), ...(p.picture ? { picture: p.picture } : {}), title: t.title, url: p.url, ...(p.author ? { author: p.author } : {}), at, seenAt: now, summary: t.summary, words: t.words, ...(t.partial ? { partial: true } : {}), ...(o.page ? { bare: true } : {}), ...(recent ? {} : { old: true }), stamp: p.stamp }, p.html));
      bodies.set(p.id, t);
      if (!news?.quiet.has(p.id)) added++;
    });
    if (!bodies.size && !relabelled) { dropped = []; return stored === null ? [] : undefined; }
    const newest = (a: StoredPost, b: StoredPost) => b.at - a.at;
    let list = [...next.values()].sort(newest);
    // What still stands on a page stays, however old: let go of, it would come back as new.
    if (o.page && list.length > LIMITS.postsPerSite) { const here = new Set(feed.posts.map((p) => p.id)); list = [...list.filter((p) => here.has(p.id)), ...list.filter((p) => !here.has(p.id))]; }
    list = list.slice(0, LIMITS.postsPerSite).sort(newest);
    const kept = new Set(list.slice(0, LIMITS.bodiesPerSite).map((p) => p.id));
    // The texts go in before the list that names them, so a call cut off here is made good by the next check.
    const write = [...bodies].filter(([id, t]) => kept.has(id) && t.html);
    await willChange(ctx, `s:${siteId}`, write.map(([id]) => id));
    for (let i = 0; i < write.length; i += AT_ONCE) {
      await Promise.all(write.slice(i, i + AT_ONCE).map(([id, t]) => set(ctx, KEYS.body(siteId, id), { html: t.html, ...(t.cut ? { cut: true } : {}) })));
    }
    dropped = cur.slice(0, LIMITS.bodiesPerSite).map((p) => p.id).filter((id) => !kept.has(id));
    return list;
  });
  if (dropped.length) await deletePosts(ctx, siteId, dropped);
  await tally.write(ctx, now);
  return added;
}

/** The next address to ask: where a site keeps sending us. A move from http to https on the same page is taken at once. */
function movedTo(site: StoredSite, answered: string): Pick<StoredSite, "feed" | "moved"> {
  if (answered === site.feed) return { feed: site.feed };
  if (answered.startsWith("https:") && answered === site.feed.replace(/^http:/, "https:")) return { feed: answered };
  const times = site.moved?.to === answered ? site.moved.times + 1 : 1;
  return times >= MOVED_AFTER ? { feed: answered } : { feed: site.feed, moved: { to: answered, times } };
}

const retryAfter = (h: string | undefined): number => { const s = Number(h); return Number.isFinite(s) && s > 0 ? Math.min(s * 1000, DAY) : 0; };

/** Asks one site. Never throws for what is wrong with the site: that is written down in words, and it is asked less often. */
export async function checkSite(ctx: Ctx, site: StoredSite, now: number): Promise<{ added: number; problem?: string }> {
  const page = site.via === "page";
  const headers: Record<string, string> = { accept: page ? ACCEPT_PAGE : ACCEPT_FEED };
  if (site.etag) headers["if-none-match"] = site.etag;
  if (site.lastModified) headers["if-modified-since"] = site.lastModified;
  let wait = 0;
  try {
    const answer = await ask(ctx, site.feed, headers, WAIT);
    let fresh: Partial<StoredSite> = {}, added = 0;
    if (answer.status !== 304) {
      const why = refusal(answer.status);
      if (why) {
        // Closed for good, or asked for more time: then once a day is enough.
        wait = answer.status === 410 ? DAY : retryAfter(answer.headers["retry-after"]);
        throw new SiteProblem(why);
      }
      const text = textOfAnswer(answer);
      if (text === undefined) throw new SiteProblem(CANNOT_READ_LETTERS);
      const body = hash(text);
      if (body !== site.body) {
        const listed = page ? postsFromPage(text, answer.url, { now, ...(site.place !== undefined ? { place: site.place } : {}) }) : null;
        const feed = page ? listed : parseFeed(text, answer.url, now);
        if (!feed) throw new SiteProblem(page ? PAGE_CHANGED : NO_POSTS);
        added = await takePosts(ctx, site.id, feed, { first: false, ...(page ? { page } : {}), ...(site.okAt !== undefined ? { okAt: site.okAt } : {}), now });
        const perWeek = postsPerWeek(datesOf(feed), now);
        fresh = { ...(perWeek !== undefined ? { perWeek } : {}), ...(listed ? { place: listed.place } : {}), ...(listed && added ? { newAt: now } : {}), body };
      }
      fresh = { ...fresh, ...movedTo(site, answer.url), etag: answer.headers.etag, lastModified: answer.headers["last-modified"] };
    }
    await change<StoredSite>(ctx, KEYS.site(site.id), (cur) => {
      if (!cur) return undefined; // unfollowed meanwhile
      const { problem: _problem, fails: _fails, nextAt: _nextAt, lost: _lost, moved, ...rest } = cur;
      const next: StoredSite = { ...rest, ...(moved && answer.status === 304 ? { moved } : {}), ...fresh, checkedAt: now, okAt: now };
      for (const key of ["etag", "lastModified", "moved"] as const) if (next[key] === undefined) delete next[key];
      if (page) next.nextAt = now + pageRest(next, now);
      return next;
    });
    return { added };
  } catch (e) {
    if (!(e instanceof SiteProblem)) throw e;
    let told = true;
    await change<StoredSite>(ctx, KEYS.site(site.id), (cur) => {
      if (!cur) return undefined;
      const lost = e.words === PAGE_CHANGED ? (cur.lost ?? 0) + 1 : cur.lost;
      told = e.words !== PAGE_CHANGED || (lost ?? 0) >= LOST_AFTER;
      if (!told) {
        // It answered, with a page that lists nothing. That may pass, so nothing is said yet.
        const { problem: _problem, fails: _fails, ...rest } = cur;
        return { ...rest, checkedAt: now, ...(lost ? { lost } : {}), nextAt: now + HOUR };
      }
      const fails = (cur.fails ?? 0) + 1;
      // One hour, two, four, up to a day.
      return { ...cur, checkedAt: now, problem: e.words, fails, ...(lost ? { lost } : {}), nextAt: now + Math.min(DAY, Math.max(wait, HOUR * 2 ** Math.min(fails - 1, 5))) };
    });
    return { added: 0, ...(told ? { problem: e.words } : {}) };
  }
}

/** Is it time to ask? A little early counts, because the hourly check never comes at exactly the hour. */
export const isDue = (s: StoredSite, now: number): boolean => now >= (s.nextAt ?? 0) - 5 * MINUTE && !(s.checkedAt !== undefined && now - s.checkedAt >= 0 && now - s.checkedAt < REST);

/** Checks the sites that are due (`force`: all of them; `id`: that one), the ones waiting longest first, until time runs out. */
export async function refresh(ctx: Ctx, o: { id?: string; force?: boolean }): Promise<{ checked: number; added: number; failed: { id: string; title: string; problem: string }[] }> {
  const now = Date.now();
  const sites = (await siteList(ctx)).filter((s) => (o.id !== undefined ? s.id === o.id : o.force === true || isDue(s, now))).sort((a, b) => (a.checkedAt ?? 0) - (b.checkedAt ?? 0));
  const out = { checked: 0, added: 0, failed: [] as { id: string; title: string; problem: string }[] };
  const touched: string[] = [];
  const queue = [...sites];
  let stopped: unknown;
  const work = async () => {
    for (let site = queue.shift(); site; site = queue.shift()) {
      // The rest is due again next time, and comes first then.
      if (stopped !== undefined || (ctx.deadlineAt !== undefined && ctx.deadlineAt - Date.now() < LAST_START)) return;
      try {
        const r = await checkSite(ctx, site, Date.now());
        out.checked++;
        out.added += r.added;
        if (r.added) touched.push(site.id);
        if (r.problem) out.failed.push({ id: site.id, title: site.title, problem: r.problem });
      } catch (e) { stopped = e ?? new Error("stopped"); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, work));
  if (touched.length) await syncFresh(ctx, touched);
  if (stopped !== undefined) throw stopped;
  return out;
}
