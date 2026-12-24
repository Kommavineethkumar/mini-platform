// Rooms: a room drawn as a tiny copy of the screen (ROOMS-SPEC.md 4.1 to 4.4). The big one (the room you are in, or
// the Loose arrangement) is interactive: a cell per pane to focus it, grips between cells to resize the real panes, and
// cell halves to drop a row on (left or right inserts a column, the middle replaces the pane). The small one (a row in
// the room list) is a picture only and hidden from assistive tech. Nothing real is drawn in a cell: no screenshots, so
// nothing private shows in the sidebar.
import { useRef, useState } from "preact/hooks";
import { AppIcon, Icon } from "@mini/kit";
import { api } from "../../api/client";
import { announce } from "../../state/announce";
import { CORE, DETENTS, columns, weights as colWeights } from "../../state/layout";
import { pageIcon, pageTitle } from "../../state/pages";
import { cellsOf, type Cell, type PaneKey, type Room } from "../../state/rooms";
import { beginRoomResize, endRoomResize, focusRoomPane, resizeRoomPanes, toggleZoom } from "../../state/roomsStore";
import { appName } from "../../state/sidebar";
import { colorOf } from "../../state/sidebarModel";
import { appById, layout, maxPanes, sidebarWidth, tabletMode, winW } from "../../state/store";
import { endDrag, placeExternal, sbDrag } from "./dnd";

const paneName = (c: Pick<Cell, "appId" | "viewId">) => (c.appId === CORE ? pageTitle(c.viewId) : appName(c.appId));
/** A page of Mini has no app icon of its own: its mark is the page's, as in the pane's own bar. */
const PaneMark = ({ x, size }: { x: Pick<Cell, "appId" | "viewId">; size: number }) => (x.appId === CORE ? <Icon name={pageIcon(x.viewId.split("/")[0] ?? "")} size={size} /> : <AppIcon src={api.iconUrl(x.appId)} size={size} fallback="box" />);
const installed = (appId: string) => { const a = appById.value.get(appId); return appId === CORE || (!!a && a.enabled !== false); };
/** Drawn weights are floored so a 25% pane still shows in the small miniature; the real layout is not changed. */
const FLOOR = 0.18;
/** The stage the panes share, in px (the window less the sidebar). */
const stageWidth = () => Math.max(600, winW.value - sidebarWidth.value);

export function roomColor(r: Pick<Room, "id" | "color">) { return colorOf(r.id, r.color); }

/** The share of the pair `i`/`i + 1` the left pane has now, 0 to 100. */
function pairShare(i: number): number {
  const ws = colWeights(columns(layout.value));
  const a = ws[i] ?? 1;
  const b = ws[i + 1] ?? 1;
  return Math.round((a / (a + b || 1)) * 100);
}

export interface MiniatureProps {
  room: Room;
  /** Big: the room you are in (or Loose), interactive. Small: a row's picture, hidden from assistive tech. */
  size: "big" | "small";
  /** Panes on screen in no room: drawn dashed. */
  loose?: boolean;
  /** Which pane has the focus now (big only). */
  focusKey?: PaneKey | null;
  /** Kin (labs.kin): the panes showing a relative of the row whose thread is shown get a ring (big only). */
  ring?: ReadonlySet<PaneKey>;
}

