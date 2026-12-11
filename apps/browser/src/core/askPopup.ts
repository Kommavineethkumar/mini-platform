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

/** Where one pop-up tab came from: the opener page's host and what was used there, if it was found. */
export interface PopupFrom { tabId: string; opener: string; from?: AskFrom; at: number }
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
  if (!p.from || p.from.kind !== "control") return `Opened by ${by}. Mini couldn't tell which part of the page did.`;
  const who = p.from.agent ? "the agent" : "you";
  return `Opened by ${by} when ${who} used ${quoted(p.from.name)}`;
}

/** Keep where a pop-up tab came from (replacing an earlier entry for that tab). Nothing for a private tab or without a host. */
export function notePopupIn(list: PopupFroms, e: { tabId: string; opener: string; anchor: Pick<AskAnchor, "kind" | "name"> | null; agent: boolean; private: boolean }, now: number): PopupFroms {
  if (e.private || !e.tabId || !e.opener) return list;
  const from = askFromOf(e.anchor && e.anchor.kind === "element" ? e.anchor : null, null, e.agent);
  const next: PopupFrom = { tabId: e.tabId, opener: e.opener, at: now, ...(from ? { from } : {}) };
  return [...list.filter((x) => x.tabId !== e.tabId), next].slice(-MAX_POPUP_FROMS);
}

/** The entries whose tab closed (or turned private, which it never does). Same array when none did. */
export function endPopupFroms(list: PopupFroms, tabs: readonly { id: string; private?: boolean }[]): PopupFroms {
  if (list.length === 0) return list;
  const open = new Set(tabs.filter((t) => !t.private).map((t) => t.id));
  const keep = list.filter((x) => open.has(x.tabId));
  return keep.length === list.length ? list : keep;
}
