// Widgets in the shell (AK8, AK19): the sidebar's widget list, the live state of every widget on screen, and the add flow of the Widget
// Gallery. The widgets are drawn by the shell from `WidgetData` the host runtime fetched; no app frame is opened for any of them.
//
// Refresh is the host's: this file only says which widgets are on screen (`watch`, per holder) and reads their state; a widget nobody
// watches is not refreshed (hiding a placement stops its refresh). `widget.changed` events carry the news, so there is no polling here
// besides a clock that keeps "Updated 14 min ago" honest.
import { batch, computed, effect, signal, untracked, type Signal } from "@preact/signals";
import { PLACEMENT_LABEL, type MiniEvent, type WidgetState } from "@mini/types";
import { newerValues } from "@mini/types/newerValues";
import { api, explain, HostError } from "../api/client";
import { sameContext } from "./contextSwitch";
import { GLANCE_WIDGETS_MAX } from "./glanceModel";
import { addMenubarWidget, hasMenubarWidget, menubarPrefs, menubarChoices, menubarWidgetsFull, saveMenubar } from "./menubarPrefs";
import { activeWorkspaceId, apps, appById, boot, contexts, eventTaps, openView, readSetting, failToast } from "./store";
import {
  addSidebarWidget, addTopbarWidget, instanceKey, moveShownWidget, parseSidebarWidgets, parseTopbarWidgets, putWidgetAt, removeSidebarWidget, serializeSidebarWidgets, setSidebarWidgetStyle, setWidgetInput,
  SIDEBAR_WIDGETS_KEY, SIDEBAR_WIDGETS_MAX, TOPBAR_WIDGETS_KEY, TOPBAR_WIDGETS_MAX, teamLayoutRef, type GalleryWidget, type SidebarWidget, type Target,
  MINIS_OWN, TRAY, widgetsFull,
} from "./widgetsModel";
import { SIDEBAR_STACK_KEY } from "./widgetNow";
import { MY_SETS_KEY, NO_SETS, parseMySets, type MySets } from "./mySets";
import { KEPT_WIDGETS_KEY, parseKept, serializeKept, type KeptWidget } from "./keptModel";
import { unfold, WIDGETS_FOLD } from "./sidebar";
import { rememberNames } from "./widgetNames";
import { visibleInterval } from "./visibleInterval";
import { widgetNews } from "./widgetNews";
import { windowSlot } from "./windowSlot";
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
/**
 * Its app is in this workspace. One whose app was removed, or belongs to another workspace, keeps its place in the stored list and comes
 * back with the app: until then it is not drawn and takes no place. While the apps are not read yet every one counts.
 */
export const widgetHere = (w: { app: string }): boolean => !apps.value.length || appById.value.has(w.app);
/** The top bar draws nothing for a widget its app no longer has, so that one is not there either. */
const chipHere = (w: { app: string; widget: string }): boolean => !apps.value.length || !!appById.value.get(w.app)?.manifest.widgets?.some((x) => x.id === w.widget);
export const sidebarHere = computed(() => sidebarWidgets.value.filter(widgetHere));
export const sidebarFull = computed(() => widgetsFull(sidebarWidgets.value, SIDEBAR_WIDGETS_MAX, widgetHere));
export const topbarFull = computed(() => widgetsFull(topbarWidgets.value, TOPBAR_WIDGETS_MAX, chipHere));
/** The ones that wait for their app, to be taken off in the Widget Gallery (pages/widgets/Away.tsx). */
export const widgetsAway = computed(() => [
  ...sidebarWidgets.value.filter((w) => !widgetHere(w)).map((w) => ({ w, place: "sidebar" as const })),
  ...topbarWidgets.value.filter((w) => !chipHere(w)).map((w) => ({ w, place: "topbar" as const })),
]);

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

/** Holders whose widgets are seen in another window than this one, whether or not this one is: the menu bar's (glanceBoot.ts). */
const OTHER_WINDOW = new Set(["menubar"]);
/** Nobody sees what this holder shows: its window is hidden, so the host need not refresh it. */
const unseen = (holder: string): boolean => typeof document !== "undefined" && document.visibilityState === "hidden" && !OTHER_WINDOW.has(holder);
const askedOf = (holder: string): WidgetRef[] => (unseen(holder) ? [] : askable(holders.get(holder) ?? []));
/** Calls that are out for a holder, and whether two of them were at once. */
const out = new Map<string, { n: number; crossed: boolean }>();

