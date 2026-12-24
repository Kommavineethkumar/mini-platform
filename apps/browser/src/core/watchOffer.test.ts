// When Mini offers to watch a page: what counts as coming back to check, what people open for pleasure, and how seldom it asks.
import { describe, expect, it } from "vitest";
import { NO_OFFERS, parseOffers, saidYes, withOffersOn } from "./cardOffer";
import type { HistoryEntry } from "./types";
import { WATCH_WORDS, checksOf, isFrontPage, isPastime, keepsChecking, mayAskWatch, mayWatchOffer, watchAsked, watchRefused, whyWatch, type PageFacts } from "./watchOffer";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const NOW = new Date(2026, 11, 24, 18).getTime();
const RESULTS = "https://exams.example/results/2026?roll=12";
const visit = (url: string, ago: number, more: Partial<HistoryEntry> = {}): HistoryEntry => ({ url, title: "", visitedAt: NOW - ago, by: "you", ...more });
/** Oldest first, as History keeps them. */
const list = (...rows: HistoryEntry[]) => rows.sort((a, b) => a.visitedAt - b.visitedAt);
const checks = (rows: HistoryEntry[], url = RESULTS, profile?: string) => checksOf(rows, { url, ...(profile ? { profile } : {}) }, NOW);
const PLAIN: PageFacts = { kind: "plain", signIn: false, signedIn: false, busy: false };
const why = (rows: HistoryEntry[], facts: Partial<PageFacts> = {}, url = RESULTS) => whyWatch(url, { ...PLAIN, ...facts }, checks(rows, url));
const often = (url = RESULTS) => list(visit(url, 6 * HOUR), visit(url, 3 * HOUR));

describe("coming back to check", () => {
  it("offers at the third separate visit in a day, and not at the second", () => {
    expect(why(list(visit(RESULTS, 3 * HOUR)))).toBeNull();
    expect(why(often())).toBe("checking");
  });
  it("counts going back and forth between tabs as one visit", () => {
    expect(checks(list(...[0, 4, 8, 12, 16].map((m) => visit(RESULTS, m * MIN)))).today).toBe(1);
  });
  it("offers for four days when one of them had more than one visit, or the page is about one thing", () => {
    const daily = list(...[1, 2, 3].map((d) => visit(RESULTS, d * DAY)));
    expect(why(daily)).toBeNull();
    expect(why(daily, { kind: "thing" })).toBe("checking");
    expect(why(list(...daily, visit(RESULTS, 2 * DAY + 5 * HOUR)))).toBe("checking");
  });
  it("forgets what is older than two weeks", () => {
    expect(checks(list(...[15, 16, 17].map((d) => visit(RESULTS, d * DAY)))).days).toBe(1);
  });
  it("counts only the person's own visits in this profile", () => {
    const rows = list(visit(RESULTS, 6 * HOUR, { by: "agent" }), visit(RESULTS, 3 * HOUR, { profile: "project-a" }));
    expect(checks(rows).today).toBe(1);
    expect(checks(rows, RESULTS, "project-a").today).toBe(2);
  });
  it("starts over when History is cleared: there is nothing else to go by", () => {
    expect(why(often())).toBe("checking");
    expect(why([])).toBeNull();
  });
});

describe("what people open for pleasure", () => {
  it("never offers for a front page, however often it is opened", () => {
    for (const url of ["https://paper.example/", "https://paper.example", "https://paper.example/en-gb/", "https://paper.example/de/home", "https://paper.example/index.html"]) {
      expect(isFrontPage(url), url).toBe(true);
      expect(why(often(url), {}, url), url).toBeNull();
    }
    for (const url of [RESULTS, "https://shop.example/?product=9", "https://shop.example/lamp"]) expect(isFrontPage(url), url).toBe(false);
  });
  it("never offers for news, weather, scores and daily games, by their address", () => {
    for (const url of ["https://paper.example/news/world", "https://weather.example/london", "https://site.example/games/wordle", "https://a.example/horoscope/leo", "https://x.example/r/pics/feed"]) {
      expect(isPastime(url), url).toBe(true);
      expect(why(often(url), {}, url), url).toBeNull();
    }
    for (const url of [RESULTS, "https://shop.example/newspaper-rack", "https://city.example/gameshow-tickets"]) expect(isPastime(url), url).toBe(false);
  });
  it("never offers for a list, an article, a video or a game", () => {
    for (const kind of ["feed", "reading", "play"] as const) expect(why(often(), { kind }), kind).toBeNull();
  });
  it("never offers where the visits lead on to more of the site: that is reading", () => {
    const forum = "https://forum.example/board/12";
    const rows = list(...[9, 6, 3].flatMap((h) => [visit(forum, h * HOUR), visit(`https://forum.example/thread/${h}`, h * HOUR - 2 * MIN)]));
    expect(checks(rows, forum).led).toBe(1);
    expect(why(rows, {}, forum)).toBeNull();
    // Going on to another site, or much later, is leaving.
    const left = list(...[6, 3].flatMap((h) => [visit(RESULTS, h * HOUR), visit("https://mail.example/a", h * HOUR - MIN), visit("https://exams.example/help", h * HOUR - 30 * MIN)]));
    expect(checks(left).led).toBe(0);
  });
  it("does not hold the visit going on now against the page", () => {
    expect(checks(list(...often(), visit(RESULTS, MIN))).led).toBe(0);
  });
});

