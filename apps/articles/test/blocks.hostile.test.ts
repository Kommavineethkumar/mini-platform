// @vitest-environment happy-dom
// happy-dom's parser is not a browser's: it nests `mglyph` and `style` in MathML differently, reads the inside of `title` and
// `textarea` as elements, and has no limit on depth. The same pieces go through a real Chrome in hostile.browser.mjs.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { blocksFromElement, blocksFromHtml, blocksText } from "../src/core/blocks";
import { articleFromPage } from "../src/core/extract";
import { BASE, faults, HOSTILE, hostilePage } from "./hostile";

const seen: string[] = [];
const watchRequests = () => {
  seen.length = 0;
  vi.stubGlobal("fetch", (u: unknown) => { seen.push(String(u)); return Promise.reject(new Error("no")); });
  vi.stubGlobal("XMLHttpRequest", class { open(_: string, u: string) { seen.push(u); } send() {} });
};
// happy-dom, unlike a browser, would ask for the style sheets and frames of a DOMParser document. It is set not to, and says so at length.
beforeAll(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("a stranger's HTML", () => {
  for (const [name, html] of Object.entries(HOSTILE)) {
    it(`${name}: only typed fields, only http(s), nothing run and nothing fetched`, async () => {
      watchRequests();
      const g = globalThis as { hit?: unknown };
      delete g.hit;
      const blocks = blocksFromHtml(html, BASE);
      expect(faults(blocks)).toEqual([]);
      const page = articleFromPage(hostilePage(html), BASE);
      expect(faults(page.blocks)).toEqual([]);
      expect(`${page.title}${page.byline ?? ""}`).not.toMatch(/[\u202a-\u202e]/);
      await new Promise((r) => setTimeout(r, 5));
      expect(seen).toEqual([]);
      expect(g.hit).toBeUndefined();
    });
  }

  it("keeps the words around what it drops", () => {
    expect(blocksText(blocksFromHtml(HOSTILE.script ?? "", BASE))).toBe("before\n\nafter");
    expect(blocksText(blocksFromHtml(HOSTILE.script1 ?? "", BASE))).toBe("one two three");
    expect(blocksText(blocksFromHtml(HOSTILE.srcdoc ?? "", BASE))).toBe("after");
    expect(blocksText(blocksFromHtml(HOSTILE.form ?? "", BASE))).toBe("after");
  });

  it("no link survives from a script, data or mail address, however it is written", () => {
    for (const k of ["script1", "script3", "pictures"]) expect(JSON.stringify(blocksFromHtml(HOSTILE[k] ?? "", BASE))).not.toMatch(/"(a|src)":/);
    // A NUL inside "javascript" makes it a strange file name on the site itself, which is where it leads.
    const [p] = blocksFromHtml(HOSTILE.script2 ?? "", BASE);
    expect(p?.t === "p" && p.spans.filter((s) => s.a).map((s) => [s.text, new URL(s.a ?? "").origin])).toEqual([["nul", "https://site.test"]]);
  });

  it("reads addresses against the page, not against what the page says its base is", () => {
    const [p, pic] = blocksFromHtml(HOSTILE.baseTag ?? "", BASE);
    expect(p).toEqual({ t: "p", spans: [{ text: "account", a: "https://site.test/account" }] });
    expect(pic).toMatchObject({ t: "img", src: "https://site.test/posts/pic.jpg" });
    const page = articleFromPage(hostilePage(HOSTILE.baseTag ?? ""), BASE);
    expect(JSON.stringify(page.blocks)).not.toContain("evil.test");
  });

  it("a link cannot dress up as another address", () => {
    const [p] = blocksFromHtml(HOSTILE.spoof ?? "", BASE);
    expect(p).toEqual({ t: "p", spans: [
      { text: "https://bank.test/gro.live", a: "https://x.evil.test/%E2%80%AEmoc.knab" }, { text: " " },
      { text: "bank.test", a: "https://x.evil.test/login" }, { text: " hidden tag" },
    ] });
  });

  it("text that looks like markup stays text", () => {
    expect(blocksFromHtml(HOSTILE.words ?? "", BASE)).toEqual([
      { t: "p", spans: [{ text: "<script>window.hit=1</script> <img src=x onerror=window.hit=1>" }] },
      { t: "code", text: "<script>window.hit=1</script>" },
    ]);
  });

  it("drops half of an emoji, which the host's JSON reader would refuse", () => {
    const cut = `<p>good ${"\u{1F600}".slice(0, 1)}`;
    expect(faults(blocksFromHtml(cut, BASE))).toEqual([]);
  });
});

describe("a page built to be slow", () => {
  it("10,000 nested elements", () => {
    const deep = `${"<div>".repeat(10_000)}deep${"</div>".repeat(10_000)}<p>after</p>`;
    expect(blocksText(blocksFromHtml(deep, BASE))).toBe("deep\n\nafter");
    expect(() => articleFromPage(`<body>${deep}</body>`, BASE)).not.toThrow();
    for (const [open, close] of [["<b>", "</b>"], ["<ul><li>", "</li></ul>"], ["<blockquote>", "</blockquote>"], ["<table><tr><td>", "</td></tr></table>"], ["<figure>", "</figure>"], ["<form>", "</form>"], ["<a href='/x'><i>", "</i></a>"]] as const) {
      const n = 3000;
      const blocks = blocksFromHtml(`${open.repeat(n)}deep${close.repeat(n)}`, BASE);
      expect(faults(blocks)).toEqual([]);
      if (open !== "<form>") expect(blocksText(blocks)).toBe("deep");
    }
  }, 60_000);

  it("two megabytes in time that grows with the length", () => {
    const part = `<p>The <b>quick</b> <a href="/a?utm_source=x&b=1">brown</a> fox, <i>as ever</i>.</p><ul><li>one<li>two</ul><table><tr><td>a<td>b<tr><td>c<td>d</table>\n`;
    const doc = (chars: number) => new DOMParser().parseFromString(part.repeat(Math.ceil(chars / part.length)), "text/html");
    // The reader alone: happy-dom's parser takes longer than everything else together.
    const time = (d: Document) => { const t = performance.now(); blocksFromHtmlLike(d); return performance.now() - t; };
    const small = doc(100_000), large = doc(1_000_000);
    time(small);
    const a = Math.max(1, Math.min(time(small), time(small)));
    expect(time(large) / a).toBeLessThan(60);
  }, 120_000);

  it("stops at the most blocks a page may have", () => {
    expect(blocksFromHtml("<p>x</p>".repeat(6000), BASE)).toHaveLength(4000);
    expect(blocksFromHtml("a<hr>".repeat(6000), BASE).length).toBeLessThanOrEqual(4000);
  });

  it("text without breaks and white space without end", () => {
    const t = performance.now();
    blocksFromHtml(`<p>${" ".repeat(500_000)}x${"\u00a0".repeat(500_000)}</p><pre>${"\n ".repeat(200_000)}</pre><p>${"<b>a</b><i>b</i>".repeat(20_000)}</p>`, BASE);
    expect(performance.now() - t).toBeLessThan(10_000);
  }, 30_000);
});

/** Reads past the block limit, so that the time is that of the whole page: one read for each child that is an element. */
function blocksFromHtmlLike(d: Document) {
  // A page stops at 4,000 blocks; many roots of one block each do not.
  const body = d.body;
  for (let i = 0; i < body.childNodes.length; i++) { const n = body.childNodes[i]; if (n?.nodeType === 1) blocksFromElement(n as Element, BASE); }
}
