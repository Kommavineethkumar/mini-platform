// The way back on a card's foot (cardSource.ts): one quiet button with the icon of the app and a few words, that opens the page, PDF,
// note or task the card came from. It changes nothing on the board, so it is there for people who can only look too, and O on a
// card does the same. A card made from a Board task shows where that task stands instead, once that is known (CardTask.tsx).
//
// This is also where the sources that may not go on a shared session's cards are kept on this device: what a new card had taken off
// it is known here at once and written after, one write at a time.
import { createContext } from "preact";
import { useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { Kv } from "@mini/sdk";
import { useSaysSource } from "./CardTask";
import type { Card } from "./model";
import { HELD_KEY, heldIn, heldRoom, keepHeld, openCardSource, readHeld, sourceIcon, sourceName, sourceOn, sourceWords, teamSource, type CardSource, type HeldRow } from "./cardSource";
import type { SendHost } from "./handoff";
import "./sourceChip.css";

type SourceKv = Pick<Kv, "get" | "set">;
/** One write after another: two sends in a row must not each write the book they read before the other. */
let writing: Promise<unknown> = Promise.resolve();
const change = (kv: SourceKv | undefined, next: (rows: HeldRow[]) => unknown) => {
  if (!kv) return;
  writing = writing.then(async () => { await kv.set(HELD_KEY, next(readHeld(await kv.get(HELD_KEY)))); }).catch(() => { /* this session still knows it while it is open */ });
};
const NONE: ReadonlyMap<string, CardSource> = new Map();

export interface CardSources {
  /** What this device keeps has been read, so a card that shows no source has none here. */
  ready: boolean;
  /** Where a card came from, as it may be shown here. */
  of(id: string, card: Card): CardSource | null;
  /** What of a new card's source goes on the card itself; the rest is kept here, against its id. */
  keep(id: string, source: CardSource): CardSource | undefined;
  /** Cards copied under new ids (old id by new): what this device keeps of them goes along. */
  copied(from: ReadonlyMap<string, string>): void;
  open(source: CardSource): void;
}
const NO_SOURCES: CardSources = { ready: true, of: () => null, keep: () => undefined, copied: () => {}, open: () => {} };
export const Sources = createContext<CardSources>(NO_SOURCES);
export const useSources = (): CardSources => useContext(Sources);

export function useCardSources(host: {
  kv: () => SourceKv | undefined;
  /** The workspace the open session is in, or null while it opens; `shared`: other people can open it. */
  scope: string | null; shared: boolean; person: string;
  shell: SendHost;
  failed: (message: string) => void;
}): CardSources {
  const live = useRef(host);
  live.current = host;
  const room = host.scope === null || !host.shared ? null : heldRoom(host.scope, host.person);
  const [held, setHeld] = useState<{ room: string | null; ready: boolean; of: ReadonlyMap<string, CardSource> }>({ room: null, ready: false, of: NONE });
  useEffect(() => {
    if (room === null) return;
    let here = true;
    const kv = live.current.kv();
    // What was kept here while the book was being read is newer than the book.
    const read = (rows: HeldRow[]) => { if (here) setHeld((h) => ({ room, ready: true, of: new Map([...heldIn(rows, room), ...(h.room === room ? h.of : NONE)]) })); };
    Promise.resolve().then(() => kv?.get(HELD_KEY)).then((stored) => read(readHeld(stored)), () => read([]));
    return () => { here = false; };
  }, [room]);
  const of = held.room === room ? held.of : NONE;
  const now = useRef({ room, of });
  now.current = { room, of };
  const { shared, scope } = host;
  // The cards of one send are kept in one write.
  const waiting = useRef<Map<string, CardSource> | null>(null);
  return useMemo<CardSources>(() => {
    const hold = (add: ReadonlyMap<string, CardSource>) => {
      const at = now.current.room;
      if (at === null || add.size === 0) return;
      setHeld((h) => ({ room: at, ready: h.room === at && h.ready, of: new Map([...(h.room === at ? h.of : NONE), ...add]) }));
      change(live.current.kv(), (rows) => keepHeld(rows, at, add, Date.now()));
    };
    return {
      ready: scope !== null && (!shared || (held.room === room && held.ready)),
      of: (id, card) => sourceOn(card, shared) ?? (shared ? of.get(id) ?? null : null),
      keep(id, source) {
        if (!live.current.shared) return source;
        const on = teamSource(source);
        if (on) return on;
        if (waiting.current) waiting.current.set(id, source);
        else {
          const add = new Map([[id, source]]);
          waiting.current = add;
          queueMicrotask(() => { waiting.current = null; hold(add); });
        }
        return undefined;
      },
      copied(from) {
        hold(new Map([...from].flatMap(([id, old]) => { const s = now.current.of.get(old); return s ? [[id, s] as const] : []; })));
      },
      open: (source) => { void openCardSource(source, live.current.shell).then((sent) => { if (!sent.ok) live.current.failed(sent.message); }); },
    };
  }, [held, room, shared, scope]);
}

export function SourceChip({ id, card }: { id: string; card: Card }) {
  const sources = useSources(), from = sources.of(id, card), said = useSaysSource(id);
  if (!from || said) return null;
  const name = sourceName(from);
  return (
    <button type="button" class="card-source" aria-label={name} title={name} aria-keyshortcuts="O" onClick={() => sources.open(from)}>
      <Icon name={sourceIcon(from)} size={12} /><span class="card-source-words">{sourceWords(from)}</span>
    </button>
  );
}

/** O in the card keys: opens where this card came from, by whichever chip says so, or the record that is on it. False when it says nothing of that. */
export function openSourceOf(card: Element): boolean {
  const go = card.querySelector<HTMLButtonElement>("button.card-source, button.card-task[data-from], button.card-record-open");
  go?.click();
  return !!go;
}
