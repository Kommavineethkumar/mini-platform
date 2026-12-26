// @vitest-environment happy-dom
// The lists and what the keyboard, the menus and links into the app do.
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { all, button, calls, host, key, must, press, row, settle, start, stop, type } from "./ui.setup";
afterEach(stop);

const LIMPET = "post:tidepoolnotes:limpet", KUDAI = "post:mazhai:kudai";
/** What the person saved: a site that is ready offline gets copies of its own beside it. */
const puts = () => calls("articles.saved.put.v1").filter((i) => !(i as { auto?: boolean }).auto);
const text = () => document.body.textContent ?? "";

it("shows one finite edition, quiet sites first, and ends it", async () => {
  await start();
  expect(document.querySelector(".edition")?.textContent).toBe("21 new from 5 sites, about 38 minutes");
  expect(all(".head-title").map((h) => h.textContent)).toEqual(["Tide Pool Notes", "மழைக் குறிப்புகள்", "Small Repairs", "The Slow Compiler", "The Harbour Ledger"]);
  expect(document.querySelector(".end")?.textContent).toMatch(/^That's everything new\.Last looked a moment ago\.Look again$/);
  expect(all('main button.primary').map((b) => b.textContent)).toEqual(["Add"]);
});

it("folds a busy site and opens the rest in place, with the keyboard on the first of them", async () => {
  await start();
  const before = all('[data-row^="post:harbourledger"]').length;
  await press("12 more from The Harbour Ledger");
  await settle(40);
  expect(all('[data-row^="post:harbourledger"]')).toHaveLength(before + 12);
  expect(document.activeElement).toBe(all('[data-row^="post:harbourledger"]')[before]);
});

it("opens a post over the list, marks it read, and comes back to the same row", async () => {
  await start();
  await press(row(LIMPET));
  expect(document.querySelector(".pane h1")?.textContent).toBe("The limpet that goes home");
  expect(document.activeElement).toBe(document.querySelector(".pane h1"));
  expect(document.querySelector(".side")?.hasAttribute("inert")).toBe(true);
  expect(calls("articles.posts.mark.v1")).toEqual([{ items: [{ siteId: "tidepoolnotes", id: "limpet" }], read: true }]);
  expect(host.now.titles.at(-1)).toBe("The limpet that goes home");
  await key("Escape");
  expect(document.querySelector(".pane")).toBeNull();
  expect(document.activeElement).toBe(row(LIMPET));
  // It stays for this visit, dimmed and said in a word.
  expect(row(LIMPET).closest(".row")?.hasAttribute("data-dim")).toBe(true);
  expect(row(LIMPET).closest(".row")?.textContent).toContain("Read");
  expect(document.querySelector(".edition")?.textContent).toContain("20 of 21 left");
});

it("moves with J, K and the arrows as one Tab stop, and leaves typing alone", async () => {
  await start();
  expect(all('[data-row][tabindex="0"]')).toHaveLength(1);
  await key("j");
  expect(document.activeElement).toBe(row(LIMPET));
  await key("ArrowDown");
  expect(document.activeElement).toBe(row(KUDAI));
  expect(all('[data-row][tabindex="0"]')).toEqual([row(KUDAI)]);
  await key("k");
  expect(document.activeElement).toBe(row(LIMPET));
  await press("Add");
  const box = must(document.querySelector("input"));
  expect((await key("j", box)).defaultPrevented).toBe(false);
  expect((await key("r", box)).defaultPrevented).toBe(false);
});

it("goes to the next post with J while reading, opens the page with O and saves with S", async () => {
  await start();
  await press(row(LIMPET));
  expect((await key("ArrowDown")).defaultPrevented).toBe(false);
  await key("j");
  expect(document.querySelector(".pane h1")?.textContent).toBe("குடை மறந்த நாள்");
  await key("o");
  expect(host.now.opened).toEqual(["https://mazhai.example/kudai"]);
  await key("s");
  expect(puts()).toMatchObject([{ url: "https://mazhai.example/kudai", fromPost: { siteId: "mazhai", id: "kudai" } }]);
  expect(must(document.querySelector(".pane [aria-pressed]")).getAttribute("aria-pressed")).toBe("true");
});

it("shows the list beside the article when there is room, and Escape goes to the row first", async () => {
  await start({ width: 1400 });
  expect(document.querySelector(".front")?.textContent).toContain("21 new posts to read");
  await press("Start reading");
  expect(document.querySelector(".side")?.hasAttribute("inert")).toBe(false);
  expect(row(LIMPET).getAttribute("aria-current")).toBe("true");
  expect(all(".pane button").some((b) => b.textContent === "Back")).toBe(false);
  await key("Escape");
  expect(document.activeElement).toBe(row(LIMPET));
  expect(document.querySelector(".pane")).not.toBeNull();
  await key("Escape");
  expect(document.querySelector(".pane")).toBeNull();
});

it("closes a menu or a dialog with Escape before the article under it", async () => {
  await start();
  await press(row(LIMPET));
  await press("More for this article");
  expect(document.querySelector(".mini-menu")).not.toBeNull();
  await key("Escape");
  expect(document.querySelector(".mini-menu")).toBeNull();
  expect(document.querySelector(".pane")).not.toBeNull();
  await key("?");
  await key("Escape");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.querySelector(".pane")).not.toBeNull();
});

