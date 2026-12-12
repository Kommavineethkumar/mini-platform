// Tab lifecycle: which background pages stay open, and which give their memory back.
//
// A tab is in one of four states, from this view's point of view:
//   live        the active tab: its page is open and shown;
//   frozen      a background tab whose page is open but hidden (pages.ts `sync` hides it);
//   discarded   the tab sleeps (`Tab.sleeping`): its page was closed, the record (title, address, favicon, thumbnail) stays,
//               and activating it wakes it and loads the address again;
//   restorable  a tab with no page that has never been opened in this view (a restored session, a tab opened in the
//               background): its page is made on first activation (pages.ts `startPageEffects`). Nothing to discard.
//
// Discarding goes through the existing sleep path (`sleepTab` → "sleep" → `closePage`), so there is one way a tab gives
// its page back. Three things ask for it:
//   idle        a background tab not used for `sleepAfterMinutes` (the setting that was already there);
//   budget      more open pages than `maxLiveTabs`: the least recently used eligible ones go until the count fits;
//   pressure    the host's `memoryPressure` event: "warning" discards half the eligible pages (oldest first), "critical" all.
//
// Never discarded: the active tab, agent tabs (a running task may need the page at any moment; tabsToSleep already
// skipped them), tabs playing sound, inspected tabs, internal pages, tabs whose page is mid hand-off or being created
// (`protect`), and tabs whose page has typed-in form input (checked once, only for a tab about to go, never polled).
// Pinned tabs are not protected: pinning keeps the tab in the strip and makes it easy to reopen, not its page in memory.
// Any reason (idle, budget, warning, critical) may discard a pinned tab; it keeps its pinned slot, title and favicon,
// and activating it loads the address again like any other discarded tab.
import type { Tab, TabsState } from "./core/types";
import { tabsToSleep } from "./core/tabs";

export type TabLife = "live" | "frozen" | "discarded" | "restorable";
export type PressureLevel = "normal" | "warning" | "critical";
export type DiscardReason = "idle" | "budget" | "warning" | "critical";

export const DEFAULT_MAX_LIVE_TABS = 8;
/** Idle sleep and the budget are checked this often while the document is visible (and once when it comes back). */
export const LIFECYCLE_CHECK_MS = 60_000;
/** A burst of page creations (restoring a window, opening links) settles before the budget is checked. */
export const BUDGET_SETTLE_MS = 1500;
/** The form check gets this long per tab; a page that does not answer in time keeps its page this round. */
export const FORM_CHECK_MS = 800;

/** True when the page has form input that differs from what it loaded with (text, choices, or an edited editable). */
export const FORM_DIRTY_SCRIPT = `(() => {
  const skip = new Set(["hidden", "submit", "button", "reset", "image", "file", "checkbox", "radio"]);
  for (const e of document.querySelectorAll("input, textarea")) {
    if (e.type === "checkbox" || e.type === "radio") { if (e.checked !== e.defaultChecked) return true; continue; }
    if (!skip.has(e.type) && e.value !== e.defaultValue) return true;
  }
  for (const s of document.querySelectorAll("select")) for (const o of s.options) if (o.selected !== o.defaultSelected) return true;
  const a = document.activeElement;
  return !!(a && a.isContentEditable && (a.textContent || "").trim());
})()`;

export interface LifeView {
  tabs: TabsState;
  /** Does this view hold an open page (native view or iframe) for the tab? */
  hasPage(id: string): boolean;
  /** Tabs whose page is playing sound. */
  audible: ReadonlySet<string>;
  /** Tabs that must keep their page for reasons only pages.ts knows (inspected, internal, mid hand-off, being created). */
  protect(id: string): boolean;
}

export function lifeOf(t: Tab, v: LifeView): TabLife {
  if (t.sleeping) return "discarded";
  if (!v.hasPage(t.id)) return "restorable";
  return t.id === v.tabs.activeId ? "live" : "frozen";
}

/** May this tab's page be closed for `reason`? The same rules hold for every reason; pinned tabs are not exempt. */
export function discardable(t: Tab, v: LifeView, _reason: DiscardReason): boolean {
  if (t.id === v.tabs.activeId || t.sleeping || t.snoozedUntil || t.agent || !v.hasPage(t.id)) return false;
  return !v.audible.has(t.id) && !v.protect(t.id);
}

/** Open pages, least recently used first, that may go for `reason`. */
function candidates(v: LifeView, reason: DiscardReason): Tab[] {
  return v.tabs.tabs.filter((t) => discardable(t, v, reason)).sort((a, b) => a.lastActive - b.lastActive);
}

/** The least recently used pages to close so no more than `max` stay open (0 = no limit). */
export function overBudget(v: LifeView, max: number): string[] {
  if (!(max > 0)) return [];
  const open = v.tabs.tabs.filter((t) => !t.sleeping && v.hasPage(t.id)).length;
  return candidates(v, "budget").slice(0, Math.max(0, open - max)).map((t) => t.id);
}

