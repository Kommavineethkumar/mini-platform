// @vitest-environment happy-dom
// The short version as a person meets it: nothing before the press, one line a post, and a page that always ends.
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import type { Fake } from "../lab/fake";
import type { Sample } from "../lab/data";
import { LINES, withStories } from "../lab/short";
import { AT_MOST, AT_ONCE } from "../src/ui/shortRun";
import { all, button, calls, host, key, must, press, row, settle, start, stop } from "./ui.setup";
afterEach(stop);

const WRITE = "articles.line.write.v1", ON = { labsShort: true };
const text = (sel: string) => document.querySelector(sel)?.textContent ?? "";
const lines = () => all(".brief-line").map((l) => l.textContent);
const short = (o: Parameters<typeof start>[0] = {}) => start({ settings: ON, change: (s) => { withStories(s); }, ...o });
type Write = (input: { siteId: string; id: string }) => Promise<unknown>;
/** Another host behind the one action that asks a model. */
const writes = (f: Fake, write: Write) => { const call = f.mini.call; f.mini.call = (action, input) => { if (action !== WRITE) return call(action, input); f.calls.push([action, input]); return write(input as { siteId: string; id: string }); }; };
/** `n` unread posts of one more site each, so that none is folded. */
const many = (n: number) => (s: Sample) => {
  const now = Date.now(), site = s.sites[0], post = s.posts[0];
  if (!site || !post) return;
  s.posts = []; s.sites = [];
  for (let i = 0; i < n; i++) { s.sites.push({ ...site, id: `s${i}`, title: `Site ${i}` }); s.posts.push({ ...post, id: `p${i}`, siteId: `s${i}`, title: `Number ${i}`, summary: `The very first sentence of post ${i}. And more.`, at: now - i }); }
};

it("is not there until Labs turns it on, and runs nothing until it is pressed", async () => {
  await start();
  expect(document.querySelector(".to-short")).toBeNull();
  await act(async () => host.now.emit("settings", ON));
  expect(text(".to-short")).toBe("The short version");
  await settle(20);
  expect([...calls(WRITE), ...calls("articles.lines.list.v1")]).toEqual([]);
  await act(async () => host.now.emit("settings", {}));
  expect(document.querySelector(".to-short")).toBeNull();
});
it("is offered from three new posts on", async () => {
  await start({ settings: ON, change: many(2) });
  expect(document.querySelector(".to-short")).toBeNull();
  stop();
  await start({ settings: ON, change: many(3) });
  expect(document.querySelector(".to-short")).not.toBeNull();
});

it("shows a line for each post, by site in the order of New, and ends", async () => {
  await short();
  const order = all(".head-title").map((h) => h.textContent);
  await press("The short version");
  await settle(20);
  expect(all(".brief-site").map((h) => h.textContent)).toEqual(order);
  expect(lines()[0]).toBe(LINES.limpet);
  expect(document.activeElement).toBe(document.querySelector(".brief-title"));
  // One post in each call, each once, and none for what is folded or stands under a story.
  const asked = calls(WRITE) as { siteId: string; id: string }[];
  expect(asked).toHaveLength(11);
  expect(new Set(asked.map((a) => a.id)).size).toBe(11);
  for (const a of asked) expect(Object.keys(a).sort()).toEqual(["id", "siteId"]);
  expect(text(".brief .end")).toBe("That's the short version.Mini wrote these lines, and they can miss things. The 11 posts folded above stay new.Mark these as read");
  expect(all(".brief .end button")).toHaveLength(1);
});
it("has one line for a story, with the other sites' posts a press away", async () => {
  await short();
  await press("The short version");
  await settle(20);
  const story = must(row("post:coastwatch:beam").closest(".row"));
  expect(story.querySelector(".brief-also")?.textContent).toBe("Also: The Evening Tide, The Harbour Ledger");
  expect(calls(WRITE)).not.toContainEqual({ siteId: "eveningtide", id: "lamp" });
  await press("The Harbour Ledger");
  expect(text(".pane h1")).toBe("Council votes to keep the old lighthouse lit");
  await key("Escape");
  expect(document.activeElement).toBe(row("post:harbourledger:ledger-0"));
  // Reading one of them leaves the others.
  expect(story.hasAttribute("data-dim")).toBe(false);
});
it("opens the post a line came from, comes back to the line, then to the list", async () => {
  await short();
  await press("The short version");
  await settle(20);
  const limpet = "post:tidepoolnotes:limpet";
  await key("j");
  expect(document.activeElement).toBe(row(limpet));
  await press(row(limpet));
  expect(text(".pane h1")).toBe("The limpet that goes home");
  // Next goes on in the order of this page.
  expect(text(".next-t")).toBe("குடை மறந்த நாள்");
  await key("Escape");
  expect(document.activeElement).toBe(row(limpet));
  expect(row(limpet).closest(".row")?.textContent).toContain("Read");
  await key("Escape");
  expect(document.querySelector(".brief")).toBeNull();
  expect(document.activeElement).toBe(button("The short version"));
  // The lines are kept: the second look asks for what has none.
  const before = calls(WRITE).length;
  await press("The short version");
  await settle(20);
  expect((calls(WRITE).slice(before) as { id: string }[]).every((c) => !LINES[c.id])).toBe(true);
});
it("marks what is on the page as read, with Undo, and leaves what is folded", async () => {
  await short();
  await press("The short version");
  await settle(20);
  await press("Mark these as read");
  const marked = (calls("articles.posts.mark.v1")[0] as { items: { id: string }[] }).items.map((i) => i.id);
  expect(marked).toHaveLength(13);
  expect(marked).toEqual(expect.arrayContaining(["beam", "lamp", "ledger-0"]));
  expect(document.body.textContent).toContain("Marked 13 posts as read.");
  expect(text(".brief .end button")).toBe("Back to all new posts");
  await press("Undo");
  expect(text(".brief .end button")).toBe("Mark these as read");
  await press("11 more from The Harbour Ledger");
  await settle(20);
  await press("Mark these as read");
  expect(document.body.textContent).toContain("Marked 24 posts as read.");
});

