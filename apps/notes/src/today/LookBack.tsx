// The look back over a week or a month in the Journal: what was written, how the days were, what was done and what is still open.
import { useState } from "preact/hooks";
import { Button, IconButton, Segmented } from "@mini/kit";
import { LEVEL_WORDS, wrote, type Day } from "./days";
import { count, lookBack, lookBackNote, spanName, stepSpan, type Span } from "./lookback";
import { dateOf, dayTitle } from "./model";
import { MoodFace } from "./MoodFace";

const OPEN_MOST = 8;

export function LookBackView({ days, day, today, first, saved, onDay, onPick, onSave }: {
  days: ReadonlyMap<string, Day>; /** A day in the week or month looked at. */ day: string; today: string; first: number;
  /** Whether a note of this name is there already. */
  saved: (title: string) => boolean;
  onDay: (day: string) => void; /** Look at one day in the month. */ onPick: (day: string) => void;
  onSave: (title: string, text: string) => Promise<void>;
}) {
  const [span, setSpan] = useState<Span>("week");
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const l = lookBack(span, day, first, days), name = spanName(span, day, first), next = stepSpan(span, day, 1);
  const last = l.days[l.days.length - 1] ?? day, most = Math.max(1, ...l.written.map((d) => d.words));
  const title = `Look back: ${name}`, had = saved(title);
  const open = all ? l.open : l.open.slice(0, OPEN_MOST);
  return (
    <div class="look">
      <div class="journal-head">
        <h3 aria-live="polite">{name}</h3>
        <Segmented kind="choice" label="Look back over" items={[{ value: "week", label: "Week" }, { value: "month", label: "Month" }]} value={span} onChange={setSpan} />
        <span class="journal-steps">
          <IconButton icon="left" label={`Previous ${span}`} onClick={() => onDay(stepSpan(span, day, -1))} />
          <IconButton icon="right" label={`Next ${span}`} disabled={last >= today} onClick={() => onDay(next > today ? today : next)} />
        </span>
      </div>

      <div class="look-bars" data-span={span} role="img" aria-label={`Words on each day. ${l.written.length ? l.written.map((d) => `${dateOf(d.day).toLocaleDateString(undefined, { weekday: "long", day: "numeric" })}: ${count(d.words, "word")}${d.mood ? `, ${d.mood}` : ""}`).join(". ") : "Nothing written"}.`}>
        {l.days.map((d) => {
          const e = days.get(d), on = dateOf(d);
          return (
            <span key={d} class="look-bar" data-today={d === today ? "" : undefined} title={`${dayTitle(d)}: ${wrote(e) ? count(e.words, "word") : LEVEL_WORDS[0].toLowerCase()}${e?.mood ? `, ${e.mood}` : ""}`}>
              <span class="look-mood">{e?.mood && <MoodFace mood={e.mood} size={span === "week" ? 22 : 14} />}</span>
              <span class="look-col"><i style={{ height: `${e?.words ? Math.max(6, Math.round((e.words / most) * 100)) : 0}%` }} /></span>
              <b>{span === "week" ? on.toLocaleDateString(undefined, { weekday: "short" }) : on.getDate() % 5 === 0 || on.getDate() === 1 ? on.getDate() : " "}</b>
            </span>
          );
        })}
      </div>

      {l.written.length === 0 ? <p class="journal-none">Nothing is written in this {span}.</p> : <>
        <dl class="look-facts">
          <div><dt>Days written</dt><dd>{l.written.length} <small>of {l.days.length}</small></dd></div>
          <div><dt>Words</dt><dd>{l.sum.words.toLocaleString("en-US")}</dd></div>
          {l.done > 0 && <div><dt>To-dos done</dt><dd>{l.done}</dd></div>}
          {l.sum.moods.length > 0 && <div><dt>Moods</dt><dd class="look-moods">{l.sum.moods.map((m) => <span key={m.mood}><MoodFace mood={m.mood} size={18} />{m.mood}<small>{m.days}</small></span>)}</dd></div>}
        </dl>
        <section aria-labelledby="look-days">
          <h4 id="look-days">Day by day</h4>
          <ul class="journal-list">
            {l.written.map((d) => (
              <li key={d.day}><button type="button" class="journal-entry" onClick={() => onPick(d.day)}>
                <span class="journal-when">{d.mood && <MoodFace mood={d.mood} size={16} />}<b>{dateOf(d.day).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" })}</b>{d === l.most && <span>The most words</span>}</span>
                <span class="journal-opening" dir="auto">{d.opening || d.moodWords || d.mood}</span>
              </button></li>
            ))}
          </ul>
        </section>
        {l.open.length > 0 && (
          <section aria-labelledby="look-open">
            <h4 id="look-open">Still open</h4>
            <ul class="look-open">{open.map((o, i) => <li key={`${o.day.id}:${i}`}><span dir="auto">{o.words}</span><button type="button" onClick={() => onPick(o.day.day)}>{dateOf(o.day.day).toLocaleDateString(undefined, { weekday: "short", day: "numeric" })}</button></li>)}</ul>
            {l.open.length > open.length && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>Show {l.open.length - open.length} more</Button>}
          </section>
        )}
        {l.tags.length > 0 && <section aria-labelledby="look-tags"><h4 id="look-tags">Tags</h4><p class="look-tags">{l.tags.map((t) => <span key={t.tag} class="chip">#{t.tag} {t.count > 1 ? <small>{t.count}</small> : null}</span>)}</p></section>}
        <div class="look-foot">
          <Button kind="primary" busy={busy} disabled={busy} onClick={() => { setBusy(true); void onSave(title, lookBackNote(title, l)).finally(() => setBusy(false)); }}>{had ? "Open the saved note" : "Save as a note"}</Button>
          <span>Counted on this device from your day notes.</span>
        </div>
      </>}
    </div>
  );
}