/** The pages to close for a memory-pressure level: half the eligible ones (rounded up) on "warning", all on "critical". */
export function forPressure(v: LifeView, level: PressureLevel): string[] {
  if (level === "normal") return [];
  const list = candidates(v, level);
  return (level === "warning" ? list.slice(0, Math.ceil(list.length / 2)) : list).map((t) => t.id);
}

/** Idle tabs (tabsToSleep) that also pass the discard rules: nothing playing, nothing protected. */
export function idleToDiscard(v: LifeView, now: number, minutes: number): string[] {
  if (v.tabs.tabs.length <= 1) return [];
  const byId = new Map(v.tabs.tabs.map((t) => [t.id, t]));
  return tabsToSleep(v.tabs, now, minutes).filter((id) => { const t = byId.get(id); return !!t && discardable(t, v, "idle"); });
}

export function pressureLevelOf(e: unknown): PressureLevel | undefined {
  const o = e as { level?: unknown; payload?: { level?: unknown } } | null | undefined;
  const l = o?.payload?.level ?? o?.level;
  return l === "normal" || l === "warning" || l === "critical" ? l : undefined;
}

export interface TabManagerDeps {
  view(): LifeView;
  settings(): { sleepAfterMinutes: number; maxLiveTabs: number };
  /** Close the tab's page and keep its record (pages.ts `sleepTab`). */
  discard(id: string): Promise<void>;
  /** Does the page have typed-in input? `undefined` = could not tell. */
  formDirty?(id: string): Promise<boolean | undefined>;
  /** Refresh the audio state before a decision (engines without audio events are only polled while the view is shown). */
  refreshAudio?(): Promise<void>;
  /** Subscribe to the host's memory-pressure level; returns the unsubscribe. */
  onPressure?(cb: (level: PressureLevel) => void): () => void;
  now?(): number;
}

export interface TabManager {
  /** Check the budget soon (a page was created); calls within BUDGET_SETTLE_MS collapse into one check. */
  pageOpened(): void;
  /** Run one decision now. Resolves to the tabs that were discarded. */
  run(reason: DiscardReason): Promise<string[]>;
  stop(): void;
}

const docHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

export function createTabManager(d: TabManagerDeps): TabManager {
  const now = d.now ?? Date.now;
  let stopped = false;
  let chain: Promise<unknown> = Promise.resolve();
  let budgetTimer: ReturnType<typeof setTimeout> | undefined;

  const pick = (reason: DiscardReason): string[] => {
    const v = d.view(), s = d.settings();
    if (reason === "idle") return idleToDiscard(v, now(), s.sleepAfterMinutes);
    if (reason === "budget") return overBudget(v, s.maxLiveTabs);
    return forPressure(v, reason);
  };

  /** A tab with typed-in input keeps its page; on "critical" only a page that says so keeps it, an unanswered check does not. */
  const keepForForm = async (id: string, reason: DiscardReason): Promise<boolean> => {
    if (!d.formDirty) return false;
    const timeout = new Promise<undefined>((r) => setTimeout(() => r(undefined), FORM_CHECK_MS));
    const dirty = await Promise.race([d.formDirty(id).catch(() => undefined), timeout]);
    return dirty === true || (dirty === undefined && reason !== "critical");
  };

  const decide = async (reason: DiscardReason): Promise<string[]> => {
    if (stopped || !pick(reason).length) return [];
    if (d.refreshAudio) await d.refreshAudio().catch(() => {});
    const done: string[] = [];
    for (const id of pick(reason)) {
      if (stopped) break;
      if (await keepForForm(id, reason)) continue;
      // The tab may have been activated, closed or started playing while the check ran.
      const v = d.view(), t = v.tabs.tabs.find((x) => x.id === id);
      if (!t || !discardable(t, v, reason)) continue;
      await d.discard(id).catch(() => {});
      done.push(id);
      // The budget stops as soon as the count fits (a tab the form check kept is replaced by the next oldest only once).
      if (reason === "budget" && !overBudget(d.view(), d.settings().maxLiveTabs).length) break;
    }
    return done;
  };

  const run = (reason: DiscardReason): Promise<string[]> => {
    const p = chain.then(() => decide(reason));
    chain = p.catch(() => {});
    return p;
  };

  const tick = () => { if (!docHidden()) void run("idle").then(() => run("budget")); };
  const interval = setInterval(tick, LIFECYCLE_CHECK_MS);
  // While the document is hidden the check sleeps; it runs once on return so nothing waits a full period.
  const onVis = () => { if (!docHidden()) tick(); };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
  const offPressure = d.onPressure?.((level) => { if (level !== "normal") void run(level); });

  return {
    pageOpened() {
      if (stopped || budgetTimer !== undefined) return;
      budgetTimer = setTimeout(() => { budgetTimer = undefined; void run("budget"); }, BUDGET_SETTLE_MS);
    },
    run,
    stop() {
      stopped = true;
      clearInterval(interval);
      if (budgetTimer !== undefined) clearTimeout(budgetTimer);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
      offPressure?.();
    },
  };
}
