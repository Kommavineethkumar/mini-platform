// Following and unfollowing: the site, its posts, and the hourly check that is there only while something is followed.
import { postsPerWeek } from "./cadence";
import { lookAgain } from "./chosenStore";
import { parseFeed } from "./feed";
import { postsFromPage } from "./pagePosts";
import { ACCEPT_FEED, datesOf } from "./find";
import { NOTHING_FOLLOWED } from "./followed";
import { hash } from "./hash";
import { ask, CANNOT_READ_LETTERS, fail, refusal, SiteProblem, textOfAnswer, type Ctx } from "./net";
import { takePosts } from "./refresh";
import { willChange } from "./search";
import { all, change, del, followedBy, get, KEPT_DAYS, keptSiteKey, PREFIX, set, siteList, syncFresh, type Kept, type StoredSite } from "./store";
import { fold } from "./text";
import { KEYS, LIMITS } from "./types";
import { absolute, addressKey, typedAddress, withoutHash } from "./url";

export const SCHEDULE = "refresh";
export const REFRESH_ACTION = "articles.refresh.v1";
const DAY = 86_400_000;

/** Has the hourly check while a site is followed, and none after the last one goes. One the person switched off stays off. */
export async function syncSchedule(ctx: Ctx, following: boolean): Promise<void> {
  try {
    const there = ((await ctx.cap<{ schedules?: { id: string }[] }>("schedule", "list", {}))?.schedules ?? []).some((s) => s.id === SCHEDULE);
    if (following && !there) await ctx.cap("schedule", "set", { id: SCHEDULE, action: REFRESH_ACTION, input: {}, every: "1h", label: "Look for new posts on the sites you follow" });
    else if (!following && there) await ctx.cap("schedule", "remove", { id: SCHEDULE });
  } catch (e) {
    // Following still works; the sites are then checked when Articles is opened.
    ctx.log?.("schedule not changed", String((e as Error)?.message ?? e));
  }
}

const tooMany = () => fail("conflict", `You follow ${LIMITS.sites} sites, which is the most Articles can keep. Unfollow one first.`);

export async function follow(ctx: Ctx, input: { feed: string; home?: string; title?: string; quiet?: boolean }): Promise<{ site: StoredSite; made: boolean }> {
  const now = Date.now();
  const typed = typeof input.feed === "string" ? typedAddress(input.feed) : undefined;
  if (!typed) throw fail("invalid_input", "This does not look like a web address. Try one like example.com.");
  const feedUrl = withoutHash(typed.url);
  const sites = await siteList(ctx), known = followedBy(sites);
  const same = (url: string) => sites.find((s) => s.id === known.get(addressKey(url)));
  const already = same(feedUrl);
  if (already) return { site: already, made: false };
  if (sites.length >= LIMITS.sites) throw tooMany();

  let answer: Awaited<ReturnType<typeof ask>>, text: string | undefined;
  try {
    answer = await ask(ctx, feedUrl, { accept: ACCEPT_FEED }, 20_000);
    const why = refusal(answer.status);
    if (why) throw new SiteProblem(why);
    text = textOfAnswer(answer);
    if (text === undefined) throw new SiteProblem(CANNOT_READ_LETTERS);
  } catch (e) {
    if (e instanceof SiteProblem) throw fail("upstream_error", `${e.words}${NOTHING_FOLLOWED}`);
    throw e;
  }
  const offered = parseFeed(text, answer.url, now), page = offered ? null : postsFromPage(text, answer.url, { now });
  const feed = offered ?? page;
  if (!feed) throw fail("invalid_input", "There are no posts to follow at this address.");
  const there = same(answer.url);
  if (there) return { site: there, made: false };

  // Unfollowed not long ago: it comes back as it was, with what was read, and only what is new since comes in as new.
  const before = (await all<Kept<StoredSite>>(ctx, PREFIX.keptSite)).find((k) => now - k.value.keptAt <= KEPT_DAYS * DAY && addressKey(k.value.it.feed) === addressKey(feedUrl))?.value.it;
  let id = before?.id ?? `s${hash(addressKey(feedUrl))}`;
  // Its address now belongs to another site we follow, one that has moved since.
  if (!before && (sites.some((s) => s.id === id) || (await get(ctx, keptSiteKey(id))))) id = `s${hash(`${feedUrl}\n${now}`)}`;
  const perWeek = postsPerWeek(datesOf(feed), now);
  const site: StoredSite = {
    id, title: fold(input.title ?? "").slice(0, 120) || before?.title || feed.title, home: absolute(input.home) ?? feed.home, feed: feedUrl, addedAt: now, checkedAt: now, okAt: now, body: hash(text),
    ...(page ? { via: "page", place: page.place } : {}), ...(perWeek !== undefined ? { perWeek } : {}), ...(before?.offline ? { offline: true } : {}),
    ...(answer.headers.etag ? { etag: answer.headers.etag } : {}), ...(answer.headers["last-modified"] ? { lastModified: answer.headers["last-modified"] } : {}),
  };
  await takePosts(ctx, id, feed, { first: true, quiet: input.quiet === true, ...(page ? { page: true } : {}), now });
  if (before) await lookAgain(ctx, id, now);
  let made = true;
  const stored = await change<StoredSite>(ctx, KEYS.site(id), (cur) => { made = !cur; return cur ? undefined : site; });
  await del(ctx, keptSiteKey(id));
  await syncFresh(ctx, [id]);
  await syncSchedule(ctx, true);
  return { site: stored ?? site, made };
}

