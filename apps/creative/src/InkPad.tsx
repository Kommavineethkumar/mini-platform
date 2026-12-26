// Draw together (Labs, ink.ts): the pad. It opens over a card (or for a new card in a lane), flying out of the place it was
// opened from and back again, and everyone in the session watches the strokes arrive as they are drawn.
//
// The pen: points are smoothed as they come in, a pen's own pressure sets the width (a mouse or a finger gets one from
// its speed), the ends taper, and once a pen has touched the pad a resting palm is ignored. Three tools: Pen, Marker (broad
// and see-through, under the pen lines) and Eraser (takes away whole strokes it passes over, anyone's). Undo takes back this
// person's steps on the pad. Keys: P, M, E for the tools, Ctrl or Cmd+Z to undo.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, motionLevel } from "@mini/kit";
import {
  follow, INK_H, INK_NAME, INK_W, INKS, MIN_STEP, newPadOn, quantise, simplify, speedPressure, STREAMLINE, strokeKey, STROKES_PER_CARD, touches,
  WIDTH_NAME, WIDTHS, type CardStroke, type InkColour, type InkWidth, type Pt, type Stroke,
} from "./ink";
import { InkStroke, LiveStrokePath, PenGlyph, type InkStore, type PadTarget } from "./InkLayer";

type Tool = "pen" | "marker" | "eraser";
const TOOL_NAME: Record<Tool, string> = { pen: "Pen", marker: "Marker", eraser: "Eraser" };
const TOOL_KEY: Record<string, Tool> = { p: "pen", m: "marker", e: "eraser" };

/** One step Undo can take back: a stroke this person drew, or strokes they erased. */
type Step = { add: Stroke } | { erased: Stroke[]; restore: (() => void) | null };

/** The pad's own memory of tool, ink and width, for the next time it opens in this window. */
const last: { tool: Tool; c: InkColour; w: InkWidth } = { tool: "pen", c: "graphite", w: 2 };

