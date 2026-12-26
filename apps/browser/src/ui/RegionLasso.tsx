// Flow BRW-22, lasso a region of the page: the layer the person drags over and the card that asks what to do with the part
// (src/regionLasso.ts): ask the Agent about its picture, copy the image, or save the text shown in it to Notes. The layer shows the picture of the page taken when Lasso started, so what is dragged over is exactly what is
// cut out; it covers the page area only, and holds the page occlusion while it is up (native pages draw above the Browser's own DOM).
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { REGION_KEYS_TIP, REGION_TIP, regionByKey, regionOf, type Point, type Rect } from "../core/regionLasso";
import { askAboutRegion, cancelRegionLasso, copyRegion, dropStaleRegion, finishRegion, regionLasso, saveRegionText } from "../regionLasso";
import { occlude } from "../shell";
import { pages } from "../pages";
import { activeTab, tabs } from "../state";
import { focusFell } from "./focusFell";

/** `onMarkUp`: Labs, Mark up a page (markup/): the part goes to its editor. Absent while the switch is off. */
export function RegionLasso({ onMarkUp }: { onMarkUp?: (tabId: string, part: { rect: Rect; bounds: Rect }) => void }) {
  const st = regionLasso.value;
  const captureFocus = useRef<Element | null>();
  useLayoutEffect(() => {
    if (st?.phase === "starting") captureFocus.current = document.activeElement;
    else if (!st) {
      // Lasso is over (cancelled, copied, sent): focus goes back to what it was started from.
      const from = captureFocus.current;
      captureFocus.current = undefined;
      if (from instanceof HTMLElement && from.isConnected && focusFell()) from.focus({ preventScroll: true });
    }
  }, [st]);
  // Another tab in front, or this one moved on: the pictures go.
  const front = activeTab.value?.id;
  void tabs.value;
  if (st) void pages.value[st.tabId];
  useEffect(() => { if (st && front !== st.tabId) cancelRegionLasso(); else dropStaleRegion(); });
  useEffect(() => {
    if (!st) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.repeat ||
          e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !regionLasso.peek()) return;
      e.preventDefault();
      cancelRegionLasso();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [!!st]);
  if (!st || st.phase === "starting") return null;
  return <Layer key={st.tabId + st.url} focusFrom={captureFocus.current} onMarkUp={onMarkUp} />;
}

/** How much of the page the part covers, as one number: "9% of the page". */
const partOfPage = (r: { w: number; h: number }, b: { w: number; h: number }) => `${Math.min(100, Math.max(1, Math.round((r.w * r.h * 100) / Math.max(1, b.w * b.h))))}% of the page`;

function Layer({ focusFrom, onMarkUp }: { focusFrom?: Element | null; onMarkUp?: (tabId: string, part: { rect: Rect; bounds: Rect }) => void }) {
  const st = regionLasso.value;
  useLayoutEffect(() => occlude("Select part of the page"), []);
  const drag = useRef<{ pointer: number; from: Point }>();
  const [to, setTo] = useState<Point | null>(null);
  const [keyed, setKeyed] = useState<Rect | null>(null); // the box while it is chosen with the arrow keys
  const root = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    // The picture can arrive after the person has moved to a different Browser control.
    if (regionLasso.peek()?.phase === "picking" &&
        (focusFrom === undefined || !active || active === document.body || active === focusFrom)) root.current?.focus();
  }, []);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (st?.phase === "picked" && (active === root.current || active === document.body)) card.current?.focus();
  }, [st?.phase]);
  if (!st || st.phase === "starting") return null;
  const b = st.bounds;
  const from = drag.current?.from;
  const drawn = st.phase === "picked" ? st.rect : from && to ? regionOf(from, to, b) : keyed;
  const at = (e: PointerEvent): Point => ({ x: e.clientX, y: e.clientY });
  const resetDrag = (e: PointerEvent) => {
    if (drag.current?.pointer !== e.pointerId) return;
    drag.current = undefined;
    setTo(null);
  };
  return (
    <div ref={root} class="region-layer" role="application" aria-label="Select part of the page. Drag over the part you want, or press an arrow key for a box to move and resize; Escape cancels." tabIndex={-1}
      data-phase={st.phase} style={{ left: b.x, top: b.y, width: b.w, height: b.h }}
      onKeyDown={(e) => {
        if (st.phase !== "picking" || drag.current || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
        const next = regionByKey(keyed, e.key, e.shiftKey, b);
        if (!next) return;
        e.preventDefault();
        if (e.key === "Enter" && e.repeat) return;
        if (e.key === "Enter" && keyed) void finishRegion(keyed); else setKeyed(next);
      }}
      onPointerDown={(e) => {
        if (st.phase !== "picking" || e.button !== 0 || drag.current) return;
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        const point = at(e);
        drag.current = { pointer: e.pointerId, from: point };
        setKeyed(null);
        setTo(point);
      }}
      onPointerMove={(e) => { if (drag.current?.pointer === e.pointerId) setTo(at(e)); }}
      onPointerCancel={resetDrag} onLostPointerCapture={resetDrag}
      onPointerUp={(e) => {
        const current = drag.current;
        if (!current || current.pointer !== e.pointerId) return;
        resetDrag(e);
        void finishRegion(regionOf(current.from, at(e), b));
      }}>
      <img class="region-page" src={`data:${st.page.mediaType};base64,${st.page.data}`} alt="" draggable={false} />
      {st.phase === "picking" && <span class="region-tip chip">{keyed ? REGION_KEYS_TIP : `${REGION_TIP} · Arrow keys work too`}</span>}
      {drawn && <div class={`region-rect${st.phase === "picked" ? " picked" : ""}`} style={{ left: drawn.x - b.x, top: drawn.y - b.y, width: drawn.w, height: drawn.h }} />}
      {st.phase === "picked" && (
        <div ref={card} class="region-card" role="dialog" aria-label="Region selected" tabIndex={-1} onPointerDown={(e) => e.stopPropagation()}
          style={{ left: Math.max(8, Math.min(st.rect.x - b.x, b.w - 300)), top: Math.max(8, Math.min(st.rect.y - b.y + st.rect.h + 8, b.h - 176)) }}>
          <h4 class="region-title">Part selected <span class="muted">· {partOfPage(st.rect, b)}</span></h4>
          <div class="region-acts">
            <Button kind="primary" size="sm" icon="agent" busy={!!st.asking} disabled={!!st.reading || !!st.copying} onClick={() => void askAboutRegion()}>Ask about it</Button>
            {onMarkUp && <Button size="sm" icon="edit" disabled={!!st.asking || !!st.reading || !!st.copying} onClick={() => { const { tabId, rect, bounds } = st; cancelRegionLasso(); onMarkUp(tabId, { rect, bounds }); }}>Mark it up</Button>}
            <Button size="sm" icon="copy" busy={!!st.copying} disabled={!!st.asking || !!st.reading} onClick={() => void copyRegion()}>Copy image</Button>
            <Button size="sm" icon="note" busy={!!st.reading} disabled={!!st.asking || !!st.copying} onClick={() => void saveRegionText()}>Save text to Notes</Button>
            <Button size="sm" kind="ghost" onClick={cancelRegionLasso}>Cancel</Button>
          </div>
          {st.notice && <p class="region-notice" role="status">{st.notice}</p>}
          <p class="muted region-hint">The Agent gets the picture as a draft; Notes gets the text in it. Nothing is sent or saved until you say so there.</p>
        </div>
      )}
    </div>
  );
}
