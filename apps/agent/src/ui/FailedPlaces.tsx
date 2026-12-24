// Under a command that failed: the first few files and lines its output names, each opening in the Editor, and the command itself
// put at a terminal's prompt to try again. Nothing shows for a command that worked, or whose output names no place.
import { LinkButton } from "@mini/kit";
import { useMemo, useState } from "preact/hooks";
import { FileRefLink } from "./FileRefLink";
import { placesIn, refText } from "./fileRefs";
import { fileLinksOn } from "./openPlace";
import { shownMasked } from "./numbersShown";
import { CommandToTerminal } from "./toTerminal";

/** Places shown before the fold. */
const FIRST = 3;

/** A command that ended badly by itself: 130 and 143 mean that it was stopped. */
export const commandFailed = (status: string, code: number | undefined) => status === "error" || (code !== undefined && ![0, 130, 143].includes(code));

export function FailedPlaces({ command, output, masked }: { command: string; output: string; masked?: boolean }) {
  const [all, setAll] = useState(false);
  const places = useMemo(() => (fileLinksOn() ? placesIn(output) : []), [output]);
  const shown = all ? places : places.slice(0, FIRST);
  const rest = places.length - FIRST;
  return (
    <div class="ag-failed-places">
      {places.length > 0 && <>
        <span>{places.length} place{places.length === 1 ? "" : "s"}:</span>
        {shown.map((p) => <FileRefLink key={refText(p)} at={p} named={masked ? shownMasked(p.path) : undefined}>{masked ? shownMasked(refText(p)) : refText(p)}</FileRefLink>)}
        {rest > 0 && <LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `${rest} more`}</LinkButton>}
      </>}
      <CommandToTerminal command={command} />
    </div>
  );
}
