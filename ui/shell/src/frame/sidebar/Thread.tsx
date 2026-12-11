// Thread layout (docs/design/sidebar-redesign/DESIGN.md, direction E "Thread + Lens", and "Adaptive sidebar"). One list in three
// lenses, one tap apart: Day (stacks as beads on a time spine, newest first), Stacks (groups in the person's own order) and
// Tabs (one flat list). The lens is remembered per app (state/sidebar.ts `lensFor`; a small dot says it came from the app).
// It adapts to the shell: an app header with the focused app's quick actions, rows of apps that are not open or on screen step
// back (`data-back`), and with two or more panes open a pane map and a pane mark on each row that is on screen. The pure parts
// (beads, lenses, app context, pane map) are state/threadModel.ts; rows are the shared EntryRow. Styles: thread.css.
import "./thread.css";
import { Fragment, type ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Field, Icon, rovingNext, shortcutTitle, useFlip } from "@mini/kit";
import { sidebarRowsPrivate } from "@mini/types";
import { api } from "../../api/client";
import { announce } from "../../state/announce";
import { accentFor, accentPref, contrastPref } from "../../state/appearance";
import { appLooks, effectiveLook } from "../../state/appLooks";
import { liftGroups, liftLens, liftRows } from "../../state/attention";
import { attendedEntries, attentionLookup } from "../../state/attentionStore";
import { floated, lastVisit, liftTabs, notNowResurface, resurfaceNotNow, setTabsSort, tabsSort, weightOf } from "../../state/gravity";
import { resurfaceOf, resurfaceSentence, type Resurface } from "../../state/gravityResurface";
import { noteInFront, resurfaceOfNote } from "../../state/gravityFront";
import { labGravity, labKin } from "../../state/labs";
import { pageTitle } from "../../state/pages";
import { filterLens } from "../../state/tabFilter";
import { kinGraph, kinLabel, kinMarkLabel, kinRelLabel, type KinGraph } from "../../state/rooms";
import { currentRoom, hideKin, kinShown, rooms, toggleKin } from "../../state/roomsStore";
import { CORE } from "../../state/layout";
import { appName, entries, folded, lensFor, lensIsAuto, now, setLens, toggleFold } from "../../state/sidebar";
import { TABS_SORTS, WEIGHT_WORD, daysSince, keyOf, pileSubtitle, weighLens, weightLevel, type Pile, type SbEntry, type TabsSort } from "../../state/sidebarModel";
import { appById, focusView, focused, layout, resolvedTheme, toast } from "../../state/store";
import {
  LENSES, NO_PILE, appContext, buildLensStacks, buildLensTabs, buildThread, isBack, onScreenApps, paneColumns, paneMap,
  type AppContext, type Bead, type Lens, type LensGroup, type PaneCell, type PaneMap, type RibbonHour,
} from "../../state/threadModel";
import { pressTopbarAction, running, strip } from "../../state/topbarActions";
import { sidebarCommand } from "./commands";
import { endDrag, placeExternal, sbDrag } from "./dnd";
import { EntryIcon, EntryRow, Moon, PANE_LABEL, type MenuAt } from "./rows";
import { KinThread, focusRowOf } from "./Rooms";
import { KinLooseOffers } from "./kinLoose";
import { GravitySank, sankNotice } from "./GravitySank";
import { newlySunk } from "../../state/gravitySank";
import { PileThumbs, pileDrop, tidyLoose } from "./Stacks";

// ---------------------------------------------------------------- what is in front

interface View {
  /** The app of the focused pane; null on a core page (Settings, Library) or with nothing open. */
  appId: string | null;
  ctx: AppContext;
  map: PaneMap;
}

/** A pane's name in the pane map: a core page goes by its own title ("Settings"), never "core". */
const paneName = (appId: string, viewId: string) => (appId === CORE ? pageTitle(viewId) : appName(appId));

