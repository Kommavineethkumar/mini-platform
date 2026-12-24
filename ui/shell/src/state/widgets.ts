// Widgets in the shell (AK8, AK19): the sidebar's widget list, the live state of every widget on screen, and the add flow of the Widget
// Gallery. The widgets are drawn by the shell from `WidgetData` the host runtime fetched; no app frame is opened for any of them.
//
// Refresh is the host's: this file only says which widgets are on screen (`watch`, per holder) and reads their state; a widget nobody
// watches is not refreshed (hiding a placement stops its refresh). `widget.changed` events carry the news, so there is no polling here
// besides a clock that keeps "Updated 14 min ago" honest.
import { batch, computed, effect, signal, untracked } from "@preact/signals";
import { PLACEMENT_LABEL, type MiniEvent, type WidgetState } from "@mini/types";
import { api, explain, HostError } from "../api/client";
import { sameContext } from "./contextSwitch";
import { GLANCE_WIDGETS_MAX } from "./glanceModel";
import { addMenubarWidget, hasMenubarWidget, menubarPrefs, menubarChoices, menubarWidgetsFull, saveMenubar } from "./menubarPrefs";
import { activeWorkspaceId, apps, appById, boot, contexts, eventTaps, openView, readSetting, failToast, toast } from "./store";
import {
  addSidebarWidget, addTopbarWidget, instanceKey, moveSidebarWidget, parseSidebarWidgets, parseTopbarWidgets, removeSidebarWidget, serializeSidebarWidgets, setSidebarWidgetStyle, setWidgetInput,
  SIDEBAR_WIDGETS_KEY, SIDEBAR_WIDGETS_MAX, TOPBAR_WIDGETS_KEY, TOPBAR_WIDGETS_MAX, teamLayoutRef, type GalleryWidget, type SidebarWidget, type Target,
  TRAY,
} from "./widgetsModel";
import { SIDEBAR_STACK_KEY } from "./widgetNow";
import { MY_SETS_KEY, NO_SETS, parseMySets, type MySets } from "./mySets";
import { KEPT_WIDGETS_KEY, parseKept, serializeKept, type KeptWidget } from "./keptModel";
import { unfold, WIDGETS_FOLD } from "./sidebar";
import { visibleInterval } from "./visibleInterval";
import { labTouch } from "./labSignals";
import { checkWidgetRefusal, plainRefusal, recheckWidgetsTaken, widgetsTaken, widgetTakenNow } from "./widgetsTaken";

export const DASHBOARD_APP = "dev.mini.dashboard";

/** The person's sidebar widgets, in order. */
export const sidebarWidgets = signal<SidebarWidget[]>([]);
/** The sidebar shows its widgets one at a time, the one that matters now in front (state/widgetNow.ts). Off: every card in the list. */
export const sidebarStack = signal(false);
/** The sets the person kept of the sidebar's widgets (state/mySets.ts); changed through state/mySetsStore.ts. */
export const mySets = signal<MySets>(NO_SETS);
/** The widgets kept on screen over the apps (labs.keepwidget); changed through state/keptWidgets.ts. */
export const keptWidgets = signal<KeptWidget[]>([]);
/** The person's top-bar widgets, in order (at most `TOPBAR_WIDGETS_MAX`). */
export const topbarWidgets = signal<SidebarWidget[]>([]);
/** The last state the shell has seen of each widget instance on screen, by `instanceKey`. */
export const widgetStates = signal<Record<string, WidgetState>>({});
/** Clock for "Updated 14 min ago". */
export const widgetNow = signal(Date.now());
export const sidebarFull = computed(() => sidebarWidgets.value.length >= SIDEBAR_WIDGETS_MAX);
export const topbarFull = computed(() => topbarWidgets.value.length >= TOPBAR_WIDGETS_MAX);

type WidgetRef = { app: string; widget: string; input?: Record<string, unknown> };
/** Recently hidden instances can paint immediately on return, without retaining every old input variant. */
export const UNOBSERVED_WIDGETS_MAX = 32;
const holders = new Map<string, WidgetRef[]>();
const requests = new Map<string, symbol>();
let contextVersion = 0;
/** What each holder last told the host it shows: its list less the widgets whose area was taken back (widgetsTaken.ts). */
const sent = new Map<string, string>();
const watchedWidgets = () => new Map([...holders.values()].flat().map((w) => [keyOf(w), w]));
/** The widgets of a list the host may refresh: not one that needs an area the person took back (round one hundred and nine). */
const askable = (list: readonly WidgetRef[]): WidgetRef[] => list.filter((w) => !widgetTakenNow(w));
const sigOf = (list: readonly WidgetRef[]): string => list.map(keyOf).join("|");

