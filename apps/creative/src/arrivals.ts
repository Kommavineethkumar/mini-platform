// Cards another app puts into a session (docs/design/cross-app-flow.md, "Into a session"). Two ways in, one shape out, for the one
// sheet that offers them (AddToSession.tsx):
//
// - `handoff`, from the apps that know Creative (`sendToSession` in the SDK, sessionCards.ts): cards, each with its own way back.
// - "Send to…" from any app, and from Mini's search bar: the intents `share.text` and `share.url` (CONTRACT § 3.8), read by the
//   kit's sentIn.ts as Canvas reads them. A list is a card an item, prose a card a paragraph, a page one card.
// - A picture (`share.file`, `@mini/sdk/picture`): one card with a small copy of it, drawn here, and its name to start with.
//
// Nothing is added before the person presses the sheet's button. Pure.
import { sentAppIcon, sentAppName, sentOutline, type ReadSent, type SentIn } from "@mini/kit";
import { parseSource, readSessionCards, SESSION_CARDS_LIMITS, SESSION_SENDERS, type SourceRef } from "@mini/sdk";
import { pictureName, pictureSource, type SentPicture } from "@mini/sdk/picture";
import type { IntentBack } from "@mini/types";
import { appIconOf, appNameOf, ANOTHER_APP, cardSourceKey, readCardSource, type CardSource } from "./cardSource";
import { recordKey, recordOn, type CardRecord } from "./cardRecord";
import type { PictureMedia } from "./media";
import type { Kind } from "./model";
import { LIMITS, oneLine } from "./model";

/** `media`: a picture that was sent, as the small copy the card shows (media.ts). `record`: a record of an app the team made (cardRecord.ts). */
export interface NewCard { text: string; source?: CardSource; media?: PictureMedia; record?: CardRecord }
export interface CardsArrival {
  /** Who sent it, "Board" or "another app"; "" for the person's own words, sent from Mini's search bar. */
  from: string; icon: string;
  title: string;
  kind?: Kind;
  cards: NewCard[];
  /** Cards past the limit, which are not here, and cards that were too long and are cut. */
  left: number; shortened: number;
  /** The thing they all came from. */
  back?: CardSource;
}
/** `id`: the hand-off's own, which is offered once on this device. */
export type ReadCards = { ok: true; id: string; value: CardsArrival } | { ok: false; reason: string } | null;

/** How much of a page's own words goes on its card, under its title. */
export const EXCERPT_MAX = 200;
const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** A card's source: the place it names itself, else the way back to it, else to the thing they all came from. */
function sourceOf(app: string | undefined, of: { ref?: SourceRef; back?: IntentBack; title?: string }, all?: { back?: IntentBack; title: string }): CardSource | undefined {
  if (!app) return of.ref ? readCardSource({ app: "dev.mini.browser", ref: of.ref }) ?? undefined : undefined;
  const own = of.ref || of.back;
  return readCardSource(own ? { app, title: of.ref?.title ?? of.title, ref: of.ref, back: of.back } : { app, title: all?.title, back: all?.back }) ?? undefined;
}

/** The cards of a `handoff`, or null when view params carry none; a sentence when it is there and cannot be used. */
export function readCardsArrival(params: unknown, now: number): ReadCards {
  const sent = readSessionCards(params, now);
  if (!sent?.ok) return sent;
  const { id, from, title, kind, back, cards } = sent.value, { app, name } = SESSION_SENDERS[from];
  const all = sourceOf(app, {}, { back, title });
  return { ok: true, id, value: {
    from: name, icon: appIconOf(app), title, ...(kind ? { kind } : {}), left: 0, shortened: 0, ...(all ? { back: all } : {}),
    cards: cards.map((c) => {
      const source = sourceOf(app, { ref: c.from, back: c.back, title: oneLine(c.text) }, { back, title });
      return { text: c.text, ...(source ? { source } : {}) };
    }),
  } };
}

// ------------------------------------------------------------------ words and pages from any app

