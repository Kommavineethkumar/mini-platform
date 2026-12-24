// Labs: the words of the status pill while a command runs that has run before, with a thin line of how far it is.
import { leftWords, type Usual } from "./usual";
import "./left.css";

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** `short`: for a narrow bar, where the time that is left takes the place of the clock. */
export function LeftFace({ clock, elapsed, usual, short }: { clock: string; elapsed: number; usual: Usual; short: boolean }) {
  const say = (words: string) => (short ? upper(words) : `${clock} · ${words}`);
  const { words, part } = leftWords(elapsed, usual);
  // The words change as time goes by. The longest ones hold the width, so the tabs beside the pill never move.
  const room = [leftWords(0, usual).words, ...(part === null ? [] : ["less than 10 s left"])];
  return (
    <span class="rt-left">
      <span>{say(words)}</span>
      {room.map((w) => <span key={w} class="rt-room" aria-hidden="true">{say(w)}</span>)}
      {part !== null && <i class="rt-line" aria-hidden="true"><i style={{ transform: `scaleX(${part.toFixed(3)})` }} /></i>}
    </span>
  );
}
