// Controls for what's playing (Labs, the Browser's `labsPlayer`, off; docs/design/player.md): the small control in the top bar, and
// the panel its arrow opens. It is there in any mini app, only while a tab that is not in front plays or was paused a moment ago.
// Every word from a page is text. The panel is the kit's Popover, so pages, focus and Escape behave as for every other menu.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, Popover, Range, Segmented } from "@mini/kit";
import { BACK_S, FORWARD_S, SPEEDS, clock, placeSaid, plainName, speedSaid, type Playing } from "../../state/player";
import { domainOf } from "../../state/sidebarModel";
import { EntryIcon } from "../sidebar/rows";
import { goTo, pauseAll, playerNote, playerOpen, playing, press, rowOf, voiceUp } from "./store";
import "./player.css";

const WIDTH = 328;
/** How long a moved slider rests before the page is told, so a drag asks once. */
export const SEEK_REST_MS = 220;

/** What is playing, in words: the page's own title for it, else the tab's. */
function nameOf(p: Playing): string {
  return p.kind === "page" ? p.title ?? (rowOf(p.id)?.title || plainName(p)) : plainName(p);
}
function fromOf(p: Playing): string {
  if (p.kind !== "page") return "";
  const site = domainOf(rowOf(p.id)?.url);
  return [p.by, site].filter(Boolean).join(" · ");
}
function PlayingIcon({ p }: { p: Playing }) {
  const e = p.kind === "page" ? rowOf(p.id) : undefined;
  return <span class="pl-icon" aria-hidden="true">{e ? <EntryIcon e={e} size={14} sharing={false} /> : <Icon name={p.kind === "private" ? "eyeoff" : p.kind === "agent" ? "agent" : "speaker"} size={14} />}</span>;
}

/** The one press every playing tab has: pause or play, or mute where Mini can't reach a player (and for an Agent's page). */
function mainPress(p: Playing): { label: string; icon: string; run: () => void } {
  if (p.kind === "agent" || !p.reach) return p.muted
    ? { label: "Unmute tab", icon: "speaker", run: () => void press(p, "unmute") }
    : { label: "Mute tab", icon: "mute", run: () => void press(p, "mute") };
  return p.playing ? { label: "Pause", icon: "pause", run: () => void press(p, "pause") } : { label: "Play", icon: "play", run: () => void press(p, "play") };
}

function Seek({ p }: { p: Playing }) {
  const [drag, setDrag] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const length = p.length ?? 0, at = drag ?? p.at ?? 0;
  const move = (v: number) => {
    setDrag(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { void press(p, "seek", v).finally(() => setDrag(null)); }, SEEK_REST_MS);
  };
  return (
    <div class="pl-seek">
      <Range ariaLabel="Position" min={0} max={Math.floor(length)} step={length > 600 ? 5 : 1} value={at} showValue={false} format={(v) => placeSaid(v, length)} onInput={move} />
      <div class="pl-times num" aria-hidden="true"><span>{clock(at)}</span><span>{clock(length)}</span></div>
    </div>
  );
}

function Panel({ p, others }: { p: Playing; others: readonly Playing[] }) {
  const main = mainPress(p), from = fromOf(p);
  const both = [p, ...others].filter((x) => x.playing && x.kind !== "agent").length > 1;
  const state = p.held ? "Paused while you talk" : p.kind === "page" && !p.reach ? "Mini can't reach this page's player. You can mute the tab or go to it." : p.kind === "page" && p.length === undefined ? "Live, so there is no position to move to." : "";
  return (
    <div class="pl-panel">
      <div class="pl-head">
        <PlayingIcon p={p} />
        <button type="button" class="pl-go" title="Go to the tab" onClick={() => goTo(p.id)}>
          <span class="pl-name">{nameOf(p)}</span>
          {from && <span class="pl-from">{from}</span>}
          <span class="sr-only">, go to the tab</span>
        </button>
        <IconButton icon="x" label="Hide until it plays again" onClick={() => void press(p, "close")} />
      </div>
      {p.seek && <Seek key={p.id} p={p} />}
      {!p.seek && p.at !== undefined && p.length !== undefined && <div class="pl-times num"><span>{clock(p.at)}</span><span>{clock(p.length)}</span></div>}
      <div class="pl-row pl-main">
        {p.seek && <Button size="sm" onClick={() => void press(p, "skip", -BACK_S)}>Back {BACK_S} s</Button>}
        {/* biome-ignore lint/a11y/noAutofocus: a small dialog opened by the person: the main control takes focus, not the slider before it */}
        <button type="button" class="btn primary sm" autofocus aria-label={main.label} onClick={main.run}><Icon name={main.icon} size={13} />{main.label}</button>
        {p.seek && <Button size="sm" onClick={() => void press(p, "skip", FORWARD_S)}>Forward {FORWARD_S} s</Button>}
      </div>
      {p.continueAt !== undefined && <div class="pl-row"><Button size="sm" icon="clock" onClick={() => void press(p, "continue")}>Continue at {clock(p.continueAt)}</Button></div>}
      {p.speed && (
        <div class="pl-row pl-speed">
          <span class="pl-label">Speed</span>
          <Segmented kind="choice" label="Speed" value={String(p.rate ?? 1)} items={SPEEDS.map((r) => ({ value: String(r), label: speedSaid(r) }))} onChange={(v) => void press(p, "rate", Number(v))} />
        </div>
      )}
      {p.kind === "page" && (p.reach || p.pip) && (
        <div class="pl-row">
          <Button size="sm" kind="ghost" icon={p.muted ? "speaker" : "mute"} onClick={() => void press(p, p.muted ? "unmute" : "mute")}>{p.muted ? "Unmute tab" : "Mute tab"}</Button>
          {p.pip && <Button size="sm" kind="ghost" icon="pip" onClick={() => void press(p, p.pip === "on" ? "unpip" : "pip")}>{p.pip === "on" ? "Back to the tab" : "Picture in picture"}</Button>}
        </div>
      )}
      {state && <p class="pl-note">{state}</p>}
      <p class="pl-note pl-said" role="status">{playerNote.value}</p>
      {others.length > 0 && (
        <ul class="pl-others" aria-label="Also playing">
          {others.map((o) => {
            const m = mainPress(o);
            return (
              <li key={o.id} class="pl-other">
                <PlayingIcon p={o} />
                <button type="button" class="pl-go" title={`Go to ${nameOf(o)}`} onClick={() => goTo(o.id)}><span class="pl-name">{nameOf(o)}</span><span class="sr-only">, go to the tab</span></button>
                <IconButton icon={m.icon} size={13} label={`${m.label}: ${nameOf(o)}`} onClick={m.run} />
              </li>
            );
          })}
        </ul>
      )}
      {both && <div class="pl-row"><Button size="sm" icon="pause" onClick={() => void pauseAll()}>Pause all</Button></div>}
    </div>
  );
}

