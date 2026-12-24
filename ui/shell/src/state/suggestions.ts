// Widget suggestions in the shell (AK10, docs/design/app-kinds.md § 7.3 B, D29, D32). Signals, the host and the person's clicks; the
// rules (ledger, limits, candidates) are in suggestionsModel.ts. Only the shell shows a suggestion; only a click adds anything.
// The same shelf carries Mini's suggestion of a small app to build ("Build one" opens the Builder on a sentence of titles).
//
// Sources: an app's `mini.widgets.suggest` (bridge message `widgets.suggest`) and `relevance` rules on its widget surfaces; Mini's own
// usage counters (`GET /api/v1/usage`: how often an app was opened or an action pressed, no content). Shelves: the Widget Gallery and
// the Dashboard (a frame, which receives `suggestions` and answers `suggestion.act`).
import { computed, effect, signal, untracked } from "@preact/signals";
import type { SuggestionCard, SuggestionOp } from "@mini/types";
import { api } from "../api/client";
import { broadcast } from "../frame/bridge";
import { lockedNow, presenting } from "./audience";
import { BUILDER_APP, openBuilder } from "./builderHook";
import { loadUsage, usageInfo } from "./usage";
import { clearLabUse } from "./labUse";
import { activeWorkspaceId, apps as appsSignal, boot, eventTaps, readSetting, failToast, toast } from "./store";
import {
  appCandidate, appToBuild, buildSentence, cardOf, emptyState, expire, markAdded, neverForApp, neverThis, neverUsage, notNow, offer, parseState, relevanceCandidates, shelf, STATE_KEY, usageCandidates, USAGE_KEY,
  DROP_TEXT, type AppInfo, type Candidate, type Gate, type Outcome, type SuggestionState,
} from "./suggestionsModel";
import { startedGoals } from "./startGoals";
import { placeWidget, sidebarWidgets, topbarWidgets, DASHBOARD_APP } from "./widgets";
import { galleryWidgets } from "./widgetsModel";
import { visibleInterval } from "./visibleInterval";

export const suggestionState = signal<SuggestionState>(emptyState());
/** The minute clock the shelf reads, so an expiry takes a card away without a click. */
const clock = signal(Date.now());
/** Shelves on screen. Reads of widget data (for `relevance` rules) happen only while one is. */
export const shelvesOpen = signal(0);
/** The Dashboard says it is visible (bridge `suggestions.watch`). */
export const dashboardWatching = signal(false);

export const gate = computed<Gate>(() => ({
  locked: lockedNow.value,
  presenting: presenting.value,
  // Do Not Disturb is the host's answer (`GET /api/v1/usage` → `focus`, from `proactive::dnd_active`); the shell keeps no second copy of the rule.
  focus: usageInfo.value?.focus === true,
  proactive: usageInfo.value?.proactive !== false,
  usageOn: usageInfo.value?.enabled !== false,
}));

/** What the model needs to know of each installed app. */
export const appInfos = computed(() => {
  const out = new Map<string, AppInfo>();
  for (const a of appsSignal.value) {
    const m = a.manifest;
    out.set(a.id, {
      id: a.id, name: m.name, enabled: a.enabled,
      widgets: (m.widgets ?? []).map((w) => ({ id: w.id, title: w.title, action: w.action || undefined })),
      actions: m.actions.map((x) => ({ id: x.id, title: x.title, sideEffect: x.sideEffect })),
      relevance: (m.surfaces ?? []).filter((s) => s.type === "widget" && s.widget && s.relevance).map((s) => ({ widget: s.widget!, relevance: s.relevance })),
    });
  }
  return out;
});

/** `app/widget` keys already on the sidebar or in the top bar (the Dashboard filters its own tiles). */
const placedKeys = () => new Set([...sidebarWidgets.value, ...topbarWidgets.value].map((w) => `${w.app}/${w.widget}`));

/** The cards a shelf draws now: nothing while locked, Presenting or against policy. */
export const cards = computed<SuggestionCard[]>(() => {
  void clock.value;
  const infos = appInfos.value;
  return shelf(suggestionState.value, clock.value, gate.value).flatMap((s) => { const c = cardOf(s, infos); return c ? [c] : []; });
});

// ---------------------------------------------------------------- storage

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function persist(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 400);
}
function flush(): void {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  api.saveCoreSettings({ [STATE_KEY]: suggestionState.peek() }).catch((e) => console.warn("[mini] could not save suggestions", e));
}
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
}
const commit = (next: SuggestionState) => { if (next !== suggestionState.peek()) { suggestionState.value = next; persist(); } };