export function Miniature({ room, size, loose, focusKey, ring }: MiniatureProps) {
  const c = cellsOf(room);
  const big = size === "big";
  const maxCols = maxPanes.value;
  const narrow = c.mode > maxCols;
  const zoomed = !!room.zoom;
  const color = roomColor(room);
  const weights = c.cols.map((x) => Math.max(FLOOR / Math.max(1, c.cols.length), x.w));
  const [active, setActive] = useState<PaneKey | null>(null);
  const cur = active ?? focusKey ?? c.cols[0]?.key ?? null;
  const all: Cell[] = [...c.cols, ...(c.dock ? [c.dock] : [])];
  const boxRef = useRef<HTMLDivElement>(null);
  /** The big miniature has a grip between neighbouring cells, except in a narrow window or a zoomed room (one pane is real). */
  const withGrips = big && !narrow && !zoomed && c.cols.length > 1;

  const cell = (x: Cell, k: number) => {
    const hidden = narrow && x.col >= maxCols;
    const missing = !installed(x.appId);
    const name = paneName(x);
    const title = x.title ?? "";
    const kin = big && !!ring?.has(x.key);
    // Rooms on a tablet (labs.tabletrooms): a third column waits as the slide-over.
    const slide = tabletMode.value && x.key === "c2";
    const label = `${name} pane${title ? `: ${title}` : ""}${kin ? ", shows a related tab" : ""}${hidden ? ", hidden, window too narrow" : ""}${slide ? ", in the slide-over" : ""}${missing ? ", app not installed" : ""}`;
    const isDock = x.key === "dock";
    const style = isDock ? { gridColumn: c.dock?.span === "all" ? "1 / -1" : "1", gridRow: 2 } : { gridColumn: withGrips ? k * 2 + 1 : k + 1, gridRow: 1 };
    const attrs = { "data-key": `cell:${room.id}:${x.key}`, "data-hidden": hidden ? "" : undefined, "data-missing": missing ? "" : undefined, "data-dock": isDock ? "" : undefined, "data-kin": kin ? "" : undefined, style };
    if (!big) {
      return <span class="rm-cell" {...attrs}><PaneMark x={x} size={10} /></span>;
    }
    const focused = (focusKey ?? null) === x.key;
    return (
      <CellButton key={x.key} x={x} attrs={attrs} label={label} focused={focused} tab={cur === x.key ? 0 : -1} missing={missing} zoomed={zoomed}
        onKey={(ev) => {
          const order = all.map((y) => ({ value: y.key }));
          const at = order.findIndex((o) => o.value === x.key);
          const to = ev.key === "Home" ? 0 : ev.key === "End" ? order.length - 1 : ev.key === "ArrowRight" ? (at + 1) % order.length : ev.key === "ArrowLeft" ? (at + order.length - 1) % order.length : -1;
          if (to >= 0) {
            ev.preventDefault();
            setActive(order[to]!.value);
            boxRef.current?.querySelector<HTMLElement>(`[data-key="cell:${room.id}:${order[to]!.value}"]`)?.focus();
          } else if (ev.key === "z" || ev.key === "Z") { ev.preventDefault(); if (!loose) toggleZoom(x.key); }
        }}
        onZoom={() => { if (!loose) toggleZoom(x.key); }} />
    );
  };

  // Grid tracks: a cell per column, with a 12 px grip track between neighbours on the big one.
  const tracks = c.cols.map((_, k) => `minmax(0, ${weights[k]}fr)`).join(withGrips ? " 12px " : " ");
  const body = c.cols.flatMap((x, k) => [cell(x, k), ...(withGrips && k < c.cols.length - 1 ? [<Grip key={`g${k}`} i={k} box={boxRef} />] : [])]);
  return (
    <div ref={boxRef} class={`rm-mini${big ? " big" : " small"}${loose ? " loose" : ""}${zoomed ? " zoomed" : ""}${c.dock ? " has-dock" : ""}`} data-key={`room:${room.id}`}
      style={{ "--rm-color": color, gridTemplateColumns: tracks || "1fr" }}
      {...(big ? { role: "group", "aria-label": loose ? "Panes on screen, not saved as a room" : `Current room: ${room.name}` } : { "aria-hidden": "true" })}>
      {body}
      {c.dock && cell(c.dock, 0)}
      {c.side && <span class="rm-notch" aria-hidden="true" title={paneName(c.side)} />}
    </div>
  );
}

