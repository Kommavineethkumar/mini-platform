// Molt (labs.molt, docs/design/molt.md): the veil that runs over an app's panes while its new version takes their place,
// and the short note each finished molt leaves in its pane. state/molt.ts runs the sequence; this draws it. One canvas
// per molt covers the window and draws only inside the panes it is about (frame/moltGl.ts); with no WebGL, or with
// reduced motion, a plain veil in the desk colour fades (or clips to a circle) instead. While the veil closes the old
// document blurs a little, so the swap reads as one surface changing rather than a page going blank.
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { Icon, useExit } from "@mini/kit";
import { appUpdate, refreshAppUpdate } from "../state/appUpdate";
import { distTo, dismissNote, entryPoint, frameAt, moltNotes, molts, moltTimes, reach, WINDOW, type Molt, type MoltNote } from "../state/molt";
import { paneBox, paneFrame, shellMoltDeps, wireMolt } from "../state/moltShell";
import { occlude } from "../state/occlusion";
import { createVeil, type PaneDraw } from "./moltGl";
import "./molt.css";

const windowBox = () => ({ x: 0, y: 0, w: innerWidth, h: innerHeight });

/** What each pane of `m` shows at `now`. Exported for the overlay's test. */
export function drawsFor(m: Molt, now: number, reduced: boolean, boxOf: (itemId: string) => { x: number; y: number; w: number; h: number } | null): PaneDraw[] {
  const t = moltTimes(reduced);
  const out: PaneDraw[] = [];
  for (const p of m.panes) {
    const box = boxOf(p.itemId);
    if (!box) continue;
    const local = entryPoint(m.origin, box);
    const far = reach(local, box.w, box.h);
    const f = frameAt(m.phase, now - m.at, p.delay, far, t);
    if (m.phase === "still") {
      // Waiting for the new version: a small drop breathes where the press was, in the pane that was pressed.
      if (reduced || distTo(m.origin, box) > 0) continue;
      out.push({ itemId: p.itemId, ...box, ox: local.x, oy: local.y, r: 14 + 5 * Math.sin(now / 260), k: 0, fade: 1, open: false, ring: 1 });
      continue;
    }
    if (reduced) {
      const fade = m.phase === "closing" ? f.k : m.phase === "opening" ? 1 - f.k : 1;
      out.push({ itemId: p.itemId, ...box, ox: local.x, oy: local.y, r: far, k: f.k, fade, open: false, ring: 0 });
      continue;
    }
    const ring = m.phase === "shut" ? 0 : 1 - Math.max(0, (f.k - 0.85) / 0.15);
    out.push({ itemId: p.itemId, ...box, ox: local.x, oy: local.y, r: f.r, k: f.k, fade: f.fade, open: f.open, ring });
  }
  return out;
}

function MoltVeil({ m }: { m: Molt }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const flat = useRef<HTMLDivElement>(null);
  const live = useRef(m);
  live.current = m;
  useEffect(() => {
    const el = canvas.current, box = flat.current;
    if (!el || !box) return;
    const reduced = shellMoltDeps.reduced();
    const veil = reduced ? null : createVeil(el);
    if (!veil) el.hidden = true;
    // Mini's own update covers native pages too: they are swapped for pictures under the veil.
    const release = m.kind === "mini" ? occlude("molt") : undefined;
    const blurred = new Set<HTMLIFrameElement>();
    const cards = new Map<string, HTMLDivElement>();
    let w = 0, h = 0, raf = 0;
    const tick = () => {
      const cur = live.current;
      const now = shellMoltDeps.now();
      const boxOf = (id: string) => (id === WINDOW ? windowBox() : paneBox(id));
      const draws = drawsFor(cur, now, reduced, boxOf);
      if (veil) {
        if (innerWidth !== w || innerHeight !== h) { w = innerWidth; h = innerHeight; veil.size(w, h, Math.min(devicePixelRatio || 1, 1.5)); }
        veil.draw(draws, now);
      } else {
        const seen = new Set<string>();
        for (const d of draws) {
          seen.add(d.itemId);
          let card = cards.get(d.itemId);
          if (!card) { card = document.createElement("div"); card.className = "molt-flat"; box.appendChild(card); cards.set(d.itemId, card); }
          const s = card.style;
          s.left = `${d.x}px`; s.top = `${d.y}px`; s.width = `${d.w}px`; s.height = `${d.h}px`;
          s.opacity = String(d.fade);
          s.clipPath = !reduced && !d.open && cur.phase !== "shut" ? `circle(${Math.max(0, d.r)}px at ${d.ox}px ${d.oy}px)` : "";
        }
        for (const [id, card] of cards) if (!seen.has(id)) { card.remove(); cards.delete(id); }
      }
      // The old document softens while the veil closes over it; the new one opens sharp.
      if (!reduced && cur.phase === "closing") {
        for (const d of draws) {
          const f = d.itemId === WINDOW ? null : paneFrame(d.itemId);
          if (f) { f.style.filter = `blur(${(d.k * 5).toFixed(1)}px) saturate(${(1 + d.k * 0.5).toFixed(2)})`; blurred.add(f); }
        }
      } else if (blurred.size) {
        for (const f of blurred) f.style.filter = "";
        blurred.clear();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      veil?.dispose();
      for (const f of blurred) f.style.filter = "";
      for (const card of cards.values()) card.remove();
      release?.();
    };
  }, []);
  return (
    <div class={m.kind === "mini" ? "molt-layer molt-window" : "molt-layer"} aria-hidden="true">
      <canvas ref={canvas} class="molt-canvas" />
      <div ref={flat} />
    </div>
  );
}

function MoltNoteCard({ n }: { n: MoltNote }) {
  const ref = useRef<HTMLDivElement>(null);
  useExit(ref);
  // Follows its pane while it is shown (a pane can move or resize under it); at the bottom of the window for Mini's own.
  useLayoutEffect(() => {
    let raf = 0;
    const place = () => {
      const el = ref.current;
      const b = n.itemId === WINDOW ? windowBox() : paneBox(n.itemId);
      if (el) {
        el.hidden = !b;
        if (b) {
          // In the middle of its pane, and whole: a note wider than a pane at the window's edge moves in.
          const half = el.offsetWidth / 2 + 8;
          el.style.left = `${Math.max(half, Math.min(b.x + b.w / 2, innerWidth - half))}px`; el.style.top = `${b.y + b.h}px`;
        }
      }
      raf = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(raf);
  }, [n.itemId]);
  return (
    <div ref={ref} class="molt-note" role="status">
      <Icon name="update" size={14} />
      <div class="molt-note-text">
        <strong>{n.title}</strong>
        {n.line ? <span>{n.line}</span> : null}
      </div>
      <button type="button" class="ib molt-note-close" aria-label="Close" title="Close" onClick={() => dismissNote(n.id)}><Icon name="x" size={12} /></button>
    </div>
  );
}

/** Mounted once per window (FrameOverlays): follows presses, finishes a restart's molt, and draws the running ones. */
export function MoltMount() {
  useEffect(() => {
    wireMolt(async () => { await refreshAppUpdate(); return appUpdate.peek()?.current; });
  }, []);
  const list = molts.value;
  const notes = moltNotes.value;
  if (!list.length && !notes.length) return null;
  return (
    <>
      {list.map((m) => <MoltVeil key={m.id} m={m} />)}
      {notes.map((n) => <MoltNoteCard key={n.id} n={n} />)}
    </>
  );
}
