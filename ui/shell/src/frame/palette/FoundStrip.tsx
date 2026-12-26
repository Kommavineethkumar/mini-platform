// The strip under the launcher's field: where what is typed was found, as chips that show only that place, and a star that keeps the
// search (state/keptSearches.ts). Alt with Up or Down goes through the chips, as it does through the Reel's places when that is on.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, Kbd, formatShortcut } from "@mini/kit";
import { CROSS_MIN_CHARS, type CrossHit } from "../../state/crossSearch";
import type { PaletteItem } from "../../state/rank";
import { countWords, foundIn, stepPlace, stripParts, type FoundPlace } from "./foundIn";
import { onlyIn, type TypedPlace } from "./typedPlace";
import "./found.css";

const NONE: FoundPlace[] = [];
/** With one place there is nothing to choose. */
const PLACES_FROM = 2;

export function useFoundIn({ on, q, answered, hits, things, place, take, off, say, opening }: {
  /** Everything is looked in, or one place that was picked here. */
  on: boolean; q: string;
  /** What was found is for the words as they are now. */
  answered: boolean;
  hits: readonly CrossHit[]; things: readonly PaletteItem[];
  place: TypedPlace | null; take: (p: TypedPlace, q: string) => void; off: (q: string) => void; say: (text: string) => void; opening: number;
}) {
  // What was found everywhere, kept while one place is looked in and until the next words are answered, so the chips stand still.
  const held = useRef<{ q: string; list: FoundPlace[] }>({ q: "", list: NONE });
  const picked = useRef<string | null>(null);
  const query = q.trim(), long = query.length >= CROSS_MIN_CHARS;
  if (!place) {
    picked.current = null;
    if (!on || !long) held.current = { q: "", list: NONE };
    else if (answered) held.current = { q: query, list: foundIn(hits, things) };
  }
  useEffect(() => { held.current = { q: "", list: NONE }; picked.current = null; }, [opening]);
  const mine = !!place && picked.current === place.word;
  const list = on && (mine || (!place && held.current.list.length >= PLACES_FROM)) ? held.current.list : NONE;
  const show = (p: TypedPlace | null) => {
    picked.current = p?.word ?? null;
    if (p) take(p, q); else off(q);
    say(p ? `${onlyIn(p)}.` : "Everywhere.");
  };
  return {
    list, show,
    /** The place that is on was picked here, so the strip says where Mini looks and the chip in the field does not. */
    mine,
    /** Counts are for the words they were found with. */
    counted: held.current.q === query,
    step: (dir: 1 | -1): boolean => { if (!list.length) return false; show(stepPlace(list, place?.word, dir)); return true; },
  };
}
export type FoundIn = ReturnType<typeof useFoundIn>;

export function FoundStrip({ found, place, kept, keepKey, onKeep, back }: { found: FoundIn; place: TypedPlace | null; kept: boolean; keepKey: string; onKeep: () => void; back: () => void }) {
  const [all, setAll] = useState(false);
  const many = found.list.length;
  useEffect(() => { if (!many) setAll(false); }, [many]);
  if (!many) return null;
  const { shown, rest } = all ? { shown: found.list, rest: [] } : stripParts(found.list, place?.word);
  const still = (e: MouseEvent) => e.preventDefault(); // The keyboard stays in the field.
  const chip = (f: FoundPlace) => {
    const on = place?.word === f.place.word, n = found.counted ? countWords(f) : null;
    return (
      <button type="button" key={f.place.word} class="pal-found-chip" tabIndex={-1} aria-pressed={on} aria-label={`${f.place.label}${n ? `, ${f.more ? `${f.n} or more` : f.n} found` : ""}`} onMouseDown={still} onClick={() => { found.show(on ? null : f.place); back(); }}>
        <Icon name={f.place.icon} size={12} /><span class="pal-found-name">{f.place.label}</span>{n && <span class="pal-found-n" aria-hidden="true">{n}</span>}
      </button>
    );
  };
  return (
    <section class="pal-found" aria-label="Show only" data-all={all ? "" : undefined}>
      <div class="pal-found-chips">
        <button type="button" class="pal-found-chip" tabIndex={-1} aria-pressed={!place} onMouseDown={still} onClick={() => { if (place) found.show(null); back(); }}>All</button>
        {shown.map(chip)}
        {rest.length > 0 && <button type="button" class="pal-found-chip more" tabIndex={-1} aria-expanded={false} aria-label={`${rest.length} more places`} onMouseDown={still} onClick={() => { setAll(true); back(); }}>{rest.length} more</button>}
      </div>
      <span class="pal-found-key" aria-hidden="true"><Kbd>{`${formatShortcut("Alt+Up")}↓`}</Kbd></span>
      <button type="button" class="pal-found-keep" tabIndex={-1} aria-pressed={kept} title={`${kept ? "Stop keeping this search" : "Keep this search"} (${formatShortcut(keepKey)})`} onMouseDown={still} onClick={() => { onKeep(); back(); }}>
        <Icon name="star" size={13} />{kept ? "Kept" : "Keep"}
      </button>
    </section>
  );
}