/** The sending app by name: Mini's own, else as the installed apps have it (`apps`), else null. */
export function senderName(from: string | undefined, apps?: unknown): string | null {
  const own = sentAppName(from, apps) ?? appNameOf(from);
  return own === ANOTHER_APP ? null : own;
}

/** Cut to what a card holds with an ellipsis, never in the middle of an emoji. */
export function fitCard(text: string, max: number = LIMITS.text): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 2);
  return `${text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 2 : max - 1).trimEnd()}…`;
}

/** The page a "Source:" line names (docs/design/sources.md, "In Notes"), as the outline writes a link: its words, then its address. */
const SOURCE = /^(?:[\u2014\u2013-]\s*)?Source:\s*(?:(\S.*?)\s+\()?<?(https?:\/\/[^\s<>()]+)/i;
function pageOf(line: string): SourceRef | null {
  const m = SOURCE.exec(line);
  return m ? parseSource({ kind: "page", url: m[2], title: m[1] }) : null;
}
/** A part without the "Source:" line it ends with, and the page that line names. */
function withoutSource(text: string): { text: string; page: SourceRef | null } {
  const at = text.lastIndexOf("\n"), page = pageOf(text.slice(at + 1));
  return page ? { text: at < 0 ? "" : text.slice(0, at).trimEnd(), page } : { text, page };
}

/** What the words say as cards. A "Source:" line is where the words above it came from; the only one in a text is that of them all. */
function cardsOf(h: Pick<SentIn, "title" | "text">): { title: string; cards: { text: string; from?: SourceRef }[] } {
  const o = sentOutline(h, "");
  const cards: { text: string; from?: SourceRef }[] = [], pages: SourceRef[] = [];
  const parts = o.sections.flatMap((s) => s.parts);
  // The outline takes a short first line as the title. Over a list it is one; before more prose it is a thought like the others.
  if (!h.title && o.title && parts[0] && !parts[0].item && !/^[\s>]*#/.test(h.text)) parts.unshift({ text: o.title });
  let since = 0;
  for (const p of parts) {
    const { text, page } = withoutSource(p.text);
    if (text) cards.push({ text: p.done ? `Done: ${text}` : text });
    if (!page) continue;
    for (const c of cards.slice(since)) c.from = page;
    since = cards.length;
    pages.push(page);
  }
  // The PDF Reader closes with "[Its title, p. 1]", for words pasted elsewhere. Here the sheet and the card's button say it.
  const cite = h.title && `[${h.title}]`, end = cards.at(-1);
  if (cite && end?.text === cite && cards.length > 1) cards.pop();
  else if (cite && end?.text.endsWith(`\n${cite}`)) end.text = end.text.slice(0, -cite.length).trimEnd();
  // Words that only say their title are still a card.
  if (!cards.length && o.title) cards.push({ text: o.title });
  const [only, second] = pages;
  if (only && !second) for (const c of cards) c.from = only;
  return { title: o.title, cards };
}

/** What `h` (the kit's `readSent`) puts on the sheet. `params` are those it was read from: Articles and the Reader say beside the words which page or PDF they are from. */
export function sentArrival(h: SentIn, params: unknown, apps?: unknown): CardsArrival {
  const app = h.from, name = app ? senderName(app, apps) : null;
  const who = { from: app ? name ?? ANOTHER_APP : "", icon: !app ? "edit" : appNameOf(app) === ANOTHER_APP ? sentAppIcon(app, h.kind) : appIconOf(app) };
  const back = app && h.back ? { back: h.back } : {};
  if (h.kind === "page") {
    const ref = parseSource({ kind: "page", url: h.url, ...(h.title === h.site ? {} : { title: h.title }) }) ?? undefined, source = sourceOf(app, { ref, ...back });
    const about = oneLine(sentOutline(h, "").sections[0]?.parts[0]?.text ?? "", EXCERPT_MAX);
    const text = fitCard([h.title, about].filter(Boolean).join("\n\n"));
    return { ...who, title: h.title, cards: [{ text, ...(source ? { source } : {}) }], left: 0, shortened: 0, ...(source ? { back: source } : {}) };
  }
  const { title, cards } = cardsOf(h), kept = cards.slice(0, SESSION_CARDS_LIMITS.cards), d = rec(rec(params).data);
  const named = typeof d.sourceTitle === "string" ? d.sourceTitle : h.title;
  const place = parseSource({ kind: "page", url: d.url, title: named }) ?? parseSource({ kind: "document", path: d.path, page: d.page, title: named }) ?? undefined;
  const all = sourceOf(app, back.back ? { ...back, title } : { ref: place });
  return {
    ...who, title, left: cards.length - kept.length, shortened: kept.filter((c) => c.text.length > LIMITS.text).length, ...(all ? { back: all } : {}),
    cards: kept.map((c) => {
      const source = sourceOf(app, { ref: c.from ?? place }, { ...back, title });
      return { text: fitCard(c.text), ...(source ? { source } : {}) };
    }),
  };
}

/** What a picture puts on the sheet: `media` is the small copy drawn from it here, which is all the session keeps. */
export function pictureArrival(p: SentPicture, media: PictureMedia, apps?: unknown): CardsArrival {
  const app = p.from, title = pictureName(p.title) || "A picture";
  const source = sourceOf(app, { ref: pictureSource(p) ?? undefined, ...(p.back ? { back: p.back } : {}), title });
  return {
    from: app ? senderName(app, apps) ?? ANOTHER_APP : "", icon: app && appNameOf(app) !== ANOTHER_APP ? appIconOf(app) : "image", title, left: 0, shortened: 0,
    ...(source ? { back: source } : {}), cards: [{ text: fitCard(title), media, ...(source ? { source } : {}) }],
  };
}

/** What a send cannot be used for, in words. */
export const sentProblem = (reason: Extract<ReadSent, { ok: false }>["reason"] | "picture", name: string | null): string =>
  reason === "picture" ? `The picture ${name ?? "the other app"} sent could not be opened, so it was not offered.` :
  reason === "link" ? `Creative takes web pages only, so what ${name ?? "the other app"} sent was not offered.` : `There were no words in what ${name ?? "the other app"} sent.`;

/** "From Board: In review", "From another app", or for the person's own words, "Words you sent". */
export function fromLine(a: Pick<CardsArrival, "from" | "title">): string {
  if (!a.from) return a.title ? `Words you sent: ${a.title}` : "Words you sent";
  return a.title ? `From ${a.from}: ${a.title}` : `From ${a.from}`;
}
export const cardsText = (n: number): string => (n === 1 ? "1 card" : `${n} cards`);
/** How many cards are cut short, in words; "" for none. */
export const shortenedText = (n: number): string => (n === 0 ? "" : n === 1 ? "1 card was too long and is cut short." : `${n} cards were too long and are cut short.`);

// ------------------------------------------------------------------ onto the board

const said = (text: string): string => text.replace(/\s+/g, " ").trim().toLowerCase();
/** A record is the same one whatever its card says. */
const same = (c: { text: string; source?: CardSource | null; record?: unknown }): string => recordKey(recordOn(c)) || `${said(c.text)}\n${cardSourceKey(c.source)}`;
/** The cards that are not on the board already: one with the same words from the same place is not added twice. */
export function unseenCards(cards: readonly NewCard[], board: Iterable<{ text: string; source: CardSource | null; record?: unknown }>): NewCard[] {
  const had = new Set<string>();
  for (const c of board) had.add(same(c));
  return cards.filter((c) => { const key = same(c); return !had.has(key) && !!had.add(key); });
}
/** The notice once they are there: "3 cards from Board added to Agenda.", and how many already were. */
export function addedNotice(added: number, had: number, from: string, lane: string): string {
  const of = from ? ` from ${from}` : "", was = had === 1 ? "1 was" : `${had} were`;
  if (added === 0) return had === 1 ? "That card is already on this board." : "Those cards are already on this board.";
  return `${cardsText(added)}${of} added to ${lane}.${had > 0 ? ` ${was} already here.` : ""}`;
}
