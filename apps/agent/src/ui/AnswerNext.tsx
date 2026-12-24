// One quiet row under the chat's latest answer, only when the answer is plainly a list of things to do or one moment ahead
// (core/answerNext.ts): "Make 3 tasks" opens Board's own list, filled in, to check and add; "Add to Schedule" opens Schedule's form the
// same way. Nothing is made before the person presses the button there. Not offered when the run made them itself, or when Board or
// Schedule is not here.
import { Button } from "@mini/kit";
import { sendTextRequest, sendTitle, SEND_TO } from "@mini/sdk/sendTo";
import { useMemo } from "preact/hooks";
import { type AnswerNext as Next, answerNext } from "../core/answerNext";
import { runMayShare } from "../core/run-card";
import type { Conversation, Run, Source } from "../core/types";
import { openView } from "./common";
import type { Controller } from "./controller";
import { plainTextOf } from "./MessageMenu";
import { chatBack, sendAnswer } from "./sendTo";
import { answerTitle } from "./slides";

const AGENT = "dev.mini.agent";
const TARGET = {
  tasks: { app: "dev.mini.teamboard", makes: "teamboard.task.create" },
  event: { app: "dev.mini.schedule", makes: "schedule.event.create" },
} as const;

/** The view to open for it, as the intent these apps take: the words, a name for them and the way back to this answer. Pure. */
export function nextView(next: Next, chat: { id: string; title: string }, itemId: string, reply: string) {
  const back = chatBack(chat.id, itemId);
  const intent = next.kind === "tasks" ? "share.text" : "create.event";
  const data = next.kind === "tasks"
    ? sendTextRequest({ text: next.text, title: sendTitle(answerTitle(reply), chat.title), back })?.data
    : { title: next.title || sendTitle(chat.title), start: next.start, ...(next.end ? { end: next.end } : {}), notes: plainTextOf(reply), back };
  return { app: TARGET[next.kind].app, view: "main", slot: "pane", params: { intent, data, from: AGENT } } as const;
}

const moment = (start: string): string => new Date(start).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function AnswerNext({ c, run, reply, chat, itemId, sources }: { c: Controller; run: Run; reply: string; chat: Pick<Conversation, "id" | "title" | "items">; itemId: string; sources: readonly Source[] }) {
  const next = useMemo(() => (run.status === "done" && runMayShare(run) ? answerNext(reply, Date.now()) : null), [run, reply]);
  if (!next) return null;
  const { makes } = TARGET[next.kind];
  if (!c.state.actions?.some((a) => a.id.startsWith(`${makes}.`)) || run.steps.some((s) => s.action?.startsWith(makes) && s.status === "ok")) return null;
  const go = () => openView(c, nextView(next, chat, itemId, reply));
  return (
    // biome-ignore lint/a11y/useSemanticElements: two buttons about the answer, not a form; a fieldset brings a form's box
    <div class="ag-next" role="group" aria-label="What to do with this answer">
      {next.kind === "tasks" ? <>
        <Button size="sm" icon="kanban" onClick={go}>Make {next.count} tasks</Button>
        <Button size="sm" kind="ghost" icon="send" onClick={() => void sendAnswer(c, chat, itemId, reply, { sources })}>{SEND_TO}</Button>
      </> : <>
        <Button size="sm" icon="cal" onClick={go}>Add to Schedule</Button>
        <span class="muted">{moment(next.start)}</span>
      </>}
    </div>
  );
}
