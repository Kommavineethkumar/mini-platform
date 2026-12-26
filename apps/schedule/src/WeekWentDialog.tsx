// "Where the week went" (Labs, weekWent.ts): a few sentences about the hours of the week shown, and what took the most of them.
// Nothing is kept or sent; "Copy as text" puts what is shown on the clipboard.
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Spinner } from "@mini/kit";
import { copyText } from "@mini/kit/src/copyText";
import { addDays, expandEvents, type Occurrence, type Person, type Stored } from "./model";
import { weekWords } from "./repeatWeek";
import type { OnlyMeRead } from "./shareFree";
import { lineSaid, restSaid, weekWent, wentGoesBy, wentSaid, wentText, type AnswersRead, type WeekState } from "./weekWent";
import type { WorkHours } from "./workHours";
import { LabelWeek } from "./LabelWeek";
import type { Labels } from "./useLabels";

const SUB: Record<WeekState, string> = { over: "", now: ", so far", ahead: ", still ahead" };

export interface WeekWentProps {
  stored: Stored[];
  me: Person;
  /** The first day of the week shown. */
  week: number;
  ready: boolean;
  onlyMe: OnlyMeRead;
  /** "opening" while this person's answers are still being read. */
  answers: AnswersRead | "opening";
  declined: (o: Occurrence) => boolean;
  offline: boolean;
  now: number;
  hour12: boolean;
  /** The person's own labels: the hours by label, and the goals for them. */
  labels?: Labels | undefined;
  /** The person's own working hours (workHours.ts), and the same in words. */
  hours?: WorkHours | undefined;
  hoursWords?: string | undefined;
  onClose: () => void;
}

export function WeekWentDialog({ stored, me, week, ready, onlyMe, answers, declined, offline, now, hour12, hours, hoursWords, labels, onClose }: WeekWentProps) {
  const [copied, setCopied] = useState<{ text: string; ok: boolean } | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const listName = useId();
  const occurrences = useMemo(() => expandEvents(stored, { start: addDays(week, -7), end: addDays(week, 7) }), [stored, week]);
  const w = weekWent({ occurrences, week, me: onlyMe === "none" ? null : me, declined, now, hours });
  const read = ready && onlyMe !== "opening" && answers !== "opening";
  const said = wentSaid(w, now, hour12);
  const goesBy = wentGoesBy(w, { onlyMe, answers: answers === "opening" ? "none" : answers, offline, week, now, hour12, own: hoursWords });
  const title = `${weekWords(week, now)}${SUB[w.state]}`;
  const text = wentText({ title: `Where the week went: ${title}`, said, w, goesBy });
  const most = w.lines[0]?.ms ?? 0;
  const copy = async () => {
    const ok = await copyText(text, () => alive.current);
    if (alive.current) setCopied({ text, ok });
  };
  // The minute can move on while this is open: then what was copied is no longer what is shown, but it was copied.
  const copySaid = copied === null ? null : copied.ok ? "Copied." : "Mini could not copy it here.";

  return (
    <Dialog title="Where the week went" sub={title} width={460} onClose={onClose}
      footer={<>
        <span class="grow share-said" role="status">{copySaid}</span>
        <Button icon="copy" disabled={!read} onClick={() => void copy()}>Copy as text</Button>
        <Button kind="primary" onClick={onClose}>Close</Button>
      </>}
    >
      <div class="week-went">
        {!read ? <p class="went-by" role="status"><Spinner /> Reading your events…</p> : <>
          <div class="went-said">{said.map((s, i) => <p key={i}>{s}</p>)}</div>
          {labels && <LabelWeek labels={labels} state={w.state} until={w.until} occurrences={occurrences} week={week} me={onlyMe === "none" ? null : me} declined={declined} hours={hours} />}
          {w.lines.length > 0 && (
            <section aria-labelledby={listName}>
              <h3 class="lbl" id={listName}>What took the most time</h3>
              <ol class="went-lines">
                {w.lines.map((l) => (
                  <li key={l.title}>
                    <span class="went-title">{l.title}</span> <span class="went-long">{lineSaid(l)}</span>
                    <span class="went-bar" aria-hidden="true"><span class="went-fill" style={{ transform: `scaleX(${most > 0 ? l.ms / most : 0})` }} /></span>
                  </li>
                ))}
                {w.rest.titles > 0 && <li class="went-rest">{restSaid(w.rest)}</li>}
              </ol>
            </section>
          )}
          <p class="went-by">{goesBy}{w.ownCounted ? " The copied text names your Only me events too." : ""}{labels?.kept.labels.length ? " It leaves out your labels." : ""}</p>
        </>}
      </div>
    </Dialog>
  );
}
