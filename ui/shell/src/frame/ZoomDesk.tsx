// Zoom out to the desk (Labs, `labs.zoomout`; state/zoomDesk.ts and state/zoomDeskStore.ts). The window zooms out to a desk
// on which every room of this workspace lies as a card with its panes: see everything, drag a pane onto another room to
// move it there (one Undo puts it back), and zoom into any room. Opened with ⌘⇧D (Ctrl+Shift+D) or from the palette.
//
// Keys: arrows move between rooms, Enter zooms in, Tab reaches a room's panes, M picks a pane up and Enter drops it on the
// room in focus, ⌘Z (Ctrl+Z) undoes the last move, Escape puts a picked-up pane down or goes back in. ⌘/Ctrl with the
// wheel (a trackpad pinch) over a room zooms into it.
//
// Pictures are never live. The room on screen shows the pictures the desktop takes of its pages while the desk is up
// (the same pictures every full-window overlay uses); another room shows the one from when the desk last saw it, or a
// labelled card (app, tab, site). Apps drawn inside Mini's own page have no picture and always show the card.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Icon, reducedMotion, useOverlayHold, useExit } from "@mini/kit";
import { api } from "../api/client";
import { CORE } from "../state/layout";
import { labZoomOut } from "../state/labs";
import { snapshotSrc, snapshots } from "../state/occlusion";
import { pageTitle } from "../state/pages";
import { appName } from "../state/sidebar";
import { colorOf } from "../state/sidebarModel";
import { appById, focusView, layout, maxPanes } from "../state/store";
import { viewAt, type PaneKey } from "../state/rooms";
import { cardWords, paneCount, paneWords, pictureAge, siteOf, stepCard, type DeskCard, type DeskKey, type DeskPane } from "../state/zoomDesk";
import {
  type DeskPicture, canUndoDeskMove, closeDesk, deskCardsNow, deskCarry, deskOpen, deskPictures, moveDeskPane, pictureFor, picturesHidden, saveScreenFromDesk, takePictures, undoDeskMove, zoomInto,
} from "../state/zoomDeskStore";
import type { Mode } from "../state/layout";
import "./zoomDesk.css";

/** What the desk says about its pictures, always on screen while it is up. */
export const DESK_PICTURES =
  "Pictures are taken as you zoom out, never live, and kept only in memory until Mini quits. A room you have not seen on the desk, an app drawn inside Mini itself, and every private pane show a card with the app and its tab instead.";
export const DESK_HIDDEN = "Pictures are hidden while Mini is Presenting or someone else may be looking.";

const nameOf = (p: Pick<DeskPane, "appId" | "viewId">) => (p.appId === CORE ? pageTitle(p.viewId) : appName(p.appId));
const words = (p: DeskPane) => paneWords(p, () => nameOf(p));
const DRAG_TYPE = "application/x-mini-desk-pane";
/** A drag that started on the desk (dataTransfer is not readable during dragover in every engine). */
let dragging: { from: string; key: DeskKey } | null = null;

/** Mounted with the other overlays (frame/FrameOverlays.tsx). */
export function ZoomDeskMount() {
  if (!labZoomOut.value || !deskOpen.value) return null;
  return <ZoomDesk />;
}

function paneRects(): { id: string; x: number; y: number; w: number; h: number }[] {
  if (typeof document === "undefined") return [];
  return [...document.querySelectorAll<HTMLElement>("section.pane[data-pane]")].map((el) => {
    const r = el.getBoundingClientRect();
    return { id: el.dataset.pane!, x: r.left, y: r.top, w: r.width, h: r.height };
  });
}

/** How many cards stand in the grid's first row (for Up and Down). */
function gridCols(grid: HTMLElement | null): number {
  if (!grid) return 1;
  const cards = [...grid.querySelectorAll<HTMLElement>(".zd-card")];
  if (cards.length < 2) return 1;
  const top = cards[0].offsetTop;
  const n = cards.findIndex((c) => c.offsetTop !== top);
  return n < 0 ? cards.length : Math.max(1, n);
}

