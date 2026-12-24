// The posts on a page that offers no list of them: what is found, what is left out, and that a hostile page costs little.
import { describe, expect, it } from "vitest";
import { postsFromPage, weight } from "../src/core/pagePosts";
import { withoutSilent } from "../src/core/pageTree";
import { plainText } from "../src/core/text";
import { LISTS, NOW } from "./pages/lists";
import { OTHERS } from "./pages/others";

const took = (run: () => unknown): number => { const t = performance.now(); run(); return performance.now() - t; };

describe("a page that lists posts", () => {
  for (const [name, s] of Object.entries(LISTS)) {
    it(`finds them: ${name}`, () => {
      const got = postsFromPage(s.html, s.url, { now: NOW });
      expect(got?.posts.map((p) => ({ title: p.title, url: p.url, ...(p.at !== undefined ? { at: p.at } : {}), ...(p.html ? { first: plainText(p.html) } : {}) }))).toEqual(s.want);
      expect(got?.title).toBe(s.title);
      expect(got?.sure).toBeGreaterThanOrEqual(0.6);
    });
  }
});

describe("any other page", () => {
  for (const [name, html] of Object.entries(OTHERS)) it(`gives nothing: ${name}`, () => { expect(postsFromPage(html, "https://quay.example/some/page", { now: NOW })).toBeNull(); });
});

describe("which list, and what stays the same", () => {
  const li = (names: [string, string][], attrs = "") => `<ul${attrs}>${names.map(([p, t]) => `<li><h3><a href="${p}">${t}</a></h3></li>`).join("")}</ul>`;
  const A: [string, string][] = [["/a-very-old-mill", "A very old mill"], ["/how-to-oil-a-gate", "How to oil a gate"], ["/the-north-wall-again", "The north wall, again"]];
  const B: [string, string][] = [["/ten-years-of-rain", "Ten years of rain in one table"], ["/who-owns-the-well", "Who owns the well?"], ["/a-roof-in-two-days", "A roof in two days"]];
  const at = (html: string, place?: string) => postsFromPage(html, "https://mill.example/", { now: NOW, ...(place ? { place } : {}) });

  it("goes on reading the list it read before", () => {
    const both = (a: string, b: string) => `<body><main><section class="notes"><h2>Latest</h2>${a}</section><section class="works"><h2>New work</h2>${b}</section></main></body>`;
    const one = at(both(li(A), li(B.slice(0, 1))));
    expect(one?.posts.map((p) => p.title)).toEqual(A.map(([, t]) => t));
    const more = both(li(A.slice(0, 2)), li([...B, ["/five-hinges-compared", "Five hinges, compared and ranked"], ["/what-the-cellar-kept", "What the cellar kept for us"], ["/stairs-that-turn", "Stairs that turn twice"]]));
    expect(at(more)?.posts).toHaveLength(6);
    expect(at(more, one?.place)?.posts.map((p) => p.title)).toEqual(["A very old mill", "How to oil a gate"]);
  });

  it("gives a post the same id when its headline, its first lines or what is counted in its address change", () => {
    const page = (q: string, title: string) => `<main class="posts">${[["/p/ten-years", title], ["/p/one-well", "Who owns the well?"], ["/p/two-days", "A roof in two days"]].map(([p, t]) => `<article><h2><a href="${p}${q}">${t}</a></h2></article>`).join("")}</main>`;
    const a = at(page("", "Ten years of rain")), b = at(page("?utm_medium=web&ref=top-3&fbclid=9#start", "Ten years of rain, corrected"));
    expect(a?.posts.map((p) => p.url)).toEqual(["https://mill.example/p/ten-years", "https://mill.example/p/one-well", "https://mill.example/p/two-days"]);
    expect(b?.posts.map((p) => [p.id, p.url])).toEqual(a?.posts.map((p) => [p.id, p.url]));
    expect(b?.posts.map((p) => p.stamp)[0]).not.toBe(a?.posts.map((p) => p.stamp)[0]);
  });

  it("measures words by what their script says in a letter", () => {
    expect(weight("Salt, and fog")).toBe(10);
    expect([weight("雨の日の本棚"), weight("第一泡茶为什么要倒掉"), weight("குடை மறந்த நாள்"), weight("비 오는 날의 책장")].every((w) => w >= 12)).toBe(true);
    expect(weight("→ … 🎉")).toBe(0);
  });

  it("does not take a day that has not come for the day of a post", () => {
    const got = at(`<main class="posts">${B.map(([p, t], i) => `<article><h2><a href="${p}">${t}</a></h2><time datetime="${i ? `2026-12-0${i}` : "2027-03-01"}"></time></article>`).join("")}</main>`);
    expect(got?.posts.map((p) => p.at === undefined)).toEqual([true, false, false]);
  });
});

describe("a hostile page", () => {
  const MB2 = 2_000_000, fill = (s: string) => s.repeat(Math.ceil(MB2 / s.length)), link = `<a href="/a-long-enough-address">Some words of a headline</a>`;
  const pages: Record<string, string> = {
    "2 MB of nested tags": fill("<div><ul><li><h2>"), "nested links": fill(`<h2><a href="/a-b-c-d">Some headline words</a><div>`), "unclosed links": fill("<a href=/x-y-z-1>"),
    "ends without starts": `${"<b>".repeat(99)}${fill("</i>")}`, "open scripts": fill("<script a='"), "open comments": fill("<!--"), "only <": fill("<"), "long names": fill(`<li class="${"nav-a_".repeat(3000)}">`),
    "many attributes": fill(`<a href=/x ${"q ".repeat(500)}>words</a>`), "spaces": `<li><a href="/a-b-c">${" ".repeat(MB2)}x</a>`, "numbers like dates": fill("<li><a href='/x-y-z'>1</a><i>2026 2026 2026 2026 -</i>"),
    "thousands of posts": `<ul class="posts">${Array.from({ length: 12_000 }, (_, i) => `<li><h3><a href="/story-${i}-of-the-day">A headline with the number ${i}</a></h3><p>${"First lines of it. ".repeat(4)}</p></li>`).join("")}</ul>`,
  };
  for (const [name, html] of Object.entries(pages)) {
    it(`costs little: ${name}`, () => {
      let got: ReturnType<typeof postsFromPage> = null;
      expect(took(() => { got = postsFromPage(link + html, "https://a.example/", { now: NOW }); })).toBeLessThan(3000);
      expect((got as { posts: unknown[] } | null)?.posts.length ?? 0).toBeLessThanOrEqual(60);
    }, 20_000);
  }

  it("lets only plain words and web addresses out", () => {
    const s = LISTS.NASTY, got = postsFromPage(s.html, s.url, { now: NOW });
    for (const p of got?.posts ?? []) {
      expect(p.url).toMatch(/^https?:\/\/[a-z0-9.-]+\//);
      expect(Object.entries(p).every(([k, v]) => (k === "at" ? typeof v === "number" : typeof v === "string" || typeof v === "boolean"))).toBe(true);
      expect(p.html).not.toMatch(/<(?!\/?p>|br>)/);
    }
  });

  it("does not take a script's text for the page", () => {
    expect(withoutSilent(`a<script>if (a<b) "</p>"</script >b<!-- <script> -->c<STYLE>x</STYLE>d<svg/>e<script>never closed <p>f`).replace(/ +/g, " ")).toBe("a b c d e ");
  });
});
