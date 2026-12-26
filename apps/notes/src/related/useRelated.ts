// "Notes that belong together" (labs, `labsRelated`): works the suggestions out from the notes already here, a moment after the
// person stops writing and in small pieces, so nothing waits for it. Nothing is kept or sent. Off: it reads nothing.
import { useEffect, useRef, useState } from "preact/hooks";
import { extractTags, extractWikiLinks, isTrashed, kindOf, titleOf, type NoteView } from "../core";
import { digestOf, relatedTo, type Digest, type Known, type Related } from "./model";

const PAUSE_MS = 900;
const SLICE_MS = 8;
const NONE: Related[] = [];

const read = (text: string): Digest => digestOf({ title: titleOf(text), text, tags: extractTags(text), links: extractWikiLinks(text) });

export function useRelated({ on, id, text, notes }: { on: boolean; id: string | null; text: string; notes: readonly NoteView[] | null }): Related[] {
  const [found, setFound] = useState<{ id: string; list: Related[] } | null>(null);
  /** What was read of each note, by its text: only a note that changed is read again. */
  const known = useRef(new Map<string, { text: string; digest: Digest }>());
  const active = on && !!id && !!notes;
  useEffect(() => {
    if (!active || !id || !notes) { known.current.clear(); setFound(null); return; }
    // Written notes only: a clip or a recording shares words with whatever it was taken from.
    const others = notes.filter((n) => n.id !== id && !isTrashed(n) && kindOf(n) === "note");
    let next = 0, timer: ReturnType<typeof setTimeout>;
    const step = () => {
      const until = performance.now() + SLICE_MS;
      for (; next < others.length; next++) {
        const n = others[next];
        if (!n || known.current.get(n.id)?.text === n.text) continue;
        if (performance.now() > until) { timer = setTimeout(step, 0); return; }
        known.current.set(n.id, { text: n.text, digest: read(n.text) });
      }
      const all: Known[] = others.flatMap((n) => { const k = known.current.get(n.id); return k ? [{ id: n.id, updatedAt: n.updatedAt, digest: k.digest }] : []; });
      setFound({ id, list: relatedTo(id, read(text), all) });
    };
    timer = setTimeout(step, PAUSE_MS);
    return () => clearTimeout(timer);
  }, [active, id, text, notes]);
  return active && found && found.id === id ? found.list : NONE;
}
