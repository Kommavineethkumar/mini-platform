// Shared, pure selectors every theme frame reads, so a frame draws chrome without re-deriving what is open, current or busy.
import { computed, type ReadonlySignal } from "@preact/signals";
import type { ContextsTree } from "@mini/types";
import type { StripModel, TopbarAction } from "@mini/types/topbar";
import type { ShellApp } from "../../api/client";
import type { IslandMap } from "../../state/island";
import type { Mode, ShellLayout, ViewItem } from "../../state/layout";
import { runPhase, withoutCarriedRuns, type RunPhase } from "../../state/agentRow";
import { appRuns, chatRuns, sidebarLayoutEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { appById, apps, badges, contexts, focused, islands, itemTitle, layout, titles } from "../../state/store";

export interface ChromeApp { app: ShellApp; open: boolean; current: boolean; working: boolean; badge: number }
export interface ChromeList { kind: SbEntry["kind"]; title: string; entries: readonly SbEntry[] }

/** One row per installed app: open (has a view), current (the focused view's app), working (island says busy), badge count. */
export function chromeApps(apps: readonly ShellApp[], layout: ShellLayout, focused: ViewItem | null, islands: IslandMap, badges: Readonly<Record<string, number>>): ChromeApp[] {
  const open = new Set(layout.items.map((v) => v.appId));
  // Busy means kind "working", as the sidebar's `data-working` does; "done" fades, "needs"/"listening" are not busy.
  const working = new Set(Object.values(islands).filter((e) => e.kind === "working").map((e) => e.appId));
  return apps.map((app) => ({ app, open: open.has(app.id), current: focused?.appId === app.id, working: working.has(app.id), badge: badges[app.id] ?? 0 }));
}

const TITLES: Record<Exclude<SbEntry["kind"], "item">, string> = { tab: "Tabs", chat: "Chats", session: "Sessions", task: "Tasks", run: "Runs" };
const ORDER: readonly SbEntry["kind"][] = ["tab", "chat", "session", "task", "run", "item"];
/** Tabs and chats are shown from every app; the other kinds only for the focused app. */
const GLOBAL = new Set<SbEntry["kind"]>(["tab", "chat"]);

/** Lists ordered tabs, chats, then the focused app's remaining kinds; empty lists are dropped. `appName` titles the `item` list. */
export function chromeLists(entries: readonly SbEntry[], focusedAppId: string | null, appName = "Items"): ChromeList[] {
  const out: ChromeList[] = [];
  for (const kind of ORDER) {
    const mine = entries.filter((e) => e.kind === kind && (GLOBAL.has(kind) || e.appId === focusedAppId));
    if (mine.length) out.push({ kind, title: kind === "item" ? appName : TITLES[kind], entries: mine });
  }
  return out;
}

/** The focused app's rows: its first non-empty list (its tabs, else its chats, else its own kinds), never another app's. */
export function focusedRows(lists: readonly ChromeList[], appId: string | null): SbEntry[] {
  if (!appId) return [];
  for (const l of lists) {
    const mine = l.entries.filter((e) => e.appId === appId);
    if (mine.length) return mine;
  }
  return [];
}

/** How the run of a row stands: its own, or the one its chat carries (state/agentRow.ts). */
export const rowRun = (e: SbEntry): RunPhase | null => { const run = e.redacted ? undefined : chatRuns.value.get(keyOf(e)); return runPhase(run ?? e); };

/**
 * A row's state for its small mark: working while it loads or an agent runs, else new while it holds something unread. A run that
 * waits on the person or stopped is new, not working: `RowRun` (shared.tsx) draws which of the two it is.
 */
export function rowState(e: SbEntry): "working" | "new" | undefined {
  const run = rowRun(e);
  if (run === "needs" || run === "stopped") return "new";
  if (e.state?.loading || e.state?.agent) return "working";
  return e.state?.unread ? "new" : undefined;
}

/** A view's title: the one its app published for it, else the view's own (which may be empty). */
export function viewTitle(item: ViewItem, live: Readonly<Record<string, { title: string } | undefined>> = titles.value, base: { title: string } = itemTitle(item)): string {
  return live[item.id]?.title || base.title;
}

/**
 * The focused app's "new" action, the one a frame's `+` presses: the first action of the app's top-band strip (shown or behind
 * More) drawn with a plus, as Browser's "New tab" and Agent's "New chat" are. Null when the strip is another app's or has none.
 */
export function newAction(strip: { appId: string; model: Pick<StripModel, "visible" | "more"> } | null, appId: string | null): TopbarAction | null {
  if (!strip || !appId || strip.appId !== appId) return null;
  return plusAction(strip.model);
}

/** The first action of a strip drawn with a plus (shown or behind More), the one an app offers for "new"; null when none is. */
export function plusAction(model: Pick<StripModel, "visible" | "more">): TopbarAction | null {
  return [...model.visible, ...model.more].find((a) => a.icon === "plus") ?? null;
}

/** The layout a frame's split button asks for: one pane splits into two, a split goes back to one; null when only one fits. */
export function splitMode(mode: number, max: number): Mode | null {
  if (mode > 1) return 1;
  return max >= 2 ? 2 : null;
}

export const frameApps: ReadonlySignal<ChromeApp[]> = computed(() => chromeApps(apps.value, layout.value, focused.value, islands.value, badges.value).map((a) => {
  // A run may go on, or wait, with no view of its app open to say so: the rows it published say it (state/sidebar.ts `appRuns`).
  const run = appRuns.value.get(a.app.id);
  const working = run === "needs" ? false : a.working || run === "working";
  return working === a.working ? a : { ...a, working };
}));
export const frameLists: ReadonlySignal<ChromeList[]> = computed(() => {
  const id = focused.value?.appId ?? null;
  return chromeLists(withoutCarriedRuns(sidebarLayoutEntries.value), id, id ? appById.value.get(id)?.manifest.name : undefined);
});
/** Same expression as Sidebar.tsx's `userName`. */
export const frameUserName: ReadonlySignal<string> = computed(() => {
  const t = contexts.value;
  return t?.accounts[0]?.user.name ?? t?.accounts[0]?.user.email ?? "You";
});

/** The active context's name for a profile row's second line: the organisation when one is active, else the local
 *  workspace; null when there is no tree or the active context is not found in it. */
export function contextName(t: ContextsTree | null | undefined): string | null {
  const act = t?.active;
  if (!t || !act) return null;
  const local = t.local.find((w) => w.id === act.workspace);
  if (local) return local.name;
  const org = t.accounts.find((a) => a.id === act.account)?.orgs.find((o) => o.id === act.org);
  return org?.name ?? null;
}
export const frameContextName: ReadonlySignal<string | null> = computed(() => contextName(contexts.value));
