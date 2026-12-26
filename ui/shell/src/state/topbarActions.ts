// Fixed top-bar actions (docs/design/app-kinds.md § 7.5, AK17; CONTRACT § 2 "Top-bar actions"). The focused app's `topbar.actions`
// as a compact strip in the top band: this file holds the state (which app, the person's choices) and runs a press; the screen is
// frame/TopbarActions.tsx. What the strip shows for a manifest is `topbarStripModel` (`@mini/types/topbar`), shared with the Builder.
//
// The person's choices (hide, reorder, reset) are the core setting `topbar.actions.<appId>`, so they survive a restart and a
// reinstall (the setting is not part of the app). The strip is not drawn while Mini is locked.
import { computed, signal } from "@preact/signals";
import { FEEDBACK_MS } from "@mini/kit";
import type { TopbarAction } from "@mini/types";
import { moveAction, normalizeStored, setActionShown, shortcutMatches, topbarSettingKey, topbarStripModel, type StoredTopbar, type StripModel } from "@mini/types/topbar";
import { api } from "../api/client";
import { CORE } from "./layout";
import { recordAction } from "./usage";
import { appById, confirmDlg, eventTaps, focused, openView, paletteOpen, failToast, toast, winW } from "./store";
import { lockedNow } from "./audience";
import { planPress, showLast, stripCapacity } from "./topbarActionsModel";
import { labDeskTab, labRecdo } from "./labSignals";
import type { ActionSeen } from "./recdo";
import { noteTopbarAction } from "./recdoStore";
import { runnable } from "./teamWrites";

const PREFIX = "topbar.actions.";
/** Every `topbar.actions.*` core setting, as the host stores it (flat keys). */
export const storedSettings = signal<Record<string, unknown>>({});

/** A manifest shown in the strip instead of the focused app's: the Builder's preview hook (`previewTopbar`). Presses do nothing. */
export const topbarPreview = signal<{ appId: string; appName: string; manifest: unknown; stored?: unknown } | null>(null);
/** Show how an app's strip will look (the Builder calls this with the manifest it is editing); `null` ends the preview. */
export function previewTopbar(p: { appId: string; appName: string; manifest: unknown; stored?: unknown } | null) { topbarPreview.value = p; }

export interface Strip { appId: string; appName: string; model: StripModel; capacity: number; preview: boolean }

/** The ones the person can use here (state/teamWrites.ts). */
const may = (list: TopbarAction[]): TopbarAction[] => { const ids = new Set(runnable(list.map((a) => ({ id: a.action }))).map((a) => a.id)); return list.filter((a) => ids.has(a.action)); };
/** The strip for the focused app (or the preview), or null when there is nothing to show. */
export const strip = computed<Strip | null>(() => {
  const capacity = stripCapacity(winW.value);
  const pv = topbarPreview.value;
  if (pv) {
    const model = showLast(topbarStripModel(pv.manifest, pv.stored, capacity));
    return model.all.length ? { appId: pv.appId, appName: pv.appName, model, capacity: Math.max(capacity, model.visible.length), preview: true } : null;
  }
  const f = focused.value;
  if (!f || f.appId === CORE) return null;
  const app = appById.value.get(f.appId);
  if (!app?.enabled) return null;
  const all = topbarStripModel(app.manifest, storedSettings.value[topbarSettingKey(app.id)], capacity);
  // Without what the person may not do here. The customise list keeps every action: the order is theirs wherever they are.
  const model = showLast({ ...all, visible: may(all.visible), more: may(all.more) });
  return model.all.length ? { appId: app.id, appName: app.manifest.name, model, capacity: Math.max(capacity, model.visible.length), preview: false } : null;
});

export function editableSaveTarget(e: KeyboardEvent): boolean {
  const editable = (node: EventTarget | null) => node instanceof Element && (node.matches("input, textarea, select, iframe, form, [contenteditable]:not([contenteditable='false']), [role='textbox'], [role='searchbox']") || (node instanceof HTMLElement && node.isContentEditable));
  return editable(document.activeElement) || e.composedPath().some(editable);
}

/** The same eligible app shortcut for both the shell reservation and the action listener. */
export function topbarShortcut(e: KeyboardEvent, mac: boolean): { appId: string; action: TopbarAction } | undefined {
  const s = strip.peek();
  if (!s || s.preview || e.defaultPrevented || lockedNow.peek() || paletteOpen.peek()) return;
  if (mac && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s" && editableSaveTarget(e)) return;
  const action = s.model.visible.concat(s.model.more).find((a) => a.shortcut && shortcutMatches(a.shortcut, e, mac));
  if (action) return { appId: s.appId, action };
}

const pick = (s: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(s).filter(([k]) => k.startsWith(PREFIX)));

let wired = false;
/** Read the saved choices and keep them fresh (another window may change them). */
export function wireTopbarActions(): void {
  if (wired) return;
  wired = true;
  const load = async () => { const s = await api.coreSettings().catch(() => null); if (s) storedSettings.value = pick(s); };
  void load();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.some((k) => typeof k === "string" && k.startsWith(PREFIX))) void load();
  });
}

