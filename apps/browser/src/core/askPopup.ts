// Labs, Ask from where it asked, round fifty-two: a pop-up says where it came from (browse.html#ask-where, "Pop-ups from scripts
// with no element fall back to the address").
//
// A page that opens a new window gets a tab next to it and a quiet note (pages.ts `newWindow`). The note named only the new page,
// so a pop-up that came from nothing the person pressed read the same as one from the link they used. With the lab on, the
// Browser asks what was just pressed the moment the pop-up arrives, exactly as for a permission request (askEarly.ts: the engine's
// page layer from trusted presses first, the page-script guess as fallback), and the note names it: "Opened maps.example in a new
// tab, from “Directions” on news.example." When nothing was found it says so, and the line falls back to the address: site
// information on the new tab says which site opened it and that Mini couldn't tell from which part of the page.
//
// It only tells. A pop-up opens exactly as before (no new ask, nothing held or blocked), nothing is answered or widened, and what
// is kept is a label in this view's memory for as long as the new tab is open, never stored and never for a private tab. Pure
// rules here; the list is kept in askWhere.ts, the look in askPopup.ts. The control's name can come from the page-script guess,
// which a page could mislead, exactly as on the permission card.
import type { AskAnchor, AskFrom } from "./askAnchor";
import { askFromOf } from "./askAnchor";

/**
 * Where one pop-up tab came from: the opener page's host and what was used there, if it was found. `origin` is the origin of the
 * page the pop-up opened (round fifty-four), so the mark in the address shows only while the tab is still on that site.
 */
export interface PopupFrom {
  tabId: string; opener: string; from?: AskFrom; at: number; origin?: string;
  /** Round fifty-seven: the tab that opened it and the address it was on, so the opener's site information can list it. */
  openerTabId?: string; openerUrl?: string;
}
export type PopupFroms = readonly PopupFrom[];

export const MAX_POPUP_FROMS = 30;
/** How long the note waits for the page to say what was pressed before it says it couldn't tell. */
export const POPUP_LOOK_MS = 600;

/** What the note knows about one pop-up. `target` and `opener` are hosts; `front` is whether the new tab took the front. */
export interface PopupNote { target: string; opener: string; anchor: Pick<AskAnchor, "kind" | "name"> | null; agent: boolean; front: boolean }

const quoted = (name: string) => (name ? `“${name}”` : "a control");

/** The new page, named so the same site reads naturally: "maps.example", or "another news.example page". */
const targetWords = (n: Pick<PopupNote, "target" | "opener">) =>
  !n.target ? "a page" : n.target === n.opener ? `another ${n.opener} page` : n.target;

/**
 * The quiet note's words. Found: "Opened maps.example in a new tab, from “Directions” on news.example." (the agent: "news.example
 * opened maps.example in the background when the agent used “Directions”."). Not found: "news.example opened maps.example in a new
 * tab. Mini couldn't tell which part of the page did."
 */
export function popupNote(n: PopupNote): string {
  const opener = n.opener || "A page";
  const where = n.front ? "in a new tab" : "in the background";
  const what = targetWords(n);
  const el = n.anchor && n.anchor.kind === "element" ? n.anchor : null;
  if (el && n.agent) return `${opener} opened ${what} ${where} when the agent used ${quoted(el.name)}.`;
  if (el && n.front) return `Opened ${what} ${where}, from ${quoted(el.name)} on ${opener}.`;
  if (el) return `${opener} opened ${what} ${where}, from ${quoted(el.name)}.`;
  return `${opener} opened ${what} ${where}. Mini couldn't tell which part of the page did.`;
}

/** Site information's line on the pop-up tab: "Opened by news.example when you used “Directions”". */
export function popupFromLine(p: Pick<PopupFrom, "opener" | "from">): string {
  const by = p.opener || "another page";
  if (p.from?.kind !== "control") return `Opened by ${by}. Mini couldn't tell which part of the page did.`;
  const who = p.from.agent ? "the agent" : "you";
  return `Opened by ${by} when ${who} used ${quoted(p.from.name)}`;
}

/** Keep where a pop-up tab came from (replacing an earlier entry for that tab). Nothing for a private tab or without a host. */
export function notePopupIn(list: PopupFroms, e: { tabId: string; opener: string; anchor: Pick<AskAnchor, "kind" | "name"> | null; agent: boolean; private: boolean; url?: string; openerTabId?: string; openerUrl?: string }, now: number): PopupFroms {
  if (e.private || !e.tabId || !e.opener) return list;
  const from = askFromOf(e.anchor && e.anchor.kind === "element" ? e.anchor : null, null, e.agent);
  const origin = e.url ? webOrigin(e.url) : "";
  const next: PopupFrom = {
    tabId: e.tabId, opener: e.opener, at: now, ...(from ? { from } : {}), ...(origin ? { origin } : {}),
    ...(e.openerTabId && e.openerUrl ? { openerTabId: e.openerTabId, openerUrl: e.openerUrl } : {}),
  };
  return [...list.filter((x) => x.tabId !== e.tabId), next].slice(-MAX_POPUP_FROMS);
}

