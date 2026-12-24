// Review notes on the page (Labs): the small numbered marker in the margin, the same in the pages and in the reading view.
import { markWords, type NoteMark } from "./marks";

export function Marker({ mark, current, onPick, style }: { mark: NoteMark; current: boolean; onPick(mark: NoteMark): void; style?: Record<string, string> }) {
  const words = markWords(mark);
  return (
    <button type="button" class="note-marker" data-note-mark={mark.n} data-current={current ? "" : undefined} data-resolved={mark.resolved ? "" : undefined} aria-label={words} title={words} style={style}
      onClick={(e) => { e.stopPropagation(); onPick(mark); }}>
      {mark.n}{mark.notes.length > 1 && <span class="note-marker-count">×{mark.notes.length}</span>}
    </button>
  );
}
