// Which posts are new, over what real sites do to their lists, and how that is said.
import { describe, expect, it } from "vitest";
import type { ParsedPost } from "../../../../articles/src/core/feed";
import { ruleOf } from "../core/rule";
import { DAY } from "../core/types";
import { foundOf, knownOf, KNOWN_MAX, newPosts } from "./posts";
import { foundWords, newWords, opensAt, together } from "./words";

const NOW = Date.UTC(2026, 11, 24, 9);
const post = (name: string, o: Partial<ParsedPost> = {}): ParsedPost => ({ id: name, stamp: "", title: `Post ${name}`, url: `https://blog.example/${name}`, html: "", short: "", whole: false, ...o });
const range = (from: number, to: number, o: (n: number) => Partial<ParsedPost> = () => ({})) => Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => { const n = from > to ? from - i : from + i; return post(`p${n}`, o(n)); });
const fresh = (now: ParsedPost[], was: ParsedPost[], o: { page?: boolean; okAt?: number } = {}) => newPosts(now, knownOf(was), { page: true, okAt: NOW, ...o }).fresh.map((p) => p.id);

describe("what is new", () => {
  it("is what was not on the list, newest first", () => {
    expect(fresh(range(7, 1), range(5, 1))).toEqual(["p7", "p6"]);
    expect(fresh(range(5, 1), range(5, 1))).toEqual([]);
    const dated = [post("a", { at: NOW }), post("b", { at: NOW + 5 })];
    expect(fresh([...dated, post("old", { at: NOW - 40 * DAY })], [post("old", { at: NOW - 40 * DAY })])).toEqual(["b", "a"]);
  });
  it("is not a headline that was edited, another order, or a post that was away for a while", () => {
    expect(fresh([post("p2", { title: "Better words" }), post("p1")], range(2, 1))).toEqual([]);
    expect(fresh(range(1, 5), range(5, 1))).toEqual([]);
    const { known } = newPosts(range(4, 2), knownOf(range(5, 2)), { page: true, okAt: NOW });
    expect(newPosts(range(5, 2), known, { page: true, okAt: NOW }).fresh).toEqual([]);
  });
  it("is not a post at a new address", () => {
    // One post's address was put right.
    expect(fresh([post("p3"), post("p2-fixed", { title: "Post p2" }), post("p1"), post("p0")], range(3, 0))).toEqual([]);
    // The whole site moved, and brought one new post with it.
    const moved = range(8, 1).map((p) => ({ ...p, id: `x${p.id}`, url: `https://new.example/2026/${p.id}` }));
    for (const page of [true, false]) expect(fresh([post("p9"), ...moved], range(8, 1), { page })).toEqual(["p9"]);
  });
  it("is not a post whose address has another tracking part", () => {
    const tagged = (n: number, tag: string, o: Partial<ParsedPost> = {}) => post(`p${n}`, { id: `p${n}${tag}`, url: `https://blog.example/p${n}${tag}`, ...o });
    const list = (tag: string) => [3, 2, 1].map((n) => tagged(n, tag));
    for (const [was, is] of [["", "?utm_source=rss"], ["?msclkid=1", "?msclkid=2"], ["?mkt_tok=a&_hsenc=b", ""], ["?id=7&gbraid=1", "?id=7"], ["", "?ref=home"], ["?source=rss-1", "?source=rss-2"], ["?at_medium=RSS&at_campaign=x", ""]] as const) {
      expect(fresh(list(is), list(was)), `${was} to ${is}`).toEqual([]);
      expect(fresh([post("p4"), ...list(is)], list(was), { page: false })).toEqual(["p4"]);
      // One link alone, at the foot of a feed without dates: nothing else tells that it is the same.
      expect(fresh([post("p3"), post("p2"), tagged(1, is)], [post("p3"), post("p2"), tagged(1, was)], { page: false }), `the last, ${was} to ${is}`).toEqual([]);
    }
    // Certainly tracking: known again under an edited headline too.
    expect(fresh([tagged(2, "?mkt_tok=2", { title: "Better words" }), post("p1")], [tagged(2, "?mkt_tok=1"), post("p1")])).toEqual([]);
  });
  it("is a post that differs in a part of the address that counts", () => {
    const job = (ref: number, title: string, o: Partial<ParsedPost> = {}) => post(`j${ref}`, { title, url: `https://jobs.example/job?ref=${ref}`, ...o });
    expect(fresh([job(3, "Welder"), job(2, "Cook"), job(1, "Pilot")], [job(2, "Cook"), job(1, "Pilot")])).toEqual(["j3"]);
    expect(fresh([post("b", { url: "https://a.example/?p=2" }), post("a", { url: "https://a.example/?p=1" })], [post("a", { url: "https://a.example/?p=1" })])).toEqual(["b"]);
    // The same words at the same place, a week later.
    expect(fresh([job(9, "Friday links", { at: NOW }), job(8, "Friday links", { at: NOW - 7 * DAY })], [job(8, "Friday links", { at: NOW - 7 * DAY })])).toEqual(["j9"]);
  });
  it("is a headline that comes back every week", () => {
    const links = (n: number) => post(`links-${n}`, { title: "Friday links", at: NOW + n * 7 * DAY });
    expect(fresh([links(2), post("b"), post("a")], [post("b"), post("a"), links(1)], { page: false })).toEqual(["links-2"]);
    const bare = (n: number) => post(`links-${n}`, { title: "Friday links" });
    expect(fresh([bare(2), post("b"), post("a")], [post("b"), post("a"), bare(1)])).toEqual(["links-2"]);
  });
  it("is not an old post that shows only now", () => {
    expect(fresh([...range(5, 1), post("z", { at: NOW - 30 * DAY })], range(5, 1), { page: false })).toEqual([]);
    // Without a date: one above went away, and the list is filled up from the page behind it.
    expect(fresh([post("p5"), post("p3"), post("p2"), post("p1"), post("p0")], range(5, 1))).toEqual([]);
    // On a page that only grows at its foot, the foot is where new ones are.
    expect(fresh(range(1, 4), range(1, 3))).toEqual(["p4"]);
  });
  it("is three at most when a page shows another list all at once, and all of them in a feed", () => {
    expect(fresh(range(30, 21), range(10, 1))).toHaveLength(3);
    expect(fresh(range(60, 21), range(20, 1), { page: false })).toHaveLength(40);
  });
  it("may go on behind the end of the list, unless the list goes back to what was known", () => {
    const gap = (now: ParsedPost[], was: ParsedPost[], o: { page?: boolean; first?: number; okAt?: number } = {}) => newPosts(now, knownOf(was), { page: true, okAt: NOW, ...o }).gap;
    const day = (n: number) => ({ at: NOW + (n - 10) * DAY });
    expect(gap(range(30, 21), range(10, 1))).toBe(true);
    expect(gap(range(18, 9), range(10, 1))).toBe(false);
    expect(gap(range(10, 1), range(10, 1))).toBe(false);
    expect(gap([post("p11")], [post("p10")])).toBe(false); // a page of one post says nothing of others
    // Held at the top, or last by its date: that one is known, and the rest still goes on.
    expect(gap([post("held"), ...range(30, 21)], [post("held"), ...range(10, 1)])).toBe(true);
    expect(gap([...range(30, 21, day), post("held", day(-90))], [...range(10, 1, day), post("held", day(-90))])).toBe(true);
    // A page that grows at its foot has all it had.
    expect(gap(range(1, 9), range(1, 3))).toBe(false);
    // Another list, but of old posts; and a site that gave all its posts new addresses.
    expect(gap([...range(30, 27, day), ...range(60, 55, (n) => ({ at: NOW - n * DAY }))], range(10, 1, day), { page: false })).toBe(false);
    expect(gap(range(8, 1).map((p) => ({ ...p, id: `x${p.id}`, url: `https://new.example/${p.id}` })), range(8, 1))).toBe(false);
  });
  it("counts all without a date once the list behind the first page is the one that was known", () => {
    const now = range(35, 1);
    const { fresh, known, gap } = newPosts([...now.slice(0, 30)], knownOf(range(10, 1)), { page: true, okAt: NOW, first: 10 });
    expect([fresh.length, gap]).toEqual([25, false]);
    // The next look compares with the first page only.
    expect(known.filter((k) => k.on).map((k) => k.id)).toEqual(now.slice(0, 10).map((p) => p.id));
    expect(newPosts(range(36, 27), known, { page: true, okAt: NOW }).fresh.map((p) => p.id)).toEqual(["p36"]);
  });
  it("goes by the id alone where every post has the same address", () => {
    const show = (n: number) => post(`e${n}`, { url: "https://show.example/" });
    expect(fresh([show(3), show(2), show(1)], [show(2), show(1)], { page: false })).toEqual(["e3"]);
  });
  it("remembers the newest, and always what the list shows", () => {
    const { known } = newPosts(range(400, 390), knownOf(range(389, 1)), { page: false, okAt: NOW });
    expect(known).toHaveLength(KNOWN_MAX);
    expect(known.slice(0, 11).every((k) => k.on)).toBe(true);
    expect(known[11]).toEqual({ id: "p389", url: "https://blog.example/p389", title: "Post p389" });
  });
});

