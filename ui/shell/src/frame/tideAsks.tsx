// Requests in the tide (command.html#tide: "A request that needs your OK is different: it can never be swiped away. It
// shows the four-cell card and can only be answered or snoozed, with its wait shown"; CRITIQUE.md's note that the tide
// mock let "Release bot needs OK" be swiped to Done). Until now the tide line (Missed notices) held only notices that ran
// out, and requests never collected in it. With Tide and Missed notices on, every request still waiting for the person
// now sits at the top of the tide's tray in its own group, and the line rises to its full height while one waits
// (urgency is height). A request row is never swiped, never marked Done or Keep, never cleared by Clear all and never
// timed: it leaves the tide only when the host says it is no longer waiting (answered here or elsewhere, or lapsed).
//
// Each row says who asks, how long it has waited and, once that is near, when it expires. It shows the card's four cells
// and offers Deny and Approve in place only by the island card's rule (frame/tideIsland.tsx, the toast's own rule: every
// cell known, risk below high, a once card that is not a question, install or update, and nobody else looking), with the
// same click guard and the same read again at the press; otherwise it offers Review (or Answer for a question), which
// opens the full card. Under "Requests wait for an answer" (labs.tidesnooze) it also offers Snooze, which only takes the
// request's toast away for a while, as everywhere else; the row stays. While someone else may be looking (Glance-safe)
// a row says only who is asking and offers Review. Nothing here answers, hides, snoozes or times a request by itself.
import { askedIn, inWords } from "../state/askedIn";
import { agentAskerName } from "../state/requestLapsed";
import type { ApprovalRequest } from "@mini/types";
import { Button, Icon } from "@mini/kit";
import { glanceRequest } from "../state/glanceSafe";
import { glanceAudience } from "../state/glanceSafeStore";
import { labTide, labTideSnooze } from "../state/labSignals";
import { expiryText, snoozeLabel, snoozeRequest, snoozeState, waitText } from "../state/requestSnooze";
import { getPages } from "../state/pages";
import { appWords, askSentence, askingApp } from "../state/askWords";
import { livePending, navigate, reviewRequestId } from "../state/store";
import { TideCells } from "./tideCells";
import { IslandAnswerButtons, islandAnswerOf } from "./tideIsland";
import { askGoToFor, askGoToPress } from "./tideAskGoTo";
import "./tideAsks.css";

/** The most request rows the tray draws; the rest are counted, with a way to the Requests page. */
export const TIDE_ASKS_MAX = 4;

/** Host times may be seconds or milliseconds. */
const asMs = (t: number) => (t < 1e12 ? t * 1000 : t);

/** The requests the tide holds: every one still waiting, the longest-waiting first (a request is never put away here, so
 *  an earlier "Not now" on the island does not hide it). Empty with Tide off. */
export function tideAsks(pending: readonly ApprovalRequest[], tide: boolean): ApprovalRequest[] {
  if (!tide) return [];
  return pending.filter((r) => r.status === "pending").sort((a, b) => asMs(a.createdAt) - asMs(b.createdAt));
}

/** The count's words: "2 waiting", "3 missed", "1 waiting · 3 missed". */
export function tideCountText(missed: number, waiting: number): string {
  return [waiting ? `${waiting} waiting` : "", missed ? `${missed} missed` : ""].filter(Boolean).join(" · ");
}

/** The count's label for assistive tech: requests first, then the missed notices and how many of those need the person. */
export function tideCountLabel(missed: number, waiting: number, needing = 0): string {
  const asks = waiting ? `${waiting} ${waiting === 1 ? "request waits" : "requests wait"} for your answer` : "";
  const notes = missed ? `${missed} missed ${missed === 1 ? "notice" : "notices"}${needing ? `, ${needing} ${needing === 1 ? "needs" : "need"} you` : ""}` : "";
  return [asks, notes].filter(Boolean).join(", ");
}

const KIND_LABEL: Record<string, string> = { action: "Action", capability: "Permission", credential: "Credential", agent_connect: "Connect an agent", install: "Install", update: "Update", question: "Question" };
/** Who asks, as the request's toast names it. */
export function askerName(a: ApprovalRequest["actor"]): string {
  switch (a.kind) {
    case "user": return "You";
    case "app": return askingApp(a.appId);
    case "agent": return agentAskerName(appWords(a.appId));
    case "external": return a.name;
    default: return "Mini";
  }
}