function pruneStates(): void {
  const protectedKeys = new Set([...watchedWidgets().keys(), ...requests.keys()]);
  const entries = Object.entries(widgetStates.peek());
  let unobserved = 0;
  const keep = entries.reverse().filter(([k]) => protectedKeys.has(k) || ++unobserved <= UNOBSERVED_WIDGETS_MAX);
  if (keep.length !== entries.length) widgetStates.value = Object.fromEntries(keep.reverse());
}

const setState = (k: string, s: WidgetState) => {
  const next = { ...widgetStates.peek() };
  delete next[k]; // insertion order is the last successful update, used by pruning
  widgetStates.value = { ...next, [k]: s };
};
const keyOf = (w: { app: string; widget: string; input?: unknown }) => instanceKey(w.app, w.widget, w.input);

// ---------------------------------------------------------------- reading

/** Read one instance (the host answers from its cache unless `force`) and keep the answer. Never throws: a failed read becomes an `error` state. */
export async function readWidget(w: WidgetRef, force = false): Promise<WidgetState | null> {
  const k = keyOf(w);
  // A widget that needs an area the person took back is not asked: it keeps what it showed until the area is back.
  if (widgetTakenNow(w)) return widgetStates.peek()[k] ?? null;
  const request = Symbol();
  requests.set(k, request);
  try {
    const s = await api.widgetRead(w.app, w.widget, w.input, force);
    if (requests.get(k) !== request) return null;
    // Round one hundred and twenty-one: a refusal for an area the widget declared, taken back with no word, stops it calmly.
    // Round one hundred and thirty-nine: one that names no area falls back on the widget's declared `needs`, else plain words.
    let shown = s;
    if (s.status === "error") {
      const refusal = { text: s.error };
      await checkWidgetRefusal(w, refusal);
      if (requests.get(k) !== request) return null;
      const plain = plainRefusal(refusal);
      if (plain) shown = { ...s, error: plain };
    }
    setState(k, shown);
    return shown;
  } catch (e) {
    if (requests.get(k) !== request) return null;
    let plain: string | undefined;
    if (e instanceof HostError && e.code === "capability_not_granted") {
      const refusal = { text: e.message, code: e.code, detail: e.detail };
      await checkWidgetRefusal(w, refusal);
      if (requests.get(k) !== request) return null;
      plain = plainRefusal(refusal);
    }
    if (e instanceof HostError && e.status === 404) { // the app or the widget went away: show the "off" state
      const s = { key: k, appId: w.app, widget: w.widget, status: "off", data: null, updatedAt: null, refreshSec: 0, effectiveRefreshSec: 0, throttled: false, visible: false, reason: "no_widget" } as WidgetState;
      setState(k, s);
      return s;
    }
    const prev = widgetStates.peek()[k];
    setState(k, { ...(prev ?? { key: k, appId: w.app, widget: w.widget, data: null, updatedAt: null, refreshSec: 0, effectiveRefreshSec: 0, throttled: false, visible: false }), status: "error", error: plain ?? explain(e) } as WidgetState);
    return null;
  } finally {
    if (requests.get(k) === request) requests.delete(k);
    pruneStates();
  }
}

/** The Resume button of a paused widget. */
export async function resumeWidget(w: WidgetRef): Promise<void> {
  const k = keyOf(w);
  const request = Symbol();
  requests.set(k, request);
  try {
    const s = await api.widgetResume(w.app, w.widget, w.input);
    if (requests.get(k) === request) setState(k, s);
  } catch (e) {
    if (requests.get(k) === request) failToast(e);
  } finally {
    if (requests.get(k) === request) requests.delete(k);
    pruneStates();
  }
}

/**
 * Say which widgets are on screen. Holder names are the caller's own: `""` clears the list (the host stops refreshing what nobody
 * watches). The first read of each is immediate, then the host pushes `widget.changed`.
 */