/** The title's widest, and the least worth showing. */
const TITLE_MAX = 168;
const TITLE_MIN = 56;
/** The island's width while it is only a quiet dot. Under the pointer it opens its Voice side, and the title makes way (player.css). */
const ISLAND_IDLE = 40;

/** How wide the title may be so the control never reaches the island in the middle of the bar, whatever else the bar carries.
 *  `right` and `width` are the bar's right group, `title` what the title takes in it now. */
export function titleRoom(o: { center: number; island: number; right: number; width: number; title: number }): number {
  const room = Math.floor(o.right - (o.center + o.island / 2 + 12) - (o.width - o.title));
  return room < TITLE_MIN ? 0 : Math.min(TITLE_MAX, room);
}

function useTitleRoom(ref: RefObject<HTMLElement>, on: boolean): void {
  useLayoutEffect(() => {
    const el = ref.current, band = el?.closest<HTMLElement>(".topband"), group = el?.closest<HTMLElement>(".tb-right");
    if (!on || !el || !band || !group || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const b = band.getBoundingClientRect(), g = group.getBoundingClientRect();
      if (!b.width) return;
      const middle = band.querySelector(".tb-center");
      const island = middle?.classList.contains("idle") ? ISLAND_IDLE : middle?.firstElementChild?.getBoundingClientRect().width ?? 0;
      const max = titleRoom({ center: b.left + b.width / 2, island, right: g.right, width: g.width, title: el.querySelector(".pl-title-t")?.getBoundingClientRect().width ?? 0 });
      el.style.setProperty("--pl-title", `${max}px`);
      el.toggleAttribute("data-tight", max === 0);
    };
    measure();
    // A frame later: the title's own change resizes the group that is watched.
    let frame = 0;
    const soon = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    const ro = new ResizeObserver(soon);
    ro.observe(band);
    ro.observe(group);
    // The island opens and closes without the bar changing its size.
    const middle = band.querySelector(".tb-center");
    const mo = middle && typeof MutationObserver !== "undefined" ? new MutationObserver(soon) : null;
    if (middle) mo?.observe(middle, { attributes: true, attributeFilter: ["class"] });
    const pill = middle?.firstElementChild;
    if (pill) ro.observe(pill);
    return () => { cancelAnimationFrame(frame); ro.disconnect(); mo?.disconnect(); };
  }, [on]);
}

export function PlayerPill() {
  const ref = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState({ x: 0, y: 0, w: WIDTH });
  const list = playing.value, p = list[0], open = playerOpen.value;
  useTitleRoom(ref, !!p);
  if (!p) return null;
  const main = mainPress(p), more = list.length - 1, name = nameOf(p);
  const toggle = () => {
    const r = ref.current?.getBoundingClientRect();
    const w = Math.min(WIDTH, window.innerWidth - 16);
    if (r) setAt({ x: Math.max(8, r.right - w), y: r.bottom + 6, w });
    playerNote.value = "";
    playerOpen.value = !open;
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a labelled group of buttons in a toolbar, not a form
    <span ref={ref} class="pl-pill nodrag" role="group" aria-label="What's playing" data-testid="player-pill" data-brief={voiceUp.value ? "" : undefined}>
      <button type="button" class="pl-title" aria-label={`${name}, ${p.playing ? "playing" : "paused"}. Go to the tab`} title={`${name}. Go to the tab.`} onClick={() => goTo(p.id)}>
        <PlayingIcon p={p} /><span class="pl-title-t">{name}</span>
      </button>
      <button type="button" class="pl-b" aria-label={main.label} title={main.label} onClick={main.run}><Icon name={main.icon} size={13} /></button>
      <button type="button" class="pl-b" aria-label={more > 0 ? `More controls, and ${more} more ${more === 1 ? "tab" : "tabs"}` : "More controls"} title="More controls" aria-haspopup="dialog" aria-expanded={open} onClick={toggle}>
        {more > 0 && <span class="pl-n num" aria-hidden="true">+{more}</span>}<Icon name="down" size={11} />
      </button>
      {open && (
        <Popover x={at.x} y={at.y} width={at.w} role="dialog" modal label="What's playing" onClose={() => { playerOpen.value = false; }}>
          <Panel p={p} others={list.slice(1)} />
        </Popover>
      )}
    </span>
  );
}
