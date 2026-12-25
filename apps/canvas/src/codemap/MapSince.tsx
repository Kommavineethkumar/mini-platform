// The one button under a selected map of code (since.ts): "See what changed". It asks the Editor on the press only, shows the cards of
// files that are gone in words at once, and the notice at the foot of the board says the sum and offers to bring the map up to date.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, Spinner } from "@mini/kit";
import type { SourceRef } from "@mini/sdk";
import type { DocOp, ShapeId } from "../model";
import type { Layout } from "../spatial";
import { MarkRoom } from "../MarkRoom";
import { hint, unhint } from "./looked";
import { cardsOf, isSame, MAP_ACTION, mapOf, readNow, sinceDrawn, sinceNames, sinceOps, sinceWords } from "./since";
import "../madeMark.css";

export interface MapSinceHost {
  layout: Layout;
  selection: readonly ShapeId[];
  /** Presenting, an earlier version, or a board that can't be written. */
  hidden: boolean;
  of(id: ShapeId): SourceRef | null;
  layer: RefObject<HTMLDivElement>;
  place(): void;
  under(id: ShapeId): number;
  call(action: string, input: unknown): Promise<unknown>;
  nextId(): ShapeId;
  commit(ops: DocOp[]): boolean;
  /** The notice with its one button. */
  offer(text: string, sub: string, label: string, act: () => void, no: () => void): void;
  say(text: string): void;
  toast(text: string): void;
  redraw(): void;
  arrive(id: ShapeId): void;
}

export function useMapSince(host: MapSinceHost): ComponentChildren {
  const live = useRef(host), [asking, setAsking] = useState<ShapeId | null>(null), [calm, setCalm] = useState<string | null>(null);
  live.current = host;
  const only = host.selection.length === 1 && !host.hidden ? host.selection[0] : undefined, ask = only ? mapOf(host.layout.doc.get(only)) : null;
  useEffect(() => () => unhint(), []);
  // "Nothing has changed" stands on the button for a moment, and goes when something else is picked.
  useEffect(() => { if (calm === null) return; const t = setTimeout(() => setCalm(null), 4_000); return () => clearTimeout(t); }, [calm]);
  useEffect(() => { setCalm(null); }, [only]);
  const see = async (map: ShapeId): Promise<void> => {
    if (asking) return;
    setAsking(map);
    setCalm(null);
    try {
      const what = mapOf(live.current.layout.doc.get(map));
      if (!what) return;
      const known = [...cardsOf(live.current.layout, map, live.current.of).keys()].slice(0, 200), now = readNow(await live.current.call(MAP_ACTION, { ...what, known }));
      const h = live.current, { layout } = h;
      if (!layout.doc.has(map)) return;
      if (!now) { h.toast("The Editor could not say how these files stand now. Try again."); return; }
      const since = sinceDrawn(layout, map, h.of, now);
      if (isSame(since)) { const words = now.whole ? "Nothing has changed" : "No change in what could be read"; setCalm(words); h.say(`${words}.`); return; }
      hint([...since.gone.map((id): [unknown, string] => [codeAt(layout, id), "Gone"]), ...since.left.map((id): [unknown, string] => [codeAt(layout, id), "Not joined now"])]);
      h.redraw();
      const clear = () => { unhint(); live.current.redraw(); };
      h.offer(sinceWords(since), sinceNames(since, layout), "Bring it up to date", () => {
        clear();
        const l = live.current;
        // The board may have changed since it was asked: it is compared again as it is now.
        const { ops, added } = sinceOps(l.layout, map, l.of, now, sinceDrawn(l.layout, map, l.of, now), l.nextId);
        if (!l.layout.doc.has(map) || !ops.length || !l.commit(ops)) { l.toast("The map could not be changed."); return; }
        for (const id of added) l.arrive(id);
        l.say("The map is up to date. Undo puts it back.");
      }, clear);
    } catch (e) { live.current.toast(e instanceof Error && /too many/.test(e.message) ? e.message : "The Editor can’t be asked right now. Try again."); } finally { setAsking(null); }
  };
  return only && ask ? <Way key={only} shape={only} busy={asking === only} calm={calm} host={host} onPress={() => void see(only)} /> : null;
}
const codeAt = (layout: Layout, id: ShapeId): unknown => (layout.doc.get(id) as { code?: unknown } | undefined)?.code;

function Way({ shape, busy, calm, host, onPress }: { shape: ShapeId; busy: boolean; /** What was found, when it was nothing. */ calm: string | null; host: MapSinceHost; onPress(): void }) {
  useLayoutEffect(() => { host.place(); }, [shape]);
  return (
    <div ref={host.layer} class="fb-pins made-pins source-way">
      <div class="pin-at" data-shape={shape}>
        <MarkRoom rows={host.under(shape)} />
        <button type="button" class="made-mark" aria-busy={busy} title="Compare this map with the files as they are now" onClick={onPress}>
          {busy ? <Spinner size={12} color="var(--muted)" /> : <Icon name={calm ? "check" : "refresh"} size={12} />}<span>{busy ? "Looking at the files" : calm ?? "See what changed"}</span>
        </button>
      </div>
    </div>
  );
}
