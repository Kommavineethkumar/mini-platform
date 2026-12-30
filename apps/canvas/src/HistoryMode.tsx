// Board history, the view: the board as it was at one recorded moment (to people, a version), drawn on its own canvas over the
// live one, with a scrubber and playback. Beside it a panel lists every version by day (VersionList.tsx), or what is different
// about the one on show (ChangeList.tsx), against the version before it or against the board now. What is different is marked
// on the board too (changeDraw.ts). Read-only by construction: it holds no room and no way to write. What it can ask for,
// restoring a version or only picked items of it, copying items and naming a version, are callbacks the host carries out
// (useBoardHistory.tsx).
//
// Keys, while it is open: Left and Right step, Up and Down move in the list, Space plays and pauses, Home and End jump,
// Escape leaves. The board's own keys do not reach it underneath.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, IconButton, Segmented, motionLevel, platformKind, useExit } from "@mini/kit";
import { ChangeList, type Against } from "./ChangeList";
import { drawChanges } from "./changeDraw";
import { boundsOfAll, fitViewport } from "./fit";
import { type MomentId, type MomentInfo, type Timeline, unreadWords } from "./history";
import { letterKey } from "./letterKey";
import type { Doc, Rect, ShapeId } from "./model";
import { readPalette } from "./palette";
import { draw } from "./render";
import { Layout, hitTest } from "./spatial";
import { showMomentChange } from "./momentChange";
import type { Viewport } from "./tools";
import { CHANGE_KINDS, KIND_WORDS, SINCE_ORDER, countChanges, countOf, countWords, noChanges, versionChanges, type ChangeCounts, type ChangeKind } from "./versionDiff";
import { VersionList, VersionListLoading, type Names } from "./VersionList";
import { useThemeTurn } from "./VersionThumb";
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
  /** Make the board this version again, or with `ids` only those items of it. Resolves once it has been done or refused. */
  onRestore: (id: MomentId, ids?: readonly ShapeId[]) => Promise<void> | void;
  /** Add these shapes of this moment to the board. */
  onCopy: (id: MomentId, ids: readonly ShapeId[]) => void;
  /** The names of versions, and whether they can be given. Without them nothing about names is offered. */
  names?: Names;
  /** Open on the field that names the board as it is now. */
  naming?: boolean;
  /** Name a version, or the board as it is now (null). Resolves to the version that carries the name, null when it was not done. */
  onName?: (id: MomentId | null, name: string) => Promise<MomentId | null>;
  /** Take the name off (or put it back on) the version this entry keeps. */
  onNamed?: (entry: MomentId, on: boolean) => Promise<boolean>;
  copyEpoch?: number;
  copyStatus?: "pending" | "unconfirmed" | null;
  /** Under the moments: what more is known of the one on show (WayBar.tsx). */
  foot?: (moment: MomentInfo) => ComponentChildren;
  onExit: () => void;
}

const when = (at: number): string => new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const people = (by: readonly string[]): string => (by.length === 0 ? "" : by.length <= 2 ? by.join(" and ") : `${by[0]} and ${by.length - 1} others`);
/** What a version is called, to the eye and to a screen reader. */
export const momentLabel = (m: MomentInfo): string => [m.name ? `“${m.name}”` : "", when(m.at), people(m.by), m.note === "before-restore" ? "before a restore" : ""].filter(Boolean).join(" · ");

const NO_NAMES: Names = { state: "ready", can: false };
const NOTHING: ReadonlySet<ChangeKind> = new Set();

