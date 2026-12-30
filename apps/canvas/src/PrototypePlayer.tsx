// A prototype being played, over the whole Canvas: one screen at a time, painted as the board paints itself, with its links as buttons
// laid over what they stand on. Nothing here changes the board; what a teammate changes meanwhile shows at once.
// Escape leaves. Left or Backspace goes back, R starts again, H shows what can be pressed; a key a link waits for comes first.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, IconButton, reducedMotion, useExit, useKeepAllClear } from "@mini/kit";
import { mini } from "@mini/sdk";
import { paintBoard } from "./boardPicture";
import { isBox, textOf, withContents, type Doc, type ProtoLink, type Shape, type ShapeId } from "./model";
import { follow, goBack, linksOn, spotsOn, startOf, waitOf, type From, type Playing, type Step } from "./prototype";
import type { Palette } from "./render";
import { Layout } from "./spatial";
import type { ThingsNow } from "./thingDraw";

export interface PlayerProps {
  layout: Layout; from: ShapeId; palette(): Palette | null; things(): ThingsNow | null; nameOf(id: ShapeId): string; onExit(at: ShapeId): void;
}
const PAD = 24, FOOT = 64, FLASH_MS = 900, LARGEST = 3;

/** One screen as a board of its own: the frame where it stands, what it holds cut at its edge, its name left off. */
function screenLayout(l: Layout, id: ShapeId): Layout | null {
  const s = l.doc.get(id);
  if (!isBox(s)) return null;
  const kept = new Map<ShapeId, Shape>();
  for (const k of withContents(l.tree, [id])) { const c = l.doc.get(k); if (c) kept.set(k, k === id ? { ...s, clip: true, text: " ", rot: 0, stroke: "none" } : c); }
  return new Layout(kept as Doc);
}

