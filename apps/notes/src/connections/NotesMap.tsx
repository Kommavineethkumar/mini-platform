// All notes and their links as a map (Connections page): move it, zoom it, keep to one tag, press a note to see what it is tied to
// and open it. It is drawn on a canvas; what a person hears and does from the keyboard is said beside it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Empty, IconButton, Select, ago, formatShortcut, reducedMotion } from "@mini/kit";
import type { PageProps } from "./ConnectionsPage";
import { mainTags, namesFor, placing, shapeOfMap, towards, under, type MapShape } from "./mapModel";
import type { Library } from "./model";
import { hueOf } from "../tagboard/model";
import type { Stop } from "./useConnections";
import { useDark } from "../pictures/draw/theme";
import "./map.css";

interface View { x: number; y: number; zoom: number }
/** Kept while Notes is open: coming back from a note, the map is as it was left. */
const kept: { spots: Map<string, { x: number; y: number }>; view: View | null; tag: string; chosen: string | null } = { spots: new Map(), view: null, tag: "", chosen: null };
const LEAST = 0.08, MOST = 4;
const SLICE_MS = 10;
/** The kit's eight colours for telling things apart. */
const PEERS = Array.from({ length: 8 }, (_, i) => `--peer-${i}`);
/** The tags named beside the map with their colour. */
const NAMED = 6;
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function NotesMap({ lib, go, openAt, more, find }: PageProps & { lib: Library; go: (stop: Stop) => void; /** A note looked for in the bar above. */ find: { id: string; times: number } | null }) {
  const dark = useDark();
  const map = useMemo<MapShape>(() => shapeOfMap(lib), [lib]);
  const [tag, setTag] = useState(kept.tag);
  const tags = useMemo(() => [...lib.tagged].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), [lib]);
  const tagNow = tag && lib.tagged.has(tag) ? tag : "";
  const shown = useMemo(() => under(map, tagNow), [map, tagNow]);
  const [chosen, setChosen] = useState<string | null>(kept.chosen);
  const [placed, setPlaced] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [said, setSaid] = useState("");
  const stage = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<View>(kept.view ?? { x: 0, y: 0, zoom: 1 }), size = useRef({ w: 0, h: 0, dpr: 1 }), touched = useRef(!!kept.view);
  const hover = useRef(-1), frame = useRef(0);
  const at = useMemo(() => new Map(map.spots.map((s, i) => [s.id, i])), [map]);
  const picked = chosen === null ? -1 : at.get(chosen) ?? -1, note = lib.byId.get(chosen ?? "");
  /** Each note has the colour of its tag that most notes carry: the board of notes by tag gives a tag the same one. */
  const hues = useMemo(() => mainTags(map, lib.tagged).map((t) => (t ? hueOf(t) : -1)), [map, lib]);
  const live = useRef({ map, shown, picked, tagNow, hues });
  live.current = { map, shown, picked, tagNow, hues };
  /** Which names come first: the notes most others are tied to. */
  const order = useMemo(() => map.spots.map((_, i) => i).sort((a, b) => (map.spots[b]?.ties.length ?? 0) - (map.spots[a]?.ties.length ?? 0) || a - b), [map]);

  const soon = () => { if (!frame.current) frame.current = requestAnimationFrame(() => { frame.current = 0; paint(); }); };
  const paint = () => {
    const c = canvas.current, ctx = c?.getContext("2d"), { w, h, dpr } = size.current, v = view.current;
    if (!c || !ctx || !w) return;
    const css = getComputedStyle(c), ink = css.color, ground = css.backgroundColor, accent = css.outlineColor, peers = PEERS.map((name) => css.getPropertyValue(name).trim() || ink), { map: m, shown: on, picked: sel, hues: of } = live.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    const X = (x: number) => (x - v.x) * v.zoom, Y = (y: number) => (y - v.y) * v.zoom, scale = Math.sqrt(v.zoom);
    const lead = hover.current >= 0 ? hover.current : sel, near = lead >= 0 ? new Set([lead, ...(m.spots[lead]?.ties ?? [])]) : null;
    const lines = (test: (a: number, b: number) => boolean, alpha: number, wide: number, colour = ink) => {
      ctx.beginPath();
      for (const [a, b] of m.lines) { if (!test(a, b)) continue; const p = m.spots[a], q = m.spots[b]; if (p && q) { ctx.moveTo(X(p.x), Y(p.y)); ctx.lineTo(X(q.x), Y(q.y)); } }
      ctx.globalAlpha = alpha; ctx.strokeStyle = colour; ctx.lineWidth = wide; ctx.stroke();
    };
    const both = (a: number, b: number) => !!on[a] && !!on[b], led = (a: number, b: number) => a === lead || b === lead;
    lines((a, b) => !both(a, b) && !(near && led(a, b)), 0.07, 1);
    lines((a, b) => both(a, b) && !(near && led(a, b)), near ? 0.13 : 0.26, 1);
    if (near) lines((a, b) => led(a, b), 0.9, 1.5, accent);
    const radius = (i: number) => Math.max(2.5, (m.spots[i]?.r ?? 4) * scale);
    for (const [i, s] of m.spots.entries()) {
      const x = X(s.x), y = Y(s.y), r = radius(i);
      if (x < -r || y < -r || x > w + r || y > h + r) continue;
      const quiet = near ? !near.has(i) : !on[i];
      ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI);
      // The ground under each one first, so that no line shows through a faint one.
      ctx.globalAlpha = 1; ctx.fillStyle = ground; ctx.fill();
      const own = peers[of[i] ?? -1];
      ctx.globalAlpha = quiet ? (on[i] ? 0.28 : 0.12) : own ? 0.92 : s.ties.length ? 0.62 : 0.36; ctx.fillStyle = own ?? (i === lead ? accent : ink); ctx.fill();
      if (i === lead) { ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(x, y, r + 3.5, 0, 2 * Math.PI); ctx.strokeStyle = accent; ctx.lineWidth = 1.5; ctx.stroke(); }
    }
    ctx.font = `500 12px ${css.fontFamily}`; ctx.textAlign = "center"; ctx.textBaseline = "top";
    const first = near ? [lead, ...[...near].filter((i) => i !== lead)] : [], widths = names.current;
    const wanted = [...first, ...(near ? [] : order.filter((i) => on[i]))];
    const some = namesFor(wanted, (i) => { const s = m.spots[i]; return { x: X(s?.x ?? 0), y: Y(s?.y ?? 0), r: radius(i) }; }, (i) => m.spots[i]?.title ?? "", (words) => { let wide = widths.get(words); if (wide === undefined) { wide = ctx.measureText(words).width; widths.set(words, wide); } return wide; }, { w, h });
    ctx.lineJoin = "round";
    for (const n of some) {
      ctx.globalAlpha = 0.9; ctx.strokeStyle = ground; ctx.lineWidth = 4; ctx.strokeText(n.words, n.x, n.y + 3);
      ctx.globalAlpha = n.i === lead ? 1 : 0.86; ctx.fillStyle = ink; ctx.fillText(n.words, n.x, n.y + 3);
    }
    ctx.globalAlpha = 1;
  };
  const names = useRef(new Map<string, number>());
  useEffect(soon, [dark, shown, picked]);
  useEffect(() => () => { cancelAnimationFrame(frame.current); }, []);

  const lookAt = (v: View, own = true) => { view.current = v; if (own) { touched.current = true; kept.view = v; } setZoom(v.zoom); soon(); };
  const showAll = (only: readonly boolean[] = live.current.shown, own = false) => {
    const some = live.current.map.spots.filter((_, i) => only[i]), { w, h } = size.current;
    if (!some.length || !w) return;
    const l = Math.min(...some.map((s) => s.x - s.r)), r = Math.max(...some.map((s) => s.x + s.r)), t = Math.min(...some.map((s) => s.y - s.r)), b = Math.max(...some.map((s) => s.y + s.r));
    const z = Math.min(1.5, Math.max(LEAST, Math.min((w - 140) / Math.max(1, r - l), (h - 110) / Math.max(1, b - t))));
    lookAt({ x: (l + r) / 2 - w / 2 / z, y: (t + b) / 2 - h / 2 / z, zoom: z }, own);
  };
  const zoomAt = (to: number, sx = size.current.w / 2, sy = size.current.h / 2) => {
    const v = view.current, z = Math.min(MOST, Math.max(LEAST, to));
    lookAt({ x: v.x + sx / v.zoom - sx / z, y: v.y + sy / v.zoom - sy / z, zoom: z });
  };
  /** Bring a note into sight, when it is not. */
  const reveal = (i: number, middle = false) => {
    const s = live.current.map.spots[i], v = view.current, { w, h } = size.current;
    if (!s || !w) return;
    const x = (s.x - v.x) * v.zoom, y = (s.y - v.y) * v.zoom;
    if (middle || x < 40 || y < 40 || x > w - 40 || y > h - 60) lookAt({ ...v, zoom: middle ? Math.max(v.zoom, 0.8) : v.zoom, x: s.x - w / 2 / Math.max(v.zoom, middle ? 0.8 : 0), y: s.y - h / 2 / Math.max(v.zoom, middle ? 0.8 : 0) });
  };

  // ---- each note finds its place, a few milliseconds at a time
  useEffect(() => {
    // Other notes than the ones that were here (another workspace): nothing of the old map holds for them.
    if (kept.spots.size && !map.spots.some((s) => kept.spots.has(s.id))) { kept.spots = new Map(); kept.view = null; touched.current = false; }
    const work = placing(map, kept.spots), still = reducedMotion();
    let timer: ReturnType<typeof setTimeout> | undefined, going = true;
    setPlaced(false);
    const run = () => {
      const until = performance.now() + SLICE_MS;
      while (going && performance.now() < until) going = work.step();
      if (going) { if (!still) { if (!touched.current) showAll(); else soon(); } timer = setTimeout(run, 0); return; }
      kept.spots = new Map(map.spots.map((s) => [s.id, { x: s.x, y: s.y }]));
      setPlaced(true);
      if (!touched.current) showAll(); else soon();
    };
    run();
    return () => clearTimeout(timer);
  }, [map]);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth, h = el.clientHeight, dpr = window.devicePixelRatio || 1, c = canvas.current;
      if (!w || !h || !c) return;
      size.current = { w, h, dpr };
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      if (touched.current) lookAt(view.current, false); else showAll();
      // Drawn at once: a canvas that took another size is empty until then.
      paint();
    };
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect(), by = e.deltaMode === 1 ? 16 : 1;
      // Two fingers on a trackpad move the map and a pinch zooms it; so do a wheel, and a wheel with Ctrl or ⌘.
      if (e.ctrlKey || e.metaKey) zoomAt(view.current.zoom * Math.exp(-Math.max(-60, Math.min(60, e.deltaY * by)) * 0.01), e.clientX - r.left, e.clientY - r.top);
      else { const v = view.current, side = e.shiftKey && !e.deltaX; lookAt({ ...v, x: v.x + ((side ? e.deltaY : e.deltaX) * by) / v.zoom, y: v.y + ((side ? 0 : e.deltaY) * by) / v.zoom }); }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => { ro?.disconnect(); el.removeEventListener("wheel", onWheel); };
  }, []);

  // ---- choosing
  const pick = (i: number, say = true) => {
    const s = i < 0 ? undefined : map.spots[i];
    kept.chosen = s?.id ?? null; setChosen(s?.id ?? null);
    if (s && say) setSaid(`${s.title}. Tied to ${count(s.ties.length, "note")}.`);
  };
  useEffect(() => { const i = find ? at.get(find.id) : undefined; if (i !== undefined) { if (!shown[i]) { kept.tag = ""; setTag(""); } pick(i); reveal(i, true); } }, [find]);
  const nearest = (e: { clientX: number; clientY: number }, reach: number): number => {
    const r = (stage.current as HTMLElement).getBoundingClientRect(), v = view.current, x = (e.clientX - r.left) / v.zoom + v.x, y = (e.clientY - r.top) / v.zoom + v.y;
    let best = -1, least = Infinity;
    for (const [i, s] of map.spots.entries()) { if (!shown[i]) continue; const far = Math.hypot(s.x - x, s.y - y) * v.zoom - s.r * Math.sqrt(v.zoom); if (far < reach && far < least) { least = far; best = i; } }
    return best;
  };
  const open = (id: string) => openAt(id, `map:${id}`);

  const hands = useRef(new Map<number, { x: number; y: number }>()), drag = useRef<{ x: number; y: number; moved: boolean; far: number } | null>(null);
  const middleOf = () => { const l = [...hands.current.values()], a = l[0] ?? { x: 0, y: 0 }, b = l[1] ?? a; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, far: Math.hypot(a.x - b.x, a.y - b.y) }; };
  const onDown = (e: PointerEvent) => {
    if ((e.target as Element).closest(".map-over") || e.button > 1) return;
    e.preventDefault();
    stage.current?.focus({ preventScroll: true });
    stage.current?.setPointerCapture?.(e.pointerId);
    hands.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    drag.current = { ...middleOf(), moved: hands.current.size > 1 || !!drag.current?.moved };
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!hands.current.has(e.pointerId) || !d) {
      const over = (e.target as Element).closest(".map-over") ? -1 : nearest(e, 8);
      if (over !== hover.current) { hover.current = over; if (stage.current) { stage.current.style.cursor = over < 0 ? "" : "pointer"; stage.current.title = over < 0 ? "" : map.spots[over]?.title ?? ""; } soon(); }
      return;
    }
    hands.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = middleOf(), v = view.current;
    if (!d.moved && Math.hypot(now.x - d.x, now.y - d.y) < 4) return;
    const r = (stage.current as HTMLElement).getBoundingClientRect(), z = hands.current.size > 1 && d.far ? Math.min(MOST, Math.max(LEAST, v.zoom * (now.far / d.far))) : v.zoom;
    hover.current = -1;
    lookAt({ x: v.x + (d.x - r.left) / v.zoom - (now.x - r.left) / z, y: v.y + (d.y - r.top) / v.zoom - (now.y - r.top) / z, zoom: z });
    drag.current = { ...now, moved: true };
  };
  const onUp = (e: PointerEvent, dropped = false) => {
    if (!hands.current.delete(e.pointerId)) return;
    if (hands.current.size) { drag.current = { ...middleOf(), moved: true }; return; }
    const d = drag.current;
    drag.current = null;
    if (!dropped && d && !d.moved) pick(nearest(e, e.pointerType === "touch" ? 18 : 8));
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.target !== stage.current || e.defaultPrevented) return;
    const mod = e.metaKey || e.ctrlKey, way = ({ ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] } as Record<string, [number, number]>)[e.key];
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    if (way && e.shiftKey) { done(); const v = view.current; lookAt({ ...v, x: v.x + (way[0] * 80) / v.zoom, y: v.y + (way[1] * 80) / v.zoom }); }
    else if (way && !mod && !e.altKey) { done(); const to = picked < 0 ? order.find((i) => shown[i]) : towards(map.spots, shown, picked, way[0], way[1]); if (to !== undefined) { pick(to); reveal(to); } else setSaid("No note further that way."); }
    else if (e.key === "Enter" && note) { done(); open(note.id); }
    else if (e.key === "Escape" && picked >= 0) { done(); pick(-1); setSaid("Nothing chosen."); }
    else if (e.key === "+" || e.key === "=") { done(); zoomAt(zoom * 1.25); }
    else if (e.key === "-") { done(); zoomAt(zoom / 1.25); }
    else if (e.key === "0") { done(); showAll(shown, true); }
  };

  const keepTo = (t: string) => { kept.tag = t; setTag(t); if (note && t && !note.tags.includes(t)) pick(-1); setSaid(t ? `Showing the notes with #${t}.` : "Showing all notes."); showAll(under(map, t), true); };

  if (!lib.notes.length) return <div class="center"><Empty icon="link" title="No notes yet" sub="Once you have a few notes, this shows how they link to each other." /></div>;
  const spots = shown.filter(Boolean).length, lines = map.lines.filter(([a, b]) => shown[a] && shown[b]).length;
  return (
    <div class="map">
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a map with keys of its own */}
      <div ref={stage} class="map-stage" role="application" tabIndex={0} data-land="map" aria-busy={!placed} aria-label={`Map of ${count(spots, "note")}${tagNow ? ` with #${tagNow}` : ""} and ${count(lines, "link")}`} aria-describedby="map-keys"
        onKeyDown={onKey} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={(e) => onUp(e)} onPointerCancel={(e) => onUp(e, true)} onPointerLeave={() => { if (hover.current >= 0) { hover.current = -1; soon(); } }}
        onDblClick={(e) => { const i = (e.target as Element).closest(".map-over") ? -1 : nearest(e, 8), s = map.spots[i]; if (s) open(s.id); }}>
        <canvas ref={canvas} />
        <div class="map-over map-top">
          {tags.length > 0 && <Select ariaLabel="Show notes with this tag" value={tagNow} options={[{ value: "", label: "All tags" }, ...tags.map(([t, n]) => ({ value: t, label: `#${t} (${n})` }))]} onChange={keepTo} />}
          {/* biome-ignore lint/a11y/useSemanticElements: a few buttons under one name; a fieldset brings a form's box */}
          {tags.length > 1 && <div class="map-legend" role="group" aria-label="Tags by colour">
            {tags.slice(0, NAMED).map(([t]) => <button key={t} type="button" class="map-tag" data-peer-hue={hueOf(t)} aria-pressed={tagNow === t} title={tagNow === t ? "Show all notes" : `Show only the notes with #${t}`} onClick={() => keepTo(tagNow === t ? "" : t)}><i aria-hidden="true" /><span>#{t}</span></button>)}
          </div>}
          <span class="map-count">{count(spots, "note")}, {count(lines, "link")}{more ? ". Older notes are not on it" : ""}</span>
        </div>
        {note && (
          <section class="map-over map-card" aria-label={note.title}>
            <div class="map-head"><h3>{note.title}</h3><IconButton icon="x" size={14} label="Close" onClick={() => { pick(-1); stage.current?.focus({ preventScroll: true }); }} /></div>
            <p class="map-meta">Edited {ago(note.updatedAt).replace(/^(Just now|Yesterday)$/, (w) => w.toLowerCase())} · {count(map.spots[picked]?.ties.length ?? 0, "linked note")}</p>
            {note.opening && <p class="map-opening">{note.opening}</p>}
            {note.tags.length > 0 && <p class="map-meta">{note.tags.slice(0, 5).map((t) => `#${t}`).join(" ")}</p>}
            <div class="map-acts"><span data-land={`map:${note.id}`} tabIndex={-1} class="sr-only" /><Button size="sm" kind="primary" title={formatShortcut("Enter")} onClick={() => open(note.id)}>Open note</Button>{!!map.spots[picked]?.ties.length && <Button size="sm" onClick={() => go({ id: note.id })}>Show its links</Button>}</div>
          </section>
        )}
        {/* biome-ignore lint/a11y/useSemanticElements: a few buttons under one name; a fieldset brings a form's box */}
        <div class="map-over map-zoom" role="group" aria-label="Zoom">
          <IconButton icon="minus" size={14} label="Zoom out" disabled={zoom <= LEAST} onClick={() => zoomAt(zoom / 1.25)} />
          <button type="button" class="map-percent" title="Show all of it" aria-label={`Zoom ${Math.round(zoom * 100)} percent. Show all of it`} onClick={() => showAll(shown, true)}>{Math.round(zoom * 100)}%</button>
          <IconButton icon="plus" size={14} label="Zoom in" disabled={zoom >= MOST} onClick={() => zoomAt(zoom * 1.25)} />
        </div>
        {placed && !map.lines.length && <p class="map-over map-none">None of these notes link to each other yet. Type [[ in a note to link it to another.</p>}
      </div>
      <p id="map-keys" class="sr-only">The arrow keys go from note to note, Enter opens one, plus and minus zoom, zero shows all of it, and Shift with an arrow moves the map.</p>
      <span class="sr-only" role="status">{said}</span>
    </div>
  );
}
