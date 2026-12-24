// Go through photos (Labs): every photo of the folder in rows, day after day. Only the rows near the view exist on the page.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, personActed } from "@mini/kit";
import type { Choice } from "./choose";
import type { Facts } from "./facts";
import { besideRow, dayAt, layOut, nearView, shapeOf, type Cell, type Layout } from "./layout";
import { groupDays, hourLabel, type Unit } from "./moments";
import type { Photo } from "./photo";
import type { Pictures } from "./pictures";
import { called } from "./plan";

/** The heights rows aim for. */
export const ROW_SIZES = [92, 132, 184, 256, 348] as const;
const GAP = 6, HEADING = 44, BETWEEN = 20, SPARE = 700;
const MARK: Record<Choice, { icon: string; words: string }> = { keep: { icon: "check", words: "Kept" }, leave: { icon: "minus", words: "Left out" }, unsure: { icon: "more", words: "Not sure" } };

/** A photo in a row: the camera's small picture first, then the better one once the scrolling rests on it. */
function Thumb({ photo, need, pictures }: { photo: Photo; need: number; pictures: Pictures }) {
  const id = `${photo.path}\n${photo.mtime}`;
  const [got, setGot] = useState<{ id: string; url?: string; bad?: boolean }>(() => ({ id, url: pictures.ready(photo)?.url }));
  const now = got.id === id ? got : { id, url: pictures.ready(photo)?.url, bad: false }, quick = now.url ? undefined : pictures.quick(photo);
  useEffect(() => {
    if (photo.kind !== "photo") return;
    const free = pictures.hold(photo);
    let back = () => {};
    const timer = setTimeout(() => { back = pictures.small(photo, need, (shown) => setGot("url" in shown ? { id, url: shown.url } : { id, bad: true })); }, pictures.ready(photo) ? 0 : quick ? 140 : 60);
    return () => { clearTimeout(timer); back(); free(); };
  }, [id, need > 420]);
  if (photo.kind !== "photo" || (now.bad && !quick)) return <span class="ph-plain"><Icon name={photo.kind === "video" ? "play" : "image"} size={20} /><span>{photo.name}</span></span>;
  const url = now.url ?? quick;
  return url ? <img src={url} alt="" draggable={false} decoding="async" /> : null;
}

export interface Place { id: string; offset: number }
export interface GalleryProps {
  units: readonly Unit[]; row: number; pictures: Pictures;
  facts: (photo: Photo) => Facts | undefined;
  /** Changes when a photo's shape was learned. */ shapes: number;
  markOf: (unit: Unit) => Choice | undefined; keptIn: (unit: Unit) => number;
  /** Where the view stood: the unit at the top and how far it was scrolled past, and the unit with the keyboard. */ place: { current: Place | undefined }; active: { current: string | undefined };
  onOpen: (unit: Unit) => void;
}
export const leadOf = (unit: Unit, keptPath?: string): Photo => (unit.shots.find((shot) => shot.photo.path === keptPath) ?? unit.shots[0])?.photo as Photo;