export async function watchWidgets(holder: string, list: WidgetRef[]): Promise<void> {
  if (list.length) holders.set(holder, list);
  else holders.delete(holder);
  const version = contextVersion;
  pruneStates();
  const live = askable(list);
  if (list.length) sent.set(holder, sigOf(live));
  else sent.delete(holder);
  try {
    await api.widgetWatch(holder, live);
    if (holders.get(holder) !== list || version !== contextVersion) return;
    await Promise.all(live.map((w) => readWidget(w)));
  } catch (e) { console.warn("[mini] could not watch widgets", e); }
}
export const unwatchWidgets = (holder: string) => {
  holders.delete(holder);
  sent.delete(holder);
  pruneStates();
  return api.widgetWatch(holder, []).catch(() => { /* host gone or restarting */ });
};

/**
 * Tell the host again what each holder shows when an area was taken back or came back (or the switch, the context or the app
 * list changed what that means): a widget that needs a taken area leaves the list, so the host stops refreshing it, and one
 * whose area came back joins it again and is read at once. Nothing is sent for a holder whose list did not change.
 */
function rewatchTaken(): void {
  for (const [holder, list] of holders) {
    const live = askable(list);
    const sig = sigOf(live);
    const was = sent.get(holder);
    if (sig === was) continue;
    const before = new Set((was ?? "").split("|"));
    sent.set(holder, sig);
    const version = contextVersion;
    api.widgetWatch(holder, live).then(() => {
      if (holders.get(holder) !== list || version !== contextVersion) return;
      for (const w of live) if (!before.has(keyOf(w))) void readWidget(w, true);
    }, (e: unknown) => { console.warn("[mini] could not watch widgets", e); });
  }
}

// ---------------------------------------------------------------- the sidebar list

let settingsGeneration = 0;
let pendingSidebarSaves = 0;
let reloadAfterSidebarSave = false;
let sidebarSaveQueue = Promise.resolve();
let confirmedSidebarWidgets: SidebarWidget[] = [];
const SYSMON_MIGRATED = "sysmonSummaryMigrated";
/** The settings were read once, so an empty list is the person's and not one still on its way. */
export const sidebarLoaded = signal(false);
export async function loadSidebarWidgets(): Promise<void> {
  if (pendingSidebarSaves) { reloadAfterSidebarSave = true; return; }
  const generation = ++settingsGeneration;
  try {
    const s = await api.coreSettings();
    if (generation !== settingsGeneration) return;
    // Assign only a change: a new, equal array would wake every effect that reads the list (the wiring effect below reloads when the
    // lists are empty, so an unconditional assignment made it request the settings again and again).
    const settings = s as Record<string, unknown>;
    const rawSide = SIDEBAR_WIDGETS_KEY in settings ? settings[SIDEBAR_WIDGETS_KEY] : (settings.sidebar as Record<string, unknown> | undefined)?.widgets;
    const sysmon = appById.peek().get("dev.mini.sysmon");
    const available = sysmon?.enabled && sysmon.manifest.widgets?.some((w) => w.id === "summary" && w.placements?.includes("sidebar"));
    let side = rawSide === undefined && available
      ? [{ id: "sysmon-summary", app: "dev.mini.sysmon", widget: "summary", size: "m" as const }]
      : parseSidebarWidgets(rawSide);
    // ponytail: keep the default in memory until an explicit edit; a load cannot safely rewrite a concurrent settings update.
    const stored = rawSide && typeof rawSide === "object" && !Array.isArray(rawSide) ? rawSide as Record<string, unknown> : null;
    const items = Array.isArray(rawSide) ? rawSide : stored?.items;
    if (available && Array.isArray(items) && items.length > 0 && !stored?.[SYSMON_MIGRATED] && items.length < SIDEBAR_WIDGETS_MAX && !side.some((w) => w.app === "dev.mini.sysmon" && w.widget === "summary")) {
      let id = "sysmon-summary";
      for (let i = 1; side.some((w) => w.id === id); i++) id = `sysmon-summary-${i}`;
      side = [...side, { id, app: "dev.mini.sysmon", widget: "summary", size: "m" }];
    }
    const top = parseTopbarWidgets(readSetting<unknown>(s as Record<string, unknown>, TOPBAR_WIDGETS_KEY, null));
    if (JSON.stringify(side) !== JSON.stringify(sidebarWidgets.peek())) sidebarWidgets.value = side;
    if (JSON.stringify(top) !== JSON.stringify(topbarWidgets.peek())) topbarWidgets.value = top;
    sidebarStack.value = readSetting<unknown>(settings, SIDEBAR_STACK_KEY, false) === true;
    const sets = parseMySets(readSetting<unknown>(settings, MY_SETS_KEY, null));
    if (JSON.stringify(sets) !== JSON.stringify(mySets.peek())) mySets.value = sets;
    const kept = parseKept(readSetting<unknown>(settings, KEPT_WIDGETS_KEY, null));
    if (JSON.stringify(kept) !== JSON.stringify(keptWidgets.peek())) keptWidgets.value = kept;
    sidebarLoaded.value = true;
  } catch { /* offline: keep what is shown */ }
}

