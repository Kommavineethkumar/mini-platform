// The picture that stands for a post in a list: the one its site names for it, else the first real one in its text. Only an address
// is kept; the picture itself is fetched when it is about to be seen (ui/front/Shot.tsx). Pure, for the worker: no DOM, and it runs for
// every post of a site on every check, so it looks at the start of the text only.
import { decodeEntities, tagEnd } from "./text";
import { absolute } from "./url";

/** A picture further down than this is not what the post opens with. */
const LOOK = 40_000;
const TRIES = 8;
/** A list of 120 posts is one record; an address longer than this carries more than a place. */
const LONG = 1000;
/** Less wide or high than this, by its own word, it is an icon, a face or a button. */
const SMALL = 120;
/** What stands in for a picture until a script swaps it, and what counts readers (as in core/blocks.ts). */
const NOT_IT = /(?:^|[/_.-])(?:blank|spacer|placeholder|transparent|loading|lazy|1x1|pixel|emoji|smil(?:ey|ies)|avatar|gravatar)(?:[/_.-]|$)|\/\/(?:pixel\.|stats\.|b\.gif|feeds\.feedburner\.com|[a-z0-9.-]*doubleclick\.net)|\.svgz?$/i;
const LAZY = ["data-src", "data-lazy-src", "data-original", "data-original-src", "src"];

const attr = (tag: string, name: string): string => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag);
  return decodeEntities(m?.[1] ?? m?.[2] ?? m?.[3] ?? "").trim();
};
const small = (tag: string, side: string): boolean => { const s = attr(tag, side), n = /^\d+(?:px)?$/.test(s) ? Number.parseInt(s, 10) : undefined; return n !== undefined && n < SMALL; };

/** A checked address that can be the picture of a post, or undefined. */
function usable(ref: string | undefined, base: string): string | undefined {
  const at = ref ? absolute(ref, base) : undefined;
  return at && at.length <= LONG && !NOT_IT.test(at.split(/[?#]/, 1)[0] ?? "") ? at : undefined;
}

/** `named`: what the site says is this post's picture. `base`: the post's own address, for pictures named from there. */
export function faceOf(html: string, base: string, named?: string): string | undefined {
  const own = usable(named, base);
  if (own) return own;
  const src = html.slice(0, LOOK);
  for (let at = nextImage(src, 0), n = 0; at >= 0 && n < TRIES; n++) {
    const end = tagEnd(src, at + 1);
    if (end < 0) return undefined;
    const tag = src.slice(at, end);
    if (tag.length < 8000 && !small(tag, "width") && !small(tag, "height") && !/\b(?:emoji|smiley|avatar|wp-smiley)\b/i.test(attr(tag, "class"))) {
      for (const name of LAZY) { const found = usable(attr(tag, name), base); if (found) return found; }
    }
    at = nextImage(src, end);
  }
  return undefined;
}
const nextImage = (s: string, from: number): number => {
  const low = s.indexOf("<img", from), high = s.indexOf("<IMG", from), at = low < 0 || (high >= 0 && high < low) ? high : low;
  return at < 0 || /[\s/]/.test(s.charAt(at + 4)) ? at : nextImage(s, at + 4);
};