/** Tell the host what a holder shows now. */
async function send(holder: string): Promise<void> {
  // A second window of Mini has holders of its own: the host keeps one list for each name, and would drop the first window's.
  const slot = windowSlot(), name = `${holder}${typeof slot === "string" ? slot : await slot}`;
  const live = askedOf(holder), calls = out.get(holder) ?? { n: 0, crossed: false };
  if (holders.has(holder)) sent.set(holder, sigOf(live)); else sent.delete(holder);
  if (calls.n++) calls.crossed = true;
  out.set(holder, calls);
  try { await api.widgetWatch(name, live); } finally {
    if (!--calls.n) {
      out.delete(holder);
      // Which of two that were out at once the host took last is not known, so it hears the last word once more.
      if (calls.crossed) void send(holder).catch(() => { /* host gone or restarting */ });
    }
  }
}

/**
 * Say which widgets are on screen. Holder names are the caller's own: `""` clears the list (the host stops refreshing what nobody
 * watches). The first read of each is immediate, then the host pushes `widget.changed`. In a hidden window the host is told of
 * none, and they are watched and read when it is shown (`wireWidgets`).
 */
export async function watchWidgets(holder: string, list: WidgetRef[]): Promise<void> {
  if (list.length) holders.set(holder, list);
  else holders.delete(holder);
  const version = contextVersion;
  pruneStates();
  try {
    await send(holder);
    if (holders.get(holder) !== list || version !== contextVersion) return;
    await Promise.all(askedOf(holder).map((w) => readWidget(w)));
  } catch (e) { console.warn("[mini] could not watch widgets", e); }
}
export async function unwatchWidgets(holder: string): Promise<void> {
  holders.delete(holder);
  sent.delete(holder);
  pruneStates();
  // A list that goes for another one (its component draws again) is one call, the new list's.
  await Promise.resolve();
  if (!holders.has(holder)) await send(holder).catch(() => { /* host gone or restarting */ });
}
/** Apps whose team changed something while nobody looked: their widgets are read when the window is shown. */
const missed = new Set<string>();
/** Read an app's widgets that are on screen, past what the host has kept: something changed elsewhere (widgetNews.ts). */
function readNews(app: string): void {
  const seen = new Map([...holders.keys()].flatMap(askedOf).map((w) => [keyOf(w), w]));
  for (const w of seen.values()) if (w.app === app) void readWidget(w, true);
  if (document.visibilityState === "hidden") missed.add(app);
}
/** Watch again what this window shows, and read it: the window was shown again, the host is a new process, or the context changed. */
function rewatchAll(which: (holder: string) => boolean = () => true): void {
  for (const [holder, list] of holders) if (which(holder)) void watchWidgets(holder, list);
}

/**
 * Tell the host again what each holder shows when an area was taken back or came back (or the switch, the context or the app
 * list changed what that means): a widget that needs a taken area leaves the list, so the host stops refreshing it, and one
 * whose area came back joins it again and is read at once. Nothing is sent for a holder whose list did not change.
 */
function rewatchTaken(): void {
  for (const [holder, list] of holders) {
    const live = askedOf(holder), was = sent.get(holder);
    if (sigOf(live) === was) continue;
    const before = new Set((was ?? "").split("|"));
    const version = contextVersion;
    send(holder).then(() => {
      if (holders.get(holder) !== list || version !== contextVersion) return;
      for (const w of live) if (!before.has(keyOf(w))) void readWidget(w, true);
    }, (e: unknown) => { console.warn("[mini] could not watch widgets", e); });
  }
}

// ---------------------------------------------------------------- the sidebar list

let settingsGeneration = 0;
let pendingSaves = 0;
let reloadAfterSave = false;
let saveQueue = Promise.resolve();
const SYSMON_MIGRATED = "sysmonSummaryMigrated";
/** The settings were read once, so an empty list is the person's and not one still on its way. */
export const sidebarLoaded = signal(false);

/** Everything the person placed that is kept in the core settings: one read, and one line of saves. */
interface Placed { side: SidebarWidget[]; top: SidebarWidget[]; one: boolean; sets: MySets; kept: KeptWidget[] }
type Part = keyof Placed;
const placed: { [P in Part]: Signal<Placed[P]> } = { side: sidebarWidgets, top: topbarWidgets, one: sidebarStack, sets: mySets, kept: keptWidgets };
const PARTS = Object.keys(placed) as Part[];
const placedNow = (): Placed => ({ side: sidebarWidgets.peek(), top: topbarWidgets.peek(), one: sidebarStack.peek(), sets: mySets.peek(), kept: keptWidgets.peek() });
/** What the host is known to hold, for putting back what it refused; and the save of each part that is still to be answered. */
let stored: Placed = placedNow();
const lastSave: Partial<Record<Part, symbol>> = {};
function show(next: Partial<Placed>): void {
  const set = <P extends Part>(p: P) => {
    const v = next[p];
    // Assign only a change: a new, equal array would wake every effect that reads the list (the wiring effect below reloads when the
    // lists are empty, so an unconditional assignment made it request the settings again and again).
    if (v !== undefined && JSON.stringify(v) !== JSON.stringify(placed[p].peek())) placed[p].value = v as Placed[P];
  };
  batch(() => { for (const p of PARTS) set(p); });
}

