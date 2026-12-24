// What has news for the person, on the new tab page (ui/StartUpdates.tsx): pages that changed while they were away, pages they put
// away that came back. This is the one door to that place: whatever finds the news hands its whole list over under its own name with
// `putStartUpdates`, and hands over an empty list when nothing is left. Kept in memory only: whoever finds the news keeps it.
// Never news of a private or an agent's tab.
import { computed, signal } from "@preact/signals";
import { backLine } from "./core/snoozeChange";
import type { Tab } from "./core/types";
import { pageTitle } from "./core/url";
import { dispatch, tabs } from "./state";
import { activate } from "./tabActions";

export interface StartUpdate {
  /** Its own name within the list it comes in. */
  id: string;
  /** "changed": a page is not as it was. "back": a page the person put away has returned. */
  kind: "changed" | "back";
  /** The page, for its site's icon. */
  url: string;
  title: string;
  /** What is new, in a few plain words ("Price is now $89"). Without it the row says only that the page changed or is back. */
  what?: string;
  /** When it happened (ms). */
  at: number;
  open(): unknown;
  /** Takes it off the list without opening it. */
  dismiss(): unknown;
}

const lists = signal<Readonly<Record<string, readonly StartUpdate[]>>>({});

/** The news of one finder, in place of what it handed over before. */
export function putStartUpdates(from: string, rows: readonly StartUpdate[]): void {
  const { [from]: had, ...rest } = lists.peek();
  if (!rows.length && !had) return;
  lists.value = rows.length ? { ...rest, [from]: rows } : rest;
}

/** Pages that came back from Snooze while this view was open, with when they did. */
const returned = signal<Readonly<Record<string, number>>>({});

/** Snoozed tabs are back (state.ts `wakeSnoozed`). Each is news until it is looked at, closed or snoozed again. */
export function noteReturned(back: readonly Pick<Tab, "id" | "private" | "agent">[], now = Date.now()): void {
  const news = back.filter((t) => !t.private && !t.agent);
  if (news.length) returned.value = { ...returned.peek(), ...Object.fromEntries(news.map((t) => [t.id, now])) };
}

const letGo = (id: string) => { const { [id]: _was, ...rest } = returned.peek(); returned.value = rest; };

const backRows = computed<StartUpdate[]>(() => {
  const when = returned.value;
  return tabs.value.tabs.flatMap((t) => {
    // A page that waited for a change says so on its tab, so it is news here however it came back, and with what is new on it.
    const changed = t.snoozeBack && t.snoozeBack.why !== "date" ? t.snoozeBack : undefined;
    const at = when[t.id] ?? changed?.at;
    if (at === undefined || t.snoozedUntil || t.lastActive > at || t.private || t.agent) return [];
    return [{
      id: t.id, kind: "back" as const, url: t.url, title: pageTitle(t), at,
      ...(changed ? { what: backLine(changed) } : {}),
      open: () => activate(t.id), dismiss: () => { letGo(t.id); if (t.snoozeBack) void dispatch({ type: "snoozeSeen", id: t.id, what: "snoozeBack" }); },
    }];
  });
});

export type StartNews = StartUpdate & { /** Its name among all of them, new again when the news is. */ key: string };

/** All the news, newest first. */
export const startUpdates = computed<StartNews[]>(() =>
  [...Object.entries(lists.value), ["snooze", backRows.value] as const]
    .flatMap(([from, rows]) => rows.map((row) => ({ ...row, key: `${from}:${row.id}:${row.at}` })))
    .sort((a, b) => b.at - a.at));

/** Tests: start again. */
export function resetStartUpdates(): void { lists.value = {}; returned.value = {}; }
