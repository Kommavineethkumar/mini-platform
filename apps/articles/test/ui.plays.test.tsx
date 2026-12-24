// @vitest-environment happy-dom
// Videos and episodes on the screens: what a row says, what the top of New adds up, opening, saving, and the Add dialog.
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { WATCH, withPlays } from "../lab/plays";
import { fakeVoice } from "../lab/voice";
import type { Post } from "../src/core/types";
import { editionOf, editionWords } from "../src/ui/words";
import { all, button, calls, host, key, must, press, row, settle, start, stop } from "./ui.setup";
afterEach(() => { stop(); vi.unstubAllGlobals(); Reflect.deleteProperty(window, "speechSynthesis"); });

const BRICK = "post:slowoven:brick", KILN = "post:slowoven:kiln", FERRY = "post:nightferry:crossing";
const begin = (o: Parameters<typeof start>[0] = {}) => start({ change: (s) => { withPlays(s); }, ...o });
const text = (sel: string) => document.querySelector(sel)?.textContent ?? "";
const rowText = (id: string) => row(id).closest(".row")?.textContent ?? "";
const buttons = () => all(".pane button").map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
const menu = () => all('[role="menuitem"]').map((m) => m.textContent ?? "");

it("a row says what it is and how long, and gives no minutes to read", async () => {
  await begin();
  expect(rowText(BRICK)).toMatch(/Video, 42 min$/);
  expect(rowText(KILN)).toMatch(/Video$/);
  expect(rowText(FERRY)).toMatch(/Podcast, 1 h 12 min$/);
  expect([BRICK, KILN, FERRY].map((id) => row(id).closest(".row")?.querySelector(".row-time")?.textContent)).toEqual(["", "", ""]);
});

it("adds reading up apart from watching and hearing, and guesses no length", () => {
  const post = (p: Partial<Post>): Post => ({ id: String(Math.random()), siteId: "a", title: "", url: "", at: 0, seenAt: 0, summary: "", words: 460, ...p });
  const video = (seconds?: number) => post({ plays: { kind: "watch", url: "x", ...(seconds ? { seconds } : {}) } }), sound = post({ plays: { kind: "hear", url: "x", seconds: 3600 } });
  const say = (...posts: Post[]) => editionWords(editionOf(posts));
  expect(say(post({}), post({}))).toBe("2 new from 1 site, about 4 minutes");
  expect(say(post({}), video(600), video(1200))).toBe("3 new from 1 site, about 2 minutes to read and 2 to watch (30 min)");
  expect(say(post({}), video(600), video(), sound)).toBe("4 new from 1 site, about 2 minutes to read and 3 to watch or hear (at least 1 h 10 min)");
  expect(say(video(), video())).toBe("2 new from 1 site, all to watch");
  expect(say(sound)).toBe("1 new from 1 site, to hear (1 h)");
  expect(say(post({ readAt: 1 }), { ...sound })).toBe("1 of 2 left, to hear (1 h)");
  expect(say({ ...sound, readAt: 1 }, post({ readAt: 1 }))).toBe("All 2 seen");
});

it("opens a video: one button that goes to its page, its description, and times that lead there", async () => {
  await begin();
  await press(row(BRICK));
  await settle(20);
  expect(text(".art-by")).toBe("42 min");
  expect(calls("articles.picture.fetch.v1")).toContainEqual({ url: "https://pictures.example/oven.png" });
  expect(buttons().filter((b) => /Watch|Listen|Open page|whole/.test(b ?? ""))).toEqual(["Watch"]);
  expect(must(all(".pane .btn").find((b) => b.textContent === "Watch")).className).toContain("primary");
  await press("Watch");
  await press(must(all(".notes a").find((a) => a.textContent === "12:30")));
  expect(host.now.opened).toEqual([WATCH, `${WATCH}&t=750s`]);
  expect(rowText(BRICK)).toContain("Seen");
  await press("More for this article");
  expect(menu().some((m) => m.startsWith("Mark as not seen"))).toBe(true);
});

it("opens an episode: its sound from the button, its own page beside it", async () => {
  await begin();
  await press(row(FERRY));
  expect(text(".art-by")).toBe("Hana Voss" + "Season 4, episode 57" + "1 h 12 min");
  await press("Listen"); await press("Open page");
  expect(host.now.opened).toEqual(["https://sound.nightferry.example/57.mp3", "https://nightferry.example/57"]);
  expect(all(".notes a").map((a) => a.textContent)).toEqual(["The full transcript is on our site"]); // its times are only words
});

it("never has two things called Listen: an episode is not read aloud, and an article is", async () => {
  const v = fakeVoice();
  vi.stubGlobal("speechSynthesis", v.engine); vi.stubGlobal("SpeechSynthesisUtterance", v.Utterance); Object.assign(window, { speechSynthesis: v.engine });
  await begin();
  await press(row(FERRY)); await settle(20);
  await key("l", must(document.querySelector(".pane .scroll")));
  await press("More for this article");
  expect([v.engine.said.length, menu().some((m) => /aloud|Listen/.test(m))]).toEqual([0, false]);
  await key("Escape");
  await press(row("post:smallrepairs:chair")); await settle(20);
  await press("More for this article");
  expect(menu().filter((m) => /aloud|Listen/.test(m))).toEqual([expect.stringMatching(/^Read aloud/)]);
});

