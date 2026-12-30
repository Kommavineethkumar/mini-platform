// What has news for the person, on the new tab page (ui/StartUpdates.tsx): pages that changed while they were away, pages they put
// away that came back. This is the one door to that place: whatever finds the news hands its whole list over under its own name with
// `putStartUpdates`, and hands over an empty list when nothing is left. Kept in memory only: whoever finds the news keeps it.
// Never news of a private or an agent's tab.
import { computed, signal } from "@preact/signals";
import { backLine } from "./core/snoozeChange";
import { pageTitle } from "./core/url";
import { dispatch, tabs } from "./state";
import { activate } from "./tabActions";
import { mini } from "./mini";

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

/** Pages back from Snooze. When they came back is on the tab itself, so they are news also when no Browser view was open at the time. */
const backRows = computed<StartUpdate[]>(() => tabs.value.tabs.flatMap((t) => {
  // A page that waited for a change says what is new on it.
  const waited = t.snoozeBack, at = waited?.at ?? t.backAt;
  if (at === undefined || t.snoozedUntil || t.lastActive > at || t.private || t.agent) return [];
  const { account, org, workspace, project } = mini.context ?? {};
  const expected = { url: t.url, profile: t.profile, openedAt: t.openedAt, at, ...(waited ? { back: waited } : {}) };
  return [{
    id: t.id, kind: "back" as const, url: t.url, title: pageTitle(t), at,
    ...(waited ? { what: backLine(waited) } : {}),
    open: () => activate(t.id), dismiss: () => {
      const c = mini.context;
      if (c?.account !== account || c?.org !== org || c?.workspace !== workspace || c?.project !== project) return;
      return dispatch({ type: "snoozeSeen", id: t.id, what: waited ? "snoozeBack" : "backAt", expected });
    },
  }];
}));

export type StartNews = StartUpdate & { /** Its name among all of them, new again when the news is. */ key: string };

/** All the news, newest first. */
export const startUpdates = computed<StartNews[]>(() =>
  [...Object.entries(lists.value), ["snooze", backRows.value] as const]
    .flatMap(([from, rows]) => rows.map((row) => ({ ...row, key: `${from}:${row.id}:${row.at}` })))
    .sort((a, b) => b.at - a.at));

/** Tests: start again. */
export function resetStartUpdates(): void { lists.value = {}; }
