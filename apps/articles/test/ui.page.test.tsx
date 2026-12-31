// @vitest-environment happy-dom
// A site that offers no feed, as a person meets it: said before following, its posts fetched when opened, and plain words when it fails.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { problemWords } from "../src/ui/SitesTab";
import { forgetWhole } from "../src/ui/whole";
import { all, button, calls, host, must, press, settle, start, stop, type } from "./ui.setup";
beforeEach(forgetWhole);
afterEach(stop);

const PAGE = "https://stonebridge.example/letters/", FIRST = `${PAGE}favourite-side`;
const dialog = () => must(document.querySelector('[role="dialog"]')).textContent ?? "";
const add = async (address: string) => { await press("Add"); await type("Address", address); await settle(600); };
const rowNamed = (title: string) => must(all("[data-row]").find((r) => r.textContent?.includes(title)), title);
/** Opens a post, and waits for the page that is asked for once it shows. */
const open = async (title: string) => { await press(rowNamed(title)); await settle(); };
const followed = async (width?: number) => { await start(width ? { width } : {}); await add("stonebridge.example"); await press("Follow"); };

it("says before following that Mini will look at the page itself, and follows nothing by itself", async () => {
  await start();
  await add("stonebridge.example");
  expect(all(".add-site h3").map((h) => h.textContent)).toEqual(["Letters from Stonebridge"]);
  expect(all(".add-post").map((p) => p.lastElementChild?.textContent)).toEqual(["The bridge has a favourite side", "What the river took this winter", "A toll of one song, paid in advance"]);
  expect(all(".add-site .add-note").map((p) => p.textContent)).toEqual(["This site doesn't send its posts to other apps, so Mini will look at the page itself, once an hour at most, and may miss some."]);
  expect(dialog()).not.toMatch(/\b(?:feeds?|rss|scrap|selector)/i);
  expect(calls("articles.site.follow.v1")).toEqual([]);
  await press("Follow");
  expect(calls("articles.site.follow.v1")).toEqual([{ feed: PAGE, home: PAGE, title: "Letters from Stonebridge" }]);
});

it("says nothing of the kind for a site that offers its posts", async () => {
  await start();
  await add("fernandink.example");
  expect(all(".add-site h3")).toHaveLength(1);
  expect(dialog()).not.toContain("look at the page itself");
});

it("gets the whole post by itself when one is opened, once in a visit", async () => {
  await followed();
  await open("The bridge has a favourite side");
  expect(document.querySelector(".art-body")?.textContent).toContain("in the rain each bowl holds its own small sky");
  expect(document.querySelector(".short")).toBeNull();
  expect(document.querySelector(".art-by")?.textContent).toBe("1 minute");
  await press("Back");
  await open("The bridge has a favourite side");
  expect(document.querySelector(".art-body")?.textContent).toContain("Everybody in Stonebridge");
  expect(calls("articles.page.fetch.v1")).toEqual([{ url: FIRST }]);
});

it("says in words why the whole post did not come, and lets the person try again", async () => {
  await followed();
  host.now.fail.set("articles.page.fetch.v1", new Error("The site did not answer. Try again later."));
  await open("The bridge has a favourite side");
  expect(document.querySelector(".short")?.textContent).toContain("The text of this post is on its site.");
  expect(document.querySelector(".short")?.textContent).toContain("The site did not answer. Try again later.");
  expect(calls("articles.page.fetch.v1")).toHaveLength(1); // not again and again
  host.now.fail.clear();
  await press("Get the whole post");
  expect(document.querySelector(".art-body")?.textContent).toContain("Everybody in Stonebridge");
});

it("leaves a post that a feed sent in part to the person, as before", async () => {
  await start();
  await open("Council votes to keep the old lighthouse lit");
  expect(calls("articles.page.fetch.v1")).toEqual([]);
  expect(button("Get the whole post")).toBeTruthy();
});

it("says under Sites how the posts are found, and when they are no longer found", async () => {
  await followed();
  await press("Sites");
  await press(rowNamed("Letters from Stonebridge"));
  expect(document.querySelector(".site-head")?.textContent).toContain("Mini looks for its posts on the page itself, and may miss some.");
  const base = { id: "a", title: "A", home: PAGE, feed: PAGE, addedAt: 1, via: "page" as const, okAt: Date.now() - 5 * 3_600_000 };
  expect(problemWords({ ...base, problem: "Mini no longer finds the posts on this page" })).toBe("Mini no longer finds the posts on this page. It last found them 5 hours ago.");
  expect(problemWords({ ...base, problem: "Didn't answer" })).toBe("Didn't answer. It last answered 5 hours ago.");
});

it("offers the saved page also for the address as a phone shares it", async () => {
  await start();
  const page = must(host.now.data.saved.find((p) => !p.auto));
  await add(`${page.title} ${page.url.replace("https://", "https://www.")}?utm_source=phone`);
  expect(button("Read saved page")).toBeTruthy();
});

it("saves a saved page as a file of the person's own", async () => {
  let saved: Blob | undefined, name = "";
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { saved = b as Blob; return "blob:x"; });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { name = this.download; });
  try {
    await start(); await press("Saved");
    await press("More for Bread for people who are busy until Thursday"); await press("Save as a file"); await settle(100);
    expect(name).toBe("Bread for people who are busy until Thursday.md");
    expect(await must(saved).text()).toMatch(/^# Bread for people who are busy until Thursday\n\nThe Slow Kitchen, [^\n]+\n\n<https:\/\/slowkitchen\.example\/bread>\n\n[\s\S]*## Monday, two minutes\n\n/);
  } finally { vi.restoreAllMocks(); }
});

it("sends the address of a post or a saved page to an app the person picks", async () => {
  await start(); await press("More for Council votes to keep the old lighthouse lit"); await press("Send to…");
  expect(host.now.shared.at(-1)).toEqual({ intent: "share.url", choose: true, data: { url: expect.stringMatching(/^https:/), title: "Council votes to keep the old lighthouse lit" } });
  await press("Saved"); await press("More for In praise of the short queue"); await press("Send to…");
  expect(host.now.shared.at(-1)).toMatchObject({ choose: true, data: { url: "https://pedestrian.example/queues", title: "In praise of the short queue" } });
});
