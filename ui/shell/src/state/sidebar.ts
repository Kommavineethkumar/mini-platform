// The core sidebar's state: entries published by apps (`shell.sidebar`, GET /api/v1/sidebar), the layout the person
// picked (per window, with the core setting `sidebar.layout` as the default), folded sections and the chosen pile.
// Pure layout logic lives in sidebarModel.ts.
import { appNameFromId, isMiniAppId } from "@mini/types/appNames";
import { batch, computed, effect, signal } from "@preact/signals";
import { redactSidebarEntry, sidebarRowsPrivate, type MiniEvent } from "@mini/types";
import { api, req } from "../api/client";
import { audienceContext } from "./audience";
import { glanceRow } from "./glanceSafe";
import { glanceAudience } from "./glanceSafeStore";
import { activeWorkspaceId, appById, apps, boot, eventTaps, focused, isRuntimeWindow, layout, peerWindows, readSetting, sessions, sidebarFocused } from "./store";
import { isLayout, keyOf, needsPerson, pinnedRow, type SbEntry, type SidebarLayout } from "./sidebarModel";
import { horizontalTabApps } from "./toolbar";
import { appViewsNow, viewRows, watchUsedViews, type AppViews } from "./viewRows";
import { runsByChat, topPhase, type RunPhase } from "./agentRow";
import { DEFAULT_ROW_SHOW, parseRowShow, sameRowShow, usesTwoEngines, type RowProp, type RowShow } from "./rowFacts";
import { visibleInterval } from "./visibleInterval";
import { labClosedTabs, labKin } from "./labSignals";
import { defaultLens, isLens, type Lens } from "./threadModel";
import { PREVIEW } from "./packPreview";
import { startAskPulse } from "./askPulse";
import { closedAtOf, isClosedRow } from "./sidebarHistory";
import { hydrateTidyOfferMin } from "./tidyOffer";

