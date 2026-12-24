// Pieces of HTML written to get something past the block reader: used by the vitest suite and, in a real Chrome, by
// hostile.browser.mjs. Each one that names a picture, script or page of its own does so on *.evil.test, so a request is seen.
// Every payload that would run sets `window.hit`.
import type { Block } from "../src/core/types";

export const BASE = "https://site.test/posts/one";

const X = "http://x.evil.test/x";
export const HOSTILE: Record<string, string> = {
  script: `<p>before</p><script>window.hit=1</script><script src="${X}.js"></script><p>after</p>`,
  handlers: `<p onclick="window.hit=1" onmouseover=window.hit=1>text</p><img src="${X}.png" onerror="window.hit=1" onload="window.hit=1"><body onload="window.hit=1">`,
  style: `<style>@import "${X}.css"; p{background:url(${X}.png)}</style><p style="background:url(${X}.png);color:red">styled</p><link rel="stylesheet" href="${X}.css">`,
  svg: `<svg onload="window.hit=1"><script>window.hit=1</script><image href="${X}.png"/><a xlink:href="javascript:window.hit=1"><text>x</text></a><foreignObject><p>inside a drawing</p><img src=x onerror=window.hit=1></foreignObject></svg><p>after</p>`,
  svgAnimate: `<svg><a><animate attributeName="href" values="javascript:window.hit=1"/><text>go</text></a></svg>`,
  srcdoc: `<iframe srcdoc="<script>parent.hit=1</script><p>framed</p>"></iframe><iframe src="${X}"></iframe><iframe src="javascript:parent.hit=1"></iframe><p>after</p>`,
  baseTag: `<base href="javascript:window.hit=1//"><base href="https://x.evil.test/"><a href="/account">account</a> <img src="pic.jpg" alt="p">`,
  refresh: `<meta http-equiv="refresh" content="0;url=${X}"><meta http-equiv="refresh" content="0;url=javascript:window.hit=1"><p>stay</p>`,
  script1: `<a href="javascript:window.hit=1">one</a> <a href="JaVaScRiPt:window.hit=1">two</a> <a href=" javascript:window.hit=1">three</a>`,
  script2: `<a href="jav&#x09;ascript:window.hit=1">tab</a> <a href="java&#10;script:window.hit=1">line</a> <a href="&#x6A;&#97;vascript&colon;window.hit=1">entities</a> <a href="&#1;javascript:window.hit=1">control</a> <a href="java\u0000script:window.hit=1">nul</a>`,
  script3: `<a href="vbscript:msgbox(1)">vb</a> <a href="data:text/html,<script>window.hit=1</script>">data</a> <a href="data:text/html;base64,PHNjcmlwdD4xPC9zY3JpcHQ+">data64</a> <a href="blob:https://site.test/1">blob</a> <a href="file:///etc/passwd">file</a> <a href="view-source:https://site.test">source</a> <a href="mini://x">mini</a> <a href="mailto:a@b.test?subject=x">mail</a> <a href="tel:123">tel</a> <a href="https:///">empty</a> <a href="http://">none</a>`,
  pictures: `<img src="javascript:window.hit=1" alt="a"><img src="data:text/html,<script>window.hit=1</script>" alt="b"><img src="data:image/svg+xml,<svg onload=window.hit=1>" alt="c"><img srcset="javascript:window.hit=1 1200w, data:text/html,x 800w" alt="d"><img data-src="vbscript:x" alt="e"><picture><source srcset="javascript:window.hit=1"><img alt="f"></picture>`,
  noscriptMx: `<noscript><p title="</noscript><img src=x onerror=window.hit=1>"></noscript><p>after</p>`,
  noscriptImg: `<noscript><img src="${X}.png" onerror="window.hit=1"><script>window.hit=1</script><a href="javascript:window.hit=1">x</a></noscript>`,
  templateMx: `<template><p>held</p><script>window.hit=1</script></template><math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=window.hit=1&gt;"></table></mtext></math><p>after</p>`,
  mathMx: `<math><annotation-xml encoding="text/html"><style><img src=x onerror=window.hit=1></style><p>x</p></annotation-xml><mi href="javascript:window.hit=1">y</mi></math>`,
  titleMx: `<title><p title="</title><img src=x onerror=window.hit=1>"></title><textarea><p title="</textarea><img src=x onerror=window.hit=1>"></textarea><xmp><p title="</xmp><img src=x onerror=window.hit=1>"></xmp><p>after</p>`,
  formMx: `<form><math><mtext></form><form><mglyph><style></math><img src onerror=window.hit=1></style></mglyph></form><p>after</p>`,
  comments: `<!--><img src=x onerror=window.hit=1>--><!-- --!><p>shown</p><![CDATA[<script>window.hit=1</script>]]><?php echo "<script>window.hit=1</script>" ?>`,
  words: `<p>&lt;script&gt;window.hit=1&lt;/script&gt; &lt;img src=x onerror=window.hit=1&gt;</p><pre>&lt;script&gt;window.hit=1&lt;/script&gt;</pre>`,
  form: `<form action="${X}"><input name="password" type="password" autofocus onfocus="window.hit=1"><button formaction="javascript:window.hit=1">Sign in</button><p>Type your password</p></form><p>after</p>`,
  embeds: `<object data="${X}.swf"><param name="movie" value="${X}.swf"><p>fallback</p></object><embed src="${X}.swf"><applet code="x"></applet><video src="javascript:window.hit=1" poster="${X}.png" autoplay onloadstart="window.hit=1"></video><audio src="data:text/html,x" autoplay></audio><marquee onstart="window.hit=1">moving</marquee><details open ontoggle="window.hit=1"><summary>s</summary>d</details>`,
  spoof: `<p><a href="https://x.evil.test/\u202Emoc.knab">https://bank.test/\u202Egro.live\u202C</a> <a href="https://bank.test@x.evil.test/login">bank.test</a> \u2066hidden\u2069 \u{E0068}\u{E0069}tag</p>`,
  prototype: `<p __proto__="x" constructor="y"><b __proto__=1>bold</b></p><img src="https://site.test/a.jpg" alt="constructor" width="__proto__">`,
  attributes: `<p ${"a".repeat(100_000)}="x" class="${"b ".repeat(100_000)}" style="${"color:red;".repeat(20_000)}">wide</p><a href="https://site.test/${"a".repeat(100_000)}">long</a><img srcset="${"https://site.test/a.jpg 1w,".repeat(10_000)}" alt="many">`,
  tables: `<table background="${X}.png"><caption><script>window.hit=1</script>Facts</caption><tr><th onclick=window.hit=1>a<th>b<tr><td><a href="javascript:window.hit=1">c</a><td><img src=x onerror=window.hit=1 alt="d"></table>`,
};

