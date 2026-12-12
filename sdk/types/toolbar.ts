// App toolbar in the top band (docs/design/browser-chrome-in-topbar.md). An app that has its own navigation bar (the Browser) can hand it
// to the shell: it publishes a small, validated state (`toolbar.state` message), the shell draws back / forward / reload, a domain pill, the
// app's page items and one "more" menu in the top band, and every press comes back to the app as a `toolbar.*` command. Nothing here is
// code from the app: titles, icon names and flags only. No imports, so the shell, the app and the tests share one definition.

export const TOOLBAR_ITEMS_PREFIX = "toolbar.items.";
/** Core setting: keep the address bar in the band while several panes are open (follows the focused Browser). */
export const TOOLBAR_MULTIPANE_KEY = "toolbar.multipane";

export const TOOLBAR_LIMITS = { url: 2048, text: 200, items: 24, menu: 60, suggestions: 12, id: 80, color: 64 } as const;

/** A page colour the app may hand over: hex or rgb()/hsl() only, no names, no `var()`, no `url()`. Anything else is dropped. */
const TOOLBAR_COLOR = /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|hsl)a?\([0-9a-z.,%\s/+-]{1,48}\))$/i;

export type ToolbarSecurity = "secure" | "insecure" | "local" | "internal" | "none";
export type Placement = "band" | "menu" | "hidden";

/** One page item (a button or a chip). `live: false` = it has nothing to say now, so it is shown nowhere (zoom at 100 %, reader off). */
export interface ToolbarItem {
  id: string;
  title: string;
  /** A steady name for lists (the Customize dialog), where `title` changes with state ("Remove bookmark"). */
  name?: string;
  /** A kit icon name. */
  icon: string;
  /** Where it sits until the person decides. */
  default: Placement;
  text?: string;
  active?: boolean;
  disabled?: boolean;
  /** A small dot on the button: something is in progress (`busy`) or unseen (`new`). */
  dot?: "busy" | "new";
  live?: boolean;
  /** An empty place rather than a thing: the button is drawn with a dashed outline (the Browser's extension-shaped hole, until it is filled). */
  hollow?: boolean;
  shortcut?: string;
}

/** One row of the "more" menu the app wants drawn. */
export interface ToolbarMenuEntry {
  id: string;
  label?: string;
  icon?: string;
  shortcut?: string;
  sub?: string;
  disabled?: boolean;
  danger?: boolean;
  /** `sep`: a separator; `title`: a small heading; `zoom`: the zoom row (value in `sub`, presses `zoom:out`, `zoom:reset`, `zoom:in`). */
  kind?: "sep" | "title" | "zoom";
}

/**
 * What Reload is on this page, when it is not a plain reload (the Browser's Look again, which reloads and then shows what changed).
 * The band draws it in Reload's place, with `label` as its name and a small dot on the icon when `dot` is set, and a press sends
 * `toolbar.item {id}` instead of `{id: "reload"}`; Option-click (Alt) still sends `reload`. Absent: plain Reload. A shell that does not
 * know the field never sends `id`, so an old shell keeps plain Reload; an app that never sets it keeps plain Reload in a new shell.
 */
export interface ToolbarReload {
  /** The `toolbar.item` id the app handles. Never one of the band's own: back, forward, reload, stop. */
  id: string;
  label: string;
  /** The tooltip; the label is used without one. */
  title?: string;
  dot?: boolean;
}

/**
 * What changed on this page since the person last looked (the Browser's Look again chip, which sits by its own address field). While
 * the band carries the bar it draws the chip by the address pill: `count` on it, `label` as its name and tooltip, pressed while `open`;
 * a press sends `toolbar.item {id}` and the app opens (or closes) its own panel. Absent: no chip. A shell that does not know the field
 * draws nothing for it; an app that never sets it gets no chip in a new shell.
 */
export interface ToolbarChanges {
  /** The `toolbar.item` id the app handles. Never one of the band's own: back, forward, reload, stop. */
  id: string;
  /** The whole sentence ("Changed since Tue: 2 paragraphs added, 1 removed"). */
  label: string;
  /** How many changes (1 to 9999); the chip shows it. */
  count: number;
  /** The app's panel for them is open now. */
  open?: boolean;
}