async function save(appId: string, value: StoredTopbar | null): Promise<void> {
  const key = topbarSettingKey(appId);
  const before = storedSettings.value;
  const next = { ...before };
  if (value) next[key] = value; else delete next[key];
  storedSettings.value = next;
  try { await api.saveCoreSettings({ [key]: value }); } catch (e) { storedSettings.value = before; failToast(e); }
}

const manifestOf = (appId: string) => appById.value.get(appId)?.manifest;
const storedOf = (appId: string) => storedSettings.value[topbarSettingKey(appId)];

export const hideAction = (appId: string, id: string) => save(appId, setActionShown(manifestOf(appId), storedOf(appId), id, false));
export const showAction = (appId: string, id: string) => save(appId, setActionShown(manifestOf(appId), storedOf(appId), id, true));
/** Move one action to `to` (0 is first) among all of the app's actions, hidden ones included. */
export const moveActionTo = (appId: string, id: string, to: number) => save(appId, moveAction(manifestOf(appId), storedOf(appId), id, to));
/** Back to the order and visibility the app declared. */
export const resetActions = (appId: string) => save(appId, null);
export const hasChoices = (appId: string) => normalizeStored(storedOf(appId)).order !== undefined || normalizeStored(storedOf(appId)).show !== undefined;

/** Presses in flight, so a double click runs an action once. */
export const running = signal<ReadonlySet<string>>(new Set());

/** The press that has just ended well, when it ran long enough for its button to have shown a spinner: the button then shows a tick
 *  for a moment. A quicker one needs no word of its own: what it did is on the page already. */
export const finished = signal<string | null>(null);
/** How long the tick stays, as on a copy button (kit IconSwapButton). */
const FINISHED_MS = 1600;
let finishedTimer: ReturnType<typeof setTimeout> | undefined;
function sayFinished(mark: string): void {
  clearTimeout(finishedTimer);
  finished.value = mark;
  finishedTimer = setTimeout(() => { finished.value = null; }, FINISHED_MS);
}

/** Press one action of an app's strip. */
/** A top-bar action as the shell's record of what was run names it: the app's own action, as the command bar would. */
function seenOf(appId: string, actionId: string): ActionSeen {
  const m = appById.peek().get(appId)?.manifest;
  const def = m?.actions.find((x) => x.id === actionId);
  return { appId, appName: m?.name ?? appId, id: actionId, title: def?.title ?? actionId, ...(def ? { sideEffect: def.sideEffect, schema: def.input ?? {} } : {}) };
}

export async function pressTopbarAction(appId: string, a: TopbarAction): Promise<void> {
  const app = appById.value.get(appId);
  if (!app) return;
  const mark = `${appId}/${a.id}`;
  if (running.value.has(mark)) return;
  const plan = planPress(a, app.manifest.actions.find((x) => x.id === a.action), { name: app.manifest.name, mainView: app.manifest.views[0]?.id });
  if (plan.how === "none") { toast(plan.why, { icon: "warn" }); return; }
  if (plan.how === "open") {
    const frame = focused.value;
    openView({ appId, viewId: plan.viewId, instance: frame?.appId === appId && frame.viewId === plan.viewId ? frame.id : undefined, params: { topbarAction: a.id } });
    return;
  }
  const go = async () => {
    running.value = new Set(running.value).add(mark);
    const began = performance.now();
    try {
      const r = await api.invoke({ action: a.action, input: plan.input });
      recordAction(appId, a.action); // AK10: a count, nothing else
      // Tab for the desk (labs.desktab) hears a top-bar press as a step, the way it hears the command bar's, and a recipe being
      // recorded (labs.recdo) keeps it, a confirmed press as a step that asks again (state/recdoStore.ts).
      if (labDeskTab.peek() || labRecdo.peek()) void noteTopbarAction(seenOf(appId, a.action), plan.input, r.status, !!plan.confirm);
      if (r.status === "pending") toast(`${app.manifest.name} needs your approval to ${a.title.toLowerCase()}. Open Requests to decide.`, { icon: "warn" });
      else if (r.status === "ok" && performance.now() - began >= FEEDBACK_MS.spin) sayFinished(mark);
      else if (r.status === "denied") toast(r.error.message || `${app.manifest.name} could not do that.`, { icon: "warn" });
    } catch (e) {
      if (labDeskTab.peek() || labRecdo.peek()) void noteTopbarAction(seenOf(appId, a.action), plan.input, "error", !!plan.confirm);
      failToast(e);
    } finally {
      const next = new Set(running.value);
      next.delete(mark);
      running.value = next;
    }
  };
  if (plan.confirm) confirmDlg.value = { title: plan.confirm.title, body: plan.confirm.body, confirm: plan.confirm.button, danger: plan.confirm.danger, run: go };
  else await go();
}
