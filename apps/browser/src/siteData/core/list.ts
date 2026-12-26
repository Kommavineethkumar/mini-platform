// Things of one kind that a page lists: finding them on a page nobody described, and the same ones again later. An element is known by
// the site's own mark, else by a class that looks as if a person named it, else by its tag and what it stands in; never by its place in
// the page alone. Works on the page as text (core/pagePartTree.ts), so nothing of the page is run. Pure.
import { BREAK, wordsOf, type PageTree, type TreeEl } from "../../core/pagePartTree";
import { MARK_ATTRS } from "../../core/siteCards";
import { human } from "./json";
import type { ListRef, Spot } from "./types";
import type { Raw } from "./value";

/** Written by a tool for each build ("css-1x2k9", "sc-bdVaJa", "_3kfZQ"): gone the next time the site is. */
const MADE = /^(?:css|sc|jsx?|emotion|chakra|mui|makestyles|svelte|astro|data-v)-|^_|\d{3,}|^[a-z]{1,2}$|[A-Z][a-z]?[A-Z\d]|__[\w-]*[a-z\d]{5,}$|:|^(?:is|has|js)-|^(?:active|selected|current|first|last|odd|even|hover|open|closed|show|hidden|visible|new|clearfix|row|col|flex|grid|block|inline|relative|absolute|w-|h-|p-|m-|px-|py-|mx-|my-|mt-|mb-|ml-|mr-|pt-|pb-|text-|bg-|border|rounded|items-|justify-|gap-|space-|font-|leading-)/;
export const lastingClasses = (el: TreeEl): string[] => (el.at.class ?? "").split(/\s+/).filter((c) => c && c.length <= 60 && !MADE.test(c)).sort();
const markOf = (el: TreeEl): string => { const a = MARK_ATTRS.find((k) => el.at[k]); return a ? `[${a}=${(el.at[a] ?? "").replace(/[\]@>]/g, "")}]` : ""; };
/** What an element is known by. */
export function signOf(el: TreeEl): string {
  const mark = markOf(el);
  // A mark with a number in it names one thing and not the kind.
  if (mark && !/\d{2,}/.test(mark)) return el.tag + mark;
  const classes = lastingClasses(el);
  return classes.length ? `${el.tag}.${classes.slice(0, 3).join(".")}` : el.tag;
}
const up = (tree: PageTree, el: TreeEl): TreeEl | undefined => tree.els[el.up];
const bare = (sign: string): boolean => /^[a-z\d-]+$/.test(sign);
/** With what it stands in, when alone it says nothing. */
const fullSign = (tree: PageTree, el: TreeEl, within?: TreeEl): string => { const own = signOf(el), p = up(tree, el); return bare(own) && p && p !== within ? `${signOf(p)}>${own}` : own; };

const SIDE = new Set(["nav", "footer", "aside"]);
/** Beside what the page is about: a menu, the foot. */
export function aside(tree: PageTree, el: TreeEl): boolean {
  for (let e: TreeEl | undefined = el; e; e = up(tree, e)) if (SIDE.has(e.tag) || /^(?:navigation|contentinfo|menu|menubar|complementary|banner)$/.test(e.at.role ?? "")) return true;
  return false;
}

export interface FoundList { ref: ListRef; items: TreeEl[]; name: string; aside: boolean }
const LEAST = 3;
/** Every list of things on the page: brothers of one kind, each with words of its own. */
export function listsOn(tree: PageTree): FoundList[] {
  const groups = new Map<string, { box: string; item: string; items: TreeEl[]; boxes: Set<number> }>();
  for (const el of tree.els) {
    if (el.kids.length < 1 || el.tag === "tr" || el.tag === "table") continue;
    const by = new Map<string, TreeEl[]>();
    for (const k of el.kids) {
      const kid = tree.els[k] as TreeEl;
      if (/^(?:tr|td|th|thead|tbody|br|hr|option)$/.test(kid.tag) || kid.to - kid.from < 1) continue;
      const s = signOf(kid);
      by.set(s, [...(by.get(s) ?? []), kid]);
    }
    for (const [item, kids] of by) {
      const key = `${fullSign(tree, el)}\n${item}`, g = groups.get(key) ?? { box: fullSign(tree, el), item, items: [], boxes: new Set<number>() };
      g.items.push(...kids);
      g.boxes.add(el.i);
      groups.set(key, g);
    }
  }
  const out: FoundList[] = [];
  for (const g of groups.values()) {
    if (g.items.length < LEAST) continue;
    const told = g.items.filter((el) => wordsOf(tree, el, 60).length > 1);
    if (told.length < LEAST || told.length < g.items.length * 0.6) continue;
    const boxes = [...g.boxes];
    // One box with most of them is the list; else they stand in rows of a few, and all of them together are.
    const by = boxes.map((b) => g.items.filter((x) => x.up === b)), big = by.reduce((a, b) => (b.length > a.length ? b : a), [] as TreeEl[]);
    const alone = boxes.length > 1 && big.length >= 5 && big.length < g.items.length;
    const items = alone ? big : g.items, box = alone ? `${g.box}@${by.indexOf(big)}` : g.box;
    out.push({ ref: { box, item: g.item }, items, name: headingFor(tree, items[0] as TreeEl), aside: aside(tree, items[0] as TreeEl) });
  }
  // The outer list first: what is inside each of its things belongs to it.
  return out.sort((a, b) => size(b.items) - size(a.items)).slice(0, 30);
}
const size = (els: readonly TreeEl[]): number => els.reduce((n, e) => n + e.to - e.from, 0);

