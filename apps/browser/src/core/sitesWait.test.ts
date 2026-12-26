import { describe, expect, it } from "vitest";
import { ANYWAY_MIN, backTo, nextChange, openAnyway, parseBlock, parseOpened, siteWaiting, waitOf, withSpot, type Block, type Opened, type Spot, type Wait } from "./sitesWait";

const MIN = 60_000;
const T = new Date(2026, 11, 24, 23, 50).getTime();
const block: Block = { startedAt: T, until: T + 25 * MIN, title: "Write the plan", sites: ["youtube.com", "news.example", "localhost:4100", "bücher.example"] };
/** The wait of a page that must wait. */
const wait = (url: string, opened: Opened | null, at: number, b = block): Wait => { const w = waitOf({ url }, b, opened, at); if (!w) throw new Error(`${url} does not wait`); return w; };
const tab = (url: string, over = {}) => ({ url, ...over });

describe("which site a page belongs to", () => {
  it.each([
    ["https://youtube.com/", "youtube.com"], ["https://www.youtube.com/watch?v=1", "youtube.com"], ["https://m.youtube.com", "youtube.com"],
    ["http://YouTube.COM./feed", "youtube.com"], ["https://youtube.com:8443/", "youtube.com"], ["https://a.b.news.example/x", "news.example"],
    ["http://localhost:4100/page", "localhost:4100"], ["https://xn--bcher-kva.example/", "bücher.example"], ["https://www.bücher.example/", "bücher.example"],
  ])("%s waits as %s", (url, site) => { expect(siteWaiting(block.sites, url)).toBe(site); });

  it.each([
    "https://notyoutube.com/", "https://youtube.com.evil.example/", "https://youtube.co/", "https://example/?u=youtube.com", "https://youtube.com@other.example/",
    "http://localhost:4101/", "http://localhost/", "http://127.0.0.1:4100/", "https://yоutube.com/", "mini://newtab", "about:blank", "file:///youtube.com", "nonsense", "",
  ])("%s is another site", (url) => { expect(siteWaiting(block.sites, url)).toBeNull(); });

  it("a port on the list is that port alone, the usual ones of http and https included", () => {
    expect(siteWaiting(["shop.example:443"], "https://shop.example/")).toBe("shop.example:443");
    expect(siteWaiting(["shop.example:443"], "http://shop.example/")).toBeNull();
    expect(siteWaiting(["not a site", "shop.example"], "https://shop.example/")).toBe("shop.example");
  });
});

describe("when a page waits", () => {
  it("until the block ends, over midnight too, and no longer", () => {
    expect(waitOf(tab("https://youtube.com/"), block, null, T)).toEqual({ site: "youtube.com", startedAt: T, until: block.until, title: "Write the plan" });
    expect(waitOf(tab("https://youtube.com/"), block, null, new Date(2026, 11, 25, 0, 10).getTime())).not.toBeNull();
    expect(waitOf(tab("https://youtube.com/"), block, null, block.until)).toBeNull();
    // A computer that slept past the end wakes to open sites, though nobody said the block ended.
    expect(waitOf(tab("https://youtube.com/"), block, null, T + 9 * 60 * MIN)).toBeNull();
    expect(waitOf(tab("https://youtube.com/"), null, null, T)).toBeNull();
  });

  it("never in an agent's tab", () => {
    expect(waitOf(tab("https://youtube.com/", { agent: true }), block, null, T)).toBeNull();
  });

  it("opens one site for five minutes, then it waits again; the others go on waiting", () => {
    const w = wait("https://youtube.com/", null, T);
    const opened = openAnyway(null, w, T);
    expect(waitOf(tab("https://m.youtube.com/a"), block, opened, T + ANYWAY_MIN * MIN - 1)).toBeNull();
    expect(waitOf(tab("https://m.youtube.com/a"), block, opened, T + ANYWAY_MIN * MIN)).not.toBeNull();
    expect(waitOf(tab("https://news.example/"), block, opened, T)).not.toBeNull();
    expect(nextChange(block, opened, T)).toBe(T + ANYWAY_MIN * MIN);
    expect(nextChange(block, opened, T + ANYWAY_MIN * MIN)).toBe(block.until);
    expect(nextChange(block, null, block.until)).toBeNull();
    const both = openAnyway(opened, wait("https://news.example/", opened, T + MIN), T + MIN);
    expect(Object.keys(both.until)).toEqual(["youtube.com", "news.example"]);
  });

  it("does not carry what was opened into another block", () => {
    const opened = openAnyway(null, wait("https://youtube.com/", null, T), T);
    const next = { ...block, startedAt: T + MIN, until: T + 30 * MIN };
    expect(waitOf(tab("https://youtube.com/"), next, opened, T + 2 * MIN)).not.toBeNull();
    expect(openAnyway(opened, wait("https://news.example/", opened, T + 2 * MIN, next), T + 2 * MIN).until).toEqual({ "news.example": T + 7 * MIN });
  });
});

it("reads only what Focus and this Browser write", () => {
  expect(parseBlock({ waits: { startedAt: 1, until: 2, title: " Plan ", sites: ["a.example", 3] } })).toEqual({ startedAt: 1, until: 2, title: "Plan", sites: ["a.example"] });
  for (const v of [undefined, {}, { waits: {} }, { waits: { startedAt: 1, until: "2", sites: ["a"] } }, { waits: { startedAt: 1, until: 2, sites: [] } }]) expect(parseBlock(v)).toBeNull();
  expect(parseOpened({ block: 1, until: { "a.example": 5, b: "x" } })).toEqual({ block: 1, until: { "a.example": 5 } });
  expect(parseOpened([1])).toBeNull();
});

describe("where Back leads", () => {
  const s = (tabId: string, url: string, title = url): Spot => ({ tabId, url, title });
  const fine = (url: string) => !siteWaiting(block.sites, url);
  const open = [{ id: "a", url: "https://docs.example/plan", title: "Plan" }, { id: "b", url: "https://youtube.com/", title: "Videos" }];
  it("to the last page the person was on that does not wait, by its name now", () => {
    expect(backTo([s("a", "https://docs.example/plan", "Old name"), s("b", "https://youtube.com/")], "b", open, fine)).toEqual({ spot: s("a", "https://docs.example/plan", "Plan"), how: "tab" });
  });
  it("to the page before in the same tab", () => {
    expect(backTo([s("a", "https://docs.example/plan"), s("b", "https://docs.example/notes", "Notes")], "b", open, fine)).toEqual({ spot: s("b", "https://docs.example/notes", "Notes"), how: "page" });
  });
  it("never to a tab that closed, or one that went on to a site that waits", () => {
    expect(backTo([s("gone", "https://docs.example/x"), s("b", "https://docs.example/notes")], "c", open, fine)).toBeNull();
  });
  it("keeps each page once, the newest last, and not without end", () => {
    let list: Spot[] = [];
    for (let i = 0; i < 40; i++) list = withSpot(list, s("a", `https://docs.example/${i % 20}`));
    expect(list).toHaveLength(12);
    expect(withSpot(list, s("a", "https://docs.example/19", "Named"))).toHaveLength(12);
    const named = withSpot(list, s("a", "https://docs.example/19", "Named"));
    expect(named.at(-1)?.title).toBe("Named");
    expect(withSpot(named, s("a", "https://docs.example/19", "")).at(-1)?.title).toBe("Named");
  });
});
