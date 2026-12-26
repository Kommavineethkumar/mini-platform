// Arrange parts by hand (core/arrange.ts): what may be moved, what a copy and a removal leave behind, and where a new part goes.
import { describe, expect, it } from "vitest";
import { type Arrange, arrange, whyFixed } from "../src/core/arrange";
import { applyHand, handRules, pageOf, sameTag } from "../src/core/hand";

const page = (body: string, code = "") => pageOf(`<!doctype html><html><head><title>T</title><style>:root{--accent:#123456}</style></head><body>${body}${code ? `<script>${code}</script>` : ""}</body></html>`);
const at = (p: string, s: string) => { const i = p.indexOf(s); expect(i).toBeGreaterThan(-1); return i; };
const go = (p: string, a: Arrange) => { const r = arrange(p, a); if (!r) throw new Error("not made"); return r; };

describe("moving", () => {
  const p = page("<header><h1>One</h1></header>\n<p class=\"sub\">Two &amp; <b>bold</b></p>\n<section>Three</section>");
  it("trades places, comes back the same, and says where the part is now", () => {
    const down = go(p, { do: "move", src: at(p, "<p class"), by: "down", past: at(p, "<section") });
    expect(down.html.indexOf("Three")).toBeLessThan(down.html.indexOf("Two &amp;"));
    expect(down.html.slice(down.src as number)).toMatch(/^<p class="sub">Two/);
    expect(go(down.html, { do: "move", src: down.src as number, by: "up", past: at(down.html, "<section") }).html).toBe(p);
  });
  it("goes past a hidden part between them, and never past the wrong end", () => {
    const h = page("<p>A</p>\n<div hidden>H</div>\n<p>B</p>");
    const r = go(h, { do: "move", src: at(h, "<p>B"), by: "up", past: at(h, "<p>A") });
    expect(r.html.replace(/\n/g, "")).toContain("<p>B</p><p>A</p><div hidden>H</div>");
    expect(r.html.slice(r.src as number)).toMatch(/^<p>B/);
    const d = go(h, { do: "move", src: at(h, "<p>A"), by: "down", past: at(h, "<p>B") });
    expect(d.html.replace(/\n/g, "")).toContain("<div hidden>H</div><p>B</p><p>A</p>");
    expect(d.html.slice(d.src as number)).toMatch(/^<p>A/);
    expect(arrange(h, { do: "move", src: at(h, "<p>A"), by: "up", past: at(h, "<p>B") })).toBeNull();
  });
});

describe("what the script goes by stays", () => {
  const fixed = (body: string, tag: string, code: string) => { const p = page(body, code); return whyFixed(p, at(p, tag)) !== null; };
  it("by id, class, name or data, on it or inside it", () => {
    expect(fixed("<div><button id=\"add\">Add</button></div>", "<div>", "document.getElementById('add').onclick=f")).toBe(true);
    expect(fixed("<p id=\"sum\">x</p>", "<p", "const $=(i)=>document.getElementById(i);$('sum')")).toBe(true);
    expect(fixed("<p id=\"row-1\">x</p>", "<p", "document.getElementById('row-'+n)")).toBe(true);
    expect(fixed("<p class=\"a b\">x</p>", "<p", "document.querySelectorAll('.b')")).toBe(true);
    expect(fixed("<p data-go=\"x\">x</p>", "<p", "e.target.closest('[data-go]')")).toBe(true);
    expect(fixed("<form><label>N<input name=\"n\"></label></form>", "<label", "new FormData(f).get('n')")).toBe(true);
    expect(fixed("<button data-view=\"board\">B</button><section id=\"board\">x</section>", "<section", "show(b.dataset.view)")).toBe(true);
    expect(fixed("<p data-n=\"1\">x</p>", "<p", "el.getAttribute('data-n')")).toBe(true);
    expect(fixed("<p class=\"go\">x</p>", "<p", "e.target.classList.contains('go')")).toBe(true);
    expect(fixed("<h2>x</h2>", "<h2", "document.querySelector('h2')")).toBe(true);
  });
  it("and what it does not know may go, but nothing in a line of words or with loose tags", () => {
    expect(fixed("<p class=\"c\" id=\"mine\">x</p>", "<p", "document.getElementById('other')")).toBe(false);
    expect(fixed("<p>some <b>bold</b> words</p>", "<b>", "")).toBe(true);
    expect(fixed("<div><p>one<p>two</div>", "<p>one", "")).toBe(true);
    expect(fixed("<div><script>let a</script></div>", "<div>", "")).toBe(true);
  });
  it("is refused by the change itself too", () => {
    const p = page("<p id=\"sum\">x</p><p>y</p>", "document.getElementById('sum')");
    expect(arrange(p, { do: "remove", src: at(p, "<p id") })).toBeNull();
    expect(arrange(p, { do: "copy", src: at(p, "<p id") })).toBeNull();
  });
});

describe("copies and removals", () => {
  it("doubles no id, label or name by hand, and the copy keeps its look", () => {
    const first = page("<div class=\"field\"><label for=\"who\">Who</label><input id=\"who\" aria-describedby=\"tip\"><small id=\"tip\">Tip</small></div><p>Plain</p>");
    const p = applyHand(first, [{ k: "look", at: { src: at(first, "<p>Plain"), rel: "" }, name: "Text", look: { weight: 700 }, shape: {} } as never]).html;
    const c = go(p, { do: "copy", src: at(p, "<div class=\"field\"") });
    const ids = [...c.html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(c.html).toContain("<label for=\"who-2\">");
    expect(c.html).toContain("aria-describedby=\"tip-2\"");
    const q = go(c.html, { do: "copy", src: at(c.html, c.html.match(/<p [^>]*>Plain/)?.[0] as string) });
    const marks = [...q.html.matchAll(/data-hand="([^"]+)"/g)].map((m) => m[1]).filter((m, i, all) => q.html.split(`data-hand="${m}">`).length > 1 && all.indexOf(m) === i);
    expect(marks.length).toBe(2);
    expect(handRules(q.html).length).toBe(2);
    const gone = go(q.html, { do: "remove", src: q.src as number });
    expect(handRules(gone.html).length).toBe(1);
    expect(gone.html).toBe(c.html);
  });
  it("goes on with a neighbor", () => {
    const p = page("<p>A</p>\n<p>B</p>\n<p>C</p>");
    const r = go(p, { do: "remove", src: at(p, "<p>B") });
    expect(r.html).not.toContain("<p>B");
    expect(r.html.slice(r.src as number)).toMatch(/^<p>C/);
  });
});

describe("adding", () => {
  it("goes after the part, outside what the script fills, and later changes land on the right tag", () => {
    const p = page("<h1>Top</h1>\n<ul id=\"list\"><li>x</li></ul>\n<footer>End</footer>", "document.getElementById('list').innerHTML=''");
    const r = go(p, { do: "add", src: at(p, "<li>"), part: "note" });
    expect(r.html.slice(r.src as number)).toMatch(/^<p style="[^"]*">New note/);
    expect(r.html.indexOf("New note")).toBeGreaterThan(r.html.indexOf("</ul>"));
    const { html } = applyHand(r.html, [{ k: "words", src: r.src as number, n: 0, before: "New note", after: "Mind the gap" }]);
    expect(html).toContain(">Mind the gap</p>");
    expect(html).toContain("<footer>End");
    expect(html.slice(sameTag(r.html, html, r.src as number) as number)).toMatch(/^<p style/);
  });
});
