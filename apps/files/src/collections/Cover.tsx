// Collections (Labs): the cover of one, made from what is in it: a pocket in its colour, with its pictures and papers looking out of it.
import { Icon } from "@mini/kit";
import { fileIcon, fileTone, isImage } from "../core";
import { endingOf } from "../finder/model";
import { MAX_PICTURE_BYTES } from "../previews/pictures";
import { usePicture } from "../previews/usePicture";
import { leaf, type ColourId, type IconId } from "./model";

/** The one that says most stands in front, so it is drawn last. */
const fan = <T,>(all: readonly T[]): T[] => all.length === 3 ? [...all.slice(1), ...all.slice(0, 1)] : [...all];

export interface Shown { path: string; kind: string; size: number }
const pictured = (s: Shown) => s.kind !== "dir" && s.size <= MAX_PICTURE_BYTES && isImage(s.path);
/** Pictures say most, so they come first; then the order they stand in. At most three look out. */
export const coverOf = (all: readonly Shown[]): Shown[] => [...all.filter(pictured), ...all.filter((s) => !pictured(s))].slice(0, 3);

function Paper({ of }: { of: Shown }) {
  const entry = { kind: of.kind, name: leaf(of.path) }, ending = of.kind === "dir" ? "" : endingOf(entry.name).slice(0, 4);
  return <span class="coll-paper" data-tone={fileTone(entry)}><span class="coll-paper-top"><Icon name={fileIcon(entry)} size={12} />{ending && <b>{ending}</b>}</span><span class="coll-paper-name">{entry.name}</span><i /><i /><i /></span>;
}
function Picture({ of }: { of: Shown }) {
  const [state, undrawable] = usePicture(of.path, of.size, { small: true });
  return state.kind === "ready" ? <img class="coll-picture" src={state.url} alt="" draggable={false} decoding="async" onError={undrawable} /> : state.kind === "failed" ? <Paper of={of} /> : <span class="coll-paper coll-waits" />;
}
export const Leaf = ({ of }: { of: Shown }) => pictured(of) ? <Picture of={of} /> : <Paper of={of} />;

/** `size`: "card" on the page of all of them, "tile" beside a title, "chip" in a list. Decorative: the name stands beside it. */
export function Cover({ colour, icon, shown, size = "card", art }: { colour: ColourId; icon: IconId; shown: readonly Shown[]; size?: "card" | "tile" | "chip"; /** Drawn sheets instead of files, for a collection that is not there yet. */ art?: boolean }) {
  const sheets = size === "chip" ? [] : coverOf(shown);
  return <span class="coll-cover" data-size={size} data-colour={colour} aria-hidden="true">
    <span class="coll-back" />
    {!sheets.length && size !== "chip" && <span class="coll-sheets" data-n={art ? 3 : 1}>{(art ? [0, 1, 2] : [0]).map((n) => <span key={n} class="coll-sheet"><span class="coll-paper coll-blank"><i /><i /><i /></span></span>)}</span>}
    {sheets.length > 0 && <span class="coll-sheets" data-n={sheets.length}>{fan(sheets).map((s) => <span key={s.path} class="coll-sheet"><Leaf of={s} /></span>)}</span>}
    <span class="coll-front"><Icon name={icon} size={size === "card" ? 20 : size === "tile" ? 14 : 12} /></span>
  </span>;
}