const store = {
  get<T>(s: Storage | undefined, k: string, d: T): T { try { const v = s?.getItem(k); return v == null ? d : (JSON.parse(v) as T); } catch { return d; } },
  set(s: Storage | undefined, k: string, v: unknown) { try { s?.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const local = typeof localStorage === "undefined" ? undefined : localStorage;
const session = typeof sessionStorage === "undefined" ? undefined : sessionStorage;

// ---------------------------------------------------------------- layout (per window)

const WINDOW_KEY = "mini.sidebar.layout";
const DEFAULT_KEY = "mini.sidebar.layoutDefault";
/** What a window shows when nobody has picked a layout (Thread, with its Day, Stacks and Tabs lenses). Stored choices win. */
export const DEFAULT_LAYOUT: SidebarLayout = "thread";
const windowChoice = store.get<unknown>(session, WINDOW_KEY, null);
/** The layout this window shows. */
export const sidebarLayout = signal<SidebarLayout>(isLayout(windowChoice) ? windowChoice : (store.get<unknown>(local, DEFAULT_KEY, DEFAULT_LAYOUT) as SidebarLayout));
if (!isLayout(sidebarLayout.value)) sidebarLayout.value = DEFAULT_LAYOUT;
/** True once this window picked its own layout: later default changes from elsewhere leave it alone. */
let ownChoice = isLayout(windowChoice);

/**
 * Pick a layout. `scope: "window"` (the sidebar's menu) keeps it for this window and also makes it the default for
 * new windows; `"default"` (Settings › General) sets the default and this window.
 */
export function setSidebarLayout(l: SidebarLayout, scope: "window" | "default" = "window") {
  sidebarLayout.value = l;
  ownChoice = scope === "window";
  store.set(session, WINDOW_KEY, l);
  store.set(local, DEFAULT_KEY, l);
  void api.saveCoreSettings({ "sidebar.layout": l }).catch((e) => console.warn("[mini] could not save sidebar.layout", e));
}

async function readDefault() {
  try {
    const s = await api.coreSettings();
    const v = readSetting<unknown>(s as Record<string, unknown>, "sidebar.layout", null);
    if (isLayout(v)) { store.set(local, DEFAULT_KEY, v); if (!ownChoice) sidebarLayout.value = v; }
    hydrateSidebarPrefs(s as Record<string, unknown>);
  } catch { /* offline: keep the cached default */ }
}

// ---------------------------------------------------------------- a detached window's sidebar

/** What a detached (runtime) window's sidebar lists: only the apps open in that window, or the whole workspace. */
export type DetachedSidebarScope = "app" | "workspace";
const DETACHED_KEY = "mini.sidebar.detachedScope";
const isScope = (v: unknown): v is DetachedSidebarScope => v === "app" || v === "workspace";
function readDetachedScope(): DetachedSidebarScope { const v = store.get<unknown>(local, DETACHED_KEY, "app"); return isScope(v) ? v : "app"; }
export const detachedSidebarScope = signal<DetachedSidebarScope>(readDetachedScope());
export function setDetachedSidebarScope(v: DetachedSidebarScope) {
  detachedSidebarScope.value = v;
  store.set(local, DETACHED_KEY, v);
  void api.saveCoreSettings({ "sidebar.detachedScope": v }).catch((e) => console.warn("[mini] could not save sidebar.detachedScope", e));
}

// ---------------------------------------------------------------- what a row shows

const ROW_SHOW_KEY = "mini.sidebar.rowShow";
/** Which properties rows draw (Settings › Appearance › Sidebar › Row details). One choice for every window and layout. */
export const rowShow = signal<RowShow>(parseRowShow(store.get<unknown>(local, ROW_SHOW_KEY, null)));
function saveRowShow(next: RowShow) {
  if (sameRowShow(next, rowShow.value)) return;
  rowShow.value = next;
  store.set(local, ROW_SHOW_KEY, next);
  void api.saveCoreSettings({ "sidebar.rowShow": next }).catch((e) => console.warn("[mini] could not save sidebar.rowShow", e));
}
/** Show or hide one row property. Nothing happens when it already is that way. */
export function setRowShow(prop: RowProp, on: boolean) { saveRowShow({ ...rowShow.value, [prop]: on }); }
/** Back to what rows show out of the box. */
export function resetRowShow() { saveRowShow(DEFAULT_ROW_SHOW); }

/** Take the sidebar preferences from the core settings (boot, and when they change in another window). */
export function hydrateSidebarPrefs(core?: Record<string, unknown> | null) {
  const v = readSetting<unknown>(core, "sidebar.detachedScope", null);
  if (isScope(v) && v !== detachedSidebarScope.value) { detachedSidebarScope.value = v; store.set(local, DETACHED_KEY, v); }
  // A missing or malformed value leaves the current choice alone; a stored object is completed with the defaults.
  const stored = readSetting<unknown>(core, "sidebar.rowShow", null);
  if (typeof stored === "object" && stored !== null && !Array.isArray(stored)) {
    const next = parseRowShow(stored);
    if (!sameRowShow(next, rowShow.value)) { rowShow.value = next; store.set(local, ROW_SHOW_KEY, next); }
  }
  hydrateTidyOfferMin(core);
}
/** Is the sidebar open in this detached window. Closed at first: a detached window looks like a standalone app. */
export const runtimeSidebarOpen = signal(false);
/** The apps the sidebar is narrowed to (a detached window in "app" scope); null lists the whole workspace. */
export const sidebarAppScope = signal<readonly string[] | null>(null);
export function toggleRuntimeSidebar(force?: boolean) { runtimeSidebarOpen.value = force ?? !runtimeSidebarOpen.value; }

// ---------------------------------------------------------------- entries

export const sidebarEntries = signal<SbEntry[]>([]);
export const sidebarLoaded = signal(false);
/** Views closed in this window. One that was at work cannot say it stopped, so its row is not drawn as at work any more. */
export const endedViews = signal<ReadonlySet<string>>(new Set());
/** Optimistic changes until the app republishes: hidden (closed) entries and snooze times. */
const hidden = signal<ReadonlySet<string>>(new Set());
// An unrelated app can publish while the Browser is still processing a close.
const closing = new Map<string, { timeout: ReturnType<typeof setTimeout>; openedAt?: number }>();
const snoozed = signal<Record<string, number>>({});
const snoozing = new Map<string, ReturnType<typeof setTimeout>>();
/** An app has this long to put a snoozed row where it goes (as long as it has to answer, frame/sidebar/commands.ts). */
export const SNOOZE_ANSWER_MS = 5000;
/** Rows whose snooze is told by the app now, refused, or gone with the row. */
function unsnooze(keys: readonly string[]) {
  const had = keys.filter((k) => k in snoozed.peek());
  for (const k of keys) { clearTimeout(snoozing.get(k)); snoozing.delete(k); }
  if (had.length) snoozed.value = Object.fromEntries(Object.entries(snoozed.peek()).filter(([k]) => !had.includes(k)));
}
/** The rows are new, whoever's word they are: a snooze its app has not got to yet stays as the person left it. */
function settleSnoozes(rows: readonly SbEntry[]) {
  const waiting = new Set(Object.keys(snoozed.peek()));
  if (!waiting.size) return;
  for (const e of rows) if (!e.snoozedUntil) waiting.delete(keyOf(e));
  unsnooze([...waiting]);
}

let seq = 0;
let rowsWorkspace: string | undefined;
let hasSnapshot = false;
const SIDEBAR_CACHE_MAX = 12;
const sidebarCache = new Map<string, SbEntry[]>();
function rememberSidebar(workspace: string | undefined, rows: SbEntry[]) {
  if (!workspace) return;
  if (sidebarCache.has(workspace)) sidebarCache.delete(workspace);
  sidebarCache.set(workspace, rows);
  while (sidebarCache.size > SIDEBAR_CACHE_MAX) {
    const oldest = sidebarCache.keys().next().value;
    if (oldest === undefined) break;
    sidebarCache.delete(oldest);
  }
}
export async function refreshSidebar() {
  const my = ++seq;
  hasSnapshot = false;
  const workspace = activeWorkspaceId.peek();
  // A pack preview draws fixtures and asks the host for nothing (api/client.ts): there is nothing to load, and nothing to warn about.
  if (PREVIEW) { sidebarLoaded.value = true; return; }
  try {
    const body = await req<{ entries?: SbEntry[] }>("GET", "/api/v1/sidebar?context=current");
    if (my !== seq || workspace !== activeWorkspaceId.peek()) return;
    rowsWorkspace = workspace;
    hasSnapshot = Array.isArray(body.entries);
    const next = Array.isArray(body.entries) ? body.entries : [];
    if (hasSnapshot) rememberSidebar(workspace, next);
    if (closing.size) {
      // Close and reopen can share one publication. The restored tab reuses its ID.
      const present = new Map<string, SbEntry>();
      for (const entry of next) present.set(keyOf(entry), entry);
      for (const [key, { timeout, openedAt }] of closing) {
        const current = present.get(key);
        if (current && (openedAt == null || current.openedAt == null || current.openedAt <= openedAt)) continue;
        clearTimeout(timeout);
        closing.delete(key);
      }
    }
    batch(() => {
      sidebarEntries.value = next;
      if (hidden.peek().size) hidden.value = new Set(closing.keys());
      settleSnoozes(next);
    });
  } catch (e) {
    if (my === seq) console.warn("[mini] could not load sidebar entries", e);
  } finally {
    if (my === seq && workspace === activeWorkspaceId.peek()) sidebarLoaded.value = true;
  }
}

/** Are the rows this window has those of the workspace in front? */
const rowsAreHere = () => rowsWorkspace === activeWorkspaceId.peek();
/**
 * The rows the launcher's search may read: of the workspace in front, of apps that are on, and never a private one or any while
 * Mini is locked. All apps' rows, also where the sidebar itself is narrowed to the apps of its window.
 */
export function searchRows(): SbEntry[] {
  if (!rowsAreHere() || audienceContext.peek().locked) return [];
  const on = appById.peek(), gone = hidden.peek();
  return sidebarEntries.peek().filter((e) => {
    const app = on.get(e.appId);
    return !!app?.enabled && !gone.has(keyOf(e)) && !e.redacted && !(e.private ?? isManifestPrivate(app.manifest));
  });
}
/**
 * The same rows, read from the host first where this window does not follow their changes: the floating launcher, which hears no
 * events, and a window whose sidebar was never shown. Null when they could not be read and
 * while Mini is locked.
 */
export async function freshSearchRows(): Promise<SbEntry[] | null> {
  const ready = () => hasSnapshot && rowsAreHere();
  if (!wired || !ready()) {
    const mine = seq + 1;
    await refreshSidebar();
    // A newer read took over from this one: its answer is the one to wait for.
    if (!ready() && seq !== mine) await refreshSidebar();
  }
  return ready() && !audienceContext.peek().locked ? searchRows() : null;
}

/** How long entries that came with the first load stand in for the first `GET /api/v1/sidebar`. */
const SEED_FRESH_MS = 10_000;
let seeded: { workspace: string; at: number } | null = null;
/**
 * The entries `GET /api/v1/bootstrap` carried for `workspace` (the host's active one), in the shape of `GET /api/v1/sidebar`.
 * The read that follows the shell becoming ready is skipped while they are fresh and that workspace is still the active one. The
 * sidebar may be mounted later than that (it is closed or hidden), and until then nothing follows the changes: one that is heard
 * meanwhile makes them stale.
 */
export function seedSidebar(body: { entries?: unknown }, workspace: string) {
  seeded = { workspace, at: Date.now() };
  if (!wired) eventTaps.add(seedChanged);
  resetRows(workspace, Array.isArray(body.entries) ? body.entries as SbEntry[] : []);
}

function seedChanged(ev: MiniEvent) {
  if (ev.type === "events.lagged" || (ev.type === "sidebar.changed" && (typeof ev.workspace !== "string" || ev.workspace === seeded?.workspace))) seeded = null;
}

function resetRows(workspace: string | undefined, rows?: SbEntry[]) {
  if (rowsWorkspace && hasSnapshot && rowsWorkspace !== workspace) {
    rememberSidebar(rowsWorkspace, sidebarEntries.peek());
  }
  ++seq; // Invalidate older requests, even when switching away and back.
  rowsWorkspace = workspace;
  hasSnapshot = rows !== undefined;
  if (rows !== undefined) rememberSidebar(workspace, rows);
  const cached = rows === undefined && workspace ? sidebarCache.get(workspace) : undefined;
  for (const { timeout } of closing.values()) clearTimeout(timeout);
  closing.clear();
  batch(() => {
    sidebarEntries.value = rows ?? cached ?? [];
    hidden.value = new Set();
    unsnooze([...snoozing.keys()]);
    sidebarLoaded.value = hasSnapshot || cached !== undefined;
  });
}
/** True once, for the first read after a seed that still describes `workspace`. */
function takeSeed(workspace: string | undefined): boolean {
  const s = seeded;
  seeded = null;
  // A window of its own is opened as a tab moves into it, so its rows may tell of the tab before the move was heard of at all.
  return !!s && !isRuntimeWindow && s.workspace === workspace && Date.now() - s.at < SEED_FRESH_MS;
}

/** Running PTYs from GET /sessions, for apps that do not publish their own session entries (older Terminal). */
const ptySessions = computed<SbEntry[]>(() => {
  const publishing = new Set(sidebarEntries.value.filter((e) => e.kind === "session").map((e) => e.appId));
  return sessions.value
    .filter((s) => !publishing.has(s.appId))
    .map((s) => ({ appId: s.appId, id: `pty:${s.id}`, kind: "session" as const, title: s.title, subtitle: s.cwd, openedAt: s.startedAt, state: { active: false } }));
});

const manifestPrivateCache = new WeakMap<object, boolean>();
function isManifestPrivate(manifest: object): boolean {
  let v = manifestPrivateCache.get(manifest);
  if (v === undefined) {
    v = sidebarRowsPrivate(manifest as Parameters<typeof sidebarRowsPrivate>[0]);
    manifestPrivateCache.set(manifest, v);
  }
  return v;
}

/**
 * A row as the views on screen show it. An app's views publish one list between them, so `active` is what the last one to publish
 * shows; with every view on screen saying what it shows, that decides instead. A row with no view of its own (a chat, a session)
 * takes the one of several panes that shows it, so the pane map, the row's menu and a press on it find the right pane.
 */
function asShown(e: SbEntry, v: AppViews | undefined): SbEntry {
  if (!v) return e;
  const by = v.by.get(e.id);
  const active = !!by || (!v.sure && !!e.state?.active);
  const owner = by && v.count > 1 && !e.ownerInstance ? by : undefined;
  if (active === !!e.state?.active && !owner) return e;
  return { ...e, state: { ...e.state, active }, ...(owner ? { ownerInstance: owner } : {}) };
}

/** The hidden views with an open item (joined, so it is the same value, and the list below is not built again, until one of them comes or goes). */
const waitingViews = computed(() => {
  const owners = new Set<string>();
  for (const e of sidebarEntries.value) if (e.kind === "item" && e.state?.active && e.ownerInstance) owners.add(e.ownerInstance);
  if (owners.size) for (const i of layout.value.items) owners.delete(i.id);
  return [...owners].join("\n");
});

/**
 * What the layouts draw (`entries`, below, and `closedRows`): published entries (minus optimistic changes) of enabled apps, plus PTY sessions, **after** the privacy step:
 * while Mini is locked or Presenting (and under the org's ceilings) a private row becomes a neutral placeholder ("Private item") and
 * a hidden one is dropped. A row is private when it says `private: true`, or says nothing and its app declared
 * `shell.sidebar` `privacy: "private"`. The one function is `redactSidebarEntry` (`@mini/types`), shared with the Rust contract.
 * With Glance-safe on, `glanceRow` (state/glanceSafe.ts) then takes details off every row for the audience of the moment.
 */
const published = computed<SbEntry[]>(() => {
  const on = appById.value;
  const h = hidden.value, z = snoozed.value;
  const hasH = h.size > 0;
  const hasZ = Object.keys(z).length > 0;
  const ctx = audienceContext.value;
  const glance = glanceAudience.value;
  const only = sidebarAppScope.value;
  const kinOn = labKin.value;
  // App-published active means active within that app, not the focused shell view.
  const f = focused.value;
  const focusedAppId = f?.appId;
  const focusedId = f?.id;
  const views = appViewsNow.value;
  const said = focusedId ? viewRows.value.get(focusedId) : undefined;
  const ended = endedViews.value;
  const here = ended.size ? new Set(layout.value.items.map((i) => i.id)) : ended;
  const waiting = new Set(waitingViews.value.split("\n"));
  const out: SbEntry[] = [];
  const process = (list: readonly SbEntry[]) => {
    for (const e0 of list) {
      const app = on.get(e0.appId);
      if (!app?.enabled || (only && !only.includes(e0.appId))) continue;
      const k = (hasH || hasZ) ? keyOf(e0) : "";
      if (hasH && h.has(k)) continue;
      // Kin (Labs): rows an app adds only to show what a chat found exist for the kin view, so they wait for the switch.
      if (!kinOn && kinOnlyRow(e0)) continue;
      const snoozeAt = hasZ ? z[k] : undefined;
      let e = asShown(snoozeAt ? { ...e0, snoozedUntil: snoozeAt } : e0, views.get(e0.appId));
      // Open in a view that waits hidden: that view says `active`, but nothing on screen shows it, so a fold may take the row.
      if (e.kind === "item" && e.state?.active && e.ownerInstance && waiting.has(e.ownerInstance)) e = { ...e, state: { ...e.state, active: false } };
      if (e.state?.loading && e.ownerInstance && ended.has(e.ownerInstance) && !here.has(e.ownerInstance)) e = { ...e, subtitle: undefined, state: { ...e.state, loading: false } };
      const r = redactSidebarEntry(e, isManifestPrivate(app.manifest), ctx);
      if (r.level !== "hidden" && r.entry) {
        const entry = r.entry;
        const isSelected = !!(entry.state?.active && entry.appId === focusedAppId
          && (said !== undefined ? said === e.id : !entry.ownerInstance || entry.ownerInstance === focusedId));
        let shown: SbEntry;
        if (isSelected) {
          shown = entry.selected === true ? entry : { ...entry, selected: true };
        } else if (entry.selected !== undefined) {
          const { selected: _selected, ...row } = entry;
          shown = row;
        } else {
          shown = entry;
        }
        // Glance-safe (Labs): beside, sharing or away, a row loses its details, and in the quieter two its title becomes the site or kind.
        out.push(glance === "you" ? shown : glanceRow(shown, glance));
      }
    }
  };
  process(sidebarEntries.value);
  const ptys = ptySessions.value;
  if (ptys.length) process(ptys);
  return out;
});
/**
 * The open entries used for activity, permissions and commands. Today's closed tabs (`closed:` rows, flows TAB-33 and TAB-11) are not on it: they are
 * in `closedRows`, for the Earlier fold and the time ribbon, so no lens, count, Tidy or other reader takes one for an open tab.
 */
export const entries = computed<SbEntry[]>(() => published.value.filter(e => !isClosedRow(e)));

/** The run each chat's row carries as its mark (state/agentRow.ts), by the chat's key. */
export const chatRuns = computed(() => runsByChat(entries.value));
/** How each app's runs stand (state/agentRow.ts `topPhase`), also for one that goes on with no view of it open here. */
export const appRuns = computed<ReadonlyMap<string, RunPhase>>(() => {
  const by = new Map<string, SbEntry[]>();
  for (const run of chatRuns.value.values()) by.set(run.appId, [...(by.get(run.appId) ?? []), run]);
  const out = new Map<string, RunPhase>();
  for (const [appId, runs] of by) { const p = topPhase(runs); if (p) out.set(appId, p); }
  return out;
});

/** The open Browser tabs use two or more engines: only then does a row carry the engine's dot (state/rowFacts.ts). */
export const enginesMixed = computed(() => usesTwoEngines(entries.value));

/**
 * Rows (`keyOf`) that were there only because something was open in an app the person closed (state/openApps.ts): a file, a PDF, a page.
 * They leave the sidebar with the app and are back when it is; the app keeps them, and the search still finds them.
 */
export const putAway = signal<ReadonlySet<string>>(new Set());
/** Is the row there only because the thing is open? Its app gave it a × (CONTRACT § 3.4), and it is not pinned, at work or waiting. */
export const onlyOpenRow = (e: SbEntry): boolean =>
  e.kind === "item" && !!e.actions?.some((a) => a.id === "close") && !pinnedRow(e) && !e.pinned && !needsPerson({ ...e, selected: false, state: { ...e.state, active: false } });

/** Changing tab placement must never look like a tab closing to activity or permission tracking. */
export const sidebarLayoutEntries = computed(() => {
  const horizontal = horizontalTabApps.value, away = putAway.value, all = listedOnce(entries.value, sidebarLayout.value);
  if (!horizontal.size && !away.size) return all;
  // An app closed here may still be open in a window of its own.
  const elsewhere = new Set(away.size ? peerWindows.value.flatMap((p) => p.views.map((v) => v.appId)) : []);
  const list = all.filter((e) => (e.kind !== "tab" || !horizontal.has(e.appId)) && !(away.has(keyOf(e)) && !elsewhere.has(e.appId) && onlyOpenRow(e)));
  return list.length === all.length ? all : list;
});
/**
 * Today's closed tabs as the Browser published them, after the same privacy step as the live list. Empty while the
 * "Closed tabs in the sidebar" lab is off (labs.closedtabs, the default): then no layout lists them, the ribbon counts none
 * and a past hour offers no Restore or Reopen this hour, even if a Browser that has not heard the switch yet still sends some.
 */
export const closedRows = computed<SbEntry[]>(() => (labClosedTabs.value ? published.value.filter(isClosedRow) : []));

/**
 * What a chat made and its own app lists too (a note) stands once in a plain list: as the app's own row. Rooms draws the links,
 * so there it stays under its chat as well.
 */
export function listedOnce(list: SbEntry[], layout: SidebarLayout): SbEntry[] {
  if (layout === "rooms" || !list.some(kinOnlyRow)) return list;
  const own = new Set(list.flatMap((e) => (e.kind === "item" && !kinOnlyRow(e) ? [e.title] : [])));
  const once = list.filter((e) => !kinOnlyRow(e) || !own.has(e.title));
  return once.length === list.length ? list : once;
}

/** A row that exists only as a kin link: an Agent run's item (id `found:…`) whose links are all `found` or `made`. */
export function kinOnlyRow(e: SbEntry): boolean {
  return e.id.startsWith("found:") && !!e.from?.length && e.from.every((l) => l.rel === "found" || l.rel === "made");
}

export function hideOptimistically(e: SbEntry) {
  const key = keyOf(e);
  hidden.value = new Set([...hidden.value, key]);
  if (e.kind !== "tab") return;
  clearTimeout(closing.get(key)?.timeout);
  // Let a rejected or lost close become visible again even without a host event.
  const timeout = setTimeout(() => {
    closing.delete(key);
    const next = new Set(hidden.peek());
    next.delete(key);
    hidden.value = next;
  }, 1500);
  closing.set(key, { timeout, openedAt: e.openedAt });
}
/** The app kept the row ("Stop the command and close?"): it is back at once, not with the app's next word on its rows. */
export function showKept(e: SbEntry) {
  const key = keyOf(e);
  clearTimeout(closing.get(key)?.timeout);
  closing.delete(key);
  if (!hidden.peek().has(key)) return;
  const next = new Set(hidden.peek());
  next.delete(key);
  hidden.value = next;
}
export function snoozeOptimistically(e: SbEntry, until: number) {
  const key = keyOf(e);
  clearTimeout(snoozing.get(key));
  snoozing.set(key, setTimeout(() => unsnooze([key]), SNOOZE_ANSWER_MS));
  snoozed.value = { ...snoozed.value, [key]: until };
}
export const isSynthetic = (e: SbEntry) => e.id.startsWith("pty:") && !sidebarEntries.value.some((x) => x.appId === e.appId && x.id === e.id);

// ---------------------------------------------------------------- lens (per app)

const LENS_KEY = "mini.sidebar.lensByApp";
/** The key for "no app in front" (a core page is focused, or nothing is open). */
const ANY_APP = "*";
const lensKey = (appId: string | null | undefined) => appId || ANY_APP;
function readLenses(): Record<string, Lens> {
  const raw = store.get<unknown>(local, LENS_KEY, {});
  const out: Record<string, Lens> = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) for (const [k, v] of Object.entries(raw)) if (isLens(v)) out[k] = v;
  return out;
}
/** The lens (Day, Stacks, Tabs) the person picked for each app. An app without a choice follows `defaultLens`. */
export const lensByApp = signal<Record<string, Lens>>(readLenses());
/** How long an app that comes to the front may still change the view its entries suggest: it has just opened and is filling its list. */
export const LENS_SETTLE_MS = 2000;
/** The app in front, since when, and the view Mini chose for it. */
let stay: { front: string; since: number; lens?: Lens } | null = null;
/** The stay of the app in front. An app that comes to the front, also for the second time, starts a new one. */
function stayNow() {
  const front = `${activeWorkspaceId.value}/${sidebarFocused.value?.appId ?? ""}`;
  if (stay?.front !== front) stay = { front, since: Date.now() };
  return stay;
}
/**
 * What an app's entries suggest. For the app in front it is chosen once and then kept until another app comes to the front: a row
 * that arrives by itself (a routine that ran) must not turn the whole list into another one under the person's eyes.
 */
function autoLens(appId: string | null | undefined): Lens {
  const lens = defaultLens(appId, sidebarLayoutEntries.value), at = stayNow();
  if (!appId || !sidebarLoaded.value || appId !== sidebarFocused.value?.appId) return lens;
  if (!at.lens || Date.now() - at.since < LENS_SETTLE_MS) at.lens = lens;
  return at.lens;
}
/** The lens for an app: the person's choice, else what its entries suggest. Reads signals, so a component using it follows both. */
export function lensFor(appId: string | null | undefined): Lens {
  return lensByApp.value[lensKey(appId)] ?? (appId && horizontalTabApps.value.has(appId) ? "day" : autoLens(appId));
}
/** True while the lens is the app's own default ("auto"): the person has not picked one for it. */
export const lensIsAuto = (appId: string | null | undefined) => lensByApp.value[lensKey(appId)] === undefined;
/** Keep a lens for an app; `null` goes back to auto. */
export function setLens(appId: string | null | undefined, lens: Lens | null) {
  const next = { ...lensByApp.value };
  if (lens === null) delete next[lensKey(appId)]; else next[lensKey(appId)] = lens;
  lensByApp.value = next;
  store.set(local, LENS_KEY, next);
}

// ---------------------------------------------------------------- folded sections, chosen pile, clock

const FOLD_KEY = "mini.sidebar.folded";
/** Section and folder keys the person folded (Arc) or unfolded (Day's earlier hours, "Earlier today"). */
export const folded = signal<ReadonlySet<string>>(new Set(store.get<string[]>(local, FOLD_KEY, ["earlier", "day:folded"])));
export function toggleFold(key: string) {
  const s = new Set(folded.value);
  if (s.has(key)) s.delete(key); else s.add(key);
  folded.value = s;
  store.set(local, FOLD_KEY, [...s]);
}

/** The key the widgets block folds under (frame/sidebar/Widgets.tsx). */
export const WIDGETS_FOLD = "widgets";
/** Unfold a section, so what was just put in it is seen. */
export function unfold(key: string) { if (folded.peek().has(key)) toggleFold(key); }
/** Put several folds as they should be at once, whatever they were. */
export function setFolds(keys: Readonly<Record<string, boolean>>) {
  const s = new Set(folded.peek());
  for (const [key, on] of Object.entries(keys)) if (on) s.add(key); else s.delete(key);
  if (s.size === folded.peek().size && [...s].every((k) => folded.peek().has(k))) return;
  folded.value = s;
  store.set(local, FOLD_KEY, [...s]);
}

const pileKey = () => `mini.sidebar.pile.${activeWorkspaceId.value}`;
export const chosenPile = signal<string | null>(null);
export function choosePile(id: string | null) { chosenPile.value = id; store.set(local, pileKey(), id); }

/** Minute clock for the Now line and the fold cut-off. */
export const now = signal(Date.now());

/** Display name of an app. */
export const appName = (appId: string) => appById.value.get(appId)?.manifest.name ?? (isMiniAppId(appId) ? appNameFromId(appId) : appId.split(".").pop() ?? appId);

// ---------------------------------------------------------------- wiring

let wired = false;
let reading = false;
let pending = false;
// Coalesce one event burst, then allow at most one trailing read during a slow request.
function soon() {
  if (pending) return;
  pending = true;
  if (reading) return;
  reading = true;
  setTimeout(async () => {
    do {
      pending = false;
      await refreshSidebar();
    } while (pending);
    reading = false;
  }, 0);
}

/** Apply an inline `sidebar.changed` delta (`op: "upsert" | "change" | "remove" | "set"`) directly in O(delta) without an HTTP refetch. */
function applySidebarDelta(ev: MiniEvent): boolean {
  if (!hasSnapshot || rowsWorkspace !== activeWorkspaceId.peek() || reading || pending) return false;
  const appId = typeof ev.appId === "string" ? ev.appId : "";
  const op = typeof ev.op === "string" ? ev.op : "";
  if (!appId || (op !== "upsert" && op !== "change" && op !== "remove" && op !== "set")) return false;
  const cur = sidebarEntries.peek();
  let next: SbEntry[];
  const clearedClosing: string[] = [];
  /** The app took out a row this window had already hidden. */
  const settleClose = (k: string) => {
    const c = closing.get(k);
    if (c) { clearTimeout(c.timeout); closing.delete(k); clearedClosing.push(k); }
  };

  if (op === "upsert" || op === "change") {
    const incoming = Array.isArray(ev.entries) ? (ev.entries as SbEntry[]) : null;
    if (!incoming) return false;
    // `change` also says which rows went (`ids`) and which only moved (`places`, id -> new `order`), all in one drawing.
    const places = (op === "change" ? ev.places : undefined) as Record<string, number> | undefined;
    const gone = new Set(op === "change" && Array.isArray(ev.ids) ? ev.ids as string[] : []);
    next = gone.size ? cur.filter((e) => e.appId !== appId || !gone.has(e.id)) : cur.slice();
    const index = new Map<string, number>();
    let lastAppIdx = -1;
    for (let i = 0; i < next.length; i++) {
      const e = next[i];
      if (e?.appId === appId) {
        index.set(e.id, i);
        lastAppIdx = i;
      }
    }
    for (const [id, order] of Object.entries(places ?? {})) {
      const i = index.get(id), was = i === undefined ? undefined : next[i];
      // This window missed the row: read the list.
      if (i === undefined || !was) return false;
      next[i] = { ...was, order };
    }
    for (const id of gone) settleClose(keyOf({ appId, id }));
    const appended: SbEntry[] = [];
    for (const entry of incoming) {
      const existing = index.get(entry.id);
      if (existing !== undefined) {
        next[existing] = entry;
      } else {
        appended.push(entry);
      }
      if (closing.size) {
        const k = keyOf(entry);
        const c = closing.get(k);
        if (c && c.openedAt != null && entry.openedAt != null && entry.openedAt > c.openedAt) {
          clearTimeout(c.timeout);
          closing.delete(k);
          clearedClosing.push(k);
        }
      }
    }
    if (appended.length) {
      if (lastAppIdx >= 0) next.splice(lastAppIdx + 1, 0, ...appended);
      else next.push(...appended);
    }
  } else if (op === "remove") {
    const ids = Array.isArray(ev.ids) ? (ev.ids as string[]) : null;
    if (!ids) return false;
    const drop = new Set(ids);
    next = [];
    for (const e of cur) {
      if (e.appId === appId && drop.has(e.id)) {
        settleClose(keyOf(e));
        continue;
      }
      next.push(e);
    }
  } else {
    const incoming = Array.isArray(ev.entries) ? (ev.entries as SbEntry[]) : null;
    if (!incoming) return false;
    next = [];
    let inserted = false;
    for (const e of cur) {
      if (e.appId === appId) {
        if (!inserted) {
          for (const entry of incoming) next.push(entry);
          inserted = true;
        }
        continue;
      }
      next.push(e);
    }
    if (!inserted) {
      for (const entry of incoming) next.push(entry);
    }
    if (closing.size) {
      const present = new Map<string, SbEntry>();
      for (const entry of incoming) present.set(keyOf(entry), entry);
      const prefix = keyOf({ appId, id: "" });
      for (const [k, { timeout, openedAt }] of closing) {
        if (!k.startsWith(prefix)) continue;
        const current = present.get(k);
        if (current && (openedAt == null || current.openedAt == null || current.openedAt <= openedAt)) continue;
        clearTimeout(timeout);
        closing.delete(k);
        clearedClosing.push(k);
      }
    }
  }

  ++seq;
  batch(() => {
    sidebarEntries.value = next;
    if (clearedClosing.length || (hidden.peek().size && !closing.size)) {
      hidden.value = new Set(closing.keys());
    }
    settleSnoozes(next);
  });
  return true;
}

/** Start listening (called once by the Sidebar component). */
export function wireSidebar() {
  if (wired) return;
  wired = true;
  eventTaps.delete(seedChanged);
  watchUsedViews();
  // Labs, Ask from where it asked: a permission card waiting in a background tab is announced once (state/askPulse.ts).
  startAskPulse(entries);
  eventTaps.add((ev: MiniEvent) => {
    if (ev.type === "sidebar.changed") {
      const ws = typeof ev.workspace === "string" ? ev.workspace : undefined;
      if (!ws || ws === activeWorkspaceId.value) {
        if (!ws || !applySidebarDelta(ev)) soon();
      }
    } else if (ev.type === "settings.changed") {
      const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
      if (!keys.length || keys.includes("sidebar.layout") || keys.includes("sidebar.detachedScope") || keys.includes("sidebar.rowShow") || keys.includes("sidebar.tidyOfferMin")) void readDefault();
    } else if (ev.type === "events.lagged") soon();
  });
  // Refetch when the workspace or the set of apps changes (and once the shell is ready).
  effect(() => {
    if (boot.value.state !== "ready") return;
    const workspace = activeWorkspaceId.value;
    void apps.value;
    if (rowsWorkspace !== workspace) resetRows(workspace);
    chosenPile.value = store.get<string | null>(local, pileKey(), null);
    // The first load may have brought this workspace's entries with it (`seedSidebar`); every later run reads them.
    if (!takeSeed(workspace)) soon();
  });
  void readDefault();
  // An app that came to the front while the sidebar was hidden ends the stay of the one before it all the same (`lensFor`).
  effect(() => { stayNow(); });
  // The coarse clock may still predate a tab that just closed. Catch up when that
  // row arrives so Earlier can offer Reopen now. Never advance to an app's future time.
  effect(() => {
    const rows = closedRows.value;
    if (!rows.length) return;
    const last = now.peek(), current = Date.now();
    if (rows.some((row) => closedAtOf(row) > last && closedAtOf(row) <= current)) now.value = current;
  });
  // Both clocks pause while the window is hidden. The first catches up as soon as it is shown, so an entry whose snooze
  // ended meanwhile is back at once even when the second's one-minute look-back has passed it.
  visibleInterval(() => { now.value = Date.now(); }, 30_000);
  // Snoozed entries come back on time even if the app does not republish.
  visibleInterval(() => {
    const t = Date.now();
    if (sidebarEntries.value.some((e) => e.snoozedUntil && e.snoozedUntil <= t && e.snoozedUntil > t - 60_000)) now.value = t;
  }, 15_000);
}
