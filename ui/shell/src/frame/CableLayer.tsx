// Patch cables (labs.cables), the drawn cables: over the panes, one hanging line per live cable from its output port to its
// input port (CablePorts.tsx), and a bead that runs along it each time something lands (none under reduced motion: the
// cable glows once instead). The count in the middle of a cable opens its list: each crossing with Undo, Hold or Let it
// go on, and Unplug. While a cable is dragged, a dashed line follows the pointer and native pages step aside.
//
// Native pages are drawn by the desktop above the shell, so a cable passes under a page that sits between its two ports;
// its ends, its count and its list are in the pane headers' row and stay visible.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import { cableLine, cablePath, portAnchor, portLabel, previewOf, type Cable } from "../state/cables";
import { cableBeads, cablePick, crossingLine, crossings, liveCables, pauseCable, undoCrossing, unplugCable } from "../state/cablesStore";
import { labCables } from "../state/labs";
import { occlude } from "../state/occlusion";
import { appWords } from "../state/askWords";
import { visibleInterval } from "../state/visibleInterval";
import { cableDrag, portKey } from "./CablePorts";
import "./cables.css";

type Box = { x: number; y: number; w: number; h: number };
const nameOf = appWords;
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function boxIn(el: Element | null, origin: DOMRect): Box | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 && r.height <= 0) return null;
  return { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height };
}

const portEl = (root: ParentNode, item: string, port: string) => root.querySelector(`[data-cable-port="${CSS.escape(portKey(item, port))}"]`);

/** The list behind a cable's count. */
function CableMenu({ c, x, y, onClose }: { c: Cable; x: number; y: number; onClose: () => void }) {
  const mine = crossings.value.filter((k) => k.cable === c.id).slice().reverse();
  return (
    <Popover x={x} y={y} width={320} onClose={onClose} label={`Connection ${cableLine(c, nameOf)}`}>
      <div class="cable-menu-head">
        <div class="t">{cableLine(c, nameOf)}</div>
        <div class="s">{c.paused === "busy" ? "Held: too much crossed too fast." : c.paused ? "Held by you: nothing crosses." : `Plugged in at ${clock(c.at)}. On this device only.`}</div>
      </div>
      <MenuSep />
      {mine.length === 0
        ? <MenuItem disabled>Nothing has crossed yet</MenuItem>
        : mine.slice(0, 8).map((k) => (
          <MenuItem key={k.id} icon={k.state === "landed" ? "undo" : "history"} disabled={k.state !== "landed"} sub={`${clock(k.at)}${k.note && k.state === "landed" ? ` · ${k.note}` : ""}`}
            onClick={() => { void undoCrossing(k.id); }}>
            {k.state === "landed" ? `Undo “${previewOf(k.text, 44)}”` : crossingLine(k)}
          </MenuItem>
        ))}
      {mine.length > 8 && <MenuItem disabled>And {mine.length - 8} earlier, listed in Settings › Advanced › Labs</MenuItem>}
      <MenuSep />
      <MenuItem icon={c.paused ? "play" : "pause"} onClick={() => { pauseCable(c.id, !c.paused); onClose(); }}>{c.paused ? "Let it go on" : "Hold this connection"}</MenuItem>
      <MenuItem icon="x" danger onClick={() => { unplugCable(c.id); onClose(); }}>Disconnect</MenuItem>
    </Popover>
  );
}

/** One drawn cable with its bead and its count. */
function CableLine({ c, a, b }: { c: Cable; a: Box; b: Box }) {
  const { d, mid } = cablePath(a, b);
  const beads = cableBeads.value[c.id] ?? 0;
  const count = crossings.value.filter((k) => k.cable === c.id && k.state === "landed").length;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const label = `${cableLine(c, nameOf)}: ${count} crossed${c.paused ? ", held" : ""}. Open its list`;
  return (
    <g class="cable" data-cable={c.id} data-held={c.paused ? "" : undefined}>
      <path class="cable-line" d={d} />
      {/* Keyed on the count, so each landing draws the glow and the bead afresh. */}
      {beads > 0 && <path key={`g${beads}`} class="cable-glow" d={d} />}
      {beads > 0 && <circle key={`b${beads}`} class="cable-bead" r={4} style={{ offsetPath: `path("${d}")` }} />}
      <foreignObject x={mid.x - 40} y={mid.y - 12} width={80} height={24} class="cable-fo">
        <button type="button" class="cable-count" aria-label={label} title={`${portLabel(c.from.port)} → ${portLabel(c.to.port)}`} aria-haspopup="menu" aria-expanded={!!menu}
          onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: r.left, y: r.bottom + 4 }); }}>
          {c.paused ? "Held" : count}
        </button>
      </foreignObject>
      {menu && <CableMenu c={c} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
    </g>
  );
}

export function CableLayer() {
  const ref = useRef<HTMLDivElement>(null);
  const [tick, setTick] = useState(0);
  const on = labCables.value;
  const live = liveCables.value;
  const pick = cablePick.value;
  const drag = cableDrag.value;

  // Re-measure on resize and every second: panes move, headers change width, ports come and go.
  useLayoutEffect(() => {
    if (!on || (!live.length && !pick)) return;
    const again = () => setTick((t) => t + 1);
    window.addEventListener("resize", again);
    const stop = visibleInterval(again, 1000);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(again) : null;
    if (ref.current) ro?.observe(ref.current);
    return () => { window.removeEventListener("resize", again); stop(); ro?.disconnect(); };
  }, [on, live.length, !!pick]);

  // A cable is being dragged: native pages step aside, as for a pane drag.
  useEffect(() => (drag ? occlude("cable-drag") : undefined), [!!drag]);

  // A picked-up cable is put down with Escape (or by plugging it in).
  useEffect(() => {
    if (!pick) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); cablePick.value = null; cableDrag.value = null; } };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [!!pick]);

  if (!on || (!live.length && !drag)) return <div ref={ref} class="cable-layer" aria-hidden="true" />;
  const root = ref.current?.parentElement ?? null;
  const origin = ref.current?.getBoundingClientRect();
  const lines = root && origin ? live.flatMap((c) => {
    const a = boxIn(portEl(root, c.from.item, portAnchor(c.from.port)), origin), b = boxIn(portEl(root, c.to.item, c.to.port), origin);
    return a && b ? [{ c, a, b }] : [];
  }) : [];
  const dragFrom = drag && pick && root && origin ? boxIn(portEl(root, pick.item, pick.port), origin) : null;
  return (
    <div ref={ref} class="cable-layer" data-tick={tick}>
      <svg class="cable-svg" role="group" aria-label="Connected panes">
        {lines.map(({ c, a, b }) => <CableLine key={c.id} c={c} a={a} b={b} />)}
        {dragFrom && origin && <path class="cable-line dragging" d={cablePath(dragFrom, { x: drag!.x - origin.left, y: drag!.y - origin.top, w: 0, h: 0 }).d} />}
      </svg>
    </div>
  );
}
