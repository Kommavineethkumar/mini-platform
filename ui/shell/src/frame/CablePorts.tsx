// Patch cables (labs.cables): a pane header's ports, shown while two or more app panes are on screen. An output is a filled
// dot, an input a ring. Drag from an output onto an input to plug a cable in; or press an output (Enter or Space) to pick a
// cable up and then press an input. Escape puts it down (CableLayer.tsx). Only these presses plug a cable. The model and
// its rules: state/cables.ts; what crosses: state/cablesStore.ts; the drawn cable: CableLayer.tsx.
import { signal } from "@preact/signals";
import { useRef } from "preact/hooks";
import { canPlug, inputsOf, outputsOf, PORTS, type CableFrom, type InputPort, type OutputPort } from "../state/cables";
import { cablePick, cables, plugCable } from "../state/cablesStore";
import { visibleFrames } from "../state/frames";
import { labCables } from "../state/labs";
import { lockedPanes } from "../state/paneLocks";
import { toast } from "../state/store";
import "./cables.css";

/** While a cable is dragged from an output: the pointer, in window coordinates. */
export const cableDrag = signal<{ x: number; y: number } | null>(null);

/** How far the pointer moves before a press on an output becomes a drag. */
const DRAG_PX = 4;

/** The port element's key: `<pane item>:<port>`. */
export const portKey = (item: string, port: string) => `${item}:${port}`;

function plugInto(from: CableFrom | null, to: { app: string; item: string; port: InputPort }) {
  if (!from) { toast(`Pick an output first, then press ${PORTS[to.port].label}.`, { icon: "warn" }); return; }
  const refused = plugCable(from, to);
  if (refused) toast(refused, { icon: "warn" });
}

function OutPort({ app, item, port, appName }: { app: string; item: string; port: OutputPort; appName: string }) {
  const start = useRef<{ x: number; y: number; id: number; drag: boolean } | null>(null);
  const from: CableFrom = { app, item, port };
  const picked = cablePick.value?.item === item && cablePick.value.port === port;
  const def = PORTS[port];
  const end = (e: PointerEvent, el: HTMLElement) => {
    const s = start.current;
    start.current = null;
    if (!s) return;
    if (el.hasPointerCapture?.(s.id)) el.releasePointerCapture(s.id);
    if (!s.drag) { cablePick.value = picked ? null : from; return; }
    cableDrag.value = null;
    const hit = (document.elementFromPoint?.(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>("[data-cable-dir='in']");
    if (!hit) { cablePick.value = null; return; }
    plugInto(from, { app: hit.dataset.cableApp ?? "", item: hit.dataset.cableItem ?? "", port: hit.dataset.cablePortId as InputPort });
  };
  return (
    <button type="button" class="cable-port out" data-cable-dir="out" data-cable-port={portKey(item, port)} data-picked={picked ? "" : undefined}
      aria-pressed={picked} aria-label={`${appName} output: ${def.label}. ${picked ? "Started; now press an input, or Escape." : "Drag to an input, or press to start a connection."}`}
      title={`${def.label}: drag to an input in another pane to connect them`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation(); // the header behind starts a pane move
        start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, drag: false };
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s) return;
        if (!s.drag && Math.hypot(e.clientX - s.x, e.clientY - s.y) < DRAG_PX) return;
        if (!s.drag) { s.drag = true; cablePick.value = from; }
        cableDrag.value = { x: e.clientX, y: e.clientY };
      }}
      onPointerUp={(e) => end(e as PointerEvent, e.currentTarget as HTMLElement)}
      onPointerCancel={() => { start.current = null; cableDrag.value = null; cablePick.value = null; }}
      onClick={(e) => { if (e.detail === 0) cablePick.value = picked ? null : from; }}>
      <span class="dot" aria-hidden="true" /><span class="lbl">{def.label}</span>
    </button>
  );
}

function InPort({ app, item, port, appName }: { app: string; item: string; port: InputPort; appName: string }) {
  const pick = cablePick.value;
  const to = { app, item, port };
  const ready = !!pick && canPlug(cables.value, pick, to, lockedPanes.value).ok;
  const def = PORTS[port];
  return (
    <button type="button" class="cable-port in" data-cable-dir="in" data-cable-port={portKey(item, port)} data-cable-app={app} data-cable-item={item} data-cable-port-id={port}
      data-ready={ready ? "" : undefined} aria-disabled={pick && !ready ? "true" : undefined}
      aria-label={`${appName} input: ${def.label}, ${def.long}.${ready ? " Press to connect here." : ""}`} title={`${def.label}: ${def.long}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => plugInto(cablePick.peek(), to)}>
      <span class="dot" aria-hidden="true" /><span class="lbl">{def.label}</span>
    </button>
  );
}

/** The ports of the pane `item` shows `app` in, or nothing (lab off, fewer than two panes, an app with no ports). */
export function CablePorts({ app, item, appName }: { app: string; item: string; appName: string }) {
  if (!labCables.value) return null;
  const shown = visibleFrames.value;
  if (shown.size < 2 || !shown.has(item)) return null;
  const outs = outputsOf(app), ins = inputsOf(app);
  if (!outs.length && !ins.length) return null;
  return (
    <span class="cable-ports" role="group" aria-label={`${appName} connections`}>
      {ins.map((p) => <InPort key={p} app={app} item={item} port={p} appName={appName} />)}
      {outs.map((p) => <OutPort key={p} app={app} item={item} port={p} appName={appName} />)}
    </span>
  );
}
