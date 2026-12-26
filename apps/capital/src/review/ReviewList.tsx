// The reviews written so far, the latest first: each with its week, and the first thing it says.
import { Button, Icon } from "@mini/kit";
import { useState } from "preact/hooks";
import { ANSWERS, rangeWords, type Review } from "./reviewModel";

/** Rows shown before "Show all". One more than that is shown too: a button for a single row saves nothing. */
const FIRST = 4;
/** What a row says of a review: the change the person wanted, else the first answer with words. */
const gist = (r: Review): string => (r.change || ANSWERS.map(a => r[a]).find(w => w.trim()) || "").replace(/\s+/g, " ").trim();

export function ReviewList({ title, reviews, today, onOpen, onNew }: { title: string; reviews: Review[]; today: string; onOpen: (from: string) => void; /** Starts one, where the list is the way in. */ onNew?: () => void }) {
  const [all, setAll] = useState(false), shown = all || reviews.length <= FIRST + 1 ? reviews : reviews.slice(0, FIRST);
  if (!reviews.length && !onNew) return null;
  return <section class="rv-list" aria-label={title}>
    <div class="card-head"><h2>{title}</h2>{onNew && <Button size="sm" onClick={onNew}>Review a week</Button>}</div>
    {!reviews.length && <p class="quiet">Look back on a week, and the review is kept here to read again.</p>}
    {reviews.length > 0 && <ul>{shown.map(r => <li key={r.id}><button type="button" class="rv-open" onClick={() => onOpen(r.id)}>
      <span class="rv-when">{rangeWords(r.id, today)}</span>
      <span class="rv-gist" dir="auto">{gist(r) || "No words written"}</span>
      {!r.finishedAt && <span class="rv-tag">Not finished</span>}
      <Icon name="right" size={14}/>
    </button></li>)}</ul>}
    {reviews.length > FIRST + 1 && <button type="button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${reviews.length}`}</button>}
  </section>;
}
