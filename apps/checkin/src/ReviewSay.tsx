// Step 5 of the weekly review: a check-in made from it, posted only by pressing Post check-in, and a note only the person sees.
import { useEffect, useState } from "preact/hooks";
import { ErrorNote, Select, TextArea } from "@mini/kit";
import { healthLabel, type Health } from "./core";
import type { Words } from "./draftStep";
import { timeAgo } from "./recent";
import { redraft, type Review } from "./review";
import { Card } from "./reviewParts";

const BOXES = [["done", "Completed"], ["next", "Up next"], ["blockers", "Blockers"]] as const;
const HEALTHS: Health[] = ["on_track", "at_risk", "off_track"];

/** `who`: who can read it once it is posted, in a sentence. `held`: why it cannot be posted now. */
export function ReviewSay({ review, draft, who, held, error, onChange }: { review: Review; draft: Words & { health: Health }; who: string; held: string; error: string | null; onChange(patch: Partial<Review>): void }) {
  // Settled when the step opens: what the review says now, under what was typed here before.
  const [first] = useState(() => redraft(review, draft)), now = review.words ?? first, health = review.health ?? draft.health;
  useEffect(() => { onChange({ words: first, drafted: { done: draft.done, next: draft.next, blockers: draft.blockers } }); }, []);
  return <>
    <Card title="Your check-in" note={who}>
      {BOXES.map(([field, label]) => <TextArea key={field} label={label} value={now[field]} rows={Math.min(10, Math.max(2, now[field].split("\n").length))} placeholder={field === "blockers" ? "Nothing in the way" : undefined}
        onInput={text => onChange({ words: { ...now, [field]: text } })} />)}
      <Select<Health> label="Health" value={health} width={160} onChange={value => onChange({ health: value })} options={HEALTHS.map(value => ({ value, label: healthLabel(value) }))} />
      {review.postedAt !== undefined && <p class="rev-note">{`You posted a check-in from this review ${timeAgo(review.postedAt).toLowerCase()}. Posting again adds another one.`}</p>}
      {held && <p class="rev-problem" role="status">{held}</p>}
      <ErrorNote error={error} />
    </Card>
    <Card title="A note to yourself" note="Only you see this. It is never part of the check-in, and it opens your next review.">
      <TextArea ariaLabel="Your note" value={review.note} rows={3} placeholder="What would you do differently?" onInput={text => onChange({ note: text.slice(0, 5000) })} />
    </Card>
  </>;
}
