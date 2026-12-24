// A page put away from its address alone (`browser.page.snooze.v1`): Mini's launcher snoozes a pasted link without opening it.
// It is an ordinary snoozed tab that was never loaded, so everything that lists, wakes and closes those works for it. Pure.
import { tabsReducer } from "./tabs";
import type { TabsState } from "./types";

export interface Snoozed { tabId: string; /** The time it had before, for a page that was waiting already. */ was: number | null }

/**
 * `url` waits until `until`. One of the person's pages at that address that is snoozed already takes the new time, so the same
 * page never comes back twice. Private tabs, the agent's tabs and tabs of another profile are left alone. `profile`: the one new
 * tabs open in, so the page comes back signed in as it would be opened now.
 */
export function snoozeLink(s: TabsState, a: { id: string; url: string; until: number; now: number; profile?: string }): { state: TabsState; result: Snoozed } {
  const there = s.tabs.find((t) => !t.private && !t.agent && t.profile === a.profile && !!t.snoozedUntil && t.snoozedUntil > a.now && t.url === a.url && !t.snoozeChange); // one that waits for a change goes on waiting
  const opened = there ? s : tabsReducer(s, { type: "open", id: a.id, url: a.url, activate: false, group: null, now: a.now, ...(a.profile ? { profile: a.profile } : {}) });
  const tabId = there?.id ?? a.id;
  return { state: tabsReducer(opened, { type: "snooze", id: tabId, until: a.until, now: a.now }), result: { tabId, was: there?.snoozedUntil ?? null } };
}

/** Back to how it was, only while the page still waits for the time it was given: one that came back or was moved since stays. */
export function unsnoozeLink(s: TabsState, a: { tabId: string; until: number; was: number | null; now: number }): { state: TabsState; result: boolean } {
  const t = s.tabs.find((x) => x.id === a.tabId);
  if (!t || t.private || t.agent || t.snoozedUntil !== a.until) return { state: s, result: false };
  return { state: a.was === null ? tabsReducer(s, { type: "close", id: t.id }) : tabsReducer(s, { type: "snooze", id: t.id, until: a.was, now: a.now }), result: true };
}