export function HistoryMode({ timeline, state, problem, offline, restoreBlocked, restoreStatus, restoreEpoch = 0, onRetry, live, readOnly, paused, viewport, zoom, playMs = PLAY_MS, onRestore, onCopy, names = NO_NAMES, naming = false, onName, onNamed, copyEpoch = 0, copyStatus, foot, onExit }: HistoryModeProps) {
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
  const theme = useThemeTurn();
  const [panel, setPanel] = useState(true);
  const [tab, setTab] = useState<"versions" | "changes">("versions");
  const [against, setAgainst] = useState<Against>("step");
  const [hiddenKinds, setHiddenKinds] = useState<ReadonlySet<ChangeKind>>(NOTHING);
  const [lit, setLit] = useState<ShapeId | null>(null);
  const [unnamed, setUnnamed] = useState<{ entry: MomentId; name: string; alone: boolean } | null>(null);
  useEffect(() => { if (!unnamed) return; const t = setTimeout(() => setUnnamed(null), 10_000); return () => clearTimeout(t); }, [unnamed]);
  // What each version changed, for its row. Oldest first, so each is folded from the one before.
  const counts = useMemo(() => {
    const out = new Map<MomentId, ChangeCounts>();
    let prev: Doc = NONE;
    moments.forEach((m, i) => { const at = timeline.docAt(m.id) ?? prev; if (i) out.set(m.id, countChanges(prev, at)); prev = at; });
    return out;
  }, [timeline, moments]);
  const newest = moments[moments.length - 1];
  const ahead = useMemo(() => (newest ? countChanges(timeline.docAt(newest.id) ?? NONE, live) : noChanges()), [timeline, newest?.id, live]);
  const steps = useMemo(() => (index > 0 ? versionChanges(before, doc) : []), [before, doc, index > 0]);
  const toNow = useMemo(() => (moment ? versionChanges(doc, live) : []), [doc, live, !!moment]);
  // The list of versions says what each one changed, so beside it the board is marked with that.
  const since = tab === "changes" && against === "since";
  // The first version has nothing before it: marking the whole board as added would say nothing.
  const changes = since ? toNow : steps;
  const otherDoc = since ? live : before;
  const other = useMemo(() => (changes.length ? new Layout(otherDoc) : null), [otherDoc, changes.length > 0]);
  const isLive = toNow.length === 0;
  const chosen = picked?.moment === moment?.id && picked?.epoch === copyEpoch ? picked.shapes.filter((id) => doc.has(id) || live.has(id)) : [];
  const copied = chosen.filter((id) => doc.has(id));
  const different = useMemo(() => new Set(toNow.map((c) => c.id)), [toNow]);
  /** The picked items that are not on the board now as they were here: what putting back would change. */
  const toPut = chosen.filter((id) => different.has(id));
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
      if (mod && !e.altKey && !e.shiftKey && letterKey(e) === "j") return;
      if (!mod && !e.altKey && e.key === "/" && t?.tagName !== "INPUT" && t?.tagName !== "TEXTAREA") return;
      // The arrows belong to the list of versions and to the switches over it while the keys are there. They end at the
      // section (below), so none of them reaches the board either.
      if (!mod && !e.altKey && /^(Arrow|Home$|End$)/.test(e.key) && t?.closest?.('.hv-scroll, [role="tablist"], [role="radiogroup"]')) return;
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

  // Painted with the board's own renderer, so a version looks as the board did. What is different about it is marked over that
  // (changeDraw.ts); what is picked is outlined the way one's own selection is.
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
    const pal = readPalette(el);
    draw(g, {
      layout, moved: new Map(), selection: since ? [] : copied, peers: [], marquee: null, draft: null, editing: null, handles: false, crisp: true, depth: true,
    }, vp, { w, h, dpr }, pal);
    if (other) drawChanges(g, { stage: layout, other, stageIsNewer: !since, changes, hidden: hiddenKinds, lit, picked: new Set(since ? chosen : []) }, vp, { w, h, dpr }, pal);
  }, [layout, other, changes, vp, size, hiddenKinds, lit, theme, chosen.join(" ")]);

  const glide = useRef(0);
  useEffect(() => () => cancelAnimationFrame(glide.current), []);
  /** The whole version is in view, and stays so when the pane is resized, until somebody moves about in it. */
  const whole = useRef(false);
  const clampZoom = (z: number) => Math.min(zoom.max, Math.max(zoom.min, z));
  const local = (e: MouseEvent) => { const r = stage.current?.getBoundingClientRect(); return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) }; };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    cancelAnimationFrame(glide.current); whole.current = false;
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
    cancelAnimationFrame(glide.current); whole.current = false;
    setVp({ ...d.vp, x: d.vp.x - dx / d.vp.zoom, y: d.vp.y - dy / d.vp.zoom });
  };
  // A press that did not drag picks the shape under it (with Shift, adds or takes it away): what "Copy to board" copies.
  const onUp = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    const p = local(e), x = vp.x + p.x / vp.zoom, y = vp.y + p.y / vp.zoom;
    // A faint copy of something added since can be picked as well: putting back takes it off the board.
    const ghost = since && other && !hiddenKinds.has("added") ? hitTest(other, x, y, 4 / vp.zoom) : null;
    const hit = hitTest(layout, x, y, 4 / vp.zoom) ?? (ghost && !doc.has(ghost) ? ghost : null);
    // Against the board now a press ticks what is different, as its box in the list does, and a press beside it loses no ticks.
    if (since && !readOnly && !e.shiftKey) { if (hit && different.has(hit)) pick([hit], !chosen.includes(hit)); return; }
    if (!hit || !moment) { if (!e.shiftKey) setPicked(null); return; }
    const shapes = e.shiftKey ? (chosen.includes(hit) ? chosen.filter((id) => id !== hit) : [...chosen, hit]) : [hit];
    // Picking for a copy is a review of an exact moment, not of the latest shape with the same ID.
    if (shapes.length) setAt(moment.id);
    setPicked(shapes.length ? { moment: moment.id, epoch: copyEpoch, shapes } : null);
  };
  /** Ticked in the list. */
  const pick = (ids: readonly ShapeId[], on: boolean) => {
    if (!moment) return;
    const set = new Set(ids), shapes = on ? [...chosen, ...ids.filter((id) => !chosen.includes(id))] : chosen.filter((id) => !set.has(id));
    if (shapes.length) setAt(moment.id);
    setPicked(shapes.length ? { moment: moment.id, epoch: copyEpoch, shapes } : null);
  };
  const goTo = (to: Viewport, all = false) => {
    cancelAnimationFrame(glide.current);
    whole.current = all;
    if (motionLevel() !== "full" || document.visibilityState === "hidden") { setVp(to); return; }
    const from = vp, began = performance.now();
    const frame = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - began) / 260)), e = 1 - (1 - k) ** 3;
      setVp({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, zoom: from.zoom + (to.zoom - from.zoom) * e });
      if (k < 1) glide.current = requestAnimationFrame(frame);
    };
    glide.current = requestAnimationFrame(frame);
  };
  /** Bring a changed item into sight: where it is on this version, or where it is on the other one, and where it came from. */
  const showItem = (id: ShapeId) => {
    setLit(id);
    const el = stage.current, a = layout.bounds(id), b = other?.bounds(id), boxes = [a, b].filter((x): x is Rect => !!x);
    if (!el || !boxes.length || !el.clientWidth || !el.clientHeight) return;
    const x = Math.min(...boxes.map((r) => r.x)), y = Math.min(...boxes.map((r) => r.y));
    const box = { x, y, w: Math.max(...boxes.map((r) => r.x + r.w)) - x, h: Math.max(...boxes.map((r) => r.y + r.h)) - y };
    const w = el.clientWidth / vp.zoom, h = el.clientHeight / vp.zoom, edge = 32 / vp.zoom;
    if (box.x >= vp.x + edge && box.y >= vp.y + edge && box.x + box.w <= vp.x + w - edge && box.y + box.h <= vp.y + h - edge) return;
    goTo(fitViewport(box, { width: el.clientWidth, height: el.clientHeight, pad: 72, zoomMin: zoom.min, zoomMax: Math.max(zoom.min, Math.min(vp.zoom, 1)) }));
  };
  const showWhole = (glides = true) => {
    const el = stage.current, b = boundsOfAll(layout, doc.keys());
    if (!el || !b || !el.clientWidth || !el.clientHeight) return;
    // Above the figures at the foot of the board, which are there whenever something is marked.
    const to = fitViewport(b, { width: el.clientWidth, height: Math.max(120, el.clientHeight - 44), pad: 40, zoomMin: zoom.min, zoomMax: Math.min(zoom.max, 1) });
    if (glides) goTo(to, true); else { cancelAnimationFrame(glide.current); setVp(to); }
  };
  // It opens on the board as the person left it. When the version reaches past what that shows, it then draws back to the whole
  // of it: what changed is seldom only where somebody was standing.
  // From one version to the next the view stands still, so what moves is only what changed.
  const settled = useRef(false), sized = useRef(size);
  useEffect(() => {
    const resized = sized.current !== size;
    sized.current = size;
    if (settled.current && whole.current && resized) { showWhole(false); return; }
    const el = stage.current, b = moment && !settled.current ? boundsOfAll(layout, doc.keys()) : null;
    if (!el || !b || !el.clientWidth) return;
    settled.current = true;
    if (b.x < vp.x || b.y < vp.y || b.x + b.w > vp.x + el.clientWidth / vp.zoom || b.y + b.h > vp.y + el.clientHeight / vp.zoom) showWhole();
  }, [moment?.id, size]);
  const restore = async () => {
    if (!reviewedMoment || !confirming || pendingRestore.current !== confirming) return;
    pendingRestore.current = null;
    setBusy(true);
    try { await onRestore(reviewedMoment.id); } finally { setBusy(false); setConfirming(null); }
  };

  const putBack = async () => {
    if (!moment || !toPut.length || readOnly || restoreBlocked || busy || copyStatus || restoreStatus) return;
    setPlaying(false); setBusy(true);
    try { await onRestore(moment.id, toPut); } finally { setBusy(false); }
  };
  const name = async (id: MomentId | null, text: string): Promise<boolean> => {
    const to = await onName?.(id, text);
    if (!to) return false;
    setAt(to);
    // The field that had the keys is gone: they go to the version just named.
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('.hv-pick[aria-current="true"]')?.focus({ preventScroll: true }));
    return true;
  };
  const unname = async (m: MomentInfo) => {
    if (!m.saved || !onNamed || !(await onNamed(m.saved, false))) return;
    setUnnamed({ entry: m.saved, name: m.name ?? "", alone: m.id === m.saved });
    if (m.id === m.saved && at === m.id) setAt(null);
  };
  const openChanges = (a: Against) => { setAgainst(a); setTab("changes"); setPanel(true); };

  const position = moment ? `Version ${index + 1} of ${moments.length}` : "";
  const label = moment ? momentLabel(moment) : "";
  const changed = moment ? (index === 0 ? `${doc.size} ${doc.size === 1 ? "shape" : "shapes"}` : countWords(countOf(steps))) : "";
  const legend = countOf(changes);
  const newer = unreadWords(timeline);
  const cannot = readOnly ? "You can view this board but not change it." : undefined;
  return (
    // The key handler only keeps the arrows of the controls inside from the board underneath.
    <section class="canvas-history" ref={root} tabIndex={-1} aria-label="Board history" onKeyDown={(e) => { if (/^(Arrow|Home$|End$)/.test(e.key)) e.stopPropagation(); }}>
      <div class="canvas-history-head">
        <strong>Board history</strong>
        <span class="canvas-history-what" role="status" aria-live={playing ? "off" : "polite"}>
          {unavailable && state === "ready" ? (offline ? "The selected version is not saved on this device." : "The selected version is no longer in this history.")
            : moment ? `${position} · ${label} · ${changed}` : ""}
        </span>
        <span class="grow" />
        {state === "problem" && onRetry && <Button size="sm" onClick={event => {
          const pane = root.current;
          if (pane && pane.ownerDocument.activeElement === event.currentTarget) pane.focus({ preventScroll: true });
          onRetry();
        }}>Retry opening history</Button>}
        {unavailable && moments.length > 0 && <Button size="sm" kind="ghost" onClick={() => { setPlaying(false); go(moments.length - 1); }}>
          {offline ? "Show latest version on this device" : "Show latest version"}
        </Button>}
        {moment && copied.length > 0 && (
          <Button size="sm" kind="ghost" icon="copy" disabled={readOnly || busy || !!copyStatus || !!restoreStatus} title={cannot ?? "Add a copy of what you picked, beside what is on the board"} onClick={() => onCopy(moment.id, copied)}>
            {`Copy ${copied.length} to board`}
          </Button>
        )}
        {moment && (
          <Button size="sm" kind={toPut.length ? "ghost" : "primary"} disabled={readOnly || restoreBlocked || isLive || busy || !!copyStatus || !!restoreStatus} title={cannot ?? (restoreBlocked ? "Reconnect to restore the shared board." : isLive ? "The board is already as it was in this version." : undefined)} onClick={() => {
            if (readOnly || restoreBlocked || isLive || busy || copyStatus || restoreStatus || pendingRestore.current) return;
            setPlaying(false);
            const review = { id: moment.id, epoch: restoreEpoch };
            pendingRestore.current = review;
            setConfirming(review);
          }}>
            Restore this version
          </Button>
        )}
        {moment && toPut.length > 0 && (
          <Button size="sm" kind="primary" icon="undo" disabled={readOnly || restoreBlocked || busy || !!copyStatus || !!restoreStatus} title={cannot ?? (restoreBlocked ? "Reconnect to restore the shared board." : "Only what you picked goes back to how it was here")} onClick={() => { void putBack(); }}>
            {toPut.length === 1 ? "Put back 1 item" : `Put back ${toPut.length} items`}
          </Button>
        )}
        {moment && <IconButton icon="list" label={panel ? "Hide the list of versions" : "Show the list of versions"} pressed={panel} onClick={() => setPanel(!panel)} />}
        <IconButton icon="x" label="Close history" shortcut="Esc" onClick={exit} />
      </div>
      {copyStatus && <p class="canvas-history-note" role="status">{copyStatus === "pending" ? "Waiting for the board to confirm the copy…"
        : "Mini could not confirm the copy. Changes may still sync. Close history and check the board before trying again."}</p>}
      {restoreStatus && <p class="canvas-history-note" role="status">{restoreStatus === "pending" ? "Waiting for the board to confirm the restore…"
        : "Mini could not confirm the whole restore. Changes may still sync. Reopen this Canvas before making another change from History."}</p>}
      {restoreBlocked && !readOnly && <p class="canvas-history-note" role="status">Reconnect to restore the shared board.</p>}
      {offline && moment && <p class="canvas-history-note" role="status">Versions saved on this device may be out of date. Reconnect to check this board’s history.</p>}
      {newer && <p class="canvas-history-newer" role="note">{newer}</p>}
      <div class="canvas-history-main">
      <div class="canvas-history-stage" ref={stage}>
        <canvas ref={canvas} aria-label={moment ? `The board at ${label}: ${doc.size} ${doc.size === 1 ? "shape" : "shapes"}${chosen.length ? `, ${chosen.length} picked` : ""}` : "No version to show"}
          onWheel={onWheel} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => { drag.current = null; }} />
        {!moment && (!unavailable || state !== "ready") && (
          <div class="canvas-history-empty" role="status">
            {state === "loading" ? <p>Opening this board's history…</p>
              : state === "problem" ? <Empty icon="history" title="The history did not open" sub={problem ?? "This board's history could not be opened."} />
              : offline ? <p>Reconnect to check this board’s history.</p>
              : timeline.stored.entries > 0 ? <p>No versions are available to view here.</p>
              : <Empty icon="history" title="No history yet" sub="Mini records the board every so often while people change it." />}
          </div>
        )}
        {moment && changes.length > 0 && (
          // biome-ignore lint/a11y/useSemanticElements: a row of switches over the board; a fieldset brings a frame and a legend of its own
          <div class="hv-legend" role="group" aria-label={since ? "What is different on the board now" : "What this version changed"}>
            {(since ? SINCE_ORDER : CHANGE_KINDS).filter((k) => legend[k]).map((k) => (
              <button key={k} type="button" data-kind={k} aria-pressed={!hiddenKinds.has(k)} title={hiddenKinds.has(k) ? "Show on the board" : "Hide on the board"}
                onClick={() => setHiddenKinds((h) => { const n = new Set(h); if (!n.delete(k)) n.add(k); return n; })}>
                <span class="hv-swatch" aria-hidden="true" /><span class="num">{legend[k]}</span> <span class="hv-word">{KIND_WORDS[k][since ? "since" : "step"].toLowerCase()}</span>
              </button>
            ))}
          </div>
        )}
        {moment && <div class="hv-corner"><IconButton icon="fit" label="Zoom to fit" onClick={() => showWhole()} /></div>}
        {unnamed && (
          <div class="mini-toast hv-toast" role="status">
            <span class="tt">{unnamed.alone ? `“${unnamed.name}” was removed` : `The name “${unnamed.name}” was taken off`}</span>
            <span class="ta"><Button size="sm" onClick={() => { const u = unnamed; setUnnamed(null); void onNamed?.(u.entry, true); }}>Undo</Button></span>
          </div>
        )}
      </div>
      {panel && (moment || state === "loading" || (state === "ready" && names.can && live.size > 0)) && (
        <aside class="hv-panel" aria-label="Versions and changes">
          {state === "loading" && !moment ? <VersionListLoading /> : (
            <>
              {moment && (
                <div class="hv-tabs">
                  <Segmented label="What to list" value={tab} onChange={(t) => { setTab(t); setLit(null); }} items={[
                    { value: "versions", label: "Versions" },
                    { value: "changes", label: <>Changes{changes.length > 0 && <span class="hv-count num">{changes.length}</span>}</> },
                  ]} />
                </div>
              )}
              {tab === "versions" || !moment ? (
                <VersionList versions={moments} current={moment?.id} counts={counts} docAt={(id) => timeline.docAt(id)} live={live} ahead={newest ? ahead : noChanges()} names={{ ...names, can: names.can && !readOnly }} naming={naming} theme={theme}
                  onPick={(id) => { setPlaying(false); setAt(id); }} onName={name} onUnname={(m) => { void unname(m); }} />
              ) : (
                <ChangeList against={against} onAgainst={openChanges} changes={changes} first={index === 0} picked={new Set(chosen)} canPick={!readOnly} onPick={pick} lit={lit} onLit={setLit} onShow={showItem} />
              )}
            </>
          )}
        </aside>
      )}
      </div>
      {moment && (
        <div class="canvas-history-bar">
          <IconButton icon="left" label="Earlier version" shortcut="Left" disabled={index <= 0} onClick={() => { setPlaying(false); step(-1); }} />
          <IconButton icon={playing ? "pause" : "play"} label={playing ? "Pause" : "Play"} shortcut="Space" disabled={moments.length < 2} onClick={toggle} />
          <IconButton icon="right" label="Later version" shortcut="Right" disabled={index >= moments.length - 1} onClick={() => { setPlaying(false); step(1); }} />
          <span class="hv-track">
          <input ref={scrubber} class="mini-range canvas-history-scrub" style={{ "--p": `${moments.length > 1 ? (index / (moments.length - 1)) * 100 : 0}%` }} type="range" min={0} max={Math.max(0, moments.length - 1)} step={1} value={index} disabled={moments.length < 2}
            aria-label="Version" aria-valuetext={`${position}, ${label}`}
            onInput={(e) => { setPlaying(false); go(Number((e.target as HTMLInputElement).value)); }} />
          {moments.length > 1 && moments.map((m, i) => m.name && <span key={m.id} class="hv-tick" aria-hidden="true" data-on={i <= index ? "" : undefined} style={{ "--at": i / (moments.length - 1) }} />)}
          </span>
          <span class="canvas-history-count num">{index + 1} / {moments.length}</span>
        </div>
      )}
      {moment && foot?.(moment)}
      {paused && <p class="canvas-history-paused" role="status">This board's history is full, so new versions are not being recorded.</p>}
      {reviewedMoment && (
        <Dialog alert width={420} title="Restore this version?" sub={momentLabel(reviewedMoment)} onClose={() => { if (!busy) retireRestore(); }}
          footer={<>
            <Button disabled={busy} onClick={retireRestore}>Cancel</Button>
            <Button kind="primary" disabled={busy} onClick={() => { void restore(); }}>Restore</Button>
          </>}>
          <p class="canvas-history-note">
            The board goes back to how it was then, for everyone on it: {countWords(countOf(versionChanges(live, doc)))}. The board as it is now is kept in the history first, and Undo takes the restore back.
          </p>
        </Dialog>
      )}
    </section>
  );
}
