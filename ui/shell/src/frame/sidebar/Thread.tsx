// Thread layout (docs/design/sidebar-redesign/DESIGN.md, direction E "Thread + Lens", and "Adaptive sidebar"). One list in three
// lenses, one tap apart: Day (stacks as beads on a time spine, newest first), Stacks (groups in the person's own order) and
// Tabs (one flat list). The lens is remembered per app (state/sidebar.ts `lensFor`; a small dot says it came from the app).
// It adapts to the shell: an app header with the focused app's quick actions, rows of apps that are not open or on screen step
// back (`data-back`), and with two or more panes open a pane map and a pane mark on each row that is on screen. The pure parts
// (beads, lenses, app context, pane map) are state/threadModel.ts; rows are the shared EntryRow. Styles: thread.css.
// Today's closed tabs (TAB-33) are listed in the Earlier fold of the Day and Tabs lenses and found by the Tabs filter; the
// ribbon behind the Now marker can be scrubbed by pointer and arrow keys (TAB-11), and while it is, the list says what was
// open at that hour, with Restore and "Reopen this hour" (state/sidebarHistory.ts, ClosedTabs.tsx). Escape returns to now.
import "./thread.css";
import { Fragment, type ComponentChildren, type RenderableProps } from "preact";
import { memo } from "preact/compat";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Field, Icon, RollingTally, rovingNext, shortcutTitle } from "@mini/kit";
import { addToSplit } from "../../state/splitAdd";
import { toolbarCall, toolbarStates } from "../../state/toolbar";
import { sidebarRowsPrivate } from "@mini/types";
import { api } from "../../api/client";
import { announce } from "../../state/announce";
import { accentFor, accentPref, contrastPref } from "../../state/appearance";
import { appLooks, effectiveLook } from "../../state/appLooks";
import { liftGroups, liftLens, liftRows } from "../../state/attention";
import { attendedEntries, attentionLookup } from "../../state/attentionStore";
import { floated, lastVisit, liftTabs, notNowResurface, resurfaceNotNow, setTabsSort, tabsSort, weightOf } from "../../state/gravity";
import { resurfaceOf, resurfaceSentence, type Resurface } from "../../state/gravityResurface";
import { firstOffer, noteInFront, notesBeside, resurfaceOfNote, resurfaceOfNotesBeside } from "../../state/gravityFront";
import { eventsNow, resurfaceOfEvents } from "../../state/gravitySoon";
import { frameById } from "../bridge";
import { focusItsFrame } from "../focusReturn";
import { labGravity, labKin } from "../../state/labs";
import { isOtherItem } from "../../state/otherWorkspaceModel";
import { pageIcon, pageTitle } from "../../state/pages";
import { filterLens } from "../../state/tabFilter";
import { kinGraph, kinLabel, kinMarkLabel, kinRelLabel, kinThreadListed, type KinGraph } from "../../state/rooms";
import { currentRoom, hiddenKinKeys, hideKin, kinSeenNames, kinShowsAll, kinShown, rooms, toggleKin } from "../../state/roomsStore";
import { CORE, type ViewItem } from "../../state/layout";
import { appName, closedRows, sidebarLayoutEntries as entries, folded, lensFor, lensIsAuto, now, setLens, toggleFold } from "../../state/sidebar";
import { clockLabel, closedToday, hourSpan, openAtHour, scrubAtPoint, scrubKey, type HourOpen } from "../../state/sidebarHistory";
import { filterLine, tabMatches } from "../../state/tabFilter";
import { TABS_SORTS, daysSince, foldPile, keyOf, pileSubtitle, weighLens, type Pile, type SbEntry, type TabsSort } from "../../state/sidebarModel";
import { activeWorkspaceId, appById, focusView, focused, isRuntimeWindow, itemTitle, layout, resolvedTheme, sidebarFocused, sidebarSheet, sidebarWidth, toast } from "../../state/store";
import {
  LENSES, NO_PILE, appContext, buildLensStacks, buildLensTabs, buildThread, isBack, onScreenApps, paneColumns, paneMap,
  type AppContext, type Bead, type Lens, type LensGroup, type PaneCell, type PaneMap, type RibbonHour,
} from "../../state/threadModel";
import { viewRows } from "../../state/viewRows";
import { pressTopbarAction, running, strip } from "../../state/topbarActions";
import { focusStop } from "./listStops";
import { useChoiceGlide } from "./sidebarMotion";
import { sidebarCommand } from "./commands";
import { endDrag, placeExternal, sbDrag } from "./dnd";
import { AllRow, EarlierFold, EntryIcon, EntryRow, foldKey, laterMeta, Moon, PANE_LABEL, type MenuAt } from "./rows";
import { KinThread, focusRowOf } from "./Rooms";
import { KinLooseOffers } from "./kinLoose";
import { GravitySank, sankNotice } from "./GravitySank";
import { newlySunk } from "../../state/gravitySank";
import { PileThumbs, pileDrop, TIDY_LABEL } from "./Stacks";
import { GroupMenuHost } from "./GroupMenu";
import { openTidy } from "./tidyApply";
import { openRows } from "../../state/openApps";
import { TidyOffer, tidyOfferTabs } from "./TidyOffer";
import { TidyReview } from "./TidyReview";
import { ClosedRow, ClosedToday, reopenClosedRows } from "./ClosedTabs";

// ---------------------------------------------------------------- what is in front

interface View {
  /** The app of the focused pane; null on a core page (Settings, Library) or with nothing open. */
  appId: string | null;
  ctx: AppContext;
  map: PaneMap;
}

/** A pane's name in the pane map: a core page goes by its own title ("Settings"), never "core". */
/** Option on a Mac, Alt elsewhere: the key that makes New tab open in a split. */
const ALT = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌥" : "Alt";
const paneName = (appId: string, viewId: string, item?: ViewItem) => (item && isOtherItem(item) ? itemTitle(item).app : appId === CORE ? pageTitle(viewId) : appName(appId));

/** The focused app, which apps are in front and the split. Reads signals: call it while rendering. */
function viewOf(): View {
  const f = sidebarFocused.value;
  const appId = f && f.appId !== CORE ? f.appId : null;
  const list = entries.value;
  return { appId, ctx: appContext(appId, onScreenApps(layout.value), list), map: paneMap(layout.value, f?.id, list, paneName, viewRows.value) };
}

/** The app's accent for the Now marker and its bead (its own look, else the global accent); null for the system accent. */
function accentOf(appId: string | null): string | null {
  if (!appId) return null;
  return accentFor(effectiveLook(appId, appLooks.value, accentPref.value, contrastPref.value).accent, resolvedTheme.value).accent;
}
const accentVar = (appId: string | null) => accentOf(appId) ?? "var(--sb-accent)";

/** Open or folded, by the `folded` set's convention: ids open by default are listed when folded, the others as `open:<id>` when opened. */
const isOpen = (id: string, defaultOpen: boolean) => (defaultOpen ? !folded.value.has(id) : folded.value.has(`open:${id}`));
const flip = (id: string, defaultOpen: boolean) => toggleFold(defaultOpen ? id : `open:${id}`);
/** Below this sidebar width (px) a tab row leaves out its group name so the tab title keeps room: the title needs about 90 px. */
const GROUP_NAME_MIN_SIDEBAR = 240;
/** The three views and the way back to the app's own need about 184 px of the sidebar; each quick action beside them needs 28. */
const LENS_ROOM = 184, ACT_ROOM = 28;
/** How many quick actions fit beside the views, three at most. The top bar has all of them at every width. */
export const actsThatFit = (width: number) => Math.max(0, Math.min(3, Math.floor((width - LENS_ROOM) / ACT_ROOM)));

