// Recall (Labs): the bar over the pages during a review. First the cue (your own words on the excerpt, else its chapter) and
// "Show"; the passage itself is covered on its page, so you recall it where you read it, with the page around it as the hint.
// Then the four grades, each saying when the excerpt comes back. Keys: Space shows, 1 to 4 rate, Escape ends.
import { Icon, Kbd, RollingNumber } from "@mini/kit";
import { GRADES } from "./recall";
import type { RecallApi } from "./useRecall";

export function RecallBar({ api }: { api: RecallApi }) {
  const r = api.round, e = api.current;
  if (!r || !e) return null;
  const at = Math.min(r.total, r.done + 1);
  return (
    <section class="recall-bar" aria-label="Review" data-shown={r.shown ? "" : undefined}>
      <div class="recall-head">
        <span class="recall-count"><RollingNumber value={at} /> of {r.total}</span>
        <span class="recall-progress" aria-hidden="true"><span style={{ width: `${Math.round((r.done / r.total) * 100)}%` }} /></span>
        <button type="button" class="tool plain" aria-label="End review" title="End review (Esc)" onClick={api.end}><Icon name="x" size={14} /></button>
      </div>
      {!r.shown ? (
        <div key={`ask/${e.id}`} class={`recall-ask${r.done > 0 ? " mini-settle-sm" : ""}`}>
          <p class="recall-cue"><span class="recall-q">What does the covered passage say?</span> {api.cue}</p>
          <button type="button" class="recall-show" onClick={api.show}>Show <Kbd>Space</Kbd></button>
        </div>
      ) : (
        <div key={`rate/${e.id}`} class="recall-rate mini-settle-sm">
          <blockquote class="recall-quote" aria-label="The passage" tabIndex={e.quote.length > 200 ? 0 : undefined /* long enough to scroll: the keyboard has to reach it */}>{e.quote}</blockquote>
          <fieldset class="recall-grades">
            <legend class="sr">How well did you recall it?</legend>
            {GRADES.map(({ grade, name }) => (
              <button key={grade} type="button" class="recall-grade" data-grade={grade} onClick={() => api.grade(grade)}
                aria-label={`${name}, back in ${api.words?.[grade] ?? ""}`}>
                <span class="recall-name">{name} <Kbd>{String(grade)}</Kbd></span>
                <span class="recall-when">{api.words?.[grade]}</span>
              </button>
            ))}
          </fieldset>
        </div>
      )}
    </section>
  );
}