it("asks for twenty lines a press and three at a time, and offers the rest", async () => {
  let busy = 0, most = 0;
  await start({ settings: ON, change: many(26), host: (f) => writes(f, async (i) => { most = Math.max(most, ++busy); await new Promise((r) => setTimeout(r, 1)); busy--; return { line: { ...i, text: `Line of ${i.id}` } }; }) });
  await press("The short version");
  await settle(60);
  expect([calls(WRITE).length, most]).toEqual([AT_MOST, AT_ONCE]);
  expect(lines()[25]).toBe("The very first sentence of post 25.");
  expect(all(".brief-also").map((e) => e.textContent)).toContain("In its own wordsNumber 25");
  expect(text(".brief-note")).toBe("6 lines are the posts' own first sentences.Shorten the rest");
  await press("Shorten the rest");
  await settle(40);
  expect(calls(WRITE)).toHaveLength(26);
  expect(lines()[25]).toBe("Line of p25");
  expect(document.querySelector(".brief-note")).toBeNull();
});

it.each([["none", "Mini has no model to shorten them with. Add one in Settings › Agent › Models."], ["refused", "You can allow it in Library › Installed."], ["limit", "Try again later."]])("stands in the posts' own words when there is no line to be had: %s", async (why, words) => {
  await start({ settings: ON, change: many(9), host: (f) => writes(f, async (i) => ({ line: i, stop: why })) });
  await press("The short version");
  await settle(20);
  expect(calls(WRITE)).toHaveLength(AT_ONCE);
  expect(lines()).toHaveLength(9);
  expect(lines()[8]).toBe("The very first sentence of post 8.");
  expect(all(".brief-note")).toHaveLength(1);
  expect(text(".brief-note")).toContain(words);
  // Said once for all of them.
  expect(document.body.textContent).not.toContain("In its own words");
  expect(text(".brief .end")).toBe("That's the short version.Mark these as read");
  await press("Try again");
  await settle(20);
  expect(calls(WRITE)).toHaveLength(2 * AT_ONCE);
});
it("stops asking when nothing works, and when there is no connection", async () => {
  await start({ settings: ON, change: many(12), host: (f) => writes(f, async () => { throw new Error("boom"); }) });
  await press("The short version");
  await settle(20);
  expect(calls(WRITE).length).toBeLessThan(6);
  expect(text(".brief-note")).toContain("shortening does not work right now");
  stop();
  await start({ settings: ON, change: many(12), host: (f) => writes(f, async () => { throw Object.assign(new Error("x"), { code: "network_error" }); }) });
  await press("The short version");
  await settle(20);
  expect(text(".brief-note")).toContain("there is no connection right now");
  expect(lines()).toHaveLength(12);
});
it("waits without being in the way, and asks for no more once it is closed", async () => {
  const waiting: ((v: unknown) => void)[] = [];
  await start({ settings: ON, change: many(8), host: (f) => writes(f, () => new Promise((r) => { waiting.push(r); })) });
  await press("The short version");
  await settle(20);
  expect(text(".brief-head p")).toBe("0 of 8 lines ready");
  // Every post can be opened by its name already, and the page does not say that it ended.
  expect(row("post:s7:p7").getAttribute("aria-label")).toBe("Number 7");
  expect(document.querySelector(".brief .end")).toBeNull();
  await press("All new posts");
  await act(async () => { waiting[0]?.({ line: { siteId: "s0", id: "p0", text: "Late" } }); });
  await settle(20);
  expect(waiting).toHaveLength(AT_ONCE);
  // Opened again: the two still on their way are not asked for twice.
  await press("The short version");
  await settle(20);
  expect((calls(WRITE) as { id: string }[]).filter((c) => c.id === "p1")).toHaveLength(1);
});
it("draws a line as words and nothing else", async () => {
  const bad = `<img src=x onerror="x()"><a href="https://evil.example">go</a> articles.posts.mark.v1`;
  await start({ settings: ON, change: many(3), host: (f) => writes(f, async (i) => ({ line: { ...i, text: bad } })) });
  await press("The short version");
  await settle(20);
  expect(lines()).toEqual([bad, bad, bad]);
  expect(document.querySelector(".brief img, .brief a")).toBeNull();
  expect([host.now.opened, calls("articles.posts.mark.v1")]).toEqual([[], []]);
});
it("does not take a line that many posts share for the post's own", async () => {
  await short({ host: (f) => writes(f, async (i) => ({ line: i, stop: "none" })) });
  await press("The short version");
  await settle(20);
  expect(lines()).toContain("Library adds a room for people who hum");
  expect(lines()).not.toContain("The full report is on our site.");
});
