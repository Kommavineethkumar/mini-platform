// Widgets in the shell: the Widget Gallery's model, the sidebar widget list and the words for each state of a widget
// (docs/design/app-kinds.md §§ 7.0, 7.1, 7.6; AK8, AK19). No signals, no DOM: unit-tested (widgetsModel.test.ts).
import {
  patchWidgetStyle, placementsOf, storableWidgetStyle, updatedAgo, WIDGET_BUDGET,
  type CatalogEntry, type CatalogWidget, type RedactedWidget, type WidgetData, type WidgetInfo, type WidgetPlacement, type WidgetSize, type WidgetState, type WidgetStyle,
} from "@mini/types";
import { onLinux } from "./desktopWords";
import type { ShellApp } from "../api/client";
import { GLANCE_WIDGETS_MAX } from "./glanceModel";
import { actsInPlace, searchScore, searchWords } from "./widgetsFind";

/** The core setting that keeps the person's sidebar widgets (per person, in the order shown). */
export const SIDEBAR_WIDGETS_KEY = "sidebar.widgets";
/** At most this many widgets in the sidebar: it is a small column. */
export const SIDEBAR_WIDGETS_MAX = 6;
/** At most this many in a stored list: one whose app is not here keeps its place in it without taking one on screen. */
export const STORED_WIDGETS_MAX = 24;

export type Availability = "installed" | "disabled" | "catalog";

/** One card of the Widget Gallery: a widget of an installed app, of a switched-off app, or of an app in the Library that is not installed. */
export interface GalleryWidget {
  /** `appId/widgetId`. */
  key: string;
  appId: string;
  appName: string;
  icon?: string;
  widget: string;
  title: string;
  description: string;
  sizes: WidgetSize[];
  defaultSize: WidgetSize;
  placements: WidgetPlacement[];
  /** Static sample data; never fetched. */
  preview?: WidgetData | null;
  /** The name the preview card wears when it differs from the widget's own title (an app's lab renames what the widget shows). */
  previewTitle?: string;
  availability: Availability;
  /** The Library entry, for a widget of an app that is not installed. */
  catalog?: CatalogEntry;
  /** The widget needs settings before it shows anything (its action has an input schema with required fields). */
  needsInput: boolean;
  privacy?: string;
}

const SIZES: WidgetSize[] = ["s", "m", "l", "xl"];
const sizesOf = (v: unknown): WidgetSize[] => {
  const s = Array.isArray(v) ? v.filter((x): x is WidgetSize => SIZES.includes(x as WidgetSize)) : [];
  return s.length ? s : ["m"];
};
const requiresInput = (schema: unknown): boolean => {
  const r = (schema as { required?: unknown } | null | undefined)?.required;
  return Array.isArray(r) && r.length > 0;
};

/**
 * Everything a person can choose from: the widgets the host lists for the installed, switched-on apps (`GET /widgets`), those of
 * installed apps that are switched off, and the widgets of Library apps that are not installed (`CatalogEntry.widgets`), each with
 * its preview. Sorted by app name, then widget title. Nothing here calls an action.
 */
export function galleryWidgets(apps: ShellApp[], listed: WidgetInfo[], catalog: CatalogEntry[]): GalleryWidget[] {
  const out: GalleryWidget[] = [];
  const have = new Set<string>();
  for (const w of listed) {
    have.add(w.key);
    out.push({
      key: w.key, appId: w.appId, appName: w.appName, icon: w.icon, widget: w.id, title: w.title, description: w.description ?? "",
      sizes: sizesOf(w.sizes), defaultSize: w.defaultSize ?? "m", placements: placementsOf(w), preview: w.preview ?? null,
      availability: "installed", needsInput: requiresInput(w.input), privacy: w.privacy,
    });
  }
  const installedIds = new Set(apps.map((a) => a.id));
  for (const a of apps) {
    for (const w of a.manifest.widgets ?? []) {
      const key = `${a.id}/${w.id}`;
      if (have.has(key) || a.enabled) continue;
      have.add(key);
      out.push(fromApp(a, w, "disabled"));
    }
  }
  for (const e of catalog) {
    if (installedIds.has(e.packageId) || e.installed) continue;
    for (const w of e.widgets ?? []) {
      const key = `${e.packageId}/${w.id}`;
      if (have.has(key)) continue;
      have.add(key);
      out.push(fromCatalog(e, w));
    }
  }
  return out.sort((a, b) => a.appName.localeCompare(b.appName) || a.title.localeCompare(b.title));
}