describe("the words", () => {
  const found = foundOf([post("c", { title: "Winter “hours”" }), post("b"), post("a", { url: "http://192.168.0.1/x" })]);
  it("say how many, in the person's word for them, and name the newest", () => {
    if (!found) throw new Error("nothing");
    expect(foundWords(found, "")).toBe("3 new posts, the newest “Winter \"hours\"”");
    expect(foundWords({ n: 1, list: found.list.slice(0, 1) }, "new jobs")).toBe("New job: “Winter \"hours\"”");
    expect(newWords({ n: 2 }, "when there is a new episode")).toBe("2 new episodes");
    expect(foundWords({ ...found, n: 40, more: true }, "new jobs")).toBe("40 or more new jobs, the newest “Winter \"hours\"”");
    expect(found.list[2]).toEqual({ title: "Post a" }); // an address on the person's own network is not kept
  });
  it("add up, and open at the one post or at the list", () => {
    if (!found) throw new Error("nothing");
    const one = { n: 1, list: [{ title: "D", url: "https://blog.example/d" }] };
    expect(together([found, one])).toMatchObject({ n: 4, list: [{ title: "D" }, { title: "Winter “hours”" }, {}, {}] });
    expect(opensAt(one, { url: "https://blog.example/" })).toEqual({ url: "https://blog.example/d" });
    expect(together([{ ...found, more: true }, one])?.more).toBe(true);
    expect(opensAt({ ...one, more: true }, { url: "https://blog.example/" })).toEqual({ url: "https://blog.example/", quote: "D" });
    expect(opensAt(found, { url: "https://blog.example/feed", posts: { home: "https://blog.example/" } })).toEqual({ url: "https://blog.example/", quote: "Winter “hours”" });
  });
  it("are understood in the ways people say them", () => {
    for (const s of ["When there are new posts", "new posts", "tell me when there's a new article", "a new job is posted", "when it has new episodes", "when something new is posted", "new blog posts", "let me know if there are any new jobs on this page", "new releases"]) expect([s, ruleOf(s)]).toEqual([s, { kind: "posts" }]);
    for (const s of ["new posts about sailing", "when the new post office opens", "when a job in Chennai is posted", "when tickets are on sale"]) expect([s, ruleOf(s).kind]).toEqual([s, "meaning"]);
  });
});