export function PrototypePlayer(p: PlayerProps) {
  const root = useRef<HTMLElement>(null), stage = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState<Playing>({ at: p.from, past: [] }), [leaving, setLeaving] = useState<{ at: ShapeId; step: Step } | null>(null), [turn, setTurn] = useState(0);
  const [size, setSize] = useState({ w: 0, h: 0 }), [hints, setHints] = useState(false), [flash, setFlash] = useState(false), [full, setFull] = useState(false);
  const live = useRef({ now, p, leaving });
  live.current = { now, p, leaving };
  useExit(root);
  useKeepAllClear(() => mini.ui);

  // ---------------------------------------------------------------- where it stands
  const take = (step: Step | null): boolean => {
    if (!step) return false;
    const { now } = live.current, quick = step.how === "none" || step.ms <= 0 || reducedMotion();
    if (step.to.at !== now.at) { setLeaving(quick ? null : { at: now.at, step }); setTurn((n) => n + 1); }
    setNow(step.to);
    return true;
  };
  const go = (link: ProtoLink) => { if (!take(follow(live.current.p.layout, live.current.now, link))) blink(); };
  const back = () => take(goBack(live.current.p.layout, live.current.now));
  const again = () => { const s = startOf(live.current.p.layout); if (s) take({ to: { at: s.id, past: [] }, how: "fade", from: "right", ms: 180 }); };
  const flashing = useRef<ReturnType<typeof setTimeout>>();
  /** A press that hits nothing shows for a moment what can be pressed. */
  const blink = () => { setFlash(true); clearTimeout(flashing.current); flashing.current = setTimeout(() => setFlash(false), FLASH_MS); };
  useEffect(() => () => clearTimeout(flashing.current), []);
  const here = p.layout.doc.has(now.at) ? now.at : null, links = here ? linksOn(p.layout, here) : [];
  // The screen was deleted under the player: back to where it came from, or to the start.
  useEffect(() => { if (!here && !back()) again(); }, [here]);

  const waits = links.filter((l) => l.link.on === "after").sort((a, b) => waitOf(a.link) - waitOf(b.link))[0], waitKey = waits ? JSON.stringify(waits.link) : "";
  useEffect(() => {
    if (!waitKey || leaving) return;
    const link = JSON.parse(waitKey) as ProtoLink, t = setTimeout(() => go(link), waitOf(link));
    return () => clearTimeout(t);
  }, [turn, waitKey, !!leaving]);

  // ---------------------------------------------------------------- keys, size, full screen
  const acts = useRef({ back, again, go, links });
  acts.current = { back, again, go, links };
  useEffect(() => { root.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    // On the window, before the board's own keys: while playing, a key never reaches the tools.
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.isComposing || t?.closest?.('[role="dialog"], [role="alertdialog"]')) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); live.current.p.onExit(live.current.now.at); return; }
      if (e.key === "Tab") return;
      e.stopPropagation();
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const inButton = !!t?.closest?.("button") && (e.key === " " || e.key === "Enter"), key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (inButton) return;
      const waiting = acts.current.links.find((l) => l.link.on === "key" && (l.link.key ?? "Enter") === key);
      if (waiting) { e.preventDefault(); acts.current.go(waiting.link); }
      else if (e.key === "ArrowLeft" || e.key === "Backspace") { e.preventDefault(); acts.current.back(); }
      else if (key === "r") { e.preventDefault(); acts.current.again(); }
      else if (key === "h") { e.preventDefault(); setHints((on) => !on); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  const offered = typeof document !== "undefined" && document.fullscreenEnabled === true;
  const app = () => root.current?.closest<HTMLElement>(".canvas-app") ?? null;
  useEffect(() => {
    const el = app(), doc = el?.ownerDocument;
    if (!el || !doc) return;
    const onChange = () => setFull(doc.fullscreenElement === el);
    onChange();
    doc.addEventListener("fullscreenchange", onChange);
    return () => { doc.removeEventListener("fullscreenchange", onChange); if (doc.fullscreenElement === el) void Promise.resolve(doc.exitFullscreen?.()).catch(() => { /* already out */ }); };
  }, []);
  const toggleFull = () => { const el = app(); if (!el) return; try { void Promise.resolve(el.ownerDocument.fullscreenElement === el ? el.ownerDocument.exitFullscreen() : el.requestFullscreen()).catch(() => { /* refused by the sandbox: the player stays as it is */ }); } catch { /* refused */ } };

  // ---------------------------------------------------------------- the change from one screen to the next
  const coming = useRef<HTMLDivElement>(null), going = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const step = leaving?.step, a = coming.current, b = going.current;
    if (!step || !a) return;
    const w = size.w || 1, h = size.h || 1, off = ({ right: [w, 0], left: [-w, 0], bottom: [0, h], top: [0, -h] } satisfies Record<From, [number, number]>)[step.from];
    const at = (x: number, y: number) => `translate(${x}px, ${y}px)`;
    const how: KeyframeAnimationOptions = { duration: step.ms, easing: "cubic-bezier(.32,.72,0,1)", fill: "both" }, runs: Animation[] = [];
    if (typeof a.animate !== "function") { setLeaving(null); return; }
    if (step.how === "slide" || step.how === "push") runs.push(a.animate([{ transform: at(off[0], off[1]) }, { transform: at(0, 0) }], how));
    if (step.how === "push" && b) runs.push(b.animate([{ transform: at(0, 0) }, { transform: at(-off[0], -off[1]) }], how));
    if (step.how === "fade") runs.push(a.animate([{ opacity: 0 }, { opacity: 1 }], how));
    if (step.how === "zoom") { runs.push(a.animate([{ opacity: 0, transform: "scale(.86)" }, { opacity: 1, transform: "scale(1)" }], how)); if (b) runs.push(b.animate([{ opacity: 1 }, { opacity: 0 }], how)); }
    const done = setTimeout(() => setLeaving(null), step.ms + 30);
    return () => { clearTimeout(done); for (const r of runs) { void r.finished?.catch(() => { /* let go of early */ }); r.cancel(); } };
  }, [turn]);
  // The button that was pressed went with its screen: the keyboard stays in the player.
  useEffect(() => { const d = root.current?.ownerDocument; if (d && (!d.activeElement || d.activeElement === d.body)) root.current?.focus({ preventScroll: true }); }, [turn, !!leaving]);

  const title = here ? p.nameOf(here) : "", canGo = links.some((l) => l.link.on !== "after") || !!waits;
  return (
    <section ref={root} class="proto-play" aria-label="Prototype" tabIndex={-1} data-hints={hints || flash ? "" : undefined}>
      <div ref={stage} class="proto-play-stage">
        {leaving && <Screen key={`${turn - 1}`} box={going} p={p} id={leaving.at} size={size} still />}
        {here && <Screen key={`${turn}`} box={coming} p={p} id={here} size={size} onGo={go} onMiss={blink} />}
      </div>
      <div class="canvas-present-bar proto-play-bar" role="toolbar" aria-label="Prototype controls">
        <IconButton icon="left" label="Back" shortcut="Left" disabled={!now.past.length} onClick={back} />
        <IconButton icon="rotate-left" label="Start again" shortcut="R" onClick={again} />
        <span class="canvas-present-title">{title}</span>
        <IconButton icon="eye" label="Show what can be pressed" shortcut="H" pressed={hints} onClick={() => setHints(!hints)} />
        {offered && <IconButton icon="window" label={full ? "Leave full screen" : "Full screen"} pressed={full} onClick={toggleFull} />}
        <Button size="sm" kind="ghost" onClick={() => p.onExit(now.at)}>Exit</Button>
      </div>
      {here && !canGo && <p class="proto-play-end">Nothing leads on from here.</p>}
      <div class="sr-only" role="status" aria-live="polite">{title && `${title}.${canGo ? "" : " Nothing leads on from here."}`}</div>
    </section>
  );
}