/** The entries whose tab closed (or turned private, which it never does). Same array when none did. */
export function endPopupFroms(list: PopupFroms, tabs: readonly { id: string; private?: boolean }[]): PopupFroms {
  if (list.length === 0) return list;
  const open = new Set(tabs.filter((t) => !t.private).map((t) => t.id));
  const keep = list.filter((x) => open.has(x.tabId));
  return keep.length === list.length ? list : keep;
}

// Round fifty-four, the pop-up's mark in the address (browse.html#ask-where: "Pop-ups from scripts with no element fall back to the
// address"). Round fifty-two put where a pop-up came from in site information only, so nothing in view said a tab was a pop-up once
// the quiet note had gone. Now the new tab's address carries one quiet mark, a pop-out glyph and "from news.example", that opens
// site information. It shows only while the tab is still on the site the pop-up opened (a pop-up that moved on is a page the person
// went to), and goes with the entry (tab closed, switch off). It only shows: it opens site information and nothing else.

/** The origin of an http or https address; "" for anything else. */
function webOrigin(url: string): string {
  try { const u = new URL(url); return u.protocol === "http:" || u.protocol === "https:" ? u.origin : ""; } catch { return ""; }
}

/** Whether the pop-up's mark belongs in the address of a tab now at `url`: only on the site the pop-up opened. */
export function popupMarkShows(p: Pick<PopupFrom, "origin"> | undefined, url: string): boolean {
  if (!p?.origin) return false;
  return webOrigin(url) === p.origin;
}

/** The mark's short words beside the glyph: "from news.example". */
export const popupMarkShort = (p: Pick<PopupFrom, "opener">): string => `from ${p.opener || "another page"}`;

/**
 * The mark's full name, for its tooltip and screen readers: "A pop-up from news.example, opened when you used “Directions”. Opens
 * site information." Not found: "A pop-up from news.example. Mini couldn't tell which part of the page opened it. Opens site
 * information."
 */
export function popupMarkLabel(p: Pick<PopupFrom, "opener" | "from">): string {
  const by = p.opener || "another page";
  if (p.from?.kind !== "control") return `A pop-up from ${by}. Mini couldn't tell which part of the page opened it. Opens site information.`;
  const who = p.from.agent ? "the agent" : "you";
  return `A pop-up from ${by}, opened when ${who} used ${quoted(p.from.name)}. Opens site information.`;
}

// Round fifty-seven, the mark on the control that opened a pop-up (browse.html#ask-where: "left behind as a small mark, on the
// button and in the address"). Round fifty-four put the pop-up's mark in the new tab's address; the opener page still showed nothing
// on the control that did it. Now that control keeps a small quiet chip with the same pop-out glyph, drawn by the page script at the
// box found as the pop-up arrived (askPopupMarks.ts, core/askBeforeMark.ts with `glyphs` and `quiet`), for as long as the pop-up tab
// is open and the opener stays on that page. The opener's site information lists the pop-ups opened from this page, which is where
// the chip's meaning is spelled out (the chip itself ignores the pointer). It only shows: nothing is held, blocked, answered or kept.

/** The pop-out glyph, Mini's own `popout` icon in the mark's 16 px box. */
export const POPUP_GLYPH = "M9.2 2.4h4.4v4.4M13.6 2.4L8 8M11.8 9.6v3a1 1 0 0 1-1 1H3.4a1 1 0 0 1-1-1V5.2a1 1 0 0 1 1-1h3";

/** The id the opener's chip is kept under on the page (askBeforeMark.ts prefixes it with "before:"), one per pop-up tab. */
export const popupOpenerRequest = (popupTabId: string): string => `popup:${popupTabId}`;

/** The most opener chips one tab keeps at once; the oldest goes first. */
export const POPUP_OPENER_MARKS_PER_TAB = 4;

/** The pop-ups opened from this tab while it was on the page it is on now, oldest first. Never for a private tab. */
export function popupsOpenedFrom(list: PopupFroms, tab: { id: string; url: string; private?: boolean }): PopupFrom[] {
  if (tab.private) return [];
  return list.filter((p) => p.openerTabId === tab.id && p.openerUrl === tab.url);
}

/** Whether an opener chip still says something true: its pop-up is still open, and the opener is on the page it was drawn on. */
export function popupOpenerHolds(list: PopupFroms, m: { popupTabId: string; openerTabId: string; openerUrl: string }): boolean {
  return list.some((p) => p.tabId === m.popupTabId && p.openerTabId === m.openerTabId && p.openerUrl === m.openerUrl);
}

const hostOfOrigin = (origin: string | undefined) => { try { return origin ? new URL(origin).host.replace(/^www\./, "") : ""; } catch { return ""; } };

/**
 * The opener's site information line for one pop-up: "maps.example, opened when you used “Directions”" (the agent when it used
 * the control), or "maps.example. Mini couldn't tell which part of the page opened it."
 */
export function popupOpenedLine(p: Pick<PopupFrom, "origin" | "from">): string {
  const what = hostOfOrigin(p.origin) || "A page";
  if (p.from?.kind !== "control") return `${what}. Mini couldn't tell which part of the page opened it.`;
  const who = p.from.agent ? "the agent" : "you";
  return `${what}, opened when ${who} used ${quoted(p.from.name)}`;
}
