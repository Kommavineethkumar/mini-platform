// "Catch up on meetings" (catchUp.ts, Labs): the last two weeks as one list to read, the latest meeting first.
import { useId, useState } from "preact/hooks";
import { Button, Dialog, EmptyPanel, Icon, Pill, Segmented, Spinner } from "@mini/kit";
import { dueSaid } from "./cameOfIt";
import { showCaught, type CatchView, type Caught } from "./catchUp";
import type { Occurrence, Person } from "./model";

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });

export function CatchUpDialog({ list, state, me, onRetry, onOpenEvent, onClose }: {
  list: readonly Caught[]; state: "opening" | "failed" | "ready"; me: Person; onRetry: () => void; onOpenEvent: (o: Occurrence) => void; onClose: () => void;
}) {
  const id = useId(), fresh = showCaught(list, "fresh").length, missed = showCaught(list, "missed").length;
  const [picked, setPicked] = useState<CatchView>("all");
  // Only what there is can be picked, and a choice that emptied meanwhile falls back.
  const views = [{ value: "all" as const, label: "All" }, ...(fresh > 0 ? [{ value: "fresh" as const, label: "New to you" }] : []), ...(missed > 0 ? [{ value: "missed" as const, label: "You missed" }] : [])];
  const view = views.some((v) => v.value === picked) ? picked : "all", shown = showCaught(list, view);
  return (
    <Dialog title="Catch up on meetings" sub="What came of yours in the last two weeks" width={520} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
      <div class="catch-up">
        {state === "failed" ? <><p class="who-say" role="status">What came of your meetings could not be loaded.</p><Button size="sm" onClick={onRetry}>Try again</Button></>
          : state === "opening" ? <p class="who-say" role="status"><Spinner /> Reading what came of your meetings…</p>
          : list.length === 0 ? <EmptyPanel size="compact" icon={null} title="Nothing was written down lately." body="Decisions and next steps from your meetings come here." />
          : <>
            {views.length > 1 && <Segmented kind="choice" label="Which meetings" value={view} items={views} onChange={setPicked} />}
            <ol class="cu-list">
              {shown.map(({ occ, decided, steps, missed: gone, fresh: isNew }) => (
                <li key={occ.id} class="cu-meeting" aria-labelledby={`${id}-${occ.id}`}>
                  <div class="cu-head">
                    <h3 class="cu-title" id={`${id}-${occ.id}`}><bdi>{occ.value.title}</bdi> <span class="cu-day">{dayFmt.format(occ.value.start)}</span></h3>
                    {isNew && <Pill kind="ok">New</Pill>}
                    {gone && <Pill>You missed it</Pill>}
                    <Button size="sm" kind="ghost" label={`Open ${occ.value.title}, ${dayFmt.format(occ.value.start)}`} onClick={() => onOpenEvent(occ)}>Open</Button>
                  </div>
                  <ul class="ear-lines">
                    {decided.map((d) => <li key={d.id} class="ear-line"><span class="ear-mark"><Icon name="check" size={12} /></span><span class="ear-words"><span class="sr-only">Decided: </span><bdi>{d.text}</bdi>{d.about && <span class="ear-of">On “<bdi>{d.about}</bdi>”</span>}</span></li>)}
                    {steps.map((s) => <li key={s.id} class="ear-line"><span class="ear-mark"><Icon name={s.done ? "check" : "right"} size={12} /></span><span class="ear-words"><span class="sr-only">Next step: </span><bdi>{s.text}</bdi><span class="ear-of"><bdi>{s.who.id === me.id ? "You" : s.who.name}</bdi>{s.done ? ", done" : s.due ? `, by ${dueSaid(s.due)}` : ""}</span></span></li>)}
                  </ul>
                </li>
              ))}
            </ol>
          </>}
      </div>
    </Dialog>
  );
}