export async function loadSuggestions(): Promise<void> {
  try {
    const s = (await api.coreSettings()) as Record<string, unknown>;
    suggestionState.value = expire(parseState(readSetting<unknown>(s, STATE_KEY, null)), Date.now());
    const usage = readSetting<unknown>(s, USAGE_KEY, true);
    if (usageInfo.peek() && usage === false && usageInfo.peek()!.enabled) usageInfo.value = { ...usageInfo.peek()!, enabled: false, apps: [] };
  } catch { /* offline: keep what is shown */ }
}

// ---------------------------------------------------------------- intake

/** Offer one candidate to the ledger. Returns what happened (the answer an app gets to `mini.widgets.suggest`). */
export function submit(c: Candidate): Outcome {
  const r = offer(suggestionState.peek(), c, Date.now(), gate.peek());
  commit(r.state);
  return r.outcome;
}

/** `mini.widgets.suggest` from an app frame (bridge message `widgets.suggest`). Returns the answer for the app. */
export function suggestFromApp(appId: string, msg: { widget: string; reason: string; until?: number; level?: string }): { accepted: boolean; reason?: string } {
  const c = appCandidate(appInfos.peek().get(appId), msg);
  if (!c) return { accepted: false, reason: DROP_TEXT.invalid };
  const o = submit(c);
  return o.accepted ? { accepted: true } : { accepted: false, reason: DROP_TEXT[o.reason] };
}

let refreshing = false;
/**
 * Look for suggestions of our own: usage counters and `relevance` rules. A rule with a condition needs the widget's data, which is read
 * only while a shelf is on screen (the Dashboard visible or the Gallery open). Cheap and safe to call often; it never blocks.
 */
export async function refreshSuggestions(): Promise<void> {
  if (refreshing || boot.peek().state !== "ready") return;
  refreshing = true;
  try {
    const usage = await loadUsage();
    const g = gate.peek();
    if (g.locked || g.presenting || g.focus || !g.proactive) return;
    const infos = appInfos.peek();
    const placed = placedKeys();
    const data = new Map<string, unknown>();
    if (shelvesOpen.peek() > 0 || dashboardWatching.peek()) {
      const reads: { key: string; appId: string; widget: string }[] = [];
      for (const a of infos.values()) {
        if (!a.enabled) continue;
        for (const r of a.relevance) {
          if (!(r.relevance as { when?: unknown } | undefined)?.when) continue;
          reads.push({ key: `${a.id}/${r.widget}`, appId: a.id, widget: r.widget });
        }
      }
      if (reads.length) {
        await Promise.all(reads.map(async ({ key, appId, widget }) => {
          try { const st = await api.widgetRead(appId, widget); if (st.data) data.set(key, st.data); } catch { /* the app is off or the widget failed: no suggestion */ }
        }));
      }
    }
    const cands: Candidate[] = [
      ...relevanceCandidates(infos.values(), data, placed, Date.now()),
      ...(usage && usage.enabled ? usageCandidates(usage.apps, infos, placed) : []),
    ];
    // An app to build, after the widgets: it is the larger ask, so it takes what is left of the day's six.
    const toBuild = usage?.enabled ? appToBuild(usage.apps, infos, BUILDER_APP) : null;
    if (toBuild) cands.push(toBuild);
    for (const c of cands) submit(c);
  } finally { refreshing = false; }
}

/** Settings > Privacy: "Suggest widgets from how I use Mini". Off stops the counters and the host deletes what it counted. */
export async function setUsageSuggestions(on: boolean): Promise<void> {
  const before = usageInfo.peek();
  if (before) usageInfo.value = { ...before, enabled: on, apps: on ? before.apps : [] };
  try {
    await api.saveCoreSettings({ [USAGE_KEY]: on });
    await loadUsage();
    toast(on ? "Mini will suggest widgets from how you use it. Only counts are kept, on this computer." : "Usage suggestions are off, and the counters were deleted.");
  } catch (e) { usageInfo.value = before; failToast(e); }
}

/** Delete the counters without switching the suggestions off. */
export async function clearUsageCounters(): Promise<void> {
  try { await api.usageClear(); clearLabUse(); await loadUsage(); toast("Usage counters deleted."); } catch (e) { failToast(e); }
}

// ---------------------------------------------------------------- what the person does

