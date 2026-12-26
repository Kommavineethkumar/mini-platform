// What happened while the person was away, on one card over the list: how much, what went wrong, and the few jobs to read first.
import { Button, Icon, IconButton, Pill } from "@mini/kit";
import type { ActivityEvent } from "@mini/types";
import { actorIcon, actorLabel, type AppNames } from "../common/actors";
import { appWords } from "../../state/askWords";
import { clock, dayHeading, fullTime, plural } from "../common/format";
import { AppIcon } from "../common/ui";
import { storyTitle } from "./ByTask";
import type { News } from "./seen";
import type { RunMark, Story } from "./stories";
import { outcomeWords } from "./stories";
import "./catchUp.css";

export interface CatchUpCardProps { news: News; names: AppNames; marks: ReadonlyMap<string, RunMark>; line: (e: ActivityEvent) => string; only: boolean; onOnly: (on: boolean) => void; onJob: (s: Story) => void }

export function CatchUpCard({ news, names, marks, line, only, onOnly, onJob }: CatchUpCardProps) {
  const { sum, left } = news;
  if (!sum || left === undefined) return null;
  const day = dayHeading(left), when = day === "Today" ? clock(left) : `${day === "Yesterday" ? "yesterday" : day}, ${clock(left)}`;
  const facts = [
    ...(sum.tasks ? [plural(sum.tasks, "agent task")] : []),
    ...(sum.others ? [plural(sum.others, sum.tasks ? "other job" : "job")] : []),
  ];
  return (
    <section class="card act-catch" aria-label="Since you last looked">
      <div class="act-catch-h">
        <span class="act-catch-ic" aria-hidden="true"><Icon name="history" size={16} /></span>
        <div class="act-catch-t">
          <h2>Since you last looked</h2>
          <p class="muted" title={fullTime(left)}>You were here {day === "Today" ? "at " : ""}{when}. <span class="num">{sum.total.toLocaleString()}{news.capped ? "+" : ""}</span> {sum.total === 1 ? "thing" : "things"} happened without you{facts.length ? `: ${facts.join(" and ")}` : ""}.</p>
        </div>
        <span class="act-catch-end">
          {sum.failed > 0 && <Pill kind="danger">{sum.failed} did not work</Pill>}
          {sum.denied > 0 && <Pill kind="warn">{sum.denied} not allowed</Pill>}
          {!sum.failed && !sum.denied && <Pill kind="ok" icon="check">All went well</Pill>}
          <IconButton icon="x" label="Close, I have seen these" onClick={news.done} />
        </span>
      </div>
      <ul>
        {sum.leads.map((s) => {
          const first = s.events[0] as ActivityEvent, agent = s.actor.kind === "agent" || s.actor.kind === "external", app = s.appId ?? s.apps[0];
          const title = s.events.length > 1 || s.task ? storyTitle(s, names, marks) : line(first);
          const bad = outcomeWords(s.counts).filter((o) => o.tone !== "asked");
          return (
            <li key={s.task ?? first.id}>
              <button type="button" class="act-lead" onClick={() => onJob(s)}>
                <span class="act-lead-ic" data-agent={agent ? "" : undefined} aria-hidden="true">{!agent && app ? <AppIcon appId={app} name={names[app] ?? appWords(app)} size={24} /> : <Icon name={actorIcon(s.actor)} size={14} />}</span>
                <span class="act-lead-t"><span class="act-lead-n" title={title}>{title}</span><span class="muted">{[agent ? actorLabel(s.actor, names) : app ? names[app] ?? appWords(app) : "Mini", s.events.length > 1 ? plural(s.events.length, "step") : undefined].filter(Boolean).join(" · ")}</span></span>
                {bad.length > 0 && <span class="act-lead-bad" data-tone={bad[0]?.tone}>{bad.map((o) => o.text).join(", ")}</span>}
                <span class="num muted act-lead-w" title={fullTime(s.to)}>{dayHeading(s.to) === "Today" ? clock(s.to) : `${dayHeading(s.to)} ${clock(s.to)}`}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div class="act-catch-f">
        <Button size="sm" pressed={only} onClick={() => onOnly(!only)}>{only ? "Show everything" : "Show only what is new"}</Button>
        {sum.more > 0 && <span class="muted">{plural(sum.more, "more job")} in the list below</span>}
      </div>
    </section>
  );
}
