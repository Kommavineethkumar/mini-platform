// Telling a video and an episode from an article, and what follows from it in the worker. Every site here is invented.
import type { LauncherItem } from "@mini/types";
import { describe, expect, it } from "vitest";
import { describePost, parseFeed } from "../src/core/feed";
import { addressAt, blocksToKeep, lengthText, playsBlocks, withMoments } from "../src/core/plays";
import { secondsOf } from "../src/core/playsIn";
import type { Block, FeedPreview, Plays, Post, SavedPage } from "../src/core/types";
import { KEYS } from "../src/core/types";
import { newWidget } from "../src/core/widgets";
import { newScreen, savedScreen } from "../src/launcherScreen";
import { fake, hostError, rss } from "./fake";
import { CHANNEL_FEED, channelPage, ID, peertube, podcast, words, youtube } from "./shows";

const AT = "https://ferry.example/feed.xml";
const read = (text: string, url = AT) => { const f = parseFeed(text, url); if (!f) throw new Error("not read as a feed"); return f; };
const one = (text: string) => { const p = read(text).posts[0]; if (!p) throw new Error("no post"); return p; };
const episode = (e: Parameters<typeof podcast>[0][0], more?: string) => one(podcast([e], more));

describe("lengths", () => {
  it.each([["754", 754], ["12:34", 754], ["01:02:03", 3723], ["75:00", 4500], ["754.6", 755], ["PT1H2M3S", 3723], [" 5:07 ", 307]])("%s", (raw, n) => expect(secondsOf(raw)).toBe(n));
  it.each(["", "0", "00:00", "soon", "-5", "12:75", "1:75:00", "1:2:3:4", "99999999", "9999999", "NaN", "1e3", "PT", "12:34 min", "<b>5</b>"])("nothing from %j", (raw) => expect(secondsOf(raw)).toBeUndefined());
  it("in words", () => expect([10, 754, 3600, 4337, 7199].map(lengthText)).toEqual(["1 min", "13 min", "1 h", "1 h 12 min", "2 h"]));
});

describe("a video", () => {
  it("of a channel like YouTube's: its page, its picture, its description, and no length", () => {
    const p = one(youtube());
    expect(p.plays).toEqual({ kind: "watch", url: "https://www.youtube.com/watch?v=ovenbrick00", picture: "https://i4.ytimg.example/vi/ovenbrick00/hqdefault.jpg" });
    expect(p.html).toContain("0:00 The wall<br>12:30 The arch &amp; why it fell");
    expect(p.html).not.toContain("<img");
    const d = describePost(p);
    expect([d.partial, d.summary]).toEqual([false, expect.stringMatching(/^Three days and 212 bricks\. Plans: 0:00/)]);
  });
  it("stays one with a description as long as an article", () => expect(one(youtube(1).replace("Three days", "tide ".repeat(900))).plays?.kind).toBe("watch"));
  it("of a channel like PeerTube's: the page, not the file, and never the torrent", () =>
    expect(one(peertube).plays).toEqual({ kind: "watch", url: "https://tube.example/w/drawer", seconds: 754, picture: "https://ferry.example/lazy-static/previews/drawer.jpg" }));
  it("of a page that names a player inside its content, as Vimeo does", () => {
    const p = one(`<rss xmlns:media="http://search.yahoo.com/mrss/"><channel><title>V</title><link>https://v.example/</link><item><title>Reel</title><link>https://v.example/123</link><description>Short.</description><media:content><media:player url="https://player.v.example/123"/><media:thumbnail url="https://i.v.example/1.jpg"/></media:content></item></channel></rss>`);
    expect(p.plays).toEqual({ kind: "watch", url: "https://v.example/123", picture: "https://i.v.example/1.jpg" });
  });
  it("attached to a show is opened as the file", () => expect(episode({ type: "video/mp4", audio: "https://sound.example/v.mp4", duration: "600" }).plays).toEqual({ kind: "watch", url: "https://sound.example/v.mp4", seconds: 600 }));
});

