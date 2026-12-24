// Highlights: the passages a person marked in articles, kept by the article's address (so a post, its saved copy and the same page
// fetched whole share them) and by their own words (core/anchor.ts). The colours and their names are the Browser's. Pure.
import type { Anchor } from "./anchor";
import { hash } from "./hash";
import { absolute, addressKey, withoutTracking } from "./url";

export const COLORS = ["yellow", "blue", "pink", "green"] as const;
export type HighlightColor = (typeof COLORS)[number];
export interface Highlight extends Anchor { id: string; color: HighlightColor; at: number; /** The person's own words about it. */ note?: string }
/** The highlights of one article, with what is needed to know and find it when nothing else of it is kept. */
export interface MarkedArticle { id: string; url: string; title: string; site: string; items: Highlight[]; changedAt: number; /** The post it was, while its site keeps it. */ post?: { siteId: string; id: string } }

export const HIGHLIGHTS = {
  articles: 1000,
  perArticle: 100,
  /** Characters of one passage, and of the note about it. The Browser keeps as much. */
  text: 1200,
  note: 500,
  /** Room for the notes of two highlights that became one. */
  keptNote: 1000,
  /** Characters that Notes takes from another app in one piece. */
  toNotes: 20_000,
} as const;

export const isColor = (v: unknown): v is HighlightColor => typeof v === "string" && (COLORS as readonly string[]).includes(v);

/** The id of the article at an address: the one its saved copy has (core/saved.ts). Null for what has no web address. */
export function articleId(url: string | undefined): string | null {
  const address = absolute(url);
  return address ? `p${hash(addressKey(withoutTracking(address)))}` : null;
}

export const inOrder = <T extends Pick<Highlight, "place" | "at">>(items: readonly T[]): T[] => [...items].sort((a, b) => a.place - b.place || a.at - b.at);

/** A note as it is kept: no empty one, and not longer than it may be. */
export function cleanNote(v: unknown): string | undefined {
  return typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim().slice(0, HIGHLIGHTS.keptNote).trim() || undefined : undefined;
}

/**
 * Highlights as words to paste or to hand over: each passage, and the person's note under it, which says whose words it is. Whole
 * highlights only, as many as `max` characters hold; `left` counts the others.
 */
export function wordsOf(items: readonly Pick<Highlight, "text" | "note" | "place" | "at">[], max = Number.POSITIVE_INFINITY): { text: string; count: number; left: number } {
  const out: string[] = [];
  let size = 0, left = 0;
  for (const h of inOrder(items)) {
    const one = h.note ? `${h.text}\n\nMy note: ${h.note}` : h.text;
    if (size + one.length + 2 > max) { left++; continue; }
    size += one.length + 2;
    out.push(one);
  }
  return { text: out.join("\n\n"), count: out.length, left };
}
