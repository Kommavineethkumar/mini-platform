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
import { findTab } from "./core/tabs";

export type TabLife = "live" | "frozen" | "discarded" | "restorable";
export type PressureLevel = "normal" | "warning" | "critical";
export type DiscardReason = "idle" | "budget" | "warning" | "critical";

export const DEFAULT_MAX_LIVE_TABS = 8;
/**
 * Clamp the live-page budget to what the machine's physical RAM can safely hold without OOM-crashing:
 * <= 1.5 GB (1 GB consumer devices) -> at most 2 live pages; <= 3 GB -> at most 4; > 3 GB -> user setting.
 * Explicit smaller user settings (or 0 = off) are respected; unknown RAM leaves `configured` untouched.
 */
export function effectiveMaxLiveTabs(configured: number, totalMemoryBytes?: number): number {
  if (!(configured > 0) || !totalMemoryBytes || !(totalMemoryBytes > 0)) return configured;
  const mib = 1024 * 1024;
  if (totalMemoryBytes <= 1536 * mib) return Math.min(configured, 2);
  if (totalMemoryBytes <= 3072 * mib) return Math.min(configured, 4);
  return configured;
}
/** Idle sleep and the budget are checked this often while the document is visible (and once when it comes back). */
export const LIFECYCLE_CHECK_MS = 60_000;
/** A burst of page creations (restoring a window, opening links) settles before the budget is checked. */
export const BUDGET_SETTLE_MS = 1500;
/** The form check gets this long per tab; a page that does not answer in time keeps its page this round. */
export const FORM_CHECK_MS = 800;

/** True when the page has form input that differs from what it loaded with (text, choices, or an edited editable). */
export const FORM_DIRTY_SCRIPT = `(() => {
  const skip = new Set(["hidden", "submit", "button", "reset", "image", "file", "checkbox", "radio"]);
  const dirty = root => {
    for (const e of root.querySelectorAll("input, textarea")) {
      if (e.type === "file" && e.files?.length) return true;
      if (e.type === "checkbox" || e.type === "radio") { if (e.checked !== e.defaultChecked) return true; continue; }
      if (!skip.has(e.type) && e.value !== e.defaultValue) return true;
    }
    for (const s of root.querySelectorAll("select")) {
      let initial = -1;
      for (const o of s.options) {
        const marked = o.hasAttribute("selected");
        if (s.multiple) {
          if (o.selected !== marked) return true;
        } else if (marked || (initial < 0 && (s.size || 1) === 1 && !o.matches(":disabled"))) initial = o.index;
      }
      if (!s.multiple && s.selectedIndex !== initial) return true;
    }
    // Editable regions expose no saved baseline; text or an inline image may be an unsent draft, even after blur.
    const hasDraft = e => e?.isContentEditable && ((e.textContent || "").trim() || e.querySelector("img"));
    if (hasDraft(root.activeElement)) return true;
    return Array.from(root.querySelectorAll("[contenteditable]")).some(hasDraft);
  };
  const roots = [document];
  while (roots.length) {
    const root = roots.pop();
    if (dirty(root)) return true;
    // The ordinary selectors above cannot see inputs in Web Components.
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let el = walker.nextNode(); el; el = walker.nextNode()) {
      if (el.shadowRoot) roots.push(el.shadowRoot);
    }
  }
  return false;
})()`;

export interface LifeView {
  tabs: TabsState;
  /** Does this view hold an open page (native view or iframe) for the tab? */
  hasPage(id: string): boolean;
  /** Optional iterable of only the tab ids that currently hold an open page (2–16 on 1 GB–16 GB RAM), turning 5,000-tab scans into O(live). */
  openIds?: Iterable<string>;
  /** The observed Host webview and load identity; absent for standalone frames. */
  hostVisit?(id: string): string | undefined;
  /** Tabs whose page is playing sound. */
  audible: ReadonlySet<string>;
  /** Tabs that must keep their page for reasons only pages.ts knows (inspected, internal, mid hand-off, being created). */
  protect(tab: Tab): boolean;
}

export function lifeOf(t: Tab, v: LifeView): TabLife {
  if (t.sleeping) return "discarded";
  if (!v.hasPage(t.id)) return "restorable";
  return t.id === v.tabs.activeId ? "live" : "frozen";
}

