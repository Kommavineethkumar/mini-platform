// Focus a frame (Labs): the note at the top of the board while one frame has the focus. It names the frame, shows who
// else has their pointer in it (a dot in each person's colour, and their names in words), and has Done to step back
// out. Everything it shows comes from what the app hands it; it keeps nothing.
import { useLeaving } from "@mini/kit";
import { hereWords } from "./focus";

export interface FocusPillProps {
  /** The frame's name, as the board names frames ("Frame 2"). */
  name: string;
  /** Teammates whose pointer is in the frame now. */
  people: readonly { id: string; name: string; hue: number }[];
  onDone(button: HTMLButtonElement): void;
}

/** The most dots drawn; past this the words say how many. */
const DOTS = 4;

export function FocusPill({ name, people, onDone }: FocusPillProps) {
  const here = hereWords(people.map((p) => p.name));
  const leaves = useLeaving<HTMLDivElement>();
  return (
    <div ref={leaves} class="focus-pill">
      <span class="focus-name">Focused on {name}</span>
      {people.length ? (
        <span class="focus-here">
          <span class="focus-dots" aria-hidden="true">
            {people.slice(0, DOTS).map((p) => <span key={p.id} class="focus-dot" data-peer-hue={p.hue % 8} />)}
          </span>
          {here}
        </span>
      ) : null}
      <button type="button" class="focus-done" onClick={(e) => onDone(e.currentTarget)} aria-label="Done focusing" title="Leave frame focus">Done</button>
    </div>
  );
}