function ZoomDesk() {
  useOverlayHold("zoom-desk");
  const root = useRef<HTMLDivElement>(null);
  useExit(root);
  const world = useRef<HTMLDivElement>(null);
  const entering = useRef<Animation | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null);
  const cards = deskCardsNow();
  const [at, setAt] = useState(() => Math.max(0, cards.findIndex((c) => c.onScreen)));
  const [over, setOver] = useState<string | null>(null);
  const cur = Math.min(at, Math.max(0, cards.length - 1));
  const carry = deskCarry.value;
  const hidden = picturesHidden();
  const pics = deskPictures.value;
  const [now] = useState(() => Date.now());

  // The pictures the desktop takes of the pages on screen while the desk holds the overlay.
  const snap = snapshots.value;
  useEffect(() => {
    if (!snap?.pages.length) return;
    takePictures(snap.pages.map((p) => ({ id: p.id, x: p.x, y: p.y, w: p.w, h: p.h, src: snapshotSrc(p) })), paneRects());
  }, [snap]);

  // Zoom out: the desk starts with the room on screen filling the window and settles to the desk.
  useLayoutEffect(() => {
    const card = grid.current?.querySelector<HTMLElement>(".zd-card[data-on]");
    // An empty screen has no on-screen card. Keep keyboard commands inside the dialog.
    const initial = card ?? grid.current?.querySelector<HTMLElement>(".zd-card") ?? root.current?.querySelector<HTMLElement>(".zd-btn.primary");
    initial?.focus({ preventScroll: true });
    const w = world.current;
    if (!card || !w || reducedMotion() || typeof w.animate !== "function") return;
    const r = card.getBoundingClientRect();
    const b = w.getBoundingClientRect();
    if (!(r.width > 0) || !(b.width > 0)) return;
    const s = Math.min(b.width / r.width, b.height / r.height);
    const dx = b.left + b.width / 2 - (r.left + r.width / 2);
    const dy = b.top + b.height / 2 - (r.top + r.height / 2);
    w.style.transformOrigin = `${r.left + r.width / 2 - b.left}px ${r.top + r.height / 2 - b.top}px`;
    w.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${s})`, opacity: 0.4 }, { transform: "none", opacity: 1 }], { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" });
  }, []);
  // A button that goes with its own press (Save as room, Undo move) drops the keyboard on the page behind, where Escape and the
  // arrows no longer reach the desk: the room it was on takes it.
  useLayoutEffect(() => {
    const el = document.activeElement;
    if (el && el !== document.body) return;
    (root.current?.querySelector<HTMLElement>('.zd-card[tabindex="0"]') ?? root.current?.querySelector<HTMLElement>(".zd-btn.primary"))?.focus({ preventScroll: true });
  });
  // Back in: focus returns where it was.
  useEffect(() => () => {
    const el = returnTo.current;
    if (el && typeof document !== "undefined" && document.contains(el)) { try { el.focus({ preventScroll: true }); } catch { /* gone */ } }
  }, []);

  /** Zoom into a card, with the room growing to fill the window first. */
  const enter = (c: DeskCard, focusKey?: DeskKey) => {
    const previous = entering.current;
    entering.current = null;
    previous?.cancel();
    const go = () => {
      if (!deskOpen.peek()) return; // closed while the card was growing (Escape, a lock, the lab going off): go nowhere
      if (!zoomInto(c.id)) return;
      if (focusKey) { const v = viewAt(layout.peek(), focusKey as PaneKey, maxPanes.peek() as Mode); if (v) focusView(v.id); }
    };
    const el = grid.current?.querySelector<HTMLElement>(`.zd-card[data-id="${CSS.escape(c.id)}"]`);
    const w = world.current;
    if (!el || !w || reducedMotion() || typeof w.animate !== "function") { go(); return; }
    const r = el.getBoundingClientRect();
    const b = w.getBoundingClientRect();
    const s = Math.min(b.width / Math.max(1, r.width), b.height / Math.max(1, r.height));
    const dx = b.left + b.width / 2 - (r.left + r.width / 2);
    const dy = b.top + b.height / 2 - (r.top + r.height / 2);
    w.style.transformOrigin = `${r.left + r.width / 2 - b.left}px ${r.top + r.height / 2 - b.top}px`;
    const a = w.animate([{ transform: "none", opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(${s})`, opacity: 0.5 }], { duration: 200, easing: "cubic-bezier(.4,0,.6,1)", fill: "forwards" });
    entering.current = a;
    // Only the latest zoom on this desk may enter a room.
    a.onfinish = () => {
      if (world.current !== w || entering.current !== a) return;
      entering.current = null;
      go();
    };
  };

  const focusCard = (i: number) => {
    setAt(i);
    grid.current?.querySelectorAll<HTMLElement>(".zd-card")[i]?.focus({ preventScroll: false });
  };
  const drop = (to: string) => {
    const c = deskCarry.peek();
    if (!c) return;
    deskCarry.value = null;
    moveDeskPane(c.from, c.key, to);
  };

  const onKey = (e: KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      if (e.repeat) return;
      if (deskCarry.peek()) { deskCarry.value = null; return; }
      closeDesk();
      return;
    }
    if (mod && !e.shiftKey && !e.altKey && (e.key === "z" || e.key === "Z")) { e.preventDefault(); e.stopPropagation(); undoDeskMove(); return; }
    if (e.key === "Tab" && root.current) {
      // Keep the keyboard on the desk while it covers the window.
      const all = [...root.current.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex="0"]')];
      if (!all.length) return;
      const first = all[0]; const last = all[all.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  const onCardKey = (e: KeyboardEvent, c: DeskCard, i: number) => {
    if (e.target !== e.currentTarget) return;
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
      e.preventDefault();
      focusCard(stepCard(i, e.key, cards.length, gridCols(grid.current)));
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (e.repeat) return;
      if (deskCarry.peek()) drop(c.id); else enter(c);
    }
  };
  const onWheel = (e: WheelEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    if (e.deltaY >= -2) return; // zooming in (a pinch out) only
    const el = (e.target as Element | null)?.closest?.<HTMLElement>(".zd-card");
    const c = el ? cards.find((x) => x.id === el.dataset.id) : cards.find((x) => x.onScreen);
    if (c) enter(c);
  };

  return (
    <div ref={root} class="zd" role="dialog" aria-modal="true" tabIndex={-1} aria-labelledby="zd-t" aria-describedby="zd-help" data-mle-ui="" onKeyDown={onKey} onWheel={onWheel}>
      <header class="zd-bar">
        <h2 id="zd-t" class="zd-title">The desk</h2>
        <span class="zd-count">{cards.length} {cards.length === 1 ? "room" : "rooms"}</span>
        <span class="grow" />
        {canUndoDeskMove.value && <button type="button" class="zd-btn" onClick={() => undoDeskMove()}><Icon name="undo" size={14} />Undo move</button>}
        <button type="button" class="zd-btn primary" onClick={closeDesk}>Back in</button>
      </header>
      <p id="zd-help" class="zd-help">
        {carry ? "Choose a room with the arrows and press Enter to put the pane there. Escape puts it down." : "Drag a pane onto another room to move it there. Click a room, or press Enter, to zoom into it. Arrows move between rooms, M picks up a pane, Escape goes back."}
      </p>
      <p class="zd-legend">{hidden ? DESK_HIDDEN : DESK_PICTURES}</p>
      <div ref={world} class="zd-world">
        <div ref={grid} class="zd-grid" role="listbox" aria-label="Rooms on the desk" aria-orientation="horizontal">
          {cards.map((c, i) => (
            <Card key={c.id} c={c} tab={i === cur ? 0 : -1} over={over === c.id} carrying={!!carry && carry.from !== c.id}
              pictures={hidden ? {} : pics} now={now}
              onKey={(e) => onCardKey(e, c, i)} onFocus={() => setAt(i)} onOpen={(k) => enter(c, k)} setOver={setOver}
              onPick={(key) => {
                deskCarry.value = { from: c.id, key };
                const next = cards.length > 1 ? (i + 1) % cards.length : i;
                focusCard(next);
              }} />
          ))}
        </div>
        {cards.length <= 1 && (
          <div class="zd-empty">
            {cards[0]?.screen
              ? "This is the only thing on the desk. Save what is on screen as a room, arrange another set of panes and save that too, and both lie here side by side."
              : cards.length ? "One room so far. Save another arrangement as a room and it lies here beside this one." : "Nothing is on screen yet. Open an app, then save the panes as a room."}
          </div>
        )}
      </div>
    </div>
  );
}