describe("something to hear", () => {
  it("has the show's cover, its length and its number", () => {
    expect(episode({ duration: "1:12:17", more: "<itunes:episode>57</itunes:episode><itunes:season>4</itunes:season>" }).plays).toEqual({ kind: "hear", url: "https://sound.example/0.mp3", seconds: 4337, picture: "https://ferry.example/face.jpg", episode: 57, season: 4 });
    expect(episode({ more: `<itunes:image href="/own.jpg"/>` }).plays?.picture).toBe("https://ferry.example/own.jpg");
    expect(episode({ duration: "soon", more: "<itunes:episode>one</itunes:episode>" }, "").plays).toEqual({ kind: "hear", url: "https://sound.example/0.mp3" });
  });
  it("is known by the end of an address when the type says nothing", () => {
    expect(episode({ type: "", audio: "https://sound.example/a.m4a?x=1" }).plays?.kind).toBe("hear");
    for (const e of [{ type: "", audio: "https://sound.example/a" }, { type: "application/pdf", audio: "https://sound.example/a.mp3" }, { type: "image/png" }, { type: "application/x-bittorrent" }]) expect(episode(e).plays, JSON.stringify(e)).toBeUndefined();
  });
  it("gives each episode an address of its own when the show gives all of them one", () => {
    const f = read(podcast([{ link: "https://ferry.example/" }, { link: "https://ferry.example/listen" }, { link: "https://ferry.example/listen" }, { link: "" }, {}]));
    expect(f.posts.map((p) => p.url)).toEqual(["https://sound.example/0.mp3", "https://sound.example/1.mp3", "https://sound.example/2.mp3", "https://sound.example/3.mp3", "https://ferry.example/4"]);
  });
  it("in Atom and in JSON Feed", () => {
    expect(one(`<feed xmlns="http://www.w3.org/2005/Atom"><title>N</title><entry><title>E</title><id>1</id><link href="https://n.example/1"/><link rel="enclosure" type="audio/ogg" href="https://n.example/1.ogg"/><summary>Notes</summary></entry></feed>`).plays).toEqual({ kind: "hear", url: "https://n.example/1.ogg" });
    expect(one(JSON.stringify({ version: "https://jsonfeed.org/version/1.1", title: "N", items: [{ id: "1", url: "https://n.example/1", title: "E", content_text: "Notes", attachments: [{ url: "https://n.example/1.mp3", mime_type: "audio/mpeg", duration_in_seconds: 90 }] }] })).plays).toEqual({ kind: "hear", url: "https://n.example/1.mp3", seconds: 90 });
  });
});

describe("an article stays an article", () => {
  it("with a recording of itself", () => {
    const p = episode({ notes: words(900), duration: "6:10" });
    expect(p.plays).toBeUndefined();
    expect(episode({ notes: words(900) }).plays).toBeUndefined(); // no length given
    expect(describePost(p)).toMatchObject({ words: 900 });
  });
  it("but long notes of a long show are notes, and an episode with a number is one", () => {
    expect(episode({ notes: words(900), duration: "58:00" }).plays?.kind).toBe("hear");
    expect(episode({ notes: words(9000), duration: "58:00", more: "<itunes:episode>3</itunes:episode>" }).plays?.kind).toBe("hear");
    expect(episode({ notes: words(120), duration: "0:40" }).plays?.kind).toBe("hear");
  });
  it("with a video in its text or beside it", () => {
    const item = (inside: string) => one(`<rss xmlns:media="http://search.yahoo.com/mrss/"><channel><title>B</title><link>https://b.example/</link><item><title>T</title><link>https://b.example/1</link><description>&lt;p&gt;Read this.&lt;/p&gt;&lt;iframe src="https://www.youtube.com/embed/abc"&gt;&lt;/iframe&gt;&lt;video src="https://b.example/v.mp4"&gt;&lt;/video&gt;</description>${inside}</item></channel></rss>`).plays;
    expect(item("")).toBeUndefined();
    expect(item(`<media:content url="https://b.example/v.mp4" type="video/mp4" medium="video" duration="30"/>`)).toBeUndefined();
    expect(item(`<media:content url="https://b.example/p.jpg" medium="image"/>`)).toBeUndefined();
  });
});

