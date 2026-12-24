// "How is this going?" in My tasks: under a task that somebody else has, when it last had news, and one press that asks. The open
// task and the cards have their own (AskProgress.tsx); the lines that are written and read are the same (@mini/briefs/handover).
import { useLayoutEffect, useMemo, useRef, type MutableRef } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Avatar, Icon, LinkButton } from "@mini/kit";
import { forget, setAnswer, useAnswer } from "@mini/briefs/answer-store";
import type { GoingPorts, GoingRead } from "@mini/briefs/going";
import { askedOf, saidDay, toldBy } from "@mini/briefs/handover";
import { HowAnswer } from "@mini/briefs/how-answer";
import { useAskHow, type AskState } from "@mini/briefs/use-ask-how";
import { boardDoneColumn, explain, type BoardData, type Comment, type Task } from "./core";
import { standing, type Standing } from "./handing";
import type { BoardApi } from "./portal";
import "./handOver.css";

export type GoingApi = Pick<BoardApi, "task" | "comments" | "addComment" | "updateTask">;
type Read = GoingRead<Task>;
const goingPorts = (api: GoingApi, id: string): GoingPorts<Task> => ({
  read: () => api.task(id), comments: () => api.comments(id), comment: (body, parentId) => api.addComment(id, body, undefined, parentId),
  setDue: (due, from) => api.updateTask(id, { due, base: { due: from } }), reason: explain,
});

/** The giver's words and press for one task, in My tasks and in its sheet. */
export function useBoardAsk({ api, task, meId, holder, comments, may, names, seen }: {
  api: GoingApi; task: Pick<Task, "id" | "due" | "updatedAt">; meId: string; holder: { id: string; name: string };
  comments: readonly Comment[] | undefined; may: boolean; names?: ((id: string) => string | undefined) | undefined; seen: (r: Read) => void;
}): AskState {
  const ports = useMemo(() => goingPorts(api, task.id), [api, task.id]);
  const nameOf = (id: string) => (id === meId ? "you" : id === holder.id ? holder.name : names?.(id) ?? comments?.find((c) => c.author.id === id)?.author.name);
  return useAskHow({ id: JSON.stringify(["how", meId, task.id]), task, meId, holder, comments, may, nameOf, ports, seen });
}
export const AskPress = ({ how, title, inline }: { how: AskState; title: string; /** In a sentence, not beside one. */ inline?: boolean }) =>
  how.act ? <LinkButton tone="muted" size={inline ? "inline" : undefined} underline="always" busy={how.sending} disabled={how.sending} label={`${how.act.label}: ${title}`} onClick={how.act.press}>{how.act.label}</LinkButton> : null;

/** Quiet since it was given: that nobody answered at all is said as well. */
export const unanswered = (s: Standing, how: AskState): boolean => s.answer === "waiting" && !s.replied && how.words.startsWith("No news");
