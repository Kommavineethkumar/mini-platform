// #scene=plays: a video channel and a podcast beside the sites that write. The names, addresses and people are made up.
import type { FeedPreview, Post, Site } from "../src/core/types";
import type { Sample } from "./data";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const svg = (w: number, h: number, inside: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${inside}</svg>`)}`;
/** As YouTube sends them: four by three, with black bars over and under the picture. */
const oven = svg(480, 360, `<rect width="480" height="360" fill="#000"/><rect y="45" width="480" height="270" fill="#4a3629"/><rect y="230" width="480" height="85" fill="#7d5f43"/><path d="M150 230a90 90 0 0 1 180 0z" fill="#241812"/><path d="M185 230a55 55 0 0 1 110 0z" fill="#e88a3c"/><path d="M210 230a30 30 0 0 1 60 0z" fill="#f8cf7a"/><g fill="#caa57a"><ellipse cx="90" cy="236" rx="34" ry="15"/><ellipse cx="392" cy="238" rx="40" ry="17"/></g>`);
const face = svg(800, 800, `<rect width="800" height="800" fill="#1f3b43"/><circle cx="400" cy="330" r="150" fill="#f0c98d"/><g fill="none" stroke="#f0c98d" stroke-width="16"><path d="M120 560q70-50 140 0t140 0 140 0 140 0"/><path d="M120 630q70-50 140 0t140 0 140 0 140 0" opacity=".6"/></g>`);

export const CHANNEL = "https://www.youtube.com/channel/UCslowoven00000000000aa", WATCH = "https://www.youtube.com/watch?v=ovenbrick01";
export function withPlays(data: Sample, now = Date.now()): Sample {
  const pic = (name: string, src: string) => { const url = `https://pictures.example/${name}.png`; data.pictures[url] = src; return url; };
  const P = { oven: pic("oven", oven), face: pic("face", face) };
  const site = (id: string, title: string, home: string, perWeek: number): Site => ({ id, title, home, feed: `${home}/posts.xml`, addedAt: now - 90 * DAY, checkedAt: now - 12 * MIN, okAt: now - 12 * MIN, perWeek });
  data.sites.push(site("slowoven", "Slow Oven", CHANNEL, 0.6), site("nightferry", "Night Ferry", "https://nightferry.example", 0.7));
  const post = (p: Omit<Post, "seenAt" | "words" | "at"> & { ago: number }, html?: string) => { const { ago, ...rest } = p; data.posts.push({ ...rest, at: now - ago, seenAt: now - ago, words: 90 }); if (html) data.bodies[p.id] = html; };
  post({ id: "brick", siteId: "slowoven", ago: 7 * HOUR, title: "Building a bread oven out of one broken wall", url: WATCH, author: "Slow Oven", summary: "Three days, 212 old bricks and one mistake that I left in. The plans are free.", plays: { kind: "watch", url: WATCH, seconds: 2531, picture: P.oven } },
    `<p>Three days, 212 old bricks and one mistake that I left in. The plans are free: https://slowoven.example/plans</p><p>0:00 The wall<br>4:12 Sorting the bricks<br>12:30 The arch, and why it fell<br>21:05 The arch again<br>38:40 First bread</p><p>Music: a neighbour, practising.</p>`);
  post({ id: "kiln", siteId: "slowoven", ago: 6 * DAY, title: "Can you bake in a kiln? (yes, once)", url: "https://www.youtube.com/watch?v=kilnbread01", author: "Slow Oven", summary: "", plays: { kind: "watch", url: "https://www.youtube.com/watch?v=kilnbread01" } });
  for (const [i, days] of [15, 26, 33, 47].entries()) post({ id: `oven-old-${i}`, siteId: "slowoven", ago: days * DAY, title: ["Flour from the mill next door", "A lid is half an oven", "Baking in the rain", "What the smoke told me"][i] ?? "", url: `https://www.youtube.com/watch?v=ovenold0${i}aa`, summary: "", old: true, plays: { kind: "watch", url: `https://www.youtube.com/watch?v=ovenold0${i}aa`, seconds: 900 + i * 300 } });
  const file = "https://sound.nightferry.example/57.mp3";
  post({ id: "crossing", siteId: "nightferry", ago: 15 * HOUR, title: "The last crossing before the storm", url: "https://nightferry.example/57", author: "Hana Voss", summary: "The mate of the 22:40 remembers the night they turned back. With the sound of the engine room, recorded in October.", plays: { kind: "hear", url: file, seconds: 4337, picture: P.face, episode: 57, season: 4 } },
    `<p>The mate of the 22:40 remembers the night they turned back. With the sound of the engine room, recorded in October.</p><h3>In this episode</h3><ul><li>03:10 Why a ferry waits for a train</li><li>27:45 The turn</li><li>58:20 What the passengers sang</li></ul><p>Recorded on board by Hana Voss. <a href="https://nightferry.example/57">The full transcript is on our site</a>.</p>`);
  for (const [i, days] of [14, 25, 36, 49].entries()) post({ id: `ferry-old-${i}`, siteId: "nightferry", ago: days * DAY, title: ["A tide table, read aloud", "The dog who boards alone", "Fog, in three voices", "Lost property"][i] ?? "", url: `https://nightferry.example/${56 - i}`, summary: "", old: true, readAt: now - days * DAY + HOUR, plays: { kind: "hear", url: `https://sound.nightferry.example/${56 - i}.mp3`, seconds: 2400 + i * 700, episode: 56 - i, season: 4 } });
  const offer = (host: string, f: FeedPreview) => { data.feeds[host] = [f]; };
  offer("quietworkshop.example", { feed: "https://quietworkshop.example/feeds/videos.xml", home: "https://quietworkshop.example/c/bench", title: "Quiet Workshop", perWeek: 0.5, plays: "watch", latest: [{ title: "A drawer that closes by itself", at: now - 3 * DAY, url: "https://quietworkshop.example/w/a" }, { title: "Sharpening without talking", at: now - 17 * DAY, url: "https://quietworkshop.example/w/b" }, { title: "Forty joints in one plank", at: now - 30 * DAY, url: "https://quietworkshop.example/w/c" }] });
  offer("smallhours.example", { feed: "https://smallhours.example/feed.xml", home: "https://smallhours.example/", title: "Small Hours", perWeek: 1, plays: "hear", latest: [{ title: "The baker, the nurse and the fox", at: now - 2 * DAY, url: "https://smallhours.example/31" }, { title: "Who sweeps the platform", at: now - 9 * DAY, url: "https://smallhours.example/30" }] });
  return data;
}
