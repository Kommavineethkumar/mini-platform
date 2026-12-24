// A live card as a file (Labs, `labs.sitecards`; docs/design/live-cards.md): what someone hands to someone else. It holds the card's
// site, name and parts, and nothing of the person's: no id, no time, and never what a page said. A card in a file is still only
// data, and it is read as strictly as a kept one, so opening a file can neither run anything nor bring in a card that does more
// than the person's own could. Pure.
import { MAX_PARTS, SITE_CARD_SCHEMA, cardOf, line, type CardMatch, type SiteCard } from "./siteCards";

/** The most a card's file may weigh. A full card with the longest places is well under it. */
export const FILE_MAX = 32_000;
export const FILE_ENDING = ".minicard.json";

/** The file for a card, as readable text. */
export function cardFile(c: SiteCard): string {
  return `${JSON.stringify({ schema: c.schema, name: c.name, match: c.match, ...(c.look ? { look: c.look } : {}), parts: c.parts.map(({ label, as, find }) => ({ label, as, find })) }, null, 2)}\n`;
}
/** "my-order.minicard.json". Letters and digits of any script stay; everything a file system could trip on goes. */
export function cardFileName(name: string): string {
  const base = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  return `${base || "card"}${FILE_ENDING}`;
}

export type FileProblem = "too_big" | "not_a_card" | "newer";
export const FILE_SAY: Record<FileProblem, string> = {
  too_big: "That file is too big to be a live card.",
  not_a_card: "That file isn't a live card, or it is damaged.",
  newer: "That card was made with a newer Mini. Update Mini, then try again.",
};
/** Read a card out of a file's text, as a new card: its own id, `now`, and a note that it came from a file. */
export function cardFromFile(text: string, id: string, now: number): SiteCard | FileProblem {
  if (text.length > FILE_MAX) return "too_big";
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return "not_a_card"; }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return "not_a_card";
  const r = raw as Record<string, unknown>;
  if (typeof r.schema === "string" && r.schema !== SITE_CARD_SCHEMA && /^mini\.siteCard\/v\d+$/.test(r.schema)) return "newer";
  // Ids are given here: one in the file means nothing, and the longest list a card may have is checked by `cardOf`.
  const parts = Array.isArray(r.parts) && r.parts.length <= MAX_PARTS ? r.parts.map((p: unknown, i) => (typeof p === "object" && p !== null ? { ...p, id: `p${i + 1}` } : null)) : null;
  return cardOf({ schema: r.schema, name: r.name, match: r.match, look: r.look, parts, id, at: now, from: "file" }) ?? "not_a_card";
}

/** The pages a card is for, in words: "all of shop.example", "shop.example/orders/*". */
export const pagesOf = (m: CardMatch): string => (m.path === undefined ? `all of ${m.host}` : line(`${m.host}${m.path}`, 200));
/** The person's own card for just the same pages, which the new one would take the place of. */
export const inPlaceOf = (cards: readonly SiteCard[], c: SiteCard): SiteCard | undefined => cards.find((x) => x.match.host === c.match.host && x.match.path === c.match.path);
