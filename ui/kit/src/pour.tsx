// Pour: one quiet Add pill floating at the top of an app's work area, and the sheet of what you can add that drops out
// of it. Choosing a tile pours the new piece out of the pill along a genie path (it leaves through a narrow neck and
// widens as it falls into its place), then settles on the kit's springs. The reverse is new: drag a piece onto the pill
// and it is drunk in, stretched and streaking, and kept in a small pocket the sheet shows, to pour back out later.
//
// The pill rests small and faint, and wakes as the pointer nears the top edge: it rises, and leans a few pixels toward
// the pointer like a magnet. It shows who else is here as small dots in their colours, so the way in to adding is also
// the doorway of the room. Alt+A opens it from the keyboard; the sheet is a menu (arrow keys move in its grid, Enter
// chooses, Escape closes and gives the keyboard back to the pill).
//
// The model (the genie outline, nearness, the magnet, the keys, the pocket) is pourModel.ts. Movement is transform,
// opacity and clip-path only. Reduced motion (Settings › General › Motion, else the system): nothing travels or leans;
// the new piece is only marked with a short fade where it lands. Colours are theme tokens only, so every theme and theme
// pack restyles it; a pack may set `x-pour` to colour the stream (the accent otherwise). CSS in pour.css.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChild, JSX, RefObject } from "preact";
import { Icon, useFocusScope } from "./components";
import { peerHue, type CollabPeerLike } from "./collab";
import { formatShortcut } from "./platform";
import { reducedMotion } from "./motion";
import { SPRINGS, springAnimator, type SpringAnimator } from "./spring";
import {
  POUR, drinkStyle, gridMove, keepInPocket, magnetLean, nearness, pillName, pourStyle, presenceDots, recentAfter, rectOf, sheetRows, splitTiles, streak,
  type PocketItem, type PourRect, type RectLike,
} from "./pourModel";
import "./pour.css";

export * from "./pourModel";

// ---------------------------------------------------------------- what an app hands the menu

/** Where a new piece lands: its element, or its box on screen. */
export type PourTarget = Element | RectLike;
/**
 * What choosing a tile answers: where the piece landed, or a function asked a frame later (once the app has drawn it),
 * or nothing (it was done, but there is nothing to pour into).
 */
export type PourLand = PourTarget | (() => PourTarget | null | undefined) | null | undefined;

export interface PourTile {
  /** Stable: it is what Recent remembers. */
  id: string;
  /** What it adds, in plain words ("Sticky note"). */
  label: string;
  /** A kit icon name, or a small picture of its own drawn in `currentColor`. */
  icon: string | ComponentChild;
  /** A quieter second line or tooltip (its shortcut, or what it is for). */
  hint?: string;
  run(): PourLand | Promise<PourLand>;
}

/** The pocket: what was drunk in, and how to pour a piece back out. Keep the list with `usePourPocket`. */
export interface PourPocket<T = unknown> {
  items: readonly PocketItem<T>[];
  pour(item: PocketItem<T>): PourLand | Promise<PourLand>;
  /** The owner of an accepted choice, checked again after the sheet disappears. */
  isCurrent?(): boolean;
  /** Turn off the menu's immediate announcement when the app reports the outcome of its own write. */
  announceSuccess?: boolean;
  /** Empty the pocket (a row at the end of it). */
  empty?(): void;
}

/** A piece being drunk in: what to keep, and where it is now. */
export interface Drunk<T = unknown> { item: PocketItem<T>; from?: PourTarget | null }

/** How pieces get into the pocket. */
export interface PourDrink<T = unknown> {
  /** Keep a piece (`usePourPocket().keep`). */
  keep(item: PocketItem<T>): void;
  /** During an HTML drag over the pill: whether what is dragged is a piece this app can keep. */
  accepts?(e: DragEvent): boolean;
  /** What was dropped on the pill, or null when it is nothing to keep. */
  dropped?(e: DragEvent): Drunk<T> | null;
  /** The words of the sheet's "keep the selection" row, or null when nothing is selected (no row). */
  selection?(): string | null;
  /** Take the selection, from that row. */
  takeSelection?(): Drunk<T> | null;
}