/** The focused app, which apps are in front and the split. Reads signals: call it while rendering. */
function viewOf(): View {
  const f = focused.value;
  const appId = f && f.appId !== CORE ? f.appId : null;
  const list = entries.value;
  return { appId, ctx: appContext(appId, onScreenApps(layout.value), list), map: paneMap(layout.value, f?.id, list, paneName) };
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

// ---------------------------------------------------------------- header: app, lens, pane map

/** Radio group (arrow keys move the choice, Home and End jump). The dot says the choice came from the app; the arrow button goes back to it. */
function LensControl({ appId }: { appId: string | null }) {
  const cur = lensFor(appId);
  const auto = lensIsAuto(appId);
  const ref = useRef<HTMLDivElement>(null);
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
    <div ref={ref} class="th-lens" role="radiogroup" aria-label="Sidebar view" onKeyDown={move}>
      {LENSES.map((l) => {
        const on = l.id === cur;
        return (
          // biome-ignore lint/a11y/useSemanticElements: a roving-tabindex radiogroup of styled buttons, per the ARIA radio group pattern
          <button key={l.id} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} title={l.hint}
            aria-label={on && auto ? `${l.label}, chosen for this app` : undefined} onClick={() => pick(l.id)}>
            <span class="th-lbl">{l.label}</span>
            {on && auto && <i class="th-auto" aria-hidden="true" />}
          </button>
        );
      })}
      {!auto && appId && <button type="button" class="th-reset" aria-label="Back to the view chosen for this app" title="Back to the view chosen for this app" onClick={() => setLens(appId, null)}><Icon name="refresh" size={12} /></button>}
    </div>
  );
}