/** The small line under a request: who and what kind (or only the kind while someone else may be looking), how long it
 *  has waited, and when it expires once that is near. */
export function askMeta(r: ApprovalRequest, now: number, reduced: boolean, kindOnly?: string): string {
  const from = reduced ? "" : inWords(askedIn(r, undefined, now));
  const who = reduced ? kindOnly ?? "" : `${askerName(r.actor)}${from && ` ${from}`} · ${KIND_LABEL[r.kind] ?? r.kind}${r.risk !== "low" ? ` · ${r.risk} risk` : ""}`;
  const soon = reduced ? undefined : expiryText(now, r.expiresAt);
  return [who, waitText(now - asMs(r.createdAt)), soon ?? ""].filter(Boolean).join(" · ");
}

/** The tray's group of requests waiting for an answer. `onLeave` closes the tray before Review opens the full card. */
export function TideAsks({ asks, now, onLeave, headId }: { asks: readonly ApprovalRequest[]; now: number; onLeave: () => void; headId: string }) {
  if (!asks.length || !labTide.value) return null;
  const snoozes = labTideSnooze.value;
  const audience = glanceAudience.value;
  const shown = asks.slice(0, TIDE_ASKS_MAX);
  const more = asks.length - shown.length;
  const review = (id: string) => { onLeave(); reviewRequestId.value = id; };
  /** The rest, on the Requests page where there is one (else the oldest one's full card), as the island's link does. */
  const openAll = () => {
    onLeave();
    if (getPages().some((p) => p.id === "requests")) navigate("requests");
    else if (asks[0]) reviewRequestId.value = asks[0].id;
  };
  return (
    <div class="tide-asks" data-tide-asks="">
      <h2 id={headId} class="tide-title">Waiting for your answer</h2>
      <ul class="tide-list">
        {shown.map((r, place) => {
          const seen = glanceRequest({ summary: askSentence(r), actor: askerName(r.actor), kindLabel: KIND_LABEL[r.kind] ?? r.kind }, audience);
          const quick = islandAnswerOf(r, true, seen.inPlace && !seen.reduced);
          const snoozeWords = snoozes ? snoozeLabel(now, r.expiresAt) : null;
          const away = snoozes && snoozeState(r.id, now) === "snoozed";
          const meta = askMeta(r, now, seen.reduced, seen.sub);
          // Go to the pane the request came from, when it is on screen and not in front (frame/tideAskGoTo.ts). Only the
          // press moves focus and closes the tray; the request keeps waiting here.
          const go = askGoToFor(r, seen.inPlace && !seen.reduced);
          return (
            <li key={r.id} class="tide-ask" data-tide-ask={r.id} data-tide-answer={quick ? "" : undefined} aria-label={`Waiting for your answer: ${seen.text}`}>
              <span class="tide-ic"><Icon name={r.kind === "agent_connect" ? "link" : "agent"} size={14} /></span>
              <span class="tide-body">
                <span class="tide-text">{seen.text}</span>
                <span class="tide-when">{meta}{away ? " · Snoozed" : ""}</span>
                {quick && <TideCells line={quick.line} />}
              </span>
              <span class="tide-ask-acts">
                {go && <Button size="sm" kind="ghost" class="tide-ask-goto" onClick={() => { if (askGoToPress(r.id)) onLeave(); }}>{go.label}</Button>}
                {snoozeWords && !away && (
                  <Button size="sm" kind="ghost" title="Takes its notice away for a while. The request keeps waiting here."
                    onClick={() => { snoozeRequest(r.id, livePending.peek().map((x) => x.id), Date.now(), r.expiresAt); }}>{snoozeWords}</Button>
                )}
                {quick
                  ? <IslandAnswerButtons r={r} answer={quick} place={place} go={!!go} />
                  : <Button size="sm" kind="primary" onClick={() => review(r.id)}>{r.kind === "question" ? "Answer" : "Review"}</Button>}
              </span>
            </li>
          );
        })}
      </ul>
      {more > 0 && <Button size="sm" kind="ghost" class="tide-asks-more" onClick={openAll}>{`${more} more waiting. Open requests`}</Button>}
      <p class="tide-hint">A request stays here until it is answered or it expires. Swiping, the arrows and Clear all leave it.</p>
    </div>
  );
}
