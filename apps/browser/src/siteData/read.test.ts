import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bring, forgetSites } from "./bring";
import { findSets } from "./core/find";
import { lookOf } from "./core/check";
import type { Kept } from "./core/types";
import { books, next, rates, scores, shop, stories, TEAMS } from "./core/pages.fixture";
import { keptAfter, readNow, type Subject } from "./read";
import { web } from "./site.fixture";

const PAGE = "https://site.example/page", API = "https://api.site.example/v1/live";
beforeEach(() => { forgetSites(); vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** Lets the clock run while something waits. */
async function quick<T>(p: Promise<T>): Promise<T> {
  let done = false;
  p.then(() => { done = true; }, () => { done = true; });
  while (!done) await vi.advanceTimersByTimeAsync(250);
  return p;
}
/** Learn the best set of a page, as a person who takes the first offer. */
async function learn(w: ReturnType<typeof web>, deep = false, at = 0): Promise<{ s: Subject; kept: Kept }> {
  const b = await quick(bring(w.site, PAGE, deep, (x) => findSets(x).length > 0));
  if (!b.ok) throw new Error(b.problem);
  const set = findSets(b.brought)[at];
  if (!set) throw new Error("nothing found");
  const s: Subject = { name: set.name, page: PAGE, ways: set.ways, fields: set.fields, inputs: [], look: lookOf(set.rows, set.fields), every: 5, ...(set.one ? { one: true } : {}) };
  return { s, kept: { rows: set.rows, at: Date.now(), changedAt: Date.now(), way: (set.ways[0] as (typeof set.ways)[number]).from } };
}
const reread = (w: ReturnType<typeof web>, l: { s: Subject; kept: Kept }) => quick(readNow(w.site, l.s, {}, l.kept));

describe("reading a source again", () => {
  it("asks for the page once and answers with its rows as they are now", async () => {
    const w = web({ [PAGE]: books() }), l = await learn(w);
    w.pages[PAGE] = books(20, "price_color", (i) => `£${30 + i}.00`);
    w.asked.length = 0;
    const r = await reread(w, l);
    expect(r).toMatchObject({ ok: true, way: "list", same: false });
    expect(r.ok && r.rows[0]).toMatchObject({ price: 30 });
    expect(w.asked).toEqual([PAGE]);
    expect(w.opened).toEqual([]);
  });

  it("asks only for the site's own data once it has seen where the page gets it, and never opens the page again", async () => {
    const body = JSON.stringify({ matches: TEAMS });
    const w = web({ [PAGE]: { body: "<html lang=en><title>Live</title><body><div id=app></div></body></html>", drawn: scores(), asks: ["https://www.google-analytics.com/collect?x=1", `${API}?league=1`, `${API}?access_token=abc`] }, [`${API}?league=1`]: body });
    const l = await learn(w);
    expect(l.s.ways.map((x) => x.from)).toEqual(["json", "list"]);
    expect(w.asked.some((u) => /google|token/.test(u))).toBe(false);
    w.asked.length = 0; w.opened.length = 0;
    w.pages[`${API}?league=1`] = JSON.stringify({ matches: TEAMS.map((t) => ({ ...t, home: { ...t.home, score: t.home.score + 4 } })) });
    const r = await reread(w, l);
    expect(r).toMatchObject({ ok: true, way: "json" });
    expect(r.ok && r.rows[0]).toMatchObject({ home_name: "Chennai", home_score: 186 });
    expect(w.asked).toEqual([`${API}?league=1`]);
    expect(w.opened).toEqual([]);
  });

  it("falls back to the next way when the lightest one is gone", async () => {
    const w = web({ [PAGE]: { body: next() } }), l = await learn(w);
    expect(l.s.ways.map((x) => x.from)).toEqual(["inside", "list"]);
    w.pages[PAGE] = next().replace(/<script[^>]*__NEXT_DATA__[\s\S]*?<\/script>/, "");
    expect(await reread(w, l)).toMatchObject({ ok: true, way: "list" });
  });

  it("hears \"nothing is different\" without the page", async () => {
    const w = web({ [PAGE]: { body: rates(), headers: { etag: 'W/"1"' } } }), l = await learn(w), first = await reread(w, l);
    const kept = keptAfter(l.s, l.kept, first, Date.now());
    const r = await quick(readNow(w.site, l.s, {}, kept));
    expect(r).toMatchObject({ ok: true, same: true, bytes: 0 });
    expect(keptAfter(l.s, kept, r, Date.now() + 5)).toMatchObject({ etag: 'W/"1"', changedAt: kept?.changedAt });
  });
});

describe("when the site changes", () => {
  it("finds the same list in new markup, by its rows, and says so", async () => {
    const w = web({ [PAGE]: books() }), l = await learn(w);
    // Another class on everything, a wrapper less, and every price moved a little.
    w.pages[PAGE] = books(20, "x", (i) => `£${(20.5 + i * 1.37).toFixed(2)}`).replace(/<ol class="row">/, '<div class="grid">').replace("</ol>", "</div>").replace(/<li class="col-xs-6"><article class="product_pod">/g, '<div class="card">').replace(/<\/article><\/li>/g, "</div>").replace(/product_price/g, "cost");
    const r = await reread(w, l);
    expect(r).toMatchObject({ ok: true, mended: { ways: [{ from: "list" }] } });
    expect(r.ok && r.rows[1]).toEqual({ name: "Book number B1", link: "https://site.example/book/1", price: 21.87 });
    if (!r.ok || !r.mended) return;
    expect(await quick(readNow(w.site, { ...l.s, ...r.mended }, {}, keptAfter(l.s, l.kept, r, Date.now())))).toMatchObject({ ok: true, same: true });
  });

  it("follows a column that was moved and one that was added", async () => {
    const w = web({ [PAGE]: rates() }), l = await learn(w);
    w.pages[PAGE] = rates([["1", "Indian rupee", "84.99", "+0.10%"], ["2", "Euro", "0.9231", "-0.05%"], ["3", "Pound", "0.7912", "+0.01%"], ["4", "Yen", "151.20", "-0.40%"], ["5", "Dirham", "3.6725", "0.00%"]], ["#", "Currency", "Rate", "Change", "Updated"]);
    const r = await reread(w, l);
    expect(r.ok && r.rows[0]).toMatchObject({ currency: "Indian rupee", rate: 84.99, change: 0.1 });
  });

  it("gives no rows, and the reason, rather than wrong ones", async () => {
    const w = web({ [PAGE]: books() }), l = await learn(w);
    // Another list with the very same look: other things, and words where the prices stood.
    w.pages[PAGE] = books(20, "price_color", () => "Sold out");
    expect(await reread(w, l)).toMatchObject({ ok: false, problem: "site_changed" });
    w.pages[PAGE] = "<html><body><h1>We moved</h1><p>Our shop has a new home. Thank you for all these years, and see you there soon. This page will be gone in a month, so save it while you can, and write to us with any question that you may have.</p></body></html>";
    expect(await reread(w, l)).toMatchObject({ ok: false, problem: "site_changed" });
  });

  it("does not take one currency for another", async () => {
    const w = web({ [PAGE]: books() }), l = await learn(w);
    w.pages[PAGE] = books(20, "price_color", (i) => `€${(20 + i * 1.37).toFixed(2)}`);
    expect(await reread(w, l)).toMatchObject({ ok: false, problem: "other_money" });
  });

  it("does not take half a list for the list", async () => {
    const w = web({ [PAGE]: books(60) }), l = await learn(w);
    w.pages[PAGE] = books(6);
    expect((await reread(w, l)).ok).toBe(false);
  });
});

describe("as a polite visitor", () => {
  it("leaves a page alone that the site asks programs to stay away from, unless the person presses", async () => {
    const w = web({ [PAGE]: books(), "https://site.example/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /page\n" } });
    w.site.byPerson = true;
    const l = await learn(w);
    w.site.byPerson = false;
    w.asked.length = 0;
    expect(await reread(w, l)).toMatchObject({ ok: false, problem: "only_you" });
    expect(w.asked).not.toContain(PAGE);
  });

  it("stops at a check and at \"slow down\", and does not try to get in another way", async () => {
    const w = web({ [PAGE]: books() }), l = await learn(w);
    w.pages[PAGE] = { status: 403, body: "<title>Just a moment...</title><p>Verify you are human</p><script src='https://challenges.cloudflare.com/turnstile/v0/api.js'></script>" };
    expect(await reread(w, l)).toMatchObject({ ok: false, problem: "human_check" });
    w.pages[PAGE] = { status: 429, body: "", headers: { "retry-after": "3600" } };
    const r = await reread(w, l), now = Date.now();
    expect(r).toMatchObject({ ok: false, problem: "slow_down", retryAfter: 3_600_000 });
    expect(keptAfter(l.s, l.kept, r, now)?.problem?.next).toBeGreaterThanOrEqual(now + 3_600_000);
    expect(w.opened).toEqual([]);
  });

  it("keeps the last good rows beside the reason, and asks less and less often", async () => {
    const w = web({ [PAGE]: shop() }), l = await learn(w), now = Date.now();
    w.pages[PAGE] = { status: 503, body: "" };
    const a = keptAfter(l.s, l.kept, await reread(w, l), now), b = keptAfter(l.s, a, await reread(w, l), now);
    expect(a?.rows).toEqual(l.kept.rows);
    expect(b?.problem).toMatchObject({ code: "site_error", n: 2, since: a?.problem?.since });
    expect((b?.problem?.next ?? 0) >= (a?.problem?.next ?? 0)).toBe(true);
  });

  it("does not open pages where there is no window, and says that", async () => {
    const w = web({ [PAGE]: { body: "<div id=app></div>", drawn: scores() } }, false);
    expect(await quick(bring(w.site, PAGE, false, () => false))).toMatchObject({ ok: false });
    expect(await quick(bring(web({ "https://b.example/feed": stories() }).site, "https://b.example/feed", false, () => true))).toMatchObject({ ok: true, drawn: false });
  });
});
