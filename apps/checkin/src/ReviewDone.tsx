// Step 1 of the weekly review: what got done. A few large numbers, the finished tasks to star, a line of the person's own, where
// the focus went and what was held. What was picked last time opens it.
import { useState } from "preact/hooks";
import { Button, Field, Icon } from "@mini/kit";
import type { Task } from "./core";
import type { BoardTasks } from "./boardTasks";
import { BECAME, becameOf, heldWords, recapWords, type Happening, type Review, type TimeOn } from "./review";
import { Card } from "./reviewParts";
import { lengthWords } from "./yourDay";

const FOLD = 8, TIME_FOLD = 5;

export function ReviewDone({ review, last, board, finished, time, held, onChange }: { review: Review; last: Review | null; board: BoardTasks | null; finished: readonly Task[]; time: readonly TimeOn[]; held: readonly Happening[]; onChange(patch: Partial<Review>): void }) {
  const [all, setAll] = useState(false), shown = all ? finished : finished.slice(0, FOLD);
  const minutes = time.reduce((n, t) => n + t.minutes, 0), most = time[0]?.minutes ?? 0, star = new Set(review.starred);
  const figures = [
    ...(finished.length ? [{ n: String(finished.length), of: finished.length === 1 ? "task finished" : "tasks finished" }] : []),
    ...(minutes >= 1 ? [{ n: lengthWords(minutes), of: "focused" }] : []),
    ...(held.length ? [{ n: String(held.length), of: held.some(h => h.unnamed) ? held.length === 1 ? "event held" : "events held" : held.length === 1 ? "meeting held" : "meetings held" }] : []),
  ];
  return <>
    {figures.length > 0 && <ul class="rev-figures">{figures.map(f => <li key={f.of}><strong>{f.n.split(" ").map((part, i) => (/\d/.test(part) ? `${i ? " " : ""}${part}` : <small key={i}>{` ${part}`}</small>))}</strong> <span>{f.of}</span></li>)}</ul>}
    {last && (last.picks.length > 0 || last.note.trim()) && <Card title={last.picks.length ? recapWords(last, review.week, board) : "A note from your last review"}>
      {last.picks.length > 0 && <ul class="rev-rows">{last.picks.map(p => {
        const became = becameOf(p, last.week, board);
        return <li key={p.task ?? p.text} class="rev-row"><span class="rev-text">{p.text}</span>{became && <span class="rev-became" data-became={became}>{became === "done" && <Icon name="check" size={14} />}{BECAME[became].replace(/^./, c => c.toUpperCase())}</span>}</li>;
      })}</ul>}
      {last.note.trim() && <blockquote class="rev-quote"><span class="rev-note">You wrote to yourself</span>{last.note.trim()}</blockquote>}
    </Card>}
    <Card title={finished.length ? "Finished" : "Something that got done"} note={finished.length > 1 ? "Star what matters. It comes first in your check-in." : undefined}>
      {finished.length > 0 && <ul class="rev-rows">{shown.map(t => <li key={t.id} class="rev-row">
        <span class="rev-text">{t.title}</span>
        <button type="button" class="ib rev-star" aria-pressed={star.has(t.id)} aria-label={`Star: ${t.title}`} title={star.has(t.id) ? "Starred" : "Star"}
          onClick={() => onChange({ starred: star.has(t.id) ? review.starred.filter(s => s !== t.id) : [...review.starred, t.id] })}><Icon name="star" size={16} /></button>
      </li>)}</ul>}
      {finished.length > FOLD && <Button size="sm" kind="ghost" class="lab-fold" expanded={all} onClick={() => setAll(v => !v)}>{all ? "Show fewer" : `Show all ${finished.length}`}</Button>}
      <Field ariaLabel="Something else that got done" placeholder={finished.length ? "Add something the list does not show" : "Write it in your own words"} value={review.line} onInput={text => onChange({ line: text.slice(0, 500) })} />
    </Card>
    {time.length > 0 && <Card title="Where your focus went">
      <ul class="rev-rows">{time.slice(0, TIME_FOLD).map(t => <li key={t.key} class="rev-row rev-time"><span class="rev-text">{t.title}</span><span class="rev-num">{lengthWords(t.minutes)}</span>
        <span class="rev-bar" aria-hidden="true"><i style={{ inlineSize: `${Math.max(2, Math.round((t.minutes / most) * 100))}%` }} /></span></li>)}</ul>
      {time.length > TIME_FOLD && <p class="rev-note">{`And ${lengthWords(time.slice(TIME_FOLD).reduce((n, t) => n + t.minutes, 0))} on ${time.length - TIME_FOLD} more.`}</p>}
    </Card>}
    {held.some(h => !h.unnamed) && <Card title={held.some(h => h.unnamed) ? "On your Schedule" : "Meetings"}><p class="rev-text">{heldWords(held)}</p></Card>}
  </>;
}
