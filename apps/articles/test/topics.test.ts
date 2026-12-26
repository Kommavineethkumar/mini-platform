// The rules of topics (src/ui/topics/model.ts).
import { describe, expect, it } from "vitest";
import type { Post, SavedPage, Site } from "../src/core/types";
import { added, cleanWords, edited, filed, fromFolders, joined, MOST, nextHue, NONE, only, readTopics, removed, type Topics, topicsOfPage, topicsOfPost, undone, worded } from "../src/ui/topics/model";

const site = (id: string, home = `https://${id}.example/`) => ({ id, title: id, home, feed: `${home}feed`, addedAt: 1 }) as Site;
const page = (id: string, url: string) => ({ id, url, title: id }) as SavedPage;
const post = (id: string, siteId: string, title = "") => ({ id, siteId, title }) as Post;
const two = (): Topics => added(added(NONE, { id: "a", name: "Science", hue: "blue" }), { id: "b", name: "Cooking", hue: "green" });
const stored = (t: Topics) => JSON.parse(JSON.stringify({ v: 1, ...t }));

describe("names", () => {
  it("are tidied, belong to one topic only, and there is an end to them", () => {
    expect(two().topics.map((t) => t.name)).toEqual(["Science", "Cooking"]);
    expect(added(NONE, { id: "a", name: "  Slow \n food ", hue: "rose" }).topics[0]?.name).toBe("Slow food");
    expect(() => added(two(), { id: "c", name: " science", hue: "blue" })).toThrow("You have a topic with this name.");
    expect(() => added(two(), { id: "c", name: "  ", hue: "blue" })).toThrow("needs a name");
    expect(() => edited(two(), "b", { name: "SCIENCE", hue: "blue" })).toThrow("this name");
    expect(edited(two(), "a", { name: "science", hue: "rose" }).topics[0]).toEqual({ id: "a", name: "science", hue: "rose" });
    let t = NONE;
    for (let i = 0; i < MOST; i++) t = added(t, { id: `t${i}`, name: `T ${i}`, hue: nextHue(t.topics) });
    expect(new Set(t.topics.slice(0, 5).map((x) => x.hue)).size).toBe(5);
    expect(() => added(t, { id: "x", name: "More", hue: "blue" })).toThrow("room for");
  });
});

describe("what is in a topic", () => {
  const sites = [site("tides"), site("bread", "https://www.bread.example/blog")];
  it("is the posts of its sites, and the pages of those sites until a page is chosen for itself", () => {
    let t = filed(two(), "sites", "bread", ["b"]);
    const crumb = page("p1", "https://bread.example/crumb"), other = page("p2", "https://else.example/x"), all = { sites, news: [post("1", "tides"), post("2", "bread")], saved: [crumb, other] };
    expect(only(t, "b", all)).toEqual({ sites: [sites[1]], from: [sites[1]], news: [post("2", "bread")], saved: [crumb] });
    t = filed(t, "pages", "p1", ["a"]);
    expect(topicsOfPage(t, crumb, sites)).toEqual(["a"]);
    t = filed(t, "pages", "p1", []);
    expect(topicsOfPage(t, crumb, sites)).toEqual([]);
    expect(only(t, "b", all).saved).toEqual([]);
  });
  it("is also what has one of its words in the title, from any site", () => {
    const t = worded(filed(two(), "sites", "bread", ["b"]), "a", ["octopus", " Tide  pool "]), octopus = post("1", "bread", "Why the Octopus sleeps"), other = post("2", "bread", "Octopush your luck"), pool = page("p", "https://else.example/x");
    expect(topicsOfPost(t, octopus, sites)).toEqual(["b", "a"]);
    expect(topicsOfPost(t, other, sites)).toEqual(["b"]);
    const got = only(t, "a", { sites, news: [octopus, other], saved: [{ ...pool, title: "A tide pool in March" }, pool] });
    expect([got.sites, got.from, got.news, got.saved.map((p) => p.title)]).toEqual([[], [sites[1]], [octopus], ["A tide pool in March"]]);
    expect(topicsOfPage(filed(t, "pages", "p", []), { ...pool, title: "tide pool" }, sites)).toEqual([]);
    expect(cleanWords(["Tide", " tide ", "x", "", 4, "TIDE"])).toEqual(["Tide"]);
    expect(worded(t, "a", ["octopus", "tide pool"]).topics[0]?.words).toEqual(["octopus", "tide pool"]);
    expect(edited(t, "a", { name: "Sea", hue: "rose" }).topics[0]?.words).toHaveLength(2);
    expect(joined(t, "a", "b").topics).toMatchObject([{ id: "b", words: ["octopus", "Tide pool"] }]);
  });
  it("changes nothing when it says what is so already", () => {
    const t = filed(two(), "sites", "bread", ["a", "b"]);
    expect(filed(t, "sites", "bread", ["b", "a"])).toBe(t);
    expect(filed(t, "sites", "tides", [])).toBe(t);
    expect(filed(t, "sites", "tides", ["gone"])).toBe(t);
    expect(filed(t, "sites", "bread", []).sites).toEqual({});
  });
});

