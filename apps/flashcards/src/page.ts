// The web page a card of a shared deck is from, or that says more about it: everyone who has the deck opens it from the answer. Pure;
// useWays.ts keeps it beside the ways to remember the card, one for a card, `s:<card>`. Only an address of the web is ever kept or
// opened, and its site is always shown, so that a title cannot pass for another one.
import { cutTo, tidy } from "./decks";
import { cleanWho, shortWho, TAG } from "./team";

export const URL_MAX = 1000, TITLE_MAX = 120;
/** `title` is "" where only the address is known. */
export interface WebPage { url: string; title: string }
export interface PageValue extends WebPage { who: string }
export interface CardPage extends PageValue { by: string }

export const pageEntry = (card: string): string => `s:${card}`;

/** An address as it is kept: of a web site, without a name and password in it and without the place on the page. */
export function webAddress(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const typed = text.trim();
  if (!typed || /\s/.test(typed)) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(typed) && !/^[^/:]+:\d+(\/|$)/.test(typed) ? typed : `https://${typed}`);
    if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password || !/[.:]|^localhost$/.test(u.hostname)) return null;
    u.hash = "";
    return u.href.length <= URL_MAX ? u.href : null;
  } catch { return null; }
}
/** The site, without "www.". */
export const siteOf = (url: string): string => { try { return new URL(url).host.replace(/^www\./, ""); } catch { return ""; } };
export const tidyTitle = (v: unknown): string => cutTo(tidy(v).replace(/[\s\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]+/gu, " ").trim(), TITLE_MAX).trim();

/** What another app handed over with a text: the page it was read on. */
export function pageFrom(data: unknown): WebPage | undefined {
  const { url, sourceTitle, title } = (data && typeof data === "object" ? data : {}) as Record<string, unknown>, at = webAddress(url);
  return at ? { url: at, title: tidyTitle(sourceTitle) || tidyTitle(title) } : undefined;
}

export function pageProblem(id: string, v: unknown): string | null {
  const { url, title, who } = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof PageValue, unknown>>;
  return id.startsWith("s:") && TAG.test(id.slice(2)) && typeof url === "string" && webAddress(url) === url && typeof title === "string" && title.length <= TITLE_MAX && tidyTitle(title) === title && shortWho(who) ? null : "not a page about a card";
}
export function pageOf(entries: readonly { id: string; by: string; value: unknown }[], card: string): CardPage | undefined {
  const e = entries.find((x) => x.id === pageEntry(card)), v = e?.value as PageValue | undefined;
  return e && v ? { url: v.url, title: v.title, who: cleanWho(v.who), by: e.by } : undefined;
}