export function Gallery({ units, row, pictures, facts, shapes, markOf, keptIn, place, active, onOpen }: GalleryProps) {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0), [view, setView] = useState({ top: 0, height: 0 });
  const [stop, setStop] = useState(() => active.current), wantFocus = useRef(false);
  const days = useMemo(() => groupDays(units, new Date().getFullYear()), [units]);
  const layout = useMemo<Layout>(() => layOut(days.map((day) => day.units.length), units.map((unit) => { const known = facts(leadOf(unit)); return shapeOf(known?.w, known?.h); }), { width, row, gap: GAP, heading: HEADING, between: BETWEEN }), [days, units, width, row, shapes]);
  const index = useMemo(() => new Map(units.flatMap((unit, i) => unit.shots.map((shot): [string, number] => [shot.photo.path, i]))), [units]);
  const topOf = (at: number) => { const band = layout.bands[layout.rowOf[at] ?? -1]; return band?.top ?? 0; };

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () => { setWidth(Math.max(0, el.clientWidth - 2 * parseFloat(getComputedStyle(el).paddingLeft || "0"))); setView((was) => ({ top: was.top, height: el.clientHeight })); };
    look();
    const seen = new ResizeObserver(look);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  // Rows change when the width does, when shapes are learned and when shots are put together: the photo at the top of the view stays there.
  useLayoutEffect(() => {
    const el = box.current, at = place.current && index.get(place.current.id);
    if (!el || !layout.height) return;
    if (at !== undefined && place.current) el.scrollTop = topOf(at) + place.current.offset;
    setView({ top: el.scrollTop, height: el.clientHeight });
  }, [layout]);
  const frame = useRef(0);
  const scrolled = () => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const el = box.current;
      if (!el) return;
      const { from } = nearView(layout.bands, el.scrollTop, 1, 0), band = layout.bands.slice(from).find((one) => one.kind === "row"), first = band?.kind === "row" ? units[band.cells[0]?.index ?? -1] : undefined;
      place.current = band && first && el.scrollTop > 0 ? { id: first.id, offset: el.scrollTop - band.top } : undefined;
      setView((was) => Math.abs(was.top - el.scrollTop) < 40 && was.height === el.clientHeight && el.scrollTop > 0 ? was : { top: el.scrollTop, height: el.clientHeight });
    });
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const at = Math.min(units.length - 1, Math.max(0, index.get(stop ?? "") ?? 0));
  const go = (to: number) => {
    const unit = units[to], el = box.current;
    if (!unit || !el) return;
    active.current = unit.id; wantFocus.current = true;
    setStop(unit.id);
    const band = layout.bands[layout.rowOf[to] ?? -1];
    if (!band) return;
    if (band.top < el.scrollTop + HEADING) el.scrollTop = Math.max(0, band.top - HEADING - 8);
    else if (band.top + band.height > el.scrollTop + el.clientHeight - 16) el.scrollTop = band.top + band.height - el.clientHeight + 24;
    setView({ top: el.scrollTop, height: el.clientHeight });
  };
  useLayoutEffect(() => {
    if (!wantFocus.current) return;
    wantFocus.current = false;
    box.current?.querySelector<HTMLElement>('[data-stop]')?.focus({ preventScroll: true });
  });
  // Coming back from the large view, or opened by a press: the keyboard is on the photo that was in use.
  useEffect(() => { box.current?.querySelector<HTMLElement>("[data-stop]")?.focus({ preventScroll: true }); }, [layout.height > 0]);
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !(e.target as Element).closest?.("[data-unit]")) return;
    const page = Math.max(1, Math.floor(view.height / (row + GAP)));
    let to = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : e.key === "ArrowDown" ? besideRow(layout, at, 1) : e.key === "ArrowUp" ? besideRow(layout, at, -1) : e.key === "Home" ? 0 : e.key === "End" ? units.length - 1 : -1;
    if (e.key === "PageDown" || e.key === "PageUp") { to = at; for (let i = 0; i < page; i++) to = besideRow(layout, to, e.key === "PageDown" ? 1 : -1); }
    if (to < 0 || to >= units.length) { if (/^(Arrow|Home|End|Page)/.test(e.key)) e.preventDefault(); return; }
    e.preventDefault();
    go(to);
  };

  const { from, to } = nearView(layout.bands, view.top, view.height || 800, SPARE), bands = layout.bands.slice(from, to);
  // The photo that has the keyboard stays on the page when it is scrolled away, so the keyboard is not lost.
  const own = layout.rowOf[at], ownBand = own === undefined ? undefined : layout.bands[own];
  if (ownBand && own !== undefined && (own < from || own >= to)) bands.push(ownBand);
  const pinned = days[dayAt(layout.bands, view.top + 1)], pinnedTop = layout.bands.find((band) => band.kind === "day" && days[band.day] === pinned)?.top ?? 0;

  const dense = globalThis.devicePixelRatio || 1;
  const cell = ({ index: i, x, w }: Cell, top: number, height: number) => {
    const unit = units[i];
    if (!unit) return null;
    const mark = markOf(unit), kept = keptIn(unit), many = unit.shots.length > 1, lead = leadOf(unit), first = unit.shots[0];
    const said = many ? `${unit.shots.length} photos of the same moment` : lead.kind === "video" ? "Video" : "Photo";
    const label = `${said}, ${hourLabel(first?.at ?? 0)}, ${lead.name}${mark ? many && mark === "keep" ? `. Kept ${kept} of ${unit.shots.length}` : `. ${MARK[mark].words}` : ""}`;
    return <li key={unit.id} class="ph-cell" style={{ width: `${w}px`, height: `${height}px`, transform: `translate(${x}px, ${top}px)` }} aria-setsize={units.length} aria-posinset={i + 1}>
      {many && <span class="ph-under" aria-hidden="true"><i /><i /></span>}
      <button type="button" class="ph-tile" data-unit={unit.id} data-mark={mark} data-stop={i === at ? "" : undefined} tabIndex={i === at ? 0 : -1} aria-label={label} title={lead.name} onClick={() => { active.current = unit.id; setStop(unit.id); onOpen(unit); }}>
        <Thumb photo={lead} need={Math.max(w, height) * dense} pictures={pictures} />
        {lead.kind === "video" && <span class="ph-tag ph-video" aria-hidden="true"><Icon name="play" size={11} />Video</span>}
        {many && <span class="ph-tag" aria-hidden="true"><Icon name="layers" size={11} />{unit.shots.length}</span>}
        {mark && <span class="ph-mark" data-mark={mark} aria-hidden="true"><Icon name={MARK[mark].icon} size={12} />{many && mark === "keep" && kept < unit.shots.length && <b>{kept}</b>}</span>}
      </button>
    </li>;
  };
  return <div class="ph-rows">
    <section ref={box} class="ph-scroll" aria-label="All photos" onScroll={scrolled} onKeyDown={onKey}>
      <div class="ph-all" style={{ height: `${layout.height}px` }}>
        {bands.map((band) => {
          if (band.kind === "row") return null;
          const day = days[band.day];
          return day && <h2 key={day.key} class="ph-day" style={{ transform: `translateY(${band.top}px)` }}>{day.label}<span>{called(day.units.flatMap((unit) => unit.shots.map((shot) => shot.photo)))}</span></h2>;
        })}
        <ul class="ph-list" aria-label="Photos">{bands.flatMap((band) => band.kind === "row" ? band.cells.map((one) => cell(one, band.top, band.height)) : [])}</ul>
      </div>
    </section>
    {/* The day the view is in, once its own heading is scrolled away. A picture of the heading: a reader has the real one. */}
    {pinned && view.top > pinnedTop + 4 && <div class={`ph-pin${personActed() ? "" : " still"}`} aria-hidden="true"><span class="ph-day">{pinned.label}<span>{called(pinned.units.flatMap((unit) => unit.shots.map((shot) => shot.photo)))}</span></span></div>}
  </div>;
}
