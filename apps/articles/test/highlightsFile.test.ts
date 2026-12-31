import { expect, it } from "vitest";
import type { MarkedArticle } from "../src/core/highlights";
import { highlightsFile } from "../src/core/highlightsFile";

const at = (day: number, hour = 12): number => new Date(2026, 11, day, hour).getTime();
const article = ({ items, ...over }: Partial<Omit<MarkedArticle, "items">> & { items: { text: string; note?: string; at: number }[] }): MarkedArticle =>
  ({ id: "p1", url: "https://tide.example/limpet", title: "The limpet that goes home", site: "Tide Pool Notes", changedAt: 1, ...over, items: items.map((h, i) => ({ id: `h${i}`, color: "yellow", before: "", after: "", place: i, ...h })) });

it("has every article with its title, site, address and day, and the notes under their words", () => {
  const file = highlightsFile([
    article({ items: [{ text: "It goes back\nto its own scar.", at: at(3) }, { text: "Then it sleeps.", note: "Ask Ada\nabout this", at: at(9) }] }),
    article({ url: "https://b.example/a (1)", title: "Boats", site: "Harbour", items: [{ text: "Ein Boot 🚣", at: at(3, 23) }] }),
  ], at(31));
  expect(file).toMatchObject({ name: "highlights-2026-12-31.md", count: 3 });
  expect(file.text).toBe(`# Highlights

3 highlights in 2 articles, saved on 31 December 2026

## The limpet that goes home

Tide Pool Notes, highlighted from 3 December 2026 to 9 December 2026

<https://tide.example/limpet>

> It goes back
> to its own scar.

> Then it sleeps.

My note: Ask Ada  
about this

## Boats

Harbour, highlighted on 3 December 2026

<https://b.example/a%20%281%29>

> Ein Boot 🚣
`);
});
it("keeps the signs of a text as they are, so no word becomes a heading, a list, a link or a tag", () => {
  const { text } = highlightsFile([article({ title: "# 1. *Why* [this]", items: [{ text: "# not a heading\n- not a list\n12. not a number\n<img src=x> a_b_c `code` &amp; C:\\dir", note: "> mine", at: at(3) }] })], at(3));
  expect(text).toContain("## \\# 1. \\*Why\\* \\[this\\]");
  expect(text).toContain("> \\# not a heading\n> \\- not a list\n> 12\\. not a number\n> \\<img src=x\\> a\\_b\\_c \\`code\\` \\&amp; C:\\\\dir");
  expect(text).toContain("My note: \\> mine");
});
it("is quick for all that Articles keeps", () => {
  const many = Array.from({ length: 1000 }, (_, i) => article({ id: `p${i}`, items: Array.from({ length: 40 }, () => ({ text: "Some words that were marked, with a *star*. ".repeat(6), note: "Mine", at: at(3) })) }));
  const began = performance.now(), { count } = highlightsFile(many, at(3));
  expect(count).toBe(40_000); expect(performance.now() - began).toBeLessThan(3000);
});
