// The mark over a session that is being recorded: that it is, for how long, and the way to stop.
import { Button } from "@mini/kit";
import { clock, spoken } from "./words";

export function RecordingMark({ seconds, onStop }: { seconds: number; onStop: () => void }) {
  return (
    <div class="rec-mark">
      <span class="rec-dot" aria-hidden="true" />
      <span role="status">Recording</span>
      <span class="rec-time" role="timer" aria-label={`Recording for ${spoken(seconds)}`}>{clock(seconds)}</span>
      <Button size="sm" kind="ghost" icon="stop" label="Stop recording" onClick={onStop}>Stop</Button>
    </div>
  );
}
/** On its tab. */
export const TabRecording = () => <span class="trec" role="img" aria-label="Recording" title="Recording"><span class="rec-dot" /><span class="trec-word" aria-hidden="true">Rec</span></span>;