function Screen({ box: ref, p, id, size, still, onGo, onMiss }: { box: { current: HTMLDivElement | null }; p: PlayerProps; id: ShapeId; size: { w: number; h: number }; still?: boolean; onGo?(l: ProtoLink): void; onMiss?(): void }) {
  const layout = useMemo(() => screenLayout(p.layout, id), [p.layout.doc, id]), at = layout?.bounds(id), holder = useRef<HTMLSpanElement>(null), pal = p.palette();
  const scale = at ? Math.max(0.02, Math.min((size.w - 2 * PAD) / Math.max(1, at.w), (size.h - PAD - FOOT) / Math.max(1, at.h), LARGEST)) : 1, w = Math.round((at?.w ?? 0) * scale), h = Math.round((at?.h ?? 0) * scale);
  const theme = pal ? `${pal.ground} ${pal.ink} ${pal.dark}` : "", [late, setLate] = useState(0);
  // Pictures arrive a little later than the shapes round them.
  useEffect(() => { const t = [150, 900].map((ms) => setTimeout(() => setLate((n) => n + 1), ms)); return () => { for (const x of t) clearTimeout(x); }; }, []);
  useLayoutEffect(() => {
    if (!layout || !at || !pal || !w || !h) return;
    let made: HTMLCanvasElement | undefined;
    try { made = paintBoard(layout, pal, { vp: { x: at.x, y: at.y, zoom: scale }, w, h, dpr: Math.min(3, Math.max(1, globalThis.devicePixelRatio || 1)) }, "none", p.things())?.canvas; } catch { /* no picture here: the links still work */ }
    if (made) { made.style.width = `${w}px`; made.style.height = `${h}px`; holder.current?.replaceChildren(made); }
  }, [layout, w, h, scale, theme, late]);
  const moved = useRef(false);
  if (!layout || !at) return null;
  const spots = still ? [] : spotsOn(layout, id), whole = spots.find((s) => s.whole), words = (k: ShapeId) => (textOf(layout.doc.get(k)) ?? "").trim() || p.nameOf(k);
  const where = (l: ProtoLink) => (l.to === "back" ? "back" : l.to === "start" ? "the start" : p.nameOf(l.to));
  return (
    <div ref={ref} class="proto-screen" data-still={still ? "" : undefined} aria-hidden={still ? "true" : undefined} style={{ width: w, height: h, left: Math.round((size.w - w) / 2), top: Math.max(PAD / 2, Math.round((size.h - FOOT + PAD / 2 - h) / 2)) }}
      onPointerMove={() => { if (whole?.link.on === "hover" && !moved.current) { moved.current = true; onGo?.(whole.link); } }}>
      <span ref={holder} class="proto-picture" aria-hidden="true" />
      {!still && <button type="button" class="proto-spot proto-ground" tabIndex={whole ? 0 : -1} aria-hidden={whole ? undefined : "true"} aria-label={whole ? `Screen, goes to ${where(whole.link)}` : undefined} data-link={whole ? "" : undefined}
        onMouseDown={(e) => { if (!whole) e.preventDefault(); }} onClick={() => { if (whole) onGo?.(whole.link); else onMiss?.(); }} />}
      {spots.filter((s) => !s.whole).map((s) => (
        <button key={s.id} type="button" class="proto-spot" data-link="" aria-label={`${words(s.id)}, goes to ${where(s.link)}`} style={{ left: (s.box.x - at.x) * scale, top: (s.box.y - at.y) * scale, width: s.box.w * scale, height: s.box.h * scale }}
          onPointerMove={(e) => { if (s.link.on === "hover" && e.pointerType !== "touch") onGo?.(s.link); }} onClick={() => onGo?.(s.link)} />
      ))}
    </div>
  );
}
