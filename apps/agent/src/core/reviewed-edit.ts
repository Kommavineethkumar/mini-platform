import type { Conversation } from "./types";

export interface ReviewedEdit {
  conversationId: string;
  transcript: string;
  /**
   * What the chat becomes before the new message joins it. `branches` and `activeBranchId` are given when the turn it
   * replaces is kept as a branch (Regenerate): they are written with the message, in the same exact-record write, so a
   * refused edit leaves no branch behind.
   */
  prefix: Pick<Conversation, "items" | "history" | "lastRunId" | "lastStatus" | "todo" | "context"> & Partial<Pick<Conversation, "branches" | "activeBranchId">>;
  stillHere: () => boolean;
}

export const editTranscript = (chat: Conversation) =>
  JSON.stringify([chat.items, chat.history, chat.lastRunId, chat.lastStatus, chat.executionOwner, chat.projectId, chat.projectWorkspace,
    chat.permissionRules, chat.pinnedContext, chat.memoryOff, chat.workOf, chat.mailOf, chat.bot, chat.botRole, chat.botMode, chat.botModel,
    chat.botFallbackModel, chat.botInstructions, chat.botAllowedActions, chat.botSkills]);

/** Raised before the edit's exact-record write, including on a compare-and-swap retry. */
export class ReviewedEditRejected extends Error {}

export function assertReviewedEdit(edit: ReviewedEdit, current: Conversation): void {
  if (!edit.stillHere()) throw new ReviewedEditRejected("The chat changed before the edit was saved. Nothing was replaced or sent.");
  if (current.id !== edit.conversationId || editTranscript(current) !== edit.transcript ||
      current.lastStatus === "running" || current.lastStatus === "waiting") {
    throw new ReviewedEditRejected("This chat changed in the meantime. Look at it again, then retry.");
  }
}
