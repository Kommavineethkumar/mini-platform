// Dot vote (Labs): the note at the top of the board while a vote runs. It says who started it, how many dots I have
// left (or, once shown, that the votes are in), how many people have voted, and offers the starter Show votes and End;
// everyone else can take their dots back with Clear. Everything comes from what the app hands it; it keeps nothing.
import { useLeaving } from "@mini/kit";
import type { Running } from "./vote";
import { voteWords } from "./vote";

export interface VotePillProps {
  run: Running;
  /** How many dots I have given. */
  mine: number;
  /** How many people have given at least one dot. */
  voted: number;
  onShow(): void;
  onEnd(): void;
  onClear(): void;
}

export function VotePill({ run, mine, voted, onShow, onEnd, onClear }: VotePillProps) {
  const leaves = useLeaving<HTMLDivElement>();
  const title = run.shown ? "Votes shown" : run.mine ? "Your dot vote" : `${run.who}'s dot vote`;
  return (
    <div ref={leaves} class="vote-pill" data-shown={run.shown ? "" : undefined}>
      <span class="vote-dot" data-peer-hue={run.hue % 8} aria-hidden="true" />
      <span class="vote-title">{title}</span>
      <span class="vote-words">{run.shown ? voteWords(run, mine, voted) : `Click a note to give it a dot. ${voteWords(run, mine, voted)}`}</span>
      {!run.mine && !run.shown && mine > 0 ? <button type="button" class="vote-btn" onClick={onClear} title="Take back all your dots">Clear</button> : null}
      {run.mine && !run.shown ? <button type="button" class="vote-btn vote-show" onClick={onShow} title="Show everyone's dots">Show votes</button> : null}
      {run.mine ? <button type="button" class="vote-btn" onClick={onEnd} aria-label="End the vote" title="End the vote for everyone">End</button> : null}
    </div>
  );
}