function CellButton({ x, attrs, label, focused, tab, missing, zoomed, onKey, onZoom }: {
  x: Cell; attrs: Record<string, unknown>; label: string; focused: boolean; tab: number; missing: boolean; zoomed: boolean;
  onKey: (ev: KeyboardEvent) => void; onZoom: () => void;
}) {
  const [over, setOver] = useState<"left" | "mid" | "right" | null>(null);
  const zone = (ev: DragEvent): "left" | "mid" | "right" => {
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const f = r.width ? (ev.clientX - r.left) / r.width : 0.5;
    if (x.key === "dock") return "mid";
    return f < 0.3 ? "left" : f > 0.7 ? "right" : "mid";
  };
  const drop = (ev: DragEvent) => {
    const src = sbDrag.value;
    const z = over ?? zone(ev);
    setOver(null);
    if (!src) return;
    ev.preventDefault();
    ev.stopPropagation();
    endDrag();
    const room = columns(layout.value).length < Math.min(3, maxPanes.value) && !zoomed;
    const key = x.key === "dock" ? "dock" : z !== "mid" && room ? `insert:${z === "left" ? x.col : x.col + 1}` : `swap:${x.col}`;
    const id = placeExternal({ appId: src.appId, title: src.title, x: ev.clientX, y: ev.clientY, entry: src } as never, key);
    if (!id && !appById.value.get(src.appId)?.enabled) announce(`${appName(src.appId)} can't open in that pane`);
  };
  return (
    <button type="button" class="rm-cell" aria-pressed={focused} aria-label={label} title={label} tabIndex={tab} disabled={missing}
      data-over={over ?? undefined} {...attrs}
      onClick={() => focusRoomPane(x.key)} onDblClick={onZoom} onKeyDown={onKey}
      onDragOver={(ev: DragEvent) => { if (!sbDrag.value) return; ev.preventDefault(); if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move"; const z = zone(ev); if (z !== over) setOver(z); }}
      onDragLeave={(ev: DragEvent) => { if (!(ev.relatedTarget instanceof Node && ev.currentTarget instanceof Node && ev.currentTarget.contains(ev.relatedTarget))) setOver(null); }}
      onDrop={drop}>
      <span class="hd"><PaneMark x={x} size={12} /><span class="t">{x.title ?? paneName(x)}</span></span>
      <span class="hero" aria-hidden="true" />
      <span class="ln" aria-hidden="true" /><span class="ln short" aria-hidden="true" />
    </button>
  );
}

/** A grip between two cells: drag to resize the real panes (one undo step per drag), or use the arrow keys. */
function Grip({ i, box }: { i: number; box: { current: HTMLDivElement | null } }) {
  const drag = useRef<{ x: number; w: number; free: boolean } | null>(null);
  const share = pairShare(i);
  const say = (r: [number, number] | null) => { if (r) announce(`Panes ${i + 1} and ${i + 2}: ${r[0]} percent, ${r[1]} percent`); };
  const step = (dir: 1 | -1) => {
    // To the next detent of the pair in that direction.
    const f = share / 100;
    const next = dir > 0 ? DETENTS.find((d) => d > f + 0.005) : [...DETENTS].reverse().find((d) => d < f - 0.005);
    if (next === undefined) return null;
    return pairDelta(i, next - f);
  };
  const onKey = (ev: KeyboardEvent) => {
    let r: [number, number] | null = null;
    const stageW = stageWidth();
    if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") {
      const dir = ev.key === "ArrowRight" ? 1 : -1;
      beginRoomResize();
      r = ev.shiftKey ? resizeRoomPanes(i, dir * 0.02 * pairFraction(i), { free: true, stageW }) : (() => { const df = step(dir); return df === null ? null : resizeRoomPanes(i, df, { stageW }); })();
      endRoomResize();
    } else if (ev.key === "Home" || ev.key === "End") {
      beginRoomResize();
      r = resizeRoomPanes(i, ev.key === "End" ? 1 : -1, { free: true, stageW });
      endRoomResize();
    } else return;
    ev.preventDefault();
    say(r);
  };
  return (
    <span role="separator" class="rm-grip" tabIndex={0} aria-orientation="vertical" aria-label={`Resize panes ${i + 1} and ${i + 2}`}
      aria-valuenow={share} aria-valuemin={0} aria-valuemax={100} aria-valuetext={`${share} percent, ${100 - share} percent`}
      style={{ gridColumn: i * 2 + 2, gridRow: 1 }}
      onKeyDown={onKey}
      onPointerDown={(ev: PointerEvent) => {
        (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
        drag.current = { x: ev.clientX, w: box.current?.getBoundingClientRect().width || 1, free: false };
        beginRoomResize();
      }}
      onPointerMove={(ev: PointerEvent) => {
        const d = drag.current;
        if (!d) return;
        const df = (ev.clientX - d.x) / d.w;
        d.x = ev.clientX;
        d.free = ev.metaKey || ev.ctrlKey;
        resizeRoomPanes(i, df, { free: true, stageW: stageWidth() });
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        // Release: snap to a detent unless ⌘ (Ctrl) was held.
        const r = d.free ? null : resizeRoomPanes(i, 0, { stageW: stageWidth() });
        endRoomResize();
        say(r ?? [pairShare(i), 100 - pairShare(i)]);
      }}
      onPointerCancel={() => { drag.current = null; endRoomResize(); }} />
  );
}

/** The pair's share of the whole stage, so a change of the pair's split becomes a change of the stage. */
function pairFraction(i: number): number {
  const ws = colWeights(columns(layout.value));
  const total = ws.reduce((a, b) => a + b, 0) || 1;
  return ((ws[i] ?? 1) + (ws[i + 1] ?? 1)) / total;
}
const pairDelta = (i: number, dShare: number) => dShare * pairFraction(i);