export function InkPad({ store, target, strokes }: { store: InkStore; target: PadTarget; strokes: readonly CardStroke[] }) {
  const card = target.card ?? null;
  const [tool, setTool] = useState<Tool>(last.tool);
  const [c, setC] = useState<InkColour>(last.c);
  const [w, setW] = useState<InkWidth>(last.w);
  const [caption, setCaption] = useState("");
  // A new card's strokes stay here until Add; on a card each stroke is kept as it finishes, and shown here until it arrives.
  const [mine, setMine] = useState<Stroke[]>([]);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [steps, setSteps] = useState<Step[]>([]);
  const [said, setSaid] = useState("");
  const [, redraw] = useState(0);
  const [busy, setBusy] = useState(false);
  const svg = useRef<SVGSVGElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const pad = useRef(strokeKey());
  const on = card ?? newPadOn(target.lane ?? "", pad.current);
  const drawing = useRef<{ id: number; pts: Pt[]; at: number; speedP: number; erasing: Set<string> } | null>(null);
  const counts = useRef({ s: 0, done: 0 });
  const penSeen = useRef(false);
  const raf = useRef(0);

  useEffect(() => { last.tool = tool; last.c = c; last.w = w; }, [tool, c, w]);
  // Show peers' live strokes on this card as they come.
  useEffect(() => (card ? store.listen(card, () => redraw((n) => n + 1)) : undefined), [store, card]);
  // Say a new card is being sketched as soon as the pad opens, so the lane shows its ghost before the first stroke.
  useEffect(() => {
    if (!card) store.share({ on, s: 0, from: 0, c, w, pts: [], done: 0 });
    return () => { if (raf.current) cancelAnimationFrame(raf.current); };
  }, []);

  // Fly out of the card or button it was opened from.
  useLayoutEffect(() => {
    const el = frame.current?.closest<HTMLElement>(".mini-dialog");
    const from = target.from;
    if (!el || !from || motionLevel() !== "full" || typeof el.animate !== "function") return;
    const to = el.getBoundingClientRect();
    if (!to.width || !to.height) return;
    const dx = from.left + from.width / 2 - (to.left + to.width / 2), dy = from.top + from.height / 2 - (to.top + to.height / 2);
    const s = Math.max(0.2, Math.min(1, from.width / to.width));
    el.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${s})`, opacity: 0.4 }, { transform: "none", opacity: 1 }], { duration: 320, easing: "cubic-bezier(.2,.9,.25,1.12)" });
  }, []);

  const kept = strokes.filter((s) => !hidden.has(s.stroke.k));
  const keptKeys = new Set(strokes.map((s) => s.stroke.k));
  // On a card, a stroke of mine that has arrived in the room is drawn from there; until then, from here.
  const pending = mine.filter((s) => !hidden.has(s.k) && !keptKeys.has(s.k));
  const others = card ? store.drawingOn(card).flatMap((d) => d.strokes) : [];
  const total = kept.length + pending.length;
  const full = total >= STROKES_PER_CARD;

  const point = (e: PointerEvent): [number, number] => {
    const r = svg.current?.getBoundingClientRect();
    if (!r?.width || !r.height) return [0, 0];
    return [((e.clientX - r.left) / r.width) * INK_W, ((e.clientY - r.top) / r.height) * INK_H];
  };

  const share = () => {
    const d = drawing.current;
    if (!d || tool === "eraser") return;
    store.share({ on, s: d.id, from: 0, c, w, ...(tool === "marker" ? { m: true as const } : {}), pts: quantise(d.pts), done: counts.current.done });
  };
  const paint = () => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => { raf.current = 0; redraw((n) => n + 1); share(); });
  };

  const eraseAt = (x: number, y: number) => {
    const d = drawing.current;
    if (!d) return;
    let hit = false;
    for (const s of [...kept.map((k) => k.stroke), ...pending]) if (!d.erasing.has(s.k) && touches(s, x, y)) { d.erasing.add(s.k); hit = true; }
    if (hit) setHidden((h) => new Set([...h, ...d.erasing]));
  };

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (e.pointerType === "pen") penSeen.current = true;
    // Once a pen has drawn, a hand resting on the screen is not a stroke.
    else if (e.pointerType === "touch" && penSeen.current) return;
    if (drawing.current) return;
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const [x, y] = point(e);
    const pressure = e.pointerType === "pen" && e.pressure > 0 ? e.pressure : 0.75;
    if (tool !== "eraser" && full) { setSaid("This card is full of drawing. Erase some to draw more."); return; }
    drawing.current = { id: counts.current.s, pts: [[x, y, pressure]], at: e.timeStamp, speedP: 0.75, erasing: new Set() };
    if (tool === "eraser") eraseAt(x, y);
    paint();
  };

  const onMove = (e: PointerEvent) => {
    const d = drawing.current;
    if (!d) return;
    const events = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
    for (const ev of events.length ? events : [e]) {
      const [x, y] = point(ev);
      if (tool === "eraser") { eraseAt(x, y); continue; }
      const lastPt = d.pts[d.pts.length - 1] as Pt;
      const dt = Math.max(1, ev.timeStamp - d.at);
      const dist = Math.hypot(x - lastPt[0], y - lastPt[1]);
      d.speedP = speedPressure(d.speedP, dist / dt);
      const p = ev.pointerType === "pen" && ev.pressure > 0 ? lastPt[2] + (ev.pressure - lastPt[2]) * 0.5 : d.speedP;
      const next = follow(lastPt, x, y, p, tool === "marker" ? STREAMLINE.marker : STREAMLINE.pen);
      if (Math.hypot(next[0] - lastPt[0], next[1] - lastPt[1]) < MIN_STEP) continue;
      d.pts.push(next);
      d.at = ev.timeStamp;
    }
    paint();
  };

  const onUp = () => {
    const d = drawing.current;
    if (!d) return;
    drawing.current = null;
    if (tool === "eraser") {
      if (d.erasing.size) void erase(d.erasing);
      return;
    }
    const s: Stroke = { k: strokeKey(), c, w, ...(tool === "marker" ? { m: true as const } : {}), p: simplify(quantise(d.pts)) };
    counts.current.s++;
    counts.current.done = counts.current.s;
    setMine((m) => [...m, s]);
    setSteps((st) => [...st, { add: s }]);
    store.share({ on, s: counts.current.s, from: 0, c, w, pts: [], done: counts.current.done });
    if (card) void store.keep(card, s).catch(() => setSaid("That stroke couldn't be kept. Check your connection and draw it again."));
    redraw((n) => n + 1);
  };

  const erase = async (keys: ReadonlySet<string>) => {
    const gone = [...kept.map((k) => k.stroke), ...pending].filter((s) => keys.has(s.k));
    if (!gone.length) return;
    if (!card) {
      setMine((m) => m.filter((s) => !keys.has(s.k)));
      setSteps((st) => [...st, { erased: gone, restore: null }]);
      return;
    }
    try {
      const restore = await store.erase(card, keys);
      setSteps((st) => [...st, { erased: gone, restore }]);
    } catch {
      setHidden((h) => new Set([...h].filter((k) => !keys.has(k))));
      setSaid("That couldn't be erased. Check your connection and try again.");
    }
  };

  const undo = () => {
    const step = steps[steps.length - 1];
    if (!step) return;
    setSteps(steps.slice(0, -1));
    if ("add" in step) {
      setMine((m) => m.filter((s) => s.k !== step.add.k));
      if (card) void store.erase(card, new Set([step.add.k])).catch(() => undefined);
      setSaid("Took back the last stroke.");
    } else {
      const keys = new Set(step.erased.map((s) => s.k));
      setHidden((h) => new Set([...h].filter((k) => !keys.has(k))));
      if (card) step.restore?.();
      else setMine((m) => [...m, ...step.erased]);
      setSaid(step.erased.length === 1 ? "Put the stroke back." : `Put ${step.erased.length} strokes back.`);
    }
  };

  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement | null)?.closest?.("input, textarea")) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = TOOL_KEY[e.key.toLowerCase()];
    if (t) { e.preventDefault(); setTool(t); setSaid(`${TOOL_NAME[t]}.`); }
  };

  // The pad's keys, on the pad's frame (the dialog keeps Escape and Tab).
  const keys = useRef(onKey);
  keys.current = onKey;
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const fn = (e: KeyboardEvent) => keys.current(e);
    el.addEventListener("keydown", fn);
    return () => el.removeEventListener("keydown", fn);
  }, []);

  const close = () => { drawing.current = null; store.close(); };
  const add = async () => {
    if (!target.lane || busy) return;
    const list = mine.filter((s) => !hidden.has(s.k));
    if (!list.length) return;
    setBusy(true);
    try { await store.sketchCard(target.lane, caption, list); close(); } catch { setBusy(false); setSaid("The card couldn't be added. Check your connection and try again."); }
  };

  const d = drawing.current;
  const liveMine = d && tool !== "eraser" && d.pts.length ? quantise(d.pts) : null;
  const title = card ? "Draw on this card" : `Sketch a card for ${target.laneTitle ?? "this lane"}`;
  const sub = store.live ? "Everyone here sees it as you draw." : undefined;
  const drawn = card ? total : mine.filter((s) => !hidden.has(s.k)).length;

  return (
    <Dialog title={title} sub={sub} width={720} onClose={close} class="ink-dialog"
      canEscape={() => drawing.current === null} typed={card ? undefined : [caption, drawn]}
      footer={card
        ? <Button kind="primary" onClick={close}>Done</Button>
        : <>
          <Button onClick={close}>Cancel</Button>
          <Button kind="primary" disabled={drawn === 0 || busy} busy={busy} onClick={() => void add()}>{`Add to ${target.laneTitle ?? "the lane"}`}</Button>
        </>}>
      <div ref={frame} class="ink-pad">
        <div class="ink-tools" role="toolbar" aria-label="Drawing tools">
          <fieldset class="ink-group" aria-label="Tool">
            {(["pen", "marker", "eraser"] as const).map((t) => (
              <button key={t} type="button" aria-pressed={tool === t} class="ink-tool" title={`${TOOL_NAME[t]} (${t[0]?.toUpperCase()})`} onClick={() => setTool(t)}>
                <ToolGlyph tool={t} /><span>{TOOL_NAME[t]}</span>
              </button>
            ))}
          </fieldset>
          <fieldset class="ink-group" aria-label="Ink" data-off={tool === "eraser" ? "" : undefined}>
            {INKS.map((k) => (
              <button key={k} type="button" aria-pressed={c === k} class={`ink-swatch ink-${k}`} title={INK_NAME[k]} aria-label={INK_NAME[k]}
                onClick={() => { setC(k); if (tool === "eraser") setTool("pen"); }}>
                <i aria-hidden="true" />
              </button>
            ))}
          </fieldset>
          <fieldset class="ink-group" aria-label="Thickness" data-off={tool !== "pen" ? "" : undefined}>
            {WIDTHS.map((n) => (
              <button key={n} type="button" aria-pressed={w === n} class="ink-width" title={WIDTH_NAME[n]} aria-label={WIDTH_NAME[n]}
                onClick={() => { setW(n); if (tool !== "pen") setTool("pen"); }}>
                <i aria-hidden="true" style={{ "--d": `${n * 3 + 1}px` }} />
              </button>
            ))}
          </fieldset>
          <Button size="sm" icon="undo" disabled={!steps.length} onClick={undo} title="Undo (Ctrl or Cmd+Z)">Undo</Button>
        </div>
        <div class="ink-paper" data-tool={tool} data-full={full ? "" : undefined}>
          <svg ref={svg} class="ink-surface" viewBox={`0 0 ${INK_W} ${INK_H}`} role="img"
            aria-label={drawn ? `Drawing area, ${drawn} ${drawn === 1 ? "stroke" : "strokes"}` : "Drawing area, empty"}
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onLostPointerCapture={onUp}>
            {kept.filter((s) => s.stroke.m).map((s) => <InkStroke key={s.stroke.k} s={s.stroke} />)}
            {pending.filter((s) => s.m).map((s) => <InkStroke key={s.k} s={s} />)}
            {liveMine && tool === "marker" && <LiveStrokePath c={c} w={w} m p={liveMine} />}
            {others.map((s, i) => <LiveStrokePath key={`o${i}:${s.s}`} {...s} />)}
            {kept.filter((s) => !s.stroke.m).map((s) => <InkStroke key={s.stroke.k} s={s.stroke} />)}
            {pending.filter((s) => !s.m).map((s) => <InkStroke key={s.k} s={s} />)}
            {liveMine && tool === "pen" && <LiveStrokePath c={c} w={w} p={liveMine} />}
          </svg>
          {drawn === 0 && !liveMine && <p class="ink-hint" aria-hidden="true"><PenGlyph />{card ? "Draw anywhere" : "Draw your idea"}</p>}
        </div>
        {!card && (
          <input class="inp ink-caption" type="text" aria-label="What is it? (optional)" placeholder="What is it? (optional)" maxLength={200}
            value={caption} onInput={(e) => setCaption(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void add(); } }} />
        )}
        <span class="sr-only" role="status">{said}</span>
      </div>
    </Dialog>
  );
}

function ToolGlyph({ tool }: { tool: Tool }) {
  if (tool === "pen") return <PenGlyph />;
  if (tool === "marker") {
    return (
      <svg class="ink-glyph" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path d="M4 12l-1 2.5 2.5-1M4 12l6.5-6.5 2 2L6 14z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
        <path d="M9.5 4.5l1.5-1.5a1 1 0 011.4 0l.6.6a1 1 0 010 1.4L11.5 6.5" fill="none" stroke="currentColor" stroke-width="1.4" />
      </svg>
    );
  }
  return (
    <svg class="ink-glyph" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M6.5 13.5h7M3.2 9.8l5.6-5.6a1.4 1.4 0 012 0l2 2a1.4 1.4 0 010 2L8.3 12.7a2.6 2.6 0 01-1.8.8H5.4L3.2 11.3a1 1 0 010-1.5z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
      <path d="M6 7l3 3" fill="none" stroke="currentColor" stroke-width="1.4" />
    </svg>
  );
}
