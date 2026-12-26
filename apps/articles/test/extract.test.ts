// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { blocksText } from "../src/core/blocks";
import { articleFromPage } from "../src/core/extract";
import type { Block } from "../src/core/types";
import { faults } from "./hostile";
import { BLOG, CHINESE, FRONT, MANUAL, MISNAMED, NEWS, OLD, SHELL } from "./pages";

const URL_ = "https://quay.test/2026/boats";
const read = (html: string) => { const a = articleFromPage(html, URL_); expect(faults(a.blocks)).toEqual([]); return a; };
const shape = (blocks: Block[]) => blocks.map((b) => (b.t === "h" ? `h${b.level} ${b.spans.map((s) => s.text).join("")}` : b.t)).join(", ");

describe("a whole page", () => {
  it("a blog: the post without its share row, related posts, comments, sidebar and cookie notice", () => {
    const a = read(BLOG);
    expect(a).toMatchObject({ title: "Nine boats left", byline: "Ines Marlow", site: "Harbour Notes", readable: true });
    expect(shape(a.blocks)).toBe("img, p, p, h2 The ice house, p, p");
    expect(a.blocks[0]).toEqual({ t: "img", src: "https://quay.test/img/quay-1200.jpg?w=1200", alt: "The quay at dusk" });
    expect(blocksText(a.blocks)).not.toMatch(/cookies|Share|fog|grandfather|Posted|Ines|Recent|print them/);
    expect(JSON.stringify(a.blocks)).toContain('"a":"https://quay.test/ice"');
  });

  it("a news page: every section, the picture that loads late, and none of the rows between", () => {
    const a = read(NEWS);
    expect(a).toMatchObject({ title: "Town keeps its harbour clock wrong", byline: "Ola Reed, Tam Birch", site: "The Daily Quay", readable: true });
    expect(shape(a.blocks)).toBe("img, p, p, h2 A vote nobody wanted, p, p, p");
    expect(a.blocks[0]).toEqual({ t: "img", src: "https://quay.test/clock.webp?w=1200", alt: "A clock on a white wall", caption: "The clock, eleven minutes slow. Photo: O. Reed" });
    expect(blocksText(a.blocks)).not.toMatch(/Advert|better clock|inbox|Gull|min read|By Ola/);
  });

  it("an old page: columns made with tables, paragraphs made with line breaks, all inside a form", () => {
    const a = read(OLD);
    expect(a).toMatchObject({ title: "Harry's Knot Page", readable: true });
    expect(a.site).toBeUndefined();
    expect(shape(a.blocks)).toBe("p, img, p, p, table");
    expect(blocksText(a.blocks)).not.toContain("Guest book");
  });

  it("a manual: code, steps and notes stay, its table of contents does not", () => {
    const a = read(MANUAL);
    expect(a.title).toBe("Mooring a boat");
    expect(shape(a.blocks)).toBe("p, h2 Lines, p, code, h2 Check, li, li, p, h2 Related work, p");
    expect(a.blocks.at(-1)?.t).toBe("p");
  });

  it("Chinese", () => {
    const a = read(CHINESE);
    expect(a).toMatchObject({ title: "港口的钟", byline: "林舟", readable: true });
    expect(shape(a.blocks)).toBe("p, p, p");
  });

  it("goes by the page's structure when the names of its parts leave nothing", () => {
    const a = read(MISNAMED);
    expect(a.readable).toBe(true);
    expect(shape(a.blocks)).toBe("p, p, p");
  });

  it("says when there is nothing to read", () => {
    expect(read(SHELL)).toMatchObject({ title: "Quay", readable: false });
    expect(read(FRONT).readable).toBe(false);
    expect(read("")).toMatchObject({ title: "quay.test", blocks: [], readable: false });
    expect(read("<body><h1>Sign in</h1><form><p>Your name</p><input></form></body>").readable).toBe(false);
  });
});

describe("titles, names and addresses", () => {
  const text = "<p>The gulls have the wall in winter, and in summer they lend it to the children, more or less willingly, until the bell.</p>".repeat(5);
  const long = `<article>${text}</article>`;
  const title = (head: string, body = "") => read(`<html><head>${head}</head><body>${body}${long}</body></html>`).title;
  it("takes the site's name off the end of a title", () => {
    expect(title("<title>Salt and rope | Harbour Notes</title>")).toBe("Salt and rope");
    expect(title("<title>Salt and rope - Harbour Notes</title><meta property='og:site_name' content='Harbour Notes'>")).toBe("Salt and rope");
    expect(title("<title>Salt and rope - a short history</title>")).toBe("Salt and rope - a short history");
    expect(title("<title>Harbour Notes: Salt</title>", "<h1>Salt</h1>")).toBe("Salt");
    expect(title("", "<h1>Only here</h1>")).toBe("Only here");
  });
  it("does not take an address or a number for a name", () => {
    const by = (head: string, body = "") => read(`<html><head><title>T</title>${head}</head><body>${body}${long}</body></html>`).byline;
    expect(by("<meta property='article:author' content='https://social.test/ines'>")).toBeUndefined();
    expect(by("<meta name=author content='By Ines Marlow | Staff'>")).toBe("Ines Marlow");
    expect(by("", "<p class=byline>Words by: Ines Marlow</p>")).toBe("Ines Marlow");
  });
  it("believes a base only for the page's own site", () => {
    const link = (base: string) => JSON.stringify(read(`<head><base href="${base}"></head><body><article><p>See <a href="map">the map</a> of it all.</p>${text}</article></body>`).blocks[0]);
    expect(link("/deep/er/")).toContain("https://quay.test/deep/er/map");
    expect(link("https://evil.test/")).toContain("https://quay.test/2026/map");
  });
  it("leaves out a lead picture that is the site's logo, or is in the text already", () => {
    const first = (src: string, body = "") => read(`<head><meta property="og:image" content="${src}"></head><body><article>${body}${text}</article></body>`).blocks[0]?.t;
    expect(first("/logo.png")).toBe("p");
    expect(first("/a.jpg")).toBe("img");
    expect(read(`<head><meta property="og:image" content="/a.jpg?s=1"></head><body><article>${text}<img src="/a.jpg?s=2"></article></body>`).blocks.filter((b) => b.t === "img")).toHaveLength(1);
  });
});