const fromApp = (a: ShellApp, w: NonNullable<ShellApp["manifest"]["widgets"]>[number], availability: GalleryWidget["availability"]): GalleryWidget => ({
  key: `${a.id}/${w.id}`, appId: a.id, appName: a.manifest.name, icon: a.manifest.icon, widget: w.id, title: w.title, description: w.description ?? "",
  sizes: sizesOf(w.sizes), defaultSize: w.defaultSize ?? "m", placements: placementsOf(w), preview: w.preview ?? null, availability, needsInput: requiresInput(w.input), privacy: w.privacy,
});

/** One widget of an app that is on, from what the shell already knows of the app: nothing is asked for. */
export function widgetOfApp(a: ShellApp | undefined, widget: string): GalleryWidget | undefined {
  const w = a?.enabled ? a.manifest.widgets?.find((x) => x.id === widget) : undefined;
  return a && w ? fromApp(a, w, "installed") : undefined;
}

function fromCatalog(e: CatalogEntry, w: CatalogWidget): GalleryWidget {
  return {
    key: `${e.packageId}/${w.id}`, appId: e.packageId, appName: e.name, icon: e.icon, widget: w.id, title: w.title, description: w.description ?? "",
    sizes: sizesOf(w.sizes), defaultSize: w.defaultSize ?? "m", placements: placementsOf(w), preview: w.preview ?? null, availability: "catalog", catalog: e, needsInput: false,
  };
}

/** The id of System use where Mini put it, in a sidebar nobody has changed (state/widgets.ts): it is not a choice the person made. */
export const MINIS_OWN = "sysmon-summary";

// ---------------------------------------------------------------- a lab that changes what a widget shows

/** Schedule's "Up next" widget: while Schedule's River lab is on, its worker answers the next two islands instead. */
export const RIVER_WIDGET_KEY = "dev.mini.schedule/next";
export const ISLANDS_TITLE = "Next two events";
const SCHEDULE_OPEN = { app: "dev.mini.schedule", view: "main" };
/**
 * The gallery's sample of the next two islands, in the words Schedule's worker uses (apps/schedule/src/widgets.ts,
 * `islandsWidget`): the rows carry the titles and the words name no event. Static, like every preview; never fetched.
 */
export const ISLANDS_PREVIEW: WidgetData = {
  kind: "timeline", title: ISLANDS_TITLE,
  value: 45, subtitle: "min to go",
  glance: { text: "Next in 45 min", icon: "cal" },
  items: [
    { id: "design-review", title: "Design review", subtitle: "45 minutes free before the next event", time: 1700000000000, icon: "eye", private: false, open: SCHEDULE_OPEN },
    { id: "1-1", title: "Private appointment", subtitle: "30 minutes free between them", time: 1700004600000, icon: "users", private: true, open: SCHEDULE_OPEN },
  ],
  add: { id: "schedule.event.type.v1", label: "Add an event", field: "line", placeholder: "Add: lunch tomorrow 1pm" },
};

/**
 * The gallery as the person's labs make it: with Schedule's River lab on, the Up next card previews the next two islands, as
 * the widget itself then shows. A Library app that is not installed has no settings, so its card is left as declared.
 */
export function withLabPreviews(all: GalleryWidget[], on: { river: boolean }): GalleryWidget[] {
  if (!on.river) return all;
  return all.map((w) => (w.key === RIVER_WIDGET_KEY && w.availability !== "catalog" ? { ...w, preview: ISLANDS_PREVIEW, previewTitle: ISLANDS_TITLE } : w));
}

/** Only the widgets of one app (the app's Library page). */
export const widgetsOfApp = (all: GalleryWidget[], appId: string) => all.filter((w) => w.appId === appId);

/**
 * Search over the title, the app, the description, what it does in place and plain words for it ("calendar" finds Up next); every
 * word has to match, and the closest come first. `acts` keeps only the widgets with a button or a box.
 */
