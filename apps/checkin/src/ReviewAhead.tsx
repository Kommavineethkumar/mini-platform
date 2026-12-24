// Step 4 of the weekly review: the week ahead at a glance, and up to three things that matter most in it.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Field, Icon, IconButton, LinkButton } from "@mini/kit";
import { LineTasksSaid } from "./BlockerLines";
import { boardWords, lineKey } from "./blockerTasks";
import type { BoardTasks } from "./boardTasks";
import type { Entry } from "./checkinBody";
import { personal, type Context, type Task } from "./core";
import { dateWords, dayStart } from "./days";
import { useFocusNext } from "./keepFocus";
import { dayLoad, eventCount, MOST_PICKS, pickOf, pickTask, toPickFrom, weekday, type DayAhead, type Thing } from "./review";
import { Card } from "./reviewParts";
import type { Client } from "./service";
import { useLineTasks } from "./useLineTasks";

const OFFERED = 5, FULL_DAY = 480;
const entryOf = (text: string): Entry => ({ text, more: [], lines: [text] });
/** "Design review, Budget check and 2 more": enough of each name to know it by. */
const names = (titles: readonly string[], most = 3): string => {
  const more = titles.length - most, some = titles.slice(0, more === 1 ? most + 1 : most).map(t => (t.length > 44 ? `${t.slice(0, 43).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…` : t));
  return more > 1 ? `${some.join(", ")} and ${more} more` : some.join(", ");
};

export function ReviewAhead({ days, schedule, board, ahead, picks, now, ctx, client, fresh, onPicks }: {
  days: readonly DayAhead[]; schedule: boolean; board: BoardTasks | null; ahead: string; picks: readonly Thing[]; now: number; ctx: Context; client: Client; fresh: unknown; onPicks(picks: Thing[]): void;
}) {
  const lines = useLineTasks({ ctx, client, fresh, unfinished: true }), root = useRef<HTMLDivElement>(null), { focusOn } = useFocusNext(root);
  const [typed, setTyped] = useState(""), [all, setAll] = useState(false);
  const chosen = new Set(picks.map(p => p.task)), open = toPickFrom(board, ahead).filter(t => !chosen.has(t.id)), query = typed.trim().toLocaleLowerCase();
  const matches = query ? open.filter(t => t.title.toLocaleLowerCase().includes(query)) : open, offered = matches.slice(0, all ? 20 : OFFERED), full = picks.length >= MOST_PICKS;
  const add = (thing: Thing | null) => {
    if (!thing || full || picks.some(p => (p.task && p.task === thing.task) || (!p.task && lineKey(p.text) === lineKey(thing.text)))) { setTyped(""); return; }
    // The list and not a button in it: the Enter that added the third one would press that button too.
    focusOn(picks.length + 1 >= MOST_PICKS ? ".rev-picks" : ".rev-pick-field input", true);
    setTyped(""); setAll(false);
    onPicks([...picks, thing]);
  };
  // What was typed and is a task now, made here or by that name already, follows its task from then on.
  const found = picks.map(p => (p.task ? undefined : lines.taskOf(entryOf(p.text)))).join("|");
  useEffect(() => {
    if (!found.replaceAll("|", "")) return;
    const ids = found.split("|");
    onPicks(picks.map((p, i) => (p.task || !ids[i] ? p : { text: p.text, task: ids[i] })));
  }, [found]);
  const typedOnes = picks.some(p => !p.task) && lines.board;
  return <div ref={root} class="rev-stack">
    {days.some(d => eventCount(d) || d.due.length) && <Card title={schedule ? "Day by day" : "What is due"}>
      <ul class="rev-days">{days.map(d => <li key={d.day} data-open={eventCount(d) || d.due.length ? undefined : ""}>
        <span class="rev-day"><strong>{weekday(d.day, true)}</strong> {dateWords(dayStart(d.day), dayStart(d.day))}</span>
        <span class="rev-day-what"><span class="rev-day-load">{dayLoad(d, schedule)}</span>
          {d.events.length > 0 && <span class="rev-note">{names(d.events.map(e => e.title))}</span>}
          {d.due.length > 0 && <span class="rev-note">{`Due: ${names(d.due.map(t => t.title))}`}</span>}</span>
        {schedule && d.minutes > 0 && <span class="rev-bar" aria-hidden="true"><i style={{ inlineSize: `${Math.min(100, Math.round((d.minutes / FULL_DAY) * 100))}%` }} /></span>}
      </li>)}</ul>
    </Card>}
    <Card title="What matters most" note={full ? "These three stand at the top of Check-ins until the week is over." : "Pick up to three things. They stand at the top of Check-ins until the week is over."}>
      {picks.length > 0 && <ol class="rev-picks" tabIndex={-1} aria-label="What you picked">{picks.map((p, i) => {
        const doing = !p.task && lines.doing[lineKey(p.text)];
        return <li key={p.task ?? p.text}>
          <span class="rev-nth" aria-hidden="true">{i + 1}</span><span class="rev-text" dir="auto">{p.text}</span>
          {!p.task && lines.board && <LinkButton busy={!!doing} label={`Make it a task: ${p.text}`} onClick={() => { if (!doing) void lines.make([entryOf(p.text)], () => ({ assignee: "me" })); }}>{doing === "asking" ? "Waiting for your OK…" : doing ? "Making the task…" : "Make it a task"}</LinkButton>}
          <IconButton icon="x" label={`Take out: ${p.text}`} onClick={() => { focusOn(".rev-pick-field input", true); onPicks(picks.filter(x => x !== p)); }} />
        </li>;
      })}</ol>}
      {!full && <div class="rev-pick-field"><Field ariaLabel="Something that matters next week" placeholder={open.length ? "Type one, or press a task below" : "Type one and press Enter"} value={typed} onInput={setTyped} onEnter={() => add(pickOf(typed, open))}
        trailing={typed.trim() ? <IconButton icon="plus" label="Add it" onClick={() => add(pickOf(typed, open))} /> : undefined} /></div>}
      {!full && offered.length > 0 && <ul class="rev-offers" aria-label="Your open tasks">{offered.map(t => <li key={t.id}><Offer task={t} now={now} onClick={() => add(pickTask(t))} /></li>)}</ul>}
      {!full && matches.length > OFFERED && <Button size="sm" kind="ghost" class="lab-fold" expanded={all} onClick={() => setAll(v => !v)}>{all ? "Show fewer" : `Show ${Math.min(20, matches.length) - OFFERED} more`}</Button>}
      <LineTasksSaid lines={lines} />
      {typedOnes && !personal(ctx) && <p class="rev-note">{boardWords({ personal: false, project: !!ctx.project, name: typedOnes.name })} Until then only you see it.</p>}
    </Card>
  </div>;
}

const Offer = ({ task, now, onClick }: { task: Task; now: number; onClick(): void }) => <button type="button" class="standing-row rev-offer" aria-label={`Pick: ${task.title}`} onClick={onClick}>
  <Icon name="plus" size={14} color="var(--muted)" /><span class="rev-text" dir="auto">{task.title}</span>{task.due && <span class="rev-note">{`due ${dateWords(dayStart(task.due), now)}`}</span>}
</button>;
