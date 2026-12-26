// Pages that are no list of posts: nothing must come out of them.
import { BLOG as ARTICLE, NEWS as NEWS_ARTICLE } from "../pages";

const thing = (n: number, name: string, price: string) => `<li class="product"><a href="/lamps/${n}-${name.toLowerCase().replace(/ /g, "-")}"><img src="/${n}.jpg" alt=""><h3>${name}</h3><span class="price">${price}</span></a><button>Add to basket</button></li>`;
const SHOP = `<html><head><title>Lamps</title></head><body><nav><a href="/lamps">Lamps</a></nav><main><h1>Lamps</h1><ul>${thing(1041, "A brass lamp for a small desk", "£48.00")}${thing(1042, "Paper lantern with a long cord", "£19.50")}${thing(1043, "Reading lamp that bends twice", "from £72")}${thing(1044, "Harbour lamp in green enamel", "£115.00")}${thing(1045, "Night light shaped like a loaf", "£12.00")}</ul></main></body></html>`;

const LOGIN = `<html><head><title>Sign in</title></head><body><main><h1>Sign in to continue</h1><form action="/session"><label>Email <input name="email"></label><label>Password <input type="password"></label><button>Sign in</button><a href="/password/reset-my-password">Forgot your password?</a></form><p>New here? <a href="/join/make-an-account">Make an account in a minute</a></p><ul><li><a href="/help/what-we-keep-about-you">What we keep about you</a></li><li><a href="/help/how-signing-in-works">How signing in works</a></li></ul></main></body></html>`;

const APP_SHELL = `<!doctype html><html><head><title>Stories</title><script src="/app.js"></script><script>window.__DATA__={"posts":[{"html":"<h2><a href='/a-first-story'>A first story for you</a></h2><h2><a href='/a-second-story'>A second story for you</a></h2>"}]}</script></head><body><div id="root"></div><noscript>You need to enable JavaScript to run this app. <a href="/how-to-enable-javascript">How to do that</a></noscript></body></html>`;

/** An article whose page ends with three more to read, with headings and dates, outside any aside. */
const p = "The tide clock in the harbour office has been wrong since the winter storms, and nobody has asked for it to be put right, because everyone who needs the tide looks out of the window and has done so since they were small.";
const WITH_MORE = `<html><head><title>The wrong clock</title><meta property="og:type" content="article"></head><body><main><h1>The wrong clock</h1>${`<p>${p}</p>`.repeat(6)}<div class="grid"><h2>More stories</h2>${["nine-boats-left", "the-long-fog-week", "salt-in-the-locks"].map((s, i) => `<article><h3><a href="/2026/12/0${i + 1}/${s}">${s.replace(/-/g, " ")}, and why</a></h3><time datetime="2026-12-0${i + 1}">x</time></article>`).join("")}</div></main></body></html>`;

/** Documentation: a front page of links to its chapters. */
const DOCS = `<html><head><title>Lathe manual</title></head><body><main><h1>Lathe manual</h1><p>Start here.</p><ul>${["Install", "First part", "Threads", "Tools", "Motors", "Safety", "Settings"].map((t) => `<li><a href="/manual/${t.toLowerCase().replace(" ", "-")}">${t}</a></li>`).join("")}</ul></main></body></html>`;

/** A front page of a news site that shows only its sections. */
const SECTIONS = `<html><body><main>${["Politics", "Business", "Culture", "Sport", "Science", "Travel"].map((t) => `<section><h2><a href="/${t.toLowerCase()}">${t}</a></h2></section>`).join("")}</main></body></html>`;

/** Links to other sites: worth reading, but not this site's posts. */
const LINKS = `<html><body><main><h1>Links I like</h1><ul>${["tidepool", "longfold", "slowcompiler", "greenmargin"].map((s) => `<li><a href="https://${s}.example/a-very-good-post">A very good post about ${s} and more</a></li>`).join("")}</ul></main></body></html>`;

export const OTHERS: Record<string, string> = {
  article: ARTICLE, "news article": NEWS_ARTICLE, "article with more to read": WITH_MORE, shop: SHOP, "sign-in page": LOGIN, "app without content": APP_SHELL,
  "manual's contents": DOCS, "list of sections": SECTIONS, "links to other sites": LINKS,
  empty: "", "plain words": "Nothing here, only words. 5 < 6.", json: `{"items":[{"url":"/a"}]}`, "cut in a tag": "<html><body><h2><a href='/a-long-na",
};