interface CardProps {
  c: DeskCard; tab: 0 | -1; over: boolean; carrying: boolean; pictures: Record<string, DeskPicture>; now: number;
  onKey: (e: KeyboardEvent) => void; onFocus: () => void; onOpen: (k?: DeskKey) => void; onPick: (k: DeskKey) => void; setOver: (id: string | null) => void;
}

function Card({ c, tab, over, carrying, pictures, now, onKey, onFocus, onOpen, onPick, setOver }: CardProps) {
  const n = paneCount(c);
  const color = colorOf(c.id, c.color);
  const grid = c.cols.map((p) => `minmax(0, ${Math.max(0.12, p.w)}fr)`).join(" ") || "1fr";
  const accepts = () => !!dragging && dragging.from !== c.id;
  return (
    <div class={`zd-card${over ? " over" : ""}${carrying ? " target" : ""}`} data-id={c.id} data-on={c.onScreen ? "" : undefined} data-screen={c.screen ? "" : undefined}
      role="option" aria-selected={c.onScreen} tabIndex={tab} aria-label={cardWords(c, (id) => (id === CORE ? "Page" : appName(id)))} style={{ "--zd-c": color }}
      onKeyDown={onKey} onFocus={(e) => { if (e.target === e.currentTarget) onFocus(); }}
      onClick={(e) => { if ((e.target as Element).closest(".zd-pane, .zd-btn")) return; onOpen(); }}
      onDragOver={(e) => { if (!accepts()) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "move"; setOver(c.id); }}
      onDragLeave={(e) => { if (!(e.currentTarget as Element).contains(e.relatedTarget as Node | null)) setOver(null); }}
      onDrop={(e) => {
        e.preventDefault(); setOver(null);
        const d = dragging; dragging = null;
        if (d && d.from !== c.id) moveDeskPane(d.from, d.key, c.id);
      }}>
      <div class="zd-head">
        <span class="zd-dot" aria-hidden="true" />
        <span class="zd-name">{c.name}</span>
        {c.onScreen && <span class="zd-badge">{c.screen ? "On screen, not a room" : "On screen"}</span>}
        <span class="grow" />
        <span class="zd-n">{n} {n === 1 ? "pane" : "panes"}</span>
      </div>
      <div class="zd-mini">
        <div class="zd-cols" style={{ gridTemplateColumns: grid }}>
          {c.cols.length ? c.cols.map((p) => <Pane key={p.key} card={c} p={p} pictures={pictures} now={now} onOpen={onOpen} onPick={onPick} />)
            : <div class="zd-pane empty" aria-hidden="true" />}
        </div>
        {c.dock && (
          <div class={`zd-dock${c.dock.span === "all" || c.mode === 1 ? "" : " first"}`} style={c.dock.span === "all" || c.mode === 1 ? undefined : { width: `${Math.round((c.cols[0]?.w ?? 1) * 100)}%` }}>
            <Pane card={c} p={c.dock} pictures={pictures} now={now} onOpen={onOpen} onPick={onPick} />
          </div>
        )}
      </div>
      {c.screen && <div class="zd-foot"><button type="button" class="zd-btn" onClick={() => { saveScreenFromDesk(); }}>Save as room</button></div>}
    </div>
  );
}

