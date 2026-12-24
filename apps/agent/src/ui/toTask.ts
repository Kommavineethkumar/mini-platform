// "Add to a task…" in a chat's menu: Board asks which task, and the task then has a link that opens the chat here. Only the chat's
// id and title travel, never its words, and Board keeps the link where only this person sees it. A chat that was private,
// Incognito or kept in a Room stays where it is, title and all, as it does for `@chat` (core/chatBring.ts); so do a bot's, a
// mail thread's and a task's own chats.
import { taskLink } from "@mini/sdk/taskLink";
import { BRING_WORDS, bringable } from "../core/chatBring";
import { runMayShare } from "../core/run-card";
import type { ConversationSummary } from "../core/types";
import { toastError } from "./common";
import type { Controller } from "./controller";
import type { ChatFileSource } from "./export";

type Chat = Pick<ConversationSummary, "id" | "title" | "bot" | "mailOf" | "workOf" | "lastRunId">;

/** Whether the row is there. What an older run was cannot be known from the list, so `chatOnTask` looks before anything leaves. */
export const mayGoOnTask = (cv: Chat, runs: ChatFileSource["state"]["runs"]): boolean =>
  bringable(cv, undefined, runs[cv.lastRunId ?? ""]) && !Object.values(runs).some((r) => r?.conversationId === cv.id && !runMayShare(r));

export async function chatOnTask(c: ChatFileSource & Pick<Controller, "mini">, cv: Chat): Promise<void> {
  try {
    const conv = c.state.conv?.id === cv.id ? c.state.conv : await c.store.getConversation(cv.id);
    if (!conv) return toastError(c, BRING_WORDS.gone);
    for (const it of conv.items) {
      if (it.kind !== "run") continue;
      const run = c.state.runs[it.runId] ?? (await c.store.getRun(it.runId, { readOnly: true }));
      if (run && !runMayShare(run)) return toastError(c, BRING_WORDS.private);
    }
    // Mini itself says when no app takes it.
    await c.mini.intents.send(taskLink(cv.title, { view: "main", params: { conversationId: cv.id } }));
  } catch { toastError(c, `“${cv.title}” could not be handed over. Try again.`); }
}
