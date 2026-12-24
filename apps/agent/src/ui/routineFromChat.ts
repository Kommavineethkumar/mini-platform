// "Make this a routine…" in an answer's ⋯ menu: Recipes' "Continue a chat" sheet opens with this chat and the message that got the
// answer filled in, and the person picks when. Nothing is saved until they press Save there. It never runs with more freedom
// than the answer did (a Full run becomes Ask in Recipes). What else turns a chat into something that repeats: the run
// view's "Save as recipe", a bot's responsibilities (BotStudio.tsx), and `/schedule` in the message box.
import type { Conversation, Run } from "../core/types";
import { openView } from "./common";
import type { Controller } from "./controller";

export const MAKE_ROUTINE_LABEL = "Make this a routine…";
/** Recipes makes the routine with this; without it there is no Recipes here to open. */
const CREATE = "recipes.routine.create.v1";
export const ROUTINE_PROMPT_MAX = 8000;

/** The sheet to open: the chat's id and title, the message as it was sent, and the mode it ran in. Never the answer. Pure. */
export function routineView(chat: Pick<Conversation, "id" | "title" | "bot">, run: Pick<Run, "prompt" | "mode">) {
  return {
    app: "dev.mini.recipes", view: "main", slot: "pane",
    params: {
      tab: "routines", conversationId: chat.id, ...(chat.bot ? { bot: true } : {}),
      label: chat.title.replace(/\s+/g, " ").trim().slice(0, 80), prompt: run.prompt.trim().slice(0, ROUTINE_PROMPT_MAX), mode: run.mode,
    },
  } as const;
}

/** What the row does, or undefined when it is not offered: Recipes is not here, or there is no message to send again. */
export function makeRoutine(c: Controller, chat: Pick<Conversation, "id" | "title" | "bot">, run: Pick<Run, "prompt" | "mode">): (() => void) | undefined {
  if (!run.prompt?.trim() || !c.state.actions?.some((a) => a.id === CREATE)) return undefined;
  return () => openView(c, routineView(chat, run));
}