/** May this tab's page be closed for `reason`? The same rules hold for every reason; pinned tabs are not exempt. */
export function discardable(t: Tab, v: LifeView, _reason: DiscardReason): boolean {
  if (t.id === v.tabs.activeId || t.sleeping || t.snoozedUntil || t.agent || !v.hasPage(t.id)) return false;
  return !v.audible.has(t.id) && !v.protect(t);
}

/** Open pages, least recently used first, that may go for `reason`. O(live) when `v.openIds` is supplied. */
function candidates(v: LifeView, _reason: DiscardReason): Tab[] {
  const src = v.tabs.tabs;
  const activeId = v.tabs.activeId;
  const out: Tab[] = [];
  if (v.openIds) {
    for (const id of v.openIds) {
      if (id === activeId) continue;
      const t = findTab(src, id);
      if (!t || t.sleeping || t.snoozedUntil || t.agent || !v.hasPage(id)) continue;
      if (!v.audible.has(id) && !v.protect(t)) out.push(t);
    }
  } else {
    for (let i = 0; i < src.length; i++) {
      const t = src[i]!;
      if (t.id === activeId || t.sleeping || t.snoozedUntil || t.agent || !v.hasPage(t.id)) continue;
      if (!v.audible.has(t.id) && !v.protect(t)) out.push(t);
    }
  }
  if (out.length > 1) out.sort((a, b) => a.lastActive - b.lastActive);
  return out;
}

function excess(v: LifeView, max: number, limit = Infinity): number {
  const src = v.tabs.tabs;
  if (!(max > 0) || src.length <= max) return 0;
  let open = 0;
  const stop = max + limit;
  if (v.openIds) {
    for (const id of v.openIds) {
      const t = findTab(src, id);
      if (t && !t.sleeping && v.hasPage(id) && ++open >= stop) return limit;
    }
    return Math.max(0, open - max);
  }
  for (let i = 0; i < src.length; i++) {
    const t = src[i]!;
    if (!t.sleeping && v.hasPage(t.id) && ++open >= stop) return limit;
  }
  return Math.max(0, open - max);
}

/** Oldest first. Keep alternates for a live pass in case the first pages have unsaved input. O(live) when `v.openIds` is supplied. */
export function overBudget(v: LifeView, max: number, alternates = false): string[] {
  const src = v.tabs.tabs;
  if (!(max > 0) || src.length <= max) return [];
  const activeId = v.tabs.activeId;
  let open = 0;
  const list: Tab[] = [];
  if (v.openIds) {
    for (const id of v.openIds) {
      const t = findTab(src, id);
      if (!t || t.sleeping || !v.hasPage(id)) continue;
      open++;
      if (id === activeId || t.snoozedUntil || t.agent) continue;
      if (!v.audible.has(id) && !v.protect(t)) list.push(t);
    }
  } else {
    for (let i = 0; i < src.length; i++) {
      const t = src[i]!;
      if (t.sleeping || !v.hasPage(t.id)) continue;
      open++;
      if (t.id === activeId || t.snoozedUntil || t.agent) continue;
      if (!v.audible.has(t.id) && !v.protect(t)) list.push(t);
    }
  }
  const count = open - max;
  if (count <= 0 || list.length === 0) return [];
  if (!alternates && count === 1) {
    let oldest = list[0]!;
    for (let i = 1; i < list.length; i++) {
      if (list[i]!.lastActive < oldest.lastActive) oldest = list[i]!;
    }
    return [oldest.id];
  }
  if (list.length > 1) list.sort((a, b) => a.lastActive - b.lastActive);
  const n = alternates ? list.length : Math.min(count, list.length);
  const out = new Array<string>(n);
  for (let i = 0; i < n; i++) out[i] = list[i]!.id;
  return out;
}

/** The pages to close for a memory-pressure level: half the eligible ones (rounded up) on "warning", all on "critical". */
export function forPressure(v: LifeView, level: PressureLevel): string[] {
  if (level === "normal") return [];
  const list = candidates(v, level);
  const n = level === "warning" ? Math.ceil(list.length / 2) : list.length;
  const out = new Array<string>(n);
  for (let i = 0; i < n; i++) out[i] = list[i]!.id;
  return out;
}

