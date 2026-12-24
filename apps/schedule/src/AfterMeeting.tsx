// The quiet line under a meeting that is over (followUp.ts, Labs): plan a follow-up, and send what came of it.
import { useId } from "preact/hooks";
import { Button } from "@mini/kit";

export function AfterMeeting({ onFollowUp, onSend }: { onFollowUp?: (() => void) | undefined; onSend?: (() => void) | undefined }) {
  const id = useId();
  if (!onFollowUp && !onSend) return null;
  return (
    <section class="who after-meeting" aria-labelledby={id}>
      <h3 class="lbl who-head" id={id}>After it</h3>
      <div class="talk-quiet">
        {onFollowUp && <Button type="button" size="sm" icon="cal" onClick={onFollowUp} title="Opens the New event form with the same people">Plan a follow-up</Button>}
        {onSend && <Button type="button" size="sm" kind="ghost" icon="send" onClick={onSend}>Send what came of it…</Button>}
      </div>
    </section>
  );
}
