// Where posts stand on the front page and as cards (src/ui/front/arrange.ts), and how a site becomes one that is opened often.
import { beforeEach, describe, expect, it, vi } from "vitest";
const kv = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@mini/sdk", () => ({ mini: { kv: { get: async (k: string) => structuredClone(kv.get(k)), set: async (k: string, v: unknown) => { kv.set(k, v); } } } }));
import type { Post } from "../src/core/types";
import { arrange, daysAgo, keysIn, reasonsFor, whyOnTop } from "../src/ui/front/arrange";
import { forgetOpened, noteOpened, openedOften, readOpened } from "../src/ui/front/opened";

const NOW = new Date(2026, 11, 26, 15).getTime(), HOUR = 3_600_000, DAY = 24 * HOUR;
const TITLES = ["Limpets", "Bakeries", "Compilers", "Kites", "Ferries", "Umbrellas", "Chairs", "Volcanoes", "Tractors", "Libraries", "Glaciers", "Violins", "Tunnels", "Orchards", "Lanterns", "Harbours", "Marbles", "Pigeons"];
let n = 0;
const post = (siteId: string, ago = HOUR, more: Partial<Post> = {}): Post => { const i = n++; return { id: `p${i}`, siteId, title: TITLES[i % TITLES.length] ?? "x", url: `https://${siteId}.example/${i}`, at: NOW - ago, seenAt: NOW - ago, summary: "", words: 300, ...more }; };
const sites = ["a", "b", "c", "d", "e"].map((id) => ({ id, perWeek: 5 }));
const front = (posts: Post[], more = {}) => arrange(posts, "front", { sites, now: NOW, ...more });
const key = (p: Post | undefined) => `post:${p?.siteId}:${p?.id}`;
beforeEach(() => { n = 0; });

describe("what leads", () => {
  it("is the new, long post of a site that is often opened, and it says so", () => {
    const old = post("a", 5 * DAY, { words: 2000, picture: "https://a.example/x.jpg" }), short = post("b"), best = post("c", 2 * HOUR, { words: 1200 });
    const at = front([short, old, best], { often: new Set(["c"]) });
    expect(at?.lead).toEqual({ key: key(best), why: ["today", "often", "long"] });
    expect(whyOnTop(at?.lead?.why ?? [])).toBe("On top: new today, from a site you often open, long enough to sit down with");
    expect(whyOnTop([])).toBeNull();
  });
  it("is a post with a watched word before all others, and never one that is read while there is another", () => {
    const strong = post("a", HOUR, { words: 3000, picture: "https://a.example/x.jpg" }), watched = post("b", 6 * DAY, { watched: ["tide"], words: 90 });
    expect(front([strong, watched], { often: new Set(["a"]) })?.lead?.key).toBe(key(watched));
    expect(front([strong, { ...watched, readAt: NOW }])?.lead?.key).toBe(key(strong));
    expect(front([{ ...strong, readAt: NOW }, { ...watched, readAt: NOW }])?.lead?.key).toBe(key(watched));
  });
  it("is not a short note while there is an article, and a post with only its first lines is not called short or long", () => {
    const note = post("a", HOUR, { words: 12, picture: "https://a.example/x.jpg" }), article = post("b", 3 * HOUR);
    expect(front([note, article])?.lead?.key).toBe(key(article));
    expect(reasonsFor(post("a", HOUR, { words: 5000, partial: true }), { sites, now: NOW })).toEqual(["today"]);
    expect(reasonsFor(post("a", 10 * DAY, { plays: { kind: "watch", url: "https://a.example/v", seconds: 3000 } }), { sites: [{ id: "a", perWeek: 0.5 }], now: NOW })).toEqual(["seldom", "long"]);
  });
});

