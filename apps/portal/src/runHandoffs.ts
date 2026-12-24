// Human decisions for a parked-run offer. These are receipts, not instructions to start Agent.
export type RunHandoffStatus = "offered" | "accepted" | "declined" | "withdrawn" | "expired";
export type RunHandoffAction = "accept" | "decline" | "withdraw";
interface HandoffPerson { id: string; name?: string }
interface Step { id: string; title: string }
export interface RunHandoff {
  id: string; orgId: string; projectId: string; from: HandoffPerson; to: HandoffPerson;
  version: number; status: RunHandoffStatus; task: string; note: string; expiresAt: number;
  completedSteps: Step[]; nextSteps: Step[]; localOnlySteps: Step[];
  evidence: { snapshotId: string; title?: string; accessible: boolean }[];
  decision: { question: string; options: string[] };
  choice?: string | null; continueStep?: string | null;
  createdAt?: number; decidedAt?: number | null;
}
export interface HandoffInbox { sent: RunHandoff[]; received: RunHandoff[] }

export const handoffStatus: Record<RunHandoffStatus, string> = {
  offered: "Waiting for a decision", accepted: "Accepted", declined: "Declined", withdrawn: "Withdrawn", expired: "Expired",
};

export const handoffResult: Record<RunHandoffAction, RunHandoffStatus> = { accept: "accepted", decline: "declined", withdraw: "withdrawn" };