function save(next: SidebarWidget[]): void {
  ++settingsGeneration;
  if (!pendingSidebarSaves) confirmedSidebarWidgets = sidebarWidgets.peek();
  sidebarWidgets.value = next;
  queueSidebarSave(next);
}

const sidebarSetting = (items: SidebarWidget[]) => ({ [SIDEBAR_WIDGETS_KEY]: { ...serializeSidebarWidgets(items), [SYSMON_MIGRATED]: true } });

function queueSidebarSave(next: SidebarWidget[]): void {
  queueSave(sidebarSetting(next), () => { confirmedSidebarWidgets = next; }, () => { if (sidebarWidgets.peek() === next) sidebarWidgets.value = confirmedSidebarWidgets; });
}

/** One save after the other, whatever part of the sidebar's widgets it holds. */
function queueSave(settings: Record<string, unknown>, saved: () => void, refused: () => void): void {
  ++pendingSidebarSaves;
  sidebarSaveQueue = sidebarSaveQueue.then(() => api.saveCoreSettings(settings))
    .then(saved, (e) => { refused(); failToast(e); })
    .finally(() => { if (--pendingSidebarSaves === 0 && reloadAfterSidebarSave) { reloadAfterSidebarSave = false; void loadSidebarWidgets(); } });
}

/** Change the person's sets and, with `show`, the sidebar's whole list, as one save: neither is ever kept without the other. */
export function saveMySets(sets: MySets, show?: { items: SidebarWidget[]; one: boolean }): void {
  ++settingsGeneration;
  if (!pendingSidebarSaves) confirmedSidebarWidgets = sidebarWidgets.peek();
  const was = { sets: mySets.peek(), one: sidebarStack.peek() };
  // Read back as the next load will read it, so the same sets are not taken for changed ones.
  const next = parseMySets(sets);
  batch(() => { mySets.value = next; if (show) { sidebarWidgets.value = show.items; sidebarStack.value = show.one; } });
  queueSave({ [MY_SETS_KEY]: next, ...(show ? { ...sidebarSetting(show.items), [SIDEBAR_STACK_KEY]: show.one } : {}) },
    () => { if (show) confirmedSidebarWidgets = show.items; },
    () => batch(() => {
      if (mySets.peek() === next) mySets.value = was.sets;
      if (show && sidebarWidgets.peek() === show.items) { sidebarWidgets.value = confirmedSidebarWidgets; sidebarStack.value = was.one; }
    }));
}

/** Keep the list of widgets on screen; one save after the other, so a move and a fold in quick succession both stay. */
export function saveKept(next: KeptWidget[]): void {
  ++settingsGeneration;
  if (!pendingSidebarSaves) confirmedSidebarWidgets = sidebarWidgets.peek();
  const was = keptWidgets.peek();
  keptWidgets.value = next;
  queueSave({ [KEPT_WIDGETS_KEY]: serializeKept(next) }, () => {}, () => { if (keptWidgets.peek() === next) keptWidgets.value = was; });
}