describe("a stranger's addresses", () => {
  it.each(["javascript:alert(1)//a.mp3", "file:///etc/a.mp3", "data:audio/mpeg;base64,AA", "https://you@bank.example/a.mp3", "//", ""])("%s is not opened", (audio) => expect(episode({ audio }).plays).toBeUndefined());
  it("nor taken for a picture, and markup in them stays an address", () => {
    expect(episode({ more: `<itunes:image href="javascript:alert(1)"/>` }, "").plays).toEqual({ kind: "hear", url: "https://sound.example/0.mp3" });
    expect(episode({ audio: "https://sound.example/&quot;&gt;&lt;script&gt;.mp3" }).plays?.url).toBe("https://sound.example/%22%3E%3Cscript%3E.mp3");
  });
});

describe("times in the notes", () => {
  const p = (text: string, a?: string): Block => ({ t: "p", spans: [{ text, ...(a ? { a } : {}) }] });
  const yt: Plays = { kind: "watch", url: "https://www.youtube.com/watch?v=ovenbrick00", seconds: 4000 };
  const links = (blocks: Block[]) => blocks.flatMap((b) => ("spans" in b ? b.spans.flatMap((s) => (s.a ? [[s.text, s.a.replace(/^.*&t=/, "")]] : [])) : []));
  it("lead to that moment and change no word", () => {
    const from = [p("0:00 The wall\n12:30 The arch\n(1:02:05) Bread"), { t: "li", ordered: false, depth: 0, spans: [{ text: "Bye ", b: true as const }, { text: "1:05:00" }] } satisfies Block];
    const to = withMoments(from, yt);
    expect(links(to)).toEqual([["0:00", "0s"], ["12:30", "750s"], ["1:02:05", "3725s"], ["1:05:00", "3900s"]]);
    expect(to.map((b) => "spans" in b && b.spans.map((s) => s.text).join(""))).toEqual(from.map((b) => "spans" in b && b.spans.map((s) => s.text).join("")));
  });
  it("only where they are times of the video", () => {
    expect(links(withMoments([p("Live at 21:30 tonight\nSee you")], yt))).toEqual([]);
    expect(links(withMoments([p("12:30 One time alone")], yt))).toEqual([]);
    expect(links(withMoments([p("0:10 a\n0:20 b\n2:00:00 past its end\n12:99 nonsense\n1:2:3:4 no")], yt))).toHaveLength(2);
    expect(withMoments([p("0:10 a\n0:20 b")], { ...yt, url: "https://tube.example/w/drawer" })).toEqual([p("0:10 a\n0:20 b")]);
  });
  it("on YouTube alone", () => {
    expect(addressAt("https://youtu.be/ovenbrick00?si=1", 5)).toBe("https://www.youtube.com/watch?v=ovenbrick00&t=5s");
    for (const u of ["https://www.youtube.com/shorts/ovenbrick00", "https://youtube.com.evil.example/watch?v=ovenbrick00", "https://evil.example/?https://www.youtube.com/watch?v=ovenbrick00"]) expect(addressAt(u, 5), u).toBeUndefined();
  });
});

it("a kept copy is never empty: its address stands where there are no words", () => {
  const plays: Plays = { kind: "watch", url: "https://v.example/1", picture: "https://v.example/1.jpg" };
  expect(blocksToKeep(playsBlocks(plays, []), "https://v.example/1")).toEqual([{ t: "img", src: plays.picture, alt: "" }, { t: "p", spans: [{ text: "https://v.example/1", a: "https://v.example/1" }] }]);
  expect(playsBlocks(plays, [{ t: "img", src: "https://v.example/1.jpg", alt: "x" }])).toHaveLength(1);
});

// ------------------------------------------------------------------ in the worker

