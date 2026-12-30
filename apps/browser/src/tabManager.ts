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
//   pressure    the host's `memoryPressure` event: "warning" discards half the idle eligible pages (oldest first), "critical" all.
//
// Never discarded: the active tab, agent tabs (a running task may need the page at any moment), tabs playing sound, inspected
// tabs, internal pages, tabs whose page is mid hand-off or being created
// (`protect`), and tabs whose page has typed-in form input (checked once, only for a tab about to go, never polled).
// The ten most recently used background pages are also kept for idle sleep, the budget (at most `maxLiveTabs - 1` of them)
// and warning pressure; critical pressure overrides.
// A private tab's cookies live only in its open page (each has a store of its own), so sleep would sign the person out and empty a
// cart. Only critical memory pressure takes it.
// Pinned tabs are not protected: pinning keeps the tab in the strip and makes it easy to reopen, not its page in memory.
// Any reason (idle, budget, warning, critical) may discard a pinned tab; it keeps its pinned slot, title and favicon,
// and activating it loads the address again like any other discarded tab.
import type { Tab, TabsState } from "./core/types";
import { findTab } from "./core/tabs";

export type TabLife = "live" | "frozen" | "discarded" | "restorable";
export type PressureLevel = "normal" | "warning" | "critical";
export type DiscardReason = "idle" | "budget" | "warning" | "critical";

export const DEFAULT_MAX_LIVE_TABS = 8;
export interface ResourceSignals {
  totalMemoryBytes?: number;
  availableMemoryBytes?: number;
  memoryUsedPct?: number;
  cpuUsedPct?: number;
  effectiveMaxLiveTabs?: number;
}

/**
 * Dynamic live-page budget driven by live RAM and CPU utilization (not a rigid fixed cap):
 * - Critical RAM (>= 88% used or < 160 MiB available) or CPU (>= 88%) clamps immediately to 1 live tab.
 * - Elevated RAM (>= 76% used or < 320 MiB available) or CPU (>= 70%) tightens live tabs proportionally.
 * - Healthy RAM + CPU headroom expands above low-RAM baseline (up to `configured`, respecting host governor's
 *   `effectiveMaxLiveTabs` when reported) so a calm 1 GB machine can keep more tabs warm while a busy 16 GB machine
 *   sheds background tabs automatically.
 * - When live telemetry is absent (2-arg callers), falls back safely to physical-RAM guardrails.
 */