function saveTopbar(next: SidebarWidget[]): void {
  const before = topbarWidgets.value;
  topbarWidgets.value = next;
  api.saveCoreSettings({ [TOPBAR_WIDGETS_KEY]: serializeSidebarWidgets(next) }).catch((e) => { topbarWidgets.value = before; failToast(e); });
}
/** Show the sidebar's widgets one at a time, or all of them. */
export function setSidebarStack(on: boolean): void {
  ++settingsGeneration; // a read on its way holds the earlier choice
  const before = sidebarStack.peek();
  sidebarStack.value = on;
  api.saveCoreSettings({ [SIDEBAR_STACK_KEY]: on }).catch((e) => { sidebarStack.value = before; failToast(e); });
}
export const addToTopbar = (w: { app: string; widget: string; input?: Record<string, unknown> }) => saveTopbar(addTopbarWidget(topbarWidgets.value, w));
export const removeFromTopbar = (id: string) => saveTopbar(topbarWidgets.value.filter((x) => x.id !== id));
export const addToSidebar = (w: { app: string; widget: string; input?: Record<string, unknown>; size?: "s" | "m"; style?: unknown }) => { unfold(WIDGETS_FOLD); return save(addSidebarWidget(sidebarWidgets.value, w)); };
/** Add several at once, as one change (a ready-made set): the ones there already and the ones without room are left out. Returns the ids added. */
export function addAllToSidebar(ws: { app: string; widget: string; size?: "s" | "m" }[]): string[] {
  const before = sidebarWidgets.value;
  const next = ws.reduce((list, w) => addSidebarWidget(list, w), before);
  if (next === before) return [];
  unfold(WIDGETS_FOLD);
  save(next);
  return next.filter((w) => !before.includes(w)).map((w) => w.id);
}
/** Take out exactly these (the Undo of `addAllToSidebar`); what the person changed since stays. */
export function removeAllFromSidebar(ids: string[]): void {
  const next = sidebarWidgets.value.filter((w) => !ids.includes(w.id));
  if (next.length !== sidebarWidgets.value.length) save(next);
}
export const removeFromSidebar = (id: string) => save(removeSidebarWidget(sidebarWidgets.value, id));
export function moveInSidebar(id: string, delta: number) {
  const stored = sidebarWidgets.value;
  const visible = stored.filter((w) => appById.value.has(w.app));
  const moved = moveSidebarWidget(visible, id, delta);
  if (moved === visible) return;
  // Only reorder the visible slots. Widgets from other workspaces keep their positions.
  let i = 0;
  save(stored.map((w) => appById.value.has(w.app) ? moved[i++] ?? w : w));
}
/** The per-widget theme control: `patch` is `{mode?, tint?, split?, preset?}` (`tint: null` removes the tint), `null` resets to the default look. */
export const styleInSidebar = (id: string, patch: Parameters<typeof setSidebarWidgetStyle>[2]) => { const next = setSidebarWidgetStyle(sidebarWidgets.value, id, patch); if (next !== sidebarWidgets.value) save(next); };
export const resizeInSidebar = (id: string, size: "s" | "m") => save(sidebarWidgets.value.map((x) => (x.id === id ? { ...x, size } : x)));

/** What a placed widget shows (state/widgetOptions.ts). False when another one there shows the same already. */
export function setSidebarInput(id: string, input: Record<string, unknown> | undefined): boolean {
  const next = setWidgetInput(sidebarWidgets.value, id, input);
  if (next && next !== sidebarWidgets.value) save(next);
  return !!next;
}
export function setTopbarInput(id: string, input: Record<string, unknown> | undefined): boolean {
  const next = setWidgetInput(topbarWidgets.value, id, input);
  if (next && next !== topbarWidgets.value) saveTopbar(next);
  return !!next;
}
/** One more of a widget that is there, with its own choices. */
export function addAnotherToSidebar(w: { app: string; widget: string; input?: Record<string, unknown>; size?: "s" | "m" }): void {
  if (sidebarFull.value) throw new Error(`The sidebar holds at most ${SIDEBAR_WIDGETS_MAX} widgets.`);
  addToSidebar(w);
}

// ---------------------------------------------------------------- the add flow

/** Install the app of a catalogue-only widget through the Library's flow; resolves when it is installed. Set by the page that owns the dialog. */
export interface PlaceRequest { widget: GalleryWidget; target: Target; size: "s" | "m" | "l" | "xl" }