describe("the page under it", () => {
  it("holds every post once, whatever their number", () => {
    for (const many of [1, 2, 3, 4, 5, 6, 9, 40, 200]) {
      n = 0;
      const posts = Array.from({ length: many }, (_, i) => post(sites[i % 5]?.id ?? "a", (i * 7 + 1) * HOUR));
      for (const look of ["front", "cards"] as const) {
        const keys = keysIn(arrange(posts, look, { sites, now: NOW }) ?? { beside: [], sections: [] });
        expect(new Set(keys).size).toBe(many);
        expect(keys).toHaveLength(many);
      }
      const at = front(posts);
      expect(at?.beside).toHaveLength(many <= 5 ? many - 1 : 3);
      expect(at?.sections.length === 0).toBe(many <= 5);
    }
  });
  it("puts different sites and different stories at the top", () => {
    const said = { summary: "The ferry Aurora leaves the northern harbour in Kelwick carrying timber and passengers", words: 900 };
    const one = post("a", HOUR, { ...said, title: "Ferry Aurora leaves northern harbour" }), same = post("b", HOUR, { ...said, title: "Ferry Aurora leaves northern harbour" });
    const posts = [one, same, post("a", HOUR, { words: 900 }), post("c", DAY * 2), post("d", DAY * 2), post("e", DAY * 2), post("e", DAY * 3)];
    const at = front(posts), top = [at?.lead?.key, ...(at?.beside ?? [])];
    expect(top).toHaveLength(4);
    expect(new Set(top.map((k) => k?.split(":")[1])).size).toBe(4);
    expect(top.filter((k) => k === key(one) || k === key(same))).toHaveLength(1);
  });
  it("names the days by the calendar, watched words first, and folds a busy site", () => {
    const busy = Array.from({ length: 9 }, (_, i) => post("a", i * HOUR)), rest = [post("b", DAY), post("b", 3 * DAY), post("c", 12 * DAY), post("c", 40 * DAY)], watched = post("d", 9 * DAY, { watched: ["tide"] });
    const at = arrange([...busy, ...rest, watched], "cards", { sites, now: NOW });
    expect(at?.lead).toBeUndefined();
    expect(at?.sections.map((s) => [s.title, s.shown.length, s.folded.length])).toEqual([["Watched", 1, 0], ["Today", 3, 6], ["Yesterday", 1, 0], [new Date(NOW - 3 * DAY).toLocaleDateString(undefined, { weekday: "long" }), 1, 0], ["Earlier", 2, 0]]);
    // One more than what shows is shown too: a fold for a single post saves nothing.
    expect(arrange(busy.slice(0, 4), "cards", { sites, now: NOW })?.sections.map((s) => [s.shown.length, s.folded.length])).toEqual([[4, 0]]);
    expect([daysAgo(new Date(2026, 11, 25, 23, 59).getTime(), NOW), daysAgo(NOW + HOUR, NOW), daysAgo(new Date(2026, 11, 26, 0, 1).getTime(), NOW)]).toEqual([1, 0, 0]);
  });
  it("leaves out the posts of a site that is gone, and is nothing for the list or with no posts", () => {
    expect(front([post("zzz")])).toBeNull();
    expect(front([])).toBeNull();
    expect(arrange([post("a")], "list", { sites, now: NOW })).toBeNull();
  });
  it("works out 1,000 posts of 200 sites in a moment", () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ id: `s${i}`, perWeek: 3 }));
    const posts = Array.from({ length: 1000 }, (_, i) => post(`s${i % 200}`, i * 1_000_000, { summary: "Water in the harbour rose by a hand" }));
    const t = performance.now();
    expect(keysIn(arrange(posts, "front", { sites: many, now: NOW }) ?? { beside: [], sections: [] })).toHaveLength(1000);
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe("a site that is opened often", () => {
  beforeEach(() => { kv.clear(); forgetOpened(); });
  it("is one with three posts opened lately, kept as a count and forgotten by and by", async () => {
    noteOpened("a", NOW - 2 * HOUR); noteOpened("a", NOW - HOUR);
    expect([...openedOften(NOW)]).toEqual([]);
    noteOpened("a", NOW); noteOpened("b", NOW);
    expect([...openedOften(NOW)]).toEqual(["a"]);
    await new Promise((r) => setTimeout(r, 0));
    expect(JSON.stringify(kv.get("view:opened"))).toMatch(/^\[\["a",3,\d+\],\["b",1,\d+\]\]$/);
    forgetOpened();
    await readOpened();
    expect([...openedOften(NOW)]).toEqual(["a"]);
    expect([...openedOften(NOW + 60 * DAY)]).toEqual([]);
  });
  it("reads nothing into a record that is not one", async () => {
    kv.set("view:opened", [["a", "9", 1], null, ["b", 5], ["c", 9, NOW]]);
    await readOpened();
    expect([...openedOften(NOW)]).toEqual(["c"]);
  });
});