describe("finding a channel or a show", () => {
  const find = (web: Parameters<typeof fake>[0] extends infer O | undefined ? NonNullable<O extends { web?: infer W } ? W : never> : never, url: string) => { const f = fake({ web }); return f.worker["articles.site.find.v1"]({ url }, f.ctx); };
  const feeds = { [CHANNEL_FEED]: youtube(), "https://ferry.example/feed.xml": podcast([{}, {}, {}]) };
  it.each([`https://www.youtube.com/channel/${ID}`, "https://www.youtube.com/@slowoven", "youtube.com/@slowoven/videos"])("by the page that names its posts: %s", async (url) => {
    const at = url.startsWith("https:") ? url : `https://${url}`;
    const { feeds: [f] } = await find({ ...feeds, [at]: channelPage() }, url);
    expect(f).toMatchObject({ feed: CHANNEL_FEED, title: "Slow Oven", plays: "watch", perWeek: expect.any(Number) } satisfies Partial<FeedPreview> | object);
  });
  it("by the id in its address when its page does not say, and by nothing else", async () => {
    expect((await find({ ...feeds, [`https://www.youtube.com/channel/${ID}/videos`]: channelPage(false) }, `https://www.youtube.com/channel/${ID}/videos`)).feeds[0]?.feed).toBe(CHANNEL_FEED);
    expect((await find({ ...feeds, "https://www.youtube.com/@slowoven": channelPage(false) }, "https://www.youtube.com/@slowoven")).feeds).toEqual([]);
    expect((await find({ ...feeds, [`https://tube.example/channel/${ID}`]: "<html></html>" }, `https://tube.example/channel/${ID}`)).feeds).toEqual([]);
  });
  it("by the page of a show; a site that writes says nothing of the kind", async () => {
    const page = `<html><head><link rel="alternate" type="application/rss+xml" title="Night Ferry" href="/feed.xml"></head></html>`;
    expect((await find({ ...feeds, "https://ferry.example/": page }, "ferry.example")).feeds[0]).toMatchObject({ title: "Night Ferry", plays: "hear" });
    expect((await find({ "https://river.example/": rss([{ n: 1 }, { n: 2 }]) }, "river.example")).feeds[0]).not.toHaveProperty("plays");
  });
  it("says when an address can be neither followed nor saved", async () => {
    const web = { "https://home.example/": hostError("forbidden"), "https://down.example/": hostError("upstream_error"), "https://shut.example/": { status: 403, body: "" }, "https://tired.example/": { status: 503, body: "" }, "https://plain.example/": "<html></html>" };
    for (const [host, closed] of [["home", true], ["gone", true], ["shut", true], ["down", undefined], ["tired", undefined], ["plain", undefined]] as const) expect((await find(web, `https://${host}.example/`)).closed, host).toBe(closed);
  });
});

const setUp = async (feed: string) => {
  const f = fake({ web: { [AT]: feed } });
  const { site } = await f.worker["articles.site.follow.v1"]({ feed: AT }, f.ctx);
  const posts = async () => (await f.worker["articles.posts.list.v1"]({ scope: "new" }, f.ctx)).posts;
  return { f, site, posts };
};