function readPlaced(settings: Record<string, unknown>): Placed {
  const rawSide = SIDEBAR_WIDGETS_KEY in settings ? settings[SIDEBAR_WIDGETS_KEY] : (settings.sidebar as Record<string, unknown> | undefined)?.widgets;
  const sysmon = appById.peek().get("dev.mini.sysmon");
  const available = sysmon?.enabled && sysmon.manifest.widgets?.some((w) => w.id === "summary" && w.placements?.includes("sidebar"));
  let side = rawSide === undefined && available
    ? [{ id: MINIS_OWN, app: "dev.mini.sysmon", widget: "summary", size: "m" as const }]
    : parseSidebarWidgets(rawSide);
  // ponytail: keep the default in memory until an explicit edit; a load cannot safely rewrite a concurrent settings update.
  const kept = rawSide && typeof rawSide === "object" && !Array.isArray(rawSide) ? rawSide as Record<string, unknown> : null;
  const items = Array.isArray(rawSide) ? rawSide : kept?.items;
  if (available && Array.isArray(items) && items.length > 0 && !kept?.[SYSMON_MIGRATED] && items.length < SIDEBAR_WIDGETS_MAX && !side.some((w) => w.app === "dev.mini.sysmon" && w.widget === "summary")) {
    let id: string = MINIS_OWN;
    for (let i = 1; side.some((w) => w.id === id); i++) id = `${MINIS_OWN}-${i}`;
    side = [...side, { id, app: "dev.mini.sysmon", widget: "summary", size: "m" }];
  }
  const read = (key: string): unknown => readSetting<unknown>(settings, key, null);
  return { side, top: parseTopbarWidgets(read(TOPBAR_WIDGETS_KEY)), one: read(SIDEBAR_STACK_KEY) === true, sets: parseMySets(read(MY_SETS_KEY)), kept: parseKept(read(KEPT_WIDGETS_KEY)) };
}
export async function loadSidebarWidgets(): Promise<void> {
  if (pendingSaves) { reloadAfterSave = true; return; }
  const generation = ++settingsGeneration;
  try {
    const s = await api.coreSettings();
    if (generation !== settingsGeneration) return;
    show(readPlaced(s as Record<string, unknown>));
    sidebarLoaded.value = true;
  } catch { /* offline: keep what is shown */ }
}

/** A change made before the settings were read knew of nothing that is stored: what it holds joins that, after it. */
function joined(had: Placed, next: Partial<Placed>): Partial<Placed> {
  const add = (list: SidebarWidget[], more: SidebarWidget[], max: number, here: (w: SidebarWidget) => boolean) => {
    const there = new Set(list.map(keyOf)), all = list.slice();
    for (const w of more) if (!there.has(keyOf(w)) && !widgetsFull(all, max, here)) all.push(w);
    return parseSidebarWidgets(all);
  };
  return {
    ...next,
    ...(next.side ? { side: add(had.side, next.side, SIDEBAR_WIDGETS_MAX, widgetHere) } : {}), ...(next.top ? { top: add(had.top, next.top, TOPBAR_WIDGETS_MAX, chipHere) } : {}),
    ...(next.sets ? { sets: parseMySets({ ...had.sets, ...next.sets, sets: [...had.sets.sets, ...next.sets.sets] }) } : {}),
    ...(next.kept ? { kept: parseKept(serializeKept([...had.kept, ...next.kept])) } : {}),
  };
}
const asSettings = (o: Partial<Placed>): Record<string, unknown> => ({
  ...(o.side ? { [SIDEBAR_WIDGETS_KEY]: { ...serializeSidebarWidgets(o.side), [SYSMON_MIGRATED]: true } } : {}), ...(o.top ? { [TOPBAR_WIDGETS_KEY]: serializeSidebarWidgets(o.top) } : {}),
  ...(o.one !== undefined ? { [SIDEBAR_STACK_KEY]: o.one } : {}), ...(o.sets ? { [MY_SETS_KEY]: o.sets } : {}), ...(o.kept ? { [KEPT_WIDGETS_KEY]: serializeKept(o.kept) } : {}),
});