it("keeps Open page within reach on a very narrow screen", async () => {
  await start({ width: 300 });
  await press(row(LIMPET));
  expect(all(".pane .top button").map((b) => b.textContent || b.getAttribute("aria-label"))).toEqual(["Back", "Save", "Look", "More for this article"]);
  await press("More for this article");
  await press(must(all('[role="menuitem"]')[0]));
  expect(host.now.opened).toEqual(["https://tidepoolnotes.example/limpet"]);
});

it("marks all as read from More, with a way back", async () => {
  await start();
  await press("More"); await press("Mark all as read");
  expect(document.querySelector(".edition")?.textContent).toBe("All 21 read");
  await press("Undo");
  expect(document.querySelector(".edition")?.textContent).toContain("21 new");
  expect(calls("articles.posts.mark.v1").at(-1)).toMatchObject({ read: false });
});

it("puts a change back when it could not be made, and says so", async () => {
  await start();
  host.now.fail.set("articles.posts.mark.v1", new Error("The store is full."));
  await press("More"); await press("Mark all as read");
  expect(document.querySelector(".edition")?.textContent).toContain("21 new");
  expect(text()).toContain("The store is full.");
});

it("groups saved pages, and removes one with undo", async () => {
  await start();
  await press("Saved");
  expect(all(".head-title").map((h) => h.textContent)).toEqual(["Left off", "Not started", "Finished"]);
  expect(row("page:bread").closest(".row")?.textContent).toContain("On this device, 1.2 MB");
  expect(row("page:bread").closest(".row")?.textContent).toMatch(/minutes? left/);
  await press("Remove A year of looking at one wall");
  expect(all(".head-title").map((h) => h.textContent)).toEqual(["Left off", "Not started"]);
  await press("Undo");
  expect(row("page:moss")).toBeTruthy();
});

it("shows a site's own page: every post, the offline switch, rename and unfollow with undo", async () => {
  await start();
  await press("Sites");
  expect(row("site:kiteweather").closest(".row")?.textContent).toMatch(/The site does not answer\. It last answered on /);
  await press(row("site:smallrepairs"));
  expect(all('[data-row^="post:"]')).toHaveLength(8);
  const offline = must(document.querySelector<HTMLElement>('[role="switch"]'));
  expect(offline.getAttribute("aria-checked")).toBe("true");
  await press(offline);
  expect(calls("articles.site.update.v1")).toEqual([{ id: "smallrepairs", offline: false }]);
  await press("Site options"); await press("Rename");
  await type("Name", "Repairs"); await press("Save name");
  expect(document.querySelector(".site-title")?.textContent).toBe("Repairs");
  await press("Site options"); await press("Unfollow");
  expect(document.querySelector('[data-row="site:smallrepairs"]')).toBeNull();
  await press("Undo");
  expect(row("site:smallrepairs")).toBeTruthy();
});

it("welcomes a first visit with one next step", async () => {
  await start({ width: 1000, change: (s) => { s.sites = []; s.posts = []; s.saved = []; } });
  expect(document.querySelector("main h1")?.textContent).toBe("A quiet place to read");
  expect(all("main button").map((b) => b.textContent)).toEqual(["Add a site or a page", "Bring sites from another reader"]);
  expect(all("main button.primary")).toHaveLength(1);
});

it("shows what a site sends before following it", async () => {
  await start();
  await press("Add");
  await type("Address", "fernandink.example");
  await settle(700);
  const box = must(document.querySelector('[role="dialog"]'));
  expect(box.textContent).toContain("About twice a week");
  expect(all(".add-posts li")).toHaveLength(3);
  expect(all('[role="dialog"] button.primary').map((b) => b.textContent)).toEqual(["Follow"]);
  await press("Follow");
  expect(calls("articles.site.follow.v1")).toEqual([{ feed: "https://fernandink.example/feed.xml", home: "https://fernandink.example/", title: "Fern & Ink" }]);
  expect(text()).toContain("Its 3 latest posts are under New.");
});

it("still offers to save a page when nothing can be followed", async () => {
  await start({ params: { add: "https://nofeeds.example/story" } });
  await settle(30);
  expect(document.querySelector(".add-note")?.textContent).toContain("cannot be followed");
  await press("Save page");
  expect(puts()).toMatchObject([{ url: "https://nofeeds.example/story" }]);
  await press("Read now");
  expect(document.querySelector(".pane")?.textContent).toContain("fetched from the page itself");
});

