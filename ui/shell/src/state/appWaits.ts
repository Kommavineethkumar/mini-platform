// What waits for the person in an app, a folder of apps or a space of them (docs/design/spaces.md "What waits"): one answer for the marks on their
// tiles, the words a screen reader hears and the cards that open on them (frame/sidebar/AppPeek.tsx). It only adds up what apps already say: the
// count on their icon (`badges`), their live entry (`islands`), a run or a page that asks, and rows that are new. What runs or waits right now is the
// list the top bar's Right now has (now.ts), so the two never say different things.
import { computed } from "@preact/signals";
import { runPhase } from "./agentRow";
import { askingOf } from "./askPulse";
import { nowList } from "./now";
import type { NowItem } from "./nowModel";
import { appRuns, chatRuns, entries, rowShow } from "./sidebar";
import { keyOf, type SbEntry } from "./sidebarModel";
import { appById, badges, islands } from "./store";

export interface AppWaits {
  /** It waits for the person's answer. */
  needs: boolean;
  /** The count the app put on its icon. */
  count: number;
  /** Something is new that nobody counted: a row, or something that has just finished. */
  fresh: boolean;
  /** It is at work by itself. That is said, and waits for nobody. */
  working: boolean;
}

/** Rows that ask for the person, then rows with something new, by app. A page that opened behind the one in front is not news. */
const callingRows = computed<ReadonlyMap<string, { asks: SbEntry[]; fresh: SbEntry[] }>>(() => {
  const out = new Map<string, { asks: SbEntry[]; fresh: SbEntry[] }>();
  const of = (id: string) => { let x = out.get(id); if (!x) out.set(id, x = { asks: [], fresh: [] }); return x; };
  const runs = chatRuns.value, showUnread = rowShow.value.unread;
  for (const e of entries.value) {
    // A run is said by the row of its chat.
    if (e.selected || (e.kind === "run" && e.parentId)) continue;
    const run = runs.get(keyOf(e)) ?? e;
    if (e.state?.asks || askingOf(e) || runPhase(run) === "needs") of(e.appId).asks.push(e);
    else if (showUnread && e.state?.unread && e.kind !== "tab") of(e.appId).fresh.push(e);
  }
  return out;
});

/** The rows of an app that call, those that ask first. Not one the person marked private. */
export function rowsCalling(id: string, max: number): { e: SbEntry; asks: boolean }[] {
  const r = callingRows.value.get(id);
  return r ? [...r.asks.map((e) => ({ e, asks: true })), ...r.fresh.map((e) => ({ e, asks: false }))].filter(({ e }) => !e.private && !e.redacted).slice(0, max) : [];
}

/** What an app has running or waiting at this moment, what waits first. Not what comes up later, and not a status it keeps in the top bar. */
const live = computed<ReadonlyMap<string, NowItem[]>>(() => {
  const out = new Map<string, NowItem[]>();
  for (const { group, items } of nowList.value) if (group !== "next" && group !== "apps") for (const x of items) if (!x.own) out.set(x.appId, [...(out.get(x.appId) ?? []), x]);
  return out;
});
export const liveOf = (id: string): readonly NowItem[] => live.value.get(id) ?? [];

export function waitsOf(id: string): AppWaits {
  const kind = islands.value[id]?.kind, run = appRuns.value.get(id), rows = callingRows.value.get(id);
  const needs = kind === "needs" || run === "needs" || !!rows?.asks.length || liveOf(id).some((x) => x.waits);
  return { needs, count: Number(badges.value[id]) || 0, fresh: !!rows?.fresh.length || kind === "done" || kind === "admin" || run === "stopped", working: !needs && (kind === "working" || kind === "listening" || run === "working") };
}

export interface GroupWaits { /** How many of them wait for an answer. */ needs: number; count: number; fresh: boolean; /** The apps something waits in, those that need an answer first. */ apps: string[] }
const NOTHING: GroupWaits = { needs: 0, count: 0, fresh: false, apps: [] };

/** A folder or a space: what its apps come to together. An app that is off or gone says nothing. */
export function waitsIn(ids: readonly string[]): GroupWaits {
  const some = ids.flatMap((id) => { const w = appById.value.get(id)?.enabled ? waitsOf(id) : null; return w && (w.needs || w.count || w.fresh) ? [{ id, w }] : []; });
  if (!some.length) return NOTHING;
  const rank = (w: AppWaits) => (w.needs ? 2 : w.count ? 1 : 0);
  return { needs: some.filter((x) => x.w.needs).length, count: some.reduce((n, x) => n + x.w.count, 0), fresh: some.some((x) => x.w.fresh), apps: some.sort((a, b) => rank(b.w) - rank(a.w)).map((x) => x.id) };
}

/** The same in words, for a name that is read out: "2 need you, 3 new". Empty when nothing waits. */
export function groupWords(w: GroupWaits): string {
  const said = [w.needs === 1 ? "1 needs you" : w.needs ? `${w.needs} need you` : "", w.count ? `${w.count} new` : ""].filter(Boolean).join(", ");
  return said || (w.fresh ? "something new" : "");
}
/** What waits in one app, in words. */
export const appWords = (w: AppWaits): string => [w.needs ? "needs you" : "", w.count ? `${w.count} new` : ""].filter(Boolean).join(", ") || (w.fresh ? "something new" : w.working ? "working" : "");