describe("sold out and not open yet", () => {
  it("offers at the first visit, on a front page too", () => {
    expect(why([], { kind: "thing", waiting: "soldout" })).toBe("soldout");
    expect(why([], { waiting: "notyet" }, "https://festival.example/")).toBe("notyet");
  });
  it("says nothing in a list, on a page that asks for a password, or while the person types or watches", () => {
    for (const f of [{ kind: "feed" }, { signIn: true }, { busy: true }] as const) expect(why([], { waiting: "soldout", ...f })).toBeNull();
  });
  it("offers to somebody signed in only for a page about one thing, which a watch sees the same", () => {
    expect(why([], { waiting: "soldout", signedIn: true })).toBeNull();
    expect(why(often(), { signedIn: true })).toBeNull();
    expect(why([], { waiting: "soldout", signedIn: true, kind: "thing" })).toBe("soldout");
  });
});

it("never looks at a private or an agent's tab, an account page, or a never-store site", () => {
  expect(mayWatchOffer({ url: RESULTS }, [])).toBe(true);
  expect(mayWatchOffer(null, [])).toBe(false);
  expect(mayWatchOffer({ url: RESULTS }, ["exams.example"])).toBe(false);
  for (const more of [{ private: true }, { agent: {} }, { sleeping: true }]) expect(mayWatchOffer({ url: RESULTS, ...more }, [])).toBe(false);
  for (const url of ["mini://newtab", "file:///a", "https://mail.google.com/mail", "https://netbank.example/a", "https://mychart.example.org/x", "https://shop.example/account/orders", "https://login.example/"]) expect(mayWatchOffer({ url }, []), url).toBe(false);
});

describe("how seldom", () => {
  const M = "0123456789abcdef", N = "fedcba9876543210";
  it("asks once a day at most, and waits longer the more offers nobody took", () => {
    let s = NO_OFFERS, at = NOW;
    expect(mayAskWatch(s, M, at)).toBe(true);
    for (const days of [1, 2, 7, 30, 90, 90]) {
      s = watchAsked(s, M, at);
      expect(mayAskWatch(s, N, at + days * DAY - 1), `${days} days`).toBe(false);
      expect(mayAskWatch(s, N, at + days * DAY), `${days} days`).toBe(true);
      at += days * DAY;
    }
    expect(mayAskWatch(saidYes(s), N, at)).toBe(true);
    expect(mayAskWatch(watchAsked(saidYes(s), M, at), N, at + DAY)).toBe(true);
  });
  it("shares its day with a card Mini suggests", () => {
    expect(mayAskWatch(NO_OFFERS, M, NOW, NOW - HOUR)).toBe(false);
    expect(mayAskWatch(NO_OFFERS, M, NOW, NOW - DAY)).toBe(true);
  });
  it("leaves a page alone for a month without an answer, and for good after a no, also when it is read back", () => {
    const later = (s: typeof NO_OFFERS) => ({ ...parseOffers(JSON.parse(JSON.stringify(s))), noes: 0, last: 0 });
    expect(mayAskWatch(later(watchAsked(NO_OFFERS, M, NOW)), M, NOW + 29 * DAY)).toBe(false);
    expect(mayAskWatch(later(watchAsked(NO_OFFERS, M, NOW)), M, NOW + 30 * DAY)).toBe(true);
    const no = later(watchRefused(watchAsked(NO_OFFERS, M, NOW), M, NOW));
    expect(mayAskWatch(no, M, NOW + 3650 * DAY)).toBe(false);
    expect(mayAskWatch(no, N, NOW + DAY)).toBe(true);
  });
  it("keeps a no longer than a page that was only left alone, when there are too many", () => {
    let s = watchRefused(NO_OFFERS, M, NOW);
    for (let i = 0; i < 300; i++) s = watchAsked(s, i.toString(16).padStart(16, "0"), NOW);
    expect(s.skip.length).toBe(200);
    expect(mayAskWatch({ ...s, last: 0, noes: 0 }, M, NOW)).toBe(false);
  });
  it("asks about nothing once it is off", () => {
    expect(mayAskWatch(withOffersOn(NO_OFFERS, false), M, NOW)).toBe(false);
  });
});

it("never tells the person how often they were here", () => {
  for (const w of Object.values(WATCH_WORDS)) expect(`${w.ask} ${w.why}`).not.toMatch(/\d|times today|days|noticed you/i);
});
