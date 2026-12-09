import type { Conversation } from "./types";

export interface ReviewedEdit {
  conversationId: string;
  transcript: string;
  prefix: Pick<Conversation, "items" | "history" | "lastRunId" | "lastStatus" | "todo" | "context">;
  stillHere: () => boolean;
}

export const editTranscript = (chat: Conversation) =>
  JSON.stringify([chat.items, chat.history, chat.lastRunId, chat.lastStatus, chat.executionOwner, chat.projectId, chat.projectWorkspace]);

export function assertReviewedEdit(edit: ReviewedEdit, current: Conversation): void {
  if (!edit.stillHere()) throw new Error("The chat changed before the edit was saved. Nothing was replaced or sent.");
  if (current.id !== edit.conversationId || current.bot || current.workOf || current.mailOf || editTranscript(current) !== edit.transcript ||
      current.lastStatus === "running" || current.lastStatus === "waiting") {
    throw new Error("This chat changed in the meantime. Look at it again, then retry.");
  }
}