it("opens a shared page in Add with Save page ready", async () => {
  await start({ params: { intent: "share.url", data: { url: "https://fernandink.example/leaf" } } });
  await settle(30);
  expect((document.querySelector('[role="dialog"] input') as HTMLInputElement).value).toBe("https://fernandink.example/leaf");
  expect(all('[role="dialog"] button.primary').map((b) => b.textContent)).toEqual(["Save page"]);
});

it("goes where a link points", async () => {
  await start({ params: { post: { siteId: "slowcompiler", id: "names" } } });
  expect(document.querySelector(".pane h1")?.textContent).toBe("Naming is a cache too");
  host.now.go({ page: "bread" });
  await settle();
  expect(document.querySelector(".pane h1")?.textContent).toBe("Bread for people who are busy until Thursday");
});

it("keeps kept posts and saved pages open without a connection", async () => {
  await start();
  const e = Object.assign(new Error("offline"), { code: "network_error" });
  for (const a of ["articles.refresh.v1", "articles.picture.fetch.v1", "articles.page.fetch.v1"]) host.now.fail.set(a, e);
  await key("r");
  expect(document.querySelector(".end-sub")?.textContent).toContain("No connection right now.");
  await press(row(LIMPET));
  expect(document.querySelector(".art-body")?.textContent).toContain("A limpet looks like the least adventurous animal");
});

it("shows the shortcuts from the keyboard", async () => {
  await start();
  await key("?");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Next and previous post");
});

it("keeps copies for a site that is ready offline out of Saved, until Save is pressed", async () => {
  await start({ change: (d) => { d.sites = d.sites.map((s) => ({ ...s, offline: s.id === "mazhai" })); d.saved = []; } });
  await settle(60);
  expect(calls("articles.saved.put.v1")).toMatchObject([{ auto: true, fromPost: { siteId: "mazhai", id: "kudai" } }]);
  await press("Saved");
  expect(text()).toContain("No saved pages yet");
  await press("New");
  await press(row(KUDAI));
  await press("Save");
  expect(calls("articles.saved.progress.v1")).toMatchObject([{ keep: true }]);
  expect(must(document.querySelector(".pane [aria-pressed]")).getAttribute("aria-pressed")).toBe("true");
  expect(puts()).toEqual([]);
});

it("offers nothing to look for or to mark while only pages are saved, and all of it once a site is followed", async () => {
  const rows = () => all('[role="menuitem"]').map((r) => r.querySelector(".t")?.firstChild?.textContent);
  await start({ change: (s) => { s.sites = []; s.posts = []; } });
  await press("More");
  expect(rows()).toEqual(["Bring sites from another reader", "Keyboard shortcuts"]);
  await stop();
  await start();
  await press("More");
  expect(rows()).toEqual(["Look for new posts", "Mark all as read", "Words to watch or leave out", "Topics", "Bring sites from another reader", "Take your sites with you", "Keyboard shortcuts"]);
});

it("Look again keeps the keyboard while Mini looks, and asks once for two presses", async () => {
  await start();
  const again = button("Look again"), before = calls("articles.refresh.v1").length, call = host.now.mini.call;
  let done = () => {};
  const held = new Promise<void>((r) => { done = r; });
  host.now.mini.call = async (action, input) => { if (action === "articles.refresh.v1") await held; return call(action, input); };
  await press(again);
  expect([again.getAttribute("aria-busy"), (again as HTMLButtonElement).disabled]).toEqual(["true", false]);
  await press(again);
  done();
  await settle(30);
  expect(calls("articles.refresh.v1")).toHaveLength(before + 1);
  expect(document.activeElement).toBe(button("Look again"));
});

it("Try again leaves the keyboard on the page once the sites are here", async () => {
  await start({ host: (f) => { f.fail.set("articles.sites.list.v1", new Error("Mini was busy.")); } });
  expect(text()).toContain("Mini was busy.");
  host.now.fail.clear();
  await press("Try again");
  await settle(30);
  expect(text()).not.toContain("Mini was busy.");
  expect(document.activeElement?.closest(".scroll")).not.toBeNull();
});

it("asks nobody to pick from an empty list", async () => {
  await start({ width: 1400, change: (s) => { s.saved = []; } });
  const cover = () => document.querySelector(".front .cover-sub")?.textContent;
  await press("Saved");
  expect(cover()).toBe("What you save opens here, with or without a connection.");
  await press("Sites");
  expect(cover()).toBe("Pick one to see all of its posts.");
  stop();
  await start({ width: 1400, change: (s) => { s.sites = []; s.posts = []; } });
  await press("Sites");
  expect(cover()).toBe("The posts of each site you follow open here.");
});