it("says so when a site sent no description, and offers no page to fetch", async () => {
  await begin();
  await press(row(KILN));
  expect(text(".notes")).toBe("Its site sent no description.");
  expect(document.querySelector(".short")).toBeNull();
});

it("saves the description and the address, and never the page of the player", async () => {
  await begin();
  await press(row(BRICK)); await press("Save"); await settle(20);
  await press("Back").catch(() => key("Escape"));
  row(KILN).focus(); await key("s"); await settle(20);
  const [brick, kiln] = calls("articles.saved.put.v1").map((c) => JSON.stringify(c)).filter((c) => c.includes("slowoven"));
  expect(brick).toContain("one mistake that I left in");
  expect(brick).toContain('"site":"Slow Oven"');
  expect(kiln).toContain('"a":"https://www.youtube.com/watch?v=kilnbread01"');
  expect(calls("articles.page.fetch.v1")).toEqual([]);
  await press("Saved");
  const saved = all(".row").find((r) => r.textContent?.includes("bread oven"))?.textContent;
  expect(saved).toContain("Video, 42 min");
  expect(saved).toContain("Description on this device");
});

it("a kept copy says that watching needs a connection, and is finished once it was watched", async () => {
  await begin();
  await press(row(BRICK)); await press("Save"); await settle(20);
  await press("Saved"); await press(must(all(".rows .row-hit").find((r) => r.textContent?.includes("bread oven")))); await settle(20);
  expect(text(".plays p")).toBe("The description and the picture are kept on this device. Watching needs a connection.");
  expect(calls("articles.saved.progress.v1")).toEqual([]);
  await press("Watch");
  expect(calls("articles.saved.progress.v1")).toEqual([expect.objectContaining({ progress: 1, finished: true })]);
});

it("keeps a channel ready offline without asking for its pages", async () => {
  await begin({ change: (s) => { withPlays(s); s.sites = s.sites.filter((x) => x.id === "slowoven").map((x) => ({ ...x, offline: true })); s.posts = s.posts.filter((p) => p.siteId === "slowoven"); } });
  await settle(60);
  expect(JSON.stringify(calls("articles.saved.put.v1")[0])).toContain("one mistake that I left in");
  expect(calls("articles.page.fetch.v1")).toEqual([]);
});

it("the site's page and its offline switch say what it is", async () => {
  await begin({ params: { tab: "sites" } });
  await settle(20);
  await press(row("site:slowoven")); await settle(20);
  expect(text(".site-head")).toContain("Videos");
  expect(text(".site-set")).toContain("Watching needs a connection.");
});

it("offers to leave out all videos", async () => {
  await begin();
  row(BRICK).focus(); await key("f");
  await press("Video");
  expect(calls("articles.words.add.v1")).toEqual([{ kind: "left", text: "Video", siteId: "slowoven" }]);
  expect(document.querySelector(`[data-row="${BRICK}"]`)).toBeNull();
  expect(row(FERRY)).toBeTruthy();
});

it("the short version has its title and length, and asks for no line", async () => {
  await begin({ settings: { labsShort: true } });
  await press("The short version"); await settle(20);
  expect(rowText(BRICK)).toBe("Building a bread oven out of one broken wallVideo, 42 min");
  expect(calls("articles.line.write.v1").some((c) => /slowoven|nightferry/.test(JSON.stringify(c)))).toBe(false);
});

it("a post kept by an older version opens as it did", async () => {
  await begin({ change: (s) => { withPlays(s); s.posts = s.posts.map(({ plays: _p, ...p }) => p); } });
  await press(row(BRICK));
  expect(text(".art-body")).toContain("Three days, 212 old bricks");
  expect(document.querySelector(".plays")).toBeNull();
});

it("Add names the kind, and offers nothing for an address that cannot work", async () => {
  await begin({ params: { add: "smallhours.example" } });
  await settle(20);
  expect(text(".add-site .row-facts")).toBe("Podcast" + "smallhours.example" + "About once a week");
  stop();
  await begin({ params: { intent: "share.url", data: { url: "https://192.168.1.1/" } } });
  await settle(20);
  expect(text(".add-found")).toBe("This address is not on the public web.");
  expect(all('[role="dialog"] button').map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Close"]);
  await key("Enter", must(document.querySelector('[role="dialog"] input')));
  expect(calls("articles.page.fetch.v1")).toEqual([]);
});

it("Add offers to try again when it could not ask", async () => {
  host.now.fail.clear();
  await begin();
  host.now.fail.set("articles.site.find.v1", new Error("Mini could not ask."));
  await act(async () => { host.now.go({ add: "fernandink.example" }); });
  await settle(60);
  expect(all(".add-found button").map((b) => b.textContent)).toEqual(["Try again"]);
  host.now.fail.clear();
  await press("Try again"); await settle(20);
  expect(button("Follow")).toBeTruthy();
});