/**
 * Which engine draws this page, as a ring on the address (the Browser's Engine as a lens, which rings its own address field). While
 * the band carries the bar it rings the address pill in the engine's colour and shows its mark: `name` on it, `label` as its name
 * and tooltip; a press sends `toolbar.item {id}` and the app opens its own panel. Absent: no ring. A shell that does not know the
 * field draws nothing for it; an app that never sets it gets no ring in a new shell.
 */
export type ToolbarLensKind = "builtin" | "webkit" | "chromium";
export interface ToolbarLens {
  /** The `toolbar.item` id the app handles. Never one of the band's own: back, forward, reload, stop. */
  id: string;
  /** Which colour: green built-in, blue WebKit, orange Chromium. Never the only sign: `name` is always drawn beside it. */
  kind: ToolbarLensKind;
  /** The engine's short name ("Chromium"). */
  name: string;
  /** The whole sentence ("Engine lens: Chromium. This tab uses the engine you chose in Settings."). */
  label: string;
  /** The engine is remembered for this site. */
  site?: boolean;
}

export interface ToolbarState {
  v: 1;
  /** Exact active tab for hosted address actions; null means no tab. Older apps omit it. */
  tabId?: string | null;
  url: string;
  /** What the pill shows while idle: the domain (or the page's name for a built-in page). Empty on a blank tab. */
  text: string;
  security: ToolbarSecurity;
  /** A web page (not a built-in one): back, forward, reload apply. */
  web: boolean;
  private: boolean;
  /** The agent holds this tab. */
  agent: boolean;
  /** Name of a non-default engine (shown in the pill). */
  engine?: string;
  canBack: boolean;
  canForward: boolean;
  loading: boolean;
  /** Tabs in this view, for the chip when the sidebar is not showing them. */
  tabs: number;
  /** The page's own title, shown muted after the host in the address field. Length-capped; absent when the page has none. */
  title?: string;
  /** The page's own colour (hex or rgb()/hsl()), for the band to tint from. Optional; the shell treats it as untrusted. */
  color?: string;
  /** What the app is doing about its own bar right now (`toolbar.hosted`): hidden because the band carries it, and its tab strip hidden too.
   *  The shell compares this with what it wants and says it again until they agree, so a parked or reloaded view cannot get out of step. */
  hosted?: boolean;
  hostedTabs?: boolean;
  /** Horizontal tabs replace the app's sidebar rows. Auto follows sidebar visibility. */
  tabStrip?: "auto" | "always" | "never";
  /** Reload is something more on this page (see ToolbarReload). Shown only while the page is not loading. */
  reload?: ToolbarReload;
  /** Changes since the person last looked (see ToolbarChanges). Shown only on a web page that is not loading. */
  changes?: ToolbarChanges;
  /** The engine that draws this page (see ToolbarLens). Shown only on a web page. */
  lens?: ToolbarLens;
  items: ToolbarItem[];
  menu: ToolbarMenuEntry[];
}

/** Shared by both address fields. A local tab search must never fall back to a web query. */
export const TAB_SEARCH_PREFIX = /^\s*@tabs(?:\s+|$)/i;

export interface ToolbarSuggestion {
  kind: string;
  title: string;
  url: string;
  label: string;
  sub?: string;
  top?: boolean;
  tabId?: string;
  /** What Tab completes the field to. */
  complete?: string;
  /** A short note the row wears at its end ("2 changes since Tue"), with the sentence a screen reader and a hover get. */
  note?: { text: string; title: string };
  /** The row a plain Enter opens while the highlight has not been moved (otherwise Enter goes with the typed words). */
  enter?: boolean;
}

// ---------------------------------------------------------------- validation

const str = (v: unknown, max: number): string | undefined => (typeof v === "string" ? v.slice(0, max) : undefined);
const bool = (v: unknown) => v === true;
const SECURITY: readonly string[] = ["secure", "insecure", "local", "internal", "none"];
const PLACEMENT: readonly string[] = ["band", "menu", "hidden"];
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;

