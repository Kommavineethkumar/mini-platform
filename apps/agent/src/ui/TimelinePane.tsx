// The chat's timeline in the inspector: messages, runs, requests and questions, failures, checkpoints, branches and forks
// in time order, grouped by day. A row scrolls the thread to where it happened; a waiting request opens its review.
import { Button, Icon } from "@mini/kit";
import { useMemo } from "preact/hooks";
import type { Controller, UiState } from "./controller";
import { openRun } from "./common";
import { chatTimeline, dayLabel, waitingEvents, type TimelineKind } from "./timeline";

const ICON: Record<TimelineKind, string> = {
  message: "user", run: "agent", approval: "shield", question: "info", error: "warn", checkpoint: "history", branch: "branch", fork: "split", worktree: "folder", note: "note",
};

/** Scroll the thread to an item (`data-item` on its row, see Chat.tsx). */
export function scrollToItem(itemId: string): boolean {
  const el = document.querySelector(`[data-item="${CSS.escape(itemId)}"]`) as HTMLElement | null;
  const target = (el && (el.firstElementChild as HTMLElement | null)) ?? el;
  if (!target) return false;
  target.scrollIntoView({ block: "center", behavior: "smooth" });
  target.classList.add("ag-flash");
  setTimeout(() => target.classList.remove("ag-flash"), 1200);
  return true;
}

export function TimelinePane({ c, s }: { c: Controller; s: UiState }) {
  const conv = s.conv;
  const events = useMemo(() => (conv ? chatTimeline(conv, s.runs) : []), [conv, s.runs]);
  if (!conv) return <div class="muted" role="status">Open a chat to see its timeline.</div>;
  if (!events.length) return <div class="muted" role="status">Nothing has happened in this chat yet.</div>;
  const waiting = waitingEvents(events);
  let day = "";
  const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return (
    <div class="ag-timeline">
      {waiting.length > 0 && (
        <div class="ag-timeline-needs" role="status">
          <Icon name="shield" size={13} />
          <span>{waiting.length === 1 ? "1 step needs you" : `${waiting.length} steps need you`}</span>
          <span style={{ flex: 1 }} />
          {waiting.some((e) => e.kind === "approval") && <Button size="sm" kind="primary" onClick={() => c.reviewWaitingRequest()}>Review</Button>}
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
                  onClick={() => { if (!(e.itemId && scrollToItem(e.itemId)) && e.runId) openRun(c, e.runId); }}>
                  <span class="l">{e.label}</span>
                  {e.cause && <span class="pill" title={[e.cause.ref, e.cause.text].filter(Boolean).join(": ") || e.cause.kind}>{e.cause.kind.replace(/_/g, " ")}</span>}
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
