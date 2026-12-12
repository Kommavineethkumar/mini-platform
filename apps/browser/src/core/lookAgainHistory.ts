// Look again (Labs) on the History page (browse.html#look-again, BRW-18 "History shows the same chips"): a row for a page whose
// kept reading holds changes the person has not looked at yet wears the address bar's chip, "2 changes since Tue", and a click on
// the row opens the page at the change (the diff and the marks), as Enter on such a suggestion does. Option-click opens the page
// as it is now, with no marks. The pure part: which rows are looked up, and the words. The runtime is src/lookAgainHistory.ts.
//
// Only the person's own visits wear a chip (an Agent tab never keeps text), each in the profile it was visited in, and only pages
// Look again may keep. One local read per page, never a request to the site.
import { barChipText, barCount, barKey, type BarChange } from "./lookAgainBar";
import { mayKeep, normalisePageUrl } from "./lookAgain";
import type { HistoryEntry } from "./types";

/** Most pages looked up per showing of the page: the newest rows first, which is what is on screen. */
export const HISTORY_LOOKUPS = 60;

/** One page to look up: its normalised address and the profile it was visited in. */
export interface HistoryLookup { url: string; profile?: string }

/**
 * The pages behind history rows that may wear a chip, in the order given, each once (a page visited three times today is one
 * lookup), at most `max`. Agent visits, pages Look again may not keep (the never-store list, sign-in and account addresses) and
 * addresses that are not web pages are left out.
 */
export function historyLookups(rows: readonly Pick<HistoryEntry, "url" | "by" | "profile">[], never: readonly string[], max = HISTORY_LOOKUPS): HistoryLookup[] {
  const out: HistoryLookup[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (out.length >= max) break;
    if (r.by !== "you") continue;
    const url = normalisePageUrl(r.url);
    if (!url || !mayKeep({ url }, true, never)) continue;
    const k = barKey(url, r.profile);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r.profile ? { url, profile: r.profile } : { url });
  }
  return out;
}

/** The row's chip: the address bar's words ("2 changes since Tue"). */
export const historyChipText = barChipText;

/** The row's tooltip: the whole sentence, and what a click and an Option-click do. */
export function historyRowTitle(url: string, c: BarChange | undefined, now: number, locale?: string): string {
  if (!c || barCount(c) <= 0) return url;
  return `${url}\n${barChipText(c, now, locale)}. Click opens the page at the change; Option-click opens it as it is now.`;
}

/** What a click on a row does: open it at the change only on a plain click on a row with a chip. */
export function historyOpensAtChange(c: BarChange | undefined, mods: { alt?: boolean; meta?: boolean; shift?: boolean }): boolean {
  return !!c && barCount(c) > 0 && !mods.alt && !mods.meta && !mods.shift;
}

// ---------------------------------------------------------------- forget one row's page (browse.html#look-again, "To forget: this
// page's Forget button"). The site panel's Forget this page needs the page open, and opening it asks the site for it again; a row
// here forgets what Mini kept of that page, in the profile it was visited in, without visiting it. The visit stays in History.

/**
 * Where the row is: a History row (the visit stays in History) or a row of the Bookmarks page (the bookmark stays). A bookmark is
 * looked up in the profile of the tab the Bookmarks page is shown in, which is where it opens.
 */
export type ForgetPlace = "history" | "bookmarks";

/** What stays when the row's page is forgotten. */
const stays = (place: ForgetPlace): string => place === "bookmarks" ? "The bookmark stays." : "The visit stays in History.";

/** The row's button name: what it forgets, by the row's title. */
export function historyForgetLabel(title: string): string {
  return `Forget what Mini kept of ${title}`;
}

/** The row button's tooltip. */
export const HISTORY_FORGET_TIP = "Mini forgets the text it kept of this page. The visit stays in History.";

/** The row button's tooltip, by where the row is. */
export const forgetTip = (place: ForgetPlace = "history"): string => `Mini forgets the text it kept of this page. ${stays(place)}`;

/** The question before forgetting: the visit (or bookmark) stays, unseen changes go too, and it can't be undone. */
export function historyForgetQuestion(unseen: number, place: ForgetPlace = "history"): string {
  const lost = unseen > 0 ? ` The ${unseen === 1 ? "change" : `${unseen} changes`} you haven't looked at yet will go too.` : "";
  return `Forget the text Mini kept of this page? ${stays(place)}${lost} This can't be undone.`;
}

/** What the row says once its page was forgotten. */
export const HISTORY_FORGOT_TEXT = "Mini forgot the text it kept of this page. It keeps a fresh copy the next time you open it.";

/** What the row says when the forget could not be confirmed. */
export const HISTORY_FORGET_PROBLEM = "Browser couldn't confirm that this page's text was forgotten. Try again.";