function parseItem(raw: unknown): ToolbarItem | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id, TOOLBAR_LIMITS.id), title = str(r.title, TOOLBAR_LIMITS.text), icon = str(r.icon, 40);
  if (!id || !ID.test(id) || !title || !icon || typeof r.default !== "string" || !PLACEMENT.includes(r.default)) return null;
  const it: ToolbarItem = { id, title, icon, default: r.default as Placement };
  const name = str(r.name, 40); if (name) it.name = name;
  const text = str(r.text, 16); if (text) it.text = text;
  if (r.active === true) it.active = true;
  if (r.disabled === true) it.disabled = true;
  if (r.dot === "busy" || r.dot === "new") it.dot = r.dot;
  if (r.live === false) it.live = false;
  if (r.hollow === true) it.hollow = true;
  const sc = str(r.shortcut, 24); if (sc) it.shortcut = sc;
  return it;
}

const NAV_IDS: readonly string[] = ["back", "forward", "reload", "stop"];

function parseReload(raw: unknown): ToolbarReload | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const id = str(r.id, TOOLBAR_LIMITS.id), label = str(r.label, TOOLBAR_LIMITS.text);
  if (!id || !ID.test(id) || NAV_IDS.includes(id) || !label?.trim()) return undefined;
  const out: ToolbarReload = { id, label };
  const title = str(r.title, TOOLBAR_LIMITS.text); if (title) out.title = title;
  if (r.dot === true) out.dot = true;
  return out;
}

function parseChanges(raw: unknown): ToolbarChanges | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const id = str(r.id, TOOLBAR_LIMITS.id), label = str(r.label, TOOLBAR_LIMITS.text);
  if (!id || !ID.test(id) || NAV_IDS.includes(id) || !label?.trim()) return undefined;
  if (typeof r.count !== "number" || !Number.isFinite(r.count) || r.count < 1) return undefined;
  const out: ToolbarChanges = { id, label, count: Math.min(9999, Math.round(r.count)) };
  if (r.open === true) out.open = true;
  return out;
}

const LENS_KINDS: readonly string[] = ["builtin", "webkit", "chromium"];
function parseLens(raw: unknown): ToolbarLens | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const id = str(r.id, TOOLBAR_LIMITS.id), name = str(r.name, 40), label = str(r.label, TOOLBAR_LIMITS.text);
  if (!id || !ID.test(id) || NAV_IDS.includes(id) || !name?.trim() || !label?.trim()) return undefined;
  if (typeof r.kind !== "string" || !LENS_KINDS.includes(r.kind)) return undefined;
  const out: ToolbarLens = { id, kind: r.kind as ToolbarLensKind, name, label };
  if (r.site === true) out.site = true;
  return out;
}

function parseEntry(raw: unknown): ToolbarMenuEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id, TOOLBAR_LIMITS.id);
  if (!id || !ID.test(id)) return null;
  const e: ToolbarMenuEntry = { id };
  if (r.kind === "sep" || r.kind === "title" || r.kind === "zoom") e.kind = r.kind;
  const label = str(r.label, TOOLBAR_LIMITS.text); if (label) e.label = label;
  const icon = str(r.icon, 40); if (icon) e.icon = icon;
  const shortcut = str(r.shortcut, 24); if (shortcut) e.shortcut = shortcut;
  const sub = str(r.sub, TOOLBAR_LIMITS.text); if (sub) e.sub = sub;
  if (r.disabled === true) e.disabled = true;
  if (r.danger === true) e.danger = true;
  if (!e.kind && !e.label) return null;
  return e;
}