/** The Dashboard (an app) turns these into tiles: the shell asks its headless action, which queues them in its inbox. Answers the tile's id. */
export async function addToDashboard(r: { widget: Pick<GalleryWidget, "appId" | "widget">; size: PlaceRequest["size"] }): Promise<string | undefined> {
  const res = await api.invoke({ action: "dashboard.tile.add.v1", input: { kind: "widget", app: r.widget.appId, widget: r.widget.widget, size: r.size } });
  if (res.status === "denied") throw new Error(res.error.message);
  if (res.status === "pending") throw new Error("The Dashboard needs your approval first. Check Requests.");
  const id = (res.output as { id?: unknown } | undefined)?.id;
  return typeof id === "string" ? id : undefined;
}
const TILE_REMOVE = "dashboard.tile.remove.v1";
/** Several can go to the Dashboard as one step: it is here, and it can take them back. */
export const dashboardTakesSets = (): boolean => (appById.value.get(DASHBOARD_APP)?.manifest.actions ?? []).some((a) => a.id === TILE_REMOVE);
/** Add several, one after the other so they keep their order. Answers the ids for the one Undo, and what stopped it part way. */
export async function addAllToDashboard(ws: Pick<PlaceRequest, "widget" | "size">[]): Promise<{ ids: string[]; error?: unknown }> {
  const ids: string[] = [];
  for (const w of ws) {
    try { const id = await addToDashboard(w); if (id) ids.push(id); } catch (error) { return { ids, error }; }
  }
  return { ids };
}
/** Take out exactly these; one that was on the Dashboard before stays. */
export async function takeOffDashboard(ids: string[]): Promise<void> {
  try { await removeFromDashboard(ids); } catch (e) { failToast(e); }
}
/** The same, for a caller that says itself why it did not work. */
export async function removeFromDashboard(ids: string[]): Promise<void> {
  const res = await api.invoke({ action: TILE_REMOVE, input: { ids } });
  if (res.status === "denied") throw new Error(res.error.message);
  if (res.status === "pending") throw new Error("The Dashboard needs your approval first. Check Requests.");
}
/** Whether this widget is on the Dashboard as it was last kept. A tile that waits for the Dashboard to open is not counted. */
export async function onDashboard(app: string, widget: string): Promise<boolean> {
  const res = await api.invoke({ action: "dashboard.widgets.list.v1", input: {} });
  if (res.status !== "ok") return false;
  const list = (res.output as { widgets?: unknown } | undefined)?.widgets;
  return Array.isArray(list) && list.some((w) => (w as { source?: unknown } | null)?.source === `${app} widget ${widget}`);
}

/** The active organisation, when the person may change its team layout (D4: the portal's Dashboard layout). */
export const teamTarget = computed(() => {
  const t = contexts.value;
  const act = t?.active;
  if (!t || !act?.account || !act.org) return null;
  const acct = t.accounts.find((a) => a.id === act.account);
  const org = acct?.orgs.find((o) => o.id === act.org);
  if (!acct || !org) return null;
  return { account: acct.id, org: org.id, orgName: org.name, canEdit: org.role === "owner" || org.role === "admin" };
});

type Layout = { items: { widget: string; size?: string }[] };

async function addToTeam(r: PlaceRequest): Promise<void> {
  const t = teamTarget.value;
  if (!t?.canEdit) throw new Error("Only an administrator can change the team layout.");
  const path = `orgs/${encodeURIComponent(t.org)}/apps/${DASHBOARD_APP}/config`;
  const cur = await api.portal<{ values?: { layout?: Partial<Layout> } }>(t.account, "GET", path);
  const items = Array.isArray(cur.values?.layout?.items) ? cur.values!.layout!.items! : [];
  const ref = teamLayoutRef(r.widget.appId, r.widget.widget);
  if (items.some((i) => (typeof i === "string" ? i : i.widget) === ref)) return;
  await api.portal(t.account, "PUT", path, { values: { layout: { items: [...items, { widget: ref, size: r.size }] } } });
}

/**
 * Place a widget. The caller has already made the app available (installed or turned on first). Returns the sentence to toast.
 * A widget cannot go where it lists no placement: that is refused here as well as in the gallery's buttons.
 */
