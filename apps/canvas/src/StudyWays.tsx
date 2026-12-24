// Study from Reader (Labs: the Reader's `labsStudy`; studyArrival.ts): under each selected node of a map that came from Reader,
// "Open in Reader · p. 12" opens the PDF at that page with the passage lit. Only selected nodes show it, so a map of a hundred
// excerpts stays a calm map. The way back is kept on this device (studyArrival.ts `STUDY_LINKS_KEY`), never on the board, so
// someone else on a shared board sees the map and no button: the PDF is on this device, not theirs.
//
// The layer is placed by the board's draw loop beside the "Made in Builder" marks (useDrawLoop.ts `placePins`, just below the
// bottom-left corner), and looks like them (madeMark.css): quiet, the meta size, the book icon before the words.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { Kv } from "@mini/sdk";
import { MarkRoom } from "./MarkRoom";
import type { ShapeId } from "./model";
import { readStudyLinks, STUDY_LINKS_KEY, studyWayNames, wayWords, type StudyLinks, type StudyWay } from "./studyArrival";
import "./madeMark.css";

const listeners = new Set<() => void>();
/** Say that a map was put down on this device, so the ways back are read again. */
export const studyLinksChanged = () => { for (const f of listeners) f(); };

/** The ways back kept on this device, read when the board changes and whenever a map arrives. Empty without a host. */
export function useStudyLinks(kv: Kv | undefined, board: string | null): readonly StudyLinks[] {
  const [book, setBook] = useState<readonly StudyLinks[]>([]);
  useEffect(() => {
    setBook([]);
    if (!kv || !board) return;
    let live = true;
    const read = () => { kv.get(STUDY_LINKS_KEY).then((stored) => { if (live) setBook(readStudyLinks(stored)); }, () => {}); };
    read();
    listeners.add(read);
    return () => { live = false; listeners.delete(read); };
  }, [kv, board]);
  return book;
}

export interface StudyWaysProps {
  ways: readonly StudyWay[];
  layer: RefObject<HTMLDivElement>;
  place: () => void;
  /** How many rows of marks already stand under a shape (PlanTime.tsx): the button goes below them. */
  under?: (id: ShapeId) => number;
  open: (way: StudyWay) => void;
}

export function StudyWays({ ways, layer, place, under, open }: StudyWaysProps) {
  const shown = ways.map((w) => `${w.shape}:${w.page}:${w.excerpt ?? ""}`).join("|");
  useLayoutEffect(() => { place(); }, [shown]);
  if (!ways.length) return null;
  const names = studyWayNames(ways);
  return (
    <div ref={layer} class="fb-pins made-pins study-ways">
      {ways.map((w, i) => (
        <div key={w.shape} class="pin-at" data-shape={w.shape}>
          <MarkRoom rows={under?.(w.shape) ?? 0} />
          <button type="button" class="made-mark study-way" title="Open the passage in Reader" aria-label={names[i]} onClick={() => open(w)}>
            <Icon name="book" size={12} /><span>{wayWords(w)}</span>
          </button>
        </div>
      ))}
    </div>
  );
}