/** What an app sent, made safe: unknown fields are dropped, lengths and counts capped. Null when it is not a toolbar state. */
export function parseToolbarState(raw: unknown): ToolbarState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1) return null;
  const security = typeof r.security === "string" && SECURITY.includes(r.security) ? (r.security as ToolbarSecurity) : "none";
  const items = (Array.isArray(r.items) ? r.items : []).slice(0, TOOLBAR_LIMITS.items).map(parseItem).filter((x): x is ToolbarItem => !!x);
  const seen = new Set<string>();
  const unique = items.filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
  const menu = (Array.isArray(r.menu) ? r.menu : []).slice(0, TOOLBAR_LIMITS.menu).map(parseEntry).filter((x): x is ToolbarMenuEntry => !!x);
  const state: ToolbarState = {
    v: 1,
    url: str(r.url, TOOLBAR_LIMITS.url) ?? "",
    text: str(r.text, TOOLBAR_LIMITS.text) ?? "",
    security,
    web: bool(r.web), private: bool(r.private), agent: bool(r.agent),
    canBack: r.canBack !== false, canForward: r.canForward !== false, loading: bool(r.loading),
    tabs: typeof r.tabs === "number" && Number.isFinite(r.tabs) ? Math.max(0, Math.min(9999, Math.round(r.tabs))) : 0,
    items: unique, menu,
  };
  if (r.tabId === null || (typeof r.tabId === "string" && r.tabId.length <= TOOLBAR_LIMITS.id && ID.test(r.tabId))) state.tabId = r.tabId;
  const engine = str(r.engine, 40); if (engine) state.engine = engine;
  const title = typeof r.title === "string" ? r.title.trim().slice(0, TOOLBAR_LIMITS.text) : ""; if (title) state.title = title;
  const color = typeof r.color === "string" ? r.color.trim() : ""; if (color.length <= TOOLBAR_LIMITS.color && TOOLBAR_COLOR.test(color)) state.color = color;
  if (r.hosted === true) state.hosted = true;
  if (r.hostedTabs === true) state.hostedTabs = true;
  if (r.tabStrip === "auto" || r.tabStrip === "always" || r.tabStrip === "never") state.tabStrip = r.tabStrip;
  const reload = parseReload(r.reload); if (reload) state.reload = reload;
  const changes = parseChanges(r.changes); if (changes) state.changes = changes;
  const lens = parseLens(r.lens); if (lens) state.lens = lens;
  return state;
}