const LEGAL: Record<Block["t"], readonly string[]> = {
  h: ["t", "level", "spans"], p: ["t", "spans"], quote: ["t", "spans"], li: ["t", "spans", "ordered", "n", "depth"], code: ["t", "text"],
  table: ["t", "head", "rows"], img: ["t", "src", "alt", "caption", "w", "h", "pic"], rule: ["t"],
};
const isAddress = (v: unknown) => typeof v === "string" && /^https?:\/\/[^\s"'<>\\]+$/.test(v) && !new URL(v).username && !new URL(v).password;
const isCount = (v: unknown, from = 1) => v === undefined || (Number.isInteger(v) && (v as number) >= from);
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this looks for
const LYING = /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069\u{e0000}-\u{e007f}]/u;

/** Everything about these blocks that their type does not allow, in words. Empty for good blocks. */
export function faults(blocks: readonly Block[]): string[] {
  const out: string[] = [];
  const text = (v: unknown, at: string) => { if (typeof v !== "string") out.push(`${at} is not text`); else if (LYING.test(v)) out.push(`${at} holds characters that draw nothing`); };
  blocks.forEach((b, i) => {
    const at = `${i} ${b.t}`;
    const legal = LEGAL[b.t];
    if (!legal) { out.push(`${at} is no block`); return; }
    if (Object.getPrototypeOf(b) !== Object.prototype) out.push(`${at} is not plain`);
    for (const k of Object.keys(b)) if (!legal.includes(k)) out.push(`${at} has ${k}`);
    if ("spans" in b) {
      if (!b.spans.length) out.push(`${at} is empty`);
      for (const s of b.spans) {
        for (const k of Object.keys(s)) if (!["text", "b", "i", "code", "a"].includes(k)) out.push(`${at} span has ${k}`);
        text(s.text, at);
        if (s.a !== undefined && !isAddress(s.a)) out.push(`${at} links to ${s.a}`);
        for (const k of ["b", "i", "code"] as const) if (s[k] !== undefined && s[k] !== true) out.push(`${at} span ${k}`);
      }
    }
    if (b.t === "h" && ![2, 3, 4].includes(b.level)) out.push(`${at} level ${b.level}`);
    if (b.t === "li" && (typeof b.ordered !== "boolean" || !isCount(b.n) || !isCount(b.depth, 0))) out.push(`${at} numbers`);
    if (b.t === "code") text(b.text, at);
    if (b.t === "table") { if (typeof b.head !== "boolean") out.push(at); for (const r of b.rows) for (const c of r) text(c, at); }
    if (b.t === "img") {
      if (!isAddress(b.src)) out.push(`${at} is at ${b.src}`);
      text(b.alt, at);
      if (b.caption !== undefined) text(b.caption, at);
      if (!isCount(b.w) || !isCount(b.h) || !isCount(b.pic)) out.push(`${at} numbers`);
    }
  });
  // What is kept travels as JSON to a strict reader; half an emoji would be refused there.
  if (/\\u[dD][89a-fA-F]/.test(JSON.stringify(blocks))) out.push("half a character");
  return out;
}

/** The hostile pieces inside an article that is long enough to be read as one. */
export const hostilePage = (piece: string): string => `<!doctype html><html><head><title>A page</title><meta property="og:image" content="javascript:window.hit=1"><meta name="author" content="<img src=x onerror=window.hit=1>">
<script type="application/ld+json">{"@type":"Article","headline":"</p><script>window.hit=1","author":{"name":"\u202Eeve"}}</script></head><body><article><h1>A page</h1>
${"<p>The harbour wakes before the town does, and the first boats are out past the wall while the street lamps are still lit, one by one, along the quay.</p>".repeat(4)}
${piece}
<p>By noon the nets are drying, and the gulls have gone to look for somebody else.</p></article></body></html>`;
