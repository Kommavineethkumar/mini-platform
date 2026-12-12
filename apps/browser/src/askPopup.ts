// Labs, Ask from where it asked, round fifty-two: a pop-up says where it came from (core/askPopup.ts has the rules and words).
// pages.ts hands each pop-up here with the lab on, after the new tab was opened exactly as before; this looks at what was just
// pressed on the opener page (askEarly.ts `identifyEarly`, never drawing anything) and then shows the quiet note with the same
// action it always had. It decides nothing about the pop-up: it only words the note and keeps a label for site information.
import { askWhereOn, followPopup, notePopupFrom } from "./askWhere";
import { identifyEarly, pageOriginOf, type EarlyHow } from "./askEarly";
import { POPUP_LOOK_MS, popupNote, popupStepOf } from "./core/askPopup";
import type { AskAnchor } from "./core/askAnchor";
import type { QuietToast } from "./live";
import { markPopupOpener } from "./askPopupMarks";

export interface PopupEvent {
  /** The page that opened the pop-up. */
  opener: { id: string; url: string; private?: boolean; agent?: boolean };
  /** The new tab's id and the address it opens. */
  tabId: string;
  url: string;
  /** Whether the new tab took the front. */
  front: boolean;
  /** Today's words, shown when the switch went off while the page was asked. */
  plain: string;
  action?: QuietToast["action"];
  at: number;
}

export interface PopupHow extends EarlyHow {
  toast(text: string, action?: QuietToast["action"]): void;
  /** Whether the new tab is still open, so nothing is kept for a tab that already closed. */
  tabOpen?(tabId: string): boolean;
  /**
   * Round sixty-six: where the new tab is now and whether its page has finished loading, so a redirect that happened while Mini
   * looked at the opener is followed too. Absent: the address the page asked for, not yet loaded.
   */
  tabAt?(tabId: string): { url: string; loaded: boolean } | null;
}

const hostOf = (url: string) => { try { return new URL(url).host.replace(/^www\./, ""); } catch { return ""; } };

/** Wait for the look at most `ms`; null when it takes longer (the note then says Mini couldn't tell). */
const within = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, () => { clearTimeout(t); resolve(null); });
  });

/** Look at what opened the pop-up, then show the note and keep where it came from. Never throws. */
export async function notePopup(e: PopupEvent, how: PopupHow, lookMs = POPUP_LOOK_MS): Promise<void> {
  const origin = pageOriginOf(e.opener.url);
  let anchor: AskAnchor | null = null;
  if (askWhereOn.peek() && origin) {
    anchor = await within(identifyEarly({ requestId: `popup:${e.tabId}`, tabId: e.opener.id, at: e.at, origin }, how), lookMs);
  }
  if (how.tabOpen && !how.tabOpen(e.tabId)) return;
  if (!askWhereOn.peek()) { how.toast(e.plain, e.action); return; }
  const opener = hostOf(e.opener.url);
  how.toast(popupNote({ target: hostOf(e.url), opener, anchor, agent: !!e.opener.agent, front: e.front }), e.action);
  const now = how.tabAt?.(e.tabId) ?? null;
  notePopupFrom({
    tabId: e.tabId, opener, anchor, agent: !!e.opener.agent, private: !!e.opener.private, url: now?.url || e.url, openedUrl: e.url,
    landed: !!now?.loaded, openerTabId: e.opener.id, openerUrl: e.opener.url,
  });
  // Round fifty-seven (askPopupMarks.ts): the control that opened it keeps a small quiet mark while the pop-up is open.
  await markPopupOpener(e.opener, e.tabId, anchor, how.run);
}

/**
 * Round sixty-six: pages.ts hands each engine event for a tab here with the lab on; a pop-up tab that is still opening follows its
 * own redirects (core/askPopup.ts `followPopupIn`), so its mark in the address stays. Anything else changes nothing.
 */
export function followPopupEvent(tabId: string, e: { event: string; url?: string; loading?: boolean }): void {
  const step = popupStepOf(e);
  if (step) followPopup(tabId, step);
}
