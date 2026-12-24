// Board history, the view: the board as it was at one recorded moment, drawn on its own canvas over the live one, with
// a scrubber and playback. Read-only by construction: it holds no room and no way to write. The two things it can ask
// for, restoring a moment and copying picked shapes to the board, are callbacks the host carries out (useBoardHistory.tsx).
//
// Keys, while it is open: Left and Right step, Space plays and pauses, Home and End jump, Escape leaves. The board's own
// keys do not reach it underneath.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, IconButton, platformKind, useExit } from "@mini/kit";
import { boundsOfAll, fitViewport } from "./fit";
import { diffDocs, diffText, type MomentId, type MomentInfo, type Timeline, unreadWords } from "./history";
import type { Doc, ShapeId } from "./model";
import { readPalette } from "./palette";
import { draw } from "./render";
import { Layout, hitTest } from "./spatial";
import { showMomentChange } from "./momentChange";
import type { Viewport } from "./tools";
import { wheelZoom } from "./wheelZoom";

/** How long each moment is shown while playing. */
export const PLAY_MS = 900;
const NONE: Doc = new Map();
const DRAG_SLOP = 4;

export interface HistoryModeProps {
  timeline: Timeline;
  /** The history room is still opening, could not be opened, or is there. */
  state: "loading" | "ready" | "problem";
  problem?: string | null;
  offline?: boolean;
  restoreBlocked?: boolean;
  restoreStatus?: "pending" | "unconfirmed" | null;
  restoreEpoch?: number;
  onRetry?: () => void;
  /** The live board, to tell whether a moment differs from it. */
  live: Doc;
  /** View-only access: playing back is allowed, restoring and copying are not. */
  readOnly: boolean;
  /** The history has no room left even after thinning: new moments are not being recorded. */
  paused?: boolean;
  /** Where the view starts: the board's own viewport, so the first moment is seen from where the person stood. */
  viewport: Viewport;
  zoom: { min: number; max: number };
  playMs?: number;
  /** Make the board this moment again. Resolves once it has been done or refused. */
  onRestore: (id: MomentId) => Promise<void> | void;
  /** Add these shapes of this moment to the board. */
  onCopy: (id: MomentId, ids: readonly ShapeId[]) => void;
  copyEpoch?: number;
  copyStatus?: "pending" | "unconfirmed" | null;
  /** Under the moments: what more is known of the one on show (WayBar.tsx). */
  foot?: (moment: MomentInfo) => ComponentChildren;
  onExit: () => void;
}

const when = (at: number): string => new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const people = (by: readonly string[]): string => (by.length === 0 ? "" : by.length <= 2 ? by.join(" and ") : `${by[0]} and ${by.length - 1} others`);
/** What a moment is called, to the eye and to a screen reader. */
export const momentLabel = (m: MomentInfo): string => [when(m.at), people(m.by), m.note === "before-restore" ? "before a restore" : ""].filter(Boolean).join(" · ");

