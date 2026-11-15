// The layout engine: 1/2/3 columns + optional bottom dock on a CSS grid, resizable grips, drag-to-move with
// lift / tilt / settle motion (M6). Panes hold no iframes: an app view's body is a <FrameSlot/> placeholder and its
// iframe lives in the frame layer (frame/layer/), placed over the slot, so no pane change can reload an app.
import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Icon, IconButton, MenuItem, MenuSep, Popover, formatShortcut, textPx } from "@mini/kit";
import { api } from "../api/client";
import {
  CORE, DEFAULT_DOCK, MIN_PANE, applyWidths, clampDock, columns, dockOf, resetWidths, resizePair, setDockHeight, weights, type ItemSlot, type ViewItem,
} from "../state/layout";
import {
  appById, closeApp, closeView, dragging, focusView, focused, itemTitle, launchable, layout, moveDialogFor, moveItem, openBeside, openCore, openView, popOut, setLayout,
  slotsOf, soloPane, titles, winH, islands, apps as appList,
} from "../state/store";
import { layoutMode, modeInfo, setLayoutMode } from "../state/layoutMode";
import { surfaceAppFor, type LayoutMode } from "../state/layoutModeModel";
import { tabDrag, setTabDrag } from "../state/tabDrag";
import { tabDropRequest, type TabDropTarget } from "../state/tabDrop";
import "./tabDrop.css";
import { CorePage } from "./CorePage";
import { FrameSlot } from "./layer/FrameLayer";

const dropHover = signal<string | null>(null);
const resizing = signal(false);
export const isInteracting = () => dragging.value !== null || tabDrag.value !== null || resizing.value;
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

// ---------------------------------------------------------------- body
/** A view's body: a core page inline, an app view as the placeholder its frame-layer iframe is placed over. */
export function ViewBody({ item }: { item: ViewItem }) {
  if (item.appId === CORE) return <CorePage pageId={item.viewId} params={item.params} />;
  const app = appById.value.get(item.appId);
  if (!app) return <div class="frame-note"><Icon name="warn" size={20} /><div>This app is no longer installed.</div></div>;
  return <FrameSlot item={item} />;
}

// ---------------------------------------------------------------- pane header + menu
function PaneMenu({ item, x, y, onClose }: { item: ViewItem; x: number; y: number; onClose: () => void }) {
  const slots = slotsOf(item);
  const run = (f: () => void) => () => { onClose(); f(); };
  const isApp = item.appId !== CORE;
  return (
    <Popover x={x} y={y} width={252} onClose={onClose} label="View options">
      {slots.includes("full-page") && <MenuItem icon="window" onClick={run(() => openView({ appId: item.appId, viewId: item.viewId, slot: "full-page", params: item.params }))}>Open as full page</MenuItem>}
      <MenuItem icon="beside" onClick={run(() => openBeside(item.id))}>Open beside</MenuItem>
      {item.slot !== "pane" && slots.includes("pane") && <MenuItem icon="columns" onClick={run(() => moveItem(item.id, { slot: "pane", index: columns(layout.value).length }))}>Move to a pane</MenuItem>}
      {item.slot !== "dock" && slots.includes("dock") && <MenuItem icon="dock" onClick={run(() => moveItem(item.id, { slot: "dock" }))}>Dock at the bottom</MenuItem>}
      {item.slot !== "sidebar-panel" && slots.includes("sidebar-panel") && <MenuItem icon="sidepanel" onClick={run(() => moveItem(item.id, { slot: "sidebar-panel" }))}>Show in sidebar panel</MenuItem>}
      <MenuItem icon="popout" onClick={run(() => popOut({ appId: item.appId, viewId: item.viewId, params: item.params }))}>Open in new window</MenuItem>
      <MenuSep />
      <MenuItem icon="move" onClick={run(() => { moveDialogFor.value = item.id; })}>Move to workspace…</MenuItem>
      <MenuSep />
      <MenuItem icon="x" shortcut={formatShortcut("Mod+W")} onClick={run(() => closeView(item.id))}>Close view</MenuItem>
      {isApp && <MenuItem icon="trash" danger onClick={run(() => closeApp(item.appId))}>Close and stop the app</MenuItem>}
    </Popover>
  );
}


