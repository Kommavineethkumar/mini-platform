// While an article is read aloud: a small bar under it, and a soft light on the paragraph being read, which is kept in sight until the
// person scrolls away.
import { Button, IconButton, MenuItem, Popover, reducedMotion } from "@mini/kit";
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { keepSpeed } from "../api";
import { SPEEDS, type Listener, type Listening } from "./listening";
import { useBarLeaves } from "./motion";
import { bringIntoSight, inside, type Box } from "./paint";

const speedWords = (n: number) => `${n.toLocaleString()}×`;

export function ListenBar({ listener, now, scroller }: { listener: Listener; now: Listening; scroller: RefObject<HTMLElement> }) {
  const [away, setAway] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const bar = useRef<HTMLElement>(null), gone = useRef(false);
  gone.current = away;
  useBarLeaves(bar);
  const seen = (): boolean => {
    const r = listener.passage()?.range.getBoundingClientRect?.(), v = scroller.current?.getBoundingClientRect();
    return !r || !v || (r.bottom > v.top + 24 && r.top < v.bottom - 24);
  };
  const show = () => { const r = listener.passage()?.range; if (scroller.current && r) bringIntoSight(scroller.current, r, !reducedMotion()); };

  useLayoutEffect(() => {
    if (gone.current) return;
    const r = listener.passage()?.range.getBoundingClientRect?.(), v = scroller.current?.getBoundingClientRect();
    // Only when it has to move: text that jumps at every paragraph is hard to follow.
    if (r && v && (r.top < v.top + 24 || Math.min(r.bottom, r.top + v.height / 2) > v.bottom - v.height * 0.2)) show();
  }, [now.at]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let byHand = 0;
    const hand = () => { byHand = performance.now(); };
    const key = (e: KeyboardEvent) => { if (/^(Arrow(Up|Down)|Page(Up|Down)|Home|End| )$/.test(e.key)) hand(); };
    const scrolled = () => { if (gone.current ? seen() : performance.now() - byHand < 1200 && !seen()) setAway(!gone.current); };
    el.addEventListener("wheel", hand, { passive: true }); el.addEventListener("touchmove", hand, { passive: true }); el.addEventListener("pointerdown", hand); el.addEventListener("keydown", key); el.addEventListener("scroll", scrolled, { passive: true });
    return () => { el.removeEventListener("wheel", hand); el.removeEventListener("touchmove", hand); el.removeEventListener("pointerdown", hand); el.removeEventListener("keydown", key); el.removeEventListener("scroll", scrolled); };
  }, []);

  const closeSpeed = () => { setMenu(null); bar.current?.querySelector<HTMLElement>(".listen-speed")?.focus(); };
  return (
    <>
      <section class="listen" ref={bar} aria-label="Reading aloud">
        <IconButton icon="left" label="Previous paragraph" disabled={now.at === 0} onClick={() => { setAway(false); listener.step(-1); }} />
        <IconButton icon={now.paused ? "play" : "pause"} label={now.paused ? "Play" : "Pause"} shortcut="L" onClick={() => listener.toggle()} />
        <IconButton icon="right" label="Next paragraph" disabled={now.at + 1 >= now.of} onClick={() => { setAway(false); listener.step(1); }} />
        <span class="listen-where" role={now.problem ? "alert" : undefined}>{now.problem ?? <span class={away ? "sr-only" : undefined}><span class="sr-only">Paragraph </span>{`${(now.at + 1).toLocaleString()} of ${now.of.toLocaleString()}`}</span>}</span>
        {away && !now.problem && <Button kind="ghost" size="sm" onClick={() => { setAway(false); show(); }}>Show the paragraph</Button>}
        <Button kind="ghost" size="sm" class="listen-speed" label={`Speed, ${speedWords(now.speed)}`} title="Speed" haspopup="menu" expanded={!!menu}
          onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - 160), y: r.top - 4 }); }}>{speedWords(now.speed)}</Button>
        <IconButton icon="stop" label="Stop reading aloud" onClick={() => { listener.stop(); scroller.current?.focus({ preventScroll: true }); }} />
      </section>
      {menu && (
        <Popover x={menu.x} y={menu.y} up width={160} label="Speed" onClose={closeSpeed}>
          {SPEEDS.map((s) => <MenuItem key={s} check={s === now.speed} onClick={() => { closeSpeed(); listener.setSpeed(s); keepSpeed(s); }}>{speedWords(s)}</MenuItem>)}
        </Popover>
      )}
    </>
  );
}

/** The soft light behind the paragraph being read. It goes inside the scrolled text; the article's own nodes are not changed. */
export function ListenLight({ listener, now, scroller }: { listener: Listener; now: Listening; scroller: RefObject<HTMLElement> }) {
  const [at, setAt] = useState<Box | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const art = scroller.current?.querySelector(".art");
    const place = () => {
      const r = listener.passage()?.range.getBoundingClientRect?.(), text = art?.querySelector("header")?.getBoundingClientRect(), from = layer.current?.getBoundingClientRect();
      if (r && from && text) setAt({ ...inside(r, from), left: text.left - from.left, width: text.width });
    };
    place();
    if (typeof ResizeObserver !== "function" || !art) return;
    const size = new ResizeObserver(place);
    size.observe(art);
    return () => size.disconnect();
  }, [now.at]);
  return <div class="mark-layer" ref={layer} aria-hidden="true">{at && <i class="listen-light" style={{ left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px` }} />}</div>;
}