describe("kept", () => {
  it("posts of before are filled in by the next check, and stay read and old", async () => {
    const { f, site, posts } = await setUp(podcast([{}, {}, {}, {}, {}]));
    const [first] = await posts();
    await f.worker["articles.posts.mark.v1"]({ items: [{ siteId: site.id, id: first?.id ?? "" }], read: true }, f.ctx);
    // As an older version kept them.
    const key = KEYS.posts(site.id), was = (f.store.get(key) as (Post & { stamp: string })[]).map(({ plays: _p, ...p }) => ({ ...p, partial: true, stamp: "older" }));
    f.store.set(key, was);
    expect((await posts())[0]).not.toHaveProperty("plays");
    f.web[AT] = podcast([{}, {}, {}, {}, {}]).replace("What the mate", "What our mate");
    expect(await f.worker["articles.refresh.v1"]({ force: true }, f.ctx)).toMatchObject({ added: 0 });
    const now = f.store.get(key) as Post[];
    expect(now.map((p) => [p.id, p.readAt, p.old, p.seenAt])).toEqual(was.map((p) => [p.id, p.readAt, p.old, p.seenAt]));
    expect(now.every((p) => p.plays?.kind === "hear" && !p.partial)).toBe(true);
    // A length that comes later is taken over too, without touching the text.
    f.web[AT] = podcast([{ duration: "12:00" }, {}, {}, {}, {}]).replace("What the mate", "What our mate");
    expect(await f.worker["articles.refresh.v1"]({ force: true }, f.ctx)).toMatchObject({ added: 0 });
    expect((f.store.get(key) as Post[])[0]?.plays?.seconds).toBe(720);
  });

  it("a saved copy says what it is, only when it is of that post", async () => {
    const { f, site, posts } = await setUp(podcast([{ duration: "12:00" }]));
    const [p] = await posts();
    const put = async (url: string, fromPost?: { siteId: string; id: string }) => (await f.worker["articles.saved.put.v1"]({ url, title: "x", blocks: [{ t: "p", spans: [{ text: "notes" }] }], ...(fromPost ? { fromPost } : {}), ...({ plays: { kind: "watch", url: "javascript:x" } } as object) }, f.ctx)).page;
    expect((await put("https://ferry.example/0", { siteId: site.id, id: p?.id ?? "" })).plays).toMatchObject({ kind: "hear", seconds: 720 });
    expect((await put("https://ferry.example/0")).plays).toMatchObject({ kind: "hear" }); // saved again from the Browser
    expect((await put("https://other.example/0", { siteId: site.id, id: p?.id ?? "" })).plays).toBeUndefined();
  });

  it("is found by the words of its notes, and says what it is", async () => {
    const { f } = await setUp(podcast([{ notes: "<p>With the engine room in October.</p>" }]));
    expect((await f.worker["articles.search.v1"]({ query: "engine october" }, f.ctx)).found[0]).toMatchObject({ title: "Crossing 0", plays: "hear", line: expect.stringContaining("engine room") });
  });

  it("the word for its kind leaves out all of a site's, and no line is asked for", async () => {
    const { f, site, posts } = await setUp(podcast([{}, { type: "text/plain", notes: words(300) }]));
    const [p] = await posts();
    expect(await f.worker["articles.line.write.v1"]({ siteId: site.id, id: p?.id ?? "" }, f.ctx)).toEqual({ line: { siteId: site.id, id: p?.id } });
    await f.worker["articles.words.add.v1"]({ kind: "left", text: "podcast", siteId: site.id }, f.ctx);
    expect((await posts()).map((x) => x.title)).toEqual(["Crossing 1"]);
    // One that comes later too.
    f.web[AT] = podcast([{ guid: "later", title: "Later", ago: 0 }, { type: "text/plain", notes: words(300) }]);
    await f.worker["articles.refresh.v1"]({ force: true }, f.ctx);
    expect((await posts()).map((x) => x.title)).toEqual(["Crossing 1"]);
  });

  it("the widget and the launcher say how long, and open what plays", async () => {
    const { f, site, posts } = await setUp(podcast([{ duration: "1:12:17" }]));
    const w = await f.worker["articles.widget.new.v1"]({}, f.ctx);
    expect(w.items?.[0]).toMatchObject({ subtitle: "Night Ferry · Podcast, 1 h 12 min", icon: "speaker" });
    expect(newWidget({ s: { title: "S", count: 1, items: [{ id: "a", title: "Old", at: Date.now(), seenAt: Date.now() }] } }, true).items?.[0]).toMatchObject({ subtitle: "S", icon: "reader" });
    const item = (newScreen([site], await posts()) as { sections: { items: LauncherItem[] }[] }).sections[0]?.items[0];
    expect(item?.tags).toEqual([{ text: "Podcast" }, { text: "1 h 12 min" }]);
    expect(item?.actions?.map((a) => a.title)).toEqual(["Open in Articles", "Listen", "Open on its site", "Copy address", "Mark as seen"]);
    expect(item?.actions?.[1]).toMatchObject({ do: "link", url: "https://sound.example/0.mp3" });
    const video = (savedScreen([{ id: "p", url: "https://v.example/1", title: "V", site: "S", excerpt: "", savedAt: 1, words: 9, bytes: 1, pictures: 0, picturesFound: 0, plays: { kind: "watch", url: "https://v.example/1" } } satisfies SavedPage]) as { items: LauncherItem[] }).items[0];
    expect(video?.actions?.map((a) => a.title)).toEqual(["Open in Articles", "Watch", "Copy address", "Remove page"]);
  });
  it("says the day a page was saved by the person's own clock", () => {
    const zone = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      const page = { id: "p", url: "https://v.example/1", title: "V", site: "S", excerpt: "", savedAt: Date.parse("2026-12-25T02:00:00Z"), words: 9, bytes: 1, pictures: 0, picturesFound: 0 } satisfies SavedPage;
      const item = (savedScreen([page]) as { items: LauncherItem[] }).items[0];
      expect(item?.detail?.facts?.[0]).toEqual({ label: "Saved", value: "2026-12-24" });
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });
});