// ---------------------------------------------------------------- header: app, lens, pane map

/** Radio group (arrow keys move the choice, Home and End jump). The dot says the choice came from the app; the arrow button goes back to it. */
function LensControl({ appId }: { appId: string | null }) {
  const cur = lensFor(appId);
  const auto = lensIsAuto(appId);
  const ref = useRef<HTMLDivElement>(null);
  useChoiceGlide(ref, cur);
  const items = LENSES.map((l) => ({ value: l.id }));
  const pick = (l: Lens) => setLens(appId, l);
  const move = (ev: KeyboardEvent) => {
    const key = ev.key === "ArrowDown" ? "ArrowRight" : ev.key === "ArrowUp" ? "ArrowLeft" : ev.key;
    const next = rovingNext(items, cur, key);
    if (!next) return;
    ev.preventDefault();
    pick(next.value);
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
  };
  return (
    <div ref={ref} class="th-lens" role="radiogroup" aria-label="Sidebar view" onKeyDown={move} style={{ flex: 1, minWidth: 0 }}>
      {LENSES.map((l) => {
        const on = l.id === cur;
        return (
          // biome-ignore lint/a11y/useSemanticElements: a roving-tabindex radiogroup of styled buttons, per the ARIA radio group pattern
          <button key={l.id} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} title={on && auto ? `${l.hint}. The dot means Mini chose this view for this app.` : l.hint}
            aria-label={on && auto ? `${l.label}, chosen for this app` : undefined} onClick={() => pick(l.id)}>
            <span class="th-lbl">{l.label}</span>
            {on && auto && <i class="th-auto" data-rest="hover" aria-hidden="true" />}
          </button>
        );
      })}
      {!auto && appId && <button type="button" class="th-reset" data-rest="hover" aria-label="Back to the view chosen for this app" title="Back to the view chosen for this app" onClick={() => setLens(appId, null)}><Icon name="refresh" size={12} /></button>}
    </div>
  );
}