function Pane({ card, p, pictures, now, onOpen, onPick }: { card: DeskCard; p: DeskPane; pictures: CardProps["pictures"]; now: number; onOpen: (k?: DeskKey) => void; onPick: (k: DeskKey) => void }) {
  const pic = pictureFor(pictures, card.id, p);
  const missing = p.appId !== CORE && !appById.value.get(p.appId);
  const label = `${words(p)}${missing ? ", app not installed here" : ""}${pic && !card.onScreen ? `, ${pictureAge(pic.at, now)}` : ""}. Enter zooms into ${card.name} at this pane, M moves it.`;
  return (
    <button type="button" class={`zd-pane${pic ? " pic" : ""}${p.focus ? " focus" : ""}`} data-key={p.key} draggable aria-label={label}
      onClick={() => onOpen(p.key)}
      onKeyDown={(e) => {
        if (e.key === "m" || e.key === "M") { if (e.metaKey || e.ctrlKey || e.altKey) return; e.preventDefault(); e.stopPropagation(); onPick(p.key); }
      }}
      onDragStart={(e) => {
        dragging = { from: card.id, key: p.key };
        try { e.dataTransfer?.setData(DRAG_TYPE, JSON.stringify(dragging)); e.dataTransfer?.setData("text/plain", nameOf(p)); if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"; } catch { /* some engines refuse custom types */ }
      }}
      onDragEnd={() => { dragging = null; }}>
      {pic ? (
        <>
          <img src={pic.src} alt="" draggable={false} />
          {!card.onScreen && <span class="zd-age">{pictureAge(pic.at, now)}</span>}
        </>
      ) : (
        <span class="zd-ph" aria-hidden="true">
          <AppIcon src={api.iconUrl(p.appId)} size={18} fallback="box" />
          <span class="zd-app">{nameOf(p)}</span>
          {p.title && <span class="zd-tab">{p.title}</span>}
          {siteOf(p.url) && <span class="zd-site">{siteOf(p.url)}</span>}
        </span>
      )}
    </button>
  );
}
