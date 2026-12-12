// The core sidebar's state: entries published by apps (`shell.sidebar`, GET /api/v1/sidebar), the layout the person
// picked (per window, with the core setting `sidebar.layout` as the default), folded sections and the chosen pile.
// Pure layout logic lives in sidebarModel.ts.
import { batch, computed, effect, signal } from "@preact/signals";
import { redactSidebarEntry, sidebarRowsPrivate, type MiniEvent } from "@mini/types";
import { api, req } from "../api/client";
import { audienceContext } from "./audience";
import { glanceRow } from "./glanceSafe";
import { glanceAudience } from "./glanceSafeStore";
import { activeWorkspaceId, appById, apps, boot, eventTaps, focused, readSetting, sessions } from "./store";
import { isLayout, keyOf, type SbEntry, type SidebarLayout } from "./sidebarModel";
import { horizontalTabApps } from "./toolbar";
import { DEFAULT_ROW_SHOW, parseRowShow, sameRowShow, type RowProp, type RowShow } from "./rowFacts";
import { visibleInterval } from "./visibleInterval";
import { labClosedTabs, labKin } from "./labSignals";
import { defaultLens, isLens, type Lens } from "./threadModel";
import { PREVIEW } from "./packPreview";
import { startAskPulse } from "./askPulse";
import { isClosedRow } from "./sidebarHistory";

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
}
/** Is the sidebar open in this detached window. Closed at first: a detached window looks like a standalone app. */
export const runtimeSidebarOpen = signal(false);
/** The apps the sidebar is narrowed to (a detached window in "app" scope); null lists the whole workspace. */
export const sidebarAppScope = signal<readonly string[] | null>(null);
export function toggleRuntimeSidebar(force?: boolean) { runtimeSidebarOpen.value = force ?? !runtimeSidebarOpen.value; }

// ---------------------------------------------------------------- entries

export const sidebarEntries = signal<SbEntry[]>([]);
export const sidebarLoaded = signal(false);
/** Optimistic changes until the app republishes: hidden (closed) entries and snooze times. */
const hidden = signal<ReadonlySet<string>>(new Set());
// An unrelated app can publish while the Browser is still processing a close.
const closing = new Map<string, { timeout: ReturnType<typeof setTimeout>; openedAt?: number }>();
const snoozed = signal<Record<string, number>>({});

let seq = 0;
export async function refreshSidebar() {
  const my = ++seq;
  const workspace = activeWorkspaceId.peek();
  // A pack preview draws fixtures and asks the host for nothing (api/client.ts): there is nothing to load, and nothing to warn about.
  if (PREVIEW) { sidebarLoaded.value = true; return; }
  try {
    const body = await req<{ entries?: SbEntry[] }>("GET", "/api/v1/sidebar?context=current");
    if (my !== seq || workspace !== activeWorkspaceId.peek()) return;
    const next = Array.isArray(body.entries) ? body.entries : [];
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
      if (Object.keys(snoozed.peek()).length) snoozed.value = {};
    });
  } catch (e) {
    if (my === seq) console.warn("[mini] could not load sidebar entries", e);
  } finally {
    if (my === seq && workspace === activeWorkspaceId.peek()) sidebarLoaded.value = true;
  }
}

/** How long entries that came with the first load stand in for the first `GET /api/v1/sidebar`. */
const SEED_FRESH_MS = 10_000;
let seeded: { workspace: string; at: number } | null = null;
/**
 * The entries `GET /api/v1/bootstrap` carried for `workspace` (the host's active one), in the shape of `GET /api/v1/sidebar`.
 * The read that follows the shell becoming ready is skipped while they are fresh and that workspace is still the active one.
 */
export function seedSidebar(body: { entries?: unknown }, workspace: string) {
  ++seq; // a read already in flight is older than this
  for (const { timeout } of closing.values()) clearTimeout(timeout);
  closing.clear();
  sidebarEntries.value = Array.isArray(body.entries) ? (body.entries as SbEntry[]) : [];
  hidden.value = new Set();
  snoozed.value = {};
  sidebarLoaded.value = true;
  seeded = { workspace, at: Date.now() };
}
/** True once, for the first read after a seed that still describes `workspace`. */
function takeSeed(workspace: string | undefined): boolean {
  const s = seeded;
  seeded = null;
  return !!s && s.workspace === workspace && Date.now() - s.at < SEED_FRESH_MS;
}