/** One cell of the pane map. Click focuses the pane; a sidebar row dropped on it opens there (the existing sidebar drag and drop). */
function CellButton({ c, span }: { c: PaneCell; span: PaneMap["span"] }) {
  const [over, setOver] = useState(false);
  const name = c.appId === CORE ? c.title : appName(c.appId);
  // A page of Mini has no app picture: its mark is the page's own, as in the pane's bar.
  const page = c.appId === CORE ? layout.value.items.find((i) => i.id === c.id)?.viewId ?? "" : "";
  const label = [c.dock ? "Dock" : name, c.title !== name ? c.title : "", PANE_LABEL[c.pane]].filter(Boolean).join(", ");
  const drop = (ev: DragEvent) => {
    const src = sbDrag.value;
    setOver(false);
    if (!src) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (src.appId === c.appId) { focusView(c.id); void sidebarCommand(src, "activate"); endDrag(); return; }
    endDrag();
    placeExternal({ appId: src.appId, title: src.title, x: ev.clientX, y: ev.clientY, entry: src }, c.dock ? "dock" : `swap:${c.col}`);
  };
  return (
    <button type="button" class="th-cell" aria-pressed={c.focused} aria-label={label} title={label} data-over={over ? "" : undefined} data-dock={c.dock ? "" : undefined}
      style={c.dock ? { gridColumn: span === "all" ? "1 / -1" : "1", gridRow: 2 } : { gridColumn: c.col + 1, gridRow: 1 }}
      onClick={() => focusView(c.id)}
      onDragOver={(ev: DragEvent) => { if (!sbDrag.value) return; ev.preventDefault(); if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move"; if (!over) setOver(true); }}
      onDragLeave={(ev: DragEvent) => { if (!(ev.relatedTarget instanceof Node && ev.currentTarget instanceof Node && ev.currentTarget.contains(ev.relatedTarget))) setOver(false); }}
      onDrop={drop}>
      {page ? <Icon name={pageIcon(page.split("/")[0] ?? "")} size={13} /> : <AppIcon src={api.iconUrl(c.appId)} size={13} fallback="box" />}
      <span class="t">{c.dock ? "Dock" : c.title}</span>
    </button>
  );
}

/** The split as a small proportional map: a cell per column sized by its weight, the dock as a strip under the first column or all of them. */
function PaneMapView({ map }: { map: PaneMap }) {
  return (
    <div class="th-map" role="toolbar" aria-label="Open panes" style={{ gridTemplateColumns: paneColumns(map) }}>
      {map.cells.map((c) => <CellButton key={c.id} c={c} span={map.span} />)}
      {map.dock && <CellButton c={map.dock} span={map.span} />}
    </div>
  );
}

/**
 * Goes under the search pill: the lens control with, on its right, up to three of the focused app's own quick actions, as many as
 * fit beside the views (those of its `topbar.actions` that the top bar keeps under its own More; the rest are in sight there already,
 * and room kept for them here left the views squeezed beside a gap; shown on hover or focus, docs/dev/SIMPLE_FIRST.md), and
 * with two or more panes the pane map. The app's name is in the top bar, so it is not repeated here. In the Browser's tab sidebar (`compact`) the tab actions take
 * the lens's place.
 */
export function ThreadHeader({ compact = false, children }: RenderableProps<{ compact?: boolean }>) {
  const v = viewOf();
  const s = strip.value;
  const acts = v.appId && s && !s.preview && s.appId === v.appId ? sidebarSheet.value ? [...s.model.visible, ...s.model.more].slice(0, 3) : (compact ? [...s.model.visible, ...s.model.more] : s.model.more).slice(0, actsThatFit(sidebarWidth.value)) : [];
  const name = v.appId ? appById.value.get(v.appId)?.manifest.name ?? appName(v.appId) : "";
  const f = sidebarFocused.value;
  const toolbar = f ? toolbarStates.value[f.id] : undefined;
  const create = toolbar?.items.find((item) => item.id === "menu:newTab");
  const downloads = toolbar?.items.find((item) => item.id === "downloads");
  const press = (id: string, from?: Element) => {
    if (!f) return;
    sidebarSheet.value = false;
    void toolbarCall(f.id, "toolbar.item", { id });
    // What opens has keys of its own (Escape closes it, / searches it): a frame may not take the keyboard from the button pressed here.
    if (from) focusItsFrame(f.id, from);
  };
  const newTab = (e: MouseEvent) => { if (e.altKey && !isRuntimeWindow) { sidebarSheet.value = false; addToSplit("page"); } else if (create) press(create.id); };
  const newTabTitle = create && `${create.shortcut ? shortcutTitle(create.title, create.shortcut) : create.title}${isRuntimeWindow ? "" : ` · ${ALT}-click: in a split`}`;
  const corePage = compact && !v.appId && f && f.appId === CORE ? pageTitle(f.viewId) : "";
  return (
    <div class="th-head" style={{ "--th-accent": accentVar(v.appId) }}>
      {/* In the tab sidebar the row is always there, so the list below never jumps when focus moves to a core page or is still
          settling: the app (icon, name, quick actions), else the core page's title, else an empty row of the same height. */}
      {compact && !v.appId && <div class="th-app" aria-hidden={corePage ? undefined : "true"}>{corePage && <span class="nm" data-cut-tip="">{corePage}</span>}</div>}
      {compact && toolbar && create ? (
        <div class="th-tab-actions" role="toolbar" aria-label="Tab actions">
          <button type="button" class="sb-allapps" disabled={create.disabled}
            onClick={newTab} title={newTabTitle}>
            <Icon name={create.icon} size={15} /><span class="t">{create.title}</span>
          </button>
          {children}
          {toolbar.menu.filter((a) => a.id === "menu:history" || a.id === "menu:bookmarks").map((a) => (
            <button key={a.id} type="button" class="sb-ib" aria-label={a.label} title={a.label} disabled={a.disabled} onClick={(e) => press(a.id, e.currentTarget)}>
              <Icon name={a.icon ?? "list"} size={15} />
            </button>
          ))}
          {downloads && <button type="button" class="sb-ib" aria-label={downloads.title} title={downloads.title} disabled={downloads.disabled}
            data-dot={downloads.dot} onClick={(e) => press(downloads.id, e.currentTarget)}><Icon name={downloads.icon} size={15} /></button>}
        </div>
      ) : compact && v.appId && (
        <div class="th-app">
          <AppIcon src={api.iconUrl(v.appId)} size={16} fallback="box" />
          <span class="nm" data-cut-tip="">{name}</span>
          {children}
          {acts.map((a) => (
            <button key={a.id} type="button" class="sb-ib" aria-label={a.title} title={a.shortcut ? shortcutTitle(a.title, a.shortcut) : a.title}
              disabled={running.value.has(`${v.appId}/${a.id}`)} onClick={() => { if (v.appId) void pressTopbarAction(v.appId, a); }}>
              <Icon name={a.icon} size={14} />
            </button>
          ))}
        </div>
      )}
      {!compact && (
        <div data-rest-scope="" style={{ display: "flex", alignItems: "center", gap: "var(--sp-05)", minWidth: 0 }}>
          <LensControl appId={v.appId} />
          {children}
          {/* With a view chosen by hand the row of tab buttons is not there, and a new tab was only in a menu. */}
          {create && <button type="button" class="sb-ib" aria-label={create.title} title={newTabTitle} disabled={create.disabled} onClick={newTab}><Icon name={create.icon} size={15} /></button>}
          {acts.map((a) => (
            <button key={a.id} type="button" class="sb-ib" data-rest="hover" aria-label={a.title} title={a.shortcut ? shortcutTitle(a.title, a.shortcut) : a.title}
              disabled={running.value.has(`${v.appId}/${a.id}`)} onClick={() => { if (v.appId) void pressTopbarAction(v.appId, a); }}>
              <Icon name={a.icon} size={14} />
            </button>
          ))}
        </div>
      )}
      {v.map.cells.length + Number(!!v.map.dock) > 1 && <PaneMapView map={v.map} />}
    </div>
  );
}

/** How many tabs the Tabs lens lists before it shows its filter box and sort switch. Tests of the filter itself set it to 0. */
export const tabTools = { from: 8 };

// ---------------------------------------------------------------- Gravity (lab)

/** The Tabs lens's order, shown only with the Gravity lab on: a radio group like the lens control (arrow keys move the choice). */
function SortControl() {
  const cur = tabsSort.value;
  const ref = useRef<HTMLDivElement>(null);
  useChoiceGlide(ref, cur);
  const items = TABS_SORTS.map((s) => ({ value: s.id }));
  const move = (ev: KeyboardEvent) => {
    const key = ev.key === "ArrowDown" ? "ArrowRight" : ev.key === "ArrowUp" ? "ArrowLeft" : ev.key;
    const next = rovingNext(items, cur, key);
    if (!next) return;
    ev.preventDefault();
    setTabsSort(next.value as TabsSort);
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
  };
  return (
    <div ref={ref} class="th-lens th-sort" role="radiogroup" aria-label="Sort tabs" onKeyDown={move}>
      <span class="th-sort-l" aria-hidden="true">Sort</span>
      {TABS_SORTS.map((s) => {
        const on = s.id === cur;
        return (
          // biome-ignore lint/a11y/useSemanticElements: a roving-tabindex radiogroup of styled buttons, per the ARIA radio group pattern
          <button key={s.id} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} title={s.hint} onClick={() => setTabsSort(s.id)}>{s.label}</button>
        );
      })}
    </div>
  );
}

/** A tab that floated back (visited again and again in a short time): a brief word in the accent, faded in unless motion is reduced. */
const FloatCue = () => <span class="th-float" aria-hidden="true">back</span>;

/** How long the toast's Undo stays up after related tabs were brought back. */
export const RESURFACE_UNDO_MS = 10_000;

/**
 * Bring the offered tabs back (the person's press): they leave Later and float up with the "back" cue. A toast offers Undo,
 * which puts back only the weights nothing has changed since. Returns the keys brought back.
 */
export function bringBack(offer: Resurface, now: number = Date.now()): string[] {
  const keys = offer.rows.map((r) => keyOf(r.entry));
  const undo = liftTabs(keys, now);
  const words = keys.length === 1 ? `Brought “${offer.rows[0].entry.title}” back from Later.` : `Brought ${keys.length} tabs back from Later.`;
  announce(words);
  toast(words, {
    action: "Undo", ttl: RESURFACE_UNDO_MS, icon: "history", undo: true,
    onAction: () => {
      const n = undo();
      if (!labGravity.peek()) return;
      announce(n ? (n === 1 ? "Put back in Later." : `Put ${n} tabs back in Later.`) : "Those tabs were opened since, so they stay up.");
    },
  });
  return keys;
}

/**
 * Sunk tabs related to the row in front (Gravity, by weight): the reason for each, and two presses. Nothing moves until
 * "Bring back" is pressed; "Not now" hides this offer for the session.
 */
function RelatedSunk({ offer, onBrought, onNotNow }: { offer: Resurface; onBrought: (keys: string[]) => void; onNotNow: () => void }) {
  const n = offer.rows.length;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a panel of the list, not a form; a fieldset brings a form's box and disabled semantics
    <div class="th-resurface" role="group" aria-label={`Tabs in Later related to ${offer.about}`}>
      <p class="th-rs-t">{resurfaceSentence(offer)}</p>
      <ul class="th-rs-list">
        {offer.rows.map((r) => (
          <li key={keyOf(r.entry)}>
            <EntryIcon e={r.entry} size={13} />
            <span class="t" data-cut-tip="">{r.entry.title}</span>
            <span class="sb-meta">{r.why}</span>
          </li>
        ))}
      </ul>
      <div class="th-rs-acts">
        <Button kind="primary" size="sm" label={n === 1 ? `Bring back ${offer.rows[0].entry.title}` : `Bring back ${n} tabs`} onClick={() => onBrought(bringBack(offer))}>Bring back</Button>
        <Button kind="ghost" size="sm" label={`Not now, keep ${n === 1 ? "it" : "them"} in Later`} onClick={() => { notNowResurface(offer.id); onNotNow(); }}>Not now</Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the list

/**
 * Tabs touched per hour today, coloured by stack. Read as a picture; the label gives the numbers. It is also a slider (TAB-11):
 * drag across it, or use the arrow keys, Home and End, to go back through the day; `at` is the hour scrubbed to (null: now).
 * Escape, or End, comes back to now.
 */
function Ribbon({ hours, at, onScrub, valueText }: { hours: RibbonHour[]; at: number | null; onScrub: (at: number | null) => void; valueText: (at: number | null) => string }) {
  const total = (h: RibbonHour) => h.segs.reduce((n, s) => n + s.n, 0);
  const max = Math.max(1, ...hours.map(total));
  const label = `Tabs touched today by hour: ${hours.map((h) => `${h.label} ${total(h)}`).join(", ")}`;
  const last = hours.length - 1;
  const cur = at ?? last;
  const dragging = useRef(false);
  const pick = (ev: PointerEvent) => {
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    onScrub(scrubAtPoint(ev.clientX, r.left, r.width, hours.length));
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
    // Escape at now is not the ribbon's: it goes on to whatever else listens (a kin thread, the panel).
    if (ev.key === "Escape" && at === null) return;
    const next = scrubKey(ev.key, at, hours.length);
    if (next === undefined) return;
    ev.preventDefault();
    ev.stopPropagation();
    onScrub(next);
  };
  return (
    <>
      <span class="sr-only">{label}</span>
      <div class="th-ribbon" role="slider" tabIndex={0} aria-label="Go back through today" aria-orientation="horizontal"
        aria-valuemin={0} aria-valuemax={last} aria-valuenow={cur} aria-valuetext={valueText(at)} data-scrub={at === null ? undefined : ""}
        onKeyDown={onKey}
        onPointerDown={(ev: PointerEvent) => {
          if (ev.button !== 0) return;
          dragging.current = true;
          const el = ev.currentTarget as HTMLElement;
          el.setPointerCapture?.(ev.pointerId);
          el.focus();
          pick(ev);
        }}
        onPointerMove={(ev: PointerEvent) => { if (dragging.current) pick(ev); }}
        onPointerUp={() => { dragging.current = false; }}
        onPointerCancel={() => { dragging.current = false; }}>
        {hours.map((h, i) => {
          const n = total(h);
          return (
            <span class="col" key={h.hour} aria-hidden="true" data-at={at !== null && i === cur ? "" : undefined} data-after={at !== null && i > cur ? "" : undefined}>
              {n === 0 ? <span class="bars none" /> : (
                <span class="bars" style={{ height: `${Math.round((n / max) * 100)}%` }}>
                  {h.segs.map((s) => <i key={s.id} style={{ "--c": s.color, flexGrow: s.n }} />)}
                </span>
              )}
              {(i % 3 === 0 || i === last || (at !== null && i === cur)) && <span class="hr" aria-hidden="true">{h.label}</span>}
            </span>
          );
        })}
      </div>
    </>
  );
}

/** Drawn again for what it reads itself, not each time the sidebar around it is: with hundreds of rows that is most of the work. */
export const ThreadList = memo(ThreadListImpl);

function ThreadListImpl({ onMenu, tabScope, search }: {
  onMenu: (m: MenuAt) => void;
  tabScope?: string;
  search?: { open: boolean; show: () => void; close: () => void };
}) {
  const v = viewOf();
  const lens = lensFor(v.appId);
  const root = useRef<HTMLDivElement>(null);
  // Only the current Sidebar visit may report a delayed batch reopen, even after A → B → A.
  const reopenVisit = useRef(0);
  useLayoutEffect(() => activeWorkspaceId.subscribe(() => { reopenVisit.current++; }), []);
  // What needs you, first (lab): the rows carry the shell's own unread mark, and in Stacks and Tabs the ones that call for the
  // person lead. With the lab off (or locked, or presenting) the entries are the sidebar's own and every row is idle, so
  // each lift below hands its input back. Day is a timeline and keeps its order.
  const list = tabScope ? attendedEntries.value.filter((e) => e.appId === tabScope && e.kind === "tab") : attendedEntries.value;
  // With one app's tabs alone, what is new in that app stays in sight over them (the Browser's watched pages that changed).
  const fresh = tabScope ? attendedEntries.value.filter((e) => e.appId === tabScope && e.kind === "item" && e.state?.unread).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)) : [];
  const freshTitle = fresh[0]?.group?.title;
  const att = attentionLookup.value;
  // The open stack follows the selected row. A stack the person opened or folded by hand holds only until the selection moves on.
  const selected = list.find((e) => e.selected);
  const sel = selected ? keyOf(selected) : "";
  const [pick, setPick] = useState<{ sel: string; id: string } | null>(null);
  const [tabQuery, setTabQuery] = useState("");
  // The filter belongs to the Tabs lens: leaving it (another lens, or an app remembered with another lens) clears it.
  useEffect(() => { if (lens !== "tabs") setTabQuery(""); }, [lens]);
  // TAB-11: the hour the ribbon is scrubbed to (its column), or null for now. It belongs to the Day lens too.
  const [scrub, setScrub] = useState<number | null>(null);
  useEffect(() => { if (lens !== "day") setScrub(null); }, [lens]);
  const chosen = pick && pick.sel === sel ? pick.id : undefined;

  const t = now.value;
  // TAB-33: today's closed tabs, newest first, for the Earlier fold (Day, Tabs), the Tabs filter and the ribbon.
  const closed = closedToday(tabScope ? closedRows.value.filter((e) => e.appId === tabScope) : closedRows.value, t);
  const day = lens === "day" ? buildThread(list, t, appName, v.ctx, chosen, closed) : null;
  const lensStacks = lens === "stacks" ? buildLensStacks(list, t, appName, v.ctx) : null;
  const stacks = lensStacks
    ? { ...lensStacks, groups: liftGroups(lensStacks.groups, (g) => g.pile.entries, att), loose: liftRows(lensStacks.loose, (e) => e, att) }
    : null;
  // Gravity (lab): "Most used" re-sorts the same rows, heaviest first, and light tabs left alone for days sink into Later (a tab
  // on screen in a pane never does). With the lab off `tabsSort` is always "recent", and Recent never sinks anything.
  // An app's ordered tabs keep their positions. Workspace sorting applies again in the full sidebar.
  const gravity = !tabScope && labGravity.value;
  const byWeight = gravity && tabsSort.value === "weight";
  const lensTabs = lens === "tabs" ? buildLensTabs(list, t, appName, v.ctx) : null;
  const weighed = lensTabs
    ? byWeight
      ? { ...lensTabs, ...weighLens(lensTabs, (e) => weightOf(e, t), t, { lastVisit: (e) => lastVisit(e, t), keep: (e) => v.map.paneOf(e) !== null }) }
      : { ...lensTabs, sunk: [] as typeof lensTabs.rows }
    : null;
  // After the weight sort, so the two compose: attention tiers first, weight or recency inside the idle tier. A sunk or folded
  // tab that calls for the person comes back onto the list, before the offer and the "sank" notice below read what sank.
  const tabs = weighed && !tabScope ? { ...weighed, ...liftLens(weighed, att) } : weighed;
  const lifted = byWeight ? floated.value : null;
  // Gravity (lab): sunk tabs related to the row in front are offered back, only on the person's press.
  const rowPrivate = (e: SbEntry) => e.private ?? sidebarRowsPrivate(appById.value.get(e.appId)?.manifest);
  // The note open in the focused Notes pane comes first (state/gravityFront.ts: what it links to, saved from or opened), then an
  // event on now or soon in Schedule (state/gravitySoon.ts: the pages it links to), then the row in front, then a note open in a
  // Notes pane on screen beside the focused one ("which is open in another pane"). A file open in the Editor counts as a note.
  // Not now sets one offer aside and lets the next reason in this order speak, each event and each note beside on its own.
  const sunkRows = tabs && byWeight && gravity ? tabs.sunk.map((r) => r.entry) : null;
  if (sunkRows) void openRows.value; // `frameById` below tells nobody when a view goes: these rows do
  const shownOffer = sunkRows
    ? firstOffer([
      () => resurfaceOfNote(noteInFront(focused.value), sunkRows, rowPrivate),
      ...eventsNow(t, (id) => !!frameById(id)).map((ev) => () => resurfaceOfEvents([ev], sunkRows, t, rowPrivate)),
      () => resurfaceOf(selected, sunkRows, list, rowPrivate),
      ...notesBeside(layout.value, focused.value?.id).map((n) => () => resurfaceOfNotesBeside([n], sunkRows, rowPrivate)),
    ], resurfaceNotNow.value)
    : null;
  // Gravity (lab): tabs that sank since the person last looked are named once, with why, when no related offer is up.
  const sunkNow = tabs && byWeight && gravity ? newlySunk(tabs.sunk.map((r) => r.entry), (e) => lastVisit(e, t), {}, rowPrivate) : [];
  const sank = sunkNow.length && !shownOffer ? sankNotice(sunkNow.map((r) => r.entry), (e) => lastVisit(e, t), t, rowPrivate) : null;
  /** After "Bring back" the offer goes: the keyboard moves to the first tab brought back. */
  const focusBrought = (keys: string[]) => requestAnimationFrame(() => {
    const row = [...(root.current?.querySelectorAll<HTMLElement>(".sb-item[data-entry]") ?? [])].find((el) => el.dataset.entry === keys[0]);
    row?.querySelector<HTMLElement>(".sb-r")?.focus();
  });
  /** After "Show" the notice goes and Later opens: the keyboard moves to the first tab that sank. */
  const focusSunk = (keys: string[]) => requestAnimationFrame(() => {
    const row = [...(root.current?.querySelectorAll<HTMLElement>(".th-later .sb-item[data-entry]") ?? [])].find((el) => el.dataset.entry === keys[0]);
    row?.querySelector<HTMLElement>(".sb-r")?.focus();
  });
  /** After "Not now" the offer goes too: the keyboard goes back to the row it was about, else to the first row of the list. */
  const focusFront = () => requestAnimationFrame(() => {
    const rows = [...(root.current?.querySelectorAll<HTMLElement>(".sb-item[data-entry]") ?? [])];
    (rows.find((el) => el.dataset.entry === sel) ?? rows[0])?.querySelector<HTMLElement>(".sb-r")?.focus();
  });

  // ---- Kin (lab), the same pull-a-thread as the Rooms sidebar (Rooms.tsx `KinThread`): a small mark on rows that have kin,
  // "Show related" in the row menu and on K, the thread listed under the row, every row on it lit and the rest dimmed. Looking
  // changes nothing; moving or stacking waits for the person's press in the thread, with Undo.
  const graph: KinGraph | null = labKin.value ? kinGraph(list, rooms.value, hiddenKinKeys.value, kinSeenNames.value) : null;
  const requestedKey = graph && kinShown.value && list.some((e) => keyOf(e) === kinShown.value) ? kinShown.value : null;
  // The capped thread, or all of it after "Show all" (Rooms.tsx `KinThread`); the rows lit are those listed.
  const kinListed = requestedKey && graph ? kinThreadListed(graph, requestedKey, kinShowsAll(requestedKey)) : null;
  const kinThread = kinListed?.list ?? [];
  const shownKey = kinThread.length ? requestedKey : null;
  const kinMore = kinListed?.more ?? 0;
  const kinAll = kinListed?.all ?? false;
  const kinBy = new Map(kinThread.map((r) => [r.key, r] as const));
  const here = currentRoom.value;
  const menuFor = (m: MenuAt) => {
    const k = keyOf(m.e);
    if (graph?.of(k).length) onMenu({ ...m, kin: { run: () => { toggleKin(k); }, shown: shownKey === k } });
    else onMenu(m);
  };
  const drawn = new Set<string>();
  /** The kin words a row carries: its relation while a thread is shown, else the mark when it has kin. */
  const kinOf = (k: string): { meta?: ComponentChildren; metaLabel?: string; dim?: boolean } => {
    if (!graph) return {};
    const rel = kinBy.get(k);
    if (rel) {
      const words = (rel.depth ?? 1) > 1 ? (rel.dir === "from" ? "further back" : "further on") : kinLabel(rel.rel, rel.dir);
      return { meta: <span class="rm-kin-rel">{words}</span>, metaLabel: kinRelLabel(rel) };
    }
    const mine = graph.of(k);
    const mark = mine.length ? kinMarkLabel(mine, graph.ofCount(k)) : "";
    return {
      meta: mark ? <span class="rm-kin-mark" title={mark} aria-hidden="true"><Icon name="branch" size={12} /></span> : undefined,
      metaLabel: mark || undefined,
      dim: !!shownKey && shownKey !== k,
    };
  };

  const rowOf = (e: SbEntry, sibs: string, extra: { dim?: boolean; meta?: ComponentChildren; metaLabel?: string } = {}) => {
    const k = keyOf(e);
    const kin = kinOf(k);
    if (shownKey === k) drawn.add(k);
    return (
      <Fragment key={k}>
        <EntryRow node={{ entry: e, children: [] }} onMenu={menuFor} snooze back={isBack(v.ctx, e)} pane={v.map.paneOf(e)} sibs={sibs}
          kinKey={!!graph?.of(k).length} dim={extra.dim || kin.dim} meta={kin.meta || extra.meta ? <>{kin.meta}{extra.meta}</> : undefined}
          metaLabel={[kin.metaLabel, extra.metaLabel].filter(Boolean).join(", ") || undefined} />
        {shownKey === k && <KinThread entry={e} list={kinThread} more={kinMore} all={kinAll} here={here} />}
      </Fragment>
    );
  };

  /** An open group's rows (state/sidebarModel.ts `foldPile`), with the fold and the remembered choice the Browser layout's sections use. */
  const pileRows = (p: Pile, sibs: string) => {
    const { fresh, earlier, label, noun } = foldPile(p, t);
    const id = foldKey(p, noun);
    // `rowOf` marks a shown row as drawn, so the folded rows are built only while the fold is open: a row hidden in a closed
    // fold then still gets its related rows listed at the top (`away` below).
    const open = isOpen(id, false);
    return (
      <>
        {fresh.map((e) => rowOf(e, sibs))}
        {earlier.length > 0 && (
          <EarlierFold label={label} count={earlier.length} noun={noun} open={open} onToggle={() => flip(id, false)}>
            {open && earlier.map((e) => rowOf(e, sibs, { dim: true }))}
          </EarlierFold>
        )}
        {p.all && <AllRow e={p.all} />}
      </>
    );
  };

  // The Tabs lens's keys (TAB-14: the filter field and the arrow keys through the rows, `listKey` below), listened to on the
  // list itself like Kin's and before it, so an Escape the filter field takes does not also put a kin thread away.
  const tabKeys = useRef<(ev: KeyboardEvent) => void>(() => {});
  // TAB-11: Escape anywhere in the list while the ribbon is scrubbed comes back to now (the ribbon takes its own Escape).
  const scrubbing = useRef<number | null>(null);
  const scrubBack = useRef<() => void>(() => {});
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || ev.defaultPrevented || scrubbing.current === null || kinShown.peek()) return;
      ev.preventDefault();
      scrubBack.current();
    };
    el.addEventListener("keydown", onKey);
    return () => el.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onKey = (ev: KeyboardEvent) => tabKeys.current(ev);
    el.addEventListener("keydown", onKey);
    return () => el.removeEventListener("keydown", onKey);
  }, []);

  // K on a focused row shows (or hides) its kin; Escape puts everything back. Listened to on the list itself, so the rows
  // stay the shared EntryRow.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onKey = (ev: KeyboardEvent) => {
      if (!labKin.peek() || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const t = ev.target as HTMLElement;
      if ((ev.key === "k" || ev.key === "K") && t.classList?.contains("sb-r")) {
        const k = t.closest<HTMLElement>("[data-entry]")?.dataset.entry;
        if (!k) return;
        ev.preventDefault();
        toggleKin(k);
      } else if (ev.key === "Escape") {
        const k = kinShown.peek();
        if (!k) return;
        ev.preventDefault();
        hideKin();
        focusRowOf(k);
      }
    };
    el.addEventListener("keydown", onKey);
    return () => el.removeEventListener("keydown", onKey);
  }, []);

  /** A sunk tab in Later: how long ago it was last visited. Opening it floats it back (it is focused, then its visit counts). */
  const sunkRow = (e: SbEntry, sibs: string) => {
    const d = daysSince(lastVisit(e, t), t);
    return rowOf(e, sibs, { dim: true, metaLabel: `last opened ${d} ${d === 1 ? "day" : "days"} ago`, meta: <span class="sb-meta hx">{d} d ago</span> });
  };

  /** Later: snoozed rows, and in the weight sort the tabs that sank (Gravity). One disclosure, its count in its name. */
  const later = (items: { entry: SbEntry; label: string }[], sunk: SbEntry[] = []) => {
    const n = items.length + sunk.length;
    if (!n) return null;
    const open = isOpen("thread:later", false);
    const said = [items.length ? `${items.length} snoozed` : "", sunk.length ? `${sunk.length} ${sunk.length === 1 ? "tab" : "tabs"} not opened lately` : ""].filter(Boolean).join(", ");
    return (
      <div class="th-later">
        <button type="button" class="th-pill" aria-expanded={open} aria-label={`Later, ${said}`} onClick={() => flip("thread:later", false)}>
          <Moon size={13} /><span class="grow">Later</span><RollingTally class="sb-meta num" value={n} />
        </button>
        {open && items.map((l) => rowOf(l.entry, "later", { dim: true, ...laterMeta(l) }))}
        {open && sunk.length > 0 && items.length > 0 && <div class="sb-sechead">Not opened lately</div>}
        {open && sunk.map((e) => sunkRow(e, "later"))}
      </div>
    );
  };

  /** Tabs in no stack: one tray (open while one of them is on screen), with Tidy once there are two to group. */
  const tray = (loose: SbEntry[], active: boolean, piles: Pile[]) => {
    if (!loose.length) return null;
    const open = isOpen("thread:loose", active);
    return (
      <div class="th-tray">
        <TidyOffer loose={loose} piles={piles} />
        <div class="sb-loose">
          <span class="sb-fstack">{loose.slice(0, 3).map((e) => <EntryIcon key={keyOf(e)} e={e} size={13} />)}</span>
          <button type="button" class="t" aria-expanded={open} onClick={() => flip("thread:loose", active)}>{loose.length} ungrouped {loose.length === 1 ? "tab" : "tabs"}</button>
          {loose.length > 1 && tidyOfferTabs(loose) === null && <button type="button" class="sb-tidy" onClick={() => openTidy(loose, piles)} aria-label={TIDY_LABEL}><Icon name="wand" size={13} />Tidy</button>}
        </div>
        <TidyReview />
        <KinLooseOffers loose={loose} />
        {/* Folded, a tab with something new stays in sight, as in every other fold. */}
        {(open ? loose : loose.filter((e) => e.state?.unread)).map((e) => rowOf(e, "thread:loose"))}
      </div>
    );
  };

  // ---- Day: the thread
  const card = (b: Bead) => (
    <GroupMenuHost rows={b.pile.entries}>{(menu) => (
      <button type="button" class="th-card" aria-expanded={b.open} aria-label={`${b.pile.title}, ${pileSubtitle(b.pile)}${b.live ? ", agent working" : ""}`}
        onClick={() => setPick({ sel, id: b.open ? NO_PILE : b.id })} {...menu} {...pileDrop(b.pile)}>
        {!b.open && <PileThumbs p={b.pile} />}
        <span class="tx"><span class="nm" data-cut-tip="">{b.pile.title}</span><span class="sub" data-cut-tip="">{pileSubtitle(b.pile)}</span></span>
        <Icon name="right" size={10} />
      </button>
    )}</GroupMenuHost>
  );
  const bead = (b: Bead) => (
    <div class="sb-slot th-bead" key={b.id} style={{ "--c": b.color }}
      data-open={b.open ? "" : undefined} data-live={b.live ? "" : undefined} data-back={b.forward ? undefined : ""}
      data-focus={v.appId && b.pile.entries.some((e) => e.appId === v.appId) ? "" : undefined}>
      <div class="tm">{b.label}</div>
      <div class="bd">
        {card(b)}
        {b.open && pileRows(b.pile, `thread:${b.id}`)}
      </div>
    </div>
  );

  // ---- Day: a past hour of the ribbon (TAB-11): what was open then, still open or closed since, and the ways back
  const ribbonEl = () => root.current?.querySelector<HTMLElement>(".th-ribbon[role='slider']") ?? null;
  const backToNow = () => { setScrub(null); requestAnimationFrame(() => ribbonEl()?.focus()); };
  scrubbing.current = null;
  scrubBack.current = backToNow;
  const hourAt = (m: NonNullable<typeof day>, i: number): HourOpen | null => {
    const h = m.ribbon[i];
    if (!h) return null;
    const span = hourSpan(t, h.hour);
    return openAtHour(list, closed, span.start, span.end, t);
  };
  const hourView = (hv: HourOpen) => {
    const n = hv.live.length + hv.closed.length;
    const when = clockLabel(hv.start);
    const many = hv.closed.length === 1 ? "tab" : "tabs";
    return (
      <section class="th-hour" aria-label={`Open at ${when}`}>
        <div class="sb-sechead th-hour-h"><span class="grow">Open at {when}</span><span class="sb-meta num">{n} {n === 1 ? "tab" : "tabs"}</span></div>
        {hv.live.map((e) => rowOf(e, "thread:hour", { metaLabel: "still open" }))}
        {hv.closed.map((e) => <ClosedRow key={keyOf(e)} e={e} restore />)}
        {!n && <div class="sb-empty">No tabs were open at {hv.label}.</div>}
        <div class="th-hour-acts">
          {hv.closed.length > 0 && (
            <Button kind="primary" size="sm" label={`Reopen this hour: ${hv.closed.length} closed ${many} from ${hv.label}`}
              onClick={() => {
                const visit = ++reopenVisit.current, owner = root.current, workspace = activeWorkspaceId.peek();
                reopenClosedRows(hv.closed, hv.label, () => reopenVisit.current === visit && root.current === owner &&
                  !!owner?.isConnected && activeWorkspaceId.peek() === workspace);
                backToNow();
              }}>Reopen this hour</Button>
          )}
          <Button kind="ghost" size="sm" label="Back to now" onClick={backToNow}>Back to now</Button>
        </div>
      </section>
    );
  };

  const dayView = (m: NonNullable<typeof day>) => {
    const ribbonOpen = m.ribbon.length > 0 && isOpen("thread:ribbon", false);
    const at = ribbonOpen && scrub !== null && scrub < m.ribbon.length - 1 ? scrub : null;
    const hour = at === null ? null : hourAt(m, at);
    scrubbing.current = at;
    const valueText = (i: number | null) => {
      if (i === null) return `Now, ${m.now.label}`;
      const hv = hourAt(m, i);
      const n = hv ? hv.live.length + hv.closed.length : 0;
      return `${hv?.label ?? ""}, ${n} ${n === 1 ? "tab" : "tabs"} open${hv?.closed.length ? `, ${hv.closed.length} closed since` : ""}`;
    };
    const hasEarlier = !!m.earlier || closed.length > 0;
    const earlierOpen = hasEarlier ? isOpen("thread:earlier", false) : false;
    const earlierLabel = m.earlier?.label ?? "Earlier today";
    const nStacks = m.earlier?.beads.length ?? 0;
    const earlierCount = [nStacks ? `${nStacks} ${nStacks === 1 ? "group" : "groups"}` : "", closed.length ? `${closed.length} closed` : ""].filter(Boolean).join(", ");
    const empty = !m.beads.length && !hasEarlier && !m.loose.length;
    const tidyPiles = [...m.beads, ...(m.earlier?.beads ?? [])].map((b) => b.pile);
    return (
      <>
        <div class="th-day">
          {m.ribbon.length > 0 ? (
            <button type="button" class="sb-now th-now" aria-expanded={ribbonOpen} aria-label={`Now, ${m.now.label}. ${ribbonOpen ? "Hide" : "Show"} today's activity by hour`} onClick={() => { if (ribbonOpen) setScrub(null); flip("thread:ribbon", false); }}>
              <span class="tm">{m.now.label}</span>
              <span class="ln" />
            </button>
          ) : (
            <div class="sb-now th-now">
              <span class="sr-only">{`Now, ${m.now.label}`}</span>
              <div class="tm" aria-hidden="true">{m.now.label}</div>
              <div class="ln" aria-hidden="true" />
            </div>
          )}
          {ribbonOpen && <Ribbon hours={m.ribbon} at={at} onScrub={setScrub} valueText={valueText} />}
          {hour ? hourView(hour) : (
            <>
              {m.beads.map(bead)}
              {hasEarlier && (
                <div class="sb-slot th-earlier">
                  <div class="tm" />
                  <div class="bd">
                    <div class="sb-item">
                      <button type="button" class="sb-r" aria-expanded={earlierOpen} onClick={() => flip("thread:earlier", false)}
                        aria-label={`${earlierLabel}, ${earlierCount}`}>
                        <span class="sb-fstack">{[...(m.earlier?.beads ?? []).flatMap((b) => b.pile.entries.slice(0, 1)), ...closed].slice(0, 3).map((e) => <EntryIcon key={keyOf(e)} e={e} size={13} />)}</span>
                        <span class="t" style={{ color: "var(--sb-label2)" }}>{earlierLabel}</span>
                        <span class="sb-right"><span class="sb-meta num">{earlierCount}</span></span>
                      </button>
                    </div>
                    {earlierOpen && m.earlier?.beads.map((b) => (
                      <div class="th-bead" key={b.id} data-back={b.forward ? undefined : ""}>{card(b)}</div>
                    ))}
                    {earlierOpen && <ClosedToday list={closed} />}
                  </div>
                </div>
              )}
              {tray(m.loose, m.looseActive, tidyPiles)}
            </>
          )}
        </div>
        {empty && !hour && <div class="sb-empty">Nothing yet today. What you open shows up here, by the hour.</div>}
        {!hour && later(m.later)}
      </>
    );
  };

  // ---- Stacks: groups in your own order
  const group = (g: LensGroup) => {
    const id = `thread:grp:${g.id}`;
    const open = isOpen(id, g.active);
    return (
      <div class="th-group" key={g.id} style={{ "--c": g.color }}
        data-open={open ? "" : undefined} data-live={g.live ? "" : undefined} data-back={g.forward ? undefined : ""}>
        <GroupMenuHost rows={g.pile.entries} fold={{ key: g.active ? id : `open:${id}`, open }}>{(menu) => (
          <button type="button" class="th-ghead" aria-expanded={open} aria-label={`${g.pile.title}, ${pileSubtitle(g.pile)}${g.live ? ", agent working" : ""}`} onClick={() => flip(id, g.active)} {...menu} {...pileDrop(g.pile)}>
            <Icon name="right" size={10} />
            <i class="th-dot" aria-hidden="true" />
            <span class="nm" data-cut-tip="">{g.pile.title}</span>
            <RollingTally class="sb-meta num" value={g.pile.entries.length} />
          </button>
        )}</GroupMenuHost>
        {open && pileRows(g.pile, `thread:${g.id}`)}
      </div>
    );
  };
  const stacksView = (m: NonNullable<typeof stacks>) => (
    <>
      {m.groups.map(group)}
      {tray(m.loose, m.looseActive, m.groups.map((g) => g.pile))}
      {!m.groups.length && !m.loose.length && <div class="sb-empty">No groups yet. Tabs your apps group together show up here.</div>}
      {later(m.later)}
    </>
  );

  // ---- Tabs: the filter field (TAB-14) and moving through the rows with the arrow keys
  const filterInput = () => root.current?.querySelector<HTMLInputElement>(".sb-filter input") ?? null;
  useLayoutEffect(() => {
    if (search?.open) filterInput()?.focus();
    else if (search) setTabQuery("");
  }, [search?.open]);
  /** The list's row buttons in order (not those of a kin thread, which has its own keys). */
  const rowButtons = () => [...(root.current?.querySelectorAll<HTMLElement>(".sb-item > .sb-r") ?? [])].filter((b) => !b.closest(".rm-kin"));
  /** In the Tabs lens, ↑ and ↓ step through the rows; ↑ on the first row, or Escape on a row while filtering, goes back to the
   * field. Alt+↑ / Alt+↓ still move a row (rows.tsx), and Enter on a row opens it, as anywhere; Space lifts it (TAB-31), and while it
   * is lifted the arrows are its own (they come here already taken). */
  const fieldKeys = useRef<(ev: KeyboardEvent) => void>(() => {});
  const listKey = (ev: KeyboardEvent) => {
    if (lens !== "tabs" || ev.defaultPrevented || ev.isComposing || ev.keyCode === 229 || ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) return;
    const t = ev.target as HTMLElement;
    if (search?.open && ev.key === "Escape" && !kinShown.peek()) {
      ev.preventDefault(); ev.stopImmediatePropagation(); search.close(); return;
    }
    if (t.closest?.(".sb-filter")) { fieldKeys.current(ev); return; }
    if (!t.classList?.contains("sb-r") || t.closest(".rm-kin")) return;
    if (search && ev.key === "/") {
      ev.preventDefault();
      if (search.open) filterInput()?.focus(); else search.show();
      return;
    }
    if (ev.key === "Escape") {
      const field = filterInput();
      if (!tabQuery || !field || kinShown.peek()) return;
      ev.preventDefault(); ev.stopImmediatePropagation();
      field.focus();
      return;
    }
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      // Repeated arrows normally step one sibling. Only scan the list at a boundary or across a nested section.
      const sibling = ev.key === "ArrowDown" ? t.parentElement?.nextElementSibling : t.parentElement?.previousElementSibling;
      const next = sibling?.classList.contains("sb-item") && sibling.querySelector<HTMLElement>(".sb-r");
      if (next) { ev.preventDefault(); focusStop(next); return; }
    } else if (ev.key !== "Home" && ev.key !== "End") return;
    const rows = rowButtons();
    const at = rows.indexOf(t);
    if (at < 0) return;
    const to = ev.key === "Home" ? rows[0] : ev.key === "End" ? rows[rows.length - 1] : ev.key === "ArrowDown" ? rows[at + 1] : rows[at - 1] ?? filterInput();
    // Past either end the keys are the sidebar's (rows.tsx `onListKey`): up into the open apps, down to Later.
    if (!to) return;
    ev.preventDefault();
    focusStop(to);
  };

  tabKeys.current = listKey;

  // ---- Tabs: one list, newest first, a dot for the stack
  const tabsView = (m: NonNullable<typeof tabs>) => {
    const narrow = sidebarWidth.value < GROUP_NAME_MIN_SIDEBAR;
    const earlierOpen = m.earlier || closed.length ? isOpen("thread:earlier", false) : false;
    type InStack = { color: string | null; stack: string | null };
    const stackDot = (r: InStack, over?: InStack) => ({
      // The Tabs lens has no group header row, so the row names its group: the name, then a square in its colour (a round dot is news).
      // Rows of one group that follow each other say it once, on the first. In a narrow sidebar the title matters more, so the name
      // steps aside (the square stays, and the row still says "in <group>" to a screen reader).
      meta: r.color ? <>{r.stack && !narrow && over?.stack !== r.stack && <span class="th-gname" aria-hidden="true">{r.stack}</span>}<span class="th-dot sq" aria-hidden="true" style={{ "--c": r.color }} /></> : undefined,
      metaLabel: r.stack ? `in ${r.stack}` : undefined,
    });
    const dot = (r: InStack & { entry: SbEntry }, over?: InStack) => {
      const base = stackDot(r, over);
      if (!lifted?.has(keyOf(r.entry))) return base;
      return {
        meta: <><FloatCue />{base.meta}</>,
        metaLabel: ["moved back up", base.metaLabel].filter(Boolean).join(", "),
      };
    };
    // Filter by typing (TAB-14, state/tabFilter.ts): Browser search leads with exact titles. Ties keep their order (recency, or weight
    // with Gravity on). Rows folded into Earlier that match list after the others, dimmed, and sunk tabs that match come last:
    // nothing is out of reach because it is old or sank. A row matches by its title or its site, ignoring case and accents.
    const f = filterLens({ rows: m.rows, earlier: m.earlier?.rows ?? [], sunk: m.sunk }, tabQuery, (r) => r.entry, !!search);
    const q = f.active;
    // TAB-33: today's closed tabs are searched too, and list after everything that is open, as history.
    const closedHits = q ? closed.filter((e) => tabMatches(e, tabQuery)) : [];
    const line = q ? filterLine(f.shown + closedHits.length, f.total + closed.length) : f.line;
    // Filtered rows are matches in display order (open, then closed). Skip nested kin threads.
    const firstMatch = () => root.current?.querySelector<HTMLElement>(".sb-item > .sb-r:not(.rm-kin *)");
    const openFirst = () => { if (q) firstMatch()?.click(); };
    const earlierRows = m.earlier?.rows ?? [];
    const earlierN = earlierRows.length + closed.length;
    const fieldLabel = search ? "Search tabs" : "Filter tabs";
    const clearFilter = () => { setTabQuery(""); filterInput()?.focus(); };
    /** Escape clears the field, then leaves it. Down starts at the first row and Up at the last. */
    fieldKeys.current = (ev: KeyboardEvent) => {
      if (!(ev.target as HTMLElement).matches?.("input")) return;
      if (search?.open && ev.key === "Enter") {
        // Keep Browser Search tabs behind the same modifier and composition guard as the rest of its keys.
        if (ev.repeat) ev.preventDefault();
        else openFirst();
      } else if (ev.key === "Escape") {
        ev.preventDefault(); ev.stopImmediatePropagation();
        if (tabQuery) { setTabQuery(""); return; }
        const rows = rowButtons();
        const front = rows.find((b) => b.closest<HTMLElement>("[data-entry]")?.dataset.entry === sel) ?? rows[0];
        if (front) front.focus(); else (ev.target as HTMLElement).blur();
      } else if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        const target = ev.key === "ArrowDown" ? firstMatch() : rowButtons().at(-1);
        if (!target) return;
        ev.preventDefault();
        target.focus();
      }
    };
    const floatedTitles = lifted ? m.rows.filter((r) => lifted.has(keyOf(r.entry))).map((r) => r.entry.title) : [];
    // Simple first: a short list needs no filter box or sort switch. They show once the list is long enough to need them,
    // and stay while a filter is typed or a sort other than Recent is picked. ⌘K still searches every tab.
    const tools = m.rows.length + earlierN + m.sunk.length >= tabTools.from || !!tabQuery || tabsSort.value !== "recent";
    return (
      <>
        {(search ? search.open : tools) && <div class="sb-filter" data-own-escape="">
          <Field type="search" icon="search" ariaLabel={fieldLabel} placeholder={fieldLabel} value={tabQuery} onInput={setTabQuery} onEnter={search ? undefined : openFirst}
            trailing={tabQuery ? <button type="button" class="sb-filter-x" aria-label="Clear filter" title="Clear filter" onClick={clearFilter}><Icon name="x" size={12} /></button> : undefined} />
        </div>}
        {/* The count, and "No tabs match": one polite live region that is always there (empty and unseen with no query), so a
            screen reader hears each new count without the list being read again. */}
        <div class={q ? "sb-sechead sb-filter-n" : "sr-only sb-filter-n"} role="status" aria-live="polite" aria-atomic="true">{line}</div>
        {gravity && tools && <div class="sb-filter"><SortControl /></div>}
        {gravity && <span class="sr-only" role="status">{floatedTitles.length ? `${floatedTitles.join(", ")} moved back up` : ""}</span>}
        {!q && shownOffer && <RelatedSunk offer={shownOffer} onBrought={focusBrought} onNotNow={focusFront} />}
        {!q && sank && <GravitySank notice={sank} all={sunkNow} now={t} onBrought={focusBrought} onShown={focusSunk} onLeft={focusFront} />}
        {f.hits.map((r, i) => rowOf(r.entry, "thread:tabs", dot(r, f.hits[i - 1])))}
        {f.earlierHits.map((r) => rowOf(r.entry, "thread:earlier", { dim: true, ...dot(r) }))}
        {f.sunkHits.map((r) => sunkRow(r.entry, "thread:tabs"))}
        {closedHits.map((e) => <ClosedRow key={keyOf(e)} e={e} />)}
        {!q && earlierN > 0 && (
          <>
            <div class="sb-item">
              <button type="button" class="sb-r" aria-expanded={earlierOpen} onClick={() => flip("thread:earlier", false)}
                aria-label={`${m.earlier?.label ?? "Earlier today"}, ${[earlierRows.length ? `${earlierRows.length} ${earlierRows.length === 1 ? "item" : "items"}` : "", closed.length ? `${closed.length} closed` : ""].filter(Boolean).join(", ")}`}>
                <span class="sb-fstack">{[...earlierRows.map((r) => r.entry), ...closed].slice(0, 3).map((e) => <EntryIcon key={keyOf(e)} e={e} size={13} />)}</span>
                <span class="t" style={{ color: "var(--sb-label2)" }}>{m.earlier?.label ?? "Earlier today"}</span>
                <span class="sb-right"><RollingTally class="sb-meta num" value={earlierN} /></span>
              </button>
            </div>
            {earlierOpen && earlierRows.map((r, i) => rowOf(r.entry, "thread:earlier", { dim: true, ...dot(r, earlierRows[i - 1]) }))}
            {earlierOpen && <ClosedToday list={closed} />}
          </>
        )}
        {!q && !tabScope && !m.rows.length && !earlierN && !m.sunk.length && <div class="sb-empty">Nothing open yet. Tabs, chats and runs show up here, newest first.</div>}
        {!q && later(m.later, m.sunk.map((r) => r.entry))}
      </>
    );
  };

  const body = day ? dayView(day) : stacks ? stacksView(stacks) : tabs ? tabsView(tabs) : null;
  // When the row whose kin is shown is not drawn (its stack is folded, it is filtered out or it sank), the thread still lists
  // at the top, so "Show what is related to this" from the palette always shows something.
  const away = shownKey && !drawn.has(shownKey) ? list.find((e) => keyOf(e) === shownKey) : undefined;
  return (
    <div class="th-list" ref={root} data-lens={lens} data-kin={shownKey ? "" : undefined} style={{ "--th-accent": accentVar(v.appId) }}>
      {away && <KinThread entry={away} list={kinThread} more={kinMore} all={kinAll} here={here} />}
      {!tabQuery.trim() && fresh.length > 0 && (
        <>
          {freshTitle && <div class="sb-sechead">{freshTitle}</div>}
          {fresh.map((e) => rowOf(e, "thread:fresh"))}
          <div class="sb-sechead">Tabs</div>
        </>
      )}
      {body}
    </div>
  );
}