/**
 * Show a change at once and keep it: one save after the other, whatever it holds, so the last press is the one that stays. One that is
 * refused goes back to what the host has, unless the same was changed again since.
 */
function keep(next: Partial<Placed>): void {
  ++settingsGeneration; // a read on its way holds the earlier list
  if (!pendingSaves) stored = placedNow();
  const early = !sidebarLoaded.peek(), mine = Symbol(), parts = PARTS.filter((p) => next[p] !== undefined);
  for (const p of parts) lastSave[p] = mine;
  const latest = (o: Partial<Placed>): Partial<Placed> => Object.fromEntries(parts.filter((p) => lastSave[p] === mine).map((p) => [p, o[p]])) as Partial<Placed>;
  batch(() => { for (const p of parts) (placed[p] as Signal<unknown>).value = next[p]; });
  let shown = placedNow();
  ++pendingSaves;
  saveQueue = saveQueue.then(async () => {
    let to = next;
    if (early) {
      if (!sidebarLoaded.peek()) {
        stored = readPlaced(await api.coreSettings() as Record<string, unknown>);
        // What the person has not touched is shown as it is kept; the rest comes with its own save.
        show(Object.fromEntries(PARTS.filter((p) => !lastSave[p]).map((p) => [p, stored[p]])) as Partial<Placed>);
        sidebarLoaded.value = true;
      }
      to = joined(stored, next);
      show(latest(to));
      shown = placedNow();
    }
    await api.saveCoreSettings(asSettings(to));
    stored = { ...stored, ...to };
  }).catch((e: unknown) => {
    const back = latest(stored);
    for (const p of parts) if (placed[p].peek() !== shown[p]) delete back[p];
    show(back);
    failToast(e);
  }).finally(() => {
    for (const p of parts) if (lastSave[p] === mine) delete lastSave[p];
    if (--pendingSaves === 0 && reloadAfterSave) { reloadAfterSave = false; void loadSidebarWidgets(); }
  });
}
const save = (side: SidebarWidget[]): void => keep({ side });

/** Change the person's sets and, with `show`, the sidebar's whole list, as one save: neither is ever kept without the other. */
export function saveMySets(sets: MySets, shown?: { items: SidebarWidget[]; one: boolean }): void {
  // Read back as the next load will read it, so the same sets are not taken for changed ones.
  keep({ sets: parseMySets(sets), ...(shown ? { side: shown.items, one: shown.one } : {}) });
}
/** Keep the list of widgets on screen. */
export const saveKept = (kept: KeptWidget[]): void => keep({ kept });
const saveTopbar = (top: SidebarWidget[]): void => keep({ top });
/** Show the sidebar's widgets one at a time, or all of them. */
export const setSidebarStack = (one: boolean): void => keep({ one });
export const addToTopbar = (w: { app: string; widget: string; input?: Record<string, unknown> }) => saveTopbar(addTopbarWidget(topbarWidgets.value, w, chipHere));
export const removeFromTopbar = (id: string) => saveTopbar(topbarWidgets.value.filter((x) => x.id !== id));
/**
 * What was just added at the end goes above the widget Mini put there itself, which nobody asked for. Not once the person has put
 * something of theirs under it: then its place is their choice.
 */
