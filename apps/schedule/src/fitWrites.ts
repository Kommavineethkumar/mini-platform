// Writes several blocks as one change: adding what was proposed, moving blocks that slipped, freeing time. What was written goes to
// undo.ts as one change to take back, with the deletes and moves made in the grid.
import type { CollabRoom } from "@mini/sdk";
import type { ScheduleEvent } from "./model";

export type BlockRoom = Pick<CollabRoom<ScheduleEvent, never>, "get" | "batch">;

/** One block, before and after. `before` null adds it, `after` null takes it away; `ifSeq` is the version `before` was read at. */
export interface Change { id: string; before: ScheduleEvent | null; after: ScheduleEvent | null; ifSeq: number }
export interface Written extends Change { seq: number }

const opOf = (c: Change) => (c.after ? { op: "set" as const, id: c.id, value: c.after, ifSeq: c.ifSeq } : { op: "del" as const, id: c.id, ifSeq: c.ifSeq });

/** Writes the changes, and answers which of them the room took, with what stopped the others. Never throws. */
export async function write(room: BlockRoom, changes: Change[]): Promise<{ written: Written[]; error?: unknown }> {
  const written: Written[] = [];
  if (changes.length === 0) return { written };
  try {
    await room.batch(changes.map(opOf), { onApplied: (i, seq) => { const c = changes[i]; if (c) written.push({ ...c, seq }); } });
    return { written };
  } catch (error) { return { written, error }; }
}