/** For an app that runs its own drags (a canvas draws its pieces itself): ask the pill, light it, and drink in. */
export interface PourHandle {
  /** Whether a point on screen is over the pill. */
  over(x: number, y: number): boolean;
  /** Light the pill as a place to drop, or not. */
  thirsty(on: boolean): void;
  /** Drink a piece in (the motion, then the pocket). */
  drink(d: Drunk<unknown>): void;
  /** Open the sheet, as Alt+A does. */
  open(): void;
}

export interface PourMenuProps<T = unknown> {
  tiles: readonly PourTile[];
  /** What the sheet is called aloud ("Add to this board"). */
  label: string;
  /** The pill's word (default "Add"). */
  pill?: string;
  /** Who else is here: the pill shows a dot for each, in their colour. */
  peers?: readonly CollabPeerLike[];
  pocket?: PourPocket<T>;
  drink?: PourDrink<T>;
  /** Filled with the handle, for an app that runs its own drags. */
  handle?: { current: PourHandle | null };
  /** Answer Alt+A in this document (default on). */
  shortcut?: boolean;
  /** Called with words worth saying aloud, if the app keeps its own status line (the menu has one too). */
  say?(text: string): void;
}

/** The keyboard shortcut that opens the sheet. */
export const POUR_SHORTCUT = "Alt+A";

/** The pocket's list, kept in this view (it is not stored: it empties when the app closes). */
export function usePourPocket<T>(max: number = POUR.pocket): { items: PocketItem<T>[]; keep(item: PocketItem<T>): void; remove(id: string): void; empty(): void } {
  const [items, setItems] = useState<PocketItem<T>[]>([]);
  return useMemo(() => ({
    items,
    keep: (item: PocketItem<T>) => setItems((was) => keepInPocket(was, item, max)),
    remove: (id: string) => setItems((was) => was.filter((i) => i.id !== id)),
    empty: () => setItems([]),
  }), [items, max]);
}

// ---------------------------------------------------------------- small helpers

const raf = (): Promise<void> => new Promise((r) => { if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => r()); else setTimeout(r, 16); });

const isElement = (v: unknown): v is Element => typeof Element !== "undefined" && v instanceof Element;

/** A target as a box on screen; null when it has no size (hidden, or gone). */
export function targetRect(t: PourTarget | null | undefined): PourRect | null {
  if (!t) return null;
  const r = isElement(t) ? rectOf(t.getBoundingClientRect()) : rectOf(t);
  return r.w > 0 && r.h > 0 && Number.isFinite(r.x) && Number.isFinite(r.y) ? r : null;
}

/** What a tile or a pocket piece answered, as a box on screen, once the app has had a frame to draw it. */
export async function landOf(answer: PourLand | Promise<PourLand>): Promise<{ rect: PourRect; el: Element | null } | null> {
  const v = await answer;
  if (v === null || v === undefined) return null;
  let t: PourTarget | null | undefined;
  if (typeof v === "function") { await raf(); await raf(); t = v(); } else t = v;
  const rect = targetRect(t);
  return rect ? { rect, el: isElement(t) ? t : null } : null;
}

/** A duration token in milliseconds (`--dur-slow`), read from the root, with a fallback. */
function tokenMs(name: string, fallback: number): number {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    const m = /^([\d.]+)(ms|s)$/.exec(raw);
    if (m) return Number(m[1]) * (m[2] === "s" ? 1000 : 1);
  } catch { /* no styles yet */ }
  return fallback;
}

/** Typing in a field: Alt+A there is a letter (on a Mac it types å), not the shortcut. */
function typingIn(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  return t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT";
}

const iconOf = (icon: PourTile["icon"], size: number) => (typeof icon === "string" ? <Icon name={icon} size={size} /> : icon);

// ---------------------------------------------------------------- one flight

interface Flight {
  key: number;
  kind: "pour" | "drink";
  neck: PourRect;
  body: PourRect;
  label: string;
  icon?: PourTile["icon"];
  /** The element it lands on, for the last small settle. */
  el: Element | null;
}