/**
 * Act on a card. `add` places the widget (the Dashboard, else the sidebar, else the top bar: the first place it lists) and is the only way
 * anything is added. `build` opens the Builder prefilled, with the app and action for a widget or a sentence for an app. The rest only change the ledger.
 */
export async function act(id: string, op: SuggestionOp): Promise<void> {
  const st = suggestionState.peek();
  const s = st.visible.find((v) => v.id === id);
  if (!s) return;
  const info = appInfos.peek().get(s.app);
  switch (op) {
    case "notNow": commit(notNow(st, id, Date.now())); return;
    case "neverThis": commit(neverThis(st, id)); toast("Mini will not suggest this again."); return;
    case "neverApp": commit(neverForApp(st, s.app)); toast(`Mini will not suggest widgets from ${info?.name ?? "this app"}.`); return;
    case "neverUsage":
      commit(neverUsage(st));
      // Switching the counters off clears them on the host: "never" means nothing is kept either.
      api.saveCoreSettings({ [USAGE_KEY]: false }).then(() => loadUsage()).catch((e) => failToast(e));
      toast("Mini will not suggest widgets from how you use it, and cleared its counters.");
      return;
    case "build": {
      if (s.steps) {
        // An app to build: the sentence is made here, from titles, when the person asks; the counters are not read for it.
        const sentence = buildSentence(s.steps, appInfos.peek());
        if (!sentence) { toast("Those actions are not available any more."); commit(markAdded(suggestionState.peek(), id)); return; }
        openBuilder({ app: s.app, appName: info?.name ?? s.app, sentence, from: "suggestion" });
        return;
      }
      const a = s.action ? info?.actions.find((x) => x.id === s.action) : undefined;
      openBuilder({ app: s.app, appName: info?.name ?? s.app, action: s.action, actionTitle: a?.title, from: "suggestion" });
      return;
    }
    case "add": {
      if (s.kind !== "add" || !s.widget) return;
      try {
        const listed = await api.widgets().catch(() => []);
        const w = galleryWidgets(appsSignal.peek(), listed, []).find((x) => x.appId === s.app && x.widget === s.widget);
        if (!w) { toast("That widget is not available any more."); commit(markAdded(suggestionState.peek(), id)); return; }
        const target = (["dashboard", "sidebar", "topbar"] as const).find((t) => w.placements.includes(t));
        if (!target) { toast(`${w.title} has nowhere to go.`); return; }
        const msg = await placeWidget({ widget: w, target, size: w.defaultSize });
        commit(markAdded(suggestionState.peek(), id));
        toast(msg);
      } catch (e) { failToast(e); }
    }
  }
}

// ---------------------------------------------------------------- the Dashboard shelf (a frame)

/** The cards the Dashboard may draw; sent to its frame as the bridge message `suggestions`. */
export function postToDashboard(): void {
  broadcast({ type: "suggestions", cards: cards.value, goals: startedGoals.value[activeWorkspaceId.value] ?? [] }, (c) => c.appId === DASHBOARD_APP);
}

// ---------------------------------------------------------------- wiring

let wired = false;
export function wireSuggestions(): void {
  if (wired) return;
  wired = true;
  void loadSuggestions().then(() => refreshSuggestions());
  eventTaps.add((ev) => {
    if (ev.type === "settings.changed") {
      const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
      if (!keys.length || keys.includes(USAGE_KEY) || keys.includes("dnd.enabled") || keys.includes("dnd.until")) void loadUsage();
    } else if (ev.type === "policy.changed" || ev.type === "contexts.changed") void loadUsage();
  });
  effect(() => {
    if (boot.value.state !== "ready") return;
    void activeWorkspaceId.value; void appsSignal.value;
    untracked(() => { void refreshSuggestions(); });
  });
  // The Dashboard's frame hears every change; one that loads later asks (`suggestions.watch`).
  effect(() => { postToDashboard(); });
  // A shelf on screen looks again when it opens (below) and every ten minutes; the clock also expires cards. Both stop while
  // the window is hidden and run at once on show if a period went by, so expiry and the Do Not Disturb check catch up then.
  visibleInterval(() => {
    clock.value = Date.now();
    suggestionState.value = expire(suggestionState.peek(), clock.value);
    // A timed Do Not Disturb ends by itself: ask the host again while it is on.
    if (usageInfo.peek()?.focus) void loadUsage();
  }, 60_000);
  visibleInterval(() => { if (shelvesOpen.peek() > 0 || dashboardWatching.peek()) void refreshSuggestions(); }, 10 * 60_000);
}

