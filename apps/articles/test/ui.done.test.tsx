// @vitest-environment happy-dom
// Being done with things: a post keeps its place, a whole site is read with one press, and saved pages are finished, begun again or cleared away.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { forgetPlaces, keepPlace, placeIn, readPlaces } from "../src/ui/places";
import { all, button, calls, host, key, must, press, row, settle, start, stop } from "./ui.setup";
beforeEach(forgetPlaces);
afterEach(stop);

const menuRow = (name: string) => must(all("[role=menuitem]").find((m) => m.textContent?.startsWith(name)), name);
const has = (name: string) => all("button").some((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const tall = () => { const box = must(document.querySelector<HTMLElement>(".pane .scroll")); Object.defineProperties(box, { scrollHeight: { configurable: true, value: 2400 }, clientHeight: { configurable: true, value: 400 } }); return box; };

it("a post that is not saved opens where the person stopped, and at its start once it was read to the end", async () => {
  Object.defineProperties(HTMLElement.prototype, { scrollHeight: { configurable: true, get() { return 2400; } } });
  const LIMPET = "post:tidepoolnotes:limpet", to = async (at: number) => { const box = tall(); await act(async () => { box.scrollTop = at; box.dispatchEvent(new Event("scroll")); }); await press("Back"); };
  await start({ width: 500 });
  await press(row(LIMPET)); await settle(20);
  await to(1000);
  expect(placeIn(LIMPET)).toBe(0.5);
  await press(row(LIMPET)); await settle(20);
  expect(must(document.querySelector<HTMLElement>(".pane .scroll")).scrollTop).toBeGreaterThan(900);
  await to(2000);
  expect(placeIn(LIMPET)).toBe(0);
  Reflect.deleteProperty(HTMLElement.prototype, "scrollHeight");
});
it("places are kept on this device for the posts read last, and anything malformed is left out", async () => {
  await start();
  const kv = host.now.mini.kv as { get: (k: string) => Promise<unknown>; set: (k: string, v: unknown) => Promise<void> };
  for (let i = 0; i < 70; i++) keepPlace(`post:s:${i}`, 0.4);
  await settle(700);
  const kept = (await kv.get("view:places")) as [string, number][];
  expect(kept).toHaveLength(60); expect(kept[0]?.[0]).toBe("post:s:10");
  forgetPlaces();
  await kv.set("view:places", [["post:s:1", 0.3], ["post:s:2", 7], "x", null]);
  await readPlaces();
  expect([placeIn("post:s:1"), placeIn("post:s:2")]).toEqual([0.3, 0]);
});
it("a site is read with one press on its heading, with one Undo, and its name leads to its posts", async () => {
  await start();
  const left = () => calls("articles.posts.mark.v1");
  await press("Mark Small Repairs as read");
  expect(left().at(-1)).toMatchObject({ read: true }); expect((left().at(-1) as { items: unknown[] }).items.length).toBeGreaterThan(1);
  expect(has("Mark Small Repairs as read")).toBe(false);
  await press("Undo"); expect(has("Mark Small Repairs as read")).toBe(true);
  await press(must(all(".head-open").find((b) => b.textContent === "Small Repairs")));
  expect(document.querySelector(".site-title")?.textContent).toBe("Small Repairs");
  await press("Site options"); await press(menuRow("Mark all as read"));
  expect(all(".row").every((r) => r.hasAttribute("data-dim"))).toBe(true);
});
it("M turns a post read or unread, and Shift with M all of its site", async () => {
  await start();
  const post = row("post:tidepoolnotes:limpet"), dim = (id: string) => row(id).closest(".row")?.hasAttribute("data-dim");
  await act(async () => { post.focus(); }); await key("m"); expect(dim("post:tidepoolnotes:limpet")).toBe(true);
  await key("m"); expect(dim("post:tidepoolnotes:limpet")).toBe(false);
  const other = must(all("[data-row]").find((r) => r.dataset.row?.startsWith("post:smallrepairs:")));
  await act(async () => { other.focus(); other.dispatchEvent(new KeyboardEvent("keydown", { key: "M", shiftKey: true, bubbles: true, cancelable: true })); }); await settle();
  expect(all("[data-row^='post:smallrepairs:']").every((r) => r.closest(".row")?.hasAttribute("data-dim"))).toBe(true);
});
it("a post is saved and its link copied from its row", async () => {
  let copied = "";
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied = t; } } });
  await start();
  await press("More for The limpet that goes home"); await press(menuRow("Copy link"));
  expect(copied).toMatch(/^https:/);
  await press("More for The limpet that goes home"); await press(menuRow("Save")); await settle(20);
  await press("Saved"); expect(document.body.textContent).toContain("The limpet that goes home");
});
it("a post and a saved page go to another app with their address, name and way back", async () => {
  const sent: unknown[] = [], host = (f: { mini: { intents: unknown } }) => { (f.mini.intents as { send: unknown }).send = async (i: unknown) => { sent.push(i); return { ok: true }; }; };
  await start({ host });
  await press("More for The limpet that goes home"); await press(menuRow("Send to…"));
  expect(sent).toEqual([{ intent: "share.url", choose: true, data: { url: expect.stringMatching(/^https:/), title: "The limpet that goes home", back: { view: "main", params: { post: { siteId: "tidepoolnotes", id: "limpet" } } } } }]);
  await press("Saved"); await press(must(all("[aria-label^='More for ']")[0])); await press(menuRow("Send to…"));
  expect(sent[1]).toMatchObject({ intent: "share.url", data: { back: { params: { saved: expect.any(String) } } } });
});
it("a saved page is finished or begun again from the list, and the finished ones go together", async () => {
  await start({ params: { tab: "saved" } });
  const group = (id: string) => all(`[aria-labelledby="saved-${id}"] .row-title`).map((t) => t.textContent);
  expect(has("Remove all 2 finished pages")).toBe(false);
  await press("More for Bread for people who are busy until Thursday"); await press(menuRow("Mark as finished"));
  expect(group("done")).toHaveLength(2); expect(group("left")).toEqual([]);
  await press("Undo"); expect(group("left")).toEqual(["Bread for people who are busy until Thursday"]);
  await press("More for Bread for people who are busy until Thursday"); await press(menuRow("Mark as finished"));
  await press("Remove all 2 finished pages");
  expect(group("done")).toEqual([]); expect(document.body.textContent).toContain("Removed 2 pages from this device.");
  await press("Undo"); expect(group("done")).toHaveLength(2);
  await press("More for A year of looking at one wall"); await press(menuRow("Mark as not started"));
  expect(group("unread")).toContain("A year of looking at one wall");
  expect(button("Remove A year of looking at one wall")).toBeTruthy();
});