/** Values: [progress]. A pour may overshoot a touch and settle; a drink is pulled straight in. */
function FlightView({ f, layer, onDone }: { f: Flight; layer: RefObject<HTMLDivElement>; onDone(key: number): void }): JSX.Element {
  const ghost = useRef<HTMLDivElement>(null);
  const echoes = useRef<(HTMLDivElement | null)[]>([]);
  const [settled, setSettled] = useState(false);
  const reduced = useMemo(() => reducedMotion(), []);
  useLayoutEffect(() => {
    const el = ghost.current;
    if (!el) return;
    const at = layer.current?.getBoundingClientRect();
    const origin = { x: at?.left ?? 0, y: at?.top ?? 0 };
    if (reduced) {
      // No travel: the piece is only marked where it lands, with a short fade.
      el.style.transform = `translate(${f.body.x - origin.x}px, ${f.body.y - origin.y}px)`;
      const t = setTimeout(() => onDone(f.key), tokenMs("--dur-slow", 240) + 120);
      return () => clearTimeout(t);
    }
    const draw = (v: readonly number[]) => {
      const p = v[0] ?? 0;
      const s = f.kind === "pour" ? pourStyle(f.neck, f.body, p, origin) : drinkStyle(f.neck, f.body, p, origin);
      el.style.transform = s.transform;
      el.style.clipPath = s.clipPath;
      // The words come in only as the piece opens out, and go first as it is drunk.
      el.style.setProperty("--pour-words", String(f.kind === "pour" ? Math.max(0, Math.min(1, (p - 0.55) / 0.45)) : Math.max(0, 1 - p * 2.2)));
      if (f.kind === "drink") {
        el.style.opacity = String(1 - Math.max(0, (p - 0.8) / 0.2));
        streak(p).forEach(([q, o], i) => {
          const e = echoes.current[i];
          if (!e) return;
          const s2 = drinkStyle(f.neck, f.body, q, origin);
          e.style.transform = s2.transform;
          e.style.clipPath = s2.clipPath;
          e.style.opacity = String(o);
        });
      }
    };
    const anim: SpringAnimator = springAnimator([0], f.kind === "pour" ? SPRINGS.glide : SPRINGS.follow, draw, { tolerance: [0.002], reduced: () => false });
    draw([0]);
    anim.to([1], () => {
      if (f.kind === "drink") { onDone(f.key); return; }
      el.style.clipPath = "";
      setSettled(true);
      // The real piece takes over with one small settle, as the stream dissolves into it.
      const target = f.el as (Element & { animate?: Element["animate"] }) | null;
      if (target && typeof target.animate === "function") {
        try { target.animate([{ transform: "scale(.97)" }, { transform: "none" }], { duration: tokenMs("--dur-slow", 240), easing: "cubic-bezier(.3,1.2,.5,1)" }); } catch { /* an element that cannot animate */ }
      }
    });
    return () => anim.stop();
  }, []);
  useEffect(() => {
    if (!settled) return;
    const t = setTimeout(() => onDone(f.key), tokenMs("--dur-slow", 240) + 60);
    return () => clearTimeout(t);
  }, [settled]);
  const size = { width: `${Math.round(f.body.w)}px`, height: `${Math.round(f.body.h)}px` };
  const face = (
    <span class="pour-face">
      {f.icon !== undefined && <span class="pour-face-icon">{iconOf(f.icon, 20)}</span>}
      <span class="pour-face-words">{f.label}</span>
    </span>
  );
  return (
    <>
      {f.kind === "drink" && !reduced && [0, 1].map((i) => (
        <div key={i} ref={(e) => { echoes.current[i] = e; }} class="pour-ghost" data-echo="" style={size} />
      ))}
      <div ref={ghost} class="pour-ghost" data-kind={f.kind} data-reduced={reduced ? "" : undefined} data-settled={settled ? "" : undefined} style={size}>
        {face}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- the menu

/**
 * The Add pill and its sheet. Mount it inside the app's work area (a positioned element); it places itself at the top
 * centre. With no tiles and nothing in the pocket it draws nothing.
 */
export function PourMenu<T = unknown>({ tiles, label, pill = "Add", peers = [], pocket, drink, handle, shortcut = true, say }: PourMenuProps<T>): JSX.Element | null {
  const dock = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLButtonElement>(null);
  const lean = useRef<HTMLSpanElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const [thirsty, setThirsty] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [flights, setFlights] = useState<Flight[]>([]);
  const [said, setSaid] = useState("");
  const seq = useRef(0);
  const sheetId = useMemo(() => `pour-sheet-${Math.random().toString(36).slice(2, 9)}`, []);
  const latest = useRef({ tiles, pocket, drink, say, label });
  latest.current = { tiles, pocket, drink, say, label };

  const items = pocket?.items ?? [];
  const shown = tiles.length > 0 || items.length > 0;
  const tell = (text: string) => { setSaid(text); latest.current.say?.(text); };
  const neck = (): PourRect | null => targetRect(pillRef.current);
  const fly = (f: Omit<Flight, "key">) => setFlights((was) => [...was, { ...f, key: ++seq.current }]);
  const landed = (key: number) => setFlights((was) => was.filter((x) => x.key !== key));

  /** Run a tile or a pocket piece, then pour out of the pill into wherever it landed. */
  const pourOut = (answer: () => PourLand | Promise<PourLand>, words: string, icon?: PourTile["icon"]) => {
    const from = neck();
    let result: PourLand | Promise<PourLand>;
    try { result = answer(); } catch { return; }
    void landOf(result).then((land) => {
      if (!land || !from) return;
      fly({ kind: "pour", neck: from, body: land.rect, label: words, icon, el: land.el });
    }, () => { /* the app said why itself */ });
  };

  const drinkIn = (d: Drunk<unknown>) => {
    const to = neck();
    latest.current.drink?.keep(d.item as PocketItem<T>);
    tell(`Kept ${d.item.label} in the pocket. Open ${pill} to pour it back.`);
    const body = targetRect(d.from ?? null);
    if (to && body) fly({ kind: "drink", neck: to, body, label: d.item.label, icon: d.item.icon, el: null });
  };

  // The handle, for an app that runs its own drags.
  if (handle) {
    handle.current = {
      over: (x, y) => { const r = neck(); return !!r && x >= r.x - 6 && x <= r.x + r.w + 6 && y >= r.y - 6 && y <= r.y + r.h + 6; },
      thirsty: (on) => setThirsty((was) => (was === on ? was : on)),
      drink: drinkIn,
      open: () => setOpen(true),
    };
  }
  useEffect(() => () => { if (handle) handle.current = null; }, []);

  // Waking: the pill rises as the pointer (or a drag) nears the top of the work area, and leans toward it.
  useEffect(() => {
    const d = dock.current;
    const doc = d?.ownerDocument;
    const win = doc?.defaultView;
    if (!d || !doc || !win) return;
    const host = d.parentElement ?? d;
    let frame = 0, px = 0, py = 0, pending = false;
    const leanAnim = lean.current && !reducedMotion()
      ? springAnimator([0, 0], SPRINGS.follow, (v) => { const el = lean.current; if (el) el.style.translate = v[0] || v[1] ? `${v[0]}px ${v[1]}px` : ""; }, { tolerance: [0.1, 0.1] })
      : null;
    const update = () => {
      frame = 0;
      pending = false;
      const top = host.getBoundingClientRect().top;
      const near = nearness(py, top);
      d.style.setProperty("--pour-near", String(near));
      const r = neck();
      if (leanAnim && r) { const l = magnetLean({ x: px, y: py }, r); leanAnim.to([l.x, l.y]); }
    };
    const onMove = (e: PointerEvent | DragEvent) => {
      px = e.clientX; py = e.clientY;
      if (pending) return;
      pending = true;
      frame = win.requestAnimationFrame(update);
    };
    const onLeave = () => { d.style.setProperty("--pour-near", "0"); leanAnim?.to([0, 0]); };
    win.addEventListener("pointermove", onMove, { passive: true });
    win.addEventListener("dragover", onMove, { passive: true });
    doc.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      win.removeEventListener("pointermove", onMove);
      win.removeEventListener("dragover", onMove);
      doc.documentElement.removeEventListener("pointerleave", onLeave);
      if (frame) win.cancelAnimationFrame(frame);
      leanAnim?.stop();
    };
  }, [shown]);

  // Alt+A opens and closes the sheet from anywhere in the app, except while typing.
  useEffect(() => {
    if (!shortcut) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.code !== "KeyA" || e.defaultPrevented || e.isComposing) return;
      if (typingIn(e.target)) return;
      e.preventDefault();
      // Closing an owned sheet is like Escape; a shortcut from elsewhere leaves focus there.
      const pill = pillRef.current, doc = pill?.ownerDocument;
      const sheet = doc?.getElementById(sheetId), active = doc?.activeElement;
      if (pill?.isConnected && sheet && dock.current?.contains(sheet) && active && sheet.contains(active)) {
        pill.focus({ preventScroll: true });
      }
      setOpen((was) => !was);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [shortcut, sheetId]);

  // A press anywhere else closes the sheet, and leaves the keyboard where the press put it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!dock.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open]);
  useEffect(() => { if (!open) setMore(false); }, [open]);

  if (!shown) return null;

  const chooseTile = (t: PourTile) => {
    setOpen(false);
    setRecent((was) => recentAfter(was, t.id));
    // After the sheet has gone, so the app can move the keyboard where the new piece is.
    void raf().then(() => pourOut(() => t.run(), t.label, t.icon));
  };
  const choosePocket = (it: PocketItem<T>) => {
    const current = pocket?.isCurrent;
    if (current && !current()) return;
    setOpen(false);
    void raf().then(() => {
      const p = latest.current.pocket;
      if (!p || (current && !current())) return;
      if (p.announceSuccess !== false) tell(`Poured back ${it.label}.`);
      pourOut(() => p.pour(it), it.label, it.icon);
    });
  };
  const keepSelection = () => {
    setOpen(false);
    const d = latest.current.drink?.takeSelection?.();
    if (d) drinkIn(d);
  };

  const people = presenceDots(peers);
  const toggle = () => setOpen((was) => !was);
  const onPillKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); }
  };
  const drop = drink?.dropped ? {
    onDragEnter: (e: DragEvent) => { if (latest.current.drink?.accepts?.(e)) { e.preventDefault(); setThirsty(true); } },
    onDragOver: (e: DragEvent) => {
      if (!latest.current.drink?.accepts?.(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      if (!thirsty) setThirsty(true);
    },
    onDragLeave: () => setThirsty(false),
    onDrop: (e: DragEvent) => {
      setThirsty(false);
      const d = latest.current.drink?.dropped?.(e);
      if (!d) return;
      e.preventDefault();
      drinkIn(d);
    },
  } : {};
  const keepWords = drink?.selection?.() ?? null;
  const pillTitle = `${pill} (${formatShortcut(POUR_SHORTCUT)})`;

  return (
    <>
      <div ref={dock} class="pour-dock" data-open={open ? "" : undefined} data-thirsty={thirsty ? "" : undefined}>
        <button ref={pillRef} type="button" class="pour-pill" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? sheetId : undefined}
          aria-label={pillName(pill, peers.length)} aria-keyshortcuts={POUR_SHORTCUT} title={pillTitle} onClick={toggle} onKeyDown={onPillKey} {...drop}>
          <span ref={lean} class="pour-pill-in">
            <Icon name="plus" size={14} />
            <span class="pour-pill-word" aria-hidden="true">{thirsty ? "Drop to keep" : pill}</span>
            {people.dots.length > 0 && (
              <span class="pour-dots" aria-hidden="true">
                {people.dots.map((p) => <span key={p.session ?? p.id} class="pour-dot" data-peer-hue={peerHue(p.hue)} />)}
                {people.more > 0 && <span class="pour-dots-more num">+{people.more}</span>}
              </span>
            )}
          </span>
        </button>
        {open && (
          <PourSheet id={sheetId} label={label} tiles={tiles} more={more} setMore={setMore} recent={recent} items={items}
            keepWords={keepWords} onTile={chooseTile} onPocket={choosePocket} onKeep={keepSelection}
            onEmpty={pocket?.empty ? () => { setOpen(false); pocket.empty?.(); tell("The pocket is empty."); } : undefined}
            onClose={(focusPill) => { setOpen(false); if (focusPill) pillRef.current?.focus({ preventScroll: true }); }} />
        )}
      </div>
      <div ref={layer} class="pour-layer" aria-hidden="true" data-busy={flights.length ? "" : undefined}>
        <div class="pour-dim" />
        {flights.map((f) => <FlightView key={f.key} f={f} layer={layer} onDone={landed} />)}
      </div>
      <span class="sr-only" role="status" aria-live="polite">{said}</span>
    </>
  );
}