/** A view's two controls, wherever its name is shown: pop it out, and the menu of everything else. */
function ViewActions({ item }: { item: ViewItem }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <IconButton icon="popout" label="Pop out" onClick={() => popOut({ appId: item.appId, viewId: item.viewId, params: item.params })} />
      <IconButton icon="more" label="View options" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - 252), y: r.bottom + 4 }); }} />
      {menu && <PaneMenu item={item} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
    </>
  );
}

/** The controls of the single view on screen, for the right side of the top band: its breadcrumb on the left is the
 *  name alone (`PaneHeader band`). */
export function PaneBandActions({ item }: { item: ViewItem }) {
  return <div class="tb-view nodrag" role="group" aria-label={`${itemTitle(item).app} view`}><ViewActions item={item} /></div>;
}

/** A view's name and its controls: the header of its pane, or (`band`) the breadcrumb in the top band while it is the
 *  only view on screen, in which case its pane draws no header at all (state/store `soloPane`) and the controls sit at
 *  the band's right (`PaneBandActions`). The band already shows what the app is doing in the island, so the breadcrumb
 *  leaves the state word out. */
export function PaneHeader({ item, onPointerDown, compact, band }: { item: ViewItem; onPointerDown?: (e: PointerEvent) => void; compact?: boolean; band?: boolean }) {
  const t = itemTitle(item);
  const state = islands.value[item.appId];
  const rawSub = compact ? undefined : titles.value[item.id]?.subtitle;
  const sub = rawSub && rawSub !== t.app ? rawSub : undefined;
  return (
    // The band's breadcrumb is a move handle, not window chrome: `nodrag` keeps a press on it from dragging the window.
    <div class={band ? "phead tb-crumb nodrag" : "phead"} onPointerDown={onPointerDown as any}
      title={band && onPointerDown ? "Drag to move this view" : undefined} style={band && onPointerDown ? { cursor: "grab" } : undefined}>
      <span class="ico" aria-hidden="true">
        {item.appId === CORE ? <Icon name={t.icon} size={14} /> : <AppIcon src={api.iconUrl(item.appId)} size={14} fallback={t.icon} />}
      </span>
      <span class="app">{t.app}</span>
      {t.title && t.title !== t.app && <><span class="sep" aria-hidden="true">/</span><span class="ttl">{t.title}</span></>}
      {sub && <span class="sub">{sub}</span>}
      {state && state.kind !== "rest" && !compact && !band && <span style={{ fontSize: textPx(11.5), color: state.kind === "needs" ? "var(--agent-ink)" : "var(--muted)", whiteSpace: "nowrap" }}>{state.kind === "working" ? "Working" : state.kind === "needs" ? "Needs you" : state.kind === "listening" ? "Listening" : ""}</span>}
      {!band && <><span style={{ flex: 1 }} /><ViewActions item={item} /></>}
    </div>
  );
}

// ---------------------------------------------------------------- settle (FLIP) after a drop
let settleInfo: { id: string; x: number; y: number } | null = null;
function runSettle(el: HTMLElement, id: string) {
  const s = settleInfo;
  if (!s || s.id !== id) return;
  settleInfo = null;
  if (reducedMotion()) return;
  const r = el.getBoundingClientRect();
  const dx = s.x - r.left, dy = s.y - r.top;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
  el.style.transition = "none";
  el.style.transform = `translate(${dx}px,${dy}px) rotate(-2deg) scale(1.02)`;
  el.style.zIndex = "50";
  void el.offsetWidth;
  el.style.transition = "transform var(--t-settle) var(--e-settle)";
  el.style.transform = "";
  const done = () => { el.style.transition = ""; el.style.zIndex = ""; el.removeEventListener("transitionend", done); };
  el.addEventListener("transitionend", done);
  setTimeout(done, 400);
}

