// "This looks like 6 people": a quiet line when what was pasted, or sent from another app, is a list and not one person. It is
// only an offer. The button opens the look of an import, and whoever wants one card of it goes on as if the line were not there.
import { Button } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { type ListRead, readList } from "../core/list";
import { listLook, listSaid } from "./words";

/** A long text is read after a longer pause, so that typing in it never waits. */
const PAUSE = 160, LONG = 20_000, LONG_PAUSE = 450;

/** The list in this text, looked for a moment after the last key; null while it is one person. */
export function useList(text: string, today: string): ListRead | null {
  const [found, setFound] = useState<ListRead | null>(null);
  const blank = !text.trim();
  useEffect(() => {
    if (blank) { setFound(null); return; }
    const t = window.setTimeout(() => setFound(readList(text, today)), text.length > LONG ? LONG_PAUSE : PAUSE);
    return () => window.clearTimeout(t);
  }, [text, today]);
  return blank ? null : found;
}

export function ListOffer({ found, text, today, onLook }: { found: ListRead; text: string; today: string; onLook: (list: ListRead) => void }) {
  return (
    <div class="pp-here" role="status">
      <span class="pp-here-said">{listSaid(found)}</span>
      {/* Read once more on the press: the line may be a moment behind the text. */}
      {!found.read.problem && <Button size="sm" onClick={() => { const now = readList(text, today); if (now && !now.read.problem) onLook(now); }}>{listLook(found)}</Button>}
    </div>
  );
}
