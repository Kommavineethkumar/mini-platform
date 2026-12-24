// "3 places from pasted text" in the status bar while there is a list: the arrows go to the next or the one before, the
// words open the list again and × is done with it. Once at a place it says what the text says of it.
import { formatShortcut, Icon } from "@mini/kit";
import type { Places } from "./usePlaces";
import "./pasted.css";

export function PlacesStatus({ places }: { places: Places }) {
  const { here, at, source } = places, n = here?.list.length ?? 0;
  if (!n) return null;
  const f8 = places.hasKey ? "F8" : "Alt+F8", back = places.hasKey ? "Shift+F8" : "Shift+Alt+F8", p = at === null ? undefined : here?.list[at];
  return (
    <span class="sb ed-lastrun ed-places" role="group" aria-label={`Places from ${source}`}>
      <button type="button" class="ed-lastrun-next" title={p?.words ? `${p.words}\nShow the list` : "Show the list"} aria-haspopup="dialog" onClick={places.show}><Icon name="list" size={11} /><span>{at === null ? `${n} ${n === 1 ? "place" : "places"} from ${source}` : `${at + 1} of ${n}${p?.words ? `: ${p.words}` : ` from ${source}`}`}</span></button>
      {n > 1 && <>
        <button type="button" class="ed-lastrun-more" aria-label="Previous place" title={`Previous place (${formatShortcut(back)})`} onClick={() => places.step(-1)}><Icon name="up" size={11} /></button>
        <button type="button" class="ed-lastrun-more" aria-label="Next place" title={`Next place (${formatShortcut(f8)})`} onClick={() => places.step(1)}><Icon name="down" size={11} /></button>
      </>}
      <button type="button" class="ed-lastrun-more" aria-label="Close this list" title="Close this list" onClick={places.drop}><Icon name="x" size={11} /></button>
      {/* Where the keyboard's last step went, and what the text said is wrong there. */}
      <span class="sr-only" role="status">{p ? `${p.file}, line ${p.line}. ${p.words}` : ""}</span>
    </span>
  );
}