function parseDrop(key: string): { slot: "pane"; index: number } | { slot: "dock" } | { slot: "sidebar-panel" } | null {
  if (key.startsWith("pane:")) return { slot: "pane", index: Number(key.slice(5)) };
  if (key === "dock") return { slot: "dock" };
  if (key === "side") return { slot: "sidebar-panel" };
  return null;
}

/** Drag a view by its handle (`head`): its pane header, or the band's breadcrumb while it is the only view on screen.
 *  The pane (`el`) lifts and follows the pointer; a drop zone moves it, leaving the window pops it out, Escape cancels. */
function startPaneMove(e: PointerEvent, item: ViewItem, el: HTMLElement | null | undefined) {
  if (e.button !== 0 || (e.target as HTMLElement).closest("button,a,input,select")) return;
  focusView(item.id);
  const head = e.currentTarget as HTMLElement;
  if (!el) return;
  const sx = e.clientX, sy = e.clientY;
  let active = false;
  try { head.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
  const tilt = reducedMotion() ? "" : " rotate(-2deg) scale(1.02)";
  const move = (ev: PointerEvent) => {
    const dx = ev.clientX - sx, dy = ev.clientY - sy;
    if (!active) {
      if (Math.hypot(dx, dy) < 5) return;
      active = true;
      dragging.value = item.id;
      el.classList.add("lifting");
    }
    el.style.transform = `translate(${dx}px,${dy}px)${tilt}`;
    const hit = document.elementsFromPoint(ev.clientX, ev.clientY).find((n) => (n as HTMLElement).dataset?.drop) as HTMLElement | undefined;
    dropHover.value = hit?.dataset.drop ?? null;
  };
  const finish = (ev: PointerEvent | null, cancel: boolean) => {
    head.removeEventListener("pointermove", move);
    head.removeEventListener("pointerup", up);
    head.removeEventListener("pointercancel", cancelled);
    window.removeEventListener("keydown", key, true);
    try { head.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    if (!active) return;
    const target = cancel ? null : dropHover.value;
    const outside = !cancel && ev && (ev.clientX <= 0 || ev.clientY <= 0 || ev.clientX >= window.innerWidth - 1 || ev.clientY >= window.innerHeight - 1);
    const vis = el.getBoundingClientRect();
    settleInfo = { id: item.id, x: vis.left, y: vis.top };
    el.classList.remove("lifting");
    el.style.transform = "";
    dragging.value = null;
    dropHover.value = null;
    const drop = target ? parseDrop(target) : null;
    if (drop) moveItem(item.id, drop);
    else if (outside) popOut({ appId: item.appId, viewId: item.viewId, params: item.params });
    requestAnimationFrame(() => requestAnimationFrame(() => runSettle(el, item.id)));
  };
  const up = (ev: PointerEvent) => finish(ev, false);
  const cancelled = () => finish(null, true);
  const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.stopPropagation(); finish(null, true); } };
  head.addEventListener("pointermove", move);
  head.addEventListener("pointerup", up);
  head.addEventListener("pointercancel", cancelled);
  window.addEventListener("keydown", key, true);
}

/** The band breadcrumb's handle for the single view on screen: its pane has no header, so the move starts here. */
export function startSoloMove(e: PointerEvent, item: ViewItem) {
  startPaneMove(e, item, document.querySelector<HTMLElement>(`.panes [data-pane="${CSS.escape(item.id)}"]`));
}

