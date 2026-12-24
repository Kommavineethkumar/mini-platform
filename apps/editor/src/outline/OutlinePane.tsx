// The outline of a JSON file in the text's place, read only (Labs, `labsJsonView`). It reads the text as it is now, saved or
// not, starts at the value the caret is on, and is as it was left when the person comes back to it.
import { JsonView } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { OutlinePlace } from "./useOutline";

interface Props {
  name: string;
  text: string;
  lines: true | undefined;
  place: OutlinePlace;
  /** The caret's offset in the text. */
  caret(): number;
  /** Show the text with the caret at this offset. */
  onText(offset: number): void;
  onLink(url: string): void;
}

export function OutlinePane({ name, text, lines, place, caret, onText, onLink }: Props) {
  const [startAt] = useState(() => { const at = caret(); return at === place.caret ? undefined : at; });
  useEffect(() => () => { place.caret = caret(); }, []);
  return <div class="ed-pane"><JsonView text={text} label={name} lines={lines} keep={place.keep} startAt={startAt} onLink={onLink}
    pickLabel="Go to line" onPick={(entry) => onText(entry.from)} onProblem={(problem) => onText(problem.offset)} /></div>;
}