function belowTheirs(before: SidebarWidget[], next: SidebarWidget[]): SidebarWidget[] {
  const at = before.findIndex((w) => w.id === MINIS_OWN), own = before[at], added = next.filter((w) => !before.includes(w));
  if (!own || !added.length || before.slice(at + 1).some(widgetHere)) return next;
  return [...before.slice(0, at), ...added, ...before.slice(at)];
}
export const addToSidebar = (w: { app: string; widget: string; input?: Record<string, unknown>; size?: "s" | "m"; style?: unknown }) => { unfold(WIDGETS_FOLD); const was = sidebarWidgets.value; return save(belowTheirs(was, addSidebarWidget(was, w, SIDEBAR_WIDGETS_MAX, widgetHere))); };
/** Add several at once, as one change (a ready-made set): the ones there already and the ones without room are left out. Returns the ids added. */
export function addAllToSidebar(ws: { app: string; widget: string; size?: "s" | "m" }[]): string[] {
  const before = sidebarWidgets.value;
  const next = ws.reduce((list, w) => addSidebarWidget(list, w, SIDEBAR_WIDGETS_MAX, widgetHere), before);
  if (next === before) return [];
  unfold(WIDGETS_FOLD);
  save(belowTheirs(before, next));
  return next.filter((w) => !before.includes(w)).map((w) => w.id);
}
/** Take out exactly these (the Undo of `addAllToSidebar`); what the person changed since stays. */
export function removeAllFromSidebar(ids: string[]): void {
  const next = sidebarWidgets.value.filter((w) => !ids.includes(w.id));
  if (next.length !== sidebarWidgets.value.length) save(next);
}
export const removeFromSidebar = (id: string) => save(removeSidebarWidget(sidebarWidgets.value, id));
/** The way back of taking one off (widgetsOff.ts). False when there is no room for it now. */
export function putBackInSidebar(w: SidebarWidget, at: number): boolean {
  const next = putWidgetAt(sidebarWidgets.value, w, at, SIDEBAR_WIDGETS_MAX, widgetHere);
  if (next && next !== sidebarWidgets.value) save(next);
  return !!next;
}
export function putBackInTopbar(w: SidebarWidget, at: number): boolean {
  const next = putWidgetAt(topbarWidgets.value, w, at, TOPBAR_WIDGETS_MAX, chipHere);
  if (next && next !== topbarWidgets.value) saveTopbar(next);
  return !!next;
}
export function moveInSidebar(id: string, delta: number) {
  const next = moveShownWidget(sidebarWidgets.value, id, delta, widgetHere);
  if (next !== sidebarWidgets.value) save(next);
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
export interface PlaceRequest { widget: GalleryWidget; /** Home keeps its own (state/homeWidgetsStore.ts). */ target: Exclude<Target, "home">; size: "s" | "m" | "l" | "xl" }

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
  const ref = teamLayoutRef(r.widget.appId, r.widget.widget);
  // Another administrator may add one between the read and the write: it is read again and this one goes after theirs.
  for (let again = 2; ; again--) {
    const cur = await api.portal<{ values?: { layout?: Partial<Layout> } }>(t.account, "GET", path);
    const items = Array.isArray(cur.values?.layout?.items) ? cur.values.layout.items : [];
    if (items.some((i) => (typeof i === "string" ? i : i.widget) === ref)) return;
    try {
      await api.portal(t.account, "PUT", path, { values: { layout: { items: [...items, { widget: ref, size: r.size }] } }, base: { layout: cur.values?.layout ?? null } });
      return;
    } catch (e) { if (!newerValues(e) || !again) throw e; }
  }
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
const WIDGET_CACHE_MAX = 12;
const widgetStatesCache = new Map<string, Record<string, WidgetState>>();
const widgetCtxKey = (c: Parameters<typeof sameContext>[0]) => (c ? `${c.account ?? ""}\0${c.org ?? ""}\0${c.workspace}\0${c.project ?? ""}` : "");
function saveWidgetStatesCache(c: Parameters<typeof sameContext>[0], st: Record<string, WidgetState>) {
  const k = widgetCtxKey(c);
  if (!k) return;
  if (widgetStatesCache.has(k)) widgetStatesCache.delete(k);
  widgetStatesCache.set(k, st);
  while (widgetStatesCache.size > WIDGET_CACHE_MAX) {
    const oldest = widgetStatesCache.keys().next().value;
    if (oldest === undefined) break;
    widgetStatesCache.delete(oldest);
  }
}

export function wireWidgets(): void {
  if (wired) return;
  wired = true;
  let previousContext = contexts.peek()?.active;
  effect(() => {
    const context = contexts.value?.active;
    if (context === previousContext || sameContext(context, previousContext)) return;
    const prev = previousContext;
    previousContext = context;
    untracked(() => {
      if (prev) saveWidgetStatesCache(prev, widgetStates.peek());
      ++contextVersion;
      requests.clear();
      const hit = widgetStatesCache.get(widgetCtxKey(context));
      widgetStates.value = hit ? { ...hit } : {};
      // The host refreshes the widgets of the context they were watched in, so the new one is told too.
      rewatchAll();
    });
  });
  eventTaps.add(widgetNews(readNews));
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
    // The stream is open again, or events were lost: a new host watches nothing yet, and a changed setting may have gone unsaid.
    if (ev.type === "hello" || ev.type === "events.lagged") { rewatchAll(); void loadSidebarWidgets(); }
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
  effect(() => rememberNames([...sidebarWidgets.value, ...topbarWidgets.value], appById.value));
  // A hidden window costs the host nothing: it is told that nothing is on screen, and again what is once the window is shown.
  document.addEventListener("visibilitychange", () => {
    rewatchAll((holder) => !OTHER_WINDOW.has(holder));
    if (document.visibilityState !== "hidden") { const apps = [...missed]; missed.clear(); apps.forEach(readNews); }
  });
  // Nobody reads "Updated 14 min ago" in a hidden window: the clock stops, and moves at once on show if it is behind.
  visibleInterval(() => { widgetNow.value = Date.now(); }, 30_000);
}

export { appById };
