// Cards another app puts into a session (docs/design/cross-app-flow.md, "Into a session"). Two ways in, one shape out, for the one
// sheet that offers them (AddToSession.tsx):
//
// - `handoff`, from the apps that know Creative (`sendToSession` in the SDK, sessionCards.ts): cards, each with its own way back.
// - "Send to…" from any app, and from Mini's search bar: the intents `share.text` and `share.url` (CONTRACT § 3.8). The app that
//   sent it is the one the host names, never one the data claims.
//
// Nothing is added before the person presses the sheet's button. Pure.
import { intentOf, parseIntentBack, parseSource, readSessionCards, SESSION_SENDERS, type SourceRef } from "@mini/sdk";
import type { IntentBack } from "@mini/types";
import { appIconOf, appNameOf, ANOTHER_APP, cardSourceKey, readCardSource, type CardSource } from "./cardSource";
import type { Kind } from "./model";
import { LIMITS, oneLine } from "./model";
import { cardsFromText, fitCard, plainWords } from "./textCards";

export interface NewCard { text: string; source?: CardSource }
export interface CardsArrival {
  /** The hand-off's own id: it is offered once on this device. An intent has none; the shell lets go of it once it is here. */
  id?: string;
  /** Who sent it, "Board" or "another app"; "" for the person's own words, sent from Mini's search bar. */
  from: string; icon: string;
  title: string;
  kind?: Kind;
  cards: NewCard[];
  /** Cards past the limit, which are not here, and cards that were too long and are cut. */
  left: number; shortened: number;
  /** Opens the thing they all came from. */
  back?: { app: string; back: IntentBack };
}
export type ReadCards = { ok: true; value: CardsArrival } | { ok: false; reason: string } | null;

/** How much of a page's own words goes on its card, under its title. */
export const EXCERPT_MAX = 200;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const words = (v: unknown, max: number): string => (typeof v === "string" ? oneLine(v, max) : "");

/** A card's source: the place it names itself, else the way back to it, else to the thing they all came from. */
function sourceOf(app: string | undefined, of: { ref?: SourceRef; back?: IntentBack; title?: string }, all?: { back?: IntentBack; title: string }): CardSource | undefined {
  if (!app) return of.ref ? readCardSource({ app: "dev.mini.browser", ref: of.ref }) ?? undefined : undefined;
  const own = of.ref || of.back;
  return readCardSource(own ? { app, title: of.ref?.title ?? of.title, ref: of.ref, back: of.back } : { app, title: all?.title, back: all?.back }) ?? undefined;
}

/** What view params bring for a session, or null when they carry none of this; a sentence when it is there and cannot be used. */
export function readCardsArrival(params: unknown, now: number): ReadCards {
  const sent = readSessionCards(params, now);
  if (sent && !sent.ok) return sent;
  if (sent) {
    const { id, from, title, kind, back, cards } = sent.value, { app, name } = SESSION_SENDERS[from];
    return { ok: true, value: {
      id, from: name, icon: appIconOf(app), title, ...(kind ? { kind } : {}), left: 0, shortened: 0, ...(back ? { back: { app, back } } : {}),
      cards: cards.map((c) => {
        const source = sourceOf(app, { ref: c.from, back: c.back, title: oneLine(c.text) }, { back, title });
        return { text: c.text, ...(source ? { source } : {}) };
      }),
    } };
  }
  const intent = intentOf(params);
  if (intent?.intent !== "share.text" && intent?.intent !== "share.url") return null;
  const data = rec(intent.data) ?? {}, app = typeof intent.from === "string" ? intent.from : undefined;
  const from = app ? appNameOf(app) : "", back = app ? parseIntentBack(data.back) ?? undefined : undefined, title = words(data.title, LIMITS.title);
  const refuse = (why: string): ReadCards => ({ ok: false, reason: app && from !== ANOTHER_APP ? `${why} Try again from ${from}.` : why });
  const arrival = (cards: NewCard[], left = 0, shortened = 0): ReadCards => ({ ok: true, value: { from, icon: app ? appIconOf(app) : "edit", title, cards, left, shortened, ...(app && back ? { back: { app, back } } : {}) } });
  if (intent.intent === "share.url") {
    const ref = parseSource({ kind: "page", url: data.url, title: data.title });
    if (ref?.kind !== "page") return refuse("Creative can only take the address of a web page.");
    const site = new URL(ref.url).hostname.replace(/^www\./, "");
    const about = words(typeof data.excerpt === "string" ? plainWords(data.excerpt.slice(0, 4000)) : "", EXCERPT_MAX), source = sourceOf(app, { ref, back });
    return arrival([{ text: fitCard([ref.title || site, about].filter(Boolean).join("\n\n")), ...(source ? { source } : {}) }]);
  }
  const read = cardsFromText(typeof data.text === "string" ? data.text : "", title);
  if (!read.cards.length) return refuse("There was nothing to put on a card.");
  // The page or PDF the whole text is from, where its sender says so beside the words (Articles, the Reader).
  const place = parseSource({ kind: "page", url: data.url, title: data.sourceTitle ?? data.title }) ?? parseSource({ kind: "document", path: data.path, page: data.page, title: data.sourceTitle ?? data.title }) ?? undefined;
  return arrival(read.cards.map((c) => {
    const source = sourceOf(app, { ref: c.from ?? place }, { back, title });
    return { text: c.text, ...(source ? { source } : {}) };
  }), read.left, read.shortened);
}

/** "From Board: In review", "From another app", or for the person's own words, "Words you sent". */
export function fromLine(a: Pick<CardsArrival, "from" | "title">): string {
  if (!a.from) return a.title ? `Words you sent: ${a.title}` : "Words you sent";
  return a.title ? `From ${a.from}: ${a.title}` : `From ${a.from}`;
}
export const cardsText = (n: number): string => (n === 1 ? "1 card" : `${n} cards`);
/** What is not here, in words; "" when everything is. */
export function leftOutText(a: Pick<CardsArrival, "cards" | "left" | "shortened">): string {
  return [
    a.left > 0 ? `Only the first ${a.cards.length} cards are here. ${a.left === 1 ? "1 more was" : `${a.left} more were`} left out.` : "",
    a.shortened > 0 ? `${a.shortened === 1 ? "1 card was" : `${a.shortened} cards were`} too long and ${a.shortened === 1 ? "is" : "are"} cut short.` : "",
  ].filter(Boolean).join(" ");
}

// ------------------------------------------------------------------ onto the board

const said = (text: string): string => text.replace(/\s+/g, " ").trim().toLowerCase();
const same = (text: string, source: CardSource | null | undefined): string => `${said(text)}\n${cardSourceKey(source)}`;
/** The cards that are not on the board already: one with the same words from the same place is not added twice. */
export function unseenCards(cards: readonly NewCard[], board: Iterable<{ text: string; source: CardSource | null }>): NewCard[] {
  const had = new Set<string>();
  for (const c of board) had.add(same(c.text, c.source));
  return cards.filter((c) => { const key = same(c.text, c.source); return !had.has(key) && !!had.add(key); });
}
/** The notice once they are there: "3 cards from Board added to Agenda.", and how many already were. */
export function addedNotice(added: number, had: number, from: string, lane: string): string {
  const of = from ? ` from ${from}` : "", was = had === 1 ? "1 was" : `${had} were`;
  if (added === 0) return had === 1 ? "That card is already on this board." : "Those cards are already on this board.";
  return `${cardsText(added)}${of} added to ${lane}.${had > 0 ? ` ${was} already here.` : ""}`;
}