/** The rows an app answered `toolbar.suggest` with. */
export function parseSuggestions(raw: unknown): ToolbarSuggestion[] {
  const rows = raw && typeof raw === "object" ? (raw as { rows?: unknown }).rows : undefined;
  if (!Array.isArray(rows)) return [];
  const out: ToolbarSuggestion[] = [];
  for (const x of rows.slice(0, TOOLBAR_LIMITS.suggestions)) {
    if (!x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    const kind = str(r.kind, 20), title = str(r.title, TOOLBAR_LIMITS.text), url = str(r.url, TOOLBAR_LIMITS.url), label = str(r.label, 40);
    if (!kind || title === undefined || url === undefined || label === undefined) continue;
    const row: ToolbarSuggestion = { kind, title, url, label };
    const sub = str(r.sub, TOOLBAR_LIMITS.text); if (sub) row.sub = sub;
    if (r.top === true) row.top = true;
    const tabId = str(r.tabId, TOOLBAR_LIMITS.id); if (tabId) row.tabId = tabId;
    const complete = str(r.complete, TOOLBAR_LIMITS.url); if (complete) row.complete = complete;
    const n = r.note && typeof r.note === "object" ? (r.note as Record<string, unknown>) : null;
    const noteText = n ? str(n.text, 40) : undefined;
    if (noteText) row.note = { text: noteText, title: str(n?.title, TOOLBAR_LIMITS.text) || noteText };
    if (r.enter === true && !out.some((o) => o.enter)) row.enter = true;
    out.push(row);
  }
  return out;
}

// ---------------------------------------------------------------- the person's choices (show in the band, keep in the menu, hide; order)

/** `toolbar.items.<appId>`: only what the person changed, so a new item the app adds shows where the app says. */
export interface StoredToolbar { place?: Record<string, Placement>; order?: string[] }

export const toolbarSettingKey = (appId: string) => TOOLBAR_ITEMS_PREFIX + appId;

export function normalizeToolbarStored(v: unknown): StoredToolbar {
  if (!v || typeof v !== "object") return {};
  const r = v as Record<string, unknown>;
  const out: StoredToolbar = {};
  if (r.place && typeof r.place === "object") {
    const place: Record<string, Placement> = {};
    for (const [k, p] of Object.entries(r.place as Record<string, unknown>)) if (typeof p === "string" && PLACEMENT.includes(p) && ID.test(k)) place[k] = p as Placement;
    if (Object.keys(place).length) out.place = place;
  }
  if (Array.isArray(r.order)) {
    const order = r.order.filter((x): x is string => typeof x === "string" && ID.test(x)).slice(0, TOOLBAR_LIMITS.items * 2);
    if (order.length) out.order = [...new Set(order)];
  }
  return out;
}

export interface PlacedItems {
  /** Every item, in the person's order (what the Customize list shows). */
  all: (ToolbarItem & { placement: Placement })[];
  /** Shown in the band now (has something to say). */
  band: ToolbarItem[];
  /** In the menu now. */
  menu: ToolbarItem[];
}

/** The items, ordered and placed by what the person chose over what the app declared. Items that are not live appear nowhere. */
export function placeItems(items: readonly ToolbarItem[], stored: unknown): PlacedItems {
  const s = normalizeToolbarStored(stored);
  const rank = new Map((s.order ?? []).map((id, i) => [id, i] as const));
  const sorted = items.map((it, i) => ({ it, i })).sort((a, b) => (rank.get(a.it.id) ?? 1e6 + a.i) - (rank.get(b.it.id) ?? 1e6 + b.i)).map((x) => x.it);
  const all = sorted.map((it) => ({ ...it, placement: s.place?.[it.id] ?? it.default }));
  const live = all.filter((i) => i.live !== false);
  return { all, band: live.filter((i) => i.placement === "band"), menu: live.filter((i) => i.placement === "menu") };
}

const withStored = (items: readonly ToolbarItem[], stored: unknown): { order: string[]; place: Record<string, Placement> } => {
  const p = placeItems(items, stored);
  const s = normalizeToolbarStored(stored);
  return { order: p.all.map((i) => i.id), place: { ...(s.place ?? {}) } };
};

/** Empty when nothing differs from the app's declaration, so Reset and "no choices" are the same. */
function compact(items: readonly ToolbarItem[], order: string[], place: Record<string, Placement>): StoredToolbar | null {
  const declared = items.map((i) => i.id);
  const keep: Record<string, Placement> = {};
  for (const [id, p] of Object.entries(place)) { const it = items.find((i) => i.id === id); if (it && it.default !== p) keep[id] = p; }
  const sameOrder = order.length === declared.length && order.every((id, i) => id === declared[i]);
  const out: StoredToolbar = {};
  if (Object.keys(keep).length) out.place = keep;
  if (!sameOrder) out.order = order;
  return out.place || out.order ? out : null;
}

export function setPlacement(items: readonly ToolbarItem[], stored: unknown, id: string, to: Placement): StoredToolbar | null {
  const { order, place } = withStored(items, stored);
  place[id] = to;
  return compact(items, order, place);
}

/** Move one item to position `to` (0 first) among all of the app's items. */
export function moveItem(items: readonly ToolbarItem[], stored: unknown, id: string, to: number): StoredToolbar | null {
  const { order, place } = withStored(items, stored);
  const from = order.indexOf(id);
  if (from < 0) return compact(items, order, place);
  order.splice(from, 1);
  order.splice(Math.max(0, Math.min(order.length, to)), 0, id);
  return compact(items, order, place);
}

export const hasToolbarChoices = (stored: unknown) => { const s = normalizeToolbarStored(stored); return !!(s.place || s.order); };

// ---------------------------------------------------------------- width tiers and fitting

/** How much of the bar the band carries (docs/design/browser-chrome-in-topbar.md § 4b). `off`: the app keeps its own bar. */
export type ChromeTier = "full" | "compact" | "tight" | "off";

export const CHROME_FULL_AT = 1000;
export const CHROME_COMPACT_AT = 800;
export const CHROME_TIGHT_AT = 720;

export function chromeTier(winW: number, coarsePointer: boolean): ChromeTier {
  if (coarsePointer || winW < CHROME_TIGHT_AT) return "off";
  if (winW >= CHROME_FULL_AT) return "full";
  if (winW >= CHROME_COMPACT_AT) return "compact";
  return "tight";
}

export const BTN = 28;
export const GAP = 2;
const PILL_MIN: Record<Exclude<ChromeTier, "off">, number> = { full: 130, compact: 100, tight: 72 };
export const PILL_MAX = 380;
export const PILL_ICON_ONLY = 40;

export interface FitInput {
  tier: Exclude<ChromeTier, "off">;
  /** Pixels free left of the island for nav + pill, and right of it for the page items. */
  leftRoom: number;
  rightRoom: number;
  /** Items that want the band, in order. */
  band: readonly ToolbarItem[];
  /** The tab chip is shown (the sidebar is not showing the tabs). */
  tabChip: boolean;
  /** Width of a chip with text, by item; icon buttons are `BTN`. */
  chipWidth?: (it: ToolbarItem) => number;
}

export interface Fit {
  /** Forward is its own button; otherwise it is the first row of the menu. */
  forward: boolean;
  /** Pill width in px; `PILL_ICON_ONLY` = just the icon. */
  pill: number;
  /** Items drawn in the band, and the ones that fell into the menu. */
  shown: ToolbarItem[];
  overflow: ToolbarItem[];
}

/** Which controls fit. Pure: the band measures its rooms and calls this. Drops from the right end first, then Forward, then the pill's text. */
export function fitBand(i: FitInput): Fit {
  const min = PILL_MIN[i.tier];
  const wantForward = i.tier === "full";
  const nav = (forward: boolean) => (forward ? 3 : 2) * BTN + (forward ? 2 : 1) * GAP;
  let forward = wantForward;
  let pill = i.leftRoom - nav(forward) - 8;
  if (pill < min && forward) { forward = false; pill = i.leftRoom - nav(false) - 8; }
  if (pill < min) pill = Math.max(PILL_ICON_ONLY, Math.min(pill, min - 1));
  pill = Math.min(PILL_MAX, Math.max(PILL_ICON_ONLY, pill));
  // Page items: the more button and the tab chip always have a place; the person's items fill what is left. Under 1000 px (the compact
  // and tight tiers) the page items fold into "more" (BRW-04, § 4b), so the island keeps its room.
  const moreW = BTN + GAP;
  const chipW = i.tabChip ? 40 : 0;
  let room = i.rightRoom - moreW - chipW;
  const shown: ToolbarItem[] = [];
  const overflow: ToolbarItem[] = [];
  for (const it of i.band) {
    const w = (it.text ? (i.chipWidth?.(it) ?? 64) : BTN) + GAP;
    if (i.tier === "full" && w <= room) { shown.push(it); room -= w; } else overflow.push(it);
  }
  return { forward, pill, shown, overflow };
}

// ---------------------------------------------------------------- which view owns the band

export interface BandCandidate { id: string; /** Its app published a toolbar state. */ hasState: boolean }

/**
 * The view whose toolbar the band carries. Alone on the stage: that view. Several panes: the focused one if it has a toolbar, else the
 * one that had it (so focus moving to the Agent pane never resizes the page), else the first with a toolbar; null when the person
 * turned multi-pane off. `previous` is the last owner.
 */
export function bandOwner(columns: readonly BandCandidate[], focusedId: string | null, previous: string | null, multipane: boolean): string | null {
  const withBar = columns.filter((c) => c.hasState);
  if (columns.length === 1) return withBar[0]?.id ?? null;
  if (!multipane || !withBar.length) return null;
  if (focusedId && withBar.some((c) => c.id === focusedId)) return focusedId;
  if (previous && withBar.some((c) => c.id === previous)) return previous;
  return withBar[0]!.id;
}