export function HistoryMode({ timeline, state, problem, offline, restoreBlocked, restoreStatus, restoreEpoch = 0, onRetry, live, readOnly, paused, viewport, zoom, playMs = PLAY_MS, onRestore, onCopy, copyEpoch = 0, copyStatus, foot, onExit }: HistoryModeProps) {
  const moments = timeline.moments;
  // Where the view stands is a moment, not a position: the timeline thins and grows underneath it.
  const [at, setAt] = useState<MomentId | null>(null);
  const [playing, setPlaying] = useState(false);
  const [picked, setPicked] = useState<{ moment: MomentId; epoch: number; shapes: readonly ShapeId[] } | null>(null);
  const [confirming, setConfirming] = useState<{ id: MomentId; epoch: number } | null>(null);
  const pendingRestore = useRef<typeof confirming>(null);
  const retireRestore = () => { pendingRestore.current = null; setConfirming(null); };
  const [busy, setBusy] = useState(false);
  const [vp, setVp] = useState<Viewport>(viewport);
  const [size, setSize] = useState("");
  const root = useRef<HTMLElement>(null);
  const scrubber = useRef<HTMLInputElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const exit = () => {
    const pane = root.current, previous = previousFocus.current;
    if (pane?.contains(pane.ownerDocument.activeElement) && previous?.isConnected) previous.focus({ preventScroll: true });
    onExit();
  };
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; vp: Viewport; moved: boolean } | null>(null);
  useExit(root);
  /** The moment the canvas shows, and what `momentChange.ts` keeps of when it last changed. */
  const drawn = useRef<{ id: MomentId | undefined; at: number }>({ id: undefined, at: Number.NEGATIVE_INFINITY });

  const indexOf = (id: MomentId | null) => {
    const found = id === null ? -1 : moments.findIndex((m) => m.id === id);
    return found >= 0 ? found : moments.length - 1;
  };
  const index = indexOf(at);
  // A default-following view can keep showing latest, but never substitute it for an explicit selection.
  const unavailable = at !== null && moments[index]?.id !== at;
  const moment = unavailable ? undefined : moments[index];
  // Retention can retire the focused scrubber. Keep focus in History without choosing another moment.
  const pane = root.current;
  const active = pane?.ownerDocument.activeElement;
  const retiredScrubber = unavailable && active === scrubber.current ? scrubber.current : null;
  useLayoutEffect(() => {
    if (!retiredScrubber || retiredScrubber.isConnected || !pane?.isConnected || root.current !== pane) return;
    const { activeElement, body } = pane.ownerDocument;
    if (!activeElement || activeElement === body || activeElement === retiredScrubber) pane.focus({ preventScroll: true });
  });

  const reviewedMoment = !readOnly && !restoreBlocked && !restoreStatus && confirming?.epoch === restoreEpoch ? moments.find((m) => m.id === confirming.id) : undefined;
  useLayoutEffect(() => { if (confirming && !reviewedMoment) retireRestore(); }, [confirming, reviewedMoment]);
  useLayoutEffect(() => () => { pendingRestore.current = null; }, []);
  const doc = useMemo(() => (moment ? timeline.docAt(moment.id) : null) ?? NONE, [timeline, moment?.id]);
  const before = useMemo(() => { const prev = moments[index - 1]; return (prev ? timeline.docAt(prev.id) : null) ?? NONE; }, [timeline, moments[index - 1]?.id]);
  const layout = useMemo(() => new Layout(doc), [doc]);
  const diff = useMemo(() => diffDocs(before, doc), [before, doc]);
  // The first moment has nothing before it: outlining the whole board as changed would say nothing.
  const marked = useMemo(() => (index > 0 ? [...diff.added, ...diff.changed] : []), [diff, index > 0]);
  const isLive = useMemo(() => { const d = diffDocs(doc, live); return !d.added.length && !d.changed.length && !d.removed.length; }, [doc, live]);
  const chosen = picked?.moment === moment?.id && picked?.epoch === copyEpoch ? picked.shapes.filter((id) => doc.has(id)) : [];
  useLayoutEffect(() => { if (picked && (picked.moment !== moment?.id || picked.epoch !== copyEpoch)) setPicked(null); }, [picked, moment?.id, copyEpoch]);

  const go = (to: number | ((from: number) => number)) => setAt(id => {
    const i = typeof to === "number" ? to : to(indexOf(id));
    return moments[Math.max(0, Math.min(moments.length - 1, i))]?.id ?? id;
  });
  // A relative step starts at the last chosen moment, even if it has not been drawn yet.
  const step = (by: number) => go(i => i + by);
  const now = useRef({ index, count: moments.length, playing, go, step, exit });
  now.current = { index, count: moments.length, playing, go, step, exit };
  const toggle = () => {
    const n = now.current;
    if (!n.playing && n.count > 1 && n.index >= n.count - 1) n.go(0);
    setPlaying(!n.playing && n.count > 1);
  };

  // Playing: one moment a beat, and it stops by itself at the newest.
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      const n = now.current;
      if (n.index >= n.count - 1) setPlaying(false); else n.go(n.index + 1);
    }, playMs);
    return () => clearInterval(timer);
  }, [playing, playMs]);
  useEffect(() => { if (playing && index >= moments.length - 1) setPlaying(false); }, [playing, index, moments.length]);

  useEffect(() => {
    const pane = root.current;
    const previous = pane?.ownerDocument.activeElement;
    if (pane && previous instanceof HTMLElement && previous !== pane.ownerDocument.body) previousFocus.current = previous;
    pane?.focus({ preventScroll: true });
  }, []);
  // Before the board's own keys, which listen on the window: none of them may act on the board underneath. The command
  // menu's two keys (Mod+J, and "/" away from a text field) are the exception and are left alone: the menu is meant to
  // work here, and while this view is open it offers no command that edits the board (App.tsx passes it `readOnly`).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null, n = now.current;
      if (e.isComposing || t?.closest?.('[role="dialog"], [role="alertdialog"], form')) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "j") return;
      if (!mod && !e.altKey && e.key === "/" && t?.tagName !== "INPUT" && t?.tagName !== "TEXTAREA") return;
      e.stopPropagation();
      const control = !!t?.closest?.("button, input, select, a[href]");
      if (e.key === "Escape") { e.preventDefault(); n.exit(); return; }
      if (e.metaKey || e.ctrlKey || e.altKey) { if (!control) e.preventDefault(); return; }
      if (e.key === " " && !control) { e.preventDefault(); if (!e.repeat) toggle(); return; }
      if (t?.tagName === "INPUT") return;
      if (e.key === "ArrowLeft") { e.preventDefault(); setPlaying(false); n.step(-1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); setPlaying(false); n.step(1); }
      else if (e.key === "Home") { e.preventDefault(); setPlaying(false); n.go(0); }
      else if (e.key === "End") { e.preventDefault(); setPlaying(false); n.go(n.count - 1); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => {
    const el = stage.current;
    const measure = () => setSize(`${el?.clientWidth ?? 0}x${el?.clientHeight ?? 0}`);
    measure();
    const ro = el && typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    if (el) ro?.observe(el);
    return () => ro?.disconnect();
  }, []);

  // Painted with the board's own renderer, so a moment looks as the board did. What changed since the moment before is
  // outlined the way a teammate's selection is; what is picked, the way one's own is.
  useLayoutEffect(() => {
    const c = canvas.current, el = stage.current;
    if (!c || !el) return;
    const w = el.clientWidth, h = el.clientHeight, dpr = window.devicePixelRatio || 1;
    const bw = Math.max(1, Math.round(w * dpr)), bh = Math.max(1, Math.round(h * dpr));
    if (c.width !== bw || c.height !== bh) { c.width = bw; c.height = bh; }
    const g = c.getContext("2d");
    if (!g) return;
    if (drawn.current.id !== moment?.id) {
      const now = performance.now();
      if (drawn.current.id && moment) showMomentChange(c, now - drawn.current.at);
      drawn.current = { id: moment?.id, at: now };
    }
    draw(g, {
      layout, moved: new Map(), selection: chosen, peers: marked.length ? [{ hue: 0, name: diff.changed.length ? "Changed" : "Added", selection: marked }] : [],
      marquee: null, draft: null, editing: null, handles: false, crisp: true, depth: true,
    }, vp, { w, h, dpr }, readPalette(el));
  }, [layout, vp, size, marked, chosen.join(" ")]);

  const clampZoom = (z: number) => Math.min(zoom.max, Math.max(zoom.min, z));
  const local = (e: MouseEvent) => { const r = stage.current?.getBoundingClientRect(); return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) }; };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (!(e.ctrlKey || e.metaKey)) { setVp({ ...vp, x: vp.x + e.deltaX / vp.zoom, y: vp.y + e.deltaY / vp.zoom }); return; }
    const p = local(e), z = clampZoom(vp.zoom * wheelZoom(e.deltaY, platformKind()));
    setVp({ zoom: z, x: vp.x + p.x / vp.zoom - p.x / z, y: vp.y + p.y / vp.zoom - p.y / z });
  };
  const onDown = (e: PointerEvent) => { if (e.button === 0) drag.current = { x: e.clientX, y: e.clientY, vp, moved: false }; };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
    d.moved = true;
    setVp({ ...d.vp, x: d.vp.x - dx / d.vp.zoom, y: d.vp.y - dy / d.vp.zoom });
  };
  // A press that did not drag picks the shape under it (with Shift, adds or takes it away): what "Copy to board" copies.
  const onUp = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    const p = local(e), hit = hitTest(layout, vp.x + p.x / vp.zoom, vp.y + p.y / vp.zoom, 4 / vp.zoom);
    if (!hit || !moment) { if (!e.shiftKey) setPicked(null); return; }
    const shapes = e.shiftKey ? (chosen.includes(hit) ? chosen.filter((id) => id !== hit) : [...chosen, hit]) : [hit];
    // Picking for a copy is a review of an exact moment, not of the latest shape with the same ID.
    if (shapes.length) setAt(moment.id);
    setPicked(shapes.length ? { moment: moment.id, epoch: copyEpoch, shapes } : null);
  };
  const fit = () => {
    const el = stage.current, b = boundsOfAll(layout, doc.keys());
    if (!el || !b || !el.clientWidth || !el.clientHeight) return;
    setVp(fitViewport(b, { width: el.clientWidth, height: el.clientHeight, pad: 40, zoomMin: zoom.min, zoomMax: Math.min(zoom.max, 1) }));
  };
  const restore = async () => {
    if (!reviewedMoment || !confirming || pendingRestore.current !== confirming) return;
    pendingRestore.current = null;
    setBusy(true);
    try { await onRestore(reviewedMoment.id); } finally { setBusy(false); setConfirming(null); }
  };

  const position = moment ? `Moment ${index + 1} of ${moments.length}` : "";
  const label = moment ? momentLabel(moment) : "";
  const changes = moment ? (index === 0 ? `${doc.size} ${doc.size === 1 ? "shape" : "shapes"}` : diffText(diff)) : "";
  const newer = unreadWords(timeline);
  const cannot = readOnly ? "You can view this board but not change it." : undefined;
  return (
    <section class="canvas-history" ref={root} tabIndex={-1} aria-label="Board history">
      <div class="canvas-history-head">
        <strong>Board history</strong>
        <span class="canvas-history-what" role="status" aria-live={playing ? "off" : "polite"}>
          {unavailable && state === "ready" ? (offline ? "The selected moment is not saved on this device." : "The selected moment is no longer in this history.")
            : moment ? `${position} · ${label} · ${changes}` : ""}
        </span>
        <span class="grow" />
        {state === "problem" && onRetry && <Button size="sm" onClick={event => {
          const pane = root.current;
          if (pane && pane.ownerDocument.activeElement === event.currentTarget) pane.focus({ preventScroll: true });
          onRetry();
        }}>Retry opening history</Button>}
        {unavailable && moments.length > 0 && <Button size="sm" kind="ghost" onClick={() => { setPlaying(false); go(moments.length - 1); }}>
          {offline ? "Show latest moment on this device" : "Show latest moment"}
        </Button>}
        {moment && <Button size="sm" kind="ghost" onClick={fit}>Fit</Button>}
        {moment && (
          <Button size="sm" kind="ghost" icon="copy" disabled={readOnly || busy || !!copyStatus || !!restoreStatus || chosen.length === 0} title={cannot ?? (chosen.length ? undefined : "Click shapes to pick what to copy.")} onClick={() => onCopy(moment.id, chosen)}>
            {chosen.length ? `Copy ${chosen.length} to board` : "Copy to board"}
          </Button>
        )}
        {moment && (
          <Button size="sm" kind="primary" disabled={readOnly || restoreBlocked || isLive || busy || !!copyStatus || !!restoreStatus} title={cannot ?? (restoreBlocked ? "Reconnect to restore the shared board." : isLive ? "The board is already as it was at this moment." : undefined)} onClick={() => {
            if (readOnly || restoreBlocked || isLive || busy || copyStatus || restoreStatus || pendingRestore.current) return;
            setPlaying(false);
            const review = { id: moment.id, epoch: restoreEpoch };
            pendingRestore.current = review;
            setConfirming(review);
          }}>
            Restore this moment
          </Button>
        )}
        <IconButton icon="x" label="Close history" shortcut="Esc" onClick={exit} />
      </div>
      {copyStatus && <p class="canvas-history-note" role="status">{copyStatus === "pending" ? "Waiting for the board to confirm the copy…"
        : "Mini could not confirm the copy. Changes may still sync. Close history and check the board before trying again."}</p>}
      {restoreStatus && <p class="canvas-history-note" role="status">{restoreStatus === "pending" ? "Waiting for the board to confirm the restore…"
        : "Mini could not confirm the whole restore. Changes may still sync. Reopen this Canvas before making another change from History."}</p>}
      {restoreBlocked && !readOnly && <p class="canvas-history-note" role="status">Reconnect to restore the shared board.</p>}
      {offline && moment && <p class="canvas-history-note" role="status">Moments saved on this device may be out of date. Reconnect to check this board’s history.</p>}
      {newer && <p class="canvas-history-newer" role="note">{newer}</p>}
      <div class="canvas-history-stage" ref={stage}>
        <canvas ref={canvas} aria-label={moment ? `The board at ${label}: ${doc.size} ${doc.size === 1 ? "shape" : "shapes"}${chosen.length ? `, ${chosen.length} picked` : ""}` : "No moment to show"}
          onWheel={onWheel} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => { drag.current = null; }} />
        {!moment && (!unavailable || state !== "ready") && (
          <p class="canvas-history-empty" role="status">
            {state === "loading" ? "Opening this board's history…"
              : state === "problem" ? problem ?? "This board's history could not be opened."
              : offline ? "Reconnect to check this board’s history."
              : timeline.stored.entries > 0 ? "No moments are available to view here."
              : "No history yet. Mini records the board every so often while people change it."}
          </p>
        )}
      </div>
      {moment && (
        <div class="canvas-history-bar">
          <IconButton icon="left" label="Earlier moment" shortcut="Left" disabled={index <= 0} onClick={() => { setPlaying(false); step(-1); }} />
          <IconButton icon={playing ? "pause" : "play"} label={playing ? "Pause" : "Play"} shortcut="Space" disabled={moments.length < 2} onClick={toggle} />
          <IconButton icon="right" label="Later moment" shortcut="Right" disabled={index >= moments.length - 1} onClick={() => { setPlaying(false); step(1); }} />
          <input ref={scrubber} class="mini-range canvas-history-scrub" style={{ "--p": `${moments.length > 1 ? (index / (moments.length - 1)) * 100 : 0}%` }} type="range" min={0} max={Math.max(0, moments.length - 1)} step={1} value={index} disabled={moments.length < 2}
            aria-label="Moment" aria-valuetext={`${position}, ${label}`}
            onInput={(e) => { setPlaying(false); go(Number((e.target as HTMLInputElement).value)); }} />
          <span class="canvas-history-count num">{index + 1} / {moments.length}</span>
        </div>
      )}
      {moment && foot?.(moment)}
      {paused && <p class="canvas-history-paused" role="status">This board's history is full, so new moments are not being recorded.</p>}
      {reviewedMoment && (
        <Dialog alert width={420} title="Restore this moment?" sub={momentLabel(reviewedMoment)} onClose={() => { if (!busy) retireRestore(); }}
          footer={<>
            <Button kind="ghost" disabled={busy} onClick={retireRestore}>Cancel</Button>
            <Button kind="primary" disabled={busy} onClick={() => { void restore(); }}>Restore</Button>
          </>}>
          <p class="canvas-history-note">
            The board goes back to how it was then, for everyone on it. The board as it is now is kept in the history first, and Undo takes the restore back.
          </p>
        </Dialog>
      )}
    </section>
  );
}
