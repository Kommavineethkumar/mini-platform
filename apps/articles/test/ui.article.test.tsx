// @vitest-environment happy-dom
// The article: drawn from blocks with text nodes, whole or partial, and where the person stopped.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { Blocks } from "../src/ui/Blocks";
import { progressOf } from "../src/ui/ArticlePane";
import type { Block } from "../src/core/types";
import { all, button, calls, host, must, press, root, row, settle, start, stop } from "./ui.setup";
afterEach(stop);

const draw = (blocks: Block[]) => act(async () => render(<Blocks blocks={blocks} />, root));

it("never sets a site's text as HTML anywhere in the source", () => {
  const src = join(import.meta.dirname, "../src");
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
  expect(files.length).toBeGreaterThan(20);
  for (const f of files) expect(readFileSync(join(src, f), "utf8"), f).not.toMatch(/dangerouslySetInnerHTML|\.(inner|outer)HTML\b|insertAdjacentHTML|document\.write|createContextualFragment/);
});

it("draws markup in a site's words as words, and opens only web addresses", async () => {
  await draw([
    { t: "p", spans: [{ text: "<img src=x onerror=alert(1)>" }, { text: "bad", a: "javascript:alert(1)" }, { text: "good", a: "https://example.org/a", b: true }] },
    { t: "table", head: true, rows: [["<b>A</b>"], ["1"]] }, { t: "code", text: "<script>" },
  ]);
  expect(root.querySelector("p img, script")).toBeNull();
  expect(root.querySelector("p")?.textContent).toBe("<img src=x onerror=alert(1)>badgood");
  const links = [...root.querySelectorAll("a")];
  expect(links.map((a) => [a.getAttribute("href"), a.title])).toEqual([["https://example.org/a", "https://example.org/a"]]);
  must(links[0]).click();
  expect(host.now.opened.at(-1)).toBe("https://example.org/a");
  expect(root.querySelector("th")?.textContent).toBe("<b>A</b>");
});

it("puts lists inside lists by depth and keeps their numbers", async () => {
  const li = (text: string, depth: number, ordered = false, n?: number): Block => ({ t: "li", spans: [{ text }], ordered, depth, ...(n ? { n } : {}) });
  await draw([li("a", 0), li("b", 1, true, 4), li("c", 1, true, 5), li("d", 0), { t: "p", spans: [{ text: "x" }] }, li("e", 2)]);
  expect(root.querySelector("ul > li > ol")?.textContent).toBe("bc");
  expect([...root.querySelectorAll("ol > li")].map((l) => l.getAttribute("value"))).toEqual(["4", "5"]);
  expect(root.querySelectorAll(":scope > ul")).toHaveLength(2);
});

it("keeps a picture's place before it loads", async () => {
  await draw([{ t: "img", src: "https://pictures.example/none.png", alt: "A boat", w: 800, h: 400, caption: "Out" }]);
  expect((root.querySelector(".pic-frame") as HTMLElement).style.aspectRatio).toBe("800 / 400");
  await settle();
  expect(root.querySelector(".pic-none")?.textContent).toBe("Picture not shown: A boat");
});

it("offers the whole of a post whose site sends only its start", async () => {
  await start();
  await press(row("post:harbourledger:ledger-0"));
  expect(document.querySelector(".short")?.textContent).toContain("This site sends only the start of each post.");
  await press("Get the whole post");
  expect(document.querySelector(".art-body")?.textContent).toContain("The bulb will be changed in March.");
  expect(document.querySelector(".short")).toBeNull();
  await press("Save");
  expect(calls("articles.page.fetch.v1")).toHaveLength(1);
});

it("fetches the whole page when a partial post is saved, and takes it back when Saved is pressed", async () => {
  await start();
  await press(row("post:harbourledger:ledger-0"));
  await press("Save");
  expect(JSON.stringify(calls("articles.saved.put.v1"))).toContain("The bulb will be changed");
  await press(must(all(".pane button").find((b) => b.textContent === "Saved")));
  expect(calls("articles.saved.remove.v1")).toHaveLength(1);
  expect(button("Save").getAttribute("aria-pressed")).toBe("false");
});

it("shows a failure in the article with a way to try again", async () => {
  await start();
  host.now.fail.set("articles.post.get.v1", new Error("The post could not be read."));
  await press(row("post:tidepoolnotes:limpet"));
  expect(document.querySelector(".art-error")?.textContent).toContain("The post could not be read.");
  host.now.fail.clear();
  await press("Try again");
  expect(document.querySelector(".art-body")?.textContent).toContain("A limpet looks like");
});

it("reopens a saved page where the person stopped, and remembers how far they went", async () => {
  const size = (name: "scrollHeight" | "clientHeight", px: number) => vi.spyOn(HTMLElement.prototype, name, "get").mockReturnValue(px);
  const spies = [size("scrollHeight", 2400), size("clientHeight", 400)];
  await start({ params: { page: "bread" } });
  const pane = must(document.querySelector<HTMLElement>(".pane .scroll"));
  expect(pane.scrollTop).toBeCloseTo(0.38 * 2000);
  await act(async () => { pane.scrollTop = 2000; pane.dispatchEvent(new Event("scroll")); });
  await press("Back");
  expect(calls("articles.saved.progress.v1")).toEqual([{ id: "bread", progress: 1, finished: true }]);
  expect(all(".head-title").map((h) => h.textContent)).toEqual(["Not started", "Finished"]);
  for (const s of spies) s.mockRestore();
});

it("counts how far down a text is", () => {
  expect(progressOf({ scrollTop: 0, scrollHeight: 300, clientHeight: 400 })).toBe(1);
  expect(progressOf({ scrollTop: 50, scrollHeight: 500, clientHeight: 400 })).toBe(0.5);
});

it("keeps the keyboard in the article when the button that got the whole post is gone, and after another try", async () => {
  await start();
  await press(row("post:harbourledger:ledger-0"));
  await press("Get the whole post");
  await settle(30);
  expect(document.activeElement).toBe(document.querySelector(".art h1"));
  await press("Back");
  host.now.fail.set("articles.post.get.v1", new Error("The post could not be read."));
  await press(row("post:tidepoolnotes:limpet"));
  host.now.fail.clear();
  await press("Try again");
  await settle(30);
  expect(document.activeElement).toBe(document.querySelector(".art h1"));
});

it("leaves the keyboard in another part of Mini when a post comes after the person went there", async () => {
  await start();
  host.now.fail.set("articles.post.get.v1", new Error("The post could not be read."));
  await press(row("post:tidepoolnotes:limpet"));
  host.now.fail.clear();
  const away = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  try {
    await press("Try again"); await settle(30);
    expect(document.querySelector(".art-error")).toBeNull();
    expect(document.activeElement).not.toBe(document.querySelector(".art h1"));
  } finally { away.mockRestore(); }
});

it("goes on with the first post when the ones that came meanwhile are shown", async () => {
  await start({ width: 1100, params: { page: "bread" }, host: (f) => {
    const real = f.mini.call;
    let asked = 0;
    // One post fewer the first time the list is read: it came since.
    f.mini.call = async (action, input) => {
      const out = await real(action, input);
      if (action !== "articles.posts.list.v1" || (input as { scope?: string }).scope !== "new" || asked++) return out;
      return { ...(out as object), posts: (out as { posts: unknown[] }).posts.slice(1) };
    };
  } });
  await press("New");
  await press("Show 1 more new post");
  await settle(30);
  expect(document.activeElement).toBe(document.querySelector("[data-row]"));
});