/** Idle tabs that also pass the discard rules: O(live) when `v.openIds` is supplied, else single-pass O(N). */
export function idleToDiscard(v: LifeView, now: number, minutes: number): string[] {
  const src = v.tabs.tabs;
  if (minutes <= 0 || src.length <= 1) return [];
  const limit = minutes * 60_000;
  const activeId = v.tabs.activeId;
  const out: string[] = [];
  if (v.openIds) {
    for (const id of v.openIds) {
      if (id === activeId) continue;
      const t = findTab(src, id);
      if (!t || t.sleeping || t.snoozedUntil || t.agent) continue;
      if (now - t.lastActive < limit || !v.hasPage(id)) continue;
      if (!v.audible.has(id) && !v.protect(t)) out.push(id);
    }
    return out;
  }
  for (let i = 0; i < src.length; i++) {
    const t = src[i]!;
    if (t.id === activeId || t.sleeping || t.snoozedUntil || t.agent) continue;
    if (now - t.lastActive < limit || !v.hasPage(t.id)) continue;
    if (!v.audible.has(t.id) && !v.protect(t)) out.push(t.id);
  }
  return out;
}

export function pressureLevelOf(e: unknown): PressureLevel | undefined {
  const o = e as { level?: unknown; payload?: { level?: unknown } } | null | undefined;
  const l = o?.payload?.level ?? o?.level;
  return l === "normal" || l === "warning" || l === "critical" ? l : undefined;
}

export interface TabManagerDeps {
  view(): LifeView;
  settings(): { sleepAfterMinutes: number; maxLiveTabs: number };
  /** Optional physical memory in bytes for automatic 1 GB / low-RAM live-tab clamping. */
  totalMemoryBytes?(): number | undefined;
  /** This pane's share of the configured cap on hosts with a local page registry. */
  paneBudget?(max: number): Promise<number>;
  /** Recheck after capturing scroll, immediately before marking the tab asleep. */
  discard(id: string, stillAllowed: () => boolean): Promise<void>;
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

  const pick = (reason: DiscardReason, max: number): string[] => {
    const v = d.view();
    if (reason === "idle") return idleToDiscard(v, now(), d.settings().sleepAfterMinutes);
    if (reason === "budget") return overBudget(v, max, true);
    return forPressure(v, reason);
  };

  /** Slow devices can time out under pressure. Only discard a checked page on an explicit clean result. */
  const keepForForm = async (id: string): Promise<boolean> => {
    if (!d.formDirty) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), FORM_CHECK_MS); });
    try {
      const dirty = await Promise.race([d.formDirty(id).catch(() => undefined), timeout]);
      return dirty !== false;
    } finally { clearTimeout(timer); }
  };

  const decide = async (reason: DiscardReason): Promise<string[]> => {
    if (stopped) return [];
    const configured = effectiveMaxLiveTabs(d.settings().maxLiveTabs, d.totalMemoryBytes?.());
    const max = reason === "budget" && configured > 0 && d.paneBudget
      ? await d.paneBudget(configured).catch(() => configured) : configured;
    const aboveLimit = (v: LifeView) => effectiveMaxLiveTabs(d.settings().maxLiveTabs, d.totalMemoryBytes?.()) === configured && excess(v, max, 1) > 0;
    if (stopped || (reason === "budget" ? !aboveLimit(d.view()) : !pick(reason, max).length)) return [];
    if (d.refreshAudio) await d.refreshAudio().catch(() => {});
    const done: string[] = [];
    const active = d.view().tabs.activeId;
    // A tab switch invalidates the budget pass's recency order.
    const needed = (v: LifeView) => !stopped && (reason !== "budget" || (v.tabs.activeId === active && aboveLimit(v)));
    for (const id of pick(reason, max)) {
      const view = d.view();
      if (!needed(view)) break;
      const before = findTab(view.tabs.tabs, id);
      if (!before || !discardable(before, view, reason)) continue;
      const hostVisit = view.hostVisit?.(id);
      if (await keepForForm(id)) continue;
      const stillAllowed = () => {
        const v = d.view(), t = findTab(v.tabs.tabs, id);
        return needed(v) && !!t && t.url === before.url && t.lastActive === before.lastActive &&
          v.hostVisit?.(id) === hostVisit && discardable(t, v, reason);
      };
      if (!stillAllowed()) continue;
      try { await d.discard(id, stillAllowed); } catch { continue; }
      if (!d.view().hasPage(id)) done.push(id);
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