export async function unfollow(ctx: Ctx, id: string): Promise<StoredSite | null> {
  const site = await get<StoredSite>(ctx, KEYS.site(id));
  if (!site) return null;
  await set(ctx, keptSiteKey(id), { it: site, keptAt: Date.now() } satisfies Kept<StoredSite>);
  await del(ctx, KEYS.site(id));
  await syncFresh(ctx, [id]);
  await syncSchedule(ctx, (await siteList(ctx)).length > 0);
  return site;
}

export async function restoreSite(ctx: Ctx, id: string): Promise<StoredSite> {
  const there = await get<StoredSite>(ctx, KEYS.site(id));
  if (there) return there;
  const kept = await get<Kept<StoredSite>>(ctx, keptSiteKey(id));
  if (!kept || Date.now() - kept.keptAt > KEPT_DAYS * DAY) throw fail("not_found", `This site was unfollowed more than ${KEPT_DAYS} days ago, so it cannot be put back. You can follow it again.`);
  const sites = await siteList(ctx), again = sites.find((s) => addressKey(s.feed) === addressKey(kept.it.feed));
  if (again) return again;
  if (sites.length >= LIMITS.sites) throw tooMany();
  await willChange(ctx, `s:${id}`);
  await lookAgain(ctx, id);
  await set(ctx, KEYS.site(id), kept.it);
  await del(ctx, keptSiteKey(id));
  await syncFresh(ctx, [id]);
  await syncSchedule(ctx, true);
  return kept.it;
}

export async function updateSite(ctx: Ctx, input: { id: string; title?: string; offline?: boolean }): Promise<StoredSite> {
  const title = typeof input.title === "string" ? fold(input.title).slice(0, 120) : undefined;
  if (title === "") throw fail("invalid_input", "Give the site a name.");
  const site = await change<StoredSite>(ctx, KEYS.site(input.id), (cur) => {
    if (!cur) return undefined;
    const { offline, ...rest } = cur;
    const on = typeof input.offline === "boolean" ? input.offline : offline === true;
    return { ...rest, ...(title ? { title } : {}), ...(on ? { offline: true } : {}) };
  });
  if (!site) throw fail("not_found", "You do not follow this site any more.");
  if (title) await syncFresh(ctx, [input.id]);
  return site;
}