export function effectiveMaxLiveTabs(configured: number, totalMemoryBytes?: number, resources?: ResourceSignals): number {
  if (!(configured > 0)) return configured;
  const mib = 1024 * 1024;
  const total = totalMemoryBytes && totalMemoryBytes > 0 ? totalMemoryBytes : resources?.totalMemoryBytes;
  const baseCap = !total || !(total > 0)
    ? configured
    : total <= 1536 * mib
      ? Math.min(configured, 2)
      : total <= 3072 * mib
        ? Math.min(configured, 4)
        : configured;

  if (!resources) return baseCap;
  const avail = typeof resources.availableMemoryBytes === "number" && Number.isFinite(resources.availableMemoryBytes) && resources.availableMemoryBytes >= 0
    ? resources.availableMemoryBytes : undefined;
  const memPct = typeof resources.memoryUsedPct === "number" && Number.isFinite(resources.memoryUsedPct) && resources.memoryUsedPct >= 0
    ? resources.memoryUsedPct : undefined;
  const cpuPct = typeof resources.cpuUsedPct === "number" && Number.isFinite(resources.cpuUsedPct) && resources.cpuUsedPct >= 0
    ? resources.cpuUsedPct : undefined;
  const hostCap = typeof resources.effectiveMaxLiveTabs === "number" && Number.isFinite(resources.effectiveMaxLiveTabs) && resources.effectiveMaxLiveTabs > 0
    ? Math.floor(resources.effectiveMaxLiveTabs) : undefined;

  if (avail === undefined && memPct === undefined && cpuPct === undefined && hostCap === undefined) {
    return baseCap;
  }

  // Critical RAM or CPU saturation -> keep only the active tab live (even on high-RAM machines).
  if ((memPct !== undefined && memPct >= 88) || (avail !== undefined && avail < 160 * mib) || (cpuPct !== undefined && cpuPct >= 88)) {
    return 1;
  }

  // Warning / elevated RAM or CPU pressure -> tighten live cap proportionally.
  if ((memPct !== undefined && memPct >= 76) || (avail !== undefined && avail < 320 * mib) || (cpuPct !== undefined && cpuPct >= 70)) {
    const tight = total && total <= 1536 * mib
      ? 1
      : total && total <= 3072 * mib
        ? Math.min(configured, 2)
        : Math.min(configured, Math.max(2, Math.floor(configured / 2)));
    return hostCap !== undefined ? Math.max(1, Math.min(tight, hostCap)) : tight;
  }

  // Healthy RAM and CPU: honor host governor's dynamic cap or expand based on real available memory.
  if (hostCap !== undefined) {
    return Math.max(1, Math.min(configured, hostCap));
  }
  if (avail !== undefined && (cpuPct === undefined || cpuPct < 55) && (memPct === undefined || memPct < 65)) {
    // ~140 MiB per additional live Chromium renderer beyond a 200 MiB OS reserve.
    const ramDynamic = Math.max(1, Math.floor(Math.max(0, avail - 200 * mib) / (140 * mib)) + 1);
    return Math.min(configured, Math.max(baseCap, ramDynamic));
  }
  return baseCap;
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

/** Closing this page now would lose more than the page: the agent's work, or all a private tab holds. */
const mustStay = (t: Tab, reason: DiscardReason): boolean => t.agent || (t.private && reason !== "critical");

/** May this tab's page be closed for `reason`? The same rules hold for every reason; pinned tabs are not exempt. */
export function discardable(t: Tab, v: LifeView, reason: DiscardReason, recent = 0): boolean {
  if (t.id === v.tabs.activeId || t.sleeping || t.snoozedUntil || mustStay(t, reason) || !v.hasPage(t.id)) return false;
  if (recent > 0 && recentPages(v, recent).has(t.id)) return false;
  return !v.audible.has(t.id) && !v.protect(t);
}

/** The ten most recently used background pages stay awake for idle sleep, budget and warning pressure. */
export const RECENT_TABS_KEPT = 10;

/**
 * How many of the most recent background pages `reason` must leave alone. Critical memory pressure overrides the guard.
 * The budget keeps at most `max - 1` (the active tab takes the last slot), so recency alone can always meet the budget.
 */
export function recentToKeep(reason: DiscardReason, max: number): number {
  if (reason === "critical") return 0;
  if (reason === "budget") return max > 0 ? Math.min(RECENT_TABS_KEPT, max - 1) : RECENT_TABS_KEPT;
  return RECENT_TABS_KEPT;
}

/** Ids of the `n` most recently used background pages: not active, not sleeping, page open. Ties keep list order. */
export function recentPages(v: LifeView, n: number): ReadonlySet<string> {
  if (!(n > 0)) return new Set();
  const src = v.tabs.tabs;
  const activeId = v.tabs.activeId;
  const top: Tab[] = [];
  const offer = (t: Tab) => {
    if (t.id === activeId || t.sleeping || !v.hasPage(t.id)) return;
    let at = top.length;
    while (at > 0 && (top[at - 1]?.lastActive ?? Infinity) < t.lastActive) at--;
    if (at >= n) return;
    top.splice(at, 0, t);
    if (top.length > n) top.pop();
  };
  if (v.openIds) {
    for (const id of v.openIds) {
      const t = findTab(src, id);
      if (t) offer(t);
    }
  } else {
    for (const t of src) offer(t);
  }
  return new Set(top.map((t) => t.id));
}

/** Open pages, least recently used first, that may go for `reason`. O(live) when `v.openIds` is supplied. */
function candidates(v: LifeView, reason: DiscardReason, recent = 0): Tab[] {
  const kept = recentPages(v, recent);
  const src = v.tabs.tabs;
  const activeId = v.tabs.activeId;
  const out: Tab[] = [];
  if (v.openIds) {
    for (const id of v.openIds) {
      if (id === activeId) continue;
      const t = findTab(src, id);
      if (!t || t.sleeping || t.snoozedUntil || mustStay(t, reason) || !v.hasPage(id) || kept.has(id)) continue;
      if (!v.audible.has(id) && !v.protect(t)) out.push(t);
    }
  } else {
    for (let i = 0; i < src.length; i++) {
      const t = src[i];
      if (t.id === activeId || t.sleeping || t.snoozedUntil || mustStay(t, reason) || !v.hasPage(t.id) || kept.has(t.id)) continue;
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
    const t = src[i];
    if (!t.sleeping && v.hasPage(t.id) && ++open >= stop) return limit;
  }
  return Math.max(0, open - max);
}

/** Oldest first. Keep alternates for a live pass in case the first pages have unsaved input. O(live) when `v.openIds` is supplied. */
export function overBudget(v: LifeView, max: number, alternates = false, recent = 0): string[] {
  const src = v.tabs.tabs;
  if (!(max > 0) || src.length <= max) return [];
  const kept = recentPages(v, recent);
  const activeId = v.tabs.activeId;
  let open = 0;
  const list: Tab[] = [];
  if (v.openIds) {
    for (const id of v.openIds) {
      const t = findTab(src, id);
      if (!t || t.sleeping || !v.hasPage(id)) continue;
      open++;
      if (id === activeId || t.snoozedUntil || mustStay(t, "budget") || kept.has(id)) continue;
      if (!v.audible.has(id) && !v.protect(t)) list.push(t);
    }
  } else {
    for (let i = 0; i < src.length; i++) {
      const t = src[i];
      if (t.sleeping || !v.hasPage(t.id)) continue;
      open++;
      if (t.id === activeId || t.snoozedUntil || mustStay(t, "budget") || kept.has(t.id)) continue;
      if (!v.audible.has(t.id) && !v.protect(t)) list.push(t);
    }
  }
  const count = open - max;
  if (count <= 0 || list.length === 0) return [];
  if (!alternates && count === 1) {
    let oldest = list[0];
    for (let i = 1; i < list.length; i++) {
      if (list[i].lastActive < oldest.lastActive) oldest = list[i];
    }
    return [oldest.id];
  }
  if (list.length > 1) list.sort((a, b) => a.lastActive - b.lastActive);
  const n = alternates ? list.length : Math.min(count, list.length);
  const out = new Array<string>(n);
  for (let i = 0; i < n; i++) out[i] = list[i].id;
  return out;
}

/** Keep tabs used in the last minute through warning bursts while cycling. */
export function forPressure(v: LifeView, level: PressureLevel, now = Date.now(), recent = 0): string[] {
  if (level === "normal") return [];
  const cutoff = level === "warning" ? now - 60_000 : Infinity;
  const all = candidates(v, level, level === "critical" ? 0 : recent);
  const list = cutoff === Infinity ? all : all.filter((t) => t.lastActive <= cutoff);
  const n = level === "warning" ? Math.ceil(list.length / 2) : list.length;
  const out = new Array<string>(n);
  for (let i = 0; i < n; i++) out[i] = list[i].id;
  return out;
}

/** Idle tabs that also pass the discard rules: O(live) when `v.openIds` is supplied, else single-pass O(N). */
export function idleToDiscard(v: LifeView, now: number, minutes: number, visibleIdle?: (lastActive: number) => number, recent = 0): string[] {
  const src = v.tabs.tabs;
  if (minutes <= 0 || src.length <= 1) return [];
  const kept = recentPages(v, recent);
  const limit = minutes * 60_000;
  const idleFor = (at: number) => (visibleIdle ? visibleIdle(at) : now - at);
  const activeId = v.tabs.activeId;
  const out: string[] = [];
  if (v.openIds) {
    for (const id of v.openIds) {
      if (id === activeId) continue;
      const t = findTab(src, id);
      if (!t || t.sleeping || t.snoozedUntil || mustStay(t, "idle") || kept.has(id)) continue;
      if (idleFor(t.lastActive) < limit || !v.hasPage(id)) continue;
      if (!v.audible.has(id) && !v.protect(t)) out.push(id);
    }
    return out;
  }
  for (let i = 0; i < src.length; i++) {
    const t = src[i];
    if (t.id === activeId || t.sleeping || t.snoozedUntil || mustStay(t, "idle") || kept.has(t.id)) continue;
    if (idleFor(t.lastActive) < limit || !v.hasPage(t.id)) continue;
    if (!v.audible.has(t.id) && !v.protect(t)) out.push(t.id);
  }
  return out;
}

export function pressureLevelOf(e: unknown): PressureLevel | undefined {
  const o = e as { level?: unknown; payload?: { level?: unknown } } | null | undefined;
  const l = o?.payload?.level ?? o?.level;
  return l === "normal" || l === "warning" || l === "critical" ? l : undefined;
}

export function resourceSignalsOf(e: unknown): ResourceSignals | undefined {
  const o = e as { payload?: Record<string, unknown> } & Record<string, unknown> | null | undefined;
  const src = (o?.payload && typeof o.payload === "object" ? o.payload : o) as Record<string, unknown> | null | undefined;
  if (!src || typeof src !== "object") return undefined;
  const out: ResourceSignals = {};
  let found = false;
  if (typeof src.totalMemoryBytes === "number" && Number.isFinite(src.totalMemoryBytes) && src.totalMemoryBytes > 0) { out.totalMemoryBytes = src.totalMemoryBytes; found = true; }
  if (typeof src.availableMemoryBytes === "number" && Number.isFinite(src.availableMemoryBytes) && src.availableMemoryBytes >= 0) { out.availableMemoryBytes = src.availableMemoryBytes; found = true; }
  if (typeof src.memoryUsedPct === "number" && Number.isFinite(src.memoryUsedPct) && src.memoryUsedPct >= 0) { out.memoryUsedPct = src.memoryUsedPct; found = true; }
  if (typeof src.cpuUsedPct === "number" && Number.isFinite(src.cpuUsedPct) && src.cpuUsedPct >= 0) { out.cpuUsedPct = src.cpuUsedPct; found = true; }
  if (typeof src.effectiveMaxLiveTabs === "number" && Number.isFinite(src.effectiveMaxLiveTabs) && src.effectiveMaxLiveTabs > 0) { out.effectiveMaxLiveTabs = src.effectiveMaxLiveTabs; found = true; }
  return found ? out : undefined;
}

export interface TabManagerDeps {
  view(): LifeView;
  settings(): { sleepAfterMinutes: number; maxLiveTabs: number };
  /** Optional physical memory in bytes for automatic 1 GB / low-RAM live-tab clamping. */
  totalMemoryBytes?(): number | undefined;
  /** Live RAM/CPU telemetry from the host governor so eviction adapts dynamically rather than using fixed caps. */
  resources?(): ResourceSignals | undefined;
  /** This pane's share of the configured cap on hosts with a local page registry. */
  paneBudget?(max: number): Promise<number>;
  /** Recheck after capturing scroll, immediately before marking the tab asleep. */
  discard(id: string, stillAllowed: () => boolean): Promise<void>;
  /** Does the page have typed-in input? `undefined` = could not tell. */
  formDirty?(id: string): Promise<boolean | undefined>;
  /** Refresh the audio state before a decision (engines without audio events are only polled while the view is shown). */
  refreshAudio?(): Promise<void>;
  /** True while the window is not on screen for a reason the document cannot tell (a covered or off-stage pane). That time never counts as idle. */
  hidden?(): boolean;
  /** Subscribe to the host's memory-pressure level; returns the unsubscribe. */
  onPressure?(cb: (level: PressureLevel) => void): () => void;
  now?(): number;
}

export interface TabManager {
  /** Check the budget soon (a page was created); calls within BUDGET_SETTLE_MS collapse into one check. */
  pageOpened(): void;
  /** Run one decision now. Resolves to the tabs that were discarded. */
  run(reason: DiscardReason): Promise<string[]>;
  /** The engine has no place for one more page: put the least recently used one of `among` to sleep. False when none may go. */
  makeRoom(among: (id: string) => boolean): Promise<boolean>;
  stop(): void;
}

const docHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

export function createTabManager(d: TabManagerDeps): TabManager {
  const now = d.now ?? Date.now;
  let stopped = false;
  let chain: Promise<unknown> = Promise.resolve();
  let budgetTimer: ReturnType<typeof setTimeout> | undefined;

  // Time the window was hidden (minimized, Stage Manager off-stage, another desktop) is not idle time: a tab only ages while
  // the person could have used it. Sampled on every tick and visibility change; the host's own governor handles memory.
  const hiddenNow = () => docHidden() || d.hidden?.() === true;
  const gaps: [number, number][] = [];
  let hiddenSince: number | undefined = hiddenNow() ? now() : undefined;
  const sampleHidden = () => {
    const h = hiddenNow(), t = now();
    if (h && hiddenSince === undefined) hiddenSince = t;
    else if (!h && hiddenSince !== undefined) { gaps.push([hiddenSince, t]); hiddenSince = undefined; if (gaps.length > 64) gaps.shift(); }
  };
  const idleSince = (at: number): number => {
    const t = now();
    let idle = t - at;
    for (const [a, b] of hiddenSince === undefined ? gaps : [...gaps, [hiddenSince, t] as [number, number]]) {
      const lo = Math.max(a, at), hi = Math.min(b, t);
      if (hi > lo) idle -= hi - lo;
    }
    return idle;
  };

  const pick = (reason: DiscardReason, max: number, recent: number): string[] => {
    const v = d.view();
    if (reason === "idle") return idleToDiscard(v, now(), d.settings().sleepAfterMinutes, idleSince, recent);
    if (reason === "budget") return overBudget(v, max, true, recent);
    return forPressure(v, reason, now(), recent);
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
    const configured = effectiveMaxLiveTabs(d.settings().maxLiveTabs, d.totalMemoryBytes?.(), d.resources?.());
    const max = reason === "budget" && configured > 0 && d.paneBudget
      ? await d.paneBudget(configured).catch(() => configured) : configured;
    const aboveLimit = (v: LifeView) => effectiveMaxLiveTabs(d.settings().maxLiveTabs, d.totalMemoryBytes?.(), d.resources?.()) === configured && excess(v, max, 1) > 0;
    const recent = recentToKeep(reason, max);
    if (stopped || (reason === "budget" ? !aboveLimit(d.view()) : !pick(reason, max, recent).length)) return [];
    if (d.refreshAudio) await d.refreshAudio().catch(() => {});
    const done: string[] = [];
    const active = d.view().tabs.activeId;
    // A tab switch invalidates the budget pass's recency order.
    const needed = (v: LifeView) => !stopped && (reason !== "budget" || (v.tabs.activeId === active && aboveLimit(v)));
    for (const id of pick(reason, max, recent)) {
      if (!needed(d.view())) break;
      if (await letGo(id, reason, recent, needed)) done.push(id);
    }
    return done;
  };

  /** Put one tab to sleep, if everything still allows it once its page has said that nothing is typed in it. */
  const letGo = async (id: string, reason: DiscardReason, recent: number, needed: (v: LifeView) => boolean): Promise<boolean> => {
    const view = d.view();
    const before = findTab(view.tabs.tabs, id);
    if (!before || !discardable(before, view, reason, recent)) return false;
    const hostVisit = view.hostVisit?.(id);
    if (await keepForForm(id)) return false;
    const stillAllowed = () => {
      const v = d.view(), t = findTab(v.tabs.tabs, id);
      if (!t) return false;
      // An explicit idle-sleep preference change applies even while the form or scroll answer is pending.
      if (reason === "idle") {
        const minutes = d.settings().sleepAfterMinutes;
        if (!(minutes > 0 && idleSince(t.lastActive) >= minutes * 60_000)) return false;
      }
      return needed(v) && t.url === before.url && t.lastActive === before.lastActive &&
        v.hostVisit?.(id) === hostVisit && discardable(t, v, reason, recent);
    };
    if (!stillAllowed()) return false;
    try { await d.discard(id, stillAllowed); } catch { return false; }
    return !d.view().hasPage(id);
  };

  const makeRoom = async (among: (id: string) => boolean): Promise<boolean> => {
    if (d.refreshAudio) await d.refreshAudio().catch(() => {});
    for (const t of candidates(d.view(), "budget")) if (!stopped && among(t.id) && await letGo(t.id, "budget", 0, () => !stopped)) return true;
    return false;
  };

  const run = (reason: DiscardReason): Promise<string[]> => {
    const p = chain.then(() => decide(reason));
    chain = p.catch(() => {});
    return p;
  };

  const tick = () => { sampleHidden(); if (!hiddenNow()) void run("idle").then(() => run("budget")); };
  const interval = setInterval(tick, LIFECYCLE_CHECK_MS);
  // While the document is hidden the check sleeps; it runs once on return so nothing waits a full period.
  const onVis = () => { sampleHidden(); if (!hiddenNow()) tick(); };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
  const offPressure = d.onPressure?.((level) => { if (level !== "normal") void run(level); });

  return {
    pageOpened() {
      if (stopped || budgetTimer !== undefined) return;
      budgetTimer = setTimeout(() => { budgetTimer = undefined; void run("budget"); }, BUDGET_SETTLE_MS);
    },
    run,
    makeRoom(among) {
      const p = chain.then(() => makeRoom(among));
      chain = p.catch(() => {});
      return p;
    },
    stop() {
      stopped = true;
      clearInterval(interval);
      if (budgetTimer !== undefined) clearTimeout(budgetTimer);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
      offPressure?.();
    },
  };
}