/** The heading above it. */
export function headingFor(tree: PageTree, el: TreeEl): string {
  for (let i = el.i - 1, n = 0; i >= 0 && n < 400; i--, n++) {
    const e = tree.els[i] as TreeEl;
    if (/^h[1-4]$/.test(e.tag) && e.last < el.i) { const w = wordsOf(tree, e, 80); if (w) return w; }
  }
  return "";
}

/** The things of a list on the page as it is now. Empty when there are none of the kind. */
export function itemsOf(tree: PageTree, ref: ListRef): TreeEl[] {
  const [, box = "", place] = /^(.*?)(?:@(\d+))?$/.exec(ref.box) ?? [], boxes: number[] = [], by = new Map<number, TreeEl[]>();
  for (const el of tree.els) {
    const p = up(tree, el);
    if (!p || signOf(el) !== ref.item || el.to - el.from < 1 || fullSign(tree, p) !== box) continue;
    if (!by.has(p.i)) { by.set(p.i, []); boxes.push(p.i); }
    by.get(p.i)?.push(el);
  }
  return place === undefined ? boxes.flatMap((b) => by.get(b) ?? []) : by.get(boxes[Number(place)] ?? -1) ?? [];
}

/** Elements inside a row with words of their own, each with what it is known by there. */
export function spotsIn(tree: PageTree, row: TreeEl): Map<Spot, TreeEl> {
  const out = new Map<Spot, TreeEl>(), n = new Map<string, number>();
  const take = (el: TreeEl): string => { const s = el === row ? "." : fullSign(tree, el, row), k = n.get(s) ?? 0; n.set(s, k + 1); const spot = `${s}@${k}`; out.set(spot, el); return spot; };
  const ownWords = (el: TreeEl): boolean => {
    let at = el.from;
    for (const k of el.kids) { const kid = tree.els[k] as TreeEl; if (said(tree, at, kid.from)) return true; at = kid.to; }
    return said(tree, at, el.to);
  };
  for (let i = row.i; i <= row.last && out.size < 80; i++) {
    const el = tree.els[i] as TreeEl, own = ownWords(el);
    if (own) {
      take(el);
      // A sum in pieces ("£", "51", ".77") is one thing: its pieces are not looked at again. A long text may hold a link worth having.
      if (el.kids.length && !tree.texts.slice(el.from, el.to).includes(BREAK) && !tree.els.slice(el.i + 1, el.last + 1).some((x) => x.at.href)) i = el.last;
    } else if (el.at.href) take(el);
  }
  return out;
}
const said = (tree: PageTree, from: number, to: number): boolean => { for (let k = from; k < to; k++) if (tree.texts[k] !== BREAK && /[\p{L}\p{N}]/u.test(tree.texts[k] ?? "")) return true; return false; };

/** One field of one row: the words at a spot, or with `!href` where it leads. */
export function spotValue(tree: PageTree, spots: Map<Spot, TreeEl>, spot: Spot): Raw {
  const href = spot.endsWith("!href"), el = spots.get(href ? spot.slice(0, -5) : spot);
  return el ? (href ? el.at.href : wordsOf(tree, el, 800)) : undefined;
}

/** A name for a spot: the site's own word for it, without the words that name the row. */
export function nameOfSpot(spot: Spot, item: string): string {
  const s = spot.replace(/(?:@\d+)?(?:!href)?$/, ""), last = s.split(">").pop() ?? "", mark = /\[[\w-]+=([^\]]+)\]/.exec(last)?.[1];
  const cls = mark ?? last.split(".").slice(1).sort((a, b) => b.length - a.length)[0] ?? "";
  const shared = new Set(item.toLowerCase().split(/[^a-z]+/).filter(Boolean));
  const words = human(cls).split(" ").filter((w) => w && !shared.has(w.toLowerCase()) && !/^(?:item|card|product|list|text|wrapper|container|inner|box|content|cell|span|div|label|value|js|ui|c|u|o)$/i.test(w));
  const name = words.join(" ");
  return name.length > 1 ? name.replace(/^\p{L}/u, (c) => c.toUpperCase()).slice(0, 40) : "";
}