/** One cell of the pane map. Click focuses the pane; a sidebar row dropped on it opens there (the existing sidebar drag and drop). */
function CellButton({ c, span }: { c: PaneCell; span: PaneMap["span"] }) {
  const [over, setOver] = useState(false);
  const name = c.appId === CORE ? c.title : appName(c.appId);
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
      <AppIcon src={api.iconUrl(c.appId)} size={13} fallback="box" />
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
 * Goes under the search pill: the focused app (icon, name and up to three of its own quick actions: the top-bar actions it
 * declares, `topbar.actions`), the lens control, and with two or more panes the pane map. Shows nothing app-specific on a core page.
 */
export function ThreadHeader() {
  const v = viewOf();
  const s = strip.value;
  const acts = v.appId && s && !s.preview && s.appId === v.appId ? [...s.model.visible, ...s.model.more].slice(0, 3) : [];
  const name = v.appId ? appById.value.get(v.appId)?.manifest.name ?? appName(v.appId) : "";
  const f = focused.value;
  const corePage = !v.appId && f && f.appId === CORE ? pageTitle(f.viewId) : "";
  return (
    <div class="th-head" style={{ "--th-accent": accentVar(v.appId) }}>
      {/* The row is always there, so the list below never jumps when focus moves to a core page or is still settling:
          the app (icon, name, quick actions), else the core page's title, else an empty row of the same height. */}
      {!v.appId && <div class="th-app" aria-hidden={corePage ? undefined : "true"}>{corePage && <span class="nm" data-cut-tip="">{corePage}</span>}</div>}
      {v.appId && (
        <div class="th-app">
          <AppIcon src={api.iconUrl(v.appId)} size={16} fallback="box" />
          <span class="nm" data-cut-tip="">{name}</span>
          {acts.map((a) => (
            <button key={a.id} type="button" class="sb-ib" aria-label={a.title} title={a.shortcut ? shortcutTitle(a.title, a.shortcut) : a.title}
              disabled={running.value.has(`${v.appId}/${a.id}`)} onClick={() => { if (v.appId) void pressTopbarAction(v.appId, a); }}>
              <Icon name={a.icon} size={14} />
            </button>
          ))}
        </div>
      )}
      <LensControl appId={v.appId} />
      {v.map.cells.length + Number(!!v.map.dock) > 1 && <PaneMapView map={v.map} />}
    </div>
  );
}

// ---------------------------------------------------------------- Gravity (lab)

/** The Tabs lens's order, shown only with the Gravity lab on: a radio group like the lens control (arrow keys move the choice). */
function SortControl() {
  const cur = tabsSort.value;
  const ref = useRef<HTMLDivElement>(null);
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

/** A tab's weight as one to three small dots. Decorative: the row's label says "light", "medium" or "heavy weight". */
const WeightCue = ({ level }: { level: 1 | 2 | 3 }) => (
  <span class="th-weight" data-level={level} aria-hidden="true"><i class="th-wd" /><i class="th-wd" /><i class="th-wd" /></span>
);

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
    <div class="th-resurface" role="group" aria-label={`Sunk tabs related to ${offer.about}`}>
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

/** Tabs touched per hour today, coloured by stack. Read as a picture; the label gives the numbers. */
function Ribbon({ hours }: { hours: RibbonHour[] }) {
  const total = (h: RibbonHour) => h.segs.reduce((n, s) => n + s.n, 0);
  const max = Math.max(1, ...hours.map(total));
  const label = `Tabs touched today by hour: ${hours.map((h) => `${h.label} ${total(h)}`).join(", ")}`;
  return (
    <div class="th-ribbon">
      <span class="sr-only">{label}</span>
      {hours.map((h, i) => {
        const n = total(h);
        return (
          <span class="col" key={h.hour} aria-hidden="true">
            {n === 0 ? <span class="bars none" /> : (
              <span class="bars" style={{ height: `${Math.round((n / max) * 100)}%` }}>
                {h.segs.map((s) => <i key={s.id} style={{ "--c": s.color, flexGrow: s.n }} />)}
              </span>
            )}
            {(i % 3 === 0 || i === hours.length - 1) && <span class="hr" aria-hidden="true">{h.label}</span>}
          </span>
        );
      })}
    </div>
  );
}

export function ThreadList({ onMenu }: { onMenu: (m: MenuAt) => void }) {
  const v = viewOf();
  const lens = lensFor(v.appId);
  const root = useRef<HTMLDivElement>(null);
  // What needs you, first (lab): the rows carry the shell's own unread mark, and in Stacks and Tabs the ones that call for the
  // person lead. With the lab off (or locked, or presenting) the entries are the sidebar's own and every row is idle, so
  // each lift below hands its input back. Day is a timeline and keeps its order.
  const list = attendedEntries.value;
  const att = attentionLookup.value;
  // The open stack follows the selected row. A stack the person opened or folded by hand holds only until the selection moves on.
  const selected = list.find((e) => e.selected);
  const sel = selected ? keyOf(selected) : "";
  const [pick, setPick] = useState<{ sel: string; id: string } | null>(null);
  const [tabQuery, setTabQuery] = useState("");
  // The filter belongs to the Tabs lens: leaving it (another lens, or an app remembered with another lens) clears it.
  useEffect(() => { if (lens !== "tabs") setTabQuery(""); }, [lens]);
  const chosen = pick && pick.sel === sel ? pick.id : undefined;

  const t = now.value;
  const day = lens === "day" ? buildThread(list, t, appName, v.ctx, chosen) : null;
  const lensStacks = lens === "stacks" ? buildLensStacks(list, t, appName, v.ctx) : null;
  const stacks = lensStacks
    ? { ...lensStacks, groups: liftGroups(lensStacks.groups, (g) => g.pile.entries, att), loose: liftRows(lensStacks.loose, (e) => e, att) }
    : null;
  // Gravity (lab): "By weight" re-sorts the same rows, heaviest first, and light tabs left alone for days sink into Later (a tab
  // on screen in a pane never does). With the lab off `tabsSort` is always "recent", and Recent never sinks anything.
  const gravity = labGravity.value;
  const byWeight = tabsSort.value === "weight";
  const lensTabs = lens === "tabs" ? buildLensTabs(list, t, appName, v.ctx) : null;
  const weighed = lensTabs
    ? byWeight
      ? { ...lensTabs, ...weighLens(lensTabs, (e) => weightOf(e, t), t, { lastVisit: (e) => lastVisit(e, t), keep: (e) => v.map.paneOf(e) !== null }) }
      : { ...lensTabs, sunk: [] as typeof lensTabs.rows }
    : null;
  // After the weight sort, so the two compose: attention tiers first, weight or recency inside the idle tier. A sunk or folded
  // tab that calls for the person comes back onto the list, before the offer and the "sank" notice below read what sank.
  const tabs = weighed ? { ...weighed, ...liftLens(weighed, att) } : null;
  const lifted = byWeight ? floated.value : null;
  // Gravity (lab): sunk tabs related to the row in front are offered back, only on the person's press.
  const rowPrivate = (e: SbEntry) => e.private ?? sidebarRowsPrivate(appById.value.get(e.appId)?.manifest);
  // The note open in the focused Notes pane comes first (state/gravityFront.ts: what it links to, saved from or opened), then the
  // row in front.
  const sunkRows = tabs && byWeight && gravity ? tabs.sunk.map((r) => r.entry) : null;
  const offer = sunkRows ? resurfaceOfNote(noteInFront(focused.value), sunkRows, rowPrivate) ?? resurfaceOf(selected, sunkRows, list, rowPrivate) : null;
  const shownOffer = offer && !resurfaceNotNow.value.has(offer.id) ? offer : null;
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

  // Rows slide to their place when the lens (or the order) changes: a stable key per row (the entry's key).
  const order: string[] = [lens];
  if (day) order.push(...day.beads.map((b) => (b.open ? b.pile.entries.map(keyOf).join("|") : b.id)), ...day.loose.map(keyOf));
  if (stacks) order.push(...stacks.groups.flatMap((g) => g.pile.entries.map(keyOf)), ...stacks.loose.map(keyOf));
  if (tabs) order.push(...tabs.rows.map((r) => keyOf(r.entry)));
  useFlip(order, root, { selector: ".sb-item[data-flip-key]" });

  // ---- Kin (lab), the same pull-a-thread as the Rooms sidebar (Rooms.tsx `KinThread`): a small mark on rows that have kin,
  // "Show kin" in the row menu and on K, the thread listed under the row, every row on it lit and the rest dimmed. Looking
  // changes nothing; moving or stacking waits for the person's press in the thread, with Undo.
  const graph: KinGraph | null = labKin.value ? kinGraph(list, rooms.value) : null;
  const shownKey = graph && kinShown.value && list.some((e) => keyOf(e) === kinShown.value) ? kinShown.value : null;
  const kinThread = shownKey && graph ? graph.thread(shownKey) : [];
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
    const mark = mine.length ? kinMarkLabel(mine) : "";
    return {
      meta: mark ? <span class="rm-kin-mark" title={mark} aria-hidden="true"><Icon name="branch" size={11} /></span> : undefined,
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
          dim={extra.dim || kin.dim} meta={kin.meta || extra.meta ? <>{kin.meta}{extra.meta}</> : undefined}
          metaLabel={[kin.metaLabel, extra.metaLabel].filter(Boolean).join(", ") || undefined} />
        {shownKey === k && <KinThread entry={e} list={kinThread} here={here} />}
      </Fragment>
    );
  };

  // The Tabs lens's keys (TAB-14: the filter field and the arrow keys through the rows, `listKey` below), listened to on the
  // list itself like Kin's and before it, so an Escape the filter field takes does not also put a kin thread away.
  const tabKeys = useRef<(ev: KeyboardEvent) => void>(() => {});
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
    return rowOf(e, sibs, { dim: true, metaLabel: `sunk, last visited ${d} ${d === 1 ? "day" : "days"} ago`, meta: <span class="sb-meta hx">{d} d ago</span> });
  };

  /** Later: snoozed rows, and in the weight sort the tabs that sank (Gravity). One disclosure, its count in its name. */
  const later = (items: { entry: SbEntry; label: string }[], sunk: SbEntry[] = []) => {
    const n = items.length + sunk.length;
    if (!n) return null;
    const open = isOpen("thread:later", false);
    const said = [items.length ? `${items.length} snoozed` : "", sunk.length ? `${sunk.length} sunk ${sunk.length === 1 ? "tab" : "tabs"}` : ""].filter(Boolean).join(", ");
    return (
      <div class="th-later">
        <button type="button" class="th-pill" aria-expanded={open} aria-label={`Later, ${said}`} onClick={() => flip("thread:later", false)}>
          <Moon size={13} /><span class="grow">Later</span><span class="sb-meta num">{n}</span>
        </button>
        {open && items.map((l) => rowOf(l.entry, "later", { dim: true, metaLabel: `Snoozed until ${l.label}`, meta: <span class="sb-meta hx">{l.label}</span> }))}
        {open && sunk.length > 0 && items.length > 0 && <div class="sb-sechead">Sunk tabs</div>}
        {open && sunk.map((e) => sunkRow(e, "later"))}
      </div>
    );
  };

  /** Tabs in no stack: one tray (open while one of them is on screen), with Tidy. */
  const tray = (loose: SbEntry[], active: boolean, piles: Pile[]) => {
    if (!loose.length) return null;
    const open = isOpen("thread:loose", active);
    return (
      <div class="th-tray">
        <div class="sb-loose">
          <span class="sb-fstack">{loose.slice(0, 3).map((e) => <EntryIcon key={keyOf(e)} e={e} size={13} />)}</span>
          <button type="button" class="t" aria-expanded={open} onClick={() => flip("thread:loose", active)}>{loose.length} loose {loose.length === 1 ? "tab" : "tabs"}</button>
          <button type="button" class="sb-tidy" onClick={() => tidyLoose(loose, piles)} aria-label="Tidy: ask the agent to sort loose tabs into piles"><Icon name="wand" size={13} />Tidy</button>
        </div>
        <KinLooseOffers loose={loose} />
        {open && loose.map((e) => rowOf(e, "thread:loose"))}
      </div>
    );
  };

  // ---- Day: the thread
  const card = (b: Bead) => (
    <button type="button" class="th-card" aria-expanded={b.open} aria-label={`${b.pile.title}, ${pileSubtitle(b.pile)}${b.live ? ", agent working" : ""}`}
      onClick={() => setPick({ sel, id: b.open ? NO_PILE : b.id })} {...pileDrop(b.pile)}>
      {!b.open && <PileThumbs p={b.pile} />}
      <span class="tx"><span class="nm" data-cut-tip="">{b.pile.title}</span><span class="sub" data-cut-tip="">{pileSubtitle(b.pile)}</span></span>
      <Icon name="right" size={10} stroke={2} />
    </button>
  );
  const bead = (b: Bead) => (
    <div class="sb-slot th-bead" key={b.id} style={{ "--c": b.color }}
      data-open={b.open ? "" : undefined} data-live={b.live ? "" : undefined} data-back={b.forward ? undefined : ""}
      data-focus={v.appId && b.pile.entries.some((e) => e.appId === v.appId) ? "" : undefined}>
      <div class="tm">{b.label}</div>
      <div class="bd">
        {card(b)}
        {b.open && b.pile.entries.map((e) => rowOf(e, `thread:${b.id}`))}
      </div>
    </div>
  );

  const dayView = (m: NonNullable<typeof day>) => {
    const ribbonOpen = m.ribbon.length > 0 && isOpen("thread:ribbon", false);
    const earlierOpen = m.earlier ? isOpen("thread:earlier", false) : false;
    const empty = !m.beads.length && !m.earlier && !m.loose.length;
    const tidyPiles = [...m.beads, ...(m.earlier?.beads ?? [])].map((b) => b.pile);
    return (
      <>
        <div class="th-day">
          {m.ribbon.length > 0 ? (
            <button type="button" class="sb-now th-now" aria-expanded={ribbonOpen} aria-label={`Now, ${m.now.label}. ${ribbonOpen ? "Hide" : "Show"} today's activity by hour`} onClick={() => flip("thread:ribbon", false)}>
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
          {ribbonOpen && <Ribbon hours={m.ribbon} />}
          {m.beads.map(bead)}
          {m.earlier && (
            <div class="sb-slot th-earlier">
              <div class="tm" />
              <div class="bd">
                <div class="sb-item">
                  <button type="button" class="sb-r" aria-expanded={earlierOpen} onClick={() => flip("thread:earlier", false)}
                    aria-label={`${m.earlier.label}, ${m.earlier.beads.length} ${m.earlier.beads.length === 1 ? "stack" : "stacks"}`}>
                    <span class="sb-fstack">{m.earlier.beads.slice(0, 3).flatMap((b) => b.pile.entries.slice(0, 1)).map((e) => <EntryIcon key={keyOf(e)} e={e} size={13} />)}</span>
                    <span class="t" style={{ color: "var(--sb-label2)" }}>{m.earlier.label}</span>
                    <span class="sb-right"><span class="sb-meta num">{m.earlier.beads.length} {m.earlier.beads.length === 1 ? "stack" : "stacks"}</span></span>
                  </button>
                </div>
                {earlierOpen && m.earlier.beads.map((b) => (
                  <div class="th-bead" key={b.id} data-back={b.forward ? undefined : ""}>{card(b)}</div>
                ))}
              </div>
            </div>
          )}
          {tray(m.loose, m.looseActive, tidyPiles)}
        </div>
        {empty && <div class="sb-empty">Nothing yet today. What you open shows up here, by the hour.</div>}
        {later(m.later)}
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
        <button type="button" class="th-ghead" aria-expanded={open} aria-label={`${g.pile.title}, ${pileSubtitle(g.pile)}${g.live ? ", agent working" : ""}`} onClick={() => flip(id, g.active)} {...pileDrop(g.pile)}>
          <Icon name="right" size={10} stroke={2} />
          <i class="th-dot" aria-hidden="true" />
          <span class="nm" data-cut-tip="">{g.pile.title}</span>
          <span class="sb-meta num">{g.pile.entries.length}</span>
        </button>
        {open && g.pile.entries.map((e) => rowOf(e, `thread:${g.id}`))}
      </div>
    );
  };
  const stacksView = (m: NonNullable<typeof stacks>) => (
    <>
      {m.groups.map(group)}
      {tray(m.loose, m.looseActive, m.groups.map((g) => g.pile))}
      {!m.groups.length && !m.loose.length && <div class="sb-empty">No stacks yet. Tabs your apps group together show up here.</div>}
      {later(m.later)}
    </>
  );

  // ---- Tabs: the filter field (TAB-14) and moving through the rows with the arrow keys
  const filterInput = () => root.current?.querySelector<HTMLInputElement>(".sb-filter input") ?? null;
  /** The list's row buttons in order (not those of a kin thread, which has its own keys). */
  const rowButtons = () => [...(root.current?.querySelectorAll<HTMLElement>(".sb-item > .sb-r") ?? [])].filter((b) => !b.closest(".rm-kin"));
  /** In the Tabs lens, ↑ and ↓ step through the rows; ↑ on the first row, or Escape on a row while filtering, goes back to the
   * field. Alt+↑ / Alt+↓ still move a row (rows.tsx), and Enter on a row opens it, as anywhere; Space lifts it (TAB-31), and while it
   * is lifted the arrows are its own (they come here already taken). */
  const fieldKeys = useRef<(ev: KeyboardEvent) => void>(() => {});
  const listKey = (ev: KeyboardEvent) => {
    if (lens !== "tabs" || ev.defaultPrevented || ev.isComposing || ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) return;
    const t = ev.target as HTMLElement;
    if (t.closest?.(".sb-filter")) { fieldKeys.current(ev); return; }
    if (!t.classList?.contains("sb-r") || t.closest(".rm-kin")) return;
    const field = filterInput();
    if (ev.key === "Escape") {
      if (!tabQuery || !field || kinShown.peek()) return;
      ev.preventDefault(); ev.stopImmediatePropagation();
      field.focus();
      return;
    }
    if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
    const rows = rowButtons();
    const at = rows.indexOf(t);
    if (at < 0) return;
    ev.preventDefault();
    if (ev.key === "ArrowDown") rows[Math.min(rows.length - 1, at + 1)]?.focus();
    else if (at > 0) rows[at - 1]?.focus();
    else field?.focus();
  };

  tabKeys.current = listKey;

  // ---- Tabs: one list, newest first, a dot for the stack
  const tabsView = (m: NonNullable<typeof tabs>) => {
    const earlierOpen = m.earlier ? isOpen("thread:earlier", false) : false;
    const stackDot = (r: { color: string | null; stack: string | null }) => ({
      meta: r.color ? <span class="th-dot" aria-hidden="true" style={{ "--c": r.color }} /> : undefined,
      metaLabel: r.stack ? `in ${r.stack}` : undefined,
    });
    const dot = (r: { entry: SbEntry; color: string | null; stack: string | null }) => {
      const level = gravity && r.entry.kind === "tab" ? weightLevel(weightOf(r.entry, t)) : 0;
      const up = !!lifted?.has(keyOf(r.entry));
      if (!level && !up) return stackDot(r);
      const base = stackDot(r);
      return {
        meta: <>{up && <FloatCue />}{level > 0 && <WeightCue level={level as 1 | 2 | 3} />}{base.meta}</>,
        metaLabel: [up ? "floated back up" : "", base.metaLabel, level ? `${WEIGHT_WORD[level]} weight` : ""].filter(Boolean).join(", "),
      };
    };
    // Filter by typing (TAB-14, state/tabFilter.ts): rows that do not match hide; the rest keep their order (recency, or weight
    // with Gravity on). Rows folded into Earlier that match list after the others, dimmed, and sunk tabs that match come last:
    // nothing is out of reach because it is old or sank. A row matches by its title or its site, ignoring case and accents.
    const f = filterLens({ rows: m.rows, earlier: m.earlier?.rows ?? [], sunk: m.sunk }, tabQuery, (r) => r.entry);
    const q = f.active;
    const firstHit = f.hits[0] ?? f.earlierHits[0] ?? f.sunkHits[0];
    /** Enter in the field opens the first match, as Enter on a row opens that row. */
    const openFirst = () => {
      if (!q || !firstHit) return;
      rowButtons().find((b) => b.closest<HTMLElement>("[data-entry]")?.dataset.entry === keyOf(firstHit.entry))?.click();
    };
    const clearFilter = () => { setTabQuery(""); filterInput()?.focus(); };
    /** Escape clears the field, and a second Escape leaves it (to the row in front, else the first row); ↓ moves into the rows. */
    fieldKeys.current = (ev: KeyboardEvent) => {
      if (!(ev.target as HTMLElement).matches?.("input")) return;
      if (ev.key === "Escape") {
        ev.preventDefault(); ev.stopImmediatePropagation();
        if (tabQuery) { setTabQuery(""); return; }
        const rows = rowButtons();
        const front = rows.find((b) => b.closest<HTMLElement>("[data-entry]")?.dataset.entry === sel) ?? rows[0];
        if (front) front.focus(); else (ev.target as HTMLElement).blur();
      } else if (ev.key === "ArrowDown") {
        const first = rowButtons()[0];
        if (!first) return;
        ev.preventDefault();
        first.focus();
      }
    };
    const floatedTitles = lifted ? m.rows.filter((r) => lifted.has(keyOf(r.entry))).map((r) => r.entry.title) : [];
    return (
      <>
        <div class="sb-filter">
          <Field type="search" icon="search" ariaLabel="Filter tabs" placeholder="Filter tabs" value={tabQuery} onInput={setTabQuery} onEnter={openFirst}
            trailing={tabQuery ? <button type="button" class="sb-filter-x" aria-label="Clear filter" title="Clear filter" onClick={clearFilter}><Icon name="x" size={11} stroke={1.7} /></button> : undefined} />
        </div>
        {/* The count, and "No tabs match": one polite live region that is always there (empty and unseen with no query), so a
            screen reader hears each new count without the list being read again. */}
        <div class={q ? "sb-sechead sb-filter-n" : "sr-only sb-filter-n"} role="status" aria-live="polite" aria-atomic="true">{f.line}</div>
        {gravity && <div class="sb-filter"><SortControl /></div>}
        {gravity && <span class="sr-only" role="status">{floatedTitles.length ? `${floatedTitles.join(", ")} floated back up` : ""}</span>}
        {!q && shownOffer && <RelatedSunk offer={shownOffer} onBrought={focusBrought} onNotNow={focusFront} />}
        {!q && sank && <GravitySank notice={sank} all={sunkNow} now={t} onBrought={focusBrought} onShown={focusSunk} onLeft={focusFront} />}
        {f.hits.map((r) => rowOf(r.entry, "thread:tabs", dot(r)))}
        {f.earlierHits.map((r) => rowOf(r.entry, "thread:earlier", { dim: true, ...dot(r) }))}
        {f.sunkHits.map((r) => sunkRow(r.entry, "thread:tabs"))}
        {!q && m.earlier && (
          <>
            <div class="sb-item">
              <button type="button" class="sb-r" aria-expanded={earlierOpen} onClick={() => flip("thread:earlier", false)}
                aria-label={`${m.earlier.label}, ${m.earlier.rows.length} ${m.earlier.rows.length === 1 ? "item" : "items"}`}>
                <span class="sb-fstack">{m.earlier.rows.slice(0, 3).map((r) => <EntryIcon key={keyOf(r.entry)} e={r.entry} size={13} />)}</span>
                <span class="t" style={{ color: "var(--sb-label2)" }}>{m.earlier.label}</span>
                <span class="sb-right"><span class="sb-meta num">{m.earlier.rows.length}</span></span>
              </button>
            </div>
            {earlierOpen && m.earlier.rows.map((r) => rowOf(r.entry, "thread:earlier", { dim: true, ...dot(r) }))}
          </>
        )}
        {!q && !m.rows.length && !m.earlier && !m.sunk.length && <div class="sb-empty">Nothing open yet. Tabs, chats and runs show up here, newest first.</div>}
        {later(m.later, m.sunk.filter((r) => !f.sunkHits.includes(r)).map((r) => r.entry))}
      </>
    );
  };

  const body = day ? dayView(day) : stacks ? stacksView(stacks) : tabs ? tabsView(tabs) : null;
  // When the row whose kin is shown is not drawn (its stack is folded, it is filtered out or it sank), the thread still lists
  // at the top, so "Show kin for this tab" from the palette always shows something.
  const away = shownKey && !drawn.has(shownKey) ? list.find((e) => keyOf(e) === shownKey) : undefined;
  return (
    <div class="th-list" ref={root} data-lens={lens} data-kin={shownKey ? "" : undefined} style={{ "--th-accent": accentVar(v.appId) }}>
      {away && <KinThread entry={away} list={kinThread} here={here} />}
      {body}
    </div>
  );
}