export function Pane({ item, style, focusedPane, multi, bare }: { item: ViewItem; style: Record<string, string | number>; focusedPane: boolean; multi: boolean; /** The top band names this view, so the pane draws no header. */ bare?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const onDown = (e: PointerEvent) => startPaneMove(e, item, ref.current);

  return (
    <section ref={ref} class="pane" data-pane={item.id} data-focus={focusedPane && multi ? "1" : undefined} data-bare={bare ? "" : undefined} style={style}
      aria-label={`${itemTitle(item).app}${titles.value[item.id]?.title ? ` · ${titles.value[item.id]!.title}` : ""}`}
      onPointerDownCapture={() => focusView(item.id)}>
      {!bare && <PaneHeader item={item} onPointerDown={onDown} />}
      <div class="pbody"><ViewBody item={item} /></div>
    </section>
  );
}

// ---------------------------------------------------------------- empty slot
function EmptySlot({ index, style }: { index: number; style: Record<string, string | number> }) {
  const apps = launchable.value.slice(0, 8);
  return (
    <div class="slot-empty" style={style} role="region" aria-label={`Empty pane ${index + 1}`}>
      <Icon name="lay1" size={20} />
      <div>Open something here</div>
      <div class="apps">
        {apps.map((a) => (
          <Button key={a.id} size="sm" onClick={() => openView({ appId: a.id, placement: "replace" })}>
            <AppIcon src={api.iconUrl(a.id)} size={13} fallback="box" />{a.manifest.name}
          </Button>
        ))}
        <Button size="sm" kind="ghost" onClick={() => openCore("library")}><Icon name="grid" size={13} />Library</Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- single surface (X8)
/**
 * The one pane a focused layout mode shows: the focused column (the mode's app right after a switch, or whatever the
 * person opened since with the palette), else the mode's app, else the first column. The layout itself is not touched,
 * so going back to "shell" shows every column and the dock exactly as they were.
 */
export function singleSurface(mode: LayoutMode, cols: readonly ViewItem[], focusedItem: ViewItem | null, surfaceAppId: string | null): ViewItem | null {
  if (mode === "shell") return null;
  if (focusedItem && cols.some((c) => c.id === focusedItem.id)) return focusedItem;
  return cols.find((c) => c.appId === surfaceAppId) ?? cols[0] ?? null;
}

const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** A focused mode with nothing to show (its app is not installed, or every pane was closed). */
function NoSurface({ mode }: { mode: LayoutMode }) {
  const m = modeInfo(mode);
  return (
    <div class="slot-empty" style={{ gridColumn: 1, gridRow: 1 }} role="region" aria-label={`${m.label} mode`}>
      <Icon name={m.icon} size={20} />
      <div>Nothing is open in {m.label} mode. Press {formatShortcut("Mod+K")} to open something.</div>
      <div class="apps"><Button size="sm" onClick={() => setLayoutMode("shell")}><Icon name="grid" size={13} />Show workspace</Button></div>
    </div>
  );
}

/** These zones sit above the iframe layer while native pages are occluded. */
function TabDropZone({ target, label }: { target: TabDropTarget; label: string }) {
  const [hot, setHot] = useState(false);
  return <div class={`tab-drop-zone${hot ? " hot" : ""}`} data-tab-drop={label}
    onDragOver={(e) => { if (!tabDrag.value) return; e.preventDefault(); e.stopPropagation(); setHot(true); if (e.dataTransfer) e.dataTransfer.dropEffect = "move"; }}
    onDragLeave={() => setHot(false)}
    onDrop={(e) => {
      e.preventDefault(); e.stopPropagation();
      const tab = tabDrag.value;
      setTabDrag(null); setHot(false);
      if (tab) { const request = tabDropRequest(layout.value, tab, target); if (request) openView(request); }
    }}>{label}</div>;
}

// ---------------------------------------------------------------- the grid
const NAMES: Record<number, string[]> = { 1: ["Main"], 2: ["Left pane", "Right pane"], 3: ["Left pane", "Middle pane", "Right pane"] };

export function Panes() {
  const l = layout.value;
  const allCols = columns(l);
  const lm = layoutMode.value;
  // Escape leaves a focused mode, unless something else owns the key (a dialog, a menu, a field, a drag).
  useEffect(() => {
    if (lm === "shell") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing) return;
      if (dragging.value !== null || editable(e.target) || document.querySelector("[role='dialog'], [role='menu'], .mini-menu")) return;
      e.preventDefault();
      setLayoutMode("shell");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lm]);
  if (lm !== "shell") {
    const one = singleSurface(lm, allCols, focused.value, surfaceAppFor(lm, appList.value)?.id ?? null);
    const cell = { gridColumn: 1, gridRow: 1 };
    return (
      <div class="panes single" role="group" aria-label={`${modeInfo(lm).label} mode`} data-surface={lm} style={{ gridTemplateColumns: "minmax(0, 1fr)", gridTemplateRows: "minmax(0, 1fr)" }}>
        {one ? <Pane key={one.id} item={one} focusedPane={false} multi={false} style={cell} /> : <NoSurface mode={lm} />}
      </div>
    );
  }
  const n = l.mode;
  const cols = allCols.slice(0, n);
  const dock = dockOf(l);
  const focusId = focused.value?.id ?? null;
  const soloId = soloPane.value?.id ?? null;
  const ws = weights(allCols);
  const avg = ws.length ? ws.reduce((a, b) => a + b, 0) / ws.length : 1;
  const colW = Array.from({ length: n }, (_, i) => ws[i] ?? avg);
  const dockH = dock ? Math.max(120, dock.size ?? DEFAULT_DOCK) : 0;

  const templateCols = colW.map((w) => `minmax(0, ${w}fr)`).join(" 8px ");
  const templateRows = dock ? `minmax(0, 1fr) 8px ${dockH}px` : "minmax(0, 1fr)";
  const place = (i: number) => ({ gridColumn: 2 * i + 1, gridRow: dock && i === 0 ? "1" : "1 / -1" });
  const dockStyle = { gridColumn: 1, gridRow: 3 };

  const dragId = dragging.value;
  const dragItem = dragId ? l.items.find((i) => i.id === dragId) : undefined;
  const allowed = new Set<ItemSlot | "full-page">((dragItem ? slotsOf(dragItem) : []).filter((s): s is ItemSlot => s === "pane" || s === "dock" || s === "sidebar-panel"));

  // ---- column grip
  const startColResize = (e: PointerEvent, i: number) => {
    e.preventDefault();
    const grip = e.currentTarget as HTMLElement;
    const measure = () => cols.map((c) => (document.querySelector(`[data-pane="${c.id}"]`) as HTMLElement | null)?.getBoundingClientRect().width ?? MIN_PANE);
    const widths = measure();
    const sx = e.clientX;
    resizing.value = true;
    grip.classList.add("on");
    try { grip.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const apply = (w: number[]) => setLayout(applyWidths(layout.value, allCols.map((_, k) => (k < w.length ? w[k]! : ws[k]!))));
    const move = (ev: PointerEvent) => apply(resizePair(widths, i, ev.clientX - sx));
    const up = () => {
      grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); grip.removeEventListener("pointercancel", up);
      grip.classList.remove("on"); resizing.value = false;
    };
    grip.addEventListener("pointermove", move); grip.addEventListener("pointerup", up); grip.addEventListener("pointercancel", up);
  };
  const keyColResize = (e: KeyboardEvent, i: number) => {
    const d = e.key === "ArrowLeft" ? -24 : e.key === "ArrowRight" ? 24 : 0;
    if (!d) return;
    e.preventDefault();
    const widths = cols.map((c) => (document.querySelector(`[data-pane="${c.id}"]`) as HTMLElement | null)?.getBoundingClientRect().width ?? MIN_PANE);
    const w = resizePair(widths, i, d);
    setLayout(applyWidths(layout.value, allCols.map((_, k) => (k < w.length ? w[k]! : ws[k]!))));
  };

  // ---- dock grip
  const startDockResize = (e: PointerEvent) => {
    e.preventDefault();
    const grip = e.currentTarget as HTMLElement;
    const host = grip.parentElement!;
    const total = host.getBoundingClientRect().height;
    const sy = e.clientY, h0 = dockH;
    resizing.value = true; grip.classList.add("on");
    try { grip.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const move = (ev: PointerEvent) => setLayout(setDockHeight(layout.value, clampDock(h0 - (ev.clientY - sy), total)));
    const up = () => { grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); grip.removeEventListener("pointercancel", up); grip.classList.remove("on"); resizing.value = false; };
    grip.addEventListener("pointermove", move); grip.addEventListener("pointerup", up); grip.addEventListener("pointercancel", up);
  };
  const keyDockResize = (e: KeyboardEvent) => {
    const d = e.key === "ArrowUp" ? 24 : e.key === "ArrowDown" ? -24 : 0;
    if (!d) return;
    e.preventDefault();
    setLayout(setDockHeight(layout.value, clampDock(dockH + d, winH.value - 58)));
  };

  // Stable DOM order: sorted by id; placement is purely style.
  const rendered = [...cols, ...(dock ? [dock] : [])].sort((a, b) => (a.id < b.id ? -1 : 1));
  const slotIndex = new Map(cols.map((c, i) => [c.id, i]));
  const names = NAMES[n]!;

  return (
    <div class="panes" role="group" aria-label="Workspace" style={{ gridTemplateColumns: templateCols, gridTemplateRows: templateRows }}>
      {rendered.map((it) => (
        <Pane key={it.id} item={it} focusedPane={it.id === focusId} multi={cols.length + (dock ? 1 : 0) > 1} bare={it.id === soloId}
          style={it.slot === "dock" ? dockStyle : place(slotIndex.get(it.id)!)} />
      ))}
      {Array.from({ length: n }, (_, i) => i).filter((i) => i >= cols.length).map((i) => <EmptySlot key={`e${i}`} index={i} style={place(i)} />)}

      {Array.from({ length: n - 1 }, (_, i) => (
        <div key={`g${i}`} class="grip v" role="separator" aria-orientation="vertical" aria-label={`Resize ${names[i]} and ${names[i + 1]}`} tabIndex={0}
          style={{ gridColumn: 2 * i + 2, gridRow: "1 / -1" }}
          onPointerDown={(e) => startColResize(e as PointerEvent, i)} onKeyDown={(e) => keyColResize(e as KeyboardEvent, i)}
          onDblClick={() => setLayout(resetWidths(layout.value))} />
      ))}
      {dock && (
        <div class="grip h" role="separator" aria-orientation="horizontal" aria-label="Resize the dock" tabIndex={0} style={{ gridColumn: 1, gridRow: 2 }}
          onPointerDown={(e) => startDockResize(e as PointerEvent)} onKeyDown={(e) => keyDockResize(e as KeyboardEvent)}
          onDblClick={() => setLayout(setDockHeight(layout.value, DEFAULT_DOCK))} />
      )}

      {tabDrag.value && Array.from({ length: n }, (_, i) => {
        const item = cols[i];
        const full = allCols.length >= 3;
        const canTransfer = item?.appId === tabDrag.value?.appId && item.id !== tabDrag.value.sourceInstance;
        return <div key={`tab-${i}`} class="tab-drop-panel" style={place(i)}>
          <TabDropZone target={full ? { window: true } : { index: i }} label={full ? "New Window" : "Left Split"} />
          {canTransfer ? <TabDropZone target={{ instance: item.id }} label="Move tab here" /> : <div class="tab-drop-spacer" />}
          <TabDropZone target={full ? { window: true } : { index: i + 1 }} label={full ? "New Window" : "Right Split"} />
        </div>;
      })}
      {dragItem && (
        <>
          {Array.from({ length: n }, (_, i) => i).filter((i) => allowed.has("pane") && !(dragItem.slot === "pane" && slotIndex.get(dragItem.id) === i)).map((i) => (
            <div key={`z${i}`} class={`zone${dropHover.value === `pane:${i}` ? " hot" : ""}`} data-drop={`pane:${i}`} style={place(i)} aria-hidden="true">{names[i]}</div>
          ))}
          {allowed.has("dock") && dragItem.slot !== "dock" && (
            <div class={`zone${dropHover.value === "dock" ? " hot" : ""}`} data-drop="dock" aria-hidden="true"
              style={dock ? dockStyle : { gridColumn: 1, gridRow: 1, alignSelf: "end", height: "34%", margin: 0 }}>Bottom dock</div>
          )}
        </>
      )}
    </div>
  );
}

export const dropHoverSignal = dropHover;