/** Running PTYs from GET /sessions, for apps that do not publish their own session entries (older Terminal). */
const ptySessions = computed<SbEntry[]>(() => {
  const publishing = new Set(sidebarEntries.value.filter((e) => e.kind === "session").map((e) => e.appId));
  return sessions.value
    .filter((s) => !publishing.has(s.appId))
    .map((s) => ({ appId: s.appId, id: `pty:${s.id}`, kind: "session" as const, title: s.title, subtitle: s.cwd, openedAt: s.startedAt, state: { active: false } }));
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
  const ctx = audienceContext.value;
  const glance = glanceAudience.value;
  const only = sidebarAppScope.value;
  // App-published active means active within that app, not the focused shell view.
  const focusedAppId = focused.value?.appId;
  const out: SbEntry[] = [];
  for (const e0 of [...sidebarEntries.value, ...ptySessions.value]) {
    const app = on.get(e0.appId);
    if (!app?.enabled || h.has(keyOf(e0)) || (only && !only.includes(e0.appId))) continue;
    // Kin (Labs): rows an app adds only to show what a chat found exist for the kin view, so they wait for the switch.
    if (!labKin.value && kinOnlyRow(e0)) continue;
    const e = z[keyOf(e0)] ? { ...e0, snoozedUntil: z[keyOf(e0)] } : e0;
    const r = redactSidebarEntry(e, sidebarRowsPrivate(app.manifest), ctx);
    if (r.level !== "hidden" && r.entry) {
      const { selected: _selected, ...row } = r.entry;
      const shown = row.state?.active && row.appId === focusedAppId && (!row.ownerInstance || row.ownerInstance === focused.value?.id) ? { ...row, selected: true } : row;
      // Glance-safe (Labs): beside, sharing or away, a row loses its details, and in the quieter two its title becomes the site or kind.
      out.push(glanceRow(shown, glance));
    }
  }
  return out;
});
/**
 * The open entries used for activity, permissions and commands. Today's closed tabs (`closed:` rows, flows TAB-33 and TAB-11) are not on it: they are
 * in `closedRows`, for the Earlier fold and the time ribbon, so no lens, count, Tidy or other reader takes one for an open tab.
 */
export const entries = computed<SbEntry[]>(() => published.value.filter(e => !isClosedRow(e)));

/** Changing tab placement must never look like a tab closing to activity or permission tracking. */
export const sidebarLayoutEntries = computed(() => {
  const horizontal = horizontalTabApps.value;
  return horizontal.size ? entries.value.filter(e => e.kind !== "tab" || !horizontal.has(e.appId)) : entries.value;
});
/**
 * Today's closed tabs as the Browser published them, after the same privacy step as the live list. Empty while the
 * "Closed tabs in the sidebar" lab is off (labs.closedtabs, the default): then no layout lists them, the ribbon counts none
 * and a past hour offers no Restore or Reopen this hour, even if a Browser that has not heard the switch yet still sends some.
 */
export const closedRows = computed<SbEntry[]>(() => (labClosedTabs.value ? published.value.filter(isClosedRow) : []));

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
export function snoozeOptimistically(e: SbEntry, until: number) { snoozed.value = { ...snoozed.value, [keyOf(e)]: until }; }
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
/** The lens for an app: the person's choice, else what its entries suggest. Reads signals, so a component using it follows both. */
export function lensFor(appId: string | null | undefined): Lens {
  return lensByApp.value[lensKey(appId)] ?? (appId && horizontalTabApps.value.has(appId) ? "day" : defaultLens(appId, sidebarLayoutEntries.value));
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

const siteKey = () => `mini.sidebar.site.${activeWorkspaceId.value}`;
export const chosenSite = signal<string | null>(null);
export function chooseSite(host: string) { chosenSite.value = host; store.set(session, siteKey(), host); }

const pileKey = () => `mini.sidebar.pile.${activeWorkspaceId.value}`;
export const chosenPile = signal<string | null>(null);
export function choosePile(id: string | null) { chosenPile.value = id; store.set(local, pileKey(), id); }

/** Minute clock for the Now line and the fold cut-off. */
export const now = signal(Date.now());

/** Display name of an app. */
export const appName = (appId: string) => appById.value.get(appId)?.manifest.name ?? appId.split(".").pop() ?? appId;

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

/** Start listening (called once by the Sidebar component). */
export function wireSidebar() {
  if (wired) return;
  wired = true;
  // Labs, Ask from where it asked: a permission card waiting in a background tab is announced once (state/askPulse.ts).
  startAskPulse(entries);
  eventTaps.add((ev: MiniEvent) => {
    if (ev.type === "sidebar.changed") {
      const ws = typeof ev.workspace === "string" ? ev.workspace : undefined;
      if (!ws || ws === activeWorkspaceId.value) soon();
    } else if (ev.type === "settings.changed") {
      const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
      if (!keys.length || keys.includes("sidebar.layout") || keys.includes("sidebar.detachedScope") || keys.includes("sidebar.rowShow")) void readDefault();
    } else if (ev.type === "events.lagged") soon();
  });
  // Refetch when the workspace or the set of apps changes (and once the shell is ready).
  effect(() => {
    if (boot.value.state !== "ready") return;
    const workspace = activeWorkspaceId.value;
    void apps.value;
    chosenPile.value = store.get<string | null>(local, pileKey(), null);
    chosenSite.value = store.get<string | null>(session, siteKey(), null);
    // The first load may have brought this workspace's entries with it (`seedSidebar`); every later run reads them.
    if (!takeSeed(workspace)) soon();
  });
  void readDefault();
  // Both clocks pause while the window is hidden. The first catches up as soon as it is shown, so an entry whose snooze
  // ended meanwhile is back at once even when the second's one-minute look-back has passed it.
  visibleInterval(() => { now.value = Date.now(); }, 30_000);
  // Snoozed entries come back on time even if the app does not republish.
  visibleInterval(() => {
    const t = Date.now();
    if (sidebarEntries.value.some((e) => e.snoozedUntil && e.snoozedUntil <= t && e.snoozedUntil > t - 60_000)) now.value = t;
  }, 15_000);
}
