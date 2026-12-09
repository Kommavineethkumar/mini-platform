import type { Conversation } from "./types";

export interface ReviewedEdit {
  conversationId: string;
  transcript: string;
  prefix: Pick<Conversation, "items" | "history" | "lastRunId" | "lastStatus" | "todo" | "context">;
  stillHere: () => boolean;
}

export const editTranscript = (chat: Conversation) =>
  JSON.stringify([chat.items, chat.history, chat.lastRunId, chat.lastStatus, chat.executionOwner, chat.projectId, chat.projectWorkspace,
    chat.permissionRules, chat.pinnedContext, chat.memoryOff, chat.bot, chat.botRole, chat.botMode, chat.botModel,
    chat.botFallbackModel, chat.botInstructions, chat.botAllowedActions, chat.botSkills]);

/** Raised before the edit's exact-record write, including on a compare-and-swap retry. */
export class ReviewedEditRejected extends Error {}

export function assertReviewedEdit(edit: ReviewedEdit, current: Conversation): void {
  if (!edit.stillHere()) throw new ReviewedEditRejected("The chat changed before the edit was saved. Nothing was replaced or sent.");
  if (current.id !== edit.conversationId || current.workOf || current.mailOf || editTranscript(current) !== edit.transcript ||
      current.lastStatus === "running" || current.lastStatus === "waiting") {
    throw new ReviewedEditRejected("This chat changed in the meantime. Look at it again, then retry.");
  }
}
