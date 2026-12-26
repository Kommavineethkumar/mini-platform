// The board as a prototype (prototype.ts): its panel, the arrows on the board while that is open, and the player. App.tsx calls it once.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { commands, needsEditable } from "./commands";
import { isBox, type Doc, type DocOp, type ShapeId } from "./model";
import { check, linkOf, linkOps, linkable, screenOf, screensOf, startOf, startOps, unlinkOps } from "./prototype";
import { PrototypeLayer } from "./PrototypeLayer";
import { PrototypePanel } from "./PrototypePanel";
import { PrototypePlayer } from "./PrototypePlayer";
import type { Palette } from "./render";
import type { Layout } from "./spatial";
import type { ThingsNow } from "./thingDraw";
import type { Viewport } from "./tools";
import "./prototype.css";

export interface PrototypeHost {
  ready: boolean; readOnly: boolean; hidden: boolean; doc: Doc; selection: readonly ShapeId[]; layout(): Layout; board: string | null;
  open: boolean; setOpen(open: boolean): void;
  stage: RefObject<HTMLDivElement>; shown(): Viewport; paint: { current: () => void }; idle(): boolean;
  palette(): Palette | null; things(): ThingsNow | null;
  commit(ops: DocOp[]): boolean; select(ids: ShapeId[]): void; show(ids: ShapeId[]): void;
  nameOf(id: ShapeId): string; tell(text: string): void; say(text: string): void; focus(): void;
}
export interface Prototype { panel: ComponentChildren; layer: ComponentChildren; player: ComponentChildren; playing: boolean }

export function usePrototype(o: PrototypeHost): Prototype {
  const live = useRef(o);
  live.current = o;
  const [playing, setPlaying] = useState<ShapeId | null>(null);
  // Another board, or this one gone: nothing of it is played on.
  useEffect(() => { setPlaying(null); }, [o.board, o.ready]);
  const w = o.layout(), on = o.open && o.ready;
  const seen = useMemo(() => (on ? { screens: screensOf(w), start: startOf(w), checked: check(w) } : null), [on, o.doc]);
  const canEdit = o.ready && !o.readOnly;
  const play = (from?: ShapeId) => {
    const h = live.current, l = h.layout(), at = from && screensOf(l).includes(from) ? from : startOf(l)?.id;
    if (!h.ready) return;
    if (!at) { h.tell("Draw a frame first: each frame on the board is a screen."); return; }
    setPlaying(at);
  };
  const exit = (at: ShapeId) => { const h = live.current; setPlaying(null); if (h.layout().doc.has(at)) h.show([at]); h.focus(); };
  const link = (id: ShapeId, patch: Parameters<typeof linkOps>[2]) => {
    const h = live.current, l = h.layout(), had = linkOf(l.doc.get(id)), ops = linkOps(l, id, patch);
    if (!ops.length || !h.commit(ops)) return;
    if (patch.to && patch.to !== had?.to) h.say(`${h.nameOf(id)} goes to ${patch.to === "back" ? "the screen before" : patch.to === "start" ? "the start" : h.nameOf(patch.to)}.`);
  };
  const unlink = (ids: readonly ShapeId[]) => { const h = live.current; if (h.commit(unlinkOps(h.layout().doc, ids))) h.say("Link removed."); };
  const start = (id: ShapeId) => { const h = live.current; if (h.commit(startOps(h.layout(), id))) h.say(`The prototype starts on ${h.nameOf(id)}.`); };
  const one = o.selection.length === 1 ? o.selection[0] : undefined, screen = one && w.doc.has(one) ? screenOf(w, one) : null;
  const picked = one && screen && linkable(w, one) ? { id: one, screen, link: linkOf(w.doc.get(one)) } : null;
  const why = picked || !o.selection.length ? null : o.selection.length > 1 ? "Select one shape to see where it leads." : isBox(w.doc.get(one as ShapeId)) ? "This shape stands on no frame. Move it onto one to link it." : "A line cannot lead anywhere. Select a shape on a frame.";

  const acts = useRef({ play, open: () => {}, start: () => {}, unlink: () => {} });
  acts.current = { play, open: () => o.setOpen(true), start: () => { if (one) start(one); }, unlink: () => unlink(o.selection) };
  useEffect(() => {
    const undo = [
      commands.register({ id: "prototype.play", label: "Play prototype", keywords: ["click through", "preview", "demo", "flow", "interactive"], enabled: (ctx) => !ctx.presenting && [...ctx.doc.values()].some((s) => s.kind === "frame"), run: (ctx) => { const [sel] = ctx.selection, l = live.current.layout(); acts.current.play((sel && l.doc.has(sel) && screenOf(l, sel)) || undefined); } }),
      commands.register({ id: "prototype.start", label: "Start prototype here", keywords: ["first screen", "home", "flow"], enabled: (ctx) => !ctx.presenting && needsEditable(ctx) && ctx.selection.length === 1 && startOps(live.current.layout(), ctx.selection[0] as ShapeId).length > 0, run: () => acts.current.start() }),
      commands.register({ id: "prototype.unlink", label: "Remove prototype link", keywords: ["unlink", "interaction"], enabled: (ctx) => !ctx.presenting && needsEditable(ctx) && ctx.selection.some((id) => linkOf(ctx.doc.get(id))), run: () => acts.current.unlink() }),
    ];
    return () => { for (const u of undo) u(); };
  }, []);

  return {
    playing: playing !== null,
    layer: on && !o.hidden && playing === null && seen ? <PrototypeLayer layout={o.layout} shown={o.shown} selection={o.selection} readOnly={!canEdit} stage={o.stage} paint={o.paint} select={(id) => o.select([id])} link={(id, to) => link(id, { to })} nameOf={o.nameOf} busy={() => !o.idle()} /> : null,
    panel: <PrototypePanel open={on} canEdit={canEdit} doc={o.doc} screens={seen?.screens ?? []} start={seen?.start ?? null} checked={seen?.checked ?? { lost: [], broken: [], loose: [], ends: [], links: 0 }} picked={picked} why={why} nameOf={o.nameOf}
      onPlay={play} onStart={start} onLink={link} onUnlink={(id) => unlink([id])} onShow={(id) => o.show([id])} onClose={() => { o.setOpen(false); o.focus(); }} />,
    player: playing !== null && o.ready ? <PrototypePlayer layout={w} from={playing} palette={o.palette} things={o.things} nameOf={o.nameOf} onExit={exit} /> : null,
  };
}