describe("joining, removing and taking back", () => {
  const full = () => filed(filed(filed(two(), "sites", "x", ["a", "b"]), "sites", "y", ["a"]), "pages", "p", ["a"]);
  it("joins two without a thing standing in it twice", () => {
    const t = joined(full(), "a", "b");
    expect([t.topics.map((x) => x.id), t.sites, t.pages]).toEqual([["b"], { x: ["b"], y: ["b"] }, { p: ["b"] }]);
    expect(joined(full(), "a", "a").topics).toHaveLength(2);
  });
  it("removes one everywhere, and a page goes with its site again", () => {
    const t = removed(full(), "a");
    expect([t.sites, t.pages]).toEqual([{ x: ["b"] }, {}]);
  });
  it("takes back one change and keeps what was done since", () => {
    const before = full(), after = joined(before, "a", "b"), since = filed(added(after, { id: "c", name: "Home", hue: "amber" }), "sites", "z", ["c"]);
    const t = undone(since, before, after);
    expect(t.topics.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(t.sites).toEqual({ x: ["a", "b"], y: ["a"], z: ["c"] });
    expect(t.pages).toEqual({ p: ["a"] });
    const made = added(before, { id: "d", name: "New", hue: "blue" });
    expect(undone(filed(made, "sites", "y", ["d"]), before, made)).toMatchObject({ topics: before.topics, sites: { x: ["a", "b"] } });
  });
});

describe("folders of another reader", () => {
  it("become topics, or go into the ones with their names", () => {
    const { topics: t, full } = fromFolders(two(), [{ id: "x", folders: ["science", "Water"] }, { id: "y", folders: ["Water", " "] }]);
    const water = t.topics.find((x) => x.name === "Water")?.id;
    expect([t.topics.map((x) => x.name), full]).toEqual([["Science", "Cooking", "Water"], false]);
    expect(t.sites).toEqual({ x: ["a", water], y: [water] });
  });
  it("says when there is no room for them all", () => {
    const r = fromFolders(NONE, Array.from({ length: MOST + 2 }, (_, i) => ({ id: `s${i}`, folders: [`F ${i}`] })));
    expect([r.topics.topics.length, Object.keys(r.topics.sites).length, r.full]).toEqual([MOST, MOST, true]);
  });
});

describe("what was kept", () => {
  it("comes back as it was, without what makes no sense", () => {
    const t = filed(filed(two(), "sites", "x", ["a"]), "pages", "p", []);
    expect(readTopics(stored(t))).toEqual(t);
    expect(readTopics({ v: 1, topics: [{ id: "a", name: "A", hue: "plaid" }, { id: "a", name: "again", hue: "blue" }, { id: 4 }, null], sites: { x: ["a", "gone", 3], y: ["gone"], z: "a" }, pages: [] }))
      .toEqual({ topics: [{ id: "a", name: "A", hue: "blue" }], sites: { x: ["a"] }, pages: {} });
  });
  it("is nothing for something from another version", () => {
    for (const raw of [null, undefined, 3, "x", [], { v: 2, topics: [] }, { v: 1, topics: {} }]) expect(readTopics(raw)).toBe(NONE);
  });
});
