// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { clipboardHtml, clipboardText, copyFormatted } from "../src/ui/copyFormatted";

const NOTE = "# Trip\n\nBook the [hotel](https://example.com/h) **early**.\n\n- Fruit\n  - Apples\n  - Pears\n- Bread\n\n3. Pack\n4. Go\n\n- [x] Tickets\n- [ ] Socks";

it("writes lists in lists, numbers where they start, and to-dos with a box", () => {
  expect(clipboardHtml(NOTE)).toBe([
    "<h1>Trip</h1>", '<p>Book the <a href="https://example.com/h" rel="noopener noreferrer">hotel</a> <strong>early</strong>.</p>',
    "<ul><li>Fruit<ul><li>Apples</li><li>Pears</li></ul></li><li>Bread</li></ul>", '<ol start="3"><li>Pack</li><li>Go</li></ol>',
    "<ul><li>☑ Tickets</li><li>☐ Socks</li></ul>",
  ].join("\n"));
  // Bullets, then numbers with no line between them, are two lists.
  expect(clipboardHtml("- a\n1. b")).toBe("<ul><li>a</li></ul><ol><li>b</li></ol>");
  expect(clipboardHtml("    - deep first\n- then out")).toBe("<ul><li>deep first</li></ul><ul><li>then out</li></ul>");
});

it("has the same words without marks for a place that takes no formatting", () => {
  expect(clipboardText(clipboardHtml(NOTE))).toBe("Trip\n\nBook the hotel (https://example.com/h) early.\n\n• Fruit\n  • Apples\n  • Pears\n• Bread\n\n3. Pack\n4. Go\n\n☑ Tickets\n☐ Socks");
  expect(clipboardText(clipboardHtml("| a | b |\n| --- | --- |\n| 1 | 2 |\n\n> said\n\none\ntwo https://e.co"))).toBe("a\tb\n1\t2\n\nsaid\n\none\ntwo https://e.co");
});

it("leaves code alone, and never lets a note's words become markup", () => {
  expect(clipboardHtml("```\n- not a list\n```\n- item")).toBe("<pre><code>- not a list</code></pre>\n<ul><li>item</li></ul>");
  expect(clipboardHtml("- <img src=x onerror=alert(1)>\n- [x](javascript:alert)\n\n***")).toBe("<ul><li>&lt;img src=x onerror=alert(1)&gt;</li><li><span>x</span></li></ul>\n<hr>");
});

it("falls back to the page's own copy where the clipboard is out of reach", async () => {
  const set = vi.fn();
  vi.stubGlobal("ClipboardItem", undefined);
  Object.defineProperty(document, "execCommand", { configurable: true, value: () => {
    const e = new Event("copy", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: { setData: set } });
    document.dispatchEvent(e);
    return true;
  } });
  expect(await copyFormatted("**Hi**")).toBe(true);
  expect(set.mock.calls).toEqual([["text/html", "<p><strong>Hi</strong></p>"], ["text/plain", "Hi"]]);
  Object.defineProperty(document, "execCommand", { configurable: true, value: () => false });
  expect(await copyFormatted("**Hi**")).toBe(false);
  Reflect.deleteProperty(document, "execCommand");
  vi.unstubAllGlobals();
});

it("keeps code from the Editor as code in a quote, with where it is from, in both forms", () => {
  const html = clipboardHtml("Prices\n\n> ```ts\n> if (a < b) {\n>   - c\n> }\n> ```\n>\n> — Source: f · src/a.ts, lines 1–3 · via Editor");
  expect(html).toBe("<p>Prices</p>\n<blockquote><pre><code class=\"language-ts\">if (a &lt; b) {\n  - c\n}</code></pre>\n<p>— Source: f · src/a.ts, lines 1–3 · via Editor</p></blockquote>");
  expect(clipboardText(html)).toBe("Prices\n\nif (a < b) {\n  - c\n}\n\n— Source: f · src/a.ts, lines 1–3 · via Editor");
});
