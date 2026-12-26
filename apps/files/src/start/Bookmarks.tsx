// The start page (Labs): bookmarked folders and files as tiles, in an order of the person's own. A tile is dragged to its new place while
// the others make room; the same is in its menu, for the keyboard and for touch.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { KindTile, useFlip } from "@mini/kit";
import { kindOf } from "../finder/model";
import { MoreMenu } from "../MoreMenu";
import { WORKSPACE } from "../policy";
import { itemData } from "./Hold";
import { iconOf, KIND_TONE, leafOf, moveTo, placeWords, samePin, type Pin } from "./model";
import { Part, type PageHost } from "./StartPage";

const keyOf = (pin: Pin) => `${pin.kind}:${pin.path}`, nameOf = (pin: Pin) => leafOf(pin.path) || "Workspace";
/** The pointer has to go this far before a press is a drag. */
const SLOP = 5;
interface Drag { key: string; x: number; y: number; grabX: number; grabY: number; live: boolean; id: number; from: Pin[] }

export function Bookmarks({ host }: { host: PageHost }) {
  const { pins } = host, grid = useRef<HTMLUListElement>(null);
  const [order, setOrder] = useState<readonly Pin[]>(), [held, setHeld] = useState<{ key: string; dx: number; dy: number }>(), [said, setSaid] = useState(""), [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const drag = useRef<Drag>(), dragged = useRef(false);
  const all = order ?? pins, now = useRef(all);
  now.current = all;
  useFlip(all.map(keyOf), grid, { selector: "[data-flip-key]:not(.held)" });

  // One that was moved outside Files, or deleted, says so instead of leading nowhere.
  useEffect(() => {
    let live = true;
    void Promise.all(pins.map(async (pin) => { try { return (await mini.fs.stat(`${WORKSPACE}/${pin.path}`)).exists === false ? keyOf(pin) : ""; } catch { return ""; } }))
      .then((keys) => { if (live) setGone(new Set(keys.filter(Boolean))); });
    return () => { live = false; };
  }, [pins]);

  const tileOf = (key: string) => [...grid.current?.querySelectorAll<HTMLElement>("[data-flip-key]") ?? []].find((el) => el.dataset.flipKey === key);
  /** Where a tile stands in the grid, whatever moves it for the moment. */
  const place = (el: HTMLElement) => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
  const follow = () => {
    const d = drag.current, box = grid.current?.getBoundingClientRect(), el = d && tileOf(d.key);
    if (!d || !box || !el) return;
    const at = place(el);
    setHeld({ key: d.key, dx: d.x - box.left - d.grabX - at.x, dy: d.y - box.top - d.grabY - at.y });
  };
  const end = (keep: boolean) => {
    const d = drag.current;
    drag.current = undefined;
    setHeld(undefined);
    if (!d?.live) return;
    // The press that ends a drag opens nothing.
    dragged.current = true; setTimeout(() => { dragged.current = false; }, 0);
    const next = [...now.current], moved = next.findIndex((p) => keyOf(p) === d.key), pin = next[moved];
    setOrder(undefined);
    if (keep && pin && !next.every((p, i) => { const was = d.from[i]; return !!was && samePin(p, was); })) { host.order(next); setSaid(`${nameOf(pin)}, now ${moved + 1} of ${next.length}`); }
  };
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      if (!d.live && Math.hypot(e.clientX - d.x, e.clientY - d.y) < SLOP) return;
      if (!d.live) { d.live = true; setOrder(now.current); }
      e.preventDefault();
      d.x = e.clientX; d.y = e.clientY;
      const box = grid.current?.getBoundingClientRect(), mine = tileOf(d.key);
      if (!box || !mine) return;
      const own = place(mine), x = d.x - box.left - d.grabX + own.w / 2, y = d.y - box.top - d.grabY + own.h / 2;
      let to = -1, near = Number.POSITIVE_INFINITY;
      now.current.forEach((p, i) => { const el = tileOf(keyOf(p)); if (!el) return; const t = place(el), far = Math.hypot(t.x + t.w / 2 - x, t.y + t.h / 2 - y); if (far < near) { near = far; to = i; } });
      const at = now.current.findIndex((p) => keyOf(p) === d.key);
      if (to >= 0 && to !== at) { now.current = moveTo(now.current, at, to); setOrder(now.current); requestAnimationFrame(follow); }
      follow();
    };
    const up = (e: PointerEvent) => { if (drag.current && e.pointerId === drag.current.id) end(e.type === "pointerup"); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && drag.current?.live) { e.preventDefault(); e.stopPropagation(); end(false); } };
    window.addEventListener("pointermove", move, { passive: false }); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up); window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); window.removeEventListener("keydown", key, true); };
  }, [host]);

  const step = (pin: Pin, by: number) => {
    const at = pins.findIndex((p) => samePin(p, pin)), next = moveTo(pins, at, at + by);
    host.order(next);
    setSaid(`${nameOf(pin)}, now ${at + by + 1} of ${next.length}`);
  };
  return <Part id="bookmarks" title="Bookmarks" wide>
    <span class="sr-only" role="status">{said}</span>
    {all.length ? <ul ref={grid} class={`start-pins${held ? " moving" : ""}`}>{all.map((pin, i) => {
      const key = keyOf(pin), mine = held?.key === key, lost = gone.has(key);
      return <li key={key} data-flip-key={key} class={`start-pin${mine ? " held" : ""}${lost ? " lost" : ""}`} style={mine ? { transform: `translate(${held.dx}px, ${held.dy}px)` } : undefined}
        onPointerDown={(e) => {
          if (e.button || e.pointerType === "touch" || pins.length < 2 || (e.target as Element).closest(".mini-ib")) return;
          const r = e.currentTarget.getBoundingClientRect();
          drag.current = { key, x: e.clientX, y: e.clientY, grabX: e.clientX - r.left, grabY: e.clientY - r.top, live: false, id: e.pointerId, from: [...pins] };
        }}>
        <button type="button" class="start-pin-open" {...itemData(pin.path, pin.kind)} title={pin.path || "Workspace"} disabled={lost} draggable={false} onClick={() => { if (!dragged.current) host.open(pin.path, pin.kind); }}>
          <KindTile icon={iconOf(pin)} tone={lost ? undefined : pin.kind === "dir" ? "blue" : KIND_TONE[kindOf(leafOf(pin.path))]} />
          <span class="start-line-words"><bdi>{nameOf(pin)}</bdi><span>{lost ? "Not here any more" : pin.path ? placeWords(pin.path) : "The top folder"}</span></span>
        </button>
        <MoreMenu label={`More for ${nameOf(pin)}`} menuLabel={nameOf(pin)} width={200} groups={[[
          ...(i > 0 ? [{ key: "earlier", label: "Move earlier", icon: "left", onSelect: () => step(pin, -1) }] : []),
          ...(i < all.length - 1 ? [{ key: "later", label: "Move later", icon: "right", onSelect: () => step(pin, 1) }] : []),
        ], [{ key: "remove", label: "Remove bookmark", icon: "x", onSelect: () => void host.unpin(pin) }]]} />
      </li>;
    })}</ul> : <p class="start-card start-quiet">Bookmark a folder or a file from its More menu, and it stands here.</p>}
  </Part>;
}