export function filterGallery(all: GalleryWidget[], q: string, placement: WidgetPlacement | "all" = "all", acts = false): GalleryWidget[] {
  const may = all.filter((w) => (placement === "all" || w.placements.includes(placement)) && (!acts || actsInPlace(w)));
  const words = searchWords(q);
  if (!words.length) return may;
  return may.map((w) => ({ w, s: searchScore(w, words) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.w);
}

// ---------------------------------------------------------------- the add flow

/** Where a widget can be added. `team` is the organisation's Dashboard layout (D4) and is offered to people who may change it. */
export type Target = "topbar" | "menubar" | "sidebar" | "home" | "dashboard" | "team";
/** Where a menu bar widget shows, by the name this desktop gives it: on Linux, the panel Mini's tray icon opens. */
export const TRAY = onLinux("tray panel", "menu bar");
export const TARGET_LABEL: Record<Target, string> = { topbar: "Add to top bar", menubar: `Add to ${TRAY}`, sidebar: "Add to sidebar", home: "Keep on Home", dashboard: "Add to Dashboard", team: "Add to team layout" };

export interface TargetChoice { target: Target; label: string; enabled: boolean; why?: string }

/**
 * Where one gallery card's widget can go. A place it does not list is left out, and so is one that waits for its settings while the
 * Dashboard, where they are made, takes it. A place that is full, or has it already, stays and says why. `canEditTeam` is true for an
 * administrator of the active organisation; `teamLayout` false outside an organisation. `home` is there while things can be kept on Home.
 */
export function targetsFor(w: GalleryWidget, o: { teamLayout: boolean; canEditTeam: boolean; sidebarFull?: boolean; alreadyInSidebar?: boolean; topbarFull?: boolean; alreadyInTopbar?: boolean; menubarFull?: boolean; alreadyInMenubar?: boolean; home?: { already: boolean; full: boolean } }): TargetChoice[] {
  const out: TargetChoice[] = [];
  const setUpFirst = w.needsInput && w.placements.includes("dashboard");
  const fits = (t: "topbar" | "menubar" | "sidebar" | "home") => (t === "home" ? !!o.home && fitsHome(w.placements) : w.placements.includes(t));
  const bar = (target: "topbar" | "menubar" | "sidebar" | "home", there: string, already: boolean | undefined, full: boolean | undefined, max: string) => {
    if (!fits(target) || setUpFirst) return;
    out.push({ target, label: TARGET_LABEL[target], enabled: !already && !full && !w.needsInput,
      why: already ? `Already in ${there}.` : full ? max : w.needsInput ? `${w.title} needs settings first.` : undefined });
  };
  bar("topbar", "the top bar", o.alreadyInTopbar, o.topbarFull, `The top bar holds at most ${TOPBAR_WIDGETS_MAX} widgets.`);
  bar("menubar", `the ${TRAY}`, o.alreadyInMenubar, o.menubarFull, `The ${TRAY} holds at most ${GLANCE_WIDGETS_MAX} widgets.`);
  bar("sidebar", "the sidebar", o.alreadyInSidebar, o.sidebarFull, `The sidebar holds at most ${SIDEBAR_WIDGETS_MAX} widgets.`);
  bar("home", "Home", o.home?.already, o.home?.full, HOME_FULL);
  if (w.placements.includes("dashboard")) {
    out.push({ target: "dashboard", label: TARGET_LABEL.dashboard, enabled: true });
    if (o.teamLayout && o.canEditTeam) out.push({ target: "team", label: TARGET_LABEL.team, enabled: true });
  }
  return out;
}

/** What adding a widget of this app does first: nothing, turn the app on, or install it, in words the card shows. */
export function prerequisite(w: GalleryWidget): { kind: "none" } | { kind: "enable"; label: string } | { kind: "install"; label: string } {
  if (w.availability === "installed") return { kind: "none" };
  if (w.availability === "disabled") return { kind: "enable", label: `Adding this also turns on ${w.appName}.` };
  return { kind: "install", label: `Adding this also installs ${w.appName}.` };
}

/** An id for a Dashboard team-layout row: `app:<appId>:<widgetId>`. */
export const teamLayoutRef = (appId: string, widget: string) => `app:${appId}:${widget}`;

// ---------------------------------------------------------------- sidebar widgets

/** `style`: how this widget looks (widget themes: `WidgetStyle` in `@mini/types`). Absent = the default (glass, auto). */
export interface SidebarWidget { id: string; app: string; widget: string; input?: Record<string, unknown>; size?: "s" | "m"; style?: WidgetStyle }

/** Read `sidebar.widgets` leniently: anything else is dropped. */
export function parseSidebarWidgets(v: unknown): SidebarWidget[] {
  const items = Array.isArray((v as { items?: unknown } | null)?.items) ? ((v as { items: unknown[] }).items) : Array.isArray(v) ? v : [];
  const out: SidebarWidget[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const r = raw as Partial<SidebarWidget> | null;
    if (!r || typeof r !== "object" || typeof r.app !== "string" || typeof r.widget !== "string" || !r.app || !r.widget) continue;
    const id = typeof r.id === "string" && /^[\w-]{1,40}$/.test(r.id) && !seen.has(r.id) ? r.id : newId(seen);
    seen.add(id);
    const w: SidebarWidget = { id, app: r.app, widget: r.widget };
    if (r.input && typeof r.input === "object" && !Array.isArray(r.input) && Object.keys(r.input).length) w.input = r.input;
    if (r.size === "s" || r.size === "m") w.size = r.size;
    const style = storableWidgetStyle(r.style); // a style that is not an object, or is the default, is not kept; anything else is normalized
    if (style && r.style && typeof r.style === "object" && !Array.isArray(r.style)) w.style = style;
    out.push(w);
    if (out.length >= STORED_WIDGETS_MAX) break;
  }
  return out;
}

let counter = 0;
function newId(seen: Set<string>): string {
  let id: string;
  do { id = `sw${Date.now().toString(36)}${(counter++).toString(36)}`; } while (seen.has(id));
  return id;
}

export const serializeSidebarWidgets = (items: SidebarWidget[]) => ({ items: items.map((i) => ({ ...i })) });

type Here = (w: SidebarWidget) => boolean;
const everyOne: Here = () => true;
/** A list has no place left: the ones that are `here` fill it. */
export const widgetsFull = (list: readonly SidebarWidget[], max: number, here: Here = everyOne): boolean => list.length >= STORED_WIDGETS_MAX || list.filter(here).length >= max;

/** Add (at the end). The same widget with the same settings is added once. One that is not `here` takes no place. */
export function addSidebarWidget(list: SidebarWidget[], w: { app: string; widget: string; input?: Record<string, unknown>; size?: "s" | "m"; style?: unknown }, max = SIDEBAR_WIDGETS_MAX, here: Here = everyOne): SidebarWidget[] {
  const dupe = list.find((x) => x.app === w.app && x.widget === w.widget && JSON.stringify(x.input ?? {}) === JSON.stringify(w.input ?? {}));
  if (dupe || widgetsFull(list, max, here)) return list;
  const { style: raw, ...rest } = w;
  const style = raw === undefined ? undefined : storableWidgetStyle(raw);
  return [...list, { id: newId(new Set(list.map((x) => x.id))), ...rest, ...(style ? { style } : {}) }];
}
/**
 * Change how one sidebar widget looks: `patch` keeps the keys it leaves out (`tint: null` removes the tint), is normalized (a bad value
 * becomes the default one, never an error) and `null` clears the style. An unknown id or a patch that changes nothing returns the same
 * list; the other widgets keep their identity. The list's length and order never change (the max-six rule is the adder's).
 */
export function setSidebarWidgetStyle(list: SidebarWidget[], id: string, patch: { preset?: unknown; mode?: unknown; tint?: unknown; split?: unknown } | null): SidebarWidget[] {
  const cur = list.find((x) => x.id === id);
  if (!cur) return list;
  const next = patch === null || typeof patch !== "object" ? undefined : storableWidgetStyle(patchWidgetStyle(cur.style, patch));
  if (JSON.stringify(next ?? null) === JSON.stringify(cur.style ?? null)) return list;
  return list.map((x) => { if (x.id !== id) return x; const { style: _old, ...rest } = x; return next ? { ...rest, style: next } : rest; });
}
export const removeSidebarWidget = (list: SidebarWidget[], id: string) => list.filter((x) => x.id !== id);
/**
 * Undo of taking one off: back at its place with its choices, size and look. The same list when it was put there again meanwhile, null
 * when there is no room for it now. One that is not `here` took no place, and takes none.
 */
export function putWidgetAt(list: SidebarWidget[], w: SidebarWidget, at: number, max: number, here: Here = everyOne): SidebarWidget[] | null {
  const key = instanceKey(w.app, w.widget, w.input);
  if (list.some((x) => instanceKey(x.app, x.widget, x.input) === key)) return list;
  if (widgetsFull(list, here(w) ? max : Number.POSITIVE_INFINITY, here)) return null;
  const ids = new Set(list.map((x) => x.id));
  return [...list.slice(0, at), ids.has(w.id) ? { ...w, id: newId(ids) } : w, ...list.slice(at)];
}
/**
 * Set what one of the widgets shows (its `input`; nothing: as it comes). Null when another in the list shows exactly that already, or
 * when the widget is not there; the same list when nothing changes. Its place, size and look stay.
 */
export function setWidgetInput(list: SidebarWidget[], id: string, input: Record<string, unknown> | undefined): SidebarWidget[] | null {
  const cur = list.find((x) => x.id === id);
  if (!cur) return null;
  const key = instanceKey(cur.app, cur.widget, input);
  if (key === instanceKey(cur.app, cur.widget, cur.input)) return list;
  if (list.some((x) => instanceKey(x.app, x.widget, x.input) === key)) return null;
  return list.map((x) => { if (x.id !== id) return x; const { input: _was, ...rest } = x; return input ? { ...rest, input } : rest; });
}
/** Move by `delta` places (-1 up, +1 down), staying inside the list. */
export function moveSidebarWidget(list: SidebarWidget[], id: string, delta: number): SidebarWidget[] {
  const i = list.findIndex((x) => x.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const next = list.slice();
  const [it] = next.splice(i, 1);
  next.splice(j, 0, it);
  return next;
}

/** The same among the ones that are `here`: a widget whose app is not in this workspace keeps its place. */
export function moveShownWidget(list: SidebarWidget[], id: string, delta: number, here: (w: SidebarWidget) => boolean): SidebarWidget[] {
  const shown = list.filter(here), moved = moveSidebarWidget(shown, id, delta);
  let i = 0;
  return moved === shown ? list : list.map((w) => (here(w) ? moved[i++] ?? w : w));
}

// ---------------------------------------------------------------- widgets on Home

/** The home page is not a second Dashboard: at most this many (labs.keptOnHome, state/homeWidgets.ts). */
export const HOME_WIDGETS_MAX = 3;
export const HOME_FULL = `Home holds at most ${HOME_WIDGETS_MAX} widgets.`;
/** Home draws a whole card, as the sidebar and the Dashboard do. A widget made only for the top bar or the menu bar has none. */
export const fitsHome = (placements: readonly WidgetPlacement[]): boolean => placements.includes("sidebar") || placements.includes("dashboard");

// ---------------------------------------------------------------- top-bar widgets

/** The core setting that keeps the person's top-bar widgets (per person, in the order shown): `{items:[{id, app, widget, input?}]}`. */
export const TOPBAR_WIDGETS_KEY = "topbar.widgets";
/** The band is narrow and the action strip comes first: at most this many compact widgets. */
export const TOPBAR_WIDGETS_MAX = 3;

/** Read `topbar.widgets` leniently (same shape as the sidebar's list, no sizes and no style: a top-bar chip is always `auto`): anything else is dropped. */
export const parseTopbarWidgets = (v: unknown): SidebarWidget[] => parseSidebarWidgets(v).map(({ size: _s, style: _t, ...w }) => w);
export const addTopbarWidget = (list: SidebarWidget[], w: { app: string; widget: string; input?: Record<string, unknown> }, here?: Here) => addSidebarWidget(list, w, TOPBAR_WIDGETS_MAX, here);

/** One compact widget in the top band: an icon and at most 24 characters. `null` = draw nothing. */
export interface TopbarChip { icon?: string; text?: string; tint?: string; /** The accessible name: title and text. */ label: string }

/**
 * What a top-bar widget draws from the output of the shared redaction function (`surface: "topbar"`, so never above `glance`). Hidden
 * (locked with "hide", a policy that hides it) draws nothing. A widget that sent no glance shows its own icon alone: never a guess.
 */
export function topbarChip(red: RedactedWidget, title: string, fallbackIcon?: string): TopbarChip | null {
  if (red.level !== "glance") return null; // the topbar surface is never above glance; anything else is not drawn
  const g = red.glance ?? {};
  const text = g.text;
  return { icon: g.icon ?? fallbackIcon, text, tint: g.tint, label: text ? `${title}: ${text}` : title };
}

/** The instance key the host knows a widget by: `app`, `widget` and its settings. */
export const instanceKey = (app: string, widget: string, input?: unknown) => `${app}/${widget}/${stable(input ?? {})}`;
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

// ---------------------------------------------------------------- states

/** What a widget shows besides its data, in words. `null` = nothing extra (it is simply fine). */
export interface StatusLine {
  tone: "info" | "warn" | "danger";
  text: string;
  /** The button beside it, if any. */
  action?: "resume" | "retry" | "install" | "enable" | "allow" | "choose" | "signin";
  actionLabel?: string;
  /** The open card's own words say it already: there only the button is drawn. */
  said?: boolean;
  /** The same beside what the widget last said, where there is one line for both (a folded card): "14 min ago". */
  brief?: string;
}

/** An app's error in words a person can read ("The parcel service did not answer."), or nothing: a program's own message says nothing to them. */
export function plainError(error: string | undefined): string | undefined {
  const t = error?.trim() ?? "";
  // The host's "Could not reach the portal: error sending request …": what a person can use stands before the colon.
  const head = /^(Could not [a-z' ]{4,60}): (?=.*[a-z])/.exec(t)?.[1];
  return /^[A-Z][^{}<>`\n]*\s[^{}<>`\n]*[.!?]$/.test(t) && !/\b(undefined|null|NaN|is not a function|[A-Z]\w*(Error|Exception))\b/.test(t) ? t : head && `${head}.`;
}

/** "Updated 14 min ago" for data that is old enough to say so. */
const ageOf = (at: number | null | undefined, now: number): string => (at && now - at >= 60_000 ? updatedAgo(at, now) : "");
const briefly = (age: string, else_: string): string => age.replace(/^Updated /, "") || else_;

/**
 * The state line of a widget: `Updated 14 min ago` when stale, the reason and a Resume button when paused, what went wrong, how old
 * what it shows is and Retry when it could not be read,
 * and why an app that is off shows nothing new. A widget keeps its last data underneath a line (the app being off or closed never
 * blanks it, D29), except `off`, which has none to show.
 */
export function statusLine(s: Pick<WidgetState, "status" | "updatedAt" | "reason" | "error" | "throttled"> | undefined, now: number, appName = "This app"): StatusLine | null {
  if (!s) return null;
  switch (s.status) {
    case "stale": return { tone: "warn", text: updatedAgo(s.updatedAt, now) || "Out of date" };
    case "paused": {
      const why = s.reason || WIDGET_BUDGET.pausedReason, age = ageOf(s.updatedAt, now);
      return { tone: "warn", text: age ? `${why.replace(/\.$/, "")}. ${age}.` : why, brief: "paused", action: "resume", actionLabel: "Resume" };
    }
    case "error": {
      const why = plainError(s.error), age = ageOf(s.updatedAt, now);
      // The Portal's own words when this computer is signed out there: trying again would only say the same.
      if (/^Sign in again\b/.test(why ?? "")) return { tone: "warn", text: `You are signed out.${age ? ` ${age}.` : ""}`, brief: "signed out", action: "signin", actionLabel: "Sign in" };
      const text = why ? `${why.startsWith("Could not ") ? "" : "Could not refresh: "}${why}${age ? ` ${age}.` : ""}` : age ? `Could not refresh. ${age}.` : "Could not refresh";
      return { tone: "warn", text, brief: briefly(age, "not refreshed"), action: "retry", actionLabel: "Retry" };
    }
    case "off":
      return s.reason === "not_installed" ? { tone: "info", text: `${appName} is not installed.`, action: "install", actionLabel: "Install" }
        : s.reason === "disabled" ? { tone: "info", text: `${appName} is off.`, action: "enable", actionLabel: "Turn on" }
        : { tone: "info", text: "This widget is no longer available." };
    default: return s.throttled ? { tone: "info", text: "Refreshing less often to save power" } : null;
  }
}

/** What a place with one short line adds to a widget's words when they are not of now: "3 h ago". Nothing while it is fresh. */
export function oldWords(s: Pick<WidgetState, "status" | "updatedAt"> | undefined, now: number): string {
  return s && ["stale", "paused", "error"].includes(s.status) ? briefly(ageOf(s.updatedAt, now), "") : "";
}

/** LIB-13: a widget whose app was turned off is paused, not gone: its tile keeps its place and says Paused until the app is back on. */
export const pausedByAppOff = (s: Pick<WidgetState, "status" | "reason"> | undefined): boolean => s?.status === "off" && s.reason === "disabled";

/** Whether a widget button may call this action: only the app's own declared actions (a widget cannot call an undeclared one). */
export function buttonAllowed(app: ShellApp | undefined, actionId: string): boolean {
  return !!app && (app.manifest.actions ?? []).some((a) => a.id === actionId);
}