// ---------------------------------------------------------------- the sheet

interface SheetProps<T> {
  id: string;
  label: string;
  tiles: readonly PourTile[];
  more: boolean;
  setMore(on: boolean): void;
  recent: readonly string[];
  items: readonly PocketItem<T>[];
  keepWords: string | null;
  onTile(t: PourTile): void;
  onPocket(it: PocketItem<T>): void;
  onKeep(): void;
  onEmpty?: () => void;
  onClose(focusPill: boolean): void;
}

function PourSheet<T>({ id, label, tiles, more, setMore, recent, items, keepWords, onTile, onPocket, onKeep, onEmpty, onClose }: SheetProps<T>): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  useFocusScope(ref, { onEscape: () => onClose(true), first: '[role="menuitem"]', restore: false });
  const split = splitTiles(tiles);
  const shownTiles = more ? [...split.shown, ...split.more] : split.shown;
  const recentTiles = recent.map((r) => tiles.find((t) => t.id === r)).filter((t): t is PourTile => !!t);
  // The rows, in order, as counts: the grid of tiles, then More, Recent, the pocket and Keep, each a row of its own.
  const pocketRow = items.length + (onEmpty && items.length ? 1 : 0);
  const others = [split.more.length ? 1 : 0, recentTiles.length, pocketRow, keepWords ? 1 : 0];
  const rows = sheetRows(shownTiles.length, others);
  const tileRows = rows.length - others.filter((n) => n > 0).length;
  const named = (row: number, col: number) => ({ "data-row": row, "data-col": col, tabIndex: row === 0 && col === 0 ? 0 : -1 });
  let row = tileRows;
  const moreRow = split.more.length ? row++ : -1;
  const recentRow = recentTiles.length ? row++ : -1;
  const pocketAt = pocketRow ? row++ : -1;
  const keepRow = keepWords ? row++ : -1;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Tab") { onClose(false); return; }
    const from = (e.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-row]");
    if (!from) return;
    const at = { row: Number(from.dataset.row), col: Number(from.dataset.col) };
    const next = gridMove(rows, at, e.key);
    if (!next) return;
    e.preventDefault();
    ref.current?.querySelector<HTMLElement>(`[data-row="${next.row}"][data-col="${next.col}"]`)?.focus();
  };

  return (
    <div ref={ref} id={id} class="pour-sheet" role="menu" aria-label={label} onKeyDown={onKeyDown}>
      <div class="pour-tiles">
        {shownTiles.map((t, i) => (
          <button key={t.id} type="button" role="menuitem" class="pour-tile" style={{ "--i": i } as JSX.CSSProperties} title={t.hint} onClick={() => onTile(t)}
            {...named(Math.floor(i / POUR.columns), i % POUR.columns)}>
            <span class="pour-tile-icon" aria-hidden="true">{iconOf(t.icon, 22)}</span>
            <span class="pour-tile-word">{t.label}</span>
          </button>
        ))}
      </div>
      {moreRow >= 0 && (
        <button type="button" role="menuitem" class="pour-more" aria-expanded={more} onClick={() => setMore(!more)} {...named(moreRow, 0)}>
          {more ? "Fewer" : `More (${split.more.length})`}
        </button>
      )}
      {recentRow >= 0 && (
        <fieldset class="pour-set pour-row" aria-label="Recent">
          <span class="pour-row-head" aria-hidden="true">Recent</span>
          {recentTiles.map((t, i) => (
            <button key={t.id} type="button" role="menuitem" class="pour-chip" onClick={() => onTile(t)} {...named(recentRow, i)}>
              <span aria-hidden="true">{iconOf(t.icon, 14)}</span>{t.label}
            </button>
          ))}
        </fieldset>
      )}
      {pocketAt >= 0 && (
        <fieldset class="pour-set pour-row pour-pocket" aria-label="Pocket">
          <span class="pour-row-head" aria-hidden="true">Pocket</span>
          {items.map((it, i) => (
            <button key={it.id} type="button" role="menuitem" class="pour-chip" aria-label={`Pour back ${it.label}`} title={`Pour back ${it.label}`} onClick={() => onPocket(it)} {...named(pocketAt, i)}>
              {it.icon && <span aria-hidden="true"><Icon name={it.icon} size={14} /></span>}<span class="pour-chip-word">{it.label}</span>
            </button>
          ))}
          {onEmpty && <button type="button" role="menuitem" class="pour-chip pour-chip-quiet" onClick={onEmpty} {...named(pocketAt, items.length)}>Empty the pocket</button>}
        </fieldset>
      )}
      {keepRow >= 0 && keepWords && (
        <button type="button" role="menuitem" class="pour-keep" onClick={onKeep} {...named(keepRow, 0)}>
          <Icon name="download" size={14} />{keepWords}
        </button>
      )}
    </div>
  );
}
