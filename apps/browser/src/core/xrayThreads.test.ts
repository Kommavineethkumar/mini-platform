// X-ray (Labs), threads: the company rows drawn as threads from the page, with which sites a thread's Cut would cut.
import { describe, expect, it } from "vitest";
import { ownersOf } from "./xrayOwners";
import { xrayOf } from "./xray";
import { THREAD_ROW, THREAD_SPAN, THREADS_FIRST, threadCutSites, threadCutTitle, threadLabel, threadPath, threadsLine, threadsMore, threadsOf, threadWidth } from "./xrayThreads";

const o = (origin: string, count: number) => ({ origin, count, failed: 0, kinds: ["script"] });
const rowsFor = (page: string, list: [string, number][]) => ownersOf(xrayOf({ top: `https://${page}`, other: 0, since: 1, complete: true, origins: list.map(([h, n]) => o(`https://${h}`, n)) }), page);

describe("X-ray threads", () => {
  it("draws one thread per company or lone site, busiest first and the page's own company last, with tone and width", () => {
    const yt = threadsOf(rowsFor("youtube.com", [["stats.g.doubleclick.net", 8], ["i.ytimg.com", 40], ["px.unknown.test", 2]]), []);
    expect(yt.threads.map((th) => [th.name, th.tone, th.state])).toEqual([["unknown.test", "other", "live"], ["Google", "own", "live"]]);
    const news = threadsOf(rowsFor("news.test", [["stats.g.doubleclick.net", 8], ["www.google-analytics.com", 2], ["px.unknown.test", 2], ["cdn.jsdelivr.net", 1], ["static.hotjar.com", 3]]), []);
    expect(news.threads.map((th) => [th.name, th.short, th.tone, th.count, th.width])).toEqual([
      ["Google", "ads and more", "tracker", 10, 4],
      ["Hotjar", "session recording", "tracker", 3, 2.5],
      ["unknown.test", "", "other", 2, 2.5],
      ["jsDelivr", "files and code", "other", 1, 2],
    ]);
    expect(news.companies).toBe(3);
    expect(news.total).toBe(4);
    expect(threadsLine(news)).toBe("Threads to 3 companies and 1 other site.");
  });

  it("marks a thread cut when all its sites are, partly cut when some are, and counts only whole cuts", () => {
    const rows = rowsFor("news.test", [["stats.g.doubleclick.net", 8], ["www.google-analytics.com", 2], ["px.unknown.test", 2]]);
    const t = threadsOf(rows, ["doubleclick.net", "unknown.test"]);
    expect(t.threads.map((th) => th.state)).toEqual(["part", "cut"]);
    expect(t.cut).toBe(1);
    expect(threadsLine(t)).toBe("Threads to 1 company and 1 other site. 1 is cut here.");
    expect(threadLabel(t.threads[0])).toBe("Google, ads and more, 2 sites, 10 requests, partly cut here");
    expect(threadLabel(t.threads[1])).toBe("unknown.test, 2 requests, cut here");
  });

  it("draws the first few and folds the rest into one faint row, all on request", () => {
    const rows = rowsFor("a.test", Array.from({ length: THREADS_FIRST + 2 }, (_, i) => [`s${i}.test`, 20 - i] as [string, number]));
    const t = threadsOf(rows, []);
    expect(t.threads).toHaveLength(THREADS_FIRST);
    expect(t.more).toBe(2);
    expect(threadsMore(t)).toBe(`and 2 more, ${14 + 13} requests`);
    expect(threadsOf(rows, [], true).threads).toHaveLength(THREADS_FIRST + 2);
    expect(threadsMore(threadsOf(rows, [], true))).toBe("");
    expect(threadsLine(t)).toBe(`Threads to ${THREADS_FIRST + 2} other sites.`);
    expect(threadsLine(threadsOf([], []))).toBe("No threads to other sites so far");
  });

  it("weighs widths from 1 to 4 px by the busiest thread", () => {
    expect(threadWidth(10, 10)).toBe(4);
    expect(threadWidth(0, 10)).toBe(1);
    expect(threadWidth(1, 100)).toBe(1.5);
    expect(threadWidth(5, 0)).toBe(1);
  });

  it("runs each curve from the middle of the page's side to its own row", () => {
    expect(threadPath(0, 3)).toBe(`M0 ${1.5 * THREAD_ROW} C ${THREAD_SPAN / 2} ${1.5 * THREAD_ROW}, ${THREAD_SPAN / 2} ${0.5 * THREAD_ROW}, ${THREAD_SPAN} ${0.5 * THREAD_ROW}`);
    expect(threadPath(2, 3).endsWith(`${THREAD_SPAN} ${2.5 * THREAD_ROW}`)).toBe(true);
  });

  it("never cuts the page's own site or company, a site already cut, or one let through here", () => {
    const rows = rowsFor("news.test", [["stats.g.doubleclick.net", 8], ["www.google-analytics.com", 2], ["www.googletagmanager.com", 1]]);
    const [google] = threadsOf(rows, []).threads;
    expect(threadCutSites(google, "news.test", [])).toEqual(["doubleclick.net", "google-analytics.com", "googletagmanager.com"]);
    expect(threadCutSites(google, "news.test", ["doubleclick.net"], ["googletagmanager.com"])).toEqual(["google-analytics.com"]);
    expect(threadCutSites(google, "", [])).toEqual([]);
    const yt = threadsOf(rowsFor("youtube.com", [["i.ytimg.com", 4]]), []).threads[0];
    expect(yt.tone).toBe("own");
    expect(threadCutSites(yt, "youtube.com", [])).toEqual([]);
    expect(threadCutTitle(google, ["doubleclick.net", "google-analytics.com"], "news.test")).toBe("Pages of news.test load nothing more from doubleclick.net and google-analytics.com.");
    const lone = threadsOf(rowsFor("news.test", [["px.unknown.test", 2]]), []).threads[0];
    expect(threadCutTitle(lone, ["unknown.test"], "news.test")).toBe("Pages of news.test load nothing more from unknown.test. Mini doesn't know what this site is for, so this may break the page.");
  });
});
