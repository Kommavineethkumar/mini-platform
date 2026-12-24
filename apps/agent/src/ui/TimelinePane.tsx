// The chat's timeline in the inspector: messages, runs, requests and questions, failures, checkpoints, branches and forks
// in time order, grouped by day. A row scrolls the thread to where it happened; a waiting request opens its review.
import { Button, Chip, EmptyPanel, Icon } from "@mini/kit";
import { useMemo } from "preact/hooks";
import type { StepCause } from "../core/observability";
import type { Controller, UiState } from "./controller";
import { openRun } from "./common";
import { scrollToItem } from "./scrollItem";
import { chatTimeline, dayLabel, waitingEvents, type TimelineKind } from "./timeline";

const ICON: Record<TimelineKind, string> = {
  message: "user", run: "agent", approval: "shield", question: "info", error: "warn", checkpoint: "history", branch: "branch", fork: "split", worktree: "folder", note: "note",
};

/** Why a step ran, when that is worth saying. A step your own message asked for says nothing: that is every other step. */
const CAUSE: Partial<Record<StepCause["kind"], string>> = {
  plan_step: "From the plan", goal_criterion: "For the goal", todo: "From the checklist", hook: "An automatic check", continuation: "Kept going", child: "From a sub-agent", schedule: "On schedule", resume: "Resumed",
};

export { REVEAL_ITEM, scrollToItem } from "./scrollItem";

function timelineScope(c: Controller): string {
  const scope = c.mini?.context;
  return JSON.stringify([scope?.account, scope?.org, scope?.workspace, scope?.project]);
}

export function TimelinePane({ c, s }: { c: Controller; s: UiState }) {
  const conv = s.conv;
  const events = useMemo(() => (conv ? chatTimeline(conv, s.runs) : []), [conv, s.runs]);
  if (!conv) return <EmptyPanel size="inline" icon={null} announce title="Open a chat to see its timeline." />;
  if (!events.length) return <EmptyPanel size="inline" icon={null} announce title="Nothing has happened in this chat yet." />;
  const scope = timelineScope(c);
  const waiting = waitingEvents(events);
  const target = (state: UiState) => {
    const run = conv.lastRunId ? state.runs[conv.lastRunId] : undefined;
    if (!run || run.conversationId !== conv.id || (run.status !== "waiting" && run.status !== "running")) return undefined;
    return run.steps.find((step) => step.status === "waiting" && step.request && step.virtual !== "ask")?.request;
  };
  const reviewId = target(s);
  const review = () => {
    const current = c.state.conv;
    if (reviewId && current?.id === conv.id && current.lastRunId === conv.lastRunId &&
        target(c.state) === reviewId && c.waitingRequest()?.request === reviewId) c.reviewWaitingRequest();
  };
  let day = "";
  const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return (
    <div class="ag-timeline">
      {waiting.length > 0 && (
        <div class="ag-timeline-needs" role="status">
          <Icon name="shield" size={13} />
          <span>{waiting.length === 1 ? "1 step needs you" : `${waiting.length} steps need you`}</span>
          <span style={{ flex: 1 }} />
          {reviewId && waiting.some((e) => e.kind === "approval") && <Button size="sm" kind="primary" onClick={review}>Review</Button>}
        </div>
      )}
      <ol class="ag-timeline-list" aria-label="What happened in this chat">
        {events.map((e) => {
          const d = dayLabel(e.at);
          const headline = d !== day ? ((day = d), <li class="ag-timeline-day" aria-hidden="true">{d}</li>) : null;
          return (
            <>
              {headline}
              <li key={e.id} class={`ag-timeline-ev k-${e.kind}${e.live ? " live" : ""}`}>
                <span class="ag-timeline-dot" aria-hidden="true"><Icon name={ICON[e.kind] as never} size={11} /></span>
                <button type="button" class="ag-timeline-body" disabled={!e.itemId && !e.runId}
                  onClick={() => {
                    const current = c.state.conv;
                    if (!current || current.id !== conv.id || timelineScope(c) !== scope) return;
                    // A rewind may have removed this turn before the open Timeline repaints.
                    if (e.itemId && !current.items.some((item) => item.id === e.itemId &&
                        (!e.runId || (item.kind === "run" && item.runId === e.runId)))) return;
                    if (!(e.itemId && scrollToItem(e.itemId)) && e.runId) openRun(c, e.runId);
                  }}>
                  <span class="l">{e.label}</span>
                  {e.cause && CAUSE[e.cause.kind] && <Chip title={e.cause.text}>{CAUSE[e.cause.kind]}</Chip>}
                  {e.detail && <span class="d muted">{e.detail}</span>}
                </button>
                <time class="muted" dateTime={new Date(e.at).toISOString()}>{time(e.at)}</time>
              </li>
            </>
          );
        })}
      </ol>
    </div>
  );
}
