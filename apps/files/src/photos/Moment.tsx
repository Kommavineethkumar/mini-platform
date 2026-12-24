// Go through photos (Labs): shots of one moment side by side. The pile opens into its photos; the person presses the best, and what they
// look at closely in one is shown at the same place in all of them.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, motionLevel, personActed } from "@mini/kit";
import type { Facts } from "./facts";
import { gridFor, shapeOf } from "./layout";
import { hintsFor, type Measured } from "./measure";
import { secondLabel, type Unit } from "./moments";
import type { Photo } from "./photo";
import type { Pictures } from "./pictures";
import { closeScale, ZoomPhoto, type View } from "./ZoomPhoto";

/** Photos looked at closely together hold up to this many dots. */
const DOTS = 60_000_000;
const LABEL = 34, GAP = 12;

export function Moment({ unit, pictures, facts, view, onView, onPoint, picked, onPick }: {
  unit: Unit; pictures: Pictures; facts: (photo: Photo) => Facts | undefined; view: View; onView: (view: View) => void; /** Where the pointer rests on a photo, for a closer look right there. */ onPoint: (at: { x: number; y: number }) => void; picked: ReadonlySet<string>; onPick: (path: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null), [size, setSize] = useState({ w: 0, h: 0 }), [found, setFound] = useState<{ id: string; all: ReadonlyMap<string, Measured | undefined> }>({ id: "", all: new Map() });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () => { const css = getComputedStyle(el), pad = (side: string) => parseFloat(css.getPropertyValue(`padding-${side}`) || "0"); setSize({ w: el.clientWidth - pad("left") - pad("right"), h: el.clientHeight - pad("top") - pad("bottom") }); };
    look();
    const seen = new ResizeObserver(look);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  useEffect(() => {
    let live = true;
    void (async () => {
      const all = new Map<string, Measured | undefined>();
      for (const { photo } of unit.shots) { all.set(photo.path, await pictures.measured(photo)); if (!live) return; }
      setFound({ id: unit.id, all });
    })();
    return () => { live = false; };
  }, [unit]);
  // The pile opens: each photo comes from the middle, where the pile lay, to its own place.
  const open = size.w > 0;
  useLayoutEffect(() => {
    const el = box.current;
    if (!open || !el || motionLevel() !== "full" || !personActed()) return;
    const mid = el.getBoundingClientRect(), css = getComputedStyle(document.documentElement);
    for (const [i, one] of [...el.querySelectorAll<HTMLElement>(".ph-shot")].slice(0, 12).entries()) {
      const at = one.getBoundingClientRect(), dx = mid.x + mid.width / 2 - at.x - at.width / 2, dy = mid.y + mid.height / 2 - at.y - at.height / 2;
      one.animate?.([{ transform: `translate(${dx}px, ${dy}px) rotate(${((i % 3) - 1) * 3}deg) scale(.82)`, opacity: 0.3 }, { transform: "none", opacity: 1 }], { duration: Number.parseFloat(css.getPropertyValue("--dur-slow")) || 240, easing: css.getPropertyValue("--ease").trim() || "ease-out" });
    }
  }, [unit.id, open]);

  const photos = unit.shots.map((shot) => shot.photo), shapes = photos.map((photo) => shapeOf(facts(photo)?.w, facts(photo)?.h));
  const grid = gridFor(photos.length, shapes[0] ?? 4 / 3, size.w, size.h, GAP, LABEL);
  // Looked at closely together, each is drawn as large as it shows and no larger, so even thirty of them stay light.
  const dense = globalThis.devicePixelRatio || 1, longest = Math.max(...photos.map((photo) => Math.max(facts(photo)?.w ?? 4000, facts(photo)?.h ?? 3000)));
  const side = Math.min(longest, Math.sqrt(DOTS / photos.length) * 1.15, Math.ceil((longest * closeScale(Math.max(grid.w, grid.h) / longest, dense, true) * dense) / 400) * 400);
  const hints = found.id === unit.id ? hintsFor(photos.map((photo) => found.all.get(photo.path))) : [];
  return <section ref={box} class="ph-moment" aria-label={`${photos.length} photos of the same moment`}>
    {open && <ul style={{ gridTemplateColumns: `repeat(${grid.columns}, ${grid.w}px)`, gap: `${GAP}px` }}>{unit.shots.map((shot, i) => {
      const on = picked.has(shot.photo.path), hint = hints[i];
      return <li key={shot.photo.path} class={`ph-shot${on ? " on" : ""}`} style={{ width: `${grid.w}px` }}>
        <div class="ph-frame" style={{ height: `${grid.h}px` }}>
          <ZoomPhoto photo={shot.photo} pictures={pictures} facts={facts} view={view} onView={onView} onPoint={onPoint} side={view.close && side < longest * 0.9 ? Math.round(side) : undefined} small name="" press={() => onPick(shot.photo.path)} />
          <span class="ph-mark" data-mark={on ? "keep" : undefined} aria-hidden="true">{on && <Icon name="check" size={13} />}</span>
        </div>
        <button type="button" class="ph-pick" aria-pressed={on} aria-label={`Photo ${i + 1} of ${photos.length}${hint ? `, ${hint.toLowerCase()}` : ""}. Keep this one`} aria-keyshortcuts={i < 9 ? String(i + 1) : undefined} title={shot.photo.name} onClick={() => onPick(shot.photo.path)}>
          <b>{i + 1}</b><span>{secondLabel(shot.at)}</span>{hint && <em data-hint={hint}>{hint}</em>}
        </button>
      </li>;
    })}</ul>}
  </section>;
}