export async function placeWidget(r: PlaceRequest): Promise<string> {
  const need = r.target === "sidebar" ? "sidebar" : r.target === "topbar" ? "topbar" : r.target === "menubar" ? "menubar" : "dashboard";
  if (!r.widget.placements.includes(need)) throw new Error(`${r.widget.title} cannot be placed in the ${need === "dashboard" ? "Dashboard" : PLACEMENT_LABEL[need].toLowerCase()}.`);
  if (r.target === "menubar") {
    const ref = { app: r.widget.appId, widget: r.widget.widget };
    if (!hasMenubarWidget(menubarChoices.value, ref) && menubarWidgetsFull(menubarChoices.value)) throw new Error(`The ${TRAY} holds at most ${GLANCE_WIDGETS_MAX} widgets.`);
    await saveMenubar(addMenubarWidget(menubarPrefs.value, ref));
    return `${r.widget.title} added to the ${TRAY}`;
  }
  if (r.target === "topbar") {
    if (topbarFull.value) throw new Error(`The top bar holds at most ${TOPBAR_WIDGETS_MAX} widgets.`);
    addToTopbar({ app: r.widget.appId, widget: r.widget.widget });
    return `${r.widget.title} added to the top bar`;
  }
  if (r.target === "sidebar") {
    if (sidebarFull.value) throw new Error(`The sidebar holds at most ${SIDEBAR_WIDGETS_MAX} widgets.`);
    addToSidebar({ app: r.widget.appId, widget: r.widget.widget, size: r.size === "s" ? "s" : "m" });
    return `${r.widget.title} added to the sidebar`;
  }
  if (r.target === "dashboard") { await addToDashboard(r); return `${r.widget.title} added to the Dashboard`; }
  await addToTeam(r);
  return `${r.widget.title} added to the team layout`;
}

/** Click on a widget with a view to open. */
export const openWidgetTarget = (o: { app: string; view?: string; params?: unknown }) => { openView({ appId: o.app, viewId: o.view, params: o.params }); };

// ---------------------------------------------------------------- wiring

let wired = false;
export function wireWidgets(): void {
  if (wired) return;
  wired = true;
  let previousContext = contexts.peek()?.active;
  effect(() => {
    const context = contexts.value?.active;
    if (context === previousContext || sameContext(context, previousContext)) return;
    previousContext = context;
    untracked(() => {
      ++contextVersion;
      requests.clear();
      widgetStates.value = {};
      for (const w of watchedWidgets().values()) void readWidget(w);
    });
  });
  eventTaps.add((ev: MiniEvent) => {
    if (ev.type === "widget.changed") {
      const app = typeof ev.appId === "string" ? ev.appId : "";
      const widget = typeof ev.widget === "string" ? ev.widget : "";
      const key = typeof ev.key === "string" ? ev.key : "";
      for (const [k, w] of watchedWidgets()) {
        if (widgetStates.peek()[k]?.key === key || (w.app === app && w.widget === widget)) void readWidget(w);
      }
    } else if (ev.type === "settings.changed") {
      const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
      if (!keys.length || keys.includes(SIDEBAR_WIDGETS_KEY) || keys.includes(TOPBAR_WIDGETS_KEY) || keys.includes(SIDEBAR_STACK_KEY) || keys.includes(MY_SETS_KEY) || keys.includes(KEPT_WIDGETS_KEY)) void loadSidebarWidgets();
    } else if (ev.type === "apps.changed") {
      // An app that came back or was updated is read anew: the host's last answer may be that the app was not there.
      const back = ["installed", "updated", "enabled"].includes(String(ev.change)) ? ev.appId : undefined;
      for (const w of watchedWidgets().values()) void readWidget(w, w.app === back);
    }
    // A newer yes or a line put back from the Trust ledger sends no word that an area is back; the grants say so.
    if (ev.type === "trust.changed" || ev.type === "request.decided" || ev.type === "apps.changed") void recheckWidgetsTaken();
  });
  effect(() => {
    void widgetsTaken.value;
    void labTouch.value;
    void contexts.value;
    void apps.value;
    untracked(rewatchTaken);
  });
  effect(() => {
    if (boot.value.state !== "ready") return;
    void activeWorkspaceId.value;
    void apps.value;
    // The lists are read untracked: this effect runs when the shell, the workspace or the app list changes, never because a list did.
    untracked(() => { void loadSidebarWidgets(); });
  });
  // Nobody reads "Updated 14 min ago" in a hidden window: the clock stops, and moves at once on show if it is behind.
  visibleInterval(() => { widgetNow.value = Date.now(); }, 30_000);
}

export { appById };
